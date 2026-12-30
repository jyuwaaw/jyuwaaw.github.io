import { castLabel, casting } from '../../../lib/juben-flow.mjs';

// Keep every name together. A very long list can use the full lower half
// below the quote, instead of squeezing the whole roster onto one line.
export function rosterRows(cast, fits) {
  const full = castLabel(cast);
  if (fits(full,40)) return [full];
  const pending = cast.count - cast.names.length;
  const parts = [...cast.names, ...(pending ? ['另 '+pending+' 人待分角'] : [])];
  const rows = [];
  for (const part of parts) {
    const last = rows.at(-1);
    if (!last || !fits(last+'、'+part,34)) rows.push(part);
    else rows[rows.length-1] += '、'+part;
  }
  return rows;
}

// Sample the upper text area once per loaded image. Posters with bright
// windows, waves or a white upload need more shading than a dark stage.
const exposures = new WeakMap();
function letteringShade(image, x, y, width, height) {
  const previous = exposures.get(image);
  if (previous?.src===image.src) return previous.shade;
  const sample = document.createElement('canvas');
  sample.width = 54;
  sample.height = 30;
  const ctx = sample.getContext('2d', {willReadFrequently:true});
  ctx.drawImage(image,x/20,y/20,width/20,height/20);
  const {data} = ctx.getImageData(3,3,47,25);
  const values = [];
  for (let i=0;i<data.length;i+=4) values.push(.21*data[i] + .72*data[i+1] + .07*data[i+2]);
  values.sort((a,b)=>a-b);
  const high = values[Math.floor(.97*values.length)];
  const shade = Math.min(.79,Math.max(.27,1-67/Math.max(1,high)));
  exposures.set(image,{src:image.src,shade});
  return shade;
}

// One raster for both the live proof and the downloaded PNG.
export function paint(canvas, image, play, draft, line) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  const sans = '"PingFang SC","Microsoft YaHei",sans-serif';
  const fits = (value, size) => {
    ctx.font = '600 ' + size + 'px ' + sans;
    return ctx.measureText(value).width <= 934;
  };
  const credit = casting(play,play.cast,'','');
  const session = [play.time.trim(),play.place.trim()].filter(Boolean);
  const details = (fits(session.join('  '),36) ? [session.join('  ')] : session).filter(Boolean);
  const group = play.cast.count>1;
  const heading = '《'+play.name+'》  缺 '+play.cast.count+' 人';
  const rows = group ? [...details,heading,...rosterRows(play.cast,fits)] :
    fits(line,46) ? [line] : [
      ...details, ...(fits(credit,38) ? [credit] : ['《' + play.name + '》', '还缺 ' + play.mark]),
    ];
  const step = Math.min(61,Math.floor(470/Math.max(1,rows.length-1)));
  const extra = (rows.length-1)*step;
  let topShade = .28;
  ctx.fillStyle='#070c0e';
  ctx.fillRect(0,0,w,h);
  if (image) {
    const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight);
    const width = image.naturalWidth * scale, height = image.naturalHeight * scale;
    ctx.drawImage(image, (w-width)/2, (h-height)/2, width, height);
    topShade = letteringShade(image,(w-width)/2,(h-height)/2,width,height);
  } else {
    const paper = ctx.createLinearGradient(0,0,w,h);
    paper.addColorStop(0,play.paper[0]);
    paper.addColorStop(1,play.paper[1]);
    ctx.fillStyle = paper;
    ctx.fillRect(0,0,w,h);
    ctx.fillStyle = play.color;
    ctx.font = '600 192px "Songti SC", serif';
    ctx.textAlign = 'right';
    if (rows.length<=5) ctx.fillText(play.mark,1008,Math.min(860,1030-extra),920);
    ctx.textAlign = 'start';
  }
  const shade = ctx.createLinearGradient(0, 0, 0, h);
  for (const [p, a] of [
    [0,Math.max(topShade,.40)],[.26,topShade],[.37,Math.max(.22,topShade-.09)],
    [.49,0],[.62,0],[.79,.70],[1,.90],
  ]) {
    shade.addColorStop(p, 'rgba(4,10,10,' + a + ')');
  }
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, w, h);
  if (extra) {
    // Move the dark edge up with the roster, keeping the central subject clear.
    const backdrop = ctx.createLinearGradient(0,900-extra,0,1190-extra);
    backdrop.addColorStop(0,'rgba(4,10,10,0)');
    backdrop.addColorStop(1,'rgba(4,10,10,.54)');
    ctx.fillStyle = backdrop;
    ctx.fillRect(0,0,w,h);
  }
  const cream = '#fff6df';
  const serif = '"Songti SC","STSong","Noto Serif CJK SC","SimSun",serif';
  function lines(value, top, size, step, color, face=serif, weight=600, max=934) {
    value.split('\n').forEach((row,i) => {
      ctx.font = weight + ' ' + size + 'px ' + face;
      ctx.fillStyle = typeof color === 'string' ? color : color[i];
      ctx.fillText(row, 72, top + i*step, max);
    });
  }
  ctx.shadowColor = '#0009';
  ctx.shadowBlur = 12;
  lines('《' + play.name + '》    /    拼 车 邀 请', 100, 29, 0, play.color, sans, 500);
  const longest = Math.max(...draft.title.split('\n').map(x=>Array.from(x).length));
  const titleWidth = play.titleWidth || 921;
  lines(draft.title, 242, Math.min(101, titleWidth/longest), 118, [cream,play.color]);
  lines(draft.quote, 481, 42, 66, cream, serif, 500, 806);
  ctx.fillStyle = play.color;
  ctx.fillRect(74,1107-extra,84,4);
  rows.forEach((row,i) => {
    let size = group ? (i===details.length ? 55 : i<details.length ? 36 : 44) :
      rows.length === 1 ? 57 : i === rows.length-1 ? 52 : 40;
    while (size > 29 && !fits(row,size)) size--;
    lines(row, 1200-extra+i*step, Math.min(step-4,size), 0, group && i<details.length ? play.color : cream, sans, 600);
  });
  lines(draft.end, 1290, 44, 64, play.color);
  ctx.shadowBlur = 0;
}
