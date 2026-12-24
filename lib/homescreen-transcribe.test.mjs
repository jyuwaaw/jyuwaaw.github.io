import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from '../workers/homescreen/index.mjs';
import { takeDailySlot } from '../workers/homescreen/quadrant.mjs';
import { dailyLimits, visitorName, visitorNetwork } from '../workers/homescreen/transcribe.mjs';
import { MAX_SECONDS, UPLOAD_SAMPLE_RATE } from './transcribe.mjs';
import { SONG_MAX_BYTES, SONG_MAX_SECONDS, tidySong } from './transcribe-song.mjs';

function fakeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../workers/homescreen/migrations/0001_quadrant_daily.sql', import.meta.url), 'utf8'));
  return { rows: () => db.prepare('SELECT day, calls FROM quadrant_daily ORDER BY day').all().map(row => ({ ...row })),
    prepare: sql => ({ bind: (...args) => ({ first: async () => db.prepare(sql).get(...args) ?? null,
      run: async () => { db.prepare(sql).run(...args); } }) }) };
}

// A silent WAV exactly as the page encodes one. `claimed` is the length its header gives, when that is not the truth.
function wav(seconds, rate = UPLOAD_SAMPLE_RATE, claimed = seconds) {
  const samples = Math.round(seconds * rate);
  const said = Math.round(claimed * rate);
  const bytes = Buffer.alloc(44 + samples * 2);
  bytes.write('RIFF', 0); bytes.writeUInt32LE(36 + said * 2, 4); bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22); bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * 2, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36); bytes.writeUInt32LE(said * 2, 40);
  return 'data:audio/wav;base64,' + bytes.toString('base64');
}

const origin = 'https://jyuwaaw.github.io';
const notes = [[0, 0.5, 60, 0.9], [0.5, 1, 64, 0.8], [0.5, 0.7, 76, 0.2]];
const allow = { limit: async () => ({ success: true }) };
const baseEnv = () => ({ ALLOWED_ORIGINS: origin, OPENAI_API_KEY: 'test-key', REVIEW_LIMIT: allow, POLL_LIMIT: allow,
  QUADRANT_DB: fakeD1(), TRANSCRIBE_DAILY_LIMIT: '5' });
const post = (path, body, env) => worker.fetch(new Request('https://w.test' + path, {
  method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}), env);

test('/transcribe starts one background model call that carries the recording and the numbered candidates', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({ id: 'resp_abc12345', status: 'queued' }));
  const audio = wav(2);
  const response = await post('/transcribe', { audio, instrument: 'guitar', notes }, baseEnv());
  assert.equal(response.status, 202);
  // No deep limit is configured here, so the page is told not to offer one.
  assert.deepEqual(await response.json(), { id: 'resp_abc12345', deep: false });
  assert.equal(fetchMock.mock.callCount(), 1);
  const [url, init] = fetchMock.mock.calls[0].arguments;
  assert.equal(url, 'https://api.openai.com/v1/responses');
  assert.equal(init.headers.Authorization, 'Bearer test-key');
  const sent = JSON.parse(init.body);
  assert.deepEqual([sent.model, sent.background, sent.store, sent.reasoning.effort], ['gpt-6.3-astra', true, false, 'medium']);
  assert.match(sent.instructions, /a solo guitar of at most 30 seconds/);
  assert.deepEqual(sent.input[0].content[0], { type: 'input_audio', audio_url: audio });
  assert.equal(sent.input[0].content[1].text.split('\n')[3], '2 0.500 0.700 76 E5 0.20');
  assert.equal(sent.text.format.strict, true);
});

test('/transcribe rejects anything that is not the short WAV and note rows the page sends, before the model', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => { throw new Error('model must not be called'); });
  const bad = [
    { audio: wav(2), instrument: 'kazoo', notes },
    { audio: wav(MAX_SECONDS + 2), instrument: 'piano', notes },
    { audio: wav(MAX_SECONDS + 0.5), instrument: 'piano', notes },
    // A header that says there is less sound than was sent, and one that says more.
    { audio: wav(2, UPLOAD_SAMPLE_RATE, 1), instrument: 'piano', notes },
    { audio: wav(2, UPLOAD_SAMPLE_RATE, 20), instrument: 'piano', notes },
    { audio: wav(2, 44100), instrument: 'piano', notes },
    { audio: 'data:audio/mpeg;base64,AAAA', instrument: 'piano', notes },
    { audio: wav(2), instrument: 'piano', notes: [] },
    { audio: wav(2), instrument: 'piano', notes: [[0, 1, 300, 1]] },
    { instrument: 'piano', notes },
    { audio: wav(2), instrument: 'piano', notes, mode: 'thorough' },
    { instrument: 'piano', mode: 'deep' },
  ];
  for (const body of bad) assert.equal((await post('/transcribe', body, baseEnv())).status, 400);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('/transcribe has its own daily count, separate from the quadrant chart', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({ id: 'resp_abc12345' }));
  const env = { ...baseEnv(), TRANSCRIBE_DAILY_LIMIT: '1' };
  // A full quadrant day does not use up transcriptions.
  await takeDailySlot(env.QUADRANT_DB, 1);
  const body = { audio: wav(2), instrument: 'piano', notes };
  assert.equal((await post('/transcribe', body, env)).status, 202);
  const full = await post('/transcribe', body, env);
  assert.equal(full.status, 429);
  assert.match((await full.json()).error, /额度用完/);
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.equal((await post('/transcribe', body, { ...baseEnv(), TRANSCRIBE_DAILY_LIMIT: '' })).status, 503);
});

