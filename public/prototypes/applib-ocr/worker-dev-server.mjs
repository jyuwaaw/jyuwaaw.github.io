// PROTOTYPE — throwaway. Serves workers/homescreen locally on :8787 with the
// OpenAI key from .env.local, so the prototype page can call /quadrant
// without deploying anything.
// Run from the repo root: node --env-file=.env.local public/prototypes/applib-ocr/worker-dev-server.mjs
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from '../../../workers/homescreen/index.mjs';

// In-memory stand-in for the D1 daily counter; resets when this server restarts.
const db = new DatabaseSync(':memory:');
db.exec(readFileSync(new URL('../../../workers/homescreen/migrations/0001_quadrant_daily.sql', import.meta.url), 'utf8'));
const QUADRANT_DB = { prepare: sql => ({ bind: (...args) => ({ first: async () => db.prepare(sql).get(...args) ?? null }) }) };

const env = {
  ALLOWED_ORIGINS: 'http://localhost:3000,http://192.168.0.161:3000',
  OPENAI_MODEL: process.env.OPENAI_MODEL || 'gpt-5.4-mini',
  OPENAI_API_KEY: process.env.OPENAI_API_KEY,
  QUADRANT_EFFORT: process.env.QUADRANT_EFFORT || 'medium',
  QUADRANT_MODEL: process.env.QUADRANT_MODEL || 'gpt-6.2-sol',
  QUADRANT_DAILY_LIMIT: '1000',
  REVIEW_DAILY_LIMIT: '1000',
  REVIEW_VISITOR_DAILY_LIMIT: '0',
  QUADRANT_DB,
  REVIEW_LIMIT: { limit: async () => ({ success: true }) },
};

createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const request = new Request('http://localhost:8787' + req.url, {
    method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body,
  });
  const started = Date.now();
  // Dev only: ?model=…&effort=… picks the quadrant model per request, to compare models from the page.
  const query = new URL(request.url).searchParams;
  const response = await worker.fetch(request, { ...env, QUADRANT_MODEL: query.get('model') || env.QUADRANT_MODEL, QUADRANT_EFFORT: query.get('effort') || env.QUADRANT_EFFORT });
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
  console.log(`${req.method} ${req.url} → ${response.status} in ${((Date.now() - started) / 1000).toFixed(1)} s`);
}).listen(8787, () => console.log('worker dev server on :8787'));
