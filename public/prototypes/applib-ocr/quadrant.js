// PROTOTYPE — throwaway. After OCR: a review list (tick what may be sent,
// sensitive apps hidden by default, unsure reads flagged), one /quadrant call,
// and the chart drawn on a canvas from the user's own icon crops.
'use strict';
// On the Mac or a phone on the same Wi-Fi: the local worker-dev-server.mjs. On the site: the deployed Worker.
const localHost = /^(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)$/.test(location.hostname);
const api = params.get('api') || (localHost ? `${location.protocol}//${location.hostname}:8787/quadrant`
  : 'https://homescreen-review.rentmac.workers.dev/quadrant');

// Hints only: every app starts ticked and the user decides. A tag just helps them spot
// what they might rather keep off the chart. Matched on the device, before anything is sent.
const sensitive = [
  ['交友', /\b(hinge|tinder|bumble|grindr|okcupid|feeld|raya|hily|coffee meets bagel|cmb)\b|探探|陌陌|^soul$|blued|积目/i],
  ['金融', /bank|银行|\b(chase|capital one|discover|citi|wells fargo|amex|fidelity|robinhood|coinbase|binance|webull|schwab|vanguard|experian|credit karma|mercury|rocket money|public|revolut|sofi|chime|cash app|venmo|zelle|monzo|boa|usaa)\b|富途|老虎证券|同花顺|东方财富|e-cny|数字人民币/i],
  ['健康', /health|medical|clinic|therapy|pharmacy|mychart|teladoc|betterhelp|talkspace|headspace|\b(calm|flo|clue|hims|hers)\b|hearing test|renpho|医院|健康|好大夫|医生|美柚|大姨妈/i],
  ['安全', /authenticator|okta|duo mobile|bitwarden|1password|lastpass|passwords|dashlane/i],
  ['翻墙', /shadowrocket|quantumult|surge|clash|\bstash\b|\bloon\b|transocks|v2ray|v2box|\bvpn\b|加速器|wireguard/i],
  ['宗教', /bible|quran|muslim|hallow|youversion|圣经|古兰|佛经/i],
  ['求职', /\b(indeed|glassdoor|handshake)\b|boss直聘|猎聘|三分地/i],
];
const sensitiveReason = (name) => sensitive.find(([, re]) => re.test(name))?.[0];
const unsure = (e) => e.conf < 70 || (!CJK.test(e.name) && e.name.replace(/[^\p{L}]/gu, '').length <= 3 && e.conf < 85);

const review = { items: [], filter: 'all', chart: null };
// Apps the user unticked stay unticked across reloads and re-reads (kept in this browser only).
const HIDDEN_KEY = 'applib-hidden';
function loadHidden() { try { return new Set(JSON.parse(localStorage.getItem(HIDDEN_KEY) || '[]')); } catch { return new Set(); } }
function saveHidden() {
  const hidden = loadHidden();
  for (const x of review.items) for (const n of [x.original, x.name]) x.send ? hidden.delete(norm(n)) : hidden.add(norm(n));
  try { localStorage.setItem(HIDDEN_KEY, JSON.stringify([...hidden])); } catch { /* private mode: selection lasts for this page only */ }
}

function afterOcr() {
  const apps = state.entries.filter(e => !e.clip);
  if (!apps.length) return;
  const hidden = loadHidden();
  review.items = apps.map(e => {
    const reason = sensitiveReason(e.name);
    const shaky = unsure(e);
    return { entry: e, name: e.name, original: e.name, send: !hidden.has(norm(e.name)), reason, shaky, fixed: null };
  });
  $('grid').hidden = true;
  $('review').hidden = false;
  drawReview();
  $('review').scrollIntoView({ behavior: 'smooth' });
}

