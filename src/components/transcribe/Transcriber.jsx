import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  MAX_CANDIDATES, MAX_SECONDS, TONICS, UPLOAD_SAMPLE_RATE, applyCorrections, candidateNotes, instruments, sustained,
} from '@/lib/transcribe.mjs';
import { toAbc, toMidi } from '@/lib/transcribe-score.mjs';
import { audioContext, decode, decodeFile, monoWindow, peaks, play, wavDataUrl } from './audio.js';
import About from './About.jsx';
import PianoRoll from './PianoRoll.jsx';
import Score from './Score.jsx';
import Tab from './Tab.jsx';
import ToyStats from '../ToyStats.jsx';
import { example } from './example.js';
import { BUILT_IN, VOICES, loadVoice, readyVoice } from './voices.js';
import styles from './transcribe.module.css';

// The transcriber shares the home-screen Worker: same host, its own routes.
const reviewUrl = import.meta.env.PUBLIC_HOMESCREEN_API_URL;
const api = reviewUrl ? reviewUrl.replace(/\/review\/?$/, '') + '/transcribe' : '';

const METERS = ['2/4', '3/4', '4/4', '6/8', '9/8', '12/8'];
const STAGES = { draft: '本机草稿', quick: '模型校对过', deep: '精扒' };
const MIXES = [['original', '原声'], ['notes', '扒出来的'], ['both', '一起']];
const WAVE_BARS = 160;

const clock = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const sheetOf = answer => ({ tempo: answer.tempo, meter: answer.meter, key: answer.key, downbeat: answer.downbeat });

// The three things a result can be: what the detector found, what the model
// made of it, and what the model found on its own.
function draftResult(base, rows) {
  return { ...base, stage: 'draft', rows, notes: candidateNotes(rows), ghosts: [], summary: '', deep: false,
    sheet: { tempo: 100, meter: [4, 4], key: { tonic: 'C', minor: false }, downbeat: rows[0][0] } };
}
function quickResult(base, rows, answer, deep) {
  return { ...base, stage: 'quick', rows, notes: applyCorrections(rows, answer), summary: answer.summary, deep, sheet: sheetOf(answer),
    ghosts: answer.remove.map(i => ({ onset: rows[i][0], offset: rows[i][1], pitch: rows[i][2] })) };
}
// `tab` is the tuning and capo a deep run found for a guitar; its notes then carry a string and fret.
// `pedal` is when a piano's sustain pedal is down; its notes then end where the keys were let go.
function deepResult(base, rows, answer) {
  return { ...base, stage: 'deep', rows, notes: answer.notes, ghosts: [], summary: answer.summary, deep: false, sheet: sheetOf(answer),
    tab: answer.tab || null, pedal: answer.pedal || null };
}
const exampleResult = quickResult(
  { source: 'example', name: example.name, instrument: example.instrument, seconds: example.seconds, start: 0 },
  example.rows, example.answer, false);

async function call(path, body) {
  const response = await fetch(api + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || '扒谱暂时不可用，请稍后再试。'), { status: response.status });
  return data;
}

// Asks until the answer is there. One missed poll is not a failed
// transcription, so rate limits and network blips get a few more tries.
async function waitFor(id, count, { every, limit, alive }) {
  const deadline = Date.now() + limit;
  let misses = 0;
  while (Date.now() < deadline) {
    await sleep(every);
    if (!alive()) return null;
    try {
      const data = await call('/result', { id, count });
      if (data.state === 'done') return data;
      misses = 0;
    } catch (error) {
      const passing = !error.status || error.status === 429 || error.status === 503;
      if (!passing || ++misses > 5) throw error;
    }
  }
  throw new Error('等得太久，这次没扒完，请重试。');
}

