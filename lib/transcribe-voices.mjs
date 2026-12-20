// The recorded instruments Note for Note can play a transcription on, and which
// sample files each one is. The page plays them (src/components/transcribe/
// voices.js) from the site's own copy under public/voices/, which
// scripts/fetch-voices.mjs fills from where the samples are published:
//   grand piano — Splendid Grand Piano: Steinway samples Akai released into
//                 the public domain, as converted for the web at
//                 github.com/smpldsnds/sfzinstruments-splendid-grand-piano;
//   the others  — FluidR3_GM (Frank Wen), CC BY 3.0, one file an instrument
//                 from github.com/gleitz/midi-js-soundfonts.

export const BUILT_IN = 'built-in';
// `gain` evens the voices out: on the same notes they came out up to 6 dB apart.
export const VOICES = [
  { id: BUILT_IN, label: '合成音' },
  { id: 'grand', label: '三角钢琴', piano: true, gain: 1.25 },
  { id: 'steel', label: '钢弦吉他', name: 'acoustic_guitar_steel', gain: 1.8 },
  { id: 'nylon', label: '尼龙弦吉他', name: 'acoustic_guitar_nylon', gain: 1.4 },
  { id: 'clean', label: '电吉他（清音）', name: 'electric_guitar_clean', gain: 1.8 },
  { id: 'rhodes', label: '电钢琴', name: 'electric_piano_1', gain: 1.1 },
  { id: 'harp', label: '竖琴', name: 'orchestral_harp', gain: 1.8 },
  { id: 'vibes', label: '颤音琴', name: 'vibraphone', gain: 2.2 },
];

// One loudness for every note: the piano then needs one of its five layers
// (this one covers 68–84), a quarter of the samples.
export const VELOCITY = 76;

// Where the site serves its copy, and the two folders in it.
export const VOICES_PATH = '/voices';
export const PIANO_FOLDER = 'grand';
export const SOUNDFONT_FOLDER = 'FluidR3_GM';
// Each is kept in two encodings: Ogg, and one Safari decodes.
export const PIANO_FORMATS = ['ogg', 'm4a'];
export const SOUNDFONT_FORMATS = ['ogg', 'mp3'];
export const soundfontFile = (name, format) => `${name}-${format}.js`;
// The piano's samples are published as "Mp D#0". The copy has them as
// "mp-ds0": a development server here answers 404 for a name with # in it.
export const pianoFile = sample => sample.toLowerCase().replace(/#/g, 's').replace(/ /g, '-');

// Where the samples are published, for the copy.
export const PIANO_SOURCE = 'https://smpldsnds.github.io/sfzinstruments-splendid-grand-piano/samples';
export const SOUNDFONT_SOURCE = 'https://gleitz.github.io/midi-js-soundfonts/FluidR3_GM';

// Every file of the copy: where it is kept under public/voices/ and where it
// is published. `layers` is the player's list of the piano's samples by
// loudness (smplr's LAYERS), handed in so the page does not load the player
// to read this file.
export function voiceFiles(layers) {
  const layer = layers.find(({ vel_range: [low, high] }) => low <= VELOCITY && VELOCITY <= high);
  return [
    ...layer.samples.flatMap(([, sample]) => PIANO_FORMATS.map(format => ({
      file: `${PIANO_FOLDER}/${pianoFile(sample)}.${format}`, source: `${PIANO_SOURCE}/${encodeURIComponent(sample)}.${format}` }))),
    ...VOICES.filter(voice => voice.name).flatMap(voice => SOUNDFONT_FORMATS.map(format => ({
      file: `${SOUNDFONT_FOLDER}/${soundfontFile(voice.name, format)}`, source: `${SOUNDFONT_SOURCE}/${soundfontFile(voice.name, format)}` }))),
  ];
}
