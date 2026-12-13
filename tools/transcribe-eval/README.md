# Transcription evaluation

How well GPT-6.3 Astra turns a recording into notes, measured before `/transcribe/` was built. The page's design, the Worker's two modes and the numbers on the page's "怎么做到的" tab all come from here. Run in December 2026.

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
| API, quick mode (corrects Basic Pitch, medium) | .956 | | .908 | | | | | | | 19 s, 31 s |
| API, deep mode (code interpreter, high) | | .901 | | | | | | .975 | | 322 s, 233 s |

What that says:

- **Listening alone does not work.** One pass gets 4% of notes; three hundred listens with self-made reference tones get 5%. The model hears rhythm and contour, not absolute pitch at note level. It said so itself on a probe of eight sine tones: all onsets right, no pitches offered.
- **Correcting a detector works, and barely needs the recording.** The model removes harmonics and re-triggers and fixes octaves: +13 points on average and never worse than the detector. Without the audio it does almost as well, so the gain is musical reasoning over the note list. It cannot add what the detector missed, which is why the dense études (p1–p3) barely move.
- **Writing its own signal processing is the strong mode.** With numpy, scipy and librosa and no pretrained model, it got 89–100% on six clips, the Rachmaninoff étude included. The perfect p5 run was checked for leakage: the logs touch only the run directory, and its onsets differ from the reference by −8 ± 8 ms with no exact matches.
- **Medium effort is enough for correcting.** Same score as high, a third of the time.
- Tempo in the `refine` runs was exact on all three GuitarSet clips (129, 114, 88). Key was right, or the relative key, on g1, g2, p1 and p5; wrong on p4 (C major for a piece in D minor); g3 came back as F minor against a label of F; p2 and p3 were not checked.

The deep p5 run was made from the page itself, in a browser against a local `wrangler dev`, with the clip as a 160 kbps MP3; its notes were read back off the piano roll at 10 ms resolution.

Cost through the API, gpt-6.3-astra at $8 / $40 per million tokens: quick mode $0.03 (53 candidates) to $0.14 (311 candidates) a clip; deep mode $1.04 for g2 (73k input, 11k output tokens) and $0.91 for p5 (66k, 10k).

Caveats: eight clips, one run each, clean solo recordings only. Nothing here says how it does on a band, a voice, distortion or a phone recording.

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

# The deployed pipeline against the OpenAI API (paid: cents for quick, about a dollar for deep)
node --env-file=.env.local tools/transcribe-eval/run-worker.mjs $ROOT/clips/g1.wav guitar $ROOT/out/worker_quick/g1.json quick
node --env-file=.env.local tools/transcribe-eval/run-worker.mjs $ROOT/clips/g2.wav guitar $ROOT/out/worker_deep/g2.json deep

.venv/bin/python tools/transcribe-eval/score.py $ROOT refine agent worker_quick worker_deep
```

Keep `$ROOT` outside the repository: the clips and the ground truth sit next to each other there, and a model run must only ever see its own `runs/<system>/<clip>/` directory. `prompts/` holds the five instructions the Codex rows used. The page's example (`src/components/transcribe/example.js`) is the `worker_quick` run of g1.
