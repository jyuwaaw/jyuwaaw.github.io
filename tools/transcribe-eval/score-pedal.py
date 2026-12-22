"""Score the sustain pedal of a run on the MAESTRO clips, and what it does to how long the notes sound.

usage: score-pedal.py <root> <system> [<system> ...]
Reads truth/p*.pedal.json, [[down, up], ...] in clip seconds from the MIDI's
controller 64, and a system's pedal from out/<system>/<clip>.pedal.json
(run-codex.sh) or the "pedal" of <clip>.meta.json (run-worker.mjs). A system
that gave no pedal is scored on its notes alone.

Pedal: each press and each release counts when the system has one within
100 ms, one to one. A pedal already down when the clip starts, or still down
when it ends, has no press or release there. Never lifting the pedal agrees
with the reference most of the time, so the share of time agreed is printed
next to that baseline.

Note endings: a note sounds until its key is let go, or under the pedal until
the pedal comes up or the key is struck again. For notes matched as in
score.py (same pitch, onsets within 50 ms): how far the system's ending is
from the reference's, with its notes as written and with its pedal applied.
"""
import json
import sys
from pathlib import Path

import numpy as np
from mir_eval.util import match_events

ROOT = Path(sys.argv[1])
SECONDS = 30.0
EDGE = 0.05


def sustained(notes, pedal):
    """The same rule as sustained() in lib/transcribe.mjs."""
    out = []
    for note in notes:
        held = next((up for down, up in pedal if down <= note["offset"] < up), None)
        out.append({**note, "offset": held if held is not None else note["offset"]})
    ringing = {}
    for note in sorted(out, key=lambda n: n["onset"]):
        before = ringing.get(note["pitch"])
        if before and before["offset"] > note["onset"] > before["onset"]:
            before["offset"] = note["onset"]
        ringing[note["pitch"]] = note
    return out


def changes(pedal):
    downs = np.array([down for down, _ in pedal if down > EDGE])
    ups = np.array([up for _, up in pedal if up < SECONDS - EDGE])
    return downs, ups


def f1(ref, est, window=0.1):
    hits = len(match_events(ref, est, window)) if len(ref) and len(est) else 0
    return 2 * hits / (len(ref) + len(est)) if len(ref) + len(est) else 0.0


def down_frames(pedal):
    grid = np.arange(0, SECONDS, 0.01) + 0.005
    down = np.zeros(len(grid), bool)
    for a, b in pedal:
        down |= (grid >= a) & (grid < b)
    return down


def endings(truth, rung, est):
    """Median distance of the endings from the reference's, and the share within 100 ms."""
    errors = []
    for note, real in zip(truth, rung):
        found = next((e for e in est if e["pitch"] == note["pitch"] and abs(e["onset"] - note["onset"]) <= 0.05), None)
        if found:
            errors.append(abs(found["offset"] - real["offset"]))
    return (float(np.median(errors)), float(np.mean(np.array(errors) <= 0.1))) if errors else (float("nan"), float("nan"))


def pedal_of(out_dir, clip):
    own = out_dir / f"{clip}.pedal.json"
    if own.exists():
        return sorted(json.loads(own.read_text()))
    meta = out_dir / f"{clip}.meta.json"
    return sorted(json.loads(meta.read_text()).get("pedal") or []) if meta.exists() else None


for system in sys.argv[2:]:
    out_dir = ROOT / "out" / system
    print(f"== {system}")
    print("clip  press F1  release F1  time agreed (never lifted)   endings: as written      with its pedal")
    rows = []
    for est_path in sorted(out_dir.glob("p[0-9].json")):
        clip = est_path.stem
        truth_pedal = ROOT / "truth" / f"{clip}.pedal.json"
        if not truth_pedal.exists():
            continue
        reference = json.loads(truth_pedal.read_text())
        truth = json.loads((ROOT / "truth" / est_path.name).read_text())
        est = json.loads(est_path.read_text())
        rung = sustained(truth, reference)
        written = endings(truth, rung, est)
        pedal = pedal_of(out_dir, clip)
        if pedal is None:
            print(f"{clip}    no pedal given{'':38}{written[0]:.3f} s, {written[1]:4.0%}")
            rows.append([np.nan, np.nan, np.nan, *written, np.nan, np.nan])
            continue
        (ref_down, ref_up), (est_down, est_up) = changes(reference), changes(pedal)
        ref_frames = down_frames(reference)
        agreed = float(np.mean(ref_frames == down_frames(pedal)))
        with_pedal = endings(truth, rung, sustained(est, pedal))
        row = [f1(ref_down, est_down), f1(ref_up, est_up), agreed, *written, *with_pedal]
        rows.append(row)
        print(f"{clip}    {row[0]:.3f}     {row[1]:.3f}       {agreed:.3f} ({float(np.mean(ref_frames)):.3f})"
              f"{'':14}{written[0]:.3f} s, {written[1]:4.0%}       {with_pedal[0]:.3f} s, {with_pedal[1]:4.0%}")
    table = np.array(rows, dtype=float)
    if len(table) and not np.isnan(table[:, 0]).all():
        mean = np.nanmean(table, axis=0)
        print(f"mean  {mean[0]:.3f}     {mean[1]:.3f}       {mean[2]:.3f}{'':22}{mean[3]:.3f} s, {mean[4]:4.0%}       {mean[5]:.3f} s, {mean[6]:4.0%}")
    elif len(table):
        print(f"mean{'':54}{np.mean(table[:, 3]):.3f} s, {np.mean(table[:, 4]):4.0%}")