test('a launch raises the daily counts for its first days, and they come back down by themselves', () => {
  const env = { TRANSCRIBE_DAILY_LIMIT: '30', TRANSCRIBE_DEEP_DAILY_LIMIT: '3', TRANSCRIBE_LAUNCH: '2026-12-19', TRANSCRIBE_LAUNCH_LIMITS: '3:90/8,7:60/5,14:40/4' };
  const on = (moment, settings = env) => dailyLimits(settings, new Date(moment));
  const usual = { quick: 30, deep: 3 };
  assert.deepEqual(on('2026-12-18T23:59:59Z'), usual);
  assert.deepEqual(on('2026-12-19T00:00:00Z'), { quick: 90, deep: 8 });
  assert.deepEqual(on('2026-12-21T23:59:59Z'), { quick: 90, deep: 8 });
  assert.deepEqual(on('2026-12-22T00:00:00Z'), { quick: 60, deep: 5 });
  assert.deepEqual(on('2026-12-26T00:00:00Z'), { quick: 40, deep: 4 });
  assert.deepEqual(on('2027-01-01T23:59:59Z'), { quick: 40, deep: 4 });
  assert.deepEqual(on('2027-01-02T00:00:00Z'), usual);
  // The order the steps are written in does not matter.
  assert.deepEqual(on('2026-12-20T12:00:00Z', { ...env, TRANSCRIBE_LAUNCH_LIMITS: '14:40/4, 3:90/8, 7:60/5' }), { quick: 90, deep: 8 });
  // Deep switched off stays off through a launch.
  assert.deepEqual(on('2026-12-19T12:00:00Z', { ...env, TRANSCRIBE_DEEP_DAILY_LIMIT: '0' }), { quick: 90, deep: 0 });
  // No launch day, or settings that cannot be read: the usual counts.
  for (const broken of [{ TRANSCRIBE_LAUNCH: '' }, { TRANSCRIBE_LAUNCH: 'next week' }, { TRANSCRIBE_LAUNCH: '2026-13-45' },
    { TRANSCRIBE_LAUNCH_LIMITS: '' }, { TRANSCRIBE_LAUNCH_LIMITS: '3:900' }, { TRANSCRIBE_LAUNCH_LIMITS: '3:90/8,soon:60/5' }]) {
    assert.deepEqual(on('2026-12-19T12:00:00Z', { ...env, ...broken }), usual);
  }
});

test('/transcribe counts against the launch day\'s limit while a launch is on', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ id: 'resp_abc12345' }));
  const today = new Date().toISOString().slice(0, 10);
  const env = { ...baseEnv(), TRANSCRIBE_DAILY_LIMIT: '1', TRANSCRIBE_LAUNCH: today, TRANSCRIBE_LAUNCH_LIMITS: '2:2/1' };
  const body = { audio: wav(2), instrument: 'piano', notes };
  assert.equal((await post('/transcribe', body, env)).status, 202);
  assert.equal((await post('/transcribe', body, env)).status, 202);
  assert.equal((await post('/transcribe', body, env)).status, 429);
});

test('a deep /transcribe uploads the recording for the sandbox, starts a code-running call, and counts separately', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init]);
    return Response.json(url.endsWith('/files') ? { id: 'file-abc123' } : { id: 'resp_deep12345' });
  });
  const env = { ...baseEnv(), TRANSCRIBE_DAILY_LIMIT: '1', TRANSCRIBE_DEEP_DAILY_LIMIT: '1' };
  const audio = wav(2);
  // Deep works from the recording alone: no candidate notes needed.
  const response = await post('/transcribe', { audio, instrument: 'piano', mode: 'deep' }, env);
  assert.deepEqual([response.status, await response.json()], [202, { id: 'resp_deep12345', deep: true }]);
  assert.deepEqual(calls.map(([url]) => url), ['https://api.openai.com/v1/files', 'https://api.openai.com/v1/responses']);

  const form = calls[0][1].body;
  assert.equal(calls[0][1].headers.Authorization, 'Bearer test-key');
  assert.deepEqual([form.get('purpose'), form.get('expires_after[anchor]'), form.get('expires_after[seconds]')], ['user_data', 'created_at', '3600']);
  const file = form.get('file');
  assert.equal(file.name, 'recording.wav');
  // The sandbox gets the very bytes the page encoded.
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), Buffer.from(audio.split(',')[1], 'base64'));

  const sent = JSON.parse(calls[1][1].body);
  assert.deepEqual([sent.model, sent.background, sent.store, sent.reasoning.effort], ['gpt-6.3-astra', true, false, 'medium']);
  assert.deepEqual(sent.tools, [{ type: 'code_interpreter', container: { type: 'auto', file_ids: ['file-abc123'] } }]);
  assert.deepEqual(sent.input[0].content[0], { type: 'input_audio', file_id: 'file-abc123' });
  assert.match(sent.instructions, /a solo piano of at most 30 seconds/);
  assert.ok(sent.max_tool_calls > 0 && sent.max_output_tokens > 0);
  assert.equal(sent.text.format.schema.properties.notes.type, 'array');
  // A piano has no strings to choose: nothing about fingering is asked or answered.
  assert.doesNotMatch(sent.instructions, /capo/);
  assert.equal(sent.text.format.schema.properties.capo, undefined);
  // It has a pedal, which is asked for and has to be answered.
  assert.match(sent.instructions, /- pedal: the sustain pedal \(the right pedal\), one row \[down, up\]/);
  assert.match(sent.instructions, /aim to finish within eight minutes/);
  assert.equal(sent.text.format.schema.properties.pedal.type, 'array');
  assert.ok(sent.text.format.schema.required.includes('pedal'));

  // The deep day is full; a quick transcription still goes through.
  const full = await post('/transcribe', { audio, instrument: 'piano', mode: 'deep' }, env);
  assert.equal(full.status, 429);
  assert.match((await full.json()).error, /精扒额度/);
  assert.equal((await post('/transcribe', { audio, instrument: 'piano', notes }, env)).status, 202);
});

