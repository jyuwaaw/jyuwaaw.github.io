import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { LAYERS } from 'smplr';
import { pianoFile, voiceFiles } from './transcribe-voices.mjs';

const copy = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'voices');

test("the site's copy holds every sample file a voice on the page can ask for", () => {
  const files = voiceFiles(LAYERS).map(({ file }) => file);
  assert.equal(files.length, 136);
  assert.equal(new Set(files).size, files.length);
  for (const file of files) {
    // Nothing a URL has to escape: a server may not undo the escaping.
    assert.match(file, /^[a-z0-9_.\/-]+$/i);
    assert.ok(existsSync(path.join(copy, file)), `${file} is not in public/voices: npm run voices:fetch`);
  }
});

test("a piano sample's published name becomes a plain file name", () => {
  assert.equal(pianoFile('Mp D#0'), 'mp-ds0');
  assert.equal(pianoFile('Mp B-1'), 'mp-b-1');
  assert.equal(pianoFile('Mp C3'), 'mp-c3');
});
