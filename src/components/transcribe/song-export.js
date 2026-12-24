// A song's sheet as something anyone can open: pages as one PDF, or as pictures. Made in the browser with
// nothing but a canvas: the sheet is cut between its lines and flowed onto A4 pages, never through a line.
// A source is { title, name, facts, kind: 'svg', svg, width, rows, numbers } (an SVG and where its lines
// are, in its own units) or { kind: 'chords', sections: [{ title, cells: [[{ text, held }]] }] }.
const PAGE = { width: 1654, height: 2339, side: 110, top: 120, bottom: 130 };   // A4 at 200 dots an inch
const INK = '#111111', SOFT = '#666666', RULE = '#c8c8c8';
const FONT = 'system-ui, -apple-system, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
const SYMBOLS = '"Apple Symbols", "Arial Unicode MS", "Segoe UI Symbol", "Noto Sans Symbols2", sans-serif';
// What the numbered notation needs to look the same outside the page's stylesheet.
const NUMBERS_CSS = `svg{font-family:${FONT};fill:${INK}} .jp-back line{stroke:#b5b5b5;stroke-width:1} .jp-small{fill:${SOFT};font-size:10.5px} .jp-chord{font-size:12.5px;font-weight:650} .jp-sign{font-family:${SYMBOLS};font-weight:400} .jp-arcs path{fill:none;stroke:${INK};stroke-width:1.1} .jp-hit,.nfn-cursor{display:none}`;

const content = PAGE.width - 2 * PAGE.side;

// One line of an SVG sheet as a picture: the whole SVG, looked at through that line.
function rowImage(source, [from, to]) {
  const svg = source.svg.cloneNode(true), height = to - from, scale = content / source.width;
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  svg.setAttribute('viewBox', `0 ${from} ${source.width} ${height}`);
  svg.setAttribute('width', String(content)); svg.setAttribute('height', String(Math.round(height * scale)));
  svg.removeAttribute('style'); svg.removeAttribute('class');
  if (source.numbers) { const style = document.createElementNS('http://www.w3.org/2000/svg', 'style'); style.textContent = NUMBERS_CSS; svg.prepend(style); }
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('a line of the sheet could not be drawn')); };
    image.src = url;
  });
}

// The blocks a sheet is made of, top to bottom: each has a height on the page and draws itself at a place.
function blocksOf(source) {
  if (source.kind === 'svg') {
    const scale = content / source.width;
    return source.rows.map(row => ({ height: Math.round((row[1] - row[0]) * scale), draw: async (ctx, x, y) => ctx.drawImage(await rowImage(source, row), x, y) }));
  }
  // Chords: a section's name with its first row of bars, then the rest of its rows, four bars to a row.
  const blocks = [], gap = 14, cellW = (content - 3 * gap) / 4, cellH = 92, titleH = 70;
  for (const section of source.sections) {
    for (let from = 0; from < section.cells.length; from += 4) {
      const first = from === 0, cells = section.cells.slice(from, from + 4);
      blocks.push({ height: (first ? titleH : 0) + cellH + gap, draw: async (ctx, x, y) => {
        if (first) { ctx.fillStyle = SOFT; ctx.font = `600 28px ${FONT}`; ctx.textAlign = 'left'; ctx.fillText(section.title, x, y + 48); y += titleH; }
        cells.forEach((cell, i) => {
          const left = x + i * (cellW + gap);
          ctx.strokeStyle = RULE; ctx.lineWidth = 2; ctx.beginPath(); ctx.roundRect(left, y, cellW, cellH, 12); ctx.stroke();
          cell.forEach((chord, k) => {
            ctx.fillStyle = chord.held ? '#9a9a9a' : INK; ctx.font = `${chord.held ? 400 : 650} 34px ${FONT}`;
            const at = cell.length === 1 ? left + 24 : left + 24 + k * (cellW - 48) / cell.length;
            ctx.textAlign = 'left'; ctx.fillText(chord.text, at, y + 58, (cellW - 48) / cell.length - 6);
          });
        });
      } });
    }
  }
  return blocks;
}

// Which block goes on which page: a block that does not fit starts the next page.
function layOut(blocks, headHeight) {
  const pages = [[]]; let y = PAGE.top + headHeight;
  for (const block of blocks) {
    if (y + block.height > PAGE.height - PAGE.bottom && pages[pages.length - 1].length) { pages.push([]); y = PAGE.top; }
    pages[pages.length - 1].push({ block, y }); y += block.height;
  }
  return pages;
}

