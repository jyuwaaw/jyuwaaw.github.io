// Real logos for chart items. The model says where each one lives (item.find):
// an App Store app name for brands, a Simple Icons slug for tech, or nothing.
// Both sources send Access-Control-Allow-Origin: *, so the page can draw them on
// its canvas and still save the image. Anything not found keeps its emoji.
//
// This runs in the visitor's browser (and in make-presets.mjs for the ready-made
// topics), not in the Worker: the App Store search API rate-limits per IP, and every
// Worker shares Cloudflare's addresses.
export const norm = s => String(s || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export async function findLogo(item, store, take) {
  const { source, name } = item.find || {};
  if (source === 'simpleicons' && /^[a-z0-9]+$/.test(name || '')) {
    const response = await take(`https://cdn.simpleicons.org/${name}`, { method: 'HEAD' });
    return response?.ok ? { url: `https://cdn.simpleicons.org/${name}`, kind: 'mark' } : null;
  }
  if (source !== 'app' || !name) return null;
  // Only accept an app whose name contains the brand: search also returns delivery and travel apps.
  const keys = [norm(name), norm(item.name)].filter(k => k.length >= 2);
  // Some apps are missing from a region's store (ChatGPT is not in China's), so try the US store last.
  for (const country of store === 'us' ? ['us'] : [store, 'us']) {
    const response = await take('https://itunes.apple.com/search?' +
      new URLSearchParams({ term: name, country, entity: 'software', limit: '5' }));
    if (!response?.ok) return null;
    const { results = [] } = await response.json();
    const match = results.find(app => {
      const title = norm(app.trackName);
      return title.length >= 2 && keys.some(k => title.includes(k) || k.includes(title));
    });
    const art = match?.artworkUrl512 || match?.artworkUrl100;
    if (art) return { url: art.replace(/\/\d+x\d+bb\.(jpg|png)$/, '/256x256bb.jpg'), kind: 'app' };
  }
  return null;
}

// Looks up every item that asks for a logo, a few at a time, and reports each find as it
// lands so the chart can fill in progressively. The App Store allows a burst of searches and
// then roughly 20 a minute, so when it refuses, wait and carry on (up to `pauses` times)
// before giving up on the rest.
export async function findLogos(items, store, { concurrency = 3, onFound = () => {}, pauses = 0, pauseMs = 20000 } = {}) {
  let refused = false, waiting = null;
  const take = async (url, init) => {
    for (;;) {
      if (waiting) await waiting;
      if (refused) return null;
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(8000) }).catch(() => null);
      if (!response || (response.status !== 403 && response.status !== 429)) return response;
      if (!waiting) {
        if (pauses-- <= 0) { refused = true; return null; }
        waiting = new Promise(resolve => setTimeout(resolve, pauseMs)).then(() => { waiting = null; });
      }
    }
  };
  const todo = items.map((item, i) => i).filter(i => items[i].find && items[i].find.source !== 'none' && !items[i].logo);
  const found = new Array(items.length).fill(null);
  const worker = async () => {
    while (todo.length) {
      const i = todo.shift();
      found[i] = await findLogo(items[i], store, take).catch(() => null);
      if (found[i]) onFound(i, found[i]);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  return { found, refused };
}
