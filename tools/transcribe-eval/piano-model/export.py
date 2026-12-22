"""Export the three neural pieces of Transkun V2 to ONNX and check them against PyTorch on a real segment.
  python -I export.py <out dir> <audio for the check>
"""
import sys
import time
from pathlib import Path

import numpy as np
import torch

sys.path.insert(0, str(Path(__file__).parent))
import tk  # noqa: E402

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
torch.set_grad_enabled(False)


def attention(q, k, v):
    """F.scaled_dot_product_attention spelled out: the exporters only take it with 4-D inputs, the model uses 5-D."""
    weights = torch.softmax(q @ k.transpose(-1, -2) / (q.shape[-1] ** 0.5), dim=-1)
    return weights @ v


plain_attention = torch.nn.functional.scaled_dot_product_attention
model = tk.load_model()
front, net, head = tk.Front(model).eval(), tk.Net(model).eval(), tk.Head(model).eval()

audio = tk.read_audio(sys.argv[2])
padded = np.pad(audio, ((0, 0), (tk.PAD, tk.PAD)))
segment = torch.from_numpy(np.ascontiguousarray(padded[:, tk.STEP:tk.STEP + tk.SEG]))
print('segment', tuple(segment.shape))

# The wrappers against the package's own path.
t = time.perf_counter()
features = front(segment)
scores, ctx = net(features)
print('torch front+net %.2fs' % (time.perf_counter() - t))
frames = tk_frames = __import__('transkun.Util', fromlist=['makeFrame']).makeFrame(segment, tk.HOP, tk.WIN).unsqueeze(0)
crf, ctx_ref = model.processFramesBatch(frames)
ref_scores = crf.score.permute(2, 1, 0)          # [end, begin, sym] -> [sym, begin, end]
print('wrapper vs package: scores max abs diff %.3g (scale %.3g), ctx %.3g' % (
    (scores - ref_scores).abs().max(), ref_scores.abs().max(), (ctx - ctx_ref[0]).abs().max()))

which = sys.argv[3:] or ['front', 'net', 'head']
a, b = ctx[5, :7], ctx[5, 3:10]
jobs = {
    'front': (front, (segment,), ['segment'], ['features'], {'segment': {0: 'channels'}}),
    'net': (net, (features,), ['features'], ['scores', 'ctx'], None),
    'head': (head, (a, b), ['a', 'b'], ['velocity', 'refined'], {'a': {0: 'n'}, 'b': {0: 'n'}}),
}
for name in list(which):
    module, args, inputs, outputs, dynamic = jobs[name]
    path = out / (name + '.onnx')
    t = time.perf_counter()
    torch.nn.functional.scaled_dot_product_attention = attention
    try:
        if name == 'front':   # the older exporter has no FFT
            program = torch.onnx.export(module, args, dynamo=True, input_names=inputs, output_names=outputs, verbose=False,
                                        dynamic_shapes=({0: torch.export.Dim('channels', min=1, max=2)},))
            program.save(str(path))
            how = 'dynamo exporter'
        else:
            torch.onnx.export(module, args, str(path), input_names=inputs, output_names=outputs, verbose=False,
                              dynamic_axes=dynamic, opset_version=17, dynamo=False, do_constant_folding=True)
            how = 'torchscript exporter'
    except Exception as error:
        print(name, 'EXPORT FAILED:', type(error).__name__, str(error).strip().splitlines()[-1][:300])
        which = [w for w in which if w != name]
        continue
    finally:
        torch.nn.functional.scaled_dot_product_attention = plain_attention
    print(name, how, '%.1fs' % (time.perf_counter() - t), '%.1f MB' % (path.stat().st_size / 1e6))

import onnxruntime as ort  # noqa: E402

options = ort.SessionOptions()
checks = {'front': ({'segment': segment.numpy()}, [features]), 'net': ({'features': features.numpy()}, [scores, ctx]),
          'head': ({'a': a.numpy(), 'b': b.numpy()}, list(head(a, b)))}
for name in list(which):
    session = ort.InferenceSession(str(out / (name + '.onnx')), options, providers=['CPUExecutionProvider'])
    feed, expect = checks[name]
    t = time.perf_counter()
    got = session.run(None, feed)
    took = time.perf_counter() - t
    print(name, 'onnxruntime %.2fs' % took, ' '.join('max abs diff %.3g (scale %.3g)' % (
        np.abs(g - e.numpy()).max(), np.abs(e.numpy()).max()) for g, e in zip(got, expect)))