test('a deep /transcribe is off until it has a daily limit, and a failed upload never starts a model call', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async url => { calls.push(url); return new Response('no', { status: 500 }); });
  const body = { audio: wav(2), instrument: 'guitar', mode: 'deep' };
  const off = await post('/transcribe', body, { ...baseEnv(), TRANSCRIBE_DEEP_DAILY_LIMIT: '0' });
  assert.equal(off.status, 503);
  assert.match((await off.json()).error, /还没有开放/);
  assert.equal(calls.length, 0);
  assert.equal((await post('/transcribe', body, { ...baseEnv(), TRANSCRIBE_DEEP_DAILY_LIMIT: '2' })).status, 503);
  assert.deepEqual(calls, ['https://api.openai.com/v1/files']);
});

test('an IPv6 visitor is their /64, however the address is written, and an IPv4 visitor is the address', () => {
  assert.equal(visitorNetwork('203.0.113.7'), '203.0.113.7');
  assert.equal(visitorNetwork('local'), 'local');
  assert.equal(visitorNetwork('2001:db8:85a3:1::8a2e:370:7334'), '2001:db8:85a3:1::/64');
  assert.equal(visitorNetwork('2001:0DB8:85A3:0001:ffff:ffff:ffff:ffff'), '2001:db8:85a3:1::/64');
  assert.equal(visitorNetwork('2001:db8:85a3:2::1'), '2001:db8:85a3:2::/64');
  assert.equal(visitorNetwork('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(visitorNetwork('::1'), '0:0:0:0::/64');
  assert.equal(visitorNetwork('::ffff:203.0.113.7'), '::ffff:203.0.113.7');
});

test('a visitor\'s name changes with the day, the network and the key, and never shows the address', async () => {
  const day = new Date('2026-12-19T10:00:00Z');
  const name = await visitorName('203.0.113.7', 'key', day);
  assert.match(name, /^[0-9a-f]{16}$/);
  assert.equal(await visitorName('203.0.113.7', 'key', new Date('2026-12-19T23:59:00Z')), name);
  assert.equal(await visitorName('2001:db8:85a3:1::1', 'key', day), await visitorName('2001:db8:85a3:1:9:9:9:9', 'key', day));
  const others = await Promise.all([visitorName('203.0.113.8', 'key', day), visitorName('203.0.113.7', 'other', day),
    visitorName('203.0.113.7', 'key', new Date('2026-12-20T00:00:00Z'))]);
  assert.equal(new Set([name, ...others]).size, 4);
});

const from = (address, body, env) => worker.fetch(new Request('https://w.test/transcribe', {
  method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': address }, body: JSON.stringify(body),
}), env);

test('/transcribe gives each visitor a share of the day, and a refused visitor takes nothing from the others', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({ id: 'resp_abc12345' }));
  const env = { ...baseEnv(), TRANSCRIBE_DAILY_LIMIT: '4', TRANSCRIBE_VISITOR_DAILY_LIMIT: '2' };
  const body = { audio: wav(2), instrument: 'guitar', notes };
  assert.deepEqual([(await from('203.0.113.7', body, env)).status, (await from('203.0.113.7', body, env)).status], [202, 202]);
  for (let i = 0; i < 5; i++) {
    const refused = await from('203.0.113.7', body, env);
    assert.equal(refused.status, 429);
    assert.match((await refused.json()).error, /你今天的扒谱次数用完了/);
  }
  assert.equal(fetchMock.mock.callCount(), 2);
  // Another address in the same IPv6 /64 is the same visitor; another network is not.
  assert.deepEqual([(await from('2001:db8:1:2::1', body, env)).status, (await from('2001:db8:1:2:a:b:c:d', body, env)).status,
    (await from('2001:db8:1:2::9', body, env)).status], [202, 202, 429]);
  // The day is everybody's four: the refusals above did not count.
  const full = await from('198.51.100.1', body, env);
  assert.equal(full.status, 429);
  assert.match((await full.json()).error, /今天的额度用完了/);
  assert.equal(fetchMock.mock.callCount(), 4);
  const today = new Date().toISOString().slice(0, 10);
  assert.equal(env.QUADRANT_DB.rows().find(row => row.day === 'transcribe:' + today).calls, 5);
});

test('a visitor\'s deep runs have their own share, and no share is kept without a setting', async t => {
  t.mock.method(globalThis, 'fetch', async url => String(url).endsWith('/files') ? Response.json({ id: 'file-abc12345' }) : Response.json({ id: 'resp_abc12345' }));
  const env = { ...baseEnv(), TRANSCRIBE_DEEP_DAILY_LIMIT: '5', TRANSCRIBE_VISITOR_DAILY_LIMIT: '1', TRANSCRIBE_VISITOR_DEEP_DAILY_LIMIT: '1' };
  const quick = { audio: wav(2), instrument: 'piano', notes };
  const deep = { audio: wav(2), instrument: 'piano', mode: 'deep' };
  assert.deepEqual([(await from('203.0.113.7', quick, env)).status, (await from('203.0.113.7', deep, env)).status], [202, 202]);
  const again = await from('203.0.113.7', deep, env);
  assert.equal(again.status, 429);
  assert.match((await again.json()).error, /你今天的精扒次数用完了/);
  const open = { ...baseEnv(), TRANSCRIBE_VISITOR_DAILY_LIMIT: '0' };
  for (let i = 0; i < 3; i++) assert.equal((await from('203.0.113.7', quick, open)).status, 202);
  assert.deepEqual(open.QUADRANT_DB.rows().map(row => row.day.split(':')[0]), ['transcribe']);
});

