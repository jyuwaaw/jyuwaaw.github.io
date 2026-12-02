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
// Words on the page follow the reader's language (English first, like the rest of the site).
// Words baked into the image follow the chart's own language instead, so a Chinese topic
// saved from the English page still reads as one piece.
const TEXT = {
  en: {
    toggle: '中文', heading: 'Make a quadrant chart of anything',
    lead: 'Name a topic. AI picks the items, sets the axes and drafts a layout. You drag the rest.',
    topicHint: 'e.g. airlines, college majors, fast food chains', go: 'Make it', chartLabel: 'Quadrant chart',
    hint: 'Drag to move. Tap an item to delete it or swap its icon.', selectedLabel: 'Selected:', remove: 'Delete',
    iconHint: 'Search App Store icons', findIcon: 'Find icon', useEmoji: 'Use emoji', upload: 'Upload image',
    addHint: 'Add an item', add: 'Add', reset: 'Reset to AI layout', save: 'Save image',
    disclaimer: 'Positions are an AI draft based on popular stereotypes. Just for fun, not anyone’s opinion.',
    working: s => `Picking items and axes… ${s}s (a new topic takes about 30s)`,
    searching: 'Searching…', noIcons: 'Nothing found. Try another name, or upload an image.',
    errors: { rate: 'Slow down a little. Try again in a minute.', daily: 'Today’s charts are used up. Come back tomorrow.',
      topic: 'Keep the topic to 1–40 characters.', unusable: 'Can’t chart that one. Try another topic.',
      busy: 'Couldn’t make the chart. Try again later.', offline: 'Can’t reach the server. Try again later.' },
  },
  zh: {
    toggle: 'English', heading: '想做一张什么的四象限图？',
    lead: '写个主题，AI 挑出条目、定好坐标轴、先摆一版，剩下的你拖。',
    topicHint: '比如：大学专业、航空公司、你常去的城市', go: '生成', chartLabel: '四象限图',
    hint: '拖动图标调整位置；点一下选中，可以删掉或换图标。', selectedLabel: '选中了', remove: '删掉',
    iconHint: '搜 App 图标', findIcon: '换图标', useEmoji: '用 emoji', upload: '上传图片',
    addHint: '再加一个条目', add: '加上', reset: '恢复 AI 摆法', save: '保存图片',
    disclaimer: '位置由 AI 按大众印象起草，图一乐，不代表任何人的立场。',
    working: s => `正在挑条目、定坐标轴… ${s} 秒（新主题通常要半分钟）`,
    searching: '搜索中…', noIcons: '没搜到，换个名字试试，或者上传一张图。',
    errors: { rate: '画得有点快，一分钟后再来。', daily: '今天的图画满了，明天再来。', topic: '主题写 1–40 个字就好。',
      unusable: '这个主题画不了，换一个试试。', busy: '暂时画不出来，请稍后重试。', offline: '连不上服务，请稍后重试。' },
  },
};
const IMAGE_TEXT = {
  en: { label: t => `${t} · quadrant chart`, disclaimer: 'AI draft from popular stereotypes · just for fun, not anyone’s opinion', file: t => `${t} quadrant.png` },
  zh: { label: t => `${t} · 四象限`, disclaimer: '位置由 AI 按大众印象起草，图一乐，不代表任何人的立场', file: t => `${t}-四象限.png` },
};
const hasCJK = s => /[\u3400-\u9fff]/.test(s || '');
let lang = (() => {
  const asked = params.get('lang');
  if (asked === 'zh' || asked === 'en') return asked;
  try { const saved = localStorage.getItem('topic-quadrant-lang'); if (saved === 'zh' || saved === 'en') return saved; } catch {}
  return 'en';
})();
const T = () => TEXT[lang];
const chartLang = () => hasCJK(chart.themes[0]?.title + chart.topic) ? 'zh' : 'en';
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

