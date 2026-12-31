import { castLabel } from '../../../lib/juben-flow.mjs';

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

const serif = '"Songti SC","STSong","Noto Serif CJK SC","SimSun",serif';
const sans = '"PingFang SC","Microsoft YaHei",sans-serif';
const cream = '#fff7e6';
const margin = 78;
const width = 1080 - 2*margin;

// Treat the cast as a ticket stub. Short sessions sit opposite the names.
// Longer ones move onto their own line before we start breaking up the cast.
export function ticketLayout(play, end, measure) {
  const { cast } = play;
  const badge = cast.count < 10 ? 148 : 172;
  const room = width - badge - 24;
  const session = [play.time.trim(), play.place.trim()].filter(Boolean);
  const when = session.join('  ·  ');
  const alongside = !!when && measure(when,38) + 38 + measure(castLabel(cast),46) <= room;
  const details = !when || alongside ? [] : measure(when,38) <= width ? [when] : session;
  const names = rosterRows(cast,(row,size)=>measure(row,size)<=room);
  const last = 1336 - (end.trim() ? end.split('\n').length * 64 : 0);
  const extra = names.length + details.length - 1;
  const step = Math.min(65,Math.floor(490/Math.max(1,extra)));
  const first = last - extra*step;
  return {
    names, details, first, step, badge, rule:first-93,
    side:alongside ? when : '',
    nameWidth:alongside ? room - measure(when,38) - 38 : room,
  };
}

// One continuous inset rule, with scooped corners like a printed ticket.
function frame(ctx, w, h, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.globalAlpha = .5;
  ctx.lineWidth = 3;
  const inset = 29, r = 24;
  const x = w - inset, y = h - inset;
  ctx.beginPath();
  ctx.arc(inset,inset,r,Math.PI/2,0,true);
  ctx.arc(x,inset,r,Math.PI,Math.PI/2,true);
  ctx.arc(x,y,r,-Math.PI/2,-Math.PI,true);
  ctx.arc(inset,y,r,0,-Math.PI/2,true);
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
}

function rule(ctx, left, right, y, color) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.globalAlpha = .65;
  ctx.fillRect(left,y-1,right-left,2);
  ctx.globalAlpha = 1;
  for (const x of [left,right]) {
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(Math.PI/4);
    ctx.fillRect(-5,-5,10,10);
    ctx.restore();
  }
  ctx.restore();
}

// Engraved curves give the three paper stocks a motif of their own.
// Keep the count on the ticket only. No invented scene for an unknown book.
function stationery(ctx, play, floor) {
  const paper = ctx.createLinearGradient(0,0,1080,1440);
  paper.addColorStop(0,play.paper[0]);
  paper.addColorStop(1,play.paper[1]);
  ctx.fillStyle = paper;
  ctx.fillRect(0,0,1080,1440);
  ctx.save();
  ctx.strokeStyle = play.color;
  ctx.lineWidth = 1.7;
  ctx.globalAlpha = .32;
  for (let i=0;i<46;i++) {
    ctx.beginPath();
    ctx.moveTo(-10,floor-425+i*10);
    ctx.bezierCurveTo(315,floor-660+i*16,565,floor+215-i*7,1090,floor-215+i*4);
    ctx.stroke();
  }
  if (floor>810) {
    const mark = play.cast.count===1 && play.cast.names.length ? play.mark : play.name;
    const size = Math.min(182,Math.floor(836/Math.max(1,Array.from(mark).length)));
    ctx.font = '600 '+size+'px '+serif;
    ctx.textAlign = 'right';
    ctx.fillStyle = play.color;
    ctx.globalAlpha = 1;
    ctx.fillText(mark,1080-margin,Math.min(849,floor-112),width);
  }
  ctx.restore();
}

