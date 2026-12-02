// PROTOTYPE — generates the ready-made topics with the same prompt as POST /topic,
// so preset charts load instantly and cost nothing per visitor.
// Run from the repo root: node --env-file=.env.local public/prototypes/topic-quadrant/make-presets.mjs [topic …]
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { topicChart } from '../../../workers/homescreen/topic.mjs';

const dir = new URL('./presets/', import.meta.url);
const indexFile = new URL('index.json', dir);
const index = existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, 'utf8')) : [];
const topics = process.argv.slice(2).length ? process.argv.slice(2) : ['大学专业', '奶茶品牌', '中国城市', '编程语言', '航空公司'];
const env = { OPENAI_API_KEY: process.env.OPENAI_API_KEY, QUADRANT_MODEL: 'gpt-6.2-sol', QUADRANT_EFFORT: 'medium' };

// File names are fixed before the calls start; they finish in any order.
const taken = new Set(index.map(p => p.file));
const files = [];
for (let n = 1; files.length < topics.length; n++) if (!taken.has(`p${n}.json`)) files.push(`p${n}.json`);
const done = [];
await Promise.all(topics.map(async (topic, k) => {
  const { status, result, error, usage } = await topicChart(topic, env);
  if (status !== 200) return console.log(topic, 'FAILED', status, error);
  writeFileSync(new URL(files[k], dir), JSON.stringify({ topic, ...result }) + '\n');
  done[k] = { topic, file: files[k] };
  const cost = (usage.input_tokens * 2 + usage.output_tokens * 10) / 1e6;
  console.log(`${topic}: ${result.items.length} items, $${cost.toFixed(4)} — ${result.themes.map(t => t.title).join(' / ')}`);
}));
writeFileSync(indexFile, JSON.stringify([...index, ...done.filter(Boolean)], null, 1) + '\n');