// Long names (mostly English ones) get a smaller font instead of a wider footprint.
const NAME_MAX = 300, NAME_MIN = 28;
let nameSizes = [];
function measure() {
  ctx.font = `700 ${NAME}px ${FONT}`;
  nameSizes = chart.items.map(it => Math.max(NAME_MIN, Math.min(NAME, NAME * NAME_MAX / ctx.measureText(it.name).width)));
  widths = chart.items.map((it, i) => {
    ctx.font = `700 ${nameSizes[i]}px ${FONT}`;
    return Math.max(140, ctx.measureText(it.name).width + 28);
  });
}

// The model's scores can put two items on the same spot; nudge them apart once, before anyone drags.
// The four axis-end labels, as boxes on the canvas. Drawn on top of the items, and kept clear
// of them when the AI layout is spread out.
function axisLabels(t) {
  ctx.font = `700 40px ${FONT}`;
  const cx = box.x + box.size / 2, cy = box.y + box.size / 2;
  const make = (text, x, y, align) => {
    const w = ctx.measureText(text).width + 28;
    return { text, x: align === 'right' ? x - w : x, y: y - 32, w, h: 64 };
  };
  return [
    make('← ' + t.axes.x.low, box.x + 22, cy + 58, 'left'),
    make(t.axes.x.high + ' →', box.x + box.size - 22, cy + 58, 'right'),
    make('↑ ' + t.axes.y.high, cx + 22, box.y + 56, 'left'),
    make('↓ ' + t.axes.y.low, cx + 22, box.y + box.size - 56, 'left'),
  ];
}

function spread(t) {
  const ps = t.points.map(toPx), labels = axisLabels(t);
  for (let round = 0; round < 150; round++) {
    let moved = false;
    // Labels stay put; an item sitting on one moves off it the short way.
    ps.forEach((p, i) => {
      const left = p.x - widths[i] / 2, top = p.y - 92;
      for (const r of labels) {
        const ox = Math.min(left + widths[i], r.x + r.w) - Math.max(left, r.x);
        const oy = Math.min(top + ITEM_H, r.y + r.h) - Math.max(top, r.y);
        if (ox <= 0 || oy <= 0) continue;
        moved = true;
        if (ox < oy) p.x += (p.x < r.x + r.w / 2 ? -1 : 1) * (ox + 2);
        else p.y += (p.y - 6 < r.y + r.h / 2 ? -1 : 1) * (oy + 2);
      }
    });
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

// Chinese breaks between characters, English between words.
function wrap(text, x, y, max, lineHeight, lines) {
  const parts = hasCJK(text) ? [...text] : text.split(/(?<=\s)/);
  let line = '', n = 0;
  for (const part of parts) {
    if (ctx.measureText(line + part).width > max && line) {
      if (++n === lines) { ctx.fillText(line.trimEnd() + '…', x, y); return; }
      ctx.fillText(line.trimEnd(), x, y); y += lineHeight; line = '';
    }
    line += line ? part : part.trimStart();
  }
  ctx.fillText(line, x, y);
}

function pill(r) {
  ctx.font = `700 40px ${FONT}`;
  ctx.fillStyle = 'rgba(255,255,255,.92)';
  ctx.beginPath(); ctx.roundRect(r.x, r.y, r.w, r.h, 14); ctx.fill();
  ctx.fillStyle = MUTED; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText(r.text, r.x + 14, r.y + 34);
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
  ctx.fillStyle = ACCENT; ctx.font = `700 40px ${FONT}`; ctx.fillText(IMAGE_TEXT[chartLang()].label(chart.topic), PAD, 110);
  ctx.fillStyle = INK; ctx.font = `800 96px ${FONT}`;
  const fit = Math.min(96, 96 * (W - PAD * 2) / ctx.measureText(t.title).width);
  ctx.font = `800 ${fit}px ${FONT}`; ctx.fillText(t.title, PAD, 215);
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
    ctx.font = `700 ${nameSizes[i]}px ${FONT}`;
    ctx.strokeText(it.name, x, y + 60); ctx.fillText(it.name, x, y + 60);
  });

  // Axis ends go on top so a dragged item can never hide what the chart means.
  axisLabels(t).forEach(pill);

  ctx.textBaseline = 'alphabetic'; ctx.font = `500 34px ${FONT}`; ctx.fillStyle = '#86868b';
  ctx.textAlign = 'left'; ctx.fillText(IMAGE_TEXT[chartLang()].disclaimer, PAD, box.y + box.size + 82);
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
  it.chosen = true;   // a lookup still in flight must not undo the person's choice
  draw();
}

