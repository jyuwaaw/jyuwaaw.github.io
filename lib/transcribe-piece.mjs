// A whole piano piece, transcribed by the piano model in the visitor's browser: how long one may be, what
// the page shows of it, and which half minute is sent when the visitor asks for the tempo, meter and key.
import { MAX_CANDIDATES, MAX_SECONDS, candidateNotes, sustained } from './transcribe.mjs';
import { MAX_FILE_SECONDS } from './transcribe-input.mjs';

// As long as a recording the page takes at all: ten minutes.
export const PIECE_MAX_SECONDS = MAX_FILE_SECONDS;

const round3 = value => Math.round(value * 1000) / 1000;
const GUESS = { tempo: 100, meter: [4, 4], key: { tonic: 'C', minor: false } };

// The piece as the song view shows it. `rows` and `pedal` are the piano model's ([onset, offset, pitch,
// strength] and [down, up]); the notes ring on while the pedal is down, since the view has no pedal of its
// own. `sheet` is the tempo, meter, key and first downbeat once they have been asked for; until then the
// score is set on a guess, and the page says so.
export function pieceData({ key, title, seconds, rows, pedal, sheet }) {
  const set = sheet || { ...GUESS, downbeat: rows[0][0] };
  return {
    kind: 'piano', key, title, own: true, named: Boolean(sheet), seconds: round3(seconds),
    sheet: set, tempo: set.tempo, meter: set.meter.join('/'),
    notes: sustained(candidateNotes(rows), pedal).map(({ onset, offset, pitch }) => ({ onset, offset, pitch })),
    capo: 0, shapes: {},
    sub: sheet ? '钢琴模型在这个浏览器里扒的音符和踏板；速度、拍号和调是听开头半分钟自动识别的'
      : '钢琴模型在这个浏览器里扒的音符和踏板，录音没有上传',
  };
}

// The half minute the model that listens is given, to name tempo, meter and key: from just before the first
// note, so that the downbeat it finds is the piece's first. Its rows are the piano model's within that
// window, in the window's own time, as that route takes them.
export function pieceWindow(rows, seconds) {
  const span = Math.min(MAX_SECONDS, seconds);
  const from = round3(Math.max(0, Math.min(seconds - span, (rows[0]?.[0] ?? 0) - 1)));
  // A note that begins in the window's last hundredth has no room to be a note in it.
  let inside = rows.filter(row => row[0] >= from && row[0] < from + span - 0.01)
    .map(([onset, offset, pitch, strength]) => {
      const start = round3(onset - from);
      return [start, Math.max(round3(start + 0.01), round3(Math.min(offset, from + span) - from)), pitch, strength];
    });
  if (inside.length > MAX_CANDIDATES) inside = inside.slice().sort((a, b) => b[3] - a[3]).slice(0, MAX_CANDIDATES).sort((a, b) => a[0] - b[0] || a[2] - b[2]);
  return { from, span, rows: inside };
}

// The sheet for the whole piece from what was heard in the window: the downbeat moves back into the piece's time.
export const pieceSheet = (answer, from) => ({ tempo: answer.tempo, meter: answer.meter, key: answer.key, downbeat: round3(from + answer.downbeat) });
