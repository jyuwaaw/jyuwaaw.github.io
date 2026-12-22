"""Stores a graph's large float32 weights as float16 with a Cast back to float32 in front of each,
so the file is about half the size and everything is still computed in float32.
  python -I half.py <in.onnx> <out.onnx>
"""
import sys

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

model = onnx.load(sys.argv[1])
graph = model.graph
casts, changed, biggest = [], 0, 0.0
for init in list(graph.initializer):
    if init.data_type != TensorProto.FLOAT:
        continue
    values = numpy_helper.to_array(init)
    if values.size < 256:
        continue
    biggest = max(biggest, float(np.abs(values).max()))
    name = init.name
    graph.initializer.remove(init)
    graph.initializer.append(numpy_helper.from_array(values.astype(np.float16), name + '__half'))
    casts.append(helper.make_node('Cast', [name + '__half'], [name], to=TensorProto.FLOAT, name='half/' + name))
    changed += 1
nodes = list(graph.node)
del graph.node[:]
graph.node.extend(casts + nodes)
left = [(n.op_type, n.name) for n in graph.node if n.op_type == 'Constant'
        and any(a.name == 'value' and a.t.data_type == TensorProto.FLOAT and int(np.prod(a.t.dims or [1])) >= 4096 for a in n.attribute)]
onnx.checker.check_model(model)
onnx.save(model, sys.argv[2])
print(f'{sys.argv[2]}: {changed} tensors stored as float16, largest magnitude {biggest:.3g}, {len(left)} large Constant nodes left as they were')
