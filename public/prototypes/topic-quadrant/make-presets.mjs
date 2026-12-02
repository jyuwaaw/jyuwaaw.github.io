// PROTOTYPE — generates the ready-made topics with the same prompt as POST /topic and
// looks up their logos ahead of time, so preset charts load instantly with icons and cost
// nothing per visitor. Items whose logo was not found keep their `find` hint, and the page
// tries again in the visitor's browser.
// Run from the repo root:
//   node --env-file=.env.local public/prototypes/topic-quadrant/make-presets.mjs [topic …]
//   node public/prototypes/topic-quadrant/make-presets.mjs --logos-only   (retry missing logos, no model calls)
// A topic that is already a preset is regenerated in place.
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { topicChart } from '../../../workers/homescreen/topic.mjs';
import { findLogos } from './logos.js';

const dir = new URL('./presets/', import.meta.url);
const indexFile = new URL('index.json', dir);
const index = existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, 'utf8')) : [];
const args = process.argv.slice(2);
const env = { OPENAI_API_KEY: process.env.OPENAI_API_KEY, QUADRANT_MODEL: 'gpt-6.2-sol', QUADRANT_EFFORT: 'medium' };

async function addLogos(chart) {
  const { found, refused } = await findLogos(chart.items, chart.store, { concurrency: 2, pauses: 15, pauseMs: 30000 });
  chart.items.forEach((it, i) => { if (found[i]) { it.logo = found[i].url; it.kind = found[i].kind; delete it.find; } });
  return refused;
}

function report(chart, extra = '') {
  const missing = chart.items.filter(it => !it.logo && it.find && it.find.source !== 'none').map(it => it.name);
  console.log(`${chart.topic}: ${chart.items.length} items, ${chart.items.filter(it => it.logo).length} logos${extra}`);
  if (missing.length) console.log('  still looking in the browser:', missing.join(', '));
}

if (args[0] === '--logos-only') {
  for (const { file } of index) {
    const chart = JSON.parse(readFileSync(new URL(file, dir), 'utf8'));
    const refused = await addLogos(chart);
    writeFileSync(new URL(file, dir), JSON.stringify(chart) + '\n');
    report(chart, refused ? ' (App Store refused, run again later)' : '');
  }
} else {
  const topics = args.length ? args : ['AI apps', 'Airlines', 'Car brands', 'Fast food chains', 'Programming languages', 'College majors'];
  // One topic at a time: each one sends up to ~40 App Store searches, which rate-limits bursts.
  for (const topic of topics) {
    const { status, result, error, usage } = await topicChart(topic, env);
    if (status !== 200) { console.log(topic, 'FAILED', status, error); continue; }
    const chart = { topic, ...result };
    const refused = await addLogos(chart);
    let entry = index.find(p => p.topic === topic);
    if (!entry) {
      let n = 1;
      while (index.some(p => p.file === `p${n}.json`)) n++;
      index.push(entry = { topic, file: `p${n}.json`, lang: /[㐀-鿿]/.test(topic) ? 'zh' : 'en' });
    }
    writeFileSync(new URL(entry.file, dir), JSON.stringify(chart) + '\n');
    writeFileSync(indexFile, JSON.stringify(index, null, 1) + '\n');
    const cost = (usage.input_tokens * 2 + usage.output_tokens * 10) / 1e6;
    report(chart, `, $${cost.toFixed(4)} — ${chart.themes.map(t => t.title).join(' / ')}${refused ? ' (App Store refused partway)' : ''}`);
  }
}
