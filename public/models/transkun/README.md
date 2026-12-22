# Transkun

The piano model Note for Note (`/transcribe/`) runs in the visitor's browser: the
network of [Transkun](https://github.com/Yujia-Yan/Transkun) 2.0.1 by Yujia
Yan, Frank Cwitkowitz and Zhiyao Duan, with the weights its Python package
ships. It was not trained or changed for this site, only converted. Transkun is
under the MIT licence, kept here as `LICENSE`.

| File | What it is |
| --- | --- |
| `net.onnx` | The network, as an ONNX graph: a 16-second segment's features in, a score for every note there could be out (90 tracks × 691 first frames × 691 last frames) and 256 numbers a track and frame. 27.8 MB. |
| `head.onnx` | The small second graph: from those numbers at a chosen note's two ends, how hard it was struck and where within its frames it starts and stops. 1.7 MB. |
| `front.bin` | The front end's constants, six analysis windows and 229 mel filters, as plain float32. 2 MB. |

The weights are stored as 16-bit floats and turned back into 32-bit ones when
the graph loads, which halves the files; everything is still computed in
32 bits, and on the five test clips the notes score the same as with the
package's own weights. The rest of the model, the features, choosing the notes
and joining the segments, is JavaScript in `lib/transcribe-piano.mjs` and
`lib/transcribe-piano-front.mjs`.

How the files were made, and how they were checked against the package, is in
`tools/transcribe-eval/piano-model/` and
[tools/transcribe-eval/README.md](../../../tools/transcribe-eval/README.md).
The runtime that executes them, [ONNX Runtime Web](https://onnxruntime.ai/)
(Microsoft, MIT), is not in the repository: `npm run piano:prepare` copies it
out of `node_modules` into `public/vendor/ort/` before a build.
