// PROTOTYPE — throwaway. Renders a fake iOS App Library alphabetical list
// (iPhone 15 Pro, 1179x2556 @3x), then a scrolling screen recording of it plus
// a few screenshots and the ground-truth app list, into ./samples/.
// Run: node public/prototypes/applib-ocr/make-sample.mjs
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const require = createRequire(import.meta.url);
const sharp = require('sharp');

const out = new URL('./samples/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const W = 1179, H = 2556, S = 3;
const listTop = 116 * S, rowH = 56 * S, headH = 34 * S, iconS = 40 * S, iconX = 20 * S, nameX = 76 * S;

const names = `微信 支付宝 淘宝 小红书 抖音 哔哩哔哩 知乎 美团 饿了么 大众点评 高德地图 百度地图 滴滴出行 12306 携程旅行 飞猪 京东 拼多多 闲鱼 网易云音乐 QQ音乐 QQ 钉钉 飞书 企业微信 腾讯会议 WPS Office 百度网盘 夸克 豆瓣 得到 微信读书 Keep 招商银行 中国银行 云闪付 美团外卖 盒马 叮咚买菜 喜马拉雅 小宇宙 剪映 醒图 美图秀秀 原神 王者荣耀 和平精英 Bilibili漫画
ChatGPT Claude Gemini Perplexity Notion Obsidian Things Todoist Slack Discord Telegram WhatsApp Instagram Threads X LinkedIn Reddit YouTube Netflix Spotify Apple Music Podcasts Kindle Duolingo Strava Uber Airbnb Google Maps Gmail Outlook Zoom GitHub Xcode TestFlight Figma Lightroom VSCO Snapseed CapCut Steam PayPal Venmo Robinhood Coinbase Calculator Calendar Camera Clock Contacts FaceTime Files Find My Fitness Freeform Health Home Mail Maps Measure Messages News Notes Phone Photos Reminders Safari Settings Shortcuts Stocks Translate Wallet Weather Voice Memos Tips Books App Store`
  .split('\n').map((line, i) => i === 0 ? line.split(' ') : line.split(' ')).flat();
// Two-word English names were split above; rejoin the ones that are really one app.
const joined = [];
const pairs = new Set(['WPS Office', 'Apple Music', 'Google Maps', 'Find My', 'Voice Memos', 'App Store']);
for (let i = 0; i < names.length; i++) {
  const two = names[i] + ' ' + names[i + 1];
  if (pairs.has(two)) { joined.push(two); i++; } else joined.push(names[i]);
}
const collator = new Intl.Collator('zh-Hans-u-co-pinyin');
const bounds = [['A', '阿'], ['B', '芭'], ['C', '擦'], ['D', '搭'], ['E', '蛾'], ['F', '发'], ['G', '噶'], ['H', '哈'], ['J', '击'], ['K', '喀'], ['L', '垃'], ['M', '妈'], ['N', '拿'], ['O', '哦'], ['P', '啪'], ['Q', '期'], ['R', '然'], ['S', '撒'], ['T', '塌'], ['W', '挖'], ['X', '昔'], ['Y', '压'], ['Z', '匝']];
const letter = (name) => {
  const c = name[0];
  if (/[0-9]/.test(c)) return '#';
  if (/[A-Za-z]/.test(c)) return c.toUpperCase();
  let pick = 'A';
  for (const [l, b] of bounds) if (collator.compare(c, b) >= 0) pick = l;
  return pick;
};
const apps = [...new Set(joined)].map(name => ({ name, letter: letter(name) }));
const order = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ#';
apps.sort((a, b) => order.indexOf(a.letter) - order.indexOf(b.letter) || collator.compare(a.name, b.name));

const palette = ['#2aae67', '#e1344b', '#1677ff', '#222', '#58cc02', '#6b5b95', '#1a8cd8', '#f6c400', '#1b2838', '#3370ff', '#10a37f', '#fb7299', '#ff5000', '#b8860b', '#1db954', '#0084ff', '#ff9f0a', '#8e8e93'];
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
let y = 0, rows = '';
let current = '';
for (const [i, app] of apps.entries()) {
  if (app.letter !== current) {
    current = app.letter;
    rows += `<text x="${iconX}" y="${y + headH - 9 * S}" font-size="${18 * S}" font-weight="600" fill="#ffffffcc">${current}</text>`;
    y += headH;
  }
  const color = palette[i % palette.length];
  const iy = y + (rowH - iconS) / 2;
  rows += `<rect x="${iconX}" y="${iy}" width="${iconS}" height="${iconS}" rx="${9 * S}" fill="${color}"/>
    <circle cx="${iconX + iconS * 0.3}" cy="${iy + iconS * 0.3}" r="${iconS * 0.16}" fill="#ffffff55"/>
    <text x="${iconX + iconS / 2}" y="${iy + iconS * 0.68}" text-anchor="middle" font-size="${18 * S}" fill="#fff">${esc(app.name[0])}</text>
    <text x="${nameX}" y="${y + rowH / 2 + 6 * S}" font-size="${17 * S}" fill="#fff">${esc(app.name)}</text>
    <rect x="${nameX}" y="${y + rowH - 1}" width="${W - nameX - 30 * S}" height="1" fill="#ffffff26"/>`;
  app.top = y; app.icon = { x: iconX, y: iy, s: iconS };
  y += rowH;
}
const listH = y + 40 * S;
const font = 'PingFang SC, Helvetica Neue, sans-serif';
const listSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${listH}" font-family="${font}">${rows}</svg>`;
const bgSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
  <stop offset="0" stop-color="#2b3a52"/><stop offset="0.5" stop-color="#3b2f4a"/><stop offset="1" stop-color="#2a2733"/></linearGradient></defs>
  <rect width="${W}" height="${H}" fill="url(#g)"/></svg>`;
const index = order.split('').map((l, i) => `<text x="${W - 9 * S}" y="${H / 2 - 13.5 * 13 * S + i * 13 * S}" text-anchor="middle" font-size="${11 * S}" font-weight="600" fill="#0a84ff">${l}</text>`).join('');
const chromeSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="${font}">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="0.3"><stop offset="0" stop-color="#2b3a52"/><stop offset="1" stop-color="#36314c"/></linearGradient></defs>
  <rect width="${W}" height="${listTop}" fill="url(#g)"/>
  <text x="${32 * S}" y="${38 * S}" font-size="${17 * S}" font-weight="600" fill="#fff">9:41</text>
  <text x="${W - 32 * S}" y="${38 * S}" text-anchor="end" font-size="${15 * S}" font-weight="600" fill="#fff">5G 82%</text>
  <rect x="${16 * S}" y="${62 * S}" width="${W - 84 * S}" height="${38 * S}" rx="${12 * S}" fill="#ffffff2e"/>
  <text x="${46 * S}" y="${87 * S}" font-size="${17 * S}" fill="#ffffffaa">App 资源库</text>
  <text x="${W - 16 * S}" y="${87 * S}" text-anchor="end" font-size="${17 * S}" fill="#0a84ff">取消</text>
  ${index}</svg>`;

const [list, bg, chrome] = await Promise.all([listSvg, bgSvg, chromeSvg].map(svg => sharp(Buffer.from(svg)).png().toBuffer()));
const view = H - listTop;
const maxScroll = listH - view;
async function frame(scroll) {
  const top = Math.round(scroll);
  const crop = await sharp(list).extract({ left: 0, top, width: W, height: Math.min(view, listH - top) }).toBuffer();
  return sharp(bg).composite([{ input: crop, left: 0, top: listTop }, { input: chrome, left: 0, top: 0 }]).png().toBuffer();
}

// Flick-style scrolling: 0.5 s still, then flicks with ease-out and short holds.
const fps = 30, flick = 0.8, hold = 0.35, step = view * 0.85;
const flicks = Math.ceil(maxScroll / step);
const duration = 0.5 + flicks * (flick + hold) + 0.5;
const scrollAt = (t) => {
  if (t < 0.5) return 0;
  const k = Math.floor((t - 0.5) / (flick + hold));
  const local = t - 0.5 - k * (flick + hold);
  const p = local >= flick ? 1 : 1 - Math.pow(1 - local / flick, 3);
  return Math.min(maxScroll, (k + p) * step);
};
const frames = `${out}frames/`;
rmSync(frames, { recursive: true, force: true });
mkdirSync(frames);
const total = Math.round(duration * fps);
for (let i = 0; i < total; i++) writeFileSync(`${frames}${String(i).padStart(4, '0')}.png`, await frame(scrollAt(i / fps)));
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(fps), '-i', `${frames}%04d.png`, '-vf', 'pad=1180:2556', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', `${out}synthetic-h264.mp4`]);
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(fps), '-i', `${frames}%04d.png`, '-vf', 'pad=1180:2556', '-c:v', 'hevc_videotoolbox', '-tag:v', 'hvc1', '-b:v', '6M', `${out}synthetic-hevc.mov`]);
for (let k = 0, s = 0; s <= maxScroll || k === 0; k++, s = Math.min(maxScroll, k * view * 0.8)) {
  writeFileSync(`${out}synthetic-shot-${k + 1}.png`, await frame(s));
  if (s === maxScroll) break;
}
rmSync(frames, { recursive: true, force: true });
writeFileSync(`${out}synthetic-truth.json`, JSON.stringify(apps.map(a => a.name)));
console.log(`${apps.length} apps, list ${listH}px, ${flicks} flicks, ${duration.toFixed(1)} s, ${total} frames`);
