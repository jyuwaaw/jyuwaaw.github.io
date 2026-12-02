// PROTOTYPE — topic → four-quadrant chart. The same canvas is the on-screen chart
// (drag, select, delete) and the saved image, so what people share is what they saw.
'use strict';
const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
// On the Mac or a phone on the same Wi-Fi: worker-dev-server.mjs. On the site: the deployed Worker.
const localHost = /^(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)$/.test(location.hostname);
const api = params.get('api') || (localHost ? `${location.protocol}//${location.hostname}:8787/topic`
  : 'https://homescreen-review.rentmac.workers.dev/topic');

const W = 2000, H = 2360, PAD = 80;
const box = { x: PAD, y: 390, size: W - PAD * 2 };   // the chart square
const INSET = 110;                                     // keeps items off the frame
const EMOJI = 112, ICON = 124, NAME = 40, ITEM_H = 176;
const FONT = '-apple-system, "PingFang SC", "Noto Sans SC", sans-serif';
const EMOJI_FONT = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
const DISCLAIMER = '位置由 AI 按大众印象起草，图一乐，不代表任何人的立场';
const INK = '#1d1d1f', MUTED = '#6e6e73', LINE = '#d2d2d7', ACCENT = '#e8590c';

const canvas = $('chart'), ctx = canvas.getContext('2d');
canvas.height = H;
let chart = null;          // { topic, items: [{ name, emoji }], themes: [{ title, caption, axes, points }] }
let original = [];         // per theme, the AI layout after spreading: [{ x, y }] in 0–100
let layouts = [];          // per theme, the layout as the person has dragged it
let widths = [];           // each item's footprint on the canvas, from its name
let current = 0, selected = -1, presets = [];

const clamp = v => Math.max(0, Math.min(100, v));
const span = box.size - INSET * 2;
const toPx = p => ({ x: box.x + INSET + p.x / 100 * span, y: box.y + INSET + (1 - p.y / 100) * span });
const fromPx = (x, y) => ({ x: clamp((x - box.x - INSET) / span * 100), y: clamp((1 - (y - box.y - INSET) / span) * 100) });
const firstGrapheme = s => [...new Intl.Segmenter().segment(s)][0]?.segment || '';

function measure() {
  ctx.font = `700 ${NAME}px ${FONT}`;
  widths = chart.items.map(it => Math.max(140, ctx.measureText(it.name).width + 28));
}

// The model's scores can put two items on the same spot; nudge them apart once, before anyone drags.
function spread(points) {
  const ps = points.map(toPx);
  for (let round = 0; round < 150; round++) {
    let moved = false;
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
      const dx = ps[j].x - ps[i].x, dy = ps[j].y - ps[i].y;
      const ox = (widths[i] + widths[j]) / 2 - Math.abs(dx), oy = ITEM_H - Math.abs(dy);
      if (ox <= 0 || oy <= 0) continue;
      moved = true;
      if (ox / (widths[i] + widths[j]) < oy / (ITEM_H * 2)) {
        const s = (dx >= 0 ? 1 : -1) * (ox / 2 + 1); ps[i].x -= s; ps[j].x += s;
      } else {
        const s = (dy >= 0 ? 1 : -1) * (oy / 2 + 1); ps[i].y -= s; ps[j].y += s;
      }
    }
    for (const p of ps) Object.assign(p, toPx(fromPx(p.x, p.y)));
    if (!moved) break;
  }
  return ps.map(p => fromPx(p.x, p.y));
}

function wrap(text, x, y, max, lineHeight, lines) {
  let line = '', n = 0;
  for (const ch of text) {
    if (ctx.measureText(line + ch).width > max && line) {
      if (++n === lines) { ctx.fillText(line.slice(0, -1) + '…', x, y); return; }
      ctx.fillText(line, x, y); y += lineHeight; line = '';
    }
    line += ch;
  }
  ctx.fillText(line, x, y);
}

