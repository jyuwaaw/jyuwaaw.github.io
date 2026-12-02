// PROTOTYPE — generates the ready-made topics with the same prompt and logo lookup as
// POST /topic, so preset charts load instantly and cost nothing per visitor.
// Run from the repo root: node --env-file=.env.local public/prototypes/topic-quadrant/make-presets.mjs [topic …]
// A topic that is already a preset is regenerated in place.
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { topicChart } from '../../../workers/homescreen/topic.mjs';

const dir = new URL('./presets/', import.meta.url);
const indexFile = new URL('index.json', dir);
const index = existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, 'utf8')) : [];
const topics = process.argv.slice(2).length ? process.argv.slice(2) : ['大学专业', '奶茶品牌', '编程语言', '航空公司', '中国城市'];
const env = { OPENAI_API_KEY: process.env.OPENAI_API_KEY, QUADRANT_MODEL: 'gpt-6.2-sol', QUADRANT_EFFORT: 'medium' };

// One topic at a time: each one sends up to ~40 App Store searches, which rate-limits bursts.
for (const topic of topics) {
  const { status, result, error, usage } = await topicChart(topic, env);
  if (status !== 200) { console.log(topic, 'FAILED', status, error); continue; }
  let entry = index.find(p => p.topic === topic);
  if (!entry) {
    let n = 1;
    while (index.some(p => p.file === `p${n}.json`)) n++;
    index.push(entry = { topic, file: `p${n}.json` });
  }
  writeFileSync(new URL(entry.file, dir), JSON.stringify({ topic, ...result }) + '\n');
  writeFileSync(indexFile, JSON.stringify(index, null, 1) + '\n');
  const cost = (usage.input_tokens * 2 + usage.output_tokens * 10) / 1e6;
  const logos = result.items.filter(it => it.logo);
  console.log(`${topic}: ${result.items.length} items, ${logos.length} logos, $${cost.toFixed(4)} — ${result.themes.map(t => t.title).join(' / ')}`);
  console.log('  no logo:', result.items.filter(it => !it.logo).map(it => it.name).join(' ') || '—');
}
