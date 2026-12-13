"""Basic Pitch baseline with its default settings: clips/*.wav -> out/basicpitch/*.json"""
import json
import sys
from pathlib import Path

from basic_pitch import ICASSP_2022_MODEL_PATH
from basic_pitch.inference import Model, predict

ROOT = Path(sys.argv[1])
out = ROOT / "out" / "basicpitch"
out.mkdir(parents=True, exist_ok=True)
model = Model(ICASSP_2022_MODEL_PATH)
for wav in sorted((ROOT / "clips").glob("*.wav")):
    _, _, events = predict(str(wav), model)
    notes = [{"onset": round(float(e[0]), 4), "offset": round(float(e[1]), 4), "pitch": int(e[2]), "amp": round(float(e[3]), 3)}
             for e in events]
    (out / f"{wav.stem}.json").write_text(json.dumps(sorted(notes, key=lambda n: n["onset"])))
    print(wav.stem, len(notes), "notes", flush=True)
