import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from '../workers/homescreen/index.mjs';
import { takeDailySlot } from '../workers/homescreen/quadrant.mjs';

// The smallest D1 stand-in these routes need: prepare().bind().first() / .run().
function fakeD1() {
  const db = new DatabaseSync(':memory:');
  for (const file of ['0001_quadrant_daily.sql', '0002_topic_cache.sql'])
    db.exec(readFileSync(new URL('../workers/homescreen/migrations/' + file, import.meta.url), 'utf8'));
  return { prepare: sql => ({ bind: (...args) => ({
    first: async () => db.prepare(sql).get(...args) ?? null,
    run: async () => db.prepare(sql).run(...args),
  }) }) };
}

test('daily slots run out at the limit and come back the next UTC day', async () => {
  const db = fakeD1();
  const day1 = new Date('2026-11-29T23:59:00Z'), day2 = new Date('2026-11-30T00:01:00Z');
  assert.deepEqual([await takeDailySlot(db, 2, day1), await takeDailySlot(db, 2, day1), await takeDailySlot(db, 2, day1)], [true, true, false]);
  assert.equal(await takeDailySlot(db, 2, day2), true);
});

const origin = 'https://jyuwaaw.github.io';
const names = Array.from({ length: 10 }, (_, i) => 'App ' + i);
const call = env => worker.fetch(new Request('https://w.test/quadrant', {
  method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ names }),
}), { ALLOWED_ORIGINS: origin, OPENAI_API_KEY: 'unused', REVIEW_LIMIT: { limit: async () => ({ success: true }) }, ...env });

test('/quadrant refuses without a cap and stops before the model once the day is full', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => { throw new Error('model must not be called'); });
  assert.equal((await call({})).status, 503);
  assert.equal((await call({ QUADRANT_DB: fakeD1() })).status, 503);
  const db = fakeD1();
  await takeDailySlot(db, 1);
  const full = await call({ QUADRANT_DB: db, QUADRANT_DAILY_LIMIT: '1' });
  assert.equal(full.status, 429);
  assert.match((await full.json()).error, /画满/);
  assert.equal(fetchMock.mock.callCount(), 0);
});

const askTopic = (topic, env) => worker.fetch(new Request('https://w.test/topic', {
  method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ topic }),
}), { ALLOWED_ORIGINS: origin, OPENAI_API_KEY: 'unused', REVIEW_LIMIT: { limit: async () => ({ success: true }) }, QUADRANT_DAILY_LIMIT: '5', ...env });

// A model reply in the Responses API shape, with ten items scored on one theme.
const modelReply = (usable) => Response.json({ status: 'completed', usage: {}, output: [{ content: [{ type: 'output_text', text: JSON.stringify({
  usable,
  themes: usable ? [{ title: '标题', caption: '一句吐槽', axes: { x: { low: '左', high: '右' }, y: { low: '下', high: '上' } } }] : [],
  items: usable ? Array.from({ length: 10 }, (_, i) => ({ name: '条目' + i, emoji: '🧋', x1: i * 11, y1: 140, x2: 0, y2: 0, x3: 0, y3: 0 })) : [],
}) }] }] });

test('/topic asks the model once per topic and serves repeats from the cache', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => modelReply(true));
  const db = fakeD1();
  const first = await askTopic('  奶茶品牌 ', { QUADRANT_DB: db });
  assert.equal(first.status, 200);
  const chart = await first.json();
  assert.equal(chart.items.length, 10);
  assert.deepEqual(chart.themes[0].points[2], { x: 22, y: 100 });
  const again = await askTopic('奶茶品牌', { QUADRANT_DB: db });
  assert.deepEqual(await again.json(), chart);
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('/topic rejects empty or long topics and does not cache refusals', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => modelReply(false));
  const db = fakeD1();
  assert.equal((await askTopic('', { QUADRANT_DB: db })).status, 400);
  assert.equal((await askTopic('长'.repeat(41), { QUADRANT_DB: db })).status, 400);
  assert.equal((await askTopic('我们班同学', { QUADRANT_DB: db })).status, 422);
  assert.equal((await askTopic('我们班同学', { QUADRANT_DB: db })).status, 422);
  assert.equal(fetchMock.mock.callCount(), 2);
});

test('logo search skips unrelated apps and falls back to the emoji when nothing matches', async () => {
  const { findLogo } = await import('../public/prototypes/topic-quadrant/logos.js');
  const store = results => async () => Response.json({ results });
  const art = 'https://is1-ssl.mzstatic.com/image/thumb/x/AppIcon/512x512bb.jpg';
  const airChina = { name: '国航', find: { source: 'app', name: '中国国航' } };
  assert.deepEqual(await findLogo(airChina, 'cn', store([{ trackName: '航旅纵横-民航官方直销平台', artworkUrl512: 'wrong' },
    { trackName: '中国国航-凤凰知音会员的行程管家', artworkUrl512: art }])),
  { url: art.replace('512x512bb', '256x256bb'), kind: 'app' });
  assert.equal(await findLogo({ name: '益禾堂', find: { source: 'app', name: '益禾堂' } }, 'cn', store([{ trackName: '瑞幸咖啡', artworkUrl512: art }])), null);
  assert.equal(await findLogo({ name: 'C#', find: { source: 'simpleicons', name: 'csharp' } }, 'us', async () => new Response(null, { status: 404 })), null);
  assert.equal(await findLogo({ name: '数学', find: { source: 'none', name: '' } }, 'cn', async () => { throw new Error('no lookup expected'); }), null);
});
