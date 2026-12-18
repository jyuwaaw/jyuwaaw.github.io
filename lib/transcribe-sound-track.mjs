// The sound of an MP4 or QuickTime video, read out on its own. The file's
// index says where every AAC frame of the sound track is; each is copied out
// behind an ADTS header, which makes a small file any browser decodes.
//
// Two reasons not to hand the browser the video itself: Safari's decoder does
// not open a .mov at all, which is how an iPhone gives a page its videos and
// screen recordings; and this way nothing of the picture is read, so the video
// can be far bigger than would fit in memory.
//
// `reader` is { size, read(start, end) } with read resolving to an ArrayBuffer.

const MAX_INDEX_BYTES = 96 * 1024 * 1024;
const MAX_TOP_BOXES = 64;
const MAX_FRAMES = 4_000_000;
// An hour of sound at a high bit rate. A longer track is still found, so its
// length can be told, but it is not read.
const MAX_TRACK_BYTES = 128 * 1024 * 1024;
const MAX_READ_BYTES = 8 * 1024 * 1024;
// Picture this short between two runs of sound is read along with them: one
// read of a little too much is quicker than thousands of exact ones.
const MAX_GAP_BYTES = 256 * 1024;
const READS_AT_ONCE = 8;
const ADTS = 7;
const FRAME_SAMPLES = 1024;
const RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

const fourcc = (view, at) => String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));

// A box header at `at`: its type, where its contents start, and where it ends.
function boxAt(view, at, limit) {
  if (at + 8 > limit) return null;
  let size = view.getUint32(at);
  let head = 8;
  if (size === 1) {
    if (at + 16 > limit) return null;
    size = Number(view.getBigUint64(at + 8));
    head = 16;
  } else if (size === 0) size = limit - at;
  if (size < head || at + size > limit) return null;
  return { type: fourcc(view, at + 4), start: at + head, end: at + size };
}
function* boxesIn(view, from, to) {
  for (let box = boxAt(view, from, to); box; box = boxAt(view, box.end, to)) yield box;
}
function child(view, parent, type) {
  for (const box of boxesIn(view, parent.start, parent.end)) if (box.type === type) return box;
  return null;
}

// The index of the whole file (`moov`), wherever it is: at the front, or after
// the media as cameras and phones write it.
async function fileIndex(reader) {
  let at = 0;
  for (let seen = 0; seen < MAX_TOP_BOXES && at + 8 <= reader.size; seen++) {
    const head = new DataView(await reader.read(at, Math.min(reader.size, at + 16)));
    if (head.byteLength < 8) return null;
    let size = head.getUint32(0);
    let skip = 8;
    if (size === 1) {
      if (head.byteLength < 16) return null;
      size = Number(head.getBigUint64(8));
      skip = 16;
    } else if (size === 0) size = reader.size - at;
    if (size < skip || at + size > reader.size) return null;
    if (fourcc(head, 4) === 'moov') return size > MAX_INDEX_BYTES ? null : new DataView(await reader.read(at + skip, at + size));
    at += size;
  }
  return null;
}

// MPEG-4 descriptors: a tag, a length of one to four bytes, the contents.
function descriptor(view, at, end) {
  if (at + 2 > end) return null;
  const tag = view.getUint8(at++);
  let length = 0;
  for (let i = 0; i < 4; i++) {
    if (at >= end) return null;
    const byte = view.getUint8(at++);
    length = (length << 7) | (byte & 0x7f);
    if (!(byte & 0x80)) break;
  }
  return at + length > end ? null : { tag, start: at, end: at + length };
}

