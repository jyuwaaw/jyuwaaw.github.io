// The library: pieces transcribed with Note for Note's deep route, kept on the site
// to look at and play. This file lists them; the notes of each are a file of
// their own under public/transcribe/library/, fetched when its page opens.
// No browser APIs here, so the pages, the tool that adds a piece
// (tools/transcribe-eval/library-piece.mjs) and the tests share it.
import { TECHNIQUES, fingered } from './transcribe.mjs';

export const LIBRARY_PATH = '/transcribe/library';
export const pieceFile = slug => `${LIBRARY_PATH}/${slug}.json`;

// Every one of these is somebody else's music, heard from a public recording
// and written down by a model, with nobody's corrections. So each says whose
// it is and links to where it was heard, and only its notes are kept: never
// the recording. An arrangement its arranger sells or shares as a score is
// here as a part only, and `part` says which.
//   seconds, notes: what the file holds, checked by the tests
//   route: how it was transcribed
const WHOLE = 'GPT-6.3 Astra（medium）只听录音，一次扒完整首';
export const pieces = [
  { slug: 'merry-christmas-mr-lawrence', title: 'Merry Christmas Mr. Lawrence', credit: '坂本龙一作曲、演奏（Playing the Piano 2022）',
    instrument: 'piano', source: 'https://www.youtube.com/watch?v=ELJf83TelA0', part: null, seconds: 342, notes: 2312, route: WHOLE, made: '2026-12-14' },
  { slug: 'merry-go-round-of-life', title: '人生的旋转木马（钢琴独奏版）', credit: '久石让作曲、演奏（Piano Stories Best ’88–’08）',
    instrument: 'piano', source: 'https://www.youtube.com/watch?v=X5YFZ5Xr3Js', part: null, seconds: 261, notes: 2476, route: WHOLE, made: '2026-12-16' },
  { slug: 'comptine-dun-autre-ete', title: 'Comptine d’un autre été, l’après-midi', credit: 'Yann Tiersen 作曲、演奏（《天使爱美丽》原声）',
    instrument: 'piano', source: 'https://www.youtube.com/watch?v=znfYwABeSZ0', part: null, seconds: 140, notes: 1015, route: WHOLE, made: '2026-12-16' },
  { slug: 'unravel', title: 'Unravel（钢琴，Animenz 版）', credit: 'TK from 凛として時雨 作曲，Animenz 编配、演奏',
    instrument: 'piano', source: 'https://www.youtube.com/watch?v=sEQf5lcnj_o', part: '开头 16 小节，原视频的 0:03–0:32', seconds: 29.8, notes: 231,
    route: WHOLE, made: '2026-12-16' },
  { slug: 'rashomon', title: '罗生门（指弹）', credit: '伟康吉他教室编配、演奏',
    instrument: 'guitar', source: 'https://www.bilibili.com/video/BV1tvyABwENy/', part: '示范演奏的第 9–16 小节，全曲 28 小节', seconds: 31.62, notes: 113,
    route: 'GPT-6.3 Astra 精扒，每 30 秒一段，五段拼成整首；变调夹、弦和品位也是它判断的', made: '2026-12-14' },
  { slug: 'outer-wilds-yingdu-sdg', title: 'Outer Wilds（指弹，影度SDG 版）', credit: 'Andrew Prahlow 作曲，影度SDG 编配、演奏',
    instrument: 'guitar', source: 'https://www.bilibili.com/video/BV12Cge6TEab/', part: '第 5–14 小节，全曲 51 小节', seconds: 27.142, notes: 92,
    route: WHOLE + '；调弦、弦、品位和泛音是它判断的，变调夹的位置是看画面定的', made: '2026-12-14' },
  { slug: 'outer-wilds-huashenwu', title: 'Outer Wilds（指弹，化身无 版）', credit: 'Andrew Prahlow 作曲，化身无_钢琴与吉他 编配、演奏',
    instrument: 'guitar', source: 'https://www.bilibili.com/video/BV1DQ19zKE3d/', part: '第 9–20 小节，全曲 53 小节', seconds: 32.404, notes: 156,
    route: WHOLE + '；弦和品位也是它判断的', made: '2026-12-15' },
];

export const INSTRUMENT_NAMES = { guitar: '吉他', piano: '钢琴' };
export const clock = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');

const round3 = value => Math.round(value * 1000) / 1000;

// A piece's file -> the result the page shows. The file's notes are rows of
// [onset, offset, pitch], or for a guitar [onset, offset, pitch, string,
// technique] as a deep answer has them: the fret is worked out here.
export function pieceResult(piece, data) {
  const tab = data.tab || null;
  const notes = data.notes.map(([onset, offset, pitch, string, technique]) => {
    const note = { onset, offset, pitch, source: 'kept' };
    return (tab && string && fingered(note, tab, string, TECHNIQUES[technique] || 'pluck')) || note;
  });
  return {
    source: 'library', name: piece.title, instrument: piece.instrument, seconds: data.seconds, start: 0, stage: 'deep',
    notes, ghosts: [], summary: '', sheet: data.sheet,
    tab: notes.some(note => note.string) ? tab : null, pedal: data.pedal?.length ? data.pedal : null,
  };
}

// The stretch of a piece from `from` to `to` seconds, as a file of its own
// that starts at zero. Its last notes ring on for up to `tail` seconds.
// `barLine` is the time of any bar line of the whole piece; near the stretch
// is best, since a player's bars drift from the stated tempo.
export function excerptOf(data, from, to, { barLine = data.sheet.downbeat, tail = 1 } = {}) {
  const seconds = round3(to - from + tail);
  const notes = data.notes.filter(([onset]) => onset >= from && onset < to)
    .map(([onset, offset, ...rest]) => [round3(onset - from), round3(Math.min(offset - from, seconds)), ...rest]);
  const pedal = (data.pedal || []).filter(([down, up]) => up > from && down < to)
    .map(([down, up]) => [round3(Math.max(0, down - from)), round3(Math.min(seconds, up - from))]);
  const bar = 60 / data.sheet.tempo * (4 / data.sheet.meter[1]) * data.sheet.meter[0];
  const downbeat = round3((((barLine - from) % bar) + bar) % bar);
  const { pedal: _, ...rest } = data;
  return { ...rest, seconds, sheet: { ...data.sheet, downbeat }, notes, ...(pedal.length ? { pedal } : {}) };
}