function pill(text, x, y, align) {
  ctx.font = `700 40px ${FONT}`;
  const w = ctx.measureText(text).width + 28, left = align === 'right' ? x - w : x;
  ctx.fillStyle = 'rgba(255,255,255,.92)';
  ctx.beginPath(); ctx.roundRect(left, y - 32, w, 64, 14); ctx.fill();
  ctx.fillStyle = MUTED; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText(text, left + 14, y + 2);
}

// Logos load in the background; the item shows its emoji until its logo arrives.
// Every source used here allows cross-origin reads, so the canvas can still be saved.
const images = new Map();
function image(url) {
  let img = images.get(url);
  if (!img) {
    img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = redraw;
    img.onerror = () => { img.failed = true; redraw(); };
    img.src = url;
    images.set(url, img);
  }
  return img.complete && img.naturalWidth && !img.failed ? img : null;
}

// App icons and uploads fill a rounded square; tech marks sit on a white tile.
function drawLogo(img, kind, cx, cy, size) {
  const x = cx - size / 2, y = cy - size / 2, r = size * 0.225;
  ctx.save();
  ctx.beginPath(); ctx.roundRect(x, y, size, size, r);
  if (kind === 'mark') {
    ctx.fillStyle = '#fff'; ctx.fill(); ctx.clip();
    const pad = size * 0.18;
    ctx.drawImage(img, x + pad, y + pad, size - pad * 2, size - pad * 2);
  } else {
    ctx.clip();
    const w = img.naturalWidth, h = img.naturalHeight, s = Math.min(w, h);
    ctx.drawImage(img, (w - s) / 2, (h - s) / 2, s, s, x, y, size, size);
  }
  ctx.restore();
  ctx.strokeStyle = 'rgba(0,0,0,.12)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.roundRect(x, y, size, size, r); ctx.stroke();
}

function draw() {
  if (!chart) return;
  const t = chart.themes[current], pts = layouts[current];
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = ACCENT; ctx.font = `700 40px ${FONT}`; ctx.fillText(chart.topic + ' · 四象限', PAD, 110);
  ctx.fillStyle = INK; ctx.font = `800 96px ${FONT}`; ctx.fillText(t.title, PAD, 215);
  ctx.fillStyle = MUTED; ctx.font = `500 46px ${FONT}`; wrap(t.caption, PAD, 290, W - PAD * 2, 60, 2);

  const cx = box.x + box.size / 2, cy = box.y + box.size / 2;
  ctx.strokeStyle = LINE; ctx.lineWidth = 4; ctx.beginPath();
  ctx.moveTo(box.x, cy); ctx.lineTo(box.x + box.size, cy); ctx.moveTo(cx, box.y); ctx.lineTo(cx, box.y + box.size); ctx.stroke();
  ctx.strokeStyle = INK; ctx.lineWidth = 6; ctx.beginPath(); ctx.roundRect(box.x, box.y, box.size, box.size, 36); ctx.stroke();

  pts.forEach((p, i) => {
    const { x, y } = toPx(p), it = chart.items[i];
    if (i === selected) {
      ctx.strokeStyle = ACCENT; ctx.lineWidth = 6; ctx.beginPath();
      ctx.roundRect(x - widths[i] / 2, y - 94, widths[i], ITEM_H + 8, 24); ctx.stroke();
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = INK;
    const img = it.logo && image(it.logo);
    if (img) drawLogo(img, it.kind, x, y - 24, ICON);
    else { ctx.font = `${EMOJI}px ${EMOJI_FONT}`; ctx.fillText(it.emoji || '⭐', x, y - 22); }
    ctx.fillStyle = INK;
    ctx.font = `700 ${NAME}px ${FONT}`; ctx.lineJoin = 'round'; ctx.lineWidth = 12; ctx.strokeStyle = 'rgba(255,255,255,.95)';
    ctx.strokeText(it.name, x, y + 60); ctx.fillText(it.name, x, y + 60);
  });

  // Axis ends go on top so a dragged item can never hide what the chart means.
  pill('← ' + t.axes.x.low, box.x + 22, cy + 58, 'left');
  pill(t.axes.x.high + ' →', box.x + box.size - 22, cy + 58, 'right');
  pill('↑ ' + t.axes.y.high, cx + 22, box.y + 56, 'left');
  pill('↓ ' + t.axes.y.low, cx + 22, box.y + box.size - 56, 'left');

  ctx.textBaseline = 'alphabetic'; ctx.font = `500 34px ${FONT}`; ctx.fillStyle = '#86868b';
  ctx.textAlign = 'left'; ctx.fillText(DISCLAIMER, PAD, box.y + box.size + 82);
  ctx.textAlign = 'right'; ctx.fillText('jyuwaaw.github.io', W - PAD, box.y + box.size + 82);
}

let frame = 0;
const redraw = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; draw(); }); };