// Logos the Worker could only point at get looked up here, from the visitor's own IP,
// and appear one by one. Items keep their emoji until then (or for good, if nothing matches).
let logoRun = 0;
async function fillLogos() {
  const run = ++logoRun, targets = chart.items.slice(), store = chart.store;
  if (!targets.some(it => it.find && it.find.source !== 'none' && !it.logo)) return;
  try {
    const { findLogos } = await import('./logos.js');
    await findLogos(targets, store, { pauses: 6, onFound: (i, found) => {
      const it = targets[i];
      if (run !== logoRun || it.chosen || it.logo) return;
      Object.assign(it, { logo: found.url, kind: found.kind });
      redraw();
    } });
  } catch {}
}

$('icon-search').onsubmit = async e => {
  e.preventDefault();
  const term = $('icon-term').value.trim();
  if (!term || selected < 0) return;
  const out = $('icon-results');
  out.replaceChildren(Object.assign(document.createElement('p'), { textContent: T().searching }));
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
    out.replaceChildren(Object.assign(document.createElement('p'), { textContent: T().noIcons }));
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
  original = chart.themes.map(t => spread(t));
  layouts = original.map(l => l.map(p => ({ ...p })));
  current = 0; selected = -1;
  $('board').hidden = false;
  drawTabs(); updateSelected(); draw();
  fillLogos();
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
  const tick = () => status(T().working(Math.round((Date.now() - started) / 1000)));
  tick();
  const timer = setInterval(tick, 1000);
  try {
    const response = await fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ topic }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(T().errors[data.code] || T().errors.busy);
    show({ topic, ...data }); status(''); remember(topic);
  } catch (e) {
    status(e instanceof TypeError ? T().errors.offline : e.message, true);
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
  chart.items.splice(selected, 1); measure();
  for (const l of [...layouts, ...original]) l.splice(selected, 1);
  selected = -1; updateSelected(); draw();
};

$('add').onsubmit = e => {
  e.preventDefault();
  const name = $('new-name').value.trim().slice(0, 28);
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
  const name = IMAGE_TEXT[chartLang()].file(chart.topic);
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

function applyLang() {
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  document.title = lang === 'zh' ? '主题四象限' : 'Quadrant chart of anything';
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = T()[el.dataset.i18n];
  for (const el of document.querySelectorAll('[data-i18n-placeholder]')) el.placeholder = T()[el.dataset.i18nPlaceholder];
  for (const el of document.querySelectorAll('[data-i18n-aria-label]')) el.setAttribute('aria-label', T()[el.dataset.i18nAriaLabel]);
  // Each language has its own ready-made topics.
  $('presets').replaceChildren(...presets.filter(p => (p.lang || 'zh') === lang).map(p => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = p.topic; b.onclick = () => loadPreset(p);
    return b;
  }));
}

$('lang').onclick = () => {
  lang = lang === 'en' ? 'zh' : 'en';
  try { localStorage.setItem('topic-quadrant-lang', lang); } catch {}
  applyLang();
  status('');
  // Swap to the other language's first example, unless someone already made their own chart.
  if (!chart || presets.some(p => p.topic === chart.topic)) {
    const first = presets.find(p => (p.lang || 'zh') === lang);
    if (first) loadPreset(first);
  }
};

(async () => {
  presets = await fetch('presets/index.json').then(r => r.json()).catch(() => []);
  applyLang();
  const asked = params.get('t');
  if (asked) { $('topic').value = asked; generate(asked); }
  else { const first = presets.find(p => (p.lang || 'zh') === lang); if (first) loadPreset(first); }
})();
