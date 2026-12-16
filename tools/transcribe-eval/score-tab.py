"""Score the fingering of a deep run on the GuitarSet clips: is each note on the string it was played on?

usage: score-tab.py <root> <system> [<system> ...]
Reads out/<system>/g*.json, notes with "string" as run-worker.mjs writes them
for a deep run or run-codex.sh for the agent_tab prompt, the tuning and capo
from the .meta.json next to each, and
truth/g*.json, whose notes carry the string the hexaphonic pickup heard them
on. GuitarSet is in standard tuning without a capo. Notes are matched as in
score.py: same pitch, onsets within 50 ms.
"""
import json
import sys
from pathlib import Path

import mir_eval
import numpy as np

ROOT = Path(sys.argv[1])
STANDARD = [40, 45, 50, 55, 59, 64]


def hz(midi):
    return 440.0 * 2 ** ((np.asarray(midi, dtype=float) - 69) / 12)


def intervals(notes):
    return np.array([[n["onset"], n["onset"] + 0.05] for n in notes]).reshape(-1, 2)


for system in sys.argv[2:]:
    out_dir = ROOT / "out" / system
    print(f"\n== {system}")
    print("clip   notes  matched  with_string  same_string  tuning    capo  harmonics")
    scores = {}
    for est_path in sorted(out_dir.glob("g[0-9].json")):
        truth = sorted(json.loads((ROOT / "truth" / est_path.name).read_text()), key=lambda n: n["onset"])
        est = sorted(json.loads(est_path.read_text()), key=lambda n: n["onset"])
        meta_path = est_path.with_suffix(".meta.json")
        meta = json.loads(meta_path.read_text()) if meta_path.exists() else {}
        # run-worker.mjs nests the tuning and capo under "tab"; a Codex run writes them at the top.
        tab = meta.get("tab") or meta
        if not est or not all("string" in n for n in truth):
            print(f"{est_path.stem:<5} nothing to compare")
            continue
        pairs = mir_eval.transcription.match_notes(
            intervals(truth), hz([n["pitch"] for n in truth]), intervals(est), hz([n["pitch"] for n in est]),
            onset_tolerance=0.05, pitch_tolerance=50.0, offset_ratio=None)
        placed = [(a, b) for a, b in pairs if "string" in est[b]]
        same = sum(truth[a]["string"] == est[b]["string"] for a, b in placed)
        tuning = "standard" if tab.get("tuning") == STANDARD else str(tab.get("tuning"))
        scores[est_path.stem] = {"notes": len(est), "matched": len(pairs), "with_string": len(placed), "same_string": same,
                                 "tuning": tab.get("tuning"), "capo": tab.get("capo")}
        share = f"{same / len(placed):.1%}" if placed else "-"
        # How many notes the run called harmonics. GuitarSet does not annotate them, so this is a count to listen to, not a score.
        harmonics = sum(n.get("how") == "harmonic" for n in est)
        print(f"{est_path.stem:<5} {len(est):>6} {len(pairs):>8} {len(placed):>12} {same:>6} {share:>6}  {tuning:<9} {tab.get('capo')!s:<5} {harmonics}")
    (out_dir / "tab-scores.json").write_text(json.dumps(scores, indent=1))
