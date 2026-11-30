import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from '../workers/homescreen/index.mjs';
import { takeDailySlot } from '../workers/homescreen/quadrant.mjs';

// The smallest D1 stand-in the cap needs: prepare().bind().first().
function fakeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../workers/homescreen/migrations/0001_quadrant_daily.sql', import.meta.url), 'utf8'));
  return { prepare: sql => ({ bind: (...args) => ({ first: async () => db.prepare(sql).get(...args) ?? null }) }) };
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