function drawReview() {
  const items = review.items;
  const sending = items.filter(x => x.send).length;
  const clips = state.entries.filter(e => e.clip).length;
  $('review-summary').textContent = `发送 ${sending} 个名字给 OpenAI · 隐藏 ${items.length - sending} 个（不会发送）` + (clips ? ` · App Clip ${clips} 个（不参与）` : '');
  const shown = items.map((x, i) => [x, i]).filter(([x]) =>
    review.filter === 'all' || (review.filter === 'hidden' ? !x.send : x.shaky));
  $('review-list').innerHTML = shown.map(([x, i]) => `<label class="pick ${x.send ? '' : 'off'}">
    <input type="checkbox" data-i="${i}" ${x.send ? 'checked' : ''}>
    <img src="${x.entry.icon}" alt="">
    <span><input class="rename" data-i="${i}" value="${x.name.replace(/"/g, '&quot;')}" aria-label="App 名字">
    ${x.reason ? `<em class="tag">${x.reason}</em>` : ''}${x.shaky ? '<em class="tag warn">没认清</em>' : ''}${x.fixed ? `<em class="tag ok">已纠正</em>` : ''}</span></label>`).join('');
  document.querySelectorAll('#review-tabs button').forEach(b => b.setAttribute('aria-pressed', b.dataset.filter === review.filter));
  $('make').disabled = sending < 8;
}

$('review-list').addEventListener('change', (e) => {
  const x = review.items[e.target.dataset.i];
  if (!x) return;
  if (e.target.type === 'checkbox') x.send = e.target.checked;
  else { x.name = e.target.value.trim() || x.name; x.shaky = false; }
  saveHidden();
  drawReview();
});
$('review-tabs').addEventListener('click', (e) => {
  if (!e.target.dataset.filter) return;
  review.filter = e.target.dataset.filter; drawReview();
});

$('make').addEventListener('click', async () => {
  const chosen = review.items.filter(x => x.send);
  $('make').disabled = true;
  $('make-status').textContent = `正在把 ${chosen.length} 个名字发给 OpenAI，通常要 40 秒左右…`;
  const started = performance.now();
  try {
    const response = await fetch(api, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ names: chosen.map(x => x.name) }), signal: AbortSignal.timeout(120000),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '生成失败');
    for (const f of data.fixes) { const x = chosen[f.i - 1]; x.fixed = x.name; x.name = f.to; }
    review.chart = { ...data, apps: chosen, current: 0 };
    const secs = ((performance.now() - started) / 1000).toFixed(0);
    $('make-status').textContent = `用了 ${secs} 秒` + (data.fixes.length ? `，顺手纠正了 ${data.fixes.length} 个名字：` + data.fixes.map(f => `${chosen[f.i - 1].fixed} → ${f.to}`).join('、') : '');
    log(`四象限：${secs} s，${data.count} 个点，${data.variants.length} 个主题，${data.tags.length} 个称号，纠正 ${data.fixes.length} 个`);
    drawReview();
    drawThemeTabs();
    await drawChart();
  } catch (err) {
    $('make-status').textContent = '出错了：' + (err.name === 'TimeoutError' ? '等太久了，请重试' : err.message);
  } finally { $('make').disabled = false; }
});

// ---------- chart ----------
function loadImg(src) { const i = new Image(); i.src = src; return i.decode().then(() => i); }
function wrap(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(out + '…').width > maxWidth) out = out.slice(0, -1);
  return out + '…';
}

function drawThemeTabs() {
  const { variants, current } = review.chart;
  $('variants').innerHTML = variants.map((v, k) => `<button type="button" data-k="${k}" aria-pressed="${k === current}">
    ${v.axes.x.low}↔${v.axes.x.high} × ${v.axes.y.low}↔${v.axes.y.high}</button>`).join('');
}
$('variants').addEventListener('click', (e) => {
  const button = e.target.closest('button');
  if (!button) return;
  review.chart.current = Number(button.dataset.k);
  drawThemeTabs(); drawChart();
});