test('the counters hold no address, and a visitor\'s rows are gone after their day', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ id: 'resp_abc12345' }));
  const env = { ...baseEnv(), TRANSCRIBE_VISITOR_DAILY_LIMIT: '3' };
  const today = new Date().toISOString().slice(0, 10);
  const add = day => env.QUADRANT_DB.prepare('INSERT INTO quadrant_daily (day, calls) VALUES (?1, 2)').bind(day).run();
  await add('visitor-quick:0123456789abcdef:2026-01-01');
  await add('visitor-deep:0123456789abcdef:2026-01-01');
  await add('transcribe:2026-01-01');
  await add('2026-01-01');
  assert.equal((await from('203.0.113.7', { audio: wav(2), instrument: 'piano', notes }, env)).status, 202);
  const days = env.QUADRANT_DB.rows().map(row => row.day);
  assert.equal(days.some(day => day.includes('203.0.113')), false);
  assert.deepEqual(days.filter(day => day.endsWith('2026-01-01')), ['2026-01-01', 'transcribe:2026-01-01']);
  assert.deepEqual(days.filter(day => day.endsWith(today)).map(day => day.replace(/[0-9a-f]{16}/, 'NAME')),
    ['transcribe:' + today, 'visitor-quick:NAME:' + today]);
});

const answer = {
  usable: true, summary: '一段吉他独奏，去掉了泛音。', tempo_bpm: 129, meter_beats: 4, meter_unit: 4, key_tonic: 'Eb', key_mode: 'major',
  first_downbeat: 0.012, remove: [2], change: [{ i: 1, pitch: 64, offset: 1.4 }], add: [],
};
const completed = body => Response.json({ status: 'completed', usage: { input_tokens: 1 },
  output: [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(body) }] }] });

test('/transcribe/result reports work in progress, then returns corrections checked against the candidate count', async t => {
  const replies = [Response.json({ status: 'in_progress' }), completed(answer)];
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => replies.shift());
  const env = baseEnv();
  const waiting = await post('/transcribe/result', { id: 'resp_abc12345', count: 3 }, env);
  assert.deepEqual([waiting.status, await waiting.json()], [200, { state: 'working' }]);
  assert.equal(fetchMock.mock.calls[0].arguments[0], 'https://api.openai.com/v1/responses/resp_abc12345');
  const done = await post('/transcribe/result', { id: 'resp_abc12345', count: 3 }, env);
  assert.equal(done.status, 200);
  assert.deepEqual(await done.json(), {
    state: 'done', mode: 'quick', summary: '一段吉他独奏，去掉了泛音。', tempo: 129, meter: [4, 4], key: { tonic: 'Eb', minor: false }, downbeat: 0.012,
    remove: [2], change: [{ i: 1, pitch: 64, offset: 1.4 }], add: [],
  });
});

test('/transcribe/result returns the notes of a deep run: its last message, with bad rows dropped', async t => {
  const { remove, change, add, ...described } = answer;
  const deep = { ...described, notes: [[1.5, 2, 64], [0.25, 0.9, 60.0], [0.5, 0.4, 62], [2, 3, 200], [3, 4]] };
  t.mock.method(globalThis, 'fetch', async () => Response.json({ status: 'completed', output: [
    { type: 'message', content: [{ type: 'output_text', text: 'Looking at the spectrum first.' }] },
    { type: 'code_interpreter_call' },
    { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(deep) }] },
  ] }));
  // A deep run has no candidates, so the page asks with a count of 0.
  const done = await post('/transcribe/result', { id: 'resp_deep12345', count: 0 }, baseEnv());
  assert.equal(done.status, 200);
  assert.deepEqual(await done.json(), {
    state: 'done', mode: 'deep', summary: '一段吉他独奏，去掉了泛音。', tempo: 129, meter: [4, 4], key: { tonic: 'Eb', minor: false }, downbeat: 0.012,
    notes: [{ onset: 0.25, offset: 0.9, pitch: 60, source: 'kept' }, { onset: 1.5, offset: 2, pitch: 64, source: 'kept' }],
  });
});

test('a piano\'s pedal comes back in order with its notes, and can be switched off before the model is asked', async t => {
  const { remove, change, add, ...described } = answer;
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init]);
    if (init?.method !== 'POST') return completed({ ...described, notes: [[0.25, 0.9, 60]], pedal: [[1.2, 2.5], [0, 1], [0.8, 1.1], [3, 2]] });
    return Response.json(url.endsWith('/files') ? { id: 'file-abc123' } : { id: 'resp_deep12345' });
  });
  const done = await post('/transcribe/result', { id: 'resp_deep12345', count: 0 }, baseEnv());
  assert.deepEqual((await done.json()).pedal, [[0, 1.1], [1.2, 2.5]]);

  const env = { ...baseEnv(), TRANSCRIBE_DEEP_DAILY_LIMIT: '5', TRANSCRIBE_PEDAL: 'off' };
  assert.equal((await post('/transcribe', { audio: wav(2), instrument: 'piano', mode: 'deep' }, env)).status, 202);
  const sent = JSON.parse(calls.at(-1)[1].body);
  assert.doesNotMatch(sent.instructions, /pedal/);
  assert.match(sent.instructions, /aim to finish within five minutes/);
  assert.equal(sent.text.format.schema.properties.pedal, undefined);
  // An instrument without a pedal is never asked for one.
  assert.equal((await post('/transcribe', { audio: wav(2), instrument: 'other', mode: 'deep' }, { ...env, TRANSCRIBE_PEDAL: 'on' })).status, 202);
  assert.doesNotMatch(JSON.parse(calls.at(-1)[1].body).instructions, /pedal/);
});