function save(name, data, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function Transcriber({ statsId }) {
  const [panel, setPanel] = useState('tool');
  const [track, setTrack] = useState(null);       // the visitor's recording: { name, buffer, wave }
  const [start, setStart] = useState(0);          // where the window to transcribe begins
  const [instrument, setInstrument] = useState('guitar');
  const [busy, setBusy] = useState('');           // '', reading, detecting, correcting, deep
  const [progress, setProgress] = useState(0);
  const [waited, setWaited] = useState(0);
  const [error, setError] = useState('');
  const [result, setResult] = useState(exampleResult);
  const [sheet, setSheet] = useState(exampleResult.sheet);
  const [view, setView] = useState('roll');
  const [mix, setMix] = useState('both');
  const [voice, setVoice] = useState(BUILT_IN);   // what the notes are played on
  const [fetching, setFetching] = useState(null); // { loaded, total } while a recorded voice downloads
  const [voiceError, setVoiceError] = useState('');
  const [waiting, setWaiting] = useState(false);  // playback is waiting for that download
  const [pedalOn, setPedalOn] = useState(true);
  const [player, setPlayer] = useState(null);     // { of: 'source' | 'result', stop, time }
  const [dragging, setDragging] = useState(false);
  const input = useRef(null);
  const run = useRef(0);                          // bumps to abandon whatever is in flight
  const sent = useRef(null);                      // the last upload, kept for a deep run
  const job = useRef('');                         // the model run being waited for
  const exampleAudio = useRef(null);
  const playing = useRef(null);
  const asked = useRef(0);                        // bumps when playback is asked for or stopped
  const fetches = useRef(0);                      // the newest voice download is the one shown
  const length = track ? Math.min(MAX_SECONDS, track.buffer.duration - start) : 0;
  const working = busy !== '';

  // Stopping also calls off a playback that is still waiting for its voice.
  const stop = useCallback(() => { asked.current++; setWaiting(false); playing.current?.stop(); playing.current = null; setPlayer(null); }, []);
  useEffect(() => stop, [stop]);
  useEffect(() => {
    try {
      const saved = localStorage.getItem('by-ear-voice');
      if (VOICES.some(v => v.id === saved)) setVoice(saved);
    } catch { /* no storage: the built-in voice */ }
  }, []);
  function listen(of, spec) {
    stop();
    const next = { of, ...play({ ...spec, onEnd: () => { playing.current = null; setPlayer(null); } }) };
    playing.current = next;
    setPlayer(next);
  }
  // A recorded voice with the samples these notes need, downloading them the
  // first time. Null when it could not be had: the built-in voice plays instead.
  async function voiceFor(id, notes) {
    const pitches = [...new Set(notes.map(note => note.pitch))];
    const ready = readyVoice(id, pitches);
    if (ready) return ready;
    const mine = ++fetches.current;
    const newest = () => fetches.current === mine;
    setFetching({ loaded: 0, total: 0 });
    setVoiceError('');
    try { return await loadVoice(id, pitches, (loaded, total) => { if (newest()) setFetching({ loaded, total }); }); }
    catch { if (newest()) setVoiceError('没加载出来，先用合成音'); return null; }
    finally { if (newest()) setFetching(null); }
  }
  async function listenResult(from = 0, { withMix = mix, withVoice = voice, withPedal = pedalOn } = {}) {
    // Safari only lets a tap start sound, so wake the audio clock before any waiting.
    audioContext().resume();
    stop();
    const mine = ++asked.current;
    let buffer = result.source === 'example' ? exampleAudio.current : track?.buffer;
    if (!buffer && result.source === 'example') {
      try { buffer = exampleAudio.current = await decode(await (await fetch(example.audio)).arrayBuffer()); }
      catch { setError('示例录音没加载出来，先听扒出来的音。'); }
    }
    const heard = buffer ? withMix : 'notes';
    // Under the pedal a note rings on after its key is let go.
    const notes = withPedal ? sustained(result.notes, result.pedal) : result.notes;
    let recorded = null;
    if (withVoice !== BUILT_IN && heard !== 'original' && asked.current === mine) {
      setWaiting(true);
      recorded = await voiceFor(withVoice, notes);
    }
    if (asked.current !== mine) return;
    listen('result', { buffer, start: result.start, seconds: result.seconds, notes, mix: heard, from,
      voice: recorded || (result.instrument === 'guitar' ? 'string' : 'tone') });
  }
  function chooseVoice(id) {
    setVoice(id);
    try { localStorage.setItem('by-ear-voice', id); } catch { /* not remembered */ }
    if (player?.of === 'result' || waiting) listenResult(player ? player.time() : 0, { withVoice: id });
    // Fetched as soon as it is picked, so that play starts at once.
    else if (id !== BUILT_IN && result) voiceFor(id, result.notes);
    // Picking the built-in voice drops the notice of a download still on its way.
    else { fetches.current++; setFetching(null); setVoiceError(''); }
  }
  function show(next) {
    stop(); setResult(next); setSheet(next?.sheet || null);
    // A fingered tab is what a deep run on a guitar is for, so open on it.
    if (next?.tab) setView('tab');
  }

  const choose = useCallback(async files => {
    const file = files.find(f => f.type.startsWith('audio/') || f.type.startsWith('video/') || /\.(mp3|m4a|wav|flac|ogg|aac|opus)$/i.test(f.name));
    if (!file || working) { if (!file && files.length) setError('请放一个音频文件。'); return; }
    run.current++;
    stop(); setError(''); setBusy('reading');
    try {
      const buffer = await decodeFile(file);
      setTrack({ name: file.name.replace(/\.[^.]+$/, ''), buffer, wave: peaks(buffer, WAVE_BARS) });
      setStart(0); setResult(null); setSheet(null); sent.current = null;
    } catch (err) { setError(err.message); }
    finally { setBusy(''); }
  }, [working, stop]);

  useEffect(() => {
    const isFiles = event => Array.from(event.dataTransfer?.types || []).includes('Files');
    function over(event) {
      if (!isFiles(event)) return;
      event.preventDefault();
      const accepts = panel === 'tool' && !working;
      event.dataTransfer.dropEffect = accepts ? 'copy' : 'none';
      setDragging(accepts);
    }
    function leave(event) { if (!event.relatedTarget) setDragging(false); }
    function drop(event) {
      setDragging(false);
      if (!isFiles(event)) return;
      event.preventDefault();
      if (panel === 'tool') choose(Array.from(event.dataTransfer.files));
    }
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, [choose, panel, working]);

  // Seconds spent waiting on the model, shown next to how long it usually takes.
  useEffect(() => {
    if (busy !== 'correcting' && busy !== 'deep') return;
    const began = Date.now();
    setWaited(0);
    const timer = setInterval(() => setWaited(Math.round((Date.now() - began) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [busy]);

  // One guarded piece of work. Anything that bumps `run` abandons it: its
  // result is dropped and its errors stay quiet.
  async function work(kind, task) {
    if (working) return;
    const mine = ++run.current;
    const alive = () => run.current === mine;
    stop(); setError(''); setBusy(kind);
    try { await task(alive); }
    catch (err) {
      if (alive()) setError(err instanceof TypeError || err instanceof SyntaxError || err.name === 'TimeoutError' ? '连不上扒谱服务，请稍后重试。' : err.message);
    } finally { if (alive()) setBusy(''); }
  }

  const transcribe = () => work('detecting', async alive => {
    const base = { source: 'upload', name: track.name, instrument, seconds: length, start };
    setProgress(0);
    const { detect, DETECT_SAMPLE_RATE } = await import('./detect.js');
    let rows = await detect(await monoWindow(track.buffer, start, length, DETECT_SAMPLE_RATE), setProgress);
    if (!alive()) return;
    if (!rows.length) throw new Error('没识别到音符。换一段更清楚的独奏试试。');
    if (rows.length > MAX_CANDIDATES) {
      // Keep the notes the detector is surest of, back in time order.
      rows = rows.slice().sort((a, b) => b[3] - a[3]).slice(0, MAX_CANDIDATES).sort((a, b) => a[0] - b[0] || a[2] - b[2]);
    }
    show(draftResult(base, rows));
    if (!api) throw new Error('模型校对还没有接通，下面是本机识别的草稿。');
    setBusy('correcting');
    const audio = await wavDataUrl(await monoWindow(track.buffer, start, length, UPLOAD_SAMPLE_RATE), UPLOAD_SAMPLE_RATE);
    if (!alive()) return;
    const started = await call('', { audio, instrument, notes: rows, mode: 'quick' });
    sent.current = { audio, instrument, rows, base };
    job.current = started.id;
    const answer = await waitFor(started.id, rows.length, { every: 3000, limit: 5 * 60000, alive });
    if (!answer) return;
    job.current = '';
    show(quickResult(base, rows, answer, Boolean(started.deep)));
  });

  const deepen = () => work('deep', async alive => {
    const { audio, rows, base } = sent.current;
    const started = await call('', { audio, instrument: sent.current.instrument, mode: 'deep' });
    job.current = started.id;
    const answer = await waitFor(started.id, 0, { every: 8000, limit: 20 * 60000, alive });
    if (!answer) return;
    job.current = '';
    if (!answer.notes.length) throw new Error('精扒没有得到音符，保留了上面的结果。');
    show(deepResult(base, rows, answer));
  });

  // Giving up also stops the run on the server, so it stops costing.
  function cancel() {
    run.current++;
    setBusy('');
    if (job.current) call('/cancel', { id: job.current }).catch(() => {});
    job.current = '';
  }
  function reset() {
    cancel();
    stop(); setTrack(null); setError(''); sent.current = null;
    setResult(exampleResult); setSheet(exampleResult.sheet); setInstrument('guitar');
  }

  const abc = useMemo(() => result && sheet ? toAbc(result.notes, { ...sheet, instrument: result.instrument }) : '', [result, sheet]);
  const rung = useMemo(() => result?.pedal ? sustained(result.notes, result.pedal) : null, [result]);
  const meter = sheet ? sheet.meter.join('/') : '';
  // Only a result with fingering has a tab of its own to show.
  const shown = view === 'tab' && !result?.tab ? 'roll' : view;
  const count = source => result.notes.filter(note => note.source === source).length;
  let status = '';
  if (busy === 'reading') status = '正在读取录音…';
  if (busy === 'detecting') status = progress > 0 ? `本机识别音符… ${Math.round(progress * 100)}%` : '正在加载识别模型（约 1 MB）…';
  if (busy === 'correcting') status = `模型在听并校对… ${waited} 秒（通常 15–40 秒）`;
  // A piano's deep run also works out the pedal, which took it a few minutes longer.
  const deepTakes = (sent.current?.instrument || result?.instrument) === 'piano' ? '5–10 分钟' : '1–6 分钟';
  if (busy === 'deep') status = `精扒中… 已用 ${clock(waited)}（通常 ${deepTakes}）`;

  return <section lang="zh-CN" className={'wrap ' + styles.page}>
    {dragging && <div className={styles.dropOverlay} aria-hidden="true"><strong>松开即可放入录音</strong></div>}
    <h1 lang="en">By Ear<span>.</span></h1>
    <p className={styles.intro}>放一段 {MAX_SECONDS} 秒以内的吉他或钢琴独奏，扒出每个音：卷帘、五线谱、六线谱和 MIDI。</p>
    {statsId && <ToyStats statsId={statsId} title="By Ear" countVisit viewsLabel="{n} 次访问" className={styles.stats} />}
    <div className={styles.panelTabs} role="tablist" aria-label="扒谱器">
      {[['tool', '扒谱'], ['about', '怎么做到的']].map(([id, label]) => <button key={id} type="button" role="tab" id={id + '-tab'}
        aria-selected={panel === id} aria-controls={id + '-panel'} tabIndex={panel === id ? 0 : -1}
        onClick={() => setPanel(id)} onKeyDown={event => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === 'Home' ? 'tool' : event.key === 'End' ? 'about' : id === 'tool' ? 'about' : 'tool';
          setPanel(next);
          document.getElementById(next + '-tab')?.focus();
        }}>{label}</button>)}
    </div>
    <div id="about-panel" role="tabpanel" aria-labelledby="about-tab" hidden={panel !== 'about'}><About /></div>
    <div id="tool-panel" role="tabpanel" aria-labelledby="tool-tab" hidden={panel !== 'tool'}>
      <section className={styles.source} aria-label="录音">
        <input ref={input} type="file" accept="audio/*,.mp3,.m4a,.wav,.flac,.ogg,.aac,.opus" hidden onChange={event => {
          const files = Array.from(event.target.files);
          event.target.value = '';
          choose(files);
        }} />
        {!track ? <button type="button" className={styles.drop} disabled={working} onClick={() => input.current.click()}>
          <span className={styles.plus} aria-hidden="true">＋</span>
          <strong>{busy === 'reading' ? '正在读取…' : '选择一段录音'}</strong>
          <small>也可以直接拖进来 · MP3 / M4A / WAV</small>
          <small>独奏最准；乐队和人声混在一起的扒不好</small>
        </button> : <div className={styles.take}>
          <div className={styles.row}>
            <h2>{track.name}</h2>
            <span>{clock(start)} – {clock(start + length)} / {clock(track.buffer.duration)}</span>
          </div>
          <svg className={styles.wave} viewBox={`0 0 ${WAVE_BARS} 40`} preserveAspectRatio="none" aria-hidden="true"
            onClick={event => {
              if (working || track.buffer.duration <= MAX_SECONDS) return;
              const box = event.currentTarget.getBoundingClientRect();
              const at = (event.clientX - box.left) / box.width * track.buffer.duration - MAX_SECONDS / 2;
              stop(); setStart(Math.max(0, Math.min(track.buffer.duration - MAX_SECONDS, Math.round(at))));
            }}>
            <rect className={styles.window} x={start / track.buffer.duration * WAVE_BARS} y="0" height="40"
              width={length / track.buffer.duration * WAVE_BARS} />
            {track.wave.map((peak, i) => <rect key={i} className={styles.peak} x={i + 0.15} width="0.7"
              y={20 - Math.max(0.5, peak * 18)} height={Math.max(1, peak * 36)} />)}
          </svg>
          {track.buffer.duration > MAX_SECONDS && <label className={styles.windowPick}>
            <span>一次扒 {MAX_SECONDS} 秒，拖动选从哪里开始</span>
            <input type="range" min="0" max={Math.floor(track.buffer.duration - MAX_SECONDS)} step="1" value={start} disabled={working}
              onChange={event => { stop(); setStart(Number(event.target.value)); }} />
          </label>}
          <div className={styles.tools}>
            <button type="button" onClick={() => player?.of === 'source' ? stop()
              : listen('source', { buffer: track.buffer, start, seconds: length, notes: [], mix: 'original' })}>
              {player?.of === 'source' ? '停止' : '试听这一段'}</button>
            <button type="button" disabled={working} onClick={() => input.current.click()}>换一段录音</button>
            <button type="button" disabled={busy === 'reading' || busy === 'detecting'} onClick={reset}>看示例</button>
          </div>
        </div>}
        <div className={styles.setup}>
          <div className={styles.row}><h2>这是什么乐器</h2></div>
          <div className={styles.modes} role="group" aria-label="乐器">
            {instruments.map(i => <button key={i.key} type="button" disabled={working} aria-pressed={instrument === i.key}
              onClick={() => setInstrument(i.key)}>{i.label}</button>)}
          </div>
          <p className={styles.hint}>音符先在你的浏览器里识别，不上传。点「开始扒谱」后，选中的这段录音和识别到的音符会发给 OpenAI 的模型校对。</p>
          {error && <p role="alert" className={styles.error}>{error}</p>}
          <button type="button" className={styles.action} disabled={!track || working} onClick={transcribe}>
            {status || (track ? '开始扒谱' : '先选一段录音')}
          </button>
          {(busy === 'correcting' || busy === 'deep') && <button type="button" className={styles.cancel} onClick={cancel}>不等了</button>}
        </div>
      </section>

      <section className={styles.result} aria-live="polite" aria-busy={working}>
        {!result ? <p className={styles.empty}>选好乐器，点「开始扒谱」。扒出来的音会出现在这里。</p> : <>
          <div className={styles.resultHead}>
            <span className={styles.badge} data-stage={result.stage}>{result.source === 'example' ? '示例' : STAGES[result.stage]}</span>
            <h2>{result.name}</h2>
            <span className={styles.tally}>{result.notes.length} 个音
              {result.stage === 'quick' && <> · 去掉 {result.ghosts.length} · 改音高 {count('repitched')} · 补 {count('added')}</>}
              {result.tab && <> · {result.tab.capo ? `变调夹 ${result.tab.capo} 品` : '无变调夹'}</>}
              {result.pedal && <> · 踏板 {result.pedal.length} 次</>}</span>
          </div>
          {result.summary && <p className={styles.summary}>{result.summary}</p>}
          <div className={styles.bar}>
            <div className={styles.transport}>
              <button type="button" className={styles.playButton} onClick={() => player?.of === 'result' || waiting ? stop() : listenResult()}>
                {waiting ? '■ 取消' : player?.of === 'result' ? '■ 停止' : '▶ 播放'}</button>
              <div className={styles.modes} role="group" aria-label="听什么">
                {MIXES.map(([key, label]) => <button key={key} type="button" aria-pressed={mix === key} onClick={() => {
                  setMix(key);
                  if (player?.of === 'result') listenResult(player.time(), { withMix: key });
                }}>{label}</button>)}
              </div>
              {result.pedal && <div className={styles.modes} role="group" aria-label="踏板">
                <button type="button" aria-pressed={pedalOn} title="踩着踏板时，松开的键继续响" onClick={() => {
                  setPedalOn(!pedalOn);
                  if (player?.of === 'result') listenResult(player.time(), { withPedal: !pedalOn });
                }}>踏板</button>
              </div>}
              <label className={styles.voice}>音色<select value={voice} onChange={event => chooseVoice(event.target.value)}>
                {VOICES.map(v => <option key={v.id} value={v.id}>{v.label}</option>)}</select>
                {fetching ? <span role="status">{fetching.total ? `下载采样 ${fetching.loaded}/${fetching.total}` : '下载采样…'}</span>
                  : voiceError && <span role="alert" className={styles.voiceError}>{voiceError}</span>}</label>
            </div>
            <div className={styles.sheet}>
              <label>速度<input type="number" min="30" max="300" step="0.1" value={sheet.tempo}
                onChange={event => setSheet({ ...sheet, tempo: Math.max(30, Math.min(300, Math.round(Number(event.target.value) * 10) / 10 || 30)) })} /></label>
              <button type="button" title="速度减半" disabled={sheet.tempo < 60} onClick={() => setSheet({ ...sheet, tempo: Math.round(sheet.tempo * 5) / 10 })}>÷2</button>
              <button type="button" title="速度加倍" disabled={sheet.tempo > 150} onClick={() => setSheet({ ...sheet, tempo: sheet.tempo * 2 })}>×2</button>
              <label>拍号<select value={meter} onChange={event => setSheet({ ...sheet, meter: event.target.value.split('/').map(Number) })}>
                {[...new Set([...METERS, meter])].map(m => <option key={m}>{m}</option>)}</select></label>
              <label>调<select value={sheet.key.tonic} onChange={event => setSheet({ ...sheet, key: { ...sheet.key, tonic: event.target.value } })}>
                {TONICS.map(t => <option key={t}>{t}</option>)}</select></label>
              <select aria-label="大调或小调" value={sheet.key.minor ? 'minor' : 'major'}
                onChange={event => setSheet({ ...sheet, key: { ...sheet.key, minor: event.target.value === 'minor' } })}>
                <option value="major">大调</option><option value="minor">小调</option></select>
            </div>
          </div>
          <div className={styles.views} role="group" aria-label="怎么看">
            <button type="button" aria-pressed={shown === 'roll'} onClick={() => setView('roll')}>卷帘</button>
            {result.tab && <button type="button" aria-pressed={shown === 'tab'} onClick={() => setView('tab')}>六线谱</button>}
            <button type="button" aria-pressed={shown === 'score'} onClick={() => setView('score')}>{result.instrument === 'guitar' && !result.tab ? '五线谱 + 六线谱' : '五线谱'}</button>
          </div>
          {shown === 'roll' ? <>
            <PianoRoll notes={result.notes} ghosts={result.ghosts} seconds={result.seconds} pedal={result.pedal} rung={pedalOn ? rung : null}
              player={player?.of === 'result' ? player : null} onSeek={time => listenResult(time)} />
            <ul className={styles.legend}>
              <li><i className={styles.kept} />{result.stage === 'quick' ? '本机识别、模型保留' : '音符'}</li>
              {result.stage === 'quick' && <>
                <li><i className={styles.repitched} />模型改了音高</li>
                <li><i className={styles.added} />模型补的</li>
                <li><i className={styles.ghost} />模型去掉的</li>
              </>}
              {result.pedal && <li><i className={styles.pedalKey} />踏板踩着{pedalOn && '，浅色是音在踏板下多响的部分'}</li>}
              <li className={styles.tip}>点卷帘从那里开始听</li>
            </ul>
          </> : shown === 'tab' ? <Tab notes={result.notes} sheet={sheet} tab={result.tab}
            player={player?.of === 'result' ? player : null} onSeek={time => listenResult(time)} />
            // Without the model's fingering, the engraver places the tab itself: lowest fret, no capo.
            : <Score abc={abc} guitar={result.instrument === 'guitar' && !result.tab} />}
          <div className={styles.footer}>
            <button type="button" onClick={() => save(result.name + '.mid', toMidi(result.notes, { tempo: sheet.tempo, instrument: result.instrument, pedal: result.pedal || [] }), 'audio/midi')}>下载 MIDI</button>
            <button type="button" onClick={() => save(result.name + '.abc', abc, 'text/plain')}>下载 ABC 谱</button>
            {result.source === 'example' && <span className={styles.credit}>示例录音来自 <a href="https://guitarset.weebly.com/" rel="noopener">GuitarSet</a>（CC BY 4.0）</span>}
          </div>
          {result.stage === 'quick' && result.deep && sent.current && <div className={styles.deep}>
            <div><strong>还不够准？试试精扒</strong>
              <p>模型会在沙盒里自己写分析代码，从录音重新扒一遍。测下来准得多，但要等 {deepTakes}，每天名额很少。
                {result.instrument === 'guitar' && '吉他还会判断调弦和变调夹，标出每个音在哪根弦、第几品。'}
                {result.instrument === 'piano' && '钢琴还会扒出延音踏板，试听和 MIDI 里都带上。'}</p></div>
            <button type="button" disabled={working} onClick={deepen}>{busy === 'deep' ? '精扒中…' : '精扒这一段'}</button>
          </div>}
        </>}
      </section>
    </div>
  </section>;
}
