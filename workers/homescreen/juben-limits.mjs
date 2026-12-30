// Allocate both counters in one SQLite write. A request blocked by either cap
// consumes neither the visitor's nor the site's remaining budget.
export async function reserveJuben(env, kind, visitor, now = new Date()) {
  if (!['image','text'].includes(kind) || !env.QUADRANT_DB || !visitor) return false;
  const cap = Number(kind==='image' ? env.JUBEN_IMAGE_LIMIT : env.JUBEN_TEXT_LIMIT);
  const share = Number(kind==='image' ? env.JUBEN_IMAGE_VISITOR_LIMIT : env.JUBEN_TEXT_VISITOR_LIMIT);
  if (![cap,share].every(limit=>Number.isSafeInteger(limit) && limit>0)) return false;
  const day = now.toISOString().slice(0,10);
  const siteKey = 'juben-' + kind + ':' + day;
  const visitorKey = 'visitor-juben-' + kind + ':' + visitor + ':' + day;
  const result = await env.QUADRANT_DB.prepare(`
    WITH requested(day, cap) AS (VALUES (?1, ?3), (?2, ?4)),
    eligible AS MATERIALIZED (
      SELECT 1 WHERE NOT EXISTS (
        SELECT 1 FROM requested JOIN quadrant_daily USING (day)
        WHERE calls >= cap
      )
    )
    INSERT INTO quadrant_daily (day, calls)
    SELECT day, 1 FROM requested CROSS JOIN eligible WHERE 1
    ON CONFLICT (day) DO UPDATE SET calls = calls + 1
    RETURNING day, calls
  `).bind(siteKey, visitorKey, cap, share).all();
  return result.results.length === 2;
}

// In development only loopback requests are accepted, so the local address
// shares one counter. It expires at the same UTC boundary as the worker.
export function localBudget() {
  let day;
  let used;
  return (kind, now = new Date()) => {
    const current = now.toISOString().slice(0,10);
    if (current !== day) { day = current; used = {image:0,text:0}; }
    if (!['image','text'].includes(kind) || used[kind]>=10) return false;
    used[kind]++;
    return true;
  };
}