test('a deep /transcribe of a guitar also asks for the tuning, the capo and the string of every note', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init]);
    return Response.json(url.endsWith('/files') ? { id: 'file-abc123' } : { id: 'resp_deep12345' });
  });
  const response = await post('/transcribe', { audio: wav(2), instrument: 'guitar', mode: 'deep' }, { ...baseEnv(), TRANSCRIBE_DEEP_DAILY_LIMIT: '1' });
  assert.equal(response.status, 202);
  const sent = JSON.parse(calls[1][1].body);
  assert.match(sent.instructions, /a solo guitar of at most 30 seconds/);
  assert.match(sent.instructions, /Nothing about the tuning or a capo is given/);
  assert.match(sent.instructions, /string, technique\]/);
  assert.match(sent.instructions, /or 4 a harmonic\. The pitch of a harmonic is the pitch that sounds/);
  assert.match(sent.instructions, /Mark a harmonic only where it sounds like one/);
  const { properties, required } = sent.text.format.schema;
  assert.deepEqual([properties.tuning.type, properties.capo.type], ['array', 'integer']);
  assert.ok(required.includes('tuning') && required.includes('capo'));
});

test('/transcribe/result returns a guitar\'s fingering: frets counted from the capo, impossible strings dropped', async t => {
  const { remove, change, add, ...described } = answer;
  const deep = { ...described, tuning: [40, 45, 50, 55, 59, 64], capo: 2, notes: [[0, 1, 50, 5, 0], [0.5, 1, 62, 2, 1], [1, 2, 57, 1, 0]] };
  t.mock.method(globalThis, 'fetch', async () => completed(deep));
  const done = await post('/transcribe/result', { id: 'resp_deep12345', count: 0 }, baseEnv());
  assert.equal(done.status, 200);
  const body = await done.json();
  assert.deepEqual(body.tab, { tuning: [40, 45, 50, 55, 59, 64], capo: 2 });
  assert.deepEqual(body.notes, [
    { onset: 0, offset: 1, pitch: 50, source: 'kept', string: 5, fret: 3, how: 'pluck' },
    { onset: 0.5, offset: 1, pitch: 62, source: 'kept', string: 2, fret: 1, how: 'hammer' },
    { onset: 1, offset: 2, pitch: 57, source: 'kept' },
  ]);
});

test('/transcribe/result: a check that could not reach OpenAI is a miss the page waits through, not the end of the run', async t => {
  t.mock.method(globalThis, 'fetch', async () => { throw new DOMException('The operation timed out.', 'TimeoutError'); });
  const response = await post('/transcribe/result', { id: 'resp_abc12345', count: 3 }, baseEnv());
  assert.deepEqual([response.status, await response.json()], [503, { error: '暂时取不到结果，请稍后重试。' }]);
});

test('/transcribe/result turns every other ending into a message, and never passes through a foreign response', async t => {
  const env = baseEnv();
  const cases = [
    [completed({ ...answer, usable: false }), 422],
    [completed({ title: 'a review from another route' }), 404],
    [Response.json({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }), 502],
    [Response.json({ status: 'failed' }), 502],
    [new Response('gone', { status: 404 }), 404],
    [new Response('down', { status: 500 }), 503],
  ];
  for (const [reply, status] of cases) {
    const mock = t.mock.method(globalThis, 'fetch', async () => reply);
    const response = await post('/transcribe/result', { id: 'resp_abc12345', count: 3 }, env);
    assert.equal(response.status, status);
    assert.equal(typeof (await response.json()).error, 'string');
    mock.mock.restore();
  }
});

test('/transcribe/result refuses malformed ids and counts without calling out, and has its own rate limit', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => { throw new Error('must not be called'); });
  for (const body of [{ id: 'abc', count: 3 }, { id: 'resp_abc12345/../x', count: 3 }, { id: 'resp_abc12345', count: -1 }, { id: 'resp_abc12345' }, null]) {
    assert.equal((await post('/transcribe/result', body, baseEnv())).status, 400);
  }
  const busy = await post('/transcribe/result', { id: 'resp_abc12345', count: 3 }, { ...baseEnv(), POLL_LIMIT: { limit: async () => ({ success: false }) } });
  assert.equal(busy.status, 429);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('/transcribe/cancel stops the named run upstream, and only says so when the model service took it', async t => {
  const calls = [];
  let upstream = () => Response.json({ id: 'resp_abc12345', status: 'cancelled' });
  t.mock.method(globalThis, 'fetch', async (url, init) => { calls.push([url, init.method]); return upstream(); });
  const response = await post('/transcribe/cancel', { id: 'resp_abc12345' }, baseEnv());
  assert.deepEqual([response.status, await response.json()], [200, { state: 'cancelled' }]);
  assert.deepEqual(calls, [['https://api.openai.com/v1/responses/resp_abc12345/cancel', 'POST']]);
  assert.equal((await post('/transcribe/cancel', { id: '../files' }, baseEnv())).status, 400);
  assert.equal(calls.length, 1);
  // The run may still be going: the page is not told that it has stopped.
  upstream = () => new Response('unavailable', { status: 503 });
  const failed = await post('/transcribe/cancel', { id: 'resp_abc12345' }, baseEnv());
  assert.deepEqual([failed.status, await failed.json()], [502, { error: '没能取消，它会自己结束。' }]);
});

