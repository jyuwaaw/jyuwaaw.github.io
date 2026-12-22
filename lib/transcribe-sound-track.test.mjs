import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { findSoundTrack } from './transcribe-sound-track.mjs';

// The fixtures are a second and a half of a 440 Hz tone under a grey square:
// tone.mp4, tone-mono.mov and tone-fragments.mp4 written by ffmpeg, and
// tone-apple.mov, which is tone.mp4 put in a QuickTime file by macOS (avconvert),
// the way an iPhone writes one. Each hash is of what
// `ffmpeg -i <file> -c:a copy -f adts` takes out of that file.
const fixture = name => readFile(new URL('./fixtures/sound-track/' + name, import.meta.url));
function readerOf(bytes) {
  const reader = {
    size: bytes.length,
    read: 0,
    async read_(start, end) {
      const part = bytes.subarray(start, Math.min(end, bytes.length));
      reader.read += part.length;
      return part.buffer.slice(part.byteOffset, part.byteOffset + part.length);
    },
  };
  return { size: reader.size, read: reader.read_, get bytesRead() { return reader.read; } };
}
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const RATE_INDEX = { 48000: 3, 44100: 4 };

const TRACKS = [
  ['tone.mp4', { frames: 66, rate: 44100, channels: 2, bytes: 9436, hash: 'f177e20d024749a5bedea01958b9b8d1eea25a46f7c02fee2238eaf912549d08' }],
  ['tone-apple.mov', { frames: 66, rate: 44100, channels: 2, bytes: 9436, hash: 'f177e20d024749a5bedea01958b9b8d1eea25a46f7c02fee2238eaf912549d08' }],
  ['tone-mono.mov', { frames: 72, rate: 48000, channels: 1, bytes: 6650, hash: '63e0b08d42af7387e089d9acaaf1c86ff5fb71c617de28602e3e44fdf803048a' }],
];

for (const [name, expected] of TRACKS) {
  test(`the sound of ${name} comes out as the same ADTS stream ffmpeg takes out of it`, async () => {
    const track = await findSoundTrack(readerOf(await fixture(name)));
    assert.ok(track, 'a track is found');
    assert.equal(track.seconds, expected.frames * 1024 / expected.rate);
    assert.equal(track.bytes, expected.bytes);
    const sound = await track.read();
    assert.equal(sha256(sound), expected.hash);
    // Every frame starts with a header that says what it is and how long it is.
    let frames = 0;
    for (let at = 0; at < sound.length; frames++) {
      assert.equal(sound[at], 0xff);
      assert.equal(sound[at + 1], 0xf1);
      assert.equal((sound[at + 2] >> 6) + 1, 2, 'AAC-LC');
      assert.equal((sound[at + 2] >> 2) & 15, RATE_INDEX[expected.rate]);
      assert.equal(((sound[at + 2] & 1) << 2) | (sound[at + 3] >> 6), expected.channels);
      at += ((sound[at + 3] & 3) << 11) | (sound[at + 4] << 3) | (sound[at + 5] >> 5);
    }
    assert.equal(frames, expected.frames);
  });
}

test('a file with no sound track to follow gives null, so the browser gets to try the whole file', async () => {
  // Fragments keep their frames outside the index.
  assert.equal(await findSoundTrack(readerOf(await fixture('tone-fragments.mp4'))), null);
  const wav = Buffer.concat([Buffer.from('RIFF\x24\x08\x00\x00WAVEfmt ', 'latin1'), Buffer.alloc(2048)]);
  assert.equal(await findSoundTrack(readerOf(wav)), null);
  const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(4096, 7)]);
  assert.equal(await findSoundTrack(readerOf(webm)), null);
  assert.equal(await findSoundTrack(readerOf(Buffer.alloc(0))), null);
  assert.equal(await findSoundTrack(readerOf(Buffer.alloc(5))), null);
});

test('a file cut short gives null, wherever its index is', async () => {
  // tone.mp4 ends with its index, so any cut loses it.
  const late = await fixture('tone.mp4');
  assert.equal(await findSoundTrack(readerOf(late.subarray(0, late.length - 300))), null);
  // tone-apple.mov starts with its index, which then points at sound that is not there.
  const early = await fixture('tone-apple.mov');
  assert.equal(await findSoundTrack(readerOf(early.subarray(0, early.length >> 1))), null);
});

test('only the index and the sound are read when the picture lies far from them', async () => {
  // tone.mp4 with 2 MB of picture put between its sound and its index.
  const file = await fixture('tone.mp4');
  const moov = file.indexOf('moov', 0, 'latin1') - 4;
  const padding = Buffer.alloc(2 * 1024 * 1024);
  padding.writeUInt32BE(padding.length, 0);
  padding.write('free', 4, 'latin1');
  const reader = readerOf(Buffer.concat([file.subarray(0, moov), padding, file.subarray(moov)]));
  const track = await findSoundTrack(reader);
  assert.equal(sha256(await track.read()), TRACKS[0][1].hash);
  assert.ok(reader.bytesRead < 64 * 1024, `${reader.bytesRead} bytes read`);
});

test('a damaged index never throws and never hangs: the answer is null or a track of the size it said', async () => {
  for (const name of ['tone.mp4', 'tone-apple.mov']) {
    const file = await fixture(name);
    const moov = file.indexOf('moov', 0, 'latin1') - 4;
    const end = moov + file.readUInt32BE(moov);
    let found = 0;
    for (let at = moov; at < end; at++) {
      for (const value of [0x00, 0xff, file[at] ^ 0x01]) {
        const damaged = Buffer.from(file);
        damaged[at] = value;
        const track = await findSoundTrack(readerOf(damaged));
        if (!track) continue;
        found++;
        assert.ok(track.seconds > 0);
        const sound = await track.read().catch(() => null);
        if (sound) assert.equal(sound.length, track.bytes);
      }
    }
    // Most of an index is about the picture, so most damage leaves the sound readable.
    assert.ok(found > 0);
  }
});