// What an ADTS header has to say about the track: the kind of AAC, the rate
// and the channels, from the decoder's own settings. Null for sound that is
// not AAC or that ADTS cannot describe.
function aacSettings(view, start, end) {
  let bit = start * 8;
  const take = count => {
    let value = 0;
    for (let i = 0; i < count; i++, bit++) {
      if (bit >= end * 8) return NaN;
      value = value * 2 + ((view.getUint8(bit >> 3) >> (7 - (bit & 7))) & 1);
    }
    return value;
  };
  const kind = () => { const five = take(5); return five === 31 ? 32 + take(6) : five; };
  const rate = () => { const index = take(4); return index === 15 ? RATES.indexOf(take(24)) : index; };
  let object = kind();
  const rateIndex = rate();
  const channels = take(4);
  // High-efficiency AAC named outright: the frames are the plain kind underneath,
  // at the rate already read, and a decoder finds the rest in them.
  if (object === 5 || object === 29) { rate(); object = kind(); }
  if (!(object >= 1 && object <= 4) || !(rateIndex >= 0 && rateIndex < RATES.length) || !(channels >= 1 && channels <= 7)) return null;
  return { object, rateIndex, channels };
}

// The settings of a track's AAC, from its description (`stsd`). An MP4 keeps
// the `esds` box right in the sample entry and QuickTime wraps it in a `wave`
// box behind one of three layouts, so it is looked for by name.
function trackSettings(view, stsd) {
  const entry = boxAt(view, stsd.start + 8, stsd.end);
  if (!entry || entry.type !== 'mp4a') return null;
  for (let at = entry.start; at + 12 <= entry.end; at++) {
    if (view.getUint32(at) !== 0x65736473) continue;   // 'esds'
    const stream = descriptor(view, at + 8, entry.end);
    if (!stream || stream.tag !== 3) continue;
    const flags = view.getUint8(stream.start + 2);
    let inner = stream.start + 3;
    if (flags & 0x80) inner += 2;
    if (flags & 0x40) inner += 1 + view.getUint8(inner);
    if (flags & 0x20) inner += 2;
    const decoder = descriptor(view, inner, stream.end);
    // 0x40 is MPEG-4 audio; the MPEG-2 kinds and MP3 carry no settings to read.
    if (!decoder || decoder.tag !== 4 || view.getUint8(decoder.start) !== 0x40) return null;
    const specific = descriptor(view, decoder.start + 13, decoder.end);
    return specific && specific.tag === 5 ? aacSettings(view, specific.start, specific.end) : null;
  }
  return null;
}

// Where a track's frames are in the file: its chunks, each a run of frames one after another.
function trackFrames(view, stbl) {
  const stsz = child(view, stbl, 'stsz');
  const stsc = child(view, stbl, 'stsc');
  const stco = child(view, stbl, 'stco');
  const co64 = child(view, stbl, 'co64');
  const offsets = stco || co64;
  if (!stsz || !stsc || !offsets || stsz.end - stsz.start < 12) return null;
  const fixed = view.getUint32(stsz.start + 4);
  const count = view.getUint32(stsz.start + 8);
  // A fragmented file keeps its frames outside this index: none are listed here.
  if (!count || count > MAX_FRAMES || (!fixed && stsz.start + 12 + count * 4 > stsz.end)) return null;
  const sizeOf = i => fixed || view.getUint32(stsz.start + 12 + i * 4);
  const chunkCount = view.getUint32(offsets.start + 4);
  if (offsets.start + 8 + chunkCount * (stco ? 4 : 8) > offsets.end) return null;
  const chunkAt = i => stco ? view.getUint32(stco.start + 8 + i * 4) : Number(view.getBigUint64(co64.start + 8 + i * 8));
  const runs = view.getUint32(stsc.start + 4);
  if (stsc.start + 8 + runs * 12 > stsc.end) return null;
  const chunks = [];
  let frame = 0;
  for (let run = 0; run < runs && frame < count; run++) {
    const first = view.getUint32(stsc.start + 8 + run * 12) - 1;
    const each = view.getUint32(stsc.start + 12 + run * 12);
    const next = run + 1 < runs ? view.getUint32(stsc.start + 8 + (run + 1) * 12) - 1 : chunkCount;
    if (first < 0 || !each) return null;
    for (let chunk = first; chunk < next && chunk < chunkCount && frame < count; chunk++) {
      const frames = Math.min(each, count - frame);
      let bytes = 0;
      for (let i = 0; i < frames; i++) {
        const size = sizeOf(frame + i);
        // An ADTS header has 13 bits for a frame's length.
        if (!size || size + ADTS > 0x1fff) return null;
        bytes += size;
      }
      chunks.push({ at: chunkAt(chunk), first: frame, frames, bytes });
      frame += frames;
    }
  }
  return frame === count ? { count, sizeOf, chunks } : null;
}