// A request whose length is not announced, as a client that is not a browser can send it.
const streamed = (path, text, env) => worker.fetch(new Request('https://w.test' + path, {
  method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, duplex: 'half',
  body: new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode(text)); controller.close(); } }),
}), env);

test('a poll or a cancel longer than a kilobyte is refused, also when it does not say how long it is', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({ status: 'in_progress' }));
  const small = JSON.stringify({ id: 'resp_abc12345', count: 3 });
  const padded = JSON.stringify({ id: 'resp_abc12345', count: 3, padding: 'x'.repeat(3000) });
  assert.equal((await streamed('/transcribe/result', small, baseEnv())).status, 200);
  assert.equal((await streamed('/transcribe/cancel', small, baseEnv())).status, 200);
  assert.equal(fetchMock.mock.callCount(), 2);
  assert.equal((await streamed('/transcribe/result', padded, baseEnv())).status, 400);
  assert.equal((await streamed('/transcribe/cancel', padded, baseEnv())).status, 400);
  assert.equal((await post('/transcribe/result', JSON.parse(padded), baseEnv())).status, 400);
  assert.equal(fetchMock.mock.callCount(), 2);
});

test('a request around midnight is counted in one day: the visitor\'s share, the day\'s count and the cleanup agree', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ id: 'resp_abc12345' }));
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-25T23:59:59.900Z') });
  const env = { ...baseEnv(), TRANSCRIBE_VISITOR_DAILY_LIMIT: '3' };
  // The day turns while the first counter is being written.
  const db = env.QUADRANT_DB;
  let turned = false;
  env.QUADRANT_DB = { rows: db.rows, prepare: sql => ({ bind: (...args) => {
    const bound = db.prepare(sql).bind(...args);
    return { run: bound.run, first: async () => { const row = await bound.first(); if (!turned) { turned = true; t.mock.timers.setTime(Date.parse('2026-12-26T00:00:00.200Z')); } return row; } };
  } }) };
  assert.equal((await from('203.0.113.7', { audio: wav(2), instrument: 'piano', notes }, env)).status, 202);
  assert.equal(turned, true);
  assert.deepEqual(db.rows().map(row => row.day.replace(/[0-9a-f]{16}/, 'NAME')), ['transcribe:2026-12-25', 'visitor-quick:NAME:2026-12-25']);
});

test('the daily timer deletes the visitor counts of days that have passed, and nothing else', async () => {
  const env = baseEnv();
  const today = new Date().toISOString().slice(0, 10);
  const add = day => env.QUADRANT_DB.prepare('INSERT INTO quadrant_daily (day, calls) VALUES (?1, 2)').bind(day).run();
  for (const day of ['visitor-quick:0123456789abcdef:2026-01-01', 'visitor-deep:0123456789abcdef:2026-01-01', 'transcribe:2026-01-01', '2026-01-01',
    'visitor-quick:0123456789abcdef:' + today]) await add(day);
  await worker.scheduled({ cron: '20 0 * * *' }, env);
  assert.deepEqual(env.QUADRANT_DB.rows().map(row => row.day), ['2026-01-01', 'transcribe:2026-01-01', 'visitor-quick:0123456789abcdef:' + today]);
  // A Worker without the database has nothing to clear.
  await worker.scheduled({}, { ...env, QUADRANT_DB: undefined });
});

// ── Whole songs, for the holders of a key ─────────────────────────────────────────────────────────
const SONG_KEY = 'a-key-of-at-least-16-characters';
const songEnv = () => ({ ...baseEnv(), TRANSCRIBE_SONG_KEYS: 'another-key-0123456789, ' + SONG_KEY, TRANSCRIBE_SONG_DAILY_LIMIT: '2' });
const wavBytes = (seconds, rate) => Buffer.from(wav(seconds, rate).split(',')[1], 'base64');
const postSong = (bytes, env, key = SONG_KEY, type = 'audio/wav') => worker.fetch(new Request('https://w.test/transcribe/song', {
  method: 'POST', headers: { Origin: origin, 'Content-Type': type, ...(key ? { 'X-Song-Key': key } : {}) }, body: bytes,
}), env);
const songAnswer = {
  usable: true, summary: '慢歌，和弦有把握', tempo_bpm: 118.04, meter_beats: 4, meter_unit: 4, key_tonic: 'E', key_mode: 'minor', first_downbeat: 1.25,
  guitar_capo: 2, guitar_shapes: [{ chord: 'Em', shape: 'Dm' }, { chord: 'not a chord!', shape: 'C' }],
  melody: [[10, 10.3, 64], [10.35, 11, 66.2], [12, 12.5, 59], [-1, 2, 60], [500, 501, 60], [20, 19, 60], [30, 31, 200]],
  chords: [{ start: 1.25, end: 5, chord: 'Em' }, { start: 5, end: 9, chord: 'C/G' }, { start: 9, end: 12, chord: 'N' }, { start: 12, end: 14, chord: '<script>' }],
  sections: [{ start: 0, end: 9, name: 'intro' }, { start: 9, end: 60, name: 'verse' }],
};

