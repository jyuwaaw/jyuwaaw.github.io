# Transcription evaluation

How well GPT-6.3 Astra turns a recording into notes, measured before `/transcribe/` was built. The page's design, the Worker's two modes and the numbers on the page's "说明" tab all come from here. Run in December 2026.

## What was measured

Eight clips of at most 30 seconds, all solo instruments with note-level ground truth:

| Clip | Source | Notes |
|---|---|---|
| g1 | GuitarSet `05_BN1-129-Eb_solo`, single-line solo | 44 |
| g2 | GuitarSet `05_Funk1-114-Ab_comp`, strummed funk | 181 |
| g3 | GuitarSet `05_SS2-88-F_comp`, fingerpicked chords | 135 |
| p1 | MAESTRO, Rachmaninoff Étude-Tableau Op. 39 No. 8 | 358 |
| p2 | MAESTRO, Schumann Toccata Op. 7 | 521 |
| p3 | MAESTRO, Debussy Étude No. 7 | 471 |
| p4 | MAESTRO, Debussy "Des pas sur la neige" | 49 |
| p5 | MAESTRO, Chopin Nocturne Op. 15 No. 1 | 160 |

GuitarSet is the microphone recording of player 05 (CC BY 4.0). MAESTRO v3 is the test split, 30 s to 60 s of each recording (CC BY-NC-SA 4.0, so none of it is in this repository or on the site).

The score is note F1 from `mir_eval`: a note counts when its pitch is within 50 cents and its onset within 50 ms of a reference note. Offsets are ignored. `score.py` also prints looser variants (100 and 200 ms, pitch class only, onsets only).

## Results

Note F1. "Codex" rows ran GPT-6.3 Astra through the Codex CLI on a ChatGPT login; "API" rows ran the Worker's own code against the OpenAI API with `run-worker.mjs`.