function drawTabs() {
  $('tabs').replaceChildren(...chart.themes.map((t, k) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = t.title; b.setAttribute('aria-pressed', String(k === current));
    b.onclick = () => { current = k; drawTabs(); draw(); };
    return b;
  }));
}

let shownFor = null;
function updateSelected() {
  $('selected-row').hidden = selected < 0;
  if (selected < 0) { shownFor = null; return; }
  const it = chart.items[selected];
  $('selected').textContent = `${it.emoji} ${it.name}`;
  // A newly selected item starts with its own name in the icon search and no old results.
  if (shownFor !== it) { shownFor = it; $('icon-term').value = it.name; $('icon-results').replaceChildren(); }
}

function setLogo(url, kind) {
  const it = chart.items[selected];
  if (!it) return;
  if (url) Object.assign(it, { logo: url, kind }); else { delete it.logo; delete it.kind; }
  draw();
}

$('icon-search').onsubmit = async e => {
  e.preventDefault();
  const term = $('icon-term').value.trim();
  if (!term || selected < 0) return;
  const out = $('icon-results');
  out.replaceChildren(Object.assign(document.createElement('p'), { textContent: '搜索中…' }));
  try {
    const url = 'https://itunes.apple.com/search?' + new URLSearchParams({ term, country: chart.store, entity: 'software', limit: '8' });
    const { results = [] } = await fetch(url).then(r => r.json());
    if (!results.length) throw new Error('none');
    out.replaceChildren(...results.map(app => {
      const b = document.createElement('button');
      b.type = 'button'; b.title = app.trackName;
      const img = document.createElement('img');
      img.src = app.artworkUrl100; img.alt = app.trackName;
      b.append(img);
      b.onclick = () => setLogo(app.artworkUrl512.replace(/\/\d+x\d+bb\.(jpg|png)$/, '/256x256bb.jpg'), 'app');
      return b;
    }));
  } catch {
    out.replaceChildren(Object.assign(document.createElement('p'), { textContent: '没搜到，换个名字试试，或者上传一张图。' }));
  }
};
$('use-emoji').onclick = () => setLogo(null);
// Uploads stay in this browser: they are drawn from a local object URL and never sent anywhere.
$('upload').onchange = e => {
  const file = e.target.files[0];
  if (file) setLogo(URL.createObjectURL(file), 'app');
  e.target.value = '';
};

function show(data) {
  chart = { topic: data.topic, store: data.store || 'cn', items: data.items.map(it => ({ ...it })), themes: data.themes };
  measure();
  original = chart.themes.map(t => spread(t.points));
  layouts = original.map(l => l.map(p => ({ ...p })));
  current = 0; selected = -1;
  $('board').hidden = false;
  drawTabs(); updateSelected(); draw();
}

function status(text, error = false) {
  $('status').textContent = text;
  $('status').classList.toggle('error', error);
}

function busy(on) {
  for (const b of document.querySelectorAll('#go, #presets button')) b.disabled = on;
}

function remember(topic) {
  const url = new URL(location.href);
  url.searchParams.set('t', topic);
  history.replaceState(null, '', url);
}

async function loadPreset(preset) {
  $('topic').value = preset.topic;
  const data = await fetch('presets/' + preset.file).then(r => r.json());
  show(data); status(''); remember(preset.topic);
}

