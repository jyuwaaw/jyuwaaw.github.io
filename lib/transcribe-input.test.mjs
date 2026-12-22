import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACCEPT, MAX_FILE_BYTES, MAX_FILE_SECONDS, fileRefusal, joinBlocks, kindOf, takeAdvice, takeGain,
} from './transcribe-input.mjs';

test('a file is audio or video by its type, and by its name when the browser gives no type', () => {
  assert.equal(kindOf({ type: 'audio/mpeg', name: 'take.mp3' }), 'audio');
  assert.equal(kindOf({ type: 'video/quicktime', name: 'RPReplay_Final.MOV' }), 'video');
  // A sound-only file in a video's container is still a recording.
  assert.equal(kindOf({ type: 'audio/webm', name: 'voice.webm' }), 'audio');
  assert.equal(kindOf({ type: 'audio/mp4', name: 'song.mp4' }), 'audio');
  assert.equal(kindOf({ type: '', name: 'screen.MOV' }), 'video');
  assert.equal(kindOf({ type: '', name: 'lesson.mkv' }), 'video');
  assert.equal(kindOf({ type: '', name: 'take.FLAC' }), 'audio');
  assert.equal(kindOf({ type: 'image/png', name: 'cover.png' }), null);
  assert.equal(kindOf({ type: '', name: 'notes.txt' }), null);
  assert.equal(kindOf({ type: 'application/pdf', name: 'score.mp3.pdf' }), null);
});

test('every extension the page names is one the picker offers', () => {
  for (const name of ['a.mp3', 'a.m4a', 'a.wav', 'a.flac', 'a.ogg', 'a.aac', 'a.opus', 'a.mp4', 'a.m4v', 'a.mov', 'a.webm', 'a.mkv']) {
    assert.ok(kindOf({ name }), name);
    assert.ok(ACCEPT.split(',').includes(name.slice(1)), name);
  }
});

test('a file is turned away for its size or its length, and passes when its length is unknown', () => {
  assert.equal(fileRefusal({ size: MAX_FILE_BYTES, seconds: MAX_FILE_SECONDS, kind: 'audio' }), '');
  assert.equal(fileRefusal({ size: 1000, seconds: null, kind: 'video' }), '');
  assert.match(fileRefusal({ size: MAX_FILE_BYTES + 1, seconds: 60, kind: 'audio' }), /400 MB 以内。$/);
  assert.match(fileRefusal({ size: 620 * 1024 * 1024, seconds: 60, kind: 'video' }), /^文件有 620 MB.*只导出声音。$/);
  assert.match(fileRefusal({ size: 1000, seconds: 43 * 60, kind: 'audio' }), /^这段有 43 分钟.*10 分钟以内。$/);
});

test('a take is called out when it is silent, clipped or faint, and not when it is fine', () => {
  const tone = (level, length = 48000) => Float32Array.from({ length }, (_, i) => level * Math.sin(i / 20));
  assert.equal(takeAdvice(tone(0.4)), '');
  assert.match(takeAdvice(tone(0.001)), /几乎没录到声音/);
  assert.match(takeAdvice(tone(0.04)), /偏小/);
  assert.match(takeAdvice(tone(0.006)), /偏小/);
  assert.match(takeAdvice(tone(4).map(sample => Math.max(-1, Math.min(1, sample)))), /破音/);
  // One loud click is not clipping.
  const click = tone(0.4);
  click[100] = 1;
  assert.equal(takeAdvice(click), '');
  assert.match(takeAdvice(new Float32Array(0)), /几乎没录到声音/);
});

test('a quiet take is brought up to a normal peak, within a limit, and a loud or empty one is left alone', () => {
  assert.ok(Math.abs(takeGain(Float32Array.of(0, 0.07, -0.035)) - 10) < 1e-6);
  assert.equal(takeGain(Float32Array.of(0.2, -0.9)), 1);
  assert.equal(takeGain(Float32Array.of(0.75)), 1);
  assert.equal(takeGain(Float32Array.of(0.012)), 40);
  // Nothing but the room: turning that up would only make noise loud.
  assert.equal(takeGain(Float32Array.of(0.002, -0.001)), 1);
  assert.equal(takeGain(new Float32Array(0)), 1);
});

test('blocks of samples join in order and stop at the limit', () => {
  const blocks = [Float32Array.of(1, 2, 3), Float32Array.of(4, 5), Float32Array.of(6)];
  assert.deepEqual(Array.from(joinBlocks(blocks)), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(Array.from(joinBlocks(blocks, 4)), [1, 2, 3, 4]);
  assert.deepEqual(Array.from(joinBlocks(blocks, 3)), [1, 2, 3]);
  assert.deepEqual(Array.from(joinBlocks([])), []);
});