async function drawPage(source, placed, number, total) {
  const canvas = document.createElement('canvas'); canvas.width = PAGE.width; canvas.height = PAGE.height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, PAGE.width, PAGE.height);
  ctx.textBaseline = 'alphabetic';
  if (number === 1) {
    ctx.fillStyle = INK; ctx.textAlign = 'left'; ctx.font = `650 52px ${FONT}`; ctx.fillText(source.title, PAGE.side, PAGE.top + 48, content);
    ctx.fillStyle = SOFT; ctx.font = `400 26px ${FONT}`; ctx.fillText(source.facts.join(' · '), PAGE.side, PAGE.top + 96, content);
  }
  for (const { block, y } of placed) await block.draw(ctx, PAGE.side, y);
  ctx.fillStyle = '#8a8a8a'; ctx.font = `400 22px ${FONT}`;
  ctx.textAlign = 'left'; ctx.fillText('听音扒谱 · 机器从录音里扒出来的，可能有错', PAGE.side, PAGE.height - 64);
  ctx.textAlign = 'right'; ctx.fillText(`${source.title} · ${number} / ${total}`, PAGE.width - PAGE.side, PAGE.height - 64);
  return canvas;
}
const blobOf = (canvas, type, quality) => new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('the page could not be saved'))), type, quality));

// A PDF whose pages are pictures: the least a reader needs, written by hand.
function pdfOf(title, pictures) {
  const text = new TextEncoder(), parts = [], offsets = []; let length = 0;
  const push = chunk => { const bytes = typeof chunk === 'string' ? text.encode(chunk) : chunk; parts.push(bytes); length += bytes.length; };
  const object = (number, body, stream) => {
    offsets[number] = length; push(`${number} 0 obj\n${body}\n`);
    if (stream) { push('stream\n'); push(stream); push('\nendstream\n'); }
    push('endobj\n');
  };
  const hex = [...title].flatMap(ch => { const code = ch.codePointAt(0); return code > 0xffff ? [0xd800 + ((code - 0x10000) >> 10), 0xdc00 + ((code - 0x10000) & 0x3ff)] : [code]; }).map(unit => unit.toString(16).padStart(4, '0')).join('');
  push('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n');
  const count = pictures.length, W = 595.28, H = 841.89;
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Count ${count} /Kids [${pictures.map((_, i) => `${4 + 3 * i} 0 R`).join(' ')}] >>`);
  object(3, `<< /Title <feff${hex}> /Producer (Note for Note) >>`);
  pictures.forEach((picture, i) => {
    const page = 4 + 3 * i, draw = text.encode(`q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`);
    object(page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${page + 2} 0 R >> >> /Contents ${page + 1} 0 R >>`);
    object(page + 1, `<< /Length ${draw.length} >>`, draw);
    object(page + 2, `<< /Type /XObject /Subtype /Image /Width ${PAGE.width} /Height ${PAGE.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${picture.length} >>`, picture);
  });
  const xref = length, total = 4 + 3 * count;
  push(`xref\n0 ${total}\n0000000000 65535 f \n` + Array.from({ length: total - 1 }, (_, i) => String(offsets[i + 1]).padStart(10, '0') + ' 00000 n \n').join(''));
  push(`trailer\n<< /Size ${total} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}

const safe = name => name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim().slice(0, 60) || 'sheet';

// `what` is 'pdf' or 'png'. Gives the files: one PDF, or a picture a page.
export async function exportSheet(what, source, onPage = () => {}) {
  const pages = layOut(blocksOf(source), 150), kind = source.facts[0], files = [], pictures = [];
  for (let i = 0; i < pages.length; i++) {
    onPage(i + 1, pages.length);
    const canvas = await drawPage(source, pages[i], i + 1, pages.length);
    if (what === 'pdf') pictures.push(new Uint8Array(await (await blobOf(canvas, 'image/jpeg', 0.9)).arrayBuffer()));
    else files.push(new File([await blobOf(canvas, 'image/png')], `${safe(source.title)}-${kind}${pages.length > 1 ? '-' + String(i + 1).padStart(2, '0') : ''}.png`, { type: 'image/png' }));
    canvas.width = canvas.height = 0;   // give the memory back before the next page
  }
  if (what === 'pdf') files.push(new File([pdfOf(`${source.title} ${kind}`, pictures)], `${safe(source.title)}-${kind}.pdf`, { type: 'application/pdf' }));
  return files;
}

// Hands the files over: through the share sheet where the screen is a touch screen (存到文件, 存到照片), else as downloads.
export async function hand(files, title, share) {
  if (share) {
    try { await navigator.share({ files, title }); return; }
    catch (error) { if (error.name === 'AbortError') return; }
  }
  for (const file of files) {
    const link = document.createElement('a'); link.href = URL.createObjectURL(file); link.download = file.name;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    await new Promise(resolve => setTimeout(resolve, 250));
  }
}
