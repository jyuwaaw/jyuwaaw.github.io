"""Transkun V2 (pip default weights) taken apart so each piece can run outside PyTorch.

Three neural pieces, each a fixed-shape graph:
  front: one 16-s segment of audio [C, 705600] -> features [1, 691, 229, 6]
  net:   features -> interval scores S[p, begin, end] ([90, 691, 691]) and ctx [90, 691, 256]
  head:  ctx at an interval's two ends (a, b: [n, 256]) -> velocity logits [n, 128], onset/offset logits [n, 4]
Everything else (segmenting, the semi-CRF decode, joining segments) is plain code, written here
in numpy the same way the page's JavaScript does it (lib/transcribe-piano.mjs).
"""
import math
from collections import defaultdict
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

FS = 44100
HOP = 1024
WIN = 4096
SEG = 705600            # ceil(16 s * fs)
STEP = 353280           # ceil(8 s * fs / hop) * hop
PAD = 352800            # ceil(8 s * fs) of silence before and after
T = 691                 # frames in a segment
LAST_FRAME = 689        # round(SEG / HOP)
START_FRAME = 344       # floor(PAD / HOP)
PITCHES = [-64, -67] + list(range(21, 109))
FRAME_DUR = HOP / FS


def load_model():
    import moduleconf
    import transkun
    base = Path(transkun.__file__).parent / 'pretrained'
    conf = moduleconf.parseFromFile(str(base / '2.0.conf'))
    model = conf['Model'].module.TransKun(conf=conf['Model'].config)
    checkpoint = torch.load(str(base / '2.0.pt'), map_location='cpu')
    state = checkpoint['best_state_dict'] if 'best_state_dict' in checkpoint else checkpoint['state_dict']
    model.load_state_dict(state, strict=False)
    model.eval()
    model.backbone.useGradientCheckpoint = False   # same numbers, and nothing for an exporter to trip on
    return model


