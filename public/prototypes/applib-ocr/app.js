// PROTOTYPE — throwaway. Question: can on-device OCR + icon cropping read a
// whole iOS App Library list from a screen recording well enough that we only
// need to send app names (not screenshots) to the model?
// URL params: ?video=samples/x.mov | ?images=a.png,b.png  &truth=samples/t.json
'use strict';
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const logLines = [];
// On a phone opening the Mac's dev server over Wi-Fi, mirror logs and the result to report-server.mjs on
// the Mac. Never on localhost or the public site: the report includes app names.
const reportTo = /^(192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)$/.test(location.hostname) ? `http://${location.hostname}:3099` : null;
function send(path, body) {
  if (reportTo) fetch(reportTo + path, { method: 'POST', body, keepalive: body.length < 60000 }).catch(() => {});
}
window.addEventListener('error', e => log('页面错误：' + e.message));
window.addEventListener('unhandledrejection', e => log('未处理的错误：' + (e.reason?.message || e.reason)));
function log(...parts) {
  const line = parts.join(' ');
  logLines.push(line); console.log(line);
  send('/log', line);
  $('log').textContent = logLines.join('\n');
  $('log').scrollTop = 1e9;
}

const state = { entries: [], truth: null, stats: {}, geo: null };
const CJK = /[㐀-鿿豈-﫿]/;
function clean(text) {
  return text.replace(/\s+/g, ' ').trim()
    .replace(/(?<=[㐀-鿿])\s+(?=[㐀-鿿0-9])|(?<=[0-9])\s+(?=[㐀-鿿])/g, '')
    .replace(/^[|｜\\/·•.,:;'"`~_\-]+|[|｜\\/·•.,:;'"`~_\-]+$/g, '').trim();
}
const norm = (s) => s.toLowerCase().replace(/\s+/g, '');
function lev(a, b) {
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return d[b.length];
}
const similar = (a, b) => { a = norm(a); b = norm(b); return 1 - lev(a, b) / Math.max(a.length, b.length, 1); };

// ---------- pixels ----------
function canvasOf(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
// White text on a dark list reads better to Tesseract as black on white.
function ocrCanvas(src, sx, sy, sw, sh, scale) {
  const c = canvasOf(Math.round(sw * scale), Math.round(sh * scale));
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
  const img = ctx.getImageData(0, 0, c.width, c.height), p = img.data;
  let sum = 0;
  for (let i = 0; i < p.length; i += 16) sum += 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
  const dark = sum / (p.length / 16) < 128;
  for (let i = 0; i < p.length; i += 4) {
    // White text has all three channels high; a coloured, blurred background has at least one low.
    const t = dark ? Math.min(p[i], p[i + 1], p[i + 2]) : 255 - Math.max(p[i], p[i + 1], p[i + 2]);
    const v = 255 - Math.max(0, Math.min(255, (t - 110) * 2.2));
    p[i] = p[i + 1] = p[i + 2] = v;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}
// Bounding box of pixels that differ from the background colour in a region.
function blob(ctx, x, y, w, h, bg) {
  x = Math.max(0, Math.round(x)); y = Math.max(0, Math.round(y));
  w = Math.min(ctx.canvas.width - x, Math.round(w)); h = Math.min(ctx.canvas.height - y, Math.round(h));
  if (w <= 0 || h <= 0) return null;
  const p = ctx.getImageData(x, y, w, h).data;
  const rows = new Array(h).fill(0), cols = new Array(w).fill(0);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const k = (j * w + i) * 4;
    if (Math.abs(p[k] - bg[0]) + Math.abs(p[k + 1] - bg[1]) + Math.abs(p[k + 2] - bg[2]) > 60) { rows[j]++; cols[i]++; }
  }
  const span = (arr, min) => { let a = -1, b = -1; arr.forEach((v, i) => { if (v >= min) { if (a < 0) a = i; b = i; } }); return a < 0 ? null : [a, b]; };
  const r = span(rows, Math.max(3, w * 0.15)), c = span(cols, Math.max(3, h * 0.15));
  if (!r || !c) return null;
  return { x: x + c[0], y: y + r[0], w: c[1] - c[0] + 1, h: r[1] - r[0] + 1 };
}
function sharpMask(ctx, x, y, w, h) {
  const p = ctx.getImageData(x, y, w, h).data, L = new Float32Array(w * h), m = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) L[i] = 0.299 * p[i * 4] + 0.587 * p[i * 4 + 1] + 0.114 * p[i * 4 + 2];
  for (let j = 0; j < h - 1; j++) for (let i = 0; i < w - 1; i++) {
    const k = j * w + i;
    if (Math.abs(L[k + 1] - L[k]) + Math.abs(L[k + w] - L[k]) > 30) m[k] = 1;
  }
  return m;
}
function bgColor(ctx, x, y) {
  const p = ctx.getImageData(Math.max(0, Math.round(x)), Math.max(0, Math.round(y)), 1, 1).data;
  return [p[0], p[1], p[2]];
}
function iconSignature(ctx, b) {
  const c = canvasOf(8, 8), cx = c.getContext('2d', { willReadFrequently: true });
  cx.drawImage(ctx.canvas, b.x, b.y, b.w, b.h, 0, 0, 8, 8);
  return Array.from(cx.getImageData(0, 0, 8, 8).data).filter((_, i) => i % 4 !== 3);
}
const sigDistance = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
function iconUrl(ctx, b) {
  const c = canvasOf(120, 120);
  c.getContext('2d').drawImage(ctx.canvas, b.x, b.y, b.w, b.h, 0, 0, 120, 120);
  return c.toDataURL('image/png');
}

// ---------- OCR ----------
let scheduler;
async function ocrSetup(threads) {
  if (scheduler) return;
  const t = performance.now();
  scheduler = Tesseract.createScheduler();
  const workers = await Promise.all(Array.from({ length: threads }, () => Tesseract.createWorker(['chi_sim', 'eng'], 1)));
  for (const w of workers) {
    await w.setParameters({ tessedit_pageseg_mode: '11', preserve_interword_spaces: '1' });
    scheduler.addWorker(w);
  }
  log(`OCR 就绪：${threads} 个线程，${((performance.now() - t) / 1000).toFixed(1)} s（含下载中英文模型）`);
}
async function ocr(canvas, psm = '11') {
  const t = performance.now();
  const { data } = await scheduler.addJob('recognize', canvas, { tessedit_pageseg_mode: psm }, { blocks: true, text: false });
  state.stats.ocrMs = (state.stats.ocrMs || 0) + performance.now() - t;
  state.stats.ocrFrames = (state.stats.ocrFrames || 0) + 1;
  return (data.blocks || []).flatMap(b => b.paragraphs.flatMap(p => p.lines))
    .map(l => {
      // A wide gap inside a line means a second thing (a download cloud, a badge), not more name.
      const h = l.bbox.y1 - l.bbox.y0, words = [l.words[0]];
      for (const w of l.words.slice(1)) { if (w.bbox.x0 - words[words.length - 1].bbox.x1 > h * 2.5) break; words.push(w); }
      const junk = (w) => w && w.confidence < 70 && w.text.length <= 2 && !(CJK.test(w.text) && CJK.test(words[words.length - 2]?.text || ''));
      while (words.length > 1 && junk(words[words.length - 1])) words.pop();
      const text = words.every(Boolean) && words.length ? words.map(w => w.text).join(' ') : l.text;
      const x1 = words.every(Boolean) && words.length ? words[words.length - 1].bbox.x1 : l.bbox.x1;
      return { text: clean(text), conf: l.confidence, ...l.bbox, x1 };
    })
    .filter(l => l.text && l.conf > 20);
}

// ---------- calibration: learn the list's geometry from one full frame ----------
async function calibrate(frame) {
  const W = frame.width, H = frame.height, scale = Math.min(1, 1400 / H);
  const lines = (await ocr(ocrCanvas(frame, 0, 0, W, H, scale)))
    .map(l => ({ ...l, x0: l.x0 / scale, x1: l.x1 / scale, y0: l.y0 / scale, y1: l.y1 / scale }));
  const ctx = frame.getContext('2d', { willReadFrequently: true });
  // The name column is the most common left edge in the left half.
  const bins = new Map();
  for (const l of lines) if (l.x0 > W * 0.08 && l.x0 < W * 0.5) {
    const k = Math.round(l.x0 / (W * 0.02)); bins.set(k, (bins.get(k) || []).concat([l]));
  }
  const column = [...bins.values()].sort((a, b) => b.length - a.length)[0] || [];
  if (column.length < 4) return null;
  const nameLeft = column.map(l => l.x0).sort((a, b) => a - b)[Math.floor(column.length / 2)];
  const centers = column.map(l => (l.y0 + l.y1) / 2).sort((a, b) => a - b);
  const gaps = centers.slice(1).map((c, i) => c - centers[i]).sort((a, b) => a - b);
  const pitch = gaps[Math.floor(gaps.length * 0.25)];
  const regionW = Math.round(nameLeft - W * 0.01), regionH = Math.round(pitch * 0.9);
  const cols = new Array(regionW).fill(0), perLine = [];
  for (const l of column) {
    const cy = (l.y0 + l.y1) / 2, top = Math.round(cy - regionH / 2);
    if (top < 0 || top + regionH > H) continue;
    const m = sharpMask(ctx, 0, top, regionW, regionH);
    for (let j = 0; j < regionH; j++) for (let i = 0; i < regionW; i++) cols[i] += m[j * regionW + i];
    perLine.push({ m, top, cy });
  }
  const spanOf = (arr, frac) => { const max = Math.max(...arr); let a = -1, b = -1; arr.forEach((v, i) => { if (v >= max * frac) { if (a < 0) a = i; b = i; } }); return [a, b]; };
  const [ix0, ix1] = spanOf(cols, 0.2);
  const icons = [];
  for (const { m, top, cy } of perLine) {
    const rows = new Array(regionH).fill(0);
    for (let j = 0; j < regionH; j++) for (let i = ix0; i <= ix1; i++) rows[j] += m[j * regionW + i];
    const [y0, y1] = spanOf(rows, 0.2);
    if (y0 >= 0) icons.push({ x: ix0, w: ix1 - ix0 + 1, h: y1 - y0 + 1, dy: top + (y0 + y1) / 2 - cy });
  }
  if (icons.length < 3 || ix0 < 0) return null;
  const med = (k) => icons.map(i => i[k]).sort((a, b) => a - b)[Math.floor(icons.length / 2)];
  const textH = column.map(l => l.y1 - l.y0).sort((a, b) => a - b)[Math.floor(column.length / 2)];
  const firstRow = Math.min(...column.map(l => l.y0));
  const chrome = lines.filter(l => (l.y0 + l.y1) / 2 < H * 0.25 && Math.abs(l.x0 - nameLeft) > W * 0.03 && l.conf > 60 && !(l.x0 < ix1 && l.text.length <= 2));
  const headerBottom = chrome.length ? Math.max(...chrome.map(l => l.y1)) + pitch * 0.35 : firstRow - pitch * 0.5;
  const geo = { W, H, nameLeft, pitch, textH, iconX: med('x'), iconS: (med('w') + med('h')) / 2, iconDy: med('dy'),
    headerBottom, bandRight: W * 0.93, scale: Math.max(0.35, Math.min(1.5, Number(params.get('textpx') || 34) / textH)) };
  log(`标定：名字列 x=${nameLeft.toFixed(0)}，行距 ${pitch.toFixed(0)}px，图标 ${geo.iconS.toFixed(0)}px @x=${geo.iconX.toFixed(0)}，` +
    `字高 ${textH.toFixed(0)}px → OCR 缩放 ${geo.scale.toFixed(2)}，列表从 y=${headerBottom.toFixed(0)} 开始`);
  return geo;
}

// ---------- scroll tracking on the icon column ----------
function profile(frame, geo) {
  const ctx = frame.getContext('2d', { willReadFrequently: true });
  const x = Math.round(geo.iconX), w = Math.round(geo.iconS), step = 2;
  const p = ctx.getImageData(x, 0, w, geo.H).data, out = [];
  for (let y = 0; y < geo.H; y += step) {
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < w; i += 2) { const k = (y * w + i) * 4; r += p[k]; g += p[k + 1]; b += p[k + 2]; }
    const n = Math.ceil(w / 2); out.push([r / n, g / n, b / n]);
  }
  return out;
}
// Content moved up by d pixels when cur[y] ≈ prev[y + d].
function shift(prev, cur, geo, hint) {
  const step = 2, a = Math.ceil(geo.headerBottom / step), b = cur.length - 4, maxD = Math.floor((b - a) * 0.6);
  let best = 0, bestCost = Infinity;
  for (let d = -maxD; d <= maxD; d++) {
    const lo = Math.max(a, a - d), hi = Math.min(b, b - d);
    if (hi - lo < (b - a) * 0.3) continue;
    let cost = 0;
    for (let y = lo; y < hi; y += 2) {
      const p = prev[y + d], c = cur[y];
      cost += Math.abs(p[0] - c[0]) + Math.abs(p[1] - c[1]) + Math.abs(p[2] - c[2]);
    }
    cost = cost / ((hi - lo) / 2) + Math.abs(d - hint / step) * 0.01;
    if (cost < bestCost) { bestCost = cost; best = d; }
  }
  return { d: best * step, cost: bestCost };
}

// ---------- read one frame's rows and merge them ----------
function readFrame(frame, geo, frameNo, offset, top = 0) {
  top = Math.max(0, Math.round(top));
  const band = ocrCanvas(frame, geo.nameLeft - geo.W * 0.025, top, geo.bandRight - geo.nameLeft, geo.H - top, geo.scale);
  const icons = canvasOf(Math.ceil(geo.nameLeft), geo.H);
  icons.getContext('2d').drawImage(frame, 0, 0);
  state.stats.ocrRows = (state.stats.ocrRows || 0) + geo.H - top;
  return ocr(band, params.get('psm') || '6').then(lines => ({ lines, icons, frameNo, offset, top }));
}
function merge({ lines, icons, frameNo, offset, top = 0 }, geo) {
  const ctx = icons.getContext('2d', { willReadFrequently: true });
  let added = 0, seen = 0;
  for (const raw of lines) {
    const x0 = raw.x0 / geo.scale + geo.nameLeft - geo.W * 0.025;
    const y0 = raw.y0 / geo.scale + top, y1 = raw.y1 / geo.scale + top, cy = (y0 + y1) / 2;
    const reject = (why) => { if (params.has('debug')) log(`  ✗ ${raw.text}（${why}，y=${cy.toFixed(0)}，置信 ${raw.conf.toFixed(0)}）`); };
    if (Math.abs(x0 - geo.nameLeft) > geo.W * 0.03) { reject('不在名字列 x=' + x0.toFixed(0)); continue; }
    if (cy < geo.headerBottom) { reject('在顶栏下'); continue; }
    // The layout is fixed, so the icon sits at the calibrated spot beside its name.
    const b = { x: Math.round(geo.iconX), y: Math.round(cy + geo.iconDy - geo.iconS / 2), w: Math.round(geo.iconS), h: Math.round(geo.iconS) };
    // A row cut by the header or the screen edge shows up whole in another frame.
    if (b.y < geo.headerBottom - geo.iconS * 0.1 || b.y + b.h > geo.H) { reject('图标被切掉'); continue; }
    const letters = raw.text.replace(/[^\p{L}\p{N}]/gu, '').length;
    if (letters < 2 || (raw.conf < 60 && letters < 4) || (raw.conf < 50 && !CJK.test(raw.text))) { reject('碎字'); continue; }
    seen++;
    const sig = iconSignature(ctx, b);
    const key = norm(raw.text);
    // With a tracked scroll offset, a row's place in the whole list identifies it.
    const absY = offset === undefined ? undefined : cy + offset;
    let hit = absY !== undefined
      ? state.entries.find(e => Math.abs(e.absY - absY) < geo.pitch * 0.4)
      : state.entries.find(e => e.key === key) ||
        state.entries.slice(-40).find(e => sigDistance(e.sig, sig) < 14 && similar(e.name, raw.text) >= 0.75);
    if (hit) {
      hit.frames++;
      hit.variants.add(raw.text);
      hit.votes[key] = (hit.votes[key] || 0) + raw.conf;
      hit.texts[key] = raw.text;
      const top = Object.entries(hit.votes).sort((a, b) => b[1] - a[1])[0][0];
      Object.assign(hit, { name: hit.texts[top], key: top, conf: Math.max(hit.conf, raw.conf) });
      const central = Math.min(cy - geo.headerBottom, geo.H - cy);
      if (central > hit.central + geo.pitch * 0.5) Object.assign(hit, { icon: iconUrl(ctx, b), sig, central });
    } else {
      state.entries.push({ name: raw.text, key, conf: raw.conf, sig, absY, central: Math.min(cy - geo.headerBottom, geo.H - cy), votes: { [key]: raw.conf }, texts: { [key]: raw.text }, icon: iconUrl(ctx, b), frames: 1, variants: new Set([raw.text]), firstFrame: frameNo });
      added++;
    }
  }
  return { added, seen };
}

// ---------- sources ----------
async function loadImage(src) {
  const img = new Image(); img.src = src; await img.decode();
  const c = canvasOf(img.naturalWidth, img.naturalHeight);
  c.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0);
  return c;
}
async function runImages(srcs) {
  for (const [i, src] of srcs.entries()) {
    const frame = await loadImage(src);
    if (!state.geo) state.geo = await calibrate(frame);
    if (!state.geo) { log(`第 ${i + 1} 张：没认出列表，跳过`); continue; }
    const r = merge(await readFrame(frame, state.geo, i + 1), state.geo);
    log(`第 ${i + 1} 张：读到 ${r.seen} 行，新增 ${r.added}`);
    render();
  }
}
function seek(video, t) {
  return new Promise(res => { video.addEventListener('seeked', res, { once: true }); video.currentTime = t; });
}
async function runVideo(src) {
  const video = document.createElement('video');
  video.muted = true; video.playsInline = true; video.preload = 'auto';
  video.setAttribute('playsinline', ''); video.setAttribute('muted', '');
  // iOS Safari only loads media for a video in the page, and may not load frame data until it plays.
  Object.assign(video.style, { position: 'fixed', left: '0', bottom: '0', width: '2px', height: '2px', opacity: '0.01', pointerEvents: 'none' });
  document.body.appendChild(video);
  const waitFor = (event, seconds) => new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error(`等 ${event} 超时（${seconds} s），readyState=${video.readyState}，networkState=${video.networkState}`)), seconds * 1000);
    video.addEventListener(event, () => { clearTimeout(timer); res(); }, { once: true });
    video.addEventListener('error', () => { clearTimeout(timer); rej(new Error('视频解码失败：' + (video.error?.message || video.error?.code))); }, { once: true });
  });
  log('开始加载视频');
  video.src = src; video.load();
  if (video.readyState < 1) await waitFor('loadedmetadata', 20);
  log(`视频元数据就绪，readyState=${video.readyState}`);
  try { await video.play(); video.pause(); log('预播放成功'); } catch (err) { log('预播放失败：' + err.message); }
  if (video.readyState < 2) await waitFor('loadeddata', 20);
  const W = video.videoWidth, H = video.videoHeight, dur = video.duration;
  log(`视频 ${W}×${H}，${dur.toFixed(1)} s`);
  const frame = canvasOf(W, H), fctx = frame.getContext('2d', { willReadFrequently: true });
  const interval = Number($('interval').value) / 1000;
  let prev = null, moved = 0, lastD = 0, sampled = 0, chain = Promise.resolve(), lastOcrAt = -1;
  let total = 0;
  // readFrame copies what it needs right away; cap frames in flight so a phone does not run out of memory.
  const inflight = new Set(), limit = Number($('threads').value) + 1;
  // Absolute list position down to which rows have already been read.
  let covered = -Infinity;
  const queue = async (no) => {
    while (inflight.size >= limit) await Promise.race(inflight);
    const g = state.geo;
    // Start one row above what is already covered, so a row cut there is read whole.
    const top = Math.max(g.headerBottom, covered - total - g.pitch * 1.2);
    covered = total + g.H - g.pitch;
    const job = readFrame(frame, g, no, total, top).then(r => {
      const m = merge(r, g); log(`帧 ${no}（${(no * interval).toFixed(1)} s）：读 ${Math.round(g.H - top)}px，${m.seen} 行，新增 ${m.added}`); render();
    });
    inflight.add(job); job.finally(() => inflight.delete(job));
  };
  for (let t = 0, no = 0; t <= dur; t += interval, no++) {
    const seekStart = performance.now();
    await seek(video, Math.min(t, dur - 0.01));
    fctx.drawImage(video, 0, 0, W, H);
    state.stats.seekMs = (state.stats.seekMs || 0) + performance.now() - seekStart;
    if (no % 100 === 0) {
      $('progress').textContent = `已处理 ${t.toFixed(1)} / ${dur.toFixed(1)} s · 已读出 ${state.entries.length} 项`;
      if (no % 200 === 0) log(`进度 ${t.toFixed(1)} / ${dur.toFixed(1)} s，抽帧累计 ${(state.stats.seekMs / 1000).toFixed(1)} s，OCR ${state.stats.ocrFrames || 0} 帧`);
    }
    sampled++;
    if (!state.geo) {
      if (no % Math.round(1 / interval) !== 0) continue;   // try calibrating once a second
      state.geo = await calibrate(frame);
      if (!state.geo) continue;
      prev = profile(frame, state.geo); await queue(no); lastOcrAt = no;
      continue;
    }
    const cur = profile(frame, state.geo);
    const { d } = shift(prev, cur, state.geo, lastD);
    prev = cur; lastD = d; moved += d; total += d;
    const listH = H - state.geo.headerBottom;
    const fresh = total + H - covered;   // rows on screen that no strip has read yet
    const every = Number(params.get('every') || 0.5);
    // Prefer a frame where scrolling has paused; force one before unread rows leave the screen.
    if ((fresh > listH * every && Math.abs(d) < state.geo.pitch * 0.1) || fresh > listH * 0.8) {
      await queue(no); lastOcrAt = no; moved = 0;
    }
  }
  if (state.geo && lastOcrAt !== Math.floor(dur / interval)) await queue(Math.floor(dur / interval));
  await Promise.all(inflight);
  state.stats.sampled = sampled;
  await chain;
}

