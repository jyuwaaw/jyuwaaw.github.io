import { toyStatsId } from '../lib/toys.mjs';
import { viewWeek } from '../workers/photo-likes/week.mjs';

// Dev only. Shared by tabs on this server, never sent to the live Worker.
const id = toyStatsId('juben');
const counts = new Map();
let total = 0;

export async function POST({ request, params, url }) {
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || request.headers.get('origin') !== url.origin)
    return new Response(null, { status: 403 });
  const record = params.id === id;
  if (!record && params.id !== 'query') return new Response(null, { status: 404 });
  const today = new Date().toISOString().slice(0, 10);
  if (record) {
    counts.set(today, (counts.get(today) || 0) + 1);
    total++;
  }
  const daily = viewWeek(today, Array.from(counts, ([day, count]) => ({ day, count })));
  return Response.json({ views: record ? total : { [id]: total }, daily }, { headers: { 'Cache-Control': 'no-store' } });
}