test('/transcribe/song takes the whole recording from a key holder, uploads it for the sandbox and starts one run', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url: String(url), init });
    return String(url).endsWith('/files') ? Response.json({ id: 'file_song1' }) : Response.json({ id: 'resp_song12345', status: 'queued' });
  });
  const env = songEnv();
  const response = await postSong(wavBytes(60), env);
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { id: 'resp_song12345' });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].init.body.get('file').size, 44 + 60 * UPLOAD_SAMPLE_RATE * 2);
  assert.equal(calls[0].init.body.get('expires_after[seconds]'), '7200');
  const sent = JSON.parse(calls[1].init.body);
  // Stored, so that it can be collected long after it ends; and a sandbox with room for a whole song.
  assert.deepEqual([sent.background, sent.store], [true, true]);
  assert.equal(sent.tools[0].type, 'code_interpreter');
  assert.equal(sent.tools[0].container.memory_limit, '4g');
  assert.deepEqual(sent.tools[0].container.file_ids, ['file_song1']);
  assert.equal(sent.input[0].content[0].file_id, 'file_song1');
  assert.match(sent.instructions, /60 seconds long/);
  assert.match(sent.instructions, /Do not recall or reconstruct a published chord chart/);
  assert.ok(sent.max_tool_calls > 0 && sent.max_output_tokens > 0);
  assert.deepEqual(env.QUADRANT_DB.rows().map(row => [row.day.slice(0, 16), row.calls]), [['transcribe-song:', 1]]);
});

test('/transcribe/song without the right key reads nothing, counts nothing and calls nobody', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  const env = songEnv();
  for (const key of [null, 'short', SONG_KEY + 'x', 'another-key-012345678']) assert.equal((await postSong(wavBytes(60), env, key)).status, 403);
  // No keys set, or only ones too short to be keys: nobody gets in.
  assert.equal((await postSong(wavBytes(60), { ...songEnv(), TRANSCRIBE_SONG_KEYS: '' })).status, 403);
  assert.equal((await postSong(wavBytes(60), { ...songEnv(), TRANSCRIBE_SONG_KEYS: 'short' }, 'short')).status, 403);
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.deepEqual(env.QUADRANT_DB.rows(), []);
  // The second key of the list works as well as the first.
  t.mock.method(globalThis, 'fetch', async url => String(url).endsWith('/files') ? Response.json({ id: 'file_song1' }) : Response.json({ id: 'resp_song12345' }));
  assert.equal((await postSong(wavBytes(60), env, 'another-key-0123456789')).status, 202);
});

test('/transcribe/song refuses what is not a song-length WAV, is off without a daily count, and stops at the count', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async url => String(url).endsWith('/files') ? Response.json({ id: 'file_song1' }) : Response.json({ id: 'resp_song12345' }));
  const env = songEnv();
  assert.equal((await postSong(wavBytes(10), env)).status, 400);                      // too short to be a song
  assert.equal((await postSong(wavBytes(60, 44100), env)).status, 400);               // not the rate the page encodes
  assert.equal((await postSong(Buffer.from('not a wav at all, just text '.repeat(40)), env)).status, 400);
  assert.equal((await postSong(wavBytes(60), env, SONG_KEY, 'application/json')).status, 415);
  assert.equal((await postSong(wavBytes(SONG_MAX_SECONDS + 5), env)).status, 400);    // longer than a song may be
  assert.equal((await postSong(Buffer.concat([wavBytes(60), Buffer.alloc(SONG_MAX_BYTES)]), env)).status, 400);   // more bytes than the longest song
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.deepEqual(env.QUADRANT_DB.rows(), []);
  assert.equal((await postSong(wavBytes(60), { ...songEnv(), TRANSCRIBE_SONG_DAILY_LIMIT: '0' })).status, 503);
  assert.equal((await postSong(wavBytes(60), env)).status, 202);
  assert.equal((await postSong(wavBytes(60), env)).status, 202);
  const third = await postSong(wavBytes(60), env);
  assert.equal(third.status, 429);
  assert.match((await third.json()).error, /名额用完了/);
  // A short recording's counts are untouched by songs.
  assert.equal(env.QUADRANT_DB.rows().length, 1);
});

test('/transcribe/song gives the day its slot back when the recording never reached OpenAI, and only then', async t => {
  const env = songEnv();
  const count = () => env.QUADRANT_DB.rows().map(row => row.calls);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'down' }, { status: 500 }));
  for (let i = 0; i < 3; i++) assert.equal((await postSong(wavBytes(60), env)).status, 503);
  assert.deepEqual(count(), [0]);
  // The file went up and the start failed: a run may exist, so the slot stays taken.
  t.mock.method(globalThis, 'fetch', async url => String(url).endsWith('/files') ? Response.json({ id: 'file_song1' }) : Response.json({}, { status: 500 }));
  assert.equal((await postSong(wavBytes(60), env)).status, 503);
  assert.deepEqual(count(), [1]);
  // Refusals raise the count past the limit; a slot given back after them is still a free slot.
  let release; const gate = new Promise(resolve => { release = resolve; });
  t.mock.method(globalThis, 'fetch', async () => { await gate; return Response.json({ error: 'down' }, { status: 500 }); });
  const slow = postSong(wavBytes(60), env);              // takes the day's second and last slot; its upload hangs
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal((await postSong(wavBytes(60), env)).status, 429);
  assert.deepEqual(count(), [3]);
  release();
  assert.equal((await slow).status, 503);
  assert.deepEqual(count(), [1]);
});