async function generate(raw) {
  const topic = raw.normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (!topic) return;
  $('topic').value = topic;
  const preset = presets.find(p => p.topic === topic);
  if (preset) return loadPreset(preset);
  busy(true);
  const started = Date.now();
  const tick = () => status(`正在挑条目、定坐标轴… ${Math.round((Date.now() - started) / 1000)} 秒（新主题通常要半分钟）`);
  tick();
  const timer = setInterval(tick, 1000);
  try {
    const response = await fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ topic }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || '暂时画不出来，请稍后重试。');
    show({ topic, ...data }); status(''); remember(topic);
  } catch (e) {
    status(e instanceof TypeError ? '连不上服务，请稍后重试。' : e.message, true);
  } finally {
    clearInterval(timer); busy(false);
  }
}

// Canvas coordinates of a pointer or touch.
function at(e) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height };
}

function hit({ x, y }) {
  if (!chart) return -1;
  const pts = layouts[current];
  // Last drawn is on top, so search from the end; the selected item wins ties.
  const inside = i => { const p = toPx(pts[i]); return Math.abs(x - p.x) <= widths[i] / 2 && y >= p.y - 88 && y <= p.y + 88; };
  if (selected >= 0 && inside(selected)) return selected;
  for (let i = pts.length - 1; i >= 0; i--) if (inside(i)) return i;
  return -1;
}

let drag = null;
// A touch that lands on an item drags it; anywhere else the page scrolls as usual.
canvas.addEventListener('touchstart', e => { if (hit(at(e.touches[0])) >= 0) e.preventDefault(); }, { passive: false });
canvas.addEventListener('pointerdown', e => {
  const pt = at(e), i = hit(pt);
  selected = i; updateSelected(); redraw();
  if (i < 0) return;
  const p = toPx(layouts[current][i]);
  drag = { i, id: e.pointerId, dx: pt.x - p.x, dy: pt.y - p.y };
  canvas.setPointerCapture(e.pointerId);
  canvas.style.cursor = 'grabbing';
});
canvas.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id) return;
  const pt = at(e);
  layouts[current][drag.i] = fromPx(pt.x - drag.dx, pt.y - drag.dy);
  redraw();
});
for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, () => { drag = null; canvas.style.cursor = ''; });

$('remove').onclick = () => {
  if (selected < 0) return;
  chart.items.splice(selected, 1); widths.splice(selected, 1);
  for (const l of [...layouts, ...original]) l.splice(selected, 1);
  selected = -1; updateSelected(); draw();
};

$('add').onsubmit = e => {
  e.preventDefault();
  const name = $('new-name').value.trim().slice(0, 16);
  if (!name || !chart) return;
  chart.items.push({ name, emoji: firstGrapheme($('new-emoji').value.trim()) || '⭐' });
  for (const l of [...layouts, ...original]) l.push({ x: 50, y: 50 });
  measure();
  selected = chart.items.length - 1;
  $('new-name').value = ''; $('new-emoji').value = '';
  updateSelected(); draw();
};

$('reset').onclick = () => {
  layouts[current] = original[current].map(p => ({ ...p }));
  draw();
};

$('save').onclick = async () => {
  const keep = selected;
  selected = -1; draw();
  const url = canvas.toDataURL('image/png');
  selected = keep; draw();
  const name = `${chart.topic}-四象限.png`;
  // Phones get the share sheet (so "save to Photos" is one tap); computers get a download.
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare) {
    const bytes = Uint8Array.from(atob(url.split(',')[1]), c => c.charCodeAt(0));
    const file = new File([bytes], name, { type: 'image/png' });
    if (navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; } catch (err) { if (err.name === 'AbortError') return; }
    }
  }
  const a = document.createElement('a'); a.href = url; a.download = name; a.click();
};

$('ask').onsubmit = e => { e.preventDefault(); generate($('topic').value); };

(async () => {
  presets = await fetch('presets/index.json').then(r => r.json()).catch(() => []);
  $('presets').replaceChildren(...presets.map(p => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = p.topic; b.onclick = () => loadPreset(p);
    return b;
  }));
  const asked = params.get('t');
  if (asked) { $('topic').value = asked; generate(asked); }
  else if (presets.length) loadPreset(presets[0]);
})();
