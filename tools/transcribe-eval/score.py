"""Score note lists against the reference with mir_eval.

usage: score.py <root> <system> [<system> ...]
Reads out/<system>/<clip>.json and truth/<clip>.json, both
[{"onset": s, "offset": s, "pitch": midi}]. Prints one row per clip and writes
out/<system>/scores.json.
"""
import json
import sys
from pathlib import Path

import mir_eval
import numpy as np

ROOT = Path(sys.argv[1])


def load(path):
    notes = [n for n in json.loads(path.read_text())
             if all(isinstance(n.get(k), (int, float)) for k in ("onset", "pitch"))]
    notes.sort(key=lambda n: n["onset"])
    onsets = np.array([n["onset"] for n in notes], dtype=float)
    offsets = np.array([max(float(n.get("offset") or 0), n["onset"] + 0.02) for n in notes])
    pitches = np.array([n["pitch"] for n in notes], dtype=float)
    return np.stack([onsets, offsets], axis=1).reshape(-1, 2), pitches


def hz(midi):
    return 440.0 * 2 ** ((midi - 69) / 12)


def f1(ref_i, ref_p, est_i, est_p, onset_tol=0.05, offsets=False):
    if len(est_p) == 0 or len(ref_p) == 0:
        return 0.0, 0.0, 0.0
    p, r, f, _ = mir_eval.transcription.precision_recall_f1_overlap(
        ref_i, hz(ref_p), est_i, hz(est_p), onset_tolerance=onset_tol,
        pitch_tolerance=50.0, offset_ratio=0.2 if offsets else None)
    return p, r, f


def score_clip(truth_path, est_path):
    ref_i, ref_p = load(truth_path)
    est_i, est_p = load(est_path)
    row = {"ref_notes": len(ref_p), "est_notes": len(est_p)}
    row["p"], row["r"], row["f"] = f1(ref_i, ref_p, est_i, est_p)
    row["f_offset"] = f1(ref_i, ref_p, est_i, est_p, offsets=True)[2]
    row["f_100ms"] = f1(ref_i, ref_p, est_i, est_p, onset_tol=0.10)[2]
    row["f_200ms"] = f1(ref_i, ref_p, est_i, est_p, onset_tol=0.20)[2]
    # Octave-blind: is the pitch class right even when the octave is not?
    # Round first: a bent 59.6 must fold to pitch class 0, not wrap to 11.6.
    row["f_chroma"] = f1(ref_i, np.round(ref_p) % 12 + 60, est_i, np.round(est_p) % 12 + 60)[2]
    # Onsets alone, pitch ignored: is the rhythm heard?
    if len(est_p) and len(ref_p):
        row["f_onset_only"] = mir_eval.transcription.onset_precision_recall_f1(
            ref_i, est_i, onset_tolerance=0.05)[2]
    else:
        row["f_onset_only"] = 0.0
    return {k: round(float(v), 4) if isinstance(v, float) else v for k, v in row.items()}


cols = ["ref_notes", "est_notes", "p", "r", "f", "f_offset", "f_100ms", "f_200ms", "f_chroma", "f_onset_only"]
for system in sys.argv[2:]:
    out_dir = ROOT / "out" / system
    scores = {}
    print(f"\n== {system}")
    print("clip  " + "  ".join(f"{c:>12}" for c in cols))
    for est in sorted(out_dir.glob("[gp][0-9].json")):
        truth = ROOT / "truth" / est.name
        try:
            scores[est.stem] = score_clip(truth, est)
        except Exception as err:  # a malformed model output is a result, not a crash
            scores[est.stem] = {"error": str(err)}
            print(f"{est.stem:<5} ERROR {err}")
            continue
        print(f"{est.stem:<5} " + "  ".join(f"{scores[est.stem][c]:>12}" for c in cols))
    (out_dir / "scores.json").write_text(json.dumps(scores, indent=1))