class Front(nn.Module):
    """Framing, gain normalisation, six-window power spectrum, mel, log. `fft` False stops before the FFT."""

    def __init__(self, model):
        super().__init__()
        extractor = model.framewiseFeatureExtractor
        spectrum = extractor.spectrogramExtractor
        wins = torch.cat([spectrum.win.unsqueeze(0), spectrum.winGen.get().t()], dim=0).detach()
        self.register_buffer('wins', wins)                           # [6, 4096]
        self.register_buffer('mels', extractor.freq2mels.detach())   # [2049, 229]
        self.eps = extractor.eps

    def forward(self, segment):                 # [C, SEG]
        frames = F.pad(segment, (WIN // 2, (T - 1) * HOP + WIN // 2 - SEG)).unfold(-1, WIN, HOP)   # [C, 691, 4096]
        # The package divides by (std + 1e-8). The newer exporter drops that tiny addition, and silence then divides
        # by zero, so the floor is written as a clamp: the same for silence, and 1e-8 is below float32's reach otherwise.
        frames = (frames - frames.mean()) / frames.std().clamp_min(1e-8)
        spec = torch.fft.rfft(frames.unsqueeze(-2) * self.wins, norm='ortho')    # [C, 691, 6, 2049]
        power = torch.view_as_real(spec).pow(2).sum(-1).mean(dim=0)              # [691, 6, 2049]
        mel = (power @ self.mels).transpose(-1, -2)                             # [691, 229, 6]
        mel = ((mel + self.eps).log() - math.log(self.eps)) / (-math.log(self.eps))
        return mel.unsqueeze(0)


class Net(nn.Module):
    def __init__(self, model):
        super().__init__()
        self.backbone = model.backbone
        self.map = model.scorer.map
        self.register_buffer('pitches', torch.tensor(PITCHES))
        index = torch.arange(T)
        self.register_buffer('length', (index.unsqueeze(-1) - index.unsqueeze(0)).abs().float())
        self.register_buffer('eye', torch.eye(T))

    def forward(self, features):                # [1, 691, 229, 6]
        ctx = self.backbone(features, outputIndices=self.pitches)[0]            # [90, 691, 256]
        q, k, diag = self.map(ctx).split([256, 256, 1], dim=-1)
        scores = torch.matmul(k, (q / 16.0).transpose(-1, -2)) * self.length    # [90, begin, end]
        scores = scores + diag * self.eye       # the single-frame score sits on the diagonal
        return scores, ctx


class Head(nn.Module):
    def __init__(self, model):
        super().__init__()
        self.velocity = model.velocityPredictor
        self.refined = model.refinedOFPredictor

    def forward(self, a, b):                    # [n, 256] each
        x = torch.cat([a, b, a * b], dim=-1)
        return self.velocity(x), self.refined(x)


def continuous_bernoulli_mean(logits):
    """torch.distributions.ContinuousBernoulli(logits=...).mean, in float32 like PyTorch."""
    logits = np.asarray(logits, np.float32)
    eps = np.finfo(np.float32).eps
    probs = np.clip(1 / (1 + np.exp(-logits)), eps, 1 - eps).astype(np.float32)
    outside = (probs <= 0.499) | (probs > 0.501)
    cut = np.where(outside, probs, np.float32(0.499)).astype(np.float32)
    mus = cut / (2 * cut - 1) + 1 / (np.log1p(-cut) - np.log(cut))
    x = probs - np.float32(0.5)
    taylor = 0.5 + (1 / 3 + 16 / 45 * x * x) * x
    return np.where(outside, mus, taylor).astype(np.float32)


def decode(scores, start):
    """The semi-CRF's best set of non-overlapping intervals for each of the 90 tracks.
    scores[p, b, e] is the score of an interval from frame b to frame e; start[p] is where track p resumes."""
    count = scores.shape[0]
    rows = np.arange(count)
    diag = np.einsum('pii->pi', scores)
    single = np.where(diag > 0, diag, np.float32(0))
    q = np.zeros((count, T), np.float32)
    q[:, T - 1] = single[:, T - 1]
    ptr = np.empty((count, T - 1), np.int32)
    for t in range(T - 2, -1, -1):
        cand = q[:, t + 1:] + scores[:, t, t + 1:]
        best = cand.argmax(1)
        value = cand[rows, best]
        skip = q[:, t + 1]
        take = value > skip
        ptr[:, t] = np.where(take, best, -1)
        q[:, t] = np.where(take, value, skip) + single[:, t]
    out = []
    for p in range(count):
        j, found = start[p], []
        while j < T - 1:
            if diag[p, j] > 0:
                found.append((j, j))
            if ptr[p, j] < 0:
                j += 1
            else:
                end = int(ptr[p, j]) + j + 1
                found.append((j, end))
                j = end
        if diag[p, T - 1] > 0:
            found.append((T - 1, T - 1))
        out.append(found)
    return out


class Note:
    __slots__ = ('start', 'end', 'pitch', 'velocity', 'hasOnset', 'hasOffset')

    def __init__(self, start, end, pitch, velocity, hasOnset, hasOffset):
        self.start, self.end, self.pitch, self.velocity, self.hasOnset, self.hasOffset = start, end, pitch, velocity, hasOnset, hasOffset


def segment_notes(intervals, ctx, head):
    """What transcribeFrames does after decoding: velocity and sub-frame times for each interval."""
    sym = [p for p, found in enumerate(intervals) for _ in found]
    if not sym:
        return [], [0] * len(PITCHES)
    pairs = np.array([pair for found in intervals for pair in found])
    sym = np.array(sym)
    velocity_logits, refined = head(ctx[sym, pairs[:, 0]], ctx[sym, pairs[:, 1]])
    velocity = velocity_logits.argmax(-1).tolist()
    shift = np.clip((continuous_bernoulli_mean(refined[:, :2]) - 0.5) / 0.99, -0.5, 0.5).astype(np.float32).tolist()
    present = (refined[:, 2:] > 0).tolist()
    notes, last, n = [], [], 0
    for p, found in enumerate(intervals):
        last_end, last_p = 0, 0
        for begin, end in found:
            start_time = (begin + shift[n][0]) * FRAME_DUR
            end_time = (end + shift[n][1]) * FRAME_DUR
            has_onset = begin > 0 or present[n][0]
            has_offset = end < LAST_FRAME or present[n][1]
            start_time = max(start_time, last_end)
            end_time = max(end_time, start_time + 1e-8)
            last_end = end_time
            notes.append(Note(start_time, end_time, PITCHES[p], velocity[n], has_onset, has_offset))
            if has_offset:
                last_p = end
            n += 1
        last.append(last_p)
    notes.sort(key=lambda e: (e.start, e.end, e.pitch))
    return notes, last


def transcribe(audio, front, net, head, timing=None):
    """model.transcribe with its defaults. audio: float32 [C, samples] at 44.1 kHz.
    front, net, head are callables on numpy arrays."""
    import time
    x = np.pad(audio.astype(np.float32), ((0, 0), (PAD, PAD)))
    total = x.shape[-1]
    by_type = defaultdict(list)
    start = [START_FRAME] * len(PITCHES)
    for i in range(0, total, STEP):
        piece = x[:, i:i + SEG]
        if piece.shape[-1] < SEG:
            piece = np.pad(piece, ((0, 0), (0, SEG - piece.shape[-1])))
        t0 = time.perf_counter()
        features = front(np.ascontiguousarray(piece))
        t1 = time.perf_counter()
        scores, ctx = net(features)
        t2 = time.perf_counter()
        intervals = decode(scores, start)
        t3 = time.perf_counter()
        events, last = segment_notes(intervals, ctx, head)
        t4 = time.perf_counter()
        if timing is not None:
            timing.append({'front': t1 - t0, 'net': t2 - t1, 'decode': t3 - t2, 'head': t4 - t3})
        start = [max(k - STEP // HOP, 0) for k in last]
        begin_time = i / FS - PAD / FS
        for e in events:
            e.start = max(e.start + begin_time, 0)
            e.end = max(e.end + begin_time, e.start)
        for e in events:
            if by_type[e.pitch]:
                previous = by_type[e.pitch][-1]
                if e.start < previous.end:
                    if e.hasOnset:
                        by_type[e.pitch][-1] = e
                    else:
                        previous.hasOffset = e.hasOffset
                        previous.end = max(e.end, previous.end)
                    continue
            if e.hasOnset:
                by_type[e.pitch].append(e)
    for events in by_type.values():
        if events:
            events[-1].hasOffset = True
    notes = [n for events in by_type.values() for n in events if n.hasOffset]
    return resolve_overlapping(notes)


def resolve_overlapping(notes):
    notes.sort(key=lambda n: (n.start, n.end, n.pitch))
    latest = {}
    for n in notes:
        previous = latest.get(n.pitch)
        if previous is not None and previous.end > n.start:
            previous.end = n.start
        latest[n.pitch] = n
    notes.sort(key=lambda n: (n.start, n.end, n.pitch))
    return [n for n in notes if n.start < n.end]


def as_json(notes):
    """The note list and pedal spans in the shape the scoring scripts read (what mid2json.py makes from the MIDI)."""
    out = [{'onset': round(n.start, 3), 'offset': round(n.end, 3), 'pitch': n.pitch, 'velocity': int(n.velocity)}
           for n in notes if n.pitch > 0]
    out.sort(key=lambda n: (n['onset'], n['pitch']))
    pedal = [[round(n.start, 3), round(n.end, 3)] for n in notes if n.pitch == -64 and n.velocity >= 64]
    return out, pedal


def read_audio(path):
    """Like the command line: 16-bit samples over 2**15, soxr to 44.1 kHz. Returns [C, samples]."""
    import pydub
    audio = pydub.AudioSegment.from_file(path)
    y = np.array(audio.get_array_of_samples()).reshape(-1, audio.channels)
    y = np.float32(y) / 2 ** 15
    if audio.frame_rate != FS:
        import soxr
        y = soxr.resample(y, audio.frame_rate, FS)
    return np.ascontiguousarray(y.T.astype(np.float32))
