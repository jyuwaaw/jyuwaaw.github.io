// Portable edition of the same studio for sharing as a file.
// Usage: node tools/juben-offline.mjs /tmp/入戏帖.html
import { build } from 'esbuild';
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { jubenTitle, catalogue } from '../lib/juben-flow.mjs';
import { plays } from '../lib/juben.mjs';
import { scriptData } from '../lib/juben-payload.mjs';

const root = fileURLToPath(new URL('../',import.meta.url));
const output = resolve(process.argv[2] || resolve(tmpdir(),jubenTitle+'.html'));
if (!/\.html?$/i.test(output)) throw new Error('Please supply an HTML output path.');
const books = catalogue(plays);
const data = Object.fromEntries(plays.map(play=>[play.id,scriptData(play)]));
const art = {};
for (const prefix of ['', 'thumbs/']) {
  const dir = resolve(root,'public/juben',prefix);
  for (const file of (await readdir(dir)).sort()) {
    if (!file.endsWith('.webp')) continue;
    art[prefix + file.slice(0,-5)] = await readFile(resolve(dir,file),'base64');
  }
}

const bundle = await build({
  absWorkingDir:root, bundle:true, write:false, platform:'browser', format:'iife',
  loader:{'.woff2':'dataurl','.webp':'dataurl'},
  minify:true, jsx:'automatic', target:'es2022', charset:'utf8', outdir:'out',
  define:{
    'import.meta.env.DEV':'false',
    'import.meta.env.PUBLIC_HOMESCREEN_API_URL':'undefined',
    'import.meta.env.PUBLIC_PHOTO_LIKES_API':'undefined',
    'process.env.NODE_ENV':'"production"',
  },
  stdin:{loader:'jsx',resolveDir:root,contents:`
    import { createRoot } from 'react-dom/client';
    import Studio from './src/components/juben/Studio.jsx';
    import { books, data } from './src/components/juben/resources.mjs';
    const first = data[books[0].id];
    createRoot(document.getElementById('app')).render(<Studio books={books}
      example={first[books[0].roles[0]]} firstNotes={first.notes} firstSources={first.references}/>);
  `},
  plugins:[{
    name:'embedded-juben',
    setup(builder) {
      builder.onLoad({filter:/juben[/\\]resources\.mjs$/},()=>({loader:'js',contents:`
        const library = document.getElementById('library');
        export const { art, books, data } = JSON.parse(library.textContent);
        library.remove();
        const urls = new Map();
        export function artwork(id,thumb=false) {
          const key = (thumb?'thumbs/':'') + id;
          if (!urls.has(key)) {
            const raw = atob(art[key]);
            const bytes = new Uint8Array(raw.length);
            for (let i=0;i<raw.length;i++) bytes[i]=raw.charCodeAt(i);
            urls.set(key,URL.createObjectURL(new Blob([bytes],{type:'image/webp'})));
            delete art[key];
          }
          return urls.get(key);
        }
        export const readBook = async id=>data[id];
      `}));
    },
  }],
});
const source = ext=>bundle.outputFiles.find(file=>file.path.endsWith(ext)).text;
const globalCSS = await readFile(resolve(root,'src/styles/global.css'),'utf8');
const fontLicense = await readFile(resolve(root,'public/juben/OFL-MaShanZheng.txt'),'utf8');
const base = globalCSS.slice(0,globalCSS.indexOf('.site-header{'));
const app = source('.js').replace(/<\/script/gi,'<\\/script');
const payload = JSON.stringify({books,data,art}).replace(/</g,'\\u003c');
const html = `<!doctype html>
<html lang="zh-Hans"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src blob: data:; font-src data:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer"><title>${jubenTitle} · 离线版</title>
<style>${base}
:root{--font-source-sans:system-ui;--font-cormorant:Georgia}
${source('.css')}
.jb{--top:24px}.jb-page-start{min-height:calc(100svh - 56px)}
footer{text-align:center;font-size:13px;color:var(--muted);padding:12px 18px 20px}
</style></head>
<body><main id="app"><noscript>请用浏览器打开并启用 JavaScript。</noscript></main>
<footer>离线版 · ${books.length} 个剧本</footer>
<script type="text/plain" id="ma-shan-zheng-license">${fontLicense}</script>
<script type="application/json" id="library">${payload}</script>
<script>${app}</script></body></html>`;
await mkdir(dirname(output),{recursive:true});
await writeFile(output,html);
console.log(books.length+' 个本，'+(Buffer.byteLength(html)/1e6).toFixed(2)+' MB',output);
