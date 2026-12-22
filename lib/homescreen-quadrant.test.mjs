import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from '../workers/homescreen/index.mjs';
import { takeDailySlot } from '../workers/homescreen/quadrant.mjs';
import { forgetVisitors } from '../workers/homescreen/transcribe.mjs';

// The smallest D1 stand-in the caps need: prepare().bind().first() and .run(), and a look at what is stored.
function fakeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../workers/homescreen/migrations/0001_quadrant_daily.sql', import.meta.url), 'utf8'));
  return { rows: () => db.prepare('SELECT day, calls FROM quadrant_daily ORDER BY day').all().map(row => ({ ...row })),
    prepare: sql => ({ bind: (...args) => ({ first: async () => db.prepare(sql).get(...args) ?? null,
      run: async () => { db.prepare(sql).run(...args); } }) }) };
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

// /review: the roast. One small JPEG is enough for the route to reach the day's count.
const shot = 'data:image/jpeg;base64,/9j/AAAA';
const roast = { usable: true, layout: { kind: 'sparse' }, title: '', roast: '', scores: {}, traits: [], points: [] };
const answered = () => Response.json({ status: 'completed', output: [{ content: [{ type: 'output_text', text: JSON.stringify(roast) }] }] });
const review = (env, body = { images: [shot] }, address) => worker.fetch(new Request('https://w.test/review', {
  method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...(address ? { 'CF-Connecting-IP': address } : {}) }, body: JSON.stringify(body),
}), { ALLOWED_ORIGINS: origin, OPENAI_API_KEY: 'unused', REVIEW_LIMIT: { limit: async () => ({ success: true }) }, ...env });

test('/review refuses without a cap and stops before the model once the day is full', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => { throw new Error('model must not be called'); });
  assert.equal((await review({})).status, 503);
  assert.equal((await review({ QUADRANT_DB: fakeD1() })).status, 503);
  assert.equal((await review({ QUADRANT_DB: fakeD1(), REVIEW_DAILY_LIMIT: '0' })).status, 503);
  const db = fakeD1();
  await takeDailySlot(db, 1, new Date(), 'review:');
  const full = await review({ QUADRANT_DB: db, REVIEW_DAILY_LIMIT: '1' });
  assert.equal(full.status, 429);
  assert.match((await full.json()).error, /今天的点评额度用完了/);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('/review has a day of its own: the chart does not use it up, and a request it turns away takes nothing', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => answered());
  const db = fakeD1();
  const env = { QUADRANT_DB: db, REVIEW_DAILY_LIMIT: '1', QUADRANT_DAILY_LIMIT: '1' };
  // The chart's day is full; the roast's is not.
  await takeDailySlot(db, 1);
  // No screenshots: refused before the day is counted.
  assert.equal((await review(env, { images: [] })).status, 400);
  assert.equal((await review(env)).status, 200);
  assert.equal((await review(env)).status, 429);
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('the minute limit counts an IPv6 visitor by the /64, on /review and /quadrant as on /transcribe', async t => {
  t.mock.method(globalThis, 'fetch', async () => answered());
  const keys = [];
  const env = { QUADRANT_DB: fakeD1(), REVIEW_DAILY_LIMIT: '9', QUADRANT_DAILY_LIMIT: '9', REVIEW_LIMIT: { limit: async ({ key }) => { keys.push(key); return { success: true }; } } };
  await review(env, undefined, '2001:db8:1:2:aaaa::1');
  await review(env, undefined, '2001:db8:1:2:bbbb::2');
  await worker.fetch(new Request('https://w.test/quadrant', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': '2001:db8:1:2:cccc::3' }, body: JSON.stringify({ names }),
  }), { ALLOWED_ORIGINS: origin, OPENAI_API_KEY: 'unused', ...env }).catch(() => {});
  assert.deepEqual(keys, ['2001:db8:1:2::/64', '2001:db8:1:2::/64', '2001:db8:1:2::/64']);
});

test('/review gives each visitor a share of the day, and a visitor past it takes nothing from everybody', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => answered());
  const env = { QUADRANT_DB: fakeD1(), REVIEW_DAILY_LIMIT: '3', REVIEW_VISITOR_DAILY_LIMIT: '2' };
  const one = '203.0.113.7', other = '203.0.113.8';
  assert.deepEqual([(await review(env, undefined, one)).status, (await review(env, undefined, one)).status], [200, 200]);
  const past = await review(env, undefined, one);
  assert.equal(past.status, 429);
  assert.match((await past.json()).error, /你今天的点评次数用完了/);
  // The day had three and the first visitor used two: the third is still there for somebody else.
  assert.equal((await review(env, undefined, other)).status, 200);
  const full = await review(env, undefined, other);
  assert.equal(full.status, 429);
  assert.match((await full.json()).error, /今天的点评额度用完了/);
  assert.equal(fetchMock.mock.callCount(), 3);
});

test('/review counts a visitor by network and keeps no address: a digest per day, gone the day after', async t => {
  t.mock.method(globalThis, 'fetch', async () => answered());
  const db = fakeD1();
  const env = { QUADRANT_DB: db, REVIEW_DAILY_LIMIT: '9', REVIEW_VISITOR_DAILY_LIMIT: '1' };
  // Two addresses of one IPv6 /64 are one visitor.
  assert.equal((await review(env, undefined, '2001:db8:1:2:aaaa::1')).status, 200);
  assert.equal((await review(env, undefined, '2001:db8:1:2:bbbb::2')).status, 429);
  const today = new Date().toISOString().slice(0, 10);
  const stored = db.rows().map(row => row.day);
  assert.deepEqual(stored.map(day => day.replace(/[0-9a-f]{16}/, 'NAME')), ['review:' + today, 'visitor-review:NAME:' + today]);
  assert.ok(stored.every(day => !day.includes('2001') && !day.includes('db8')));
  // The daily clean-up takes it once its day has passed, and leaves the day's own count.
  await forgetVisitors(db, new Date(Date.now() + 86400000));
  assert.deepEqual(db.rows().map(row => row.day), ['review:' + today]);
});

test('/review keeps no share where none is set', async t => {
  t.mock.method(globalThis, 'fetch', async () => answered());
  for (const share of [undefined, '0']) {
    const db = fakeD1();
    const env = { QUADRANT_DB: db, REVIEW_DAILY_LIMIT: '9', ...(share ? { REVIEW_VISITOR_DAILY_LIMIT: share } : {}) };
    assert.deepEqual([(await review(env, undefined, '203.0.113.7')).status, (await review(env, undefined, '203.0.113.7')).status], [200, 200]);
    assert.equal(db.rows().length, 1);
  }
});
