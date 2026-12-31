import { castLabel, posterLines } from '../../../lib/juben-flow.mjs';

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

const serif = '"Songti SC","STSong","Noto Serif CJK SC","SimSun",serif';
const sans = '"PingFang SC","Microsoft YaHei",sans-serif';
const brush = '"Ma Shan Zheng","Kaiti SC","STKaiti","KaiTi",'+serif;
const cream = '#fff8e9';
const margin = 76;
const right = 1080-margin;
const width = right-margin;
const sealSpace = 64;
const columnGap = 52;
const rows = value => value.split('\n').map(s=>s.trim()).filter(Boolean);

function fit(lines, max, room, measure, face=sans, weight=600) {
  const longest = Math.max(1,...lines.map(line=>measure(line,max,face,weight)));
  return Math.min(max,Math.floor(max*room/longest));
}

export function posterLayout(play, end, measure) {
  const {cast} = play;
  const count = '缺 '+cast.count+' 人';
  const offset = measure(count,46,sans,500)+26;
  const room = width-offset;
  const names = rosterRows(cast,(row,size)=>measure(row,size)<=room);
  const session = [play.time.trim(),play.place.trim()].filter(Boolean);
  const when = session.join('  ·  ');
  const closing = rows(end);
  const longest = (lines, size, face) => Math.max(0,...lines.map(row=>measure(row,size,face,500)));
  const sessionWidth = longest(session,40,sans);
  const closingWidth = longest(closing,42,serif);
  const bookRoom = room - measure(names[0],54) - columnGap - sealSpace;
  const shared = !play.paper && names.length===1 && measure(play.name,84,brush,400)<=bookRoom &&
    (!sessionWidth || !closingWidth || sessionWidth+closingWidth+columnGap<=width);
  const bookWidth = shared ? bookRoom : width-sealSpace;
  const book = measure(play.name,52,brush,400)>bookWidth ? rows(posterLines(play.name,14)) : [play.name];
  const bookSize = fit(book,shared ? 128 : book.length>1 ? 56 : 92,bookWidth,measure,brush,400);

  const whenWidth = measure(when,40,sans,500);
  const side = !shared && names.length===1 && whenWidth+columnGap+measure(names[0],52)<=room ? when : '';
  const details = shared || side || !when ? [] : whenWidth<=width ? [when] : session;
  let nameWidth = room;
  if (shared) nameWidth -= measure(play.name,bookSize,brush,400)+sealSpace+columnGap;
  if (side) nameWidth -= whenWidth+columnGap;
  const lower = Math.max(closing.length,shared ? session.length : 0);
  const last = 1342 - (lower ? lower*62+28 : 0);
  const extra = names.length + details.length - 1;
  const step = Math.min(82,Math.floor(484/Math.max(1,extra)));
  const first = last-extra*step;
  const nameSize = fit(names,Math.min(68,step-10),nameWidth,measure);
  return {
    shared, book, bookSize, count, names, offset, nameSize, nameWidth, session, side, details, first, step,
    floor:first-(shared ? bookSize : 94), closing, lowerY:1342-(lower-1)*62,
  };
}

const exposures = new WeakMap();
function letteringShade(image, x, y, width, height) {
  const previous = exposures.get(image);
  if (previous?.src===image.src) return previous.shade;
  const sample = document.createElement('canvas');
  sample.width = 54;
  sample.height = 72;
  const ctx = sample.getContext('2d', {willReadFrequently:true});
  ctx.drawImage(image,x/20,y/20,width/20,height/20);
  function intensity(start) {
    const {data} = ctx.getImageData(3,start,48,25);
    const values = [];
    for (let i=0;i<data.length;i+=4) values.push(.21*data[i] + .72*data[i+1] + .07*data[i+2]);
    values.sort((a,b)=>a-b);
    const high = values[Math.floor(.97*values.length)];
    return Math.max(.19,1-59/Math.max(1,high));
  }
  const shade = [intensity(2),intensity(44)];
  exposures.set(image,{src:image.src,shade});
  return shade;
}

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

