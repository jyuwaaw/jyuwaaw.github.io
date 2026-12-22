"""The front end's constants for lib/transcribe-piano-front.mjs (public/models/transkun/front.bin):
six windows [6, 4096] then the mel filters [2049, 229], float32.
  python -I export_front_tables.py <out file>
"""
import sys
from pathlib import Path

import numpy as np
import torch

sys.path.insert(0, str(Path(__file__).parent))
import tk  # noqa: E402

torch.set_grad_enabled(False)
front = tk.Front(tk.load_model())
tables = np.concatenate([front.wins.numpy().ravel(), front.mels.numpy().ravel()]).astype(np.float32)
Path(sys.argv[1]).write_bytes(tables.tobytes())
print(len(tables) * 4, 'bytes; mel filters non-zero:', int((front.mels != 0).sum()), 'of', front.mels.numel())