test('/transcribe/song/forget deletes a run\'s stored response, and says so when it could not', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json({ id: 'resp_song12345', deleted: true }));
  assert.deepEqual(await (await post('/transcribe/song/forget', { id: 'resp_song12345' }, songEnv())).json(), { state: 'forgotten' });
  assert.deepEqual([upstream.mock.calls[0].arguments[0], upstream.mock.calls[0].arguments[1].method], ['https://api.openai.com/v1/responses/resp_song12345', 'DELETE']);
  // Already gone is as good as deleted.
  t.mock.method(globalThis, 'fetch', async () => Response.json({}, { status: 404 }));
  assert.equal((await post('/transcribe/song/forget', { id: 'resp_song12345' }, songEnv())).status, 200);
  t.mock.method(globalThis, 'fetch', async () => Response.json({}, { status: 500 }));
  assert.equal((await post('/transcribe/song/forget', { id: 'resp_song12345' }, songEnv())).status, 502);
  const none = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  assert.equal((await post('/transcribe/song/forget', { id: 'nope' }, songEnv())).status, 400);
  assert.equal(none.mock.callCount(), 0);
});

test('a song\'s sections cover it from the start with no holes, so every chord is in one', () => {
  const song = tidySong({ ...songAnswer, sections: [{ start: 9, end: 30, name: 'verse' }, { start: 40, end: 60, name: 'chorus' }] }, 200);
  assert.deepEqual(song.sections, [{ start: 0, end: 40, label: '主歌' }, { start: 40, end: 60, label: '副歌' }]);
  assert.deepEqual(tidySong({ ...songAnswer, sections: [] }, 200).sections, [{ start: 0, end: 200, label: '全曲' }]);
});

test('/transcribe/song/check says whether a key opens the route, before anything is uploaded', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  assert.deepEqual(await (await post('/transcribe/song/check', { key: SONG_KEY }, songEnv())).json(), { ok: true });
  assert.equal((await post('/transcribe/song/check', { key: 'wrong-key-0123456789' }, songEnv())).status, 403);
  assert.equal((await post('/transcribe/song/check', {}, songEnv())).status, 403);
  assert.equal((await post('/transcribe/song/check', { key: SONG_KEY }, { ...songEnv(), TRANSCRIBE_SONG_DAILY_LIMIT: '' })).status, 503);
  assert.equal((await post('/transcribe/song/check', { key: SONG_KEY }, { ...songEnv(), REVIEW_LIMIT: { limit: async () => ({ success: false }) } })).status, 429);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('/transcribe/song/result waits while the run works, then returns the song with rows that cannot be right dropped', async t => {
  const env = songEnv();
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json({ id: 'resp_song12345', status: 'in_progress' }));
  assert.deepEqual(await (await post('/transcribe/song/result', { id: 'resp_song12345', seconds: 200 }, env)).json(), { state: 'working' });
  upstream.mock.mockImplementation(async () => Response.json({ status: 'completed', usage: {}, output: [
    { type: 'code_interpreter_call' }, { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(songAnswer) }] }] }));
  const { state, song } = await (await post('/transcribe/song/result', { id: 'resp_song12345', seconds: 200 }, env)).json();
  assert.equal(state, 'done');
  assert.equal(song.kind, 'sung');
  assert.deepEqual(song.sheet, { tempo: 118, meter: [4, 4], key: { tonic: 'E', minor: true }, downbeat: 1.25 });
  // The second note follows the first within an eighth note, so the first is held up to it; pitches are whole numbers.
  assert.deepEqual(song.notes, [{ onset: 10, offset: 10.35, pitch: 64 }, { onset: 10.35, offset: 11, pitch: 66 }, { onset: 12, offset: 12.5, pitch: 59 }]);
  assert.deepEqual(song.chords.map(c => c.chord), ['Em', 'C/G', 'N']);
  assert.deepEqual(song.sections, [{ start: 0, end: 9, label: '前奏' }, { start: 9, end: 60, label: '主歌' }]);
  assert.equal(song.capo, 2);
  assert.deepEqual(song.shapes, { Em: 'Dm' });
  assert.equal(song.meter, '4/4');
  assert.equal(song.writtenShift, 0);
  assert.ok(song.pad.length > 0);
});

test('/transcribe/song/result turns every other ending into a message, and passes nothing else through', async t => {
  const env = songEnv();
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }));
  const ask = () => post('/transcribe/song/result', { id: 'resp_song12345', seconds: 200 }, env);
  assert.equal((await ask()).status, 502);
  const answer = body => upstream.mock.mockImplementation(async () => Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(body) }] }] }));
  answer({ ...songAnswer, usable: false, melody: [], chords: [] });
  assert.equal((await ask()).status, 422);
  answer({ ...songAnswer, melody: [] });               // chords with no melody is not a song
  assert.equal((await ask()).status, 422);
  answer({ usable: true, notes: [[0, 1, 60]] });       // a short recording's answer, asked for through this route
  assert.equal((await ask()).status, 404);
  upstream.mock.mockImplementation(async () => new Response('gone', { status: 404 }));
  assert.equal((await ask()).status, 404);
  upstream.mock.mockImplementation(async () => { throw new TypeError('network'); });
  assert.equal((await ask()).status, 503);
  // Malformed requests never reach the model service.
  const before = upstream.mock.callCount();
  assert.equal((await post('/transcribe/song/result', { id: 'nope', seconds: 200 }, env)).status, 400);
  assert.equal((await post('/transcribe/song/result', { id: 'resp_song12345', seconds: 5 }, env)).status, 400);
  assert.equal((await post('/transcribe/song/result', { id: 'resp_song12345' }, env)).status, 400);
  assert.equal(upstream.mock.callCount(), before);
});

test('the preflight for a song lets its key header through', async () => {
  const response = await worker.fetch(new Request('https://w.test/transcribe/song', { method: 'OPTIONS', headers: { Origin: origin } }), songEnv());
  assert.equal(response.status, 204);
  assert.match(response.headers.get('Access-Control-Allow-Headers'), /X-Song-Key/);
});