function backdrop(ctx, image, play, floor, textBottom) {
  const w = ctx.canvas.width, h = ctx.canvas.height;
  ctx.fillStyle = '#070c0e';
  ctx.fillRect(0,0,w,h);
  let top=.2, bottom=.4;
  if (image) {
    const scale = Math.max(w / image.naturalWidth,h / image.naturalHeight);
    const sw = image.naturalWidth*scale, sh = image.naturalHeight*scale;
    const x = (w-sw)/2, y = (h-sh)/2;
    ctx.drawImage(image,x,y,sw,sh);
    [top,bottom] = letteringShade(image,x,y,sw,sh);
  } else stationery(ctx,play,floor);

  const shade = ctx.createLinearGradient(0,0,0,h);
  const fade = Math.min(380,(floor-textBottom)/2);
  const middle = Math.max(0,Math.min(top,bottom)-Math.min(.48,fade/500));
  bottom = Math.max(bottom,.6);
  for (const [y,a] of [
    [0,Math.max(top,.28)],[textBottom,top],
    [textBottom+fade*.28,.8*top+.2*middle],[textBottom+fade*.72,.2*top+.8*middle],
    [textBottom+fade,middle],[floor-fade,middle],
    [floor-fade*.72,.2*bottom+.8*middle],[floor-fade*.28,.8*bottom+.2*middle],
    [floor,bottom],[h,.9],
  ]) shade.addColorStop(y/h,'rgba(4,9,10,'+a+')');
  ctx.fillStyle = shade;
  ctx.fillRect(0,0,w,h);
}

function signature(ctx, book, y, size, color) {
  ctx.save();
  ctx.font = '400 '+size+'px '+brush;
  ctx.fillStyle = color;
  book.forEach((line,i)=>ctx.fillText(line,margin-size*.045,y-(book.length-1-i)*(size+10)));
  const edge = margin + ctx.measureText(book.at(-1)).width;
  const stamp = Math.min(48,size*.58);
  ctx.translate(edge+10+stamp/2,y-stamp*.46);
  ctx.rotate(-.06);
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = '#bb3828';
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(-stamp/2,-stamp/2,stamp,stamp,[5,4,6,4]);
  else ctx.rect(-stamp/2,-stamp/2,stamp,stamp);
  ctx.fill();
  ctx.fillStyle = cream;
  ctx.font = '400 '+Math.round(stamp*.82)+'px '+brush;
  ctx.textAlign = 'center';
  ctx.fillText('邀',0,stamp*.29);
  ctx.restore();
}

export function paint(canvas, image, play, draft) {
  const ctx = canvas.getContext('2d');
  ctx.save();
  function measure(text,size,face=sans,weight=600) {
    ctx.font = weight+' '+size+'px '+face;
    return ctx.measureText(text).width;
  }
  function print(text,x,y,size,color=cream,face=sans,weight=500) {
    ctx.font = weight+' '+size+'px '+face;
    ctx.fillStyle = color;
    ctx.fillText(text,x,y);
  }

  const layout = posterLayout(play,draft.end,measure);
  const { shared, book, bookSize, first, step, floor, names, details, closing, session } = layout;
  const accent = play.color;
  const title = rows(draft.title);
  const quote = rows(draft.quote);
  const signY = shared ? first : book.length>1 ? 161 : 130;
  let cursor = shared ? 76 : signY+44;
  const headline = title.map((line,i)=>{
    const limit = !i && title.length>1 ? 85 : 104;
    const size = fit([line],limit,play.titleWidth || width,measure,serif);
    cursor += size+(i?21:0);
    return {line,size,y:cursor};
  });
  const quoteSize = fit(quote,43,width,measure,sans,400);
  const quoteY = cursor + (title.length?86:40);
  const textBottom = (quote.length ? quoteY+(quote.length-1)*63 : cursor)+22;
  backdrop(ctx,image,play,floor,textBottom);
  ctx.shadowColor = 'rgba(9,6,3,.4)';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 2;
  signature(ctx,book,signY,bookSize,accent);
  headline.forEach(({line,size,y})=>print(line,margin,y,size,cream,serif,600));
  quote.forEach((row,i)=>{
    // Hang opening quotes in the margin and close the gap after full-width punctuation.
    const x = margin - (/^[「『“]/.test(row) ? quoteSize*.52 : 0);
    const y = quoteY+i*63;
    const close = /[。？！，][」』”]$/.test(row);
    const main = close ? row.slice(0,-1) : row;
    print(main,x,y,quoteSize,cream,sans,400);
    if (close) print(row.at(-1),x+ctx.measureText(main).width-quoteSize*.48,y,quoteSize,cream,sans,400);
  });

  details.forEach((row,i)=>print(row,margin,first+i*step,40,accent));
  const y = first + details.length*step;
  const { count, offset, nameSize, side, lowerY } = layout;
  const nameX = shared ? right-measure(names[0],nameSize) : margin+offset;
  const mid = y - Math.round(nameSize*.36);
  print(count,nameX-offset,mid+16,46,accent);
  names.forEach((row,i)=>print(row,nameX,y+i*step,nameSize,cream,sans,600));
  const endSize = fit(closing,42,width,measure,serif,500);
  closing.forEach((row,i)=>print(row,margin,lowerY+i*62,endSize,cream,serif));
  ctx.textAlign = 'right';
  if (side) print(side,right,mid+14,40);
  if (shared) session.forEach((row,i)=>print(row,right,lowerY+i*62,40,accent));
  ctx.restore();
}