| System | g1 | g2 | g3 | p1 | p2 | p3 | p4 | p5 | Mean | Time per clip |
|---|---|---|---|---|---|---|---|---|---|---|
| Basic Pitch alone (Python reference) | .887 | .737 | .556 | .589 | .563 | .539 | .565 | .746 | **.648** | seconds |
| Basic Pitch alone (the page's JS build) | .887 | .737 | .556 | .589 | .563 | .539 | .561 | .746 | .647 | 11–17 s on CPU |
| Model hears the clip once, writes notes (`once`) | .000 | .036 | .059 | .024 | .046 | .080 | .000 | .051 | **.037** | 2–3 min |
| Model listens as often as it likes, no code (`ear`) | .045 | | | | | | | .046 | | 10–12 min |
| Model corrects Basic Pitch, effort high (`refine`) | .945 | .762 | .932 | .644 | .580 | .610 | .788 | .943 | **.775** | 1.5–6 min |
| Same, effort medium | .956 | | .929 | | | | .804 | .931 | | 0.6–1.7 min |
| Same, without the recording (`noaudio`) | .956 | | .925 | | | | .750 | .930 | | 1–5 min |
| Model writes its own analysis code (`agent`) | .957 | .893 | .959 | .941 | | | .979 | 1.000 | **.955** | 2.5–12.5 min |
| Same, effort medium | .957 | .905 | .959 | .930 | .889 | .930 | .979 | .969 | **.950** on those six, .940 on all eight | 1.2–5.8 min |
| Same, also asked for the pedal (`agent_pedal`) | | | | .887 | .897 | .933 | .979 | .969 | | 4.8–9.9 min |
| API, quick mode (corrects Basic Pitch, medium) | .956 | | .908 | | | | | | | 19 s, 31 s |
| API, deep mode (code interpreter, high) | | .901 | | | | | | .975 | | 322 s, 233 s |

What that says:

- **Listening alone does not work.** One pass gets 4% of notes; three hundred listens with self-made reference tones get 5%. The model hears rhythm and contour, not absolute pitch at note level. It said so itself on a probe of eight sine tones: all onsets right, no pitches offered.
- **Correcting a detector works, and barely needs the recording.** The model removes harmonics and re-triggers and fixes octaves: +13 points on average and never worse than the detector. Without the audio it does almost as well, so the gain is musical reasoning over the note list. It cannot add what the detector missed, which is why the dense études (p1–p3) barely move.
- **Writing its own signal processing is the strong mode.** With numpy, scipy and librosa and no pretrained model, it got 89–100% on six clips, the Rachmaninoff étude included. The perfect p5 run was checked for leakage: the logs touch only the run directory, and its onsets differ from the reference by −8 ± 8 ms with no exact matches.
- **Medium effort is enough for correcting.** Same score as high, a third of the time.
- **And for writing its own code.** Six clips, one run each: three scored the same to the note, g2 a point higher, p1 a point lower, and on p5 five onsets fell just outside 50 ms (1.000 at 100 ms). Each run took about half as long. The logs touch only the run directory. Where a medium run's onsets equal the high run's to the millisecond (g3), both had picked the same 5 ms analysis step. Deep mode therefore runs at medium.
- Tempo in the `refine` runs was exact on all three GuitarSet clips (129, 114, 88). Key was right, or the relative key, on g1, g2, p1 and p5; wrong on p4 (C major for a piece in D minor); g3 came back as F minor against a label of F; p2 and p3 were not checked.

The deep p5 run was made from the page itself, in a browser against a local `wrangler dev`, with the clip as a 160 kbps MP3; its notes were read back off the piano roll at 10 ms resolution.

Cost through the API, gpt-6.3-astra at $8 / $40 per million tokens: quick mode $0.03 (53 candidates) to $0.14 (311 candidates) a clip; deep mode $1.04 for g2 (73k input, 11k output tokens) and $0.91 for p5 (66k, 10k). Those deep runs, and the ones under Fingering, were at high effort. Medium has only been run through Codex, so what it costs and how long it takes through the API is not measured.

Caveats: eight clips, one run each, clean solo recordings only. Nothing here says how it does on a band, a voice, distortion or a phone recording.

## Pedal

Deep mode on a piano is also asked when the sustain pedal is down. MAESTRO's MIDI has the pedal the pianist used (controller 64), so `prep-data.py` keeps it and `score-pedal.py` compares. Five clips through Codex at medium effort with the `agent_pedal` prompt, which is `agent` plus the pedal:

| Clip | Presses in the clip | Press F1 | Release F1 | Note endings within 100 ms: plain `agent` | with the pedal | Time, plain → with |
|---|---|---|---|---|---|---|
| p1 | 16 | .650 | .650 | 31% | 61% | 347 → 478 s |
| p2 | 49 | .699 | .816 | 57% | 73% | 341 → 498 s |
| p3 | 32 | .571 | .719 | 32% | 70% | 251 → 451 s |
| p4 | 12 | .417 | .583 | 15% | 26% | 93 → 312 s |
| p5 | 20 | .390 | 1.000 | 47% | 92% | 173 → 288 s |
| Mean | | **.545** | **.754** | **36%** | **64%** | 241 → 405 s |

Run a second time, p1 gave .649 and .649 with 63% of endings, and p4 .333 and .250 with 22%: p4, slow and held in long pedals, is where it is weakest both times.

A press or a release counts when the model has one within 100 ms. A note ending is when the note stops sounding: where its key is let go, or under the pedal where the pedal comes up or the key is struck again. It is compared for the notes that match the reference, between the plain run's notes as written and the pedal run's notes with its own pedal applied.

- **The pedal it finds is rough, and still worth having.** It hears the pedal lift as several notes fading together, so releases come out better than presses, and its timing is typically 20–120 ms off: at 50 ms instead of 100 the two scores fall to .32 and .38. A model trained for piano (the `piano_transcription_inference` checkpoint, run here only as a yardstick) scores .87 and .88 on the same clips. Counted as time with the pedal down or up, the model agrees with the reference 83% of the time, and never lifting the pedal at all would agree 81%: these pianists hold it most of the time.
- **What it buys is the endings.** Without the pedal the model writes one length per note, somewhere between the key's release and the end of the sound, and a third of them land within 100 ms of where the note stops. Asked for the pedal, it writes the key's release and the pedal separately, and together they put two thirds within 100 ms. With the yardstick model's pedal on the same notes it would be 80%.
- **It did not visibly cost notes.** Note F1 over the five clips is .939 plain and .933 with the pedal. p1 run twice each way gave .930 and .905 plain, .887 and .919 with it: the two prompts differ by less than one prompt differs from itself. p4's second run with the pedal scored .958 against .979.
- **It costs time.** Two to three and a half minutes more a clip (second runs took 9.9 minutes on p1 and 2.8 on p4), and 1.4 times the tokens Codex counted (120k against 84k on average). What that is in dollars through the API is not measured; `TRANSCRIBE_PEDAL` set to `"off"` in `wrangler.jsonc` leaves the pedal out.

The page applies the pedal when it plays the notes, draws it under the roll, and writes it into the MIDI file. Not tested: the Worker's own deep prompt through the API (only the wording was carried over), the soft pedal and half-pedalling, which the reference has as values between 0 and 127 and this reads as down from 64.

## Fingering

Deep mode on a guitar is also asked for the tuning, the capo, and for each note its string and how it is sounded. Nothing about the instrument is given to it. Checked on three clips, one run each, through `run-worker.mjs`:

| Clip | Note F1 | Tuning and capo | Matched notes on the reference's string | Time | Cost |
|---|---|---|---|---|---|
| g1, single line around the 8th fret | .957 | standard, none: right | 44 of 44 | 186 s | $0.69 |
| g2, strummed funk | .893 | standard, none: right | 166 of 166 | 353 s | $1.33 |
| A fingerstyle arrangement played with a capo on the 2nd fret | .991 | standard, capo 2: right | 112 of 112, frets included | 201 s | $0.86 |

GuitarSet records each string on its own pickup, so its annotation says which string played every note; `prep-data.py` keeps that and `score-tab.py` compares it. The third clip is from a lesson video with the player's own tab on screen, read off the frames by hand and aligned to the audio. Neither the recording nor the tab may be redistributed, so it is not in `prep-data.py`, and its numbers cannot be repeated from this repository.

Asking for the fingering did not visibly cost notes: g1 scored the same as the Codex `agent` run above, and g2 .893 against .901 for the API deep run without it, one run each.

What this does not show: every clip is in standard tuning, so an altered tuning is untested, and only one has a capo. The capo clip's tab marks three hammer-ons, of which the model marked two. No reference here has a pull-off or a slide.

### Harmonics

A harmonic is a fifth way to sound a note: the string is touched over a fret and not pressed down. The answer gives the pitch that sounds, and `harmonicOn` in `lib/transcribe.mjs` works out the fret from it. A pitch 12, 19, 24 or 28 semitones above the open string (the string at the capo) is a natural harmonic, touched at fret 12, 7, 5 or 4, and the tab writes that fret in angle brackets: `<12>`. Any other pitch more than an octave above the open string is taken as an artificial one, sounding an octave above a fret held down, and the tab writes the held fret with "A.H." over it. A note marked as a harmonic on a string that cannot sound it that way is kept as a plain note.

Checked through Codex at medium with `prompts/agent_tab.txt`, which is `agent.txt` plus the Worker's fingering instructions, one run each:

| Clip | Note F1 | Tuning and capo | Matched notes on the reference's string | Marked as harmonics | Time |
|---|---|---|---|---|---|
| g1 | .957 | standard, none: right | 44 of 44 | 0 of 48 | 126 s |
| g3 | .963 | standard, capo 1: see below | 129 of 129 | 0 of 133 | 124 s |
| The capo clip above, another 30 seconds of it | .990 | standard, capo 2: right | 98 of 99 | 0 of 100 | 161 s |
| The opening of a fingerstyle piece that begins in harmonics | no reference | an altered tuning, given as it sounds under the capo: see below | | 47 of 104 | 267 s |

The first three have no harmonics, and none was marked. In the capo clip both hammer-ons of the reference came back as hammer-ons. The fourth is from a video. In its opening the plucking hand works over the twelfth fret (the frames at 1 and 5 seconds), and at 14 seconds the other hand lies flat across the strings without pressing them. The picture is too small to read each note. All 47 marked notes are twelfth-fret harmonics, on strings 1, 3 and 6, and all fall between 0.7 and 16.0 seconds. An earlier run of the same recording, made before the model could mark a harmonic, had 38 of them as notes pressed at the twelfth fret, which is the same pitch. The other 9 it had as the open first string, an octave lower. The spectrum did not settle which run is right about those nine. Like the capo clip, this recording may not be redistributed, so its row cannot be repeated from this repository.

The whole of that piece, 137 seconds in one Codex run at medium, came back with 74 of 554 notes marked. 47 are in the opening again, 46 of them the notes the 30-second run marked. 71 in all are at the twelfth fret, and 3 are artificial, each two thirds of a second after a twelfth-fret harmonic, in a passage an earlier run had itself described as tapped harmonics. Two of the later groups fall where the video shows the fretting hand over the twelfth fret. The run took 27 minutes and 130 steps.

In the fourth clip the video shows a capo on the second fret. The model gave the strings as they sound with the capo on, and no capo. The frets it writes are the same either way, and nothing in the sound separates the two. The same holds for g3: no note in it is below the first fret of its string, so strings held down at the first fret and a capo there sound alike. The model chose the capo, the frets it writes are one lower than the annotation's, and the annotation read here does not say which it was.

What this does not show: there is no reference for any harmonic here, only a picture that agrees in the places looked at. Nearly all of the marked ones are natural harmonics at the twelfth fret. `<7>`, `<5>` and `<4>` are covered by unit tests of the arithmetic and by nothing else, and the three artificial ones are one run's word. Three clips are a small check that harmonics are not marked where there are none. The Worker's deep mode has the same sentences but has not been run with them through the API.

## A piano model in the browser

On a piano the page's detector misses half the notes and the model that corrects it cannot add them back; the deep route can, at a dollar and several minutes a clip. A model trained for piano does better than either in seconds. Of four pretrained piano models tried on real pieces, [Transkun](https://github.com/Yujia-Yan/Transkun) 2.0.1 (Yan, Cwitkowitz and Duan, MIT) invented the fewest notes, and it finds the pedal as well. A Cloudflare Worker cannot run it (128 MB of memory, JavaScript only), so it runs in the visitor's browser, on the graphics card through WebGPU.

Note F1 on the five MAESTRO clips, same scoring as above:

| System | p1 | p2 | p3 | p4 | p5 | Mean | Time per clip |
|---|---|---|---|---|---|---|---|
| Basic Pitch alone | .589 | .563 | .539 | .565 | .746 | .600 | seconds |
| Model corrects Basic Pitch (`refine`) | .644 | .580 | .610 | .788 | .943 | .713 | 1.5–6 min |
| Model writes its own analysis code, medium (`agent`) | .930 | .889 | .930 | .979 | .969 | .939 | 1.2–5.8 min |
| Transkun, its Python package | .979 | .964 | .976 | .939 | .988 | **.969** | 4–7 s |
| The page's code, network on the processor (`?piano=wasm`) | .979 | .964 | .976 | .939 | .988 | **.969** | 45 s |
| The page's code, network on the graphics card, Chrome (what visitors get) | .979 | .958 | .978 | .928 | .988 | **.966** | 3–4 s |
| The same in Safari | .979 | .958 | .978 | .928 | .988 | **.966** | 4–7 s |

And the pedal, scored as in the section above:

| System | Press F1 | Release F1 | Note endings within 100 ms, with its pedal |
|---|---|---|---|
| Deep route (`agent_pedal`) | .545 | .754 | 64% |
| The page's code, graphics card | .928 | .915 | 94% |
| The page's code, processor | .920 | .906 | 91% |

- **These numbers flatter it.** Transkun was trained on MAESTRO's training split: other recordings of the same pianos in the same hall through the same microphones. A phone recording or the sound of a video is further from what it learned, and there is no ground truth here to say by how much. On real pieces it was compared with three other models by ear and by how many notes only it had, and that is the reason it was chosen.
- **The page's code is the package, note for note.** The network was exported to two ONNX graphs; the features, the choice of notes (a semi-CRF decode) and the joining of segments were ported to JavaScript (`lib/transcribe-piano.mjs`, `lib/transcribe-piano-front.mjs`). Run on the processor, the page finds the same number of notes as the same graphs do in Python on every clip, and 1522 of 1524 are the same key with onsets within 2 ms. The difference is the browser's resampling: it decodes at 48 kHz and the model wants 44.1.
- **The graphics card changes a few notes.** 351, 490, 466, 48 and 164 notes against 349, 496, 466, 49 and 164: its arithmetic rounds differently, and a note near the threshold tips. p2 and p4 score a point lower, p3 a fraction higher. Why exactly was not found.
- **Half-size weights cost nothing, quarter-size ones everything.** Stored as 16-bit floats and widened when the graph loads, the files are 30 MB instead of 59 and every clip scores the same. Quantised to 8-bit integers the scores were .801, .865, .854, .244 and .636.
- **What it takes.** 30 MB of model, plus ONNX Runtime Web (a 29 MB WebAssembly file, 7 MB if the host compresses it), cached by the browser after the first time; then 3–4 seconds for 30 seconds of music on an M5 Pro, a second of that starting up, and a whole 4-minute piece took 14 seconds in a test outside the page. Memory peaked between 1.8 and 2.9 GB in that test, most of it the 172 MB of scores each 16-second segment produces and the runtime's copies of them. That is why phones and tablets are left out.
- **Without a graphics card it is too slow to offer.** One thread of WebAssembly takes 45 seconds a clip. Eight threads took 9, but threads need the page to be cross-origin isolated, which GitHub Pages can only be given through a service worker, and that was not built.
- **Chrome and Safari agree.** Safari 27.2 on the same Mac found 1518 of Chrome's 1519 notes with the same onsets, and scores the same on every clip.
- **The model that listens is an option after it.** The piano model's result stands on its own, with nothing uploaded and none of the day's runs used; the score is then drawn at a default tempo, meter and key until the visitor sets them or presses the button that makes the quick call. That call carries Transkun's notes as its candidates, and only the tempo, the meter and the key are taken from its answer. What such a call costs has not been measured; asking it for less, or working the three out from the notes, has not been tried.

Not tested: Firefox (the page leaves it on the old path; `?piano=on` forces the model there), Windows, a computer with integrated graphics, the page itself in Safari beyond its piano module, and anything but one run a clip. The checks were made in Chrome 159 on macOS, headless, against `astro dev` for the scores and against the built site for the page's behaviour: with the model, then the button for the model that listens, then a deep run, each against a stand-in for the Worker answering, refusing and unreachable; with `?piano=off`; with the model's file blocked (the page says so, uploads nothing, and uses Basic Pitch and the quick call on the next click); and with a guitar (which fetches none of it). Safari was checked by opening a page that runs the built piano module on the five clips and leaves its notes with a local server.

## Writing the notes on a grid

The score and the tab put every note on a sixteenth. With the grid fixed at the model's tempo, the capo clip went wrong half way through: the model said 127, the player averages about 126.5 and slows in the last bar, and 72 of 112 notes landed on the sixteenth the player's tab has them on. `barGrid` in `lib/transcribe-score.mjs` now looks within one percent of the stated tempo for the one the notes fit best, then lets each chord pull the grid 30% of the way toward itself. That gives 112 of 112, and still 112 with the stated tempo anywhere from 0.8% slow to 0.8% fast, on both 30-second windows of that recording, at the tab's own tempo and at twice it.

GuitarSet was played to a click, so there plain rounding at the labelled tempo is the reference and following the player can only lose. On the deep runs it loses nothing on g2 (186 of 186) and one to three notes of 48 on g1, across the same range of tempos. On GuitarSet's own onsets for g2, 6 of 176 notes move, and 37 when the stated tempo is 0.8% slow. g1 as annotated is phrased too freely, and g3 is in triplets, for a sixteenth grid to be right about either: the page has no tuplets.

## A whole song with a singer

The route for the holders of a key (`workers/homescreen/song.mjs`) hands a whole recording to one deep run and asks for the sung melody, the chords of each bar and the sections. It was run once through the API, on one pop song of 201 seconds (piano, drums and a singer), and it has no reference: the numbers below are agreement with an earlier run of the same model on the same recording through Codex, not accuracy.

- The sandbox needs more than its default 1 GB. The first run built an array of about 700 MB in its twelfth step, the sandbox lost its state, and the response ended as `failed` after 170 seconds with no usage reported. With `memory_limit: "4g"` and a sentence in the prompt about memory, the second run finished.
- That run took 391 seconds and 37 code steps of the 200 it may use. The response reports 52,112 input tokens (5,607 cached) and 14,380 output tokens: about a dollar at the list price ($8 and $40 a million), before the sandbox's own fee. It is what the response says it used; the bill was not looked at.
- Against the Codex run: the same chord (root and major or minor) for all of the 195 seconds where both name one; 425 of its 455 sung notes have a note starting within 100 ms here, and 86% of the 455 have the same pitch. Both put the tempo at 118, the key at E minor and the first downbeat at 0.071 s, and cut the song into the same six sections in the same order, with boundaries up to two seconds apart.
- The Codex run took 688 seconds for the same song. Two other songs of about five minutes took 17 and 23 minutes there and have not been run through the API.

The run is stored at OpenAI (`store: true`), unlike a short recording's: an unstored background response is deleted about ten minutes after it ends, and a visitor may come back for a song later than that. The page asks for it to be deleted once the song is saved in the browser.

The page flow around it (the key, the upload, waiting through a reload and through a network that stays away, the song kept in the browser or refused by it, giving up, the day's count) was run in Chrome on a production build against this Worker code with a pretend OpenAI behind it.

## Reproducing

```sh
python3.11 -m venv .venv && .venv/bin/pip install -r tools/transcribe-eval/requirements.txt
ROOT=/some/empty/dir

.venv/bin/python tools/transcribe-eval/prep-data.py $ROOT     # clips/, truth/ (needs ffmpeg; fetches about 200 MB)
.venv/bin/python tools/transcribe-eval/basic-pitch.py $ROOT   # out/basicpitch/
.venv/bin/python tools/transcribe-eval/score.py $ROOT basicpitch

# The page's own Basic Pitch build
mkdir $ROOT/f32 && for f in $ROOT/clips/*.wav; do ffmpeg -i $f -ac 1 -ar 22050 -f f32le $ROOT/f32/$(basename $f .wav).f32; done
node tools/transcribe-eval/js-basic-pitch.mjs $ROOT/f32 $ROOT/out/basicpitch_js

# The model through Codex: <system> <clip> <instrument> [effort] [prompt]
tools/transcribe-eval/run-codex.sh $ROOT refine g1 "steel-string acoustic guitar" high refine
tools/transcribe-eval/run-codex.sh $ROOT agent p5 piano high agent
tools/transcribe-eval/run-codex.sh $ROOT agent_med p5 piano medium agent
tools/transcribe-eval/run-codex.sh $ROOT agent_pedal p5 piano medium agent_pedal
tools/transcribe-eval/run-codex.sh $ROOT agent_tab g3 "steel-string acoustic guitar" medium agent_tab

# The deployed pipeline against the OpenAI API (paid: cents for quick, about a dollar for deep)
node --env-file=.env.local tools/transcribe-eval/run-worker.mjs $ROOT/clips/g1.wav guitar $ROOT/out/worker_quick/g1.json quick
node --env-file=.env.local tools/transcribe-eval/run-worker.mjs $ROOT/clips/g2.wav guitar $ROOT/out/worker_deep/g2.json deep

.venv/bin/python tools/transcribe-eval/score.py $ROOT refine agent agent_med worker_quick worker_deep
.venv/bin/python tools/transcribe-eval/score-tab.py $ROOT worker_deep agent_tab   # strings and the count of harmonics, for GuitarSet clips
.venv/bin/python tools/transcribe-eval/score-pedal.py $ROOT agent_med agent_pedal   # the pedal and the note endings, for MAESTRO clips
```

The piano model, in a Python of its own (PyTorch and the package are large):

```sh
python3.11 -m venv .tk && .tk/bin/pip install -r tools/transcribe-eval/piano-model/requirements.txt
T=tools/transcribe-eval/piano-model

.tk/bin/python $T/export.py $ROOT/onnx $ROOT/clips/p1.wav            # front.onnx, net.onnx, head.onnx, each checked against PyTorch
.tk/bin/python $T/half.py $ROOT/onnx/net.onnx public/models/transkun/net.onnx
.tk/bin/python $T/half.py $ROOT/onnx/head.onnx public/models/transkun/head.onnx
.tk/bin/python $T/export_front_tables.py public/models/transkun/front.bin

# The graphs in Python against the package itself, then scored
mkdir $ROOT/half && cp $ROOT/onnx/front.onnx public/models/transkun/*.onnx $ROOT/half/
.tk/bin/python $T/run_ort.py $ROOT/half $ROOT/out/transkun_onnx $ROOT/clips/p*.wav
.venv/bin/python tools/transcribe-eval/score.py $ROOT transkun_onnx

# The page's own code in Chrome, with `astro dev` running. The driver is not one of the site's dependencies.
mkdir $ROOT/pw && cp $T/browser.mjs $ROOT/pw/ && npm install --prefix $ROOT/pw playwright-core
node $ROOT/pw/browser.mjs http://127.0.0.1:4321 $ROOT/clips $ROOT/out page_gpu webgpu p1 p2 p3 p4 p5
node $ROOT/pw/browser.mjs http://127.0.0.1:4321 $ROOT/clips $ROOT/out page_cpu wasm p1 p2 p3 p4 p5
.venv/bin/python tools/transcribe-eval/score.py $ROOT page_gpu page_cpu
.venv/bin/python tools/transcribe-eval/score-pedal.py $ROOT page_gpu page_cpu
```

`tk.py` is the model taken apart, with the same decode and joining in numpy that the page has in JavaScript. `lib/transcribe-piano.test.mjs` checks the JavaScript on its own: the decode against a brute-force search, the joining, and the features on a tone.

Keep `$ROOT` outside the repository: the clips and the ground truth sit next to each other there, and a model run must only ever see its own `runs/<system>/<clip>/` directory. `prompts/` holds the seven instructions the Codex rows used. The page's example (`src/components/transcribe/example.js`) is the `worker_quick` run of g1.
