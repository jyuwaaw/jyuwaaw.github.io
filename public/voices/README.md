# Voices

The instrument samples Note for Note (`/transcribe/`) plays a transcription on. They
are copies, kept here so the page plays them from this site and does not send
its visitors to anyone else's. None of them was recorded or edited for this
site.

| Folder | What it is | Licence | Copied from |
| --- | --- | --- | --- |
| `grand/` | Splendid Grand Piano: Steinway samples by Akai. One of its loudness layers (`Mp`, 62 notes). | Public domain. Its publishers' words: "released as public domain in early 2000 by Akai company". | [smpldsnds/sfzinstruments-splendid-grand-piano](https://github.com/smpldsnds/sfzinstruments-splendid-grand-piano), the web conversion of [sfzinstruments/SplendidGrandPiano](https://github.com/sfzinstruments/SplendidGrandPiano) |
| `FluidR3_GM/` | Six instruments of the FluidR3_GM soundfont by Frank Wen: two acoustic guitars, a clean electric guitar, an electric piano, a harp and a vibraphone. Each instrument is one file holding its 88 notes. | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/us/), as the packaging states. | [gleitz/midi-js-soundfonts](https://github.com/gleitz/midi-js-soundfonts) |

Every file is here in two encodings, Ogg and one Safari decodes (`.m4a` for the
piano, MP3 inside the `-mp3.js` files); a browser fetches one of them. The
audio is as published. Only the piano's file names differ: `Mp D#0.ogg` there
is `mp-ds0.ogg` here, because a development server for this site answers 404
for a name with `#` in it.

`npm run voices:fetch` fills this folder again: it reads which voices the page
offers from `lib/transcribe-voices.mjs` and fetches the files that are missing
(`-- --all` for every file). Run it after adding a voice there.