// ---------- results ----------
// iOS sorts the list by first letter, Chinese names by pinyin initial.
const pinyin = new Intl.Collator('zh-Hans-u-co-pinyin');
// The first character of each initial in ICU's pinyin order.
const bounds = [['A', '阿'], ['B', '八'], ['C', '嚓'], ['D', '哒'], ['E', '妸'], ['F', '发'], ['G', '旮'], ['H', '哈'], ['J', '丌'], ['K', '咔'], ['L', '垃'], ['M', '妈'], ['N', '拏'], ['O', '噢'], ['P', '妑'], ['Q', '七'], ['R', '呥'], ['S', '仨'], ['T', '他'], ['W', '屲'], ['X', '夕'], ['Y', '丫'], ['Z', '帀']];
function section(name) {
  const c = name.trim()[0] || '#';
  if (/[A-Za-z]/.test(c)) return c.toUpperCase();
  if (!CJK.test(c)) return '#';
  let pick = 'A';
  for (const [l, b] of bounds) if (pinyin.compare(c, b) >= 0) pick = l;
  return pick;
}
// Section headers add a fixed extra gap between rows. A real section holds one
// first letter; the App Clip section restarts A–Z after '#', so it mixes many.
function markClips() {
  const list = state.entries;
  if (!state.geo || !list.length || list.some(e => e.absY === undefined)) return [];
  const pitch = state.geo.pitch, sections = [[list[0]]];
  for (let i = 1; i < list.length; i++) {
    const extra = (list[i].absY - list[i - 1].absY - pitch) % pitch;
    if (extra > pitch * 0.2 && extra < pitch * 0.75) sections.push([]);
    sections[sections.length - 1].push(list[i]);
  }
  list.forEach(e => { e.clip = false; });
  for (const sec of sections) {
    const counts = {};
    sec.forEach(e => { const l = section(e.name); counts[l] = (counts[l] || 0) + 1; });
    const majority = Math.max(...Object.values(counts));
    // OCR slips put a stray letter or two in a real section; the clip section mixes the whole alphabet.
    if (Object.keys(counts).length >= 5 && majority / sec.length <= 0.5) sec.forEach(e => { e.clip = true; });
  }
  state.sections = sections.map(sec => ({ size: sec.length, first: sec[0].name, letters: [...new Set(sec.map(e => section(e.name)))].join(''), clip: sec[0].clip }));
  return list.filter(e => e.clip);
}
function outOfOrder() {
  const order = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ#';
  const bad = [];
  const apps = state.entries.filter(e => !e.clip);
  apps.forEach((e, i) => { if (i && order.indexOf(section(e.name)) < order.indexOf(section(apps[i - 1].name))) bad.push(apps[i - 1].name + ' → ' + e.name); });
  return bad;
}
function score() {
  if (!state.truth) return null;
  const used = new Set(), out = { exact: 0, near: [], missing: [] };
  for (const name of state.truth) {
    let e = state.entries.find(x => !used.has(x) && x.key === norm(name));
    if (e) { out.exact++; used.add(e); e.match = 'exact'; continue; }
    e = state.entries.filter(x => !used.has(x)).map(x => [x, similar(x.name, name)]).sort((a, b) => b[1] - a[1])[0];
    if (e && e[1] >= 0.5) { used.add(e[0]); e[0].match = 'near'; e[0].truth = name; out.near.push(`${name}→${e[0].name}`); }
    else out.missing.push(name);
  }
  out.extras = state.entries.filter(x => !used.has(x));
  out.extras.forEach(x => { x.match = 'extra'; });
  return out;
}
function render() {
  if (state.entries.every(e => e.absY !== undefined)) state.entries.sort((a, b) => a.absY - b.absY);
  const clips = markClips();
  const s = score();
  const stat = (v, label) => `<div><b>${v}</b><span>${label}</span></div>`;
  const secs = state.stats.started ? ((performance.now() - state.stats.started) / 1000).toFixed(1) : '–';
  $('stats').innerHTML = [
    stat(state.entries.length - clips.length, '识别出的 App'),
    stat(clips.length, 'App Clip（已排除）'),
    s && stat(`${s.exact}/${state.truth.length}`, '名字完全正确'),
    s && stat(s.near.length, '名字有错字'),
    s && stat(s.missing.length, '漏掉'),
    s && stat(s.extras.length, '多出来的'),
    stat(outOfOrder().length, '字母顺序倒退'),
    stat(state.stats.ocrFrames || 0, `OCR 帧（共抽 ${state.stats.sampled || '–'} 帧）`),
    stat(state.stats.ocrFrames ? (state.stats.ocrMs / state.stats.ocrFrames / 1000).toFixed(1) + ' s' : '–', '每帧 OCR'),
    stat(secs + ' s', '总耗时'),
  ].filter(Boolean).join('');
  $('grid').innerHTML = state.entries.map((e, i) => `<div class="app ${e.clip ? 'clip' : ''} ${e.match === 'near' ? 'near' : e.match === 'extra' ? 'extra' : ''}">
    <img src="${e.icon}" alt=""><div><input data-i="${i}" value="${e.name.replace(/"/g, '&quot;')}">
    <small>${e.clip ? 'App Clip · ' : ''}${e.truth ? '应为 ' + e.truth + ' · ' : ''}置信 ${e.conf.toFixed(0)} · ${e.frames} 帧</small></div></div>`).join('');
  $('missing').textContent = s && s.missing.length ? '漏掉：' + s.missing.join('、') : '';
}
$('grid').addEventListener('change', (e) => {
  const entry = state.entries[e.target.dataset.i];
  if (entry) { entry.name = e.target.value; entry.key = norm(entry.name); render(); }
});
$('export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({ stats: state.stats, geo: state.geo, score: score() && { ...score(), extras: score().extras.map(e => e.name) },
    apps: state.entries.map(e => ({ name: e.name, conf: Math.round(e.conf), frames: e.frames, variants: [...e.variants], match: e.match, truth: e.truth })) }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'applib-ocr.json'; a.click();
});