async function drawChart() {
  const { tags, apps } = review.chart;
  const { title, caption, axes, corners, points } = review.chart.variants[review.chart.current];
  const W = 2000, c = $('chart'), ctx = c.getContext('2d');
  const paper = '#f5f1e8', ink = '#1f2421', muted = '#6b6f6a', accent = '#2f6b4f', line = '#cfc8b8', pill = '#e8e1d0';
  const font = (size, weight = 600) => `${weight} ${size}px -apple-system, "PingFang SC", system-ui, sans-serif`;

  // Title badges: name, a few of the icons that earned it, and how many apps did.
  const mini = 40, pillH = 68, pillGap = 16;
  ctx.font = font(32, 700);
  let px = 80, row = 0;
  const pills = tags.map(t => {
    const shown = t.apps.slice(0, 5);
    const w = 26 + ctx.measureText(t.name).width + 16 + shown.length * (mini + 6) + 8 + ctx.measureText('×' + t.apps.length).width + 24;
    if (px + w > W - 80 && px > 80) { px = 80; row++; }
    const box = { t, shown, x: px, row, w };
    px += w + pillGap;
    return box;
  });
  const pillsTop = 226, header = pills.length ? pillsTop + (row + 1) * (pillH + 14) : 210;
  const plot = { l: 110, r: W - 110, t: header + 96, b: header + 96 + 1300 };
  const H = plot.b + 170;
  c.width = W; c.height = H;

  ctx.fillStyle = paper; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = ink; ctx.font = font(84, 760); ctx.fillText(title, 80, 124);
  ctx.fillStyle = muted; ctx.font = font(34, 450); ctx.fillText(wrap(ctx, caption, W - 160), 80, 182);
  const icons = new Map();
  await Promise.all([...new Set([...points.map(p => p.i), ...tags.flatMap(t => t.apps)])].map(async i => icons.set(i, await loadImg(apps[i - 1].entry.icon))));
  // The crop is a square cut from the screenshot, so its corners hold the list background.
  // Trim a few percent off each side and clip a little rounder than the iOS icon shape.
  const drawIcon = (i, x, y, size) => {
    const img = icons.get(i), cut = img.width * 0.04, radius = size * 0.24;
    ctx.save(); ctx.beginPath(); ctx.roundRect(x, y, size, size, radius); ctx.clip();
    ctx.drawImage(img, cut, cut, img.width - cut * 2, img.height - cut * 2, x, y, size, size); ctx.restore();
    // A hairline so white icons do not melt into the paper.
    ctx.strokeStyle = 'rgba(0,0,0,.08)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.roundRect(x, y, size, size, radius); ctx.stroke();
  };
  for (const b of pills) {
    const y = pillsTop + b.row * (pillH + 14);
    ctx.fillStyle = pill; ctx.beginPath(); ctx.roundRect(b.x, y, b.w, pillH, pillH / 2); ctx.fill();
    ctx.fillStyle = ink; ctx.font = font(32, 700); ctx.fillText(b.t.name, b.x + 26, y + 45);
    let ix = b.x + 26 + ctx.measureText(b.t.name).width + 16;
    for (const i of b.shown) { drawIcon(i, ix, y + (pillH - mini) / 2, mini, 10); ix += mini + 6; }
    ctx.fillStyle = muted; ctx.font = font(30, 600); ctx.fillText('×' + b.t.apps.length, ix + 6, y + 44);
  }

  const cx = (plot.l + plot.r) / 2, cy = (plot.t + plot.b) / 2;
  ctx.strokeStyle = line; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(plot.l, cy); ctx.lineTo(plot.r, cy); ctx.moveTo(cx, plot.t); ctx.lineTo(cx, plot.b); ctx.stroke();
  // Axis captions: x at the two ends just above the line, y above and below the plot.
  ctx.fillStyle = ink; ctx.font = font(38, 760);
  const xLow = '← ' + axes.x.low, xHigh = axes.x.high + ' →';
  const capW = Math.max(ctx.measureText(xLow).width, ctx.measureText(xHigh).width) + 24;
  ctx.textAlign = 'left'; ctx.fillText(xLow, plot.l, cy - 20);
  ctx.textAlign = 'right'; ctx.fillText(xHigh, plot.r, cy - 20);
  ctx.textAlign = 'center'; ctx.fillText('↑ ' + axes.y.high, cx, plot.t - 34); ctx.fillText('↓ ' + axes.y.low, cx, plot.b + 62);
  ctx.fillStyle = muted; ctx.font = font(30, 700);
  ctx.textAlign = 'left'; ctx.fillText(corners.topLeft, plot.l, plot.t - 34); ctx.fillText(corners.bottomLeft, plot.l, plot.b + 62);
  ctx.textAlign = 'right'; ctx.fillText(corners.topRight, plot.r, plot.t - 34); ctx.fillText(corners.bottomRight, plot.r, plot.b + 62);

  // Positions are relative within this phone's apps, so each axis is spread mostly by rank
  // (who is further along than whom) with a little of the raw score kept. Corners are not
  // filled on purpose: if the two axes go together, the other two corners stay empty.
  const along = (key) => {
    const order = points.map((p, k) => [p[key], k]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const out = new Array(points.length);
    order.forEach(([v, k], rank) => { out[k] = 0.7 * (4 + (rank / Math.max(1, points.length - 1)) * 92) + 0.3 * v; });
    return out;
  };
  const ax = along('x'), ay = along('y');
  // Icons are square, so two that sit diagonally need more than one icon width between centres.
  const icon = 92, labelH = 0, needX = icon * 1.3, needY = icon * 1.3;
  const nodes = points.map((p, k) => ({
    i: p.i, x: plot.l + (ax[k] / 100) * (plot.r - plot.l), y: plot.b - (ay[k] / 100) * (plot.b - plot.t),
  }));
  for (let step = 0; step < 300; step++) {
    for (let a = 0; a < nodes.length; a++) for (let b = a + 1; b < nodes.length; b++) {
      const A = nodes[a], B = nodes[b];
      let dx = (B.x - A.x) / needX, dy = (B.y - A.y) / needY;
      if (!dx && !dy) { dx = (a % 2 ? 1 : -1) * 0.01; dy = 0.01; }
      const d = Math.hypot(dx, dy);
      if (d < 1) { const push = (1 - d) / 2 / d; A.x -= dx * push * needX; A.y -= dy * push * needY; B.x += dx * push * needX; B.y += dy * push * needY; }
    }
    for (const n of nodes) {
      const mx = icon / 2 + 22, top = icon / 2 + 6, bottom = icon / 2 + labelH + 6;
      n.x = Math.min(plot.r - mx, Math.max(plot.l + mx, n.x));
      n.y = Math.min(plot.b - bottom, Math.max(plot.t + top, n.y));
      // Keep icons and labels off the x-axis captions at the two ends.
      if ((n.x < plot.l + capW + 50 || n.x > plot.r - capW - 50) && n.y > cy - bottom - 62 && n.y < cy + top) n.y = n.y < cy - 40 ? cy - bottom - 62 : cy + top;
    }
  }
  ctx.textAlign = 'center';
  for (const n of nodes) {
    const x = n.x - icon / 2, y = n.y - icon / 2;
    drawIcon(n.i, x, y, icon, 17);
  }
  ctx.textAlign = 'left'; ctx.fillStyle = muted; ctx.font = font(26, 500);
  ctx.fillText(`从 ${apps.length} 个 App 里挑了 ${points.length} 个 · 名字来自 App 资源库录屏`, 80, H - 44);
  ctx.textAlign = 'right'; ctx.fillText('jyuwaaw.github.io', W - 80, H - 44);
  $('chart-wrap').hidden = false;
}

$('save').addEventListener('click', () => {
  $('chart').toBlob(blob => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'app-quadrant.png'; a.click();
  }, 'image/png');
});
