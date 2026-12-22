// Runs the site's own piano module on test clips in the system's Chrome, the way the page does:
// decode the file, cut a mono window at 44.1 kHz, hand it to pianoNotes. The site has to be served
// by `astro dev`, which is what lets a page import the module by its path.
//   node browser.mjs <site origin> <clips dir> <out dir> <system> <provider> <clip>...
// <provider> is webgpu or wasm. Writes <out dir>/<system>/<clip>.json ([{onset, offset, pitch, velocity}])
// for score.py and <clip>.pedal.json for score-pedal.py, and prints a line a clip.
// Needs playwright-core, which is not one of the site's dependencies: install it next to a copy of this file.
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [origin, clips, out, system, provider, ...names] = process.argv.slice(2);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=WebGPU', '--use-angle=metal'] });
const page = await browser.newPage();
const said = [];
page.on('console', message => { if (['error', 'warning'].includes(message.type())) said.push(message.type() + ': ' + message.text().slice(0, 300)); });
page.on('pageerror', error => said.push('pageerror: ' + String(error).slice(0, 300)));
await page.route('**/__clips/*', (route, request) => route.fulfill({ path: join(clips, new URL(request.url()).pathname.split('/').pop()) }));
await page.goto(origin + '/transcribe/');
mkdirSync(join(out, system), { recursive: true });
for (const name of names) {
  const result = await page.evaluate(async ({ name, provider }) => {
    const { decode, monoWindow } = await import('/src/components/transcribe/audio.js');
    const { pianoNotes, PIANO_SAMPLE_RATE } = await import('/src/components/transcribe/piano.js');
    const buffer = await decode(await (await fetch('/__clips/' + name + '.wav')).arrayBuffer());
    const seconds = Math.min(30, buffer.duration);
    const samples = await monoWindow(buffer, 0, seconds, PIANO_SAMPLE_RATE);
    const stages = [];
    const began = performance.now();
    const answer = await pianoNotes(samples, seconds, provider, (stage, done) => { if (stages[stages.length - 1]?.[0] !== stage) stages.push([stage, Math.round(performance.now() - began)]); });
    return { ...answer, ms: Math.round(performance.now() - began), stages, rate: buffer.sampleRate, seconds, length: samples.length };
  }, { name, provider });
  const notes = result.rows.map(([onset, offset, pitch, strength]) => ({ onset, offset, pitch, velocity: Math.round(strength * 127) }));
  writeFileSync(join(out, system, name + '.json'), JSON.stringify(notes));
  writeFileSync(join(out, system, name + '.pedal.json'), JSON.stringify(result.pedal));
  console.log(`${name} ${provider}: ${notes.length} notes, ${result.pedal.length} pedal spans, ${result.ms} ms, decoded at ${result.rate} Hz, stages ${JSON.stringify(result.stages)}`);
}
if (said.length) console.log('console:\n' + [...new Set(said)].join('\n'));
await browser.close();
