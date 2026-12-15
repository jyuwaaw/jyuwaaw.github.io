"""Fetch a handful of GuitarSet and MAESTRO test recordings with ground truth.

Pulls single members out of the remote zips with HTTP range requests, cuts
30 s clips with neutral names, and writes the reference notes as JSON:
  clips/<id>.wav            mono 44.1 kHz 16-bit, what every system hears
  truth/<id>.json           [{"onset": s, "offset": s, "pitch": midi}], clip time;
                            GuitarSet notes also have "string", 1 the highest,
                            known because each string had its own pickup
  truth/<id>.pedal.json     MAESTRO only: [[down, up], ...], when the sustain
                            pedal is held, clip time
  truth/manifest.json       id -> source, kept away from the clips on purpose
"""
import csv
import io
import json
import struct
import subprocess
import sys
import zlib
from pathlib import Path

import pretty_midi
import requests
from remotezip import RemoteZip

ROOT = Path(sys.argv[1])
DATA = ROOT / "data"
CLIPS = ROOT / "clips"
TRUTH = ROOT / "truth"
for d in (DATA / "guitarset", DATA / "maestro", CLIPS, TRUTH):
    d.mkdir(parents=True, exist_ok=True)

CLIP_SECONDS = 30.0
GS_AUDIO = "https://zenodo.org/api/records/3371780/files/audio_mono-mic.zip/content"
GS_ANNOT = "https://zenodo.org/api/records/3371780/files/annotation.zip/content"
MAESTRO = "https://storage.googleapis.com/magentadata/datasets/maestro/v3.0.0/"

# Player 05 is the usual held-out GuitarSet player. One lead line, two comps.
GUITAR = [
    ("g1", "05_BN1-129-Eb_solo", 0.0),
    ("g2", "05_Funk1-114-Ab_comp", 0.0),
    ("g3", "05_SS2-88-F_comp", 0.0),
]


def ffmpeg_clip(src, dst, start):
    subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-ss", str(start),
         "-t", str(CLIP_SECONDS), "-i", str(src), "-ac", "1", "-ar", "44100",
         "-c:a", "pcm_s16le", str(dst)], check=True)


def window(notes, start):
    """Keep notes whose onset falls in the clip; times become clip-relative."""
    out = []
    for onset, offset, pitch, *string in notes:
        if start <= onset < start + CLIP_SECONDS:
            out.append({"onset": round(onset - start, 4),
                        "offset": round(min(offset, start + CLIP_SECONDS) - start, 4),
                        "pitch": pitch, **({"string": string[0]} if string else {})})
    return sorted(out, key=lambda n: (n["onset"], n["pitch"]))


def pedal_window(pm, start):
    """When the sustain pedal (controller 64, down from 64 up) is held inside the clip."""
    moves = sorted((c.time, c.value >= 64) for inst in pm.instruments
                   for c in inst.control_changes if c.number == 64)
    held, down = [], None
    for time, pressed in moves:
        if pressed and down is None:
            down = time
        elif not pressed and down is not None:
            held.append((down, time))
            down = None
    if down is not None:
        held.append((down, pm.get_end_time()))
    return [[round(max(a, start) - start, 3), round(min(b, start + CLIP_SECONDS) - start, 3)]
            for a, b in held if b > start and a < start + CLIP_SECONDS]


manifest = {}

# --- GuitarSet -------------------------------------------------------------
with RemoteZip(GS_AUDIO) as audio_zip, RemoteZip(GS_ANNOT) as annot_zip:
    audio_names = {Path(n).stem: n for n in audio_zip.namelist() if n.endswith(".wav")}
    annot_names = {Path(n).stem: n for n in annot_zip.namelist() if n.endswith(".jams")}
    for clip_id, stem, start in GUITAR:
        wav = DATA / "guitarset" / f"{stem}_mic.wav"
        jams = DATA / "guitarset" / f"{stem}.jams"
        if not wav.exists():
            wav.write_bytes(audio_zip.read(audio_names[f"{stem}_mic"]))
        if not jams.exists():
            jams.write_bytes(annot_zip.read(annot_names[stem]))
        notes = []
        for ann in json.loads(jams.read_text())["annotations"]:
            if ann["namespace"] != "note_midi":
                continue
            # One annotation per string, numbered from the low E string up.
            string = 6 - int(ann["annotation_metadata"]["data_source"])
            for obs in ann["data"]:
                notes.append((obs["time"], obs["time"] + obs["duration"], round(obs["value"], 2), string))
        ffmpeg_clip(wav, CLIPS / f"{clip_id}.wav", start)
        (TRUTH / f"{clip_id}.json").write_text(json.dumps(window(notes, start)))
        manifest[clip_id] = {"dataset": "GuitarSet mic", "source": stem, "start": start}
        print(clip_id, stem, len(window(notes, start)), "notes", flush=True)

