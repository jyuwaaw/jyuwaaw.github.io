// Copies the samples Note for Note's recorded voices need into public/voices/, so the
// page plays them from this site and not from someone else's.
//
//   npm run voices:fetch            the files that are missing
//   npm run voices:fetch -- --all   every file again
//
// Which files: the piano layer for the one loudness the page plays at, and one
// file for each other voice in lib/transcribe-voices.mjs, each in both of its
// encodings. Run it after adding a voice there. public/voices/README.md says
// where the samples come from and how they are licensed.
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LAYERS } from 'smplr';
import { voiceFiles } from '../lib/transcribe-voices.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'voices');
const all = process.argv.includes('--all');
const wanted = voiceFiles(LAYERS);

let fetched = 0, kept = 0, bytes = 0;
for (const { file, source: url } of wanted) {
  const target = path.join(root, file);
  const have = all ? null : await stat(target).catch(() => null);
  if (have?.size) { kept++; bytes += have.size; continue; }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} for ${url}`);
  const body = Buffer.from(await response.arrayBuffer());
  if (!body.length) throw new Error(`nothing in ${url}`);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, body);
  fetched++; bytes += body.length;
  console.log(file, (body.length / 1024).toFixed(0) + ' kB');
}
console.log(`${wanted.length} files, ${(bytes / 1e6).toFixed(1)} MB: fetched ${fetched}, already there ${kept}`);
