"""Transcribe with the ONNX graphs plus the plain-code decode, and compare with the package itself.
  python -I run_ort.py <onnx dir> <out dir> <audio>... [--threads N] [--no-torch] [--net file] [--head file]
Writes <out dir>/<name>.json (+ -pedal.json) for the ONNX path and <out dir>/<name>.torch.json for the package.
"""
import json
import sys
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort

sys.path.insert(0, str(Path(__file__).parent))
import tk  # noqa: E402

args = sys.argv[1:]
threads = int(args[args.index('--threads') + 1]) if '--threads' in args else 0
with_torch = '--no-torch' not in args
net_name = args[args.index('--net') + 1] if '--net' in args else 'net.onnx'
head_name = args[args.index('--head') + 1] if '--head' in args else 'head.onnx'
paths = [a for i, a in enumerate(args) if not a.startswith('--') and (i == 0 or args[i - 1] not in ('--threads', '--net', '--head'))]
onnx_dir, out_dir, audios = Path(paths[0]), Path(paths[1]), paths[2:]
out_dir.mkdir(parents=True, exist_ok=True)

options = ort.SessionOptions()
if threads:
    options.intra_op_num_threads = threads
sessions = {name: ort.InferenceSession(str(onnx_dir / file), options, providers=['CPUExecutionProvider'])
            for name, file in (('front', 'front.onnx'), ('net', net_name), ('head', head_name))}
front = lambda segment: sessions['front'].run(None, {'segment': segment})[0]
net = lambda features: sessions['net'].run(None, {'features': features})
head = lambda a, b: sessions['head'].run(None, {'a': a, 'b': b})


def same(ours, theirs, tolerance=0.002):
    """Notes of one list with a partner in the other: same pitch, both ends within the tolerance."""
    left = sorted((n.pitch, n.start, n.end, int(n.velocity)) for n in ours)
    right = sorted((n.pitch, n.start, n.end, int(n.velocity)) for n in theirs)
    used, matched, velocity = set(), 0, 0
    for pitch, start, end, vel in left:
        for i, other in enumerate(right):
            if i not in used and other[0] == pitch and abs(other[1] - start) <= tolerance and abs(other[2] - end) <= tolerance:
                used.add(i)
                matched += 1
                velocity += other[3] == vel
                break
    return matched, velocity


model = None
if with_torch:
    import torch
    torch.set_grad_enabled(False)
    model = tk.load_model()
    if threads:
        torch.set_num_threads(threads)

for audio_path in audios:
    name = Path(audio_path).stem
    audio = tk.read_audio(audio_path)
    timing = []
    t = time.perf_counter()
    notes = tk.transcribe(audio, front, net, head, timing)
    took = time.perf_counter() - t
    listed, pedal = tk.as_json(notes)
    json.dump(listed, open(out_dir / (name + '.json'), 'w'))
    json.dump(pedal, open(out_dir / (name + '-pedal.json'), 'w'))
    parts = {key: round(sum(step[key] for step in timing), 2) for key in timing[0]}
    line = '%s: %.1f s audio, %d ch, %d segments, onnx path %.2f s %s, %d notes, %d pedal spans' % (
        name, audio.shape[1] / tk.FS, audio.shape[0], len(timing), took, parts, len(listed), len(pedal))
    if model is not None:
        t = time.perf_counter()
        reference = model.transcribe(torch.from_numpy(np.ascontiguousarray(audio.T)))
        took_torch = time.perf_counter() - t
        ref_listed, ref_pedal = tk.as_json(reference)
        json.dump(ref_listed, open(out_dir / (name + '.torch.json'), 'w'))
        matched, velocity = same(notes, reference)
        line += '; package %.2f s, %d events (notes and pedals) vs %d here, %d the same within 2 ms, %d of those with the same velocity' % (
            took_torch, len(reference), len(notes), matched, velocity)
    print(line, flush=True)