function backdrop(ctx, image, play, ticket) {
  const w = ctx.canvas.width, h = ctx.canvas.height;
  ctx.fillStyle = '#070c0e';
  ctx.fillRect(0,0,w,h);
  let exposure = .28;
  if (image) {
    const scale = Math.max(w / image.naturalWidth,h / image.naturalHeight);
    const sw = image.naturalWidth*scale, sh = image.naturalHeight*scale;
    const x = (w-sw)/2, y = (h-sh)/2;
    ctx.drawImage(image,x,y,sw,sh);
    exposure = letteringShade(image,x,y,sw,sh);
  } else stationery(ctx,play,ticket.rule);
  const shade = ctx.createLinearGradient(0,0,0,h);
  const floor = ticket.rule;
  for (const [y,a] of [
    [0,Math.max(exposure,.42)],[360,exposure],[530,Math.max(.22,exposure-.08)],
    [Math.max(540,floor-317),floor<810 ? .26 : Math.max(0,exposure-.57)],
    [floor,.78],[h,.94],
  ]) shade.addColorStop(y/h,'rgba(4,10,10,'+a+')');
  ctx.fillStyle = shade;
  ctx.fillRect(0,0,w,h);
  frame(ctx,w,h,play.color);
}

// The proof and downloaded PNG always use the same 1080 × 1440 canvas.
export function paint(canvas, image, play, draft) {
  const ctx = canvas.getContext('2d');
  const right = canvas.width - margin;
  const accent = play.color;
  const measure = (value,size,face=sans) => {
    ctx.font = '600 '+size+'px '+face;
    return ctx.measureText(value).width;
  };
  function print(value, x, y, size, color, face=serif, max=width, weight=600) {
    ctx.font = weight+' '+size+'px '+face;
    ctx.fillStyle = color;
    ctx.fillText(value,x,y,max);
  }

  ctx.save();
  const ticket = ticketLayout(play,draft.end,measure);
  backdrop(ctx,image,play,ticket);
  const book = '《'+play.name+'》';
  const bookSize = Math.min(48,Math.floor(48*652/measure(book,48)));
  const bookEdge = margin - bookSize*.46 + measure(book,bookSize);
  const label = '拼 车 邀 请';
  const labelX = right - measure(label,32);
  rule(ctx,bookEdge+26,labelX-34,99,accent);
  rule(ctx,margin+5,right-5,ticket.rule,accent);
  ctx.shadowColor = '#000a';
  ctx.shadowBlur = 10;
  print(book,margin-bookSize*.46,99+bookSize*.36,bookSize,accent,sans);
  print(label,labelX,110,32,accent,sans);

  const title = draft.title.split('\n');
  const extent = Math.max(1,...title.map(row=>measure(row,102,serif)));
  const size = Math.min(102,Math.floor(102*(play.titleWidth || width)/extent));
  const lead = Math.round(size*1.15);
  const top = title.length>1 ? 252 : 274;
  title.forEach((row,i)=>print(row,margin,top+i*lead,size,i ? accent : cream));
  const quoteTop = top + (title.length-1)*lead + 99;
  draft.quote.split('\n').forEach((row,i)=>{
    const x = margin - (/^[「『“]/.test(row) ? 18 : 0);
    print(row,x,quoteTop+i*62,43,cream,serif,824,500);
  });

  const { names, details, side, first, step, badge, nameWidth } = ticket;
  for (const [i,row] of details.entries()) {
    print(row,margin,first+i*step,Math.min(38,step-4),accent,sans);
  }
  const y = first + details.length*step;
  const nameSize = Math.min(step-6,58,Math.floor(58*nameWidth/Math.max(1,...names.map(row=>measure(row,58)))));
  const mid = y - Math.round(nameSize*.36);
  ctx.shadowBlur = 0;
  ctx.strokeStyle = accent;
  ctx.lineWidth = 2;
  const half = Math.min(30,step/2-2);
  ctx.strokeRect(margin,mid-half,badge,half*2);
  ctx.textAlign = 'center';
  print('缺 '+play.cast.count+' 人',margin+badge/2,mid+12,Math.min(35,step-10),accent,sans,badge-16);
  ctx.textAlign = 'left';
  names.forEach((row,i)=>print(row,margin+badge+24,y+i*step,nameSize,cream,sans,nameWidth));
  if (side) print(side,right-measure(side,38),mid+14,38,cream,sans);
  const closing = draft.end.split('\n');
  closing.forEach((row,i)=>print(row,margin,1343-(closing.length-1-i)*64,43,accent));
  ctx.restore();
}