function adtsHeader(out, at, { object, rateIndex, channels }, size) {
  const length = size + ADTS;
  out[at] = 0xff;
  out[at + 1] = 0xf1;   // MPEG-4, no checksum
  out[at + 2] = ((object - 1) << 6) | (rateIndex << 2) | (channels >> 2);
  out[at + 3] = ((channels & 3) << 6) | (length >> 11);
  out[at + 4] = (length >> 3) & 0xff;
  out[at + 5] = ((length & 7) << 5) | 0x1f;
  out[at + 6] = 0xfc;
}

// The stretches of the file to read, each holding one chunk or several that
// lie close together. A file can alternate sound and picture every frame.
function spans(chunks) {
  const out = [];
  for (const chunk of chunks) {
    const last = out[out.length - 1];
    const end = chunk.at + chunk.bytes;
    if (last && chunk.at >= last.at + last.bytes && chunk.at - (last.at + last.bytes) <= MAX_GAP_BYTES && end - last.at <= MAX_READ_BYTES) {
      last.bytes = end - last.at;
      last.chunks.push(chunk);
    } else out.push({ at: chunk.at, bytes: chunk.bytes, chunks: [chunk] });
  }
  return out;
}

// The first AAC sound track of an MP4 or QuickTime file: how long it plays,
// how many bytes it comes to, and `read()` for the track itself as ADTS.
// Null when the file is something else, has no such track, keeps it in a way
// this does not follow (fragments, other codecs) or is damaged: the caller
// then lets the browser try the whole file.
export async function findSoundTrack(reader) {
  // An index that lies about its own sizes ends in a read past its end.
  try { return await locate(reader); } catch { return null; }
}

async function locate(reader) {
  const view = await fileIndex(reader);
  if (!view) return null;
  for (const trak of boxesIn(view, 0, view.byteLength)) {
    if (trak.type !== 'trak') continue;
    const mdia = child(view, trak, 'mdia');
    const hdlr = mdia && child(view, mdia, 'hdlr');
    if (!hdlr || hdlr.end - hdlr.start < 12 || fourcc(view, hdlr.start + 8) !== 'soun') continue;
    const minf = child(view, mdia, 'minf');
    const stbl = minf && child(view, minf, 'stbl');
    const stsd = stbl && child(view, stbl, 'stsd');
    const settings = stsd && trackSettings(view, stsd);
    const frames = settings && trackFrames(view, stbl);
    if (!frames || frames.chunks.some(chunk => chunk.at + chunk.bytes > reader.size)) continue;
    const bytes = frames.chunks.reduce((sum, chunk) => sum + chunk.bytes, 0) + frames.count * ADTS;
    return {
      seconds: frames.count * FRAME_SAMPLES / RATES[settings.rateIndex],
      bytes,
      async read() {
        if (bytes > MAX_TRACK_BYTES) throw new Error('track too long');
        const out = new Uint8Array(bytes);
        const runs = spans(frames.chunks);
        let at = 0;
        for (let i = 0; i < runs.length; i += READS_AT_ONCE) {
          const batch = runs.slice(i, i + READS_AT_ONCE);
          const parts = await Promise.all(batch.map(run => reader.read(run.at, run.at + run.bytes)));
          batch.forEach((run, j) => {
            const part = new Uint8Array(parts[j]);
            if (part.length !== run.bytes) throw new Error('short read');
            for (const chunk of run.chunks) {
              let from = chunk.at - run.at;
              for (let frame = chunk.first; frame < chunk.first + chunk.frames; frame++) {
                const size = frames.sizeOf(frame);
                adtsHeader(out, at, settings, size);
                out.set(part.subarray(from, from + size), at + ADTS);
                at += ADTS + size;
                from += size;
              }
            }
          });
        }
        return out;
      },
    };
  }
  return null;
}
