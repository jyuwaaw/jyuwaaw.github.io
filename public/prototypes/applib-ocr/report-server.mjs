// PROTOTYPE — throwaway. Receives logs and results from the prototype page
// running on a phone on the same network and writes them into ./samples/.
// Run: node public/prototypes/applib-ocr/report-server.mjs   (port 3099)
import { createServer } from 'node:http';
import { appendFileSync, writeFileSync, mkdirSync } from 'node:fs';

const dir = new URL('./samples/', import.meta.url).pathname;
mkdirSync(dir, { recursive: true });
const logFile = dir + 'phone-log.txt';

createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.end();
  if (req.method !== 'POST') { res.statusCode = 404; return res.end(); }
  let body = '';
  req.on('data', chunk => { body += chunk; if (body.length > 20e6) req.destroy(); });
  req.on('end', () => {
    const stamp = new Date().toISOString().slice(11, 19);
    if (req.url === '/log') appendFileSync(logFile, `${stamp} ${body}\n`);
    if (req.url === '/result') {
      const file = `${dir}phone-result-${Date.now()}.json`;
      writeFileSync(file, body);
      appendFileSync(logFile, `${stamp} RESULT saved ${file}\n`);
    }
    res.end('ok');
  });
}).listen(3099, '0.0.0.0', () => console.log('report server on :3099'));