# --- MAESTRO ---------------------------------------------------------------
rows = list(csv.DictReader(io.StringIO(
    requests.get(MAESTRO + "maestro-v3.0.0.csv", timeout=60).text)))
test = [r for r in rows if r["split"] == "test"]
picked, seen = [], set()
# Deterministic: first test recording of three different composers.
for r in sorted(test, key=lambda r: r["audio_filename"]):
    composer = r["canonical_composer"]
    if composer in seen or float(r["duration"]) < 120:
        continue
    seen.add(composer)
    picked.append(r)
    if len(picked) == 3:
        break

# The three above all turned out to be virtuoso études (12-17 notes a second).
# Add a sparse piece and a melody-plus-accompaniment piece so the set is not
# only the hardest kind of piano writing.
EXTRA = [
    "2018/MIDI-Unprocessed_Recital16_MID--AUDIO_16_R1_2018_wav--3.wav",       # Debussy, Des pas sur la neige
    "2015/MIDI-Unprocessed_R1_D1-9-12_mid--AUDIO-from_mp3_12_R1_2015_wav--3.wav",  # Chopin, Nocturne Op. 15 No. 1
]
picked += [r for name in EXTRA for r in rows if r["audio_filename"] == name]

START = 30.0  # skip the opening silence and the first bars
need_seconds = START + CLIP_SECONDS + 1


def read_wav_head(zf, name, seconds, dst):
    """Stream only the first `seconds` of a deflated or stored WAV member."""
    info = zf.getinfo(name)
    with zf.open(info) as fh:
        head = fh.read(4096)
        fmt = head.index(b"fmt ")
        channels, rate = struct.unpack("<HI", head[fmt + 10:fmt + 16])
        bits = struct.unpack("<H", head[fmt + 22:fmt + 24])[0]
        data_at = head.index(b"data") + 8
        want = int(seconds * rate) * channels * bits // 8
        body = head[data_at:] + fh.read(max(0, want - (len(head) - data_at)))
    body = body[:want - want % (channels * bits // 8)]
    with open(dst, "wb") as out:
        out.write(b"RIFF" + struct.pack("<I", 36 + len(body)) + b"WAVEfmt ")
        out.write(struct.pack("<IHHIIHH", 16, 1, channels, rate,
                              rate * channels * bits // 8, channels * bits // 8, bits))
        out.write(b"data" + struct.pack("<I", len(body)) + body)


with RemoteZip(MAESTRO + "maestro-v3.0.0.zip") as mz:
    for i, r in enumerate(picked, 1):
        clip_id = f"p{i}"
        stem = Path(r["audio_filename"]).stem
        head = DATA / "maestro" / f"{stem}.head.wav"
        midi = DATA / "maestro" / f"{stem}.midi"
        if not head.exists():
            read_wav_head(mz, "maestro-v3.0.0/" + r["audio_filename"], need_seconds, head)
        if not midi.exists():
            midi.write_bytes(mz.read("maestro-v3.0.0/" + r["midi_filename"]))
        pm = pretty_midi.PrettyMIDI(str(midi))
        notes = [(n.start, n.end, n.pitch) for inst in pm.instruments for n in inst.notes]
        ffmpeg_clip(head, CLIPS / f"{clip_id}.wav", START)
        (TRUTH / f"{clip_id}.json").write_text(json.dumps(window(notes, START)))
        (TRUTH / f"{clip_id}.pedal.json").write_text(json.dumps(pedal_window(pm, START)))
        manifest[clip_id] = {"dataset": "MAESTRO v3 test", "source": stem, "start": START,
                             "composer": r["canonical_composer"], "title": r["canonical_title"]}
        print(clip_id, r["canonical_composer"], "|", r["canonical_title"],
              len(window(notes, START)), "notes", flush=True)

(TRUTH / "manifest.json").write_text(json.dumps(manifest, indent=1, ensure_ascii=False))