async function run(job) {
  Object.assign(state, { entries: [], stats: { started: performance.now() }, geo: null });
  logLines.length = 0;
  log(`设备：${navigator.userAgent}；${navigator.hardwareConcurrency || '?'} 核；屏幕 ${screen.width}×${screen.height}@${devicePixelRatio}`);
  try {
    await ocrSetup(Number($('threads').value));
    state.stats.started = performance.now();
    await job();
    state.stats.totalMs = performance.now() - state.stats.started;
    log(`完成：${state.entries.length} 个 App，${(state.stats.totalMs / 1000).toFixed(1)} s`);
    setTimeout(() => window.afterOcr?.(), 0);
  } catch (err) { log('出错：' + err.message); console.error(err); }
  render();
  $('progress').textContent = `完成：${state.entries.filter(e => !e.clip).length} 个 App，${((state.stats.totalMs || 0) / 1000).toFixed(0)} s`;
  send('/result', JSON.stringify({ ua: navigator.userAgent, cores: navigator.hardwareConcurrency, stats: state.stats, geo: state.geo, log: logLines,
    apps: state.entries.map(e => ({ name: e.name, conf: Math.round(e.conf), frames: e.frames, clip: e.clip })) }));
  window.__result = { sections: state.sections, clips: state.entries.filter(e => e.clip).map(e => e.name), disorder: outOfOrder(), stats: state.stats, score: score() && { exact: score().exact, near: score().near, missing: score().missing, extras: score().extras.map(e => e.name) }, names: state.entries.map(e => e.name), done: true };
}
$('files').addEventListener('change', (e) => {
  const files = Array.from(e.target.files);
  files.forEach(f => send('/log', `选择了文件：${f.type || '未知类型'}，${(f.size / 1e6).toFixed(1)} MB`));
  const video = files.find(f => f.type.startsWith('video/'));
  state.truth = null;
  run(video ? () => runVideo(URL.createObjectURL(video))
    : () => runImages(files.filter(f => f.type.startsWith('image/')).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })).map(f => URL.createObjectURL(f))));
});
if (params.get('threads')) $('threads').value = params.get('threads');
(async () => {
  if (params.get('truth')) state.truth = await (await fetch(params.get('truth'))).json();
  if (params.get('video')) run(() => runVideo(params.get('video')));
  else if (params.get('images')) run(() => runImages(params.get('images').split(',')));
})();
