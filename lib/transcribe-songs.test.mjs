import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { MAX_PITCH, MIN_PITCH } from './transcribe.mjs';

// The whole songs the page shows to everybody (public/transcribe/songs/): each line of the list has its file,
// and a file holds what was transcribed, never the name of a recording.
const folder = new URL('../public/transcribe/songs/', import.meta.url);
const read = name => JSON.parse(readFileSync(new URL(name, folder), 'utf8'));
const index = read('index.json');

test('every song in the list has a file that matches its line, and every file is in the list', () => {
  assert.ok(index.length > 0);
  assert.equal(new Set(index.map(line => line.key)).size, index.length);
  for (const line of index) {
    assert.match(line.key, /^[a-z0-9-]+$/, line.key);   // the page opens no other name
    const song = read(line.key + '.json');
    assert.equal(song.key, line.key);
    assert.equal(song.title, line.title, line.key);
    assert.equal(song.kind, line.kind, line.key);
    assert.equal(song.seconds, line.seconds, line.key);
    assert.equal(song.notes.length, line.notes, line.key);
  }
  assert.deepEqual(readdirSync(folder).filter(name => name !== 'index.json').sort(), index.map(line => line.key + '.json').sort());
});

test('no published song names a recording', () => {
  for (const line of index) {
    const text = readFileSync(new URL(line.key + '.json', folder), 'utf8');
    assert.equal('audio' in JSON.parse(text), false, line.key);
    assert.doesNotMatch(text, /\.(m4a|mp3|mp4|wav|ogg|webm|flac|mov)"/i, line.key);
  }
});

test('the notes of every song are in order, inside the song and on the keyboard', () => {
  for (const line of index) {
    const { notes, seconds, sheet } = read(line.key + '.json');
    notes.forEach((note, i) => {
      assert.ok(note.onset >= 0 && note.onset < seconds && note.offset > note.onset, `${line.key} note ${i}`);
      assert.ok(Number.isInteger(note.pitch) && note.pitch >= MIN_PITCH && note.pitch <= MAX_PITCH, `${line.key} note ${i}`);
      if (i) assert.ok(note.onset >= notes[i - 1].onset, `${line.key} note ${i}`);
    });
    assert.ok(sheet.tempo >= 30 && sheet.tempo <= 300, line.key);
  }
});
