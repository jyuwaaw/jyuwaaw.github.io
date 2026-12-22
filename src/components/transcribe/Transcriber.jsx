import { useCallback, useEffect, useRef, useState } from 'react';
import {
  MAX_CANDIDATES, MAX_SECONDS, UPLOAD_SAMPLE_RATE, applyCorrections, candidateNotes, instruments,
} from '@/lib/transcribe.mjs';
import { ACCEPT, kindOf, takeAdvice, takeGain } from '@/lib/transcribe-input.mjs';
import { LIBRARY_PATH } from '@/lib/transcribe-library.mjs';
import { pianoRoute, pianoStaysHere } from '@/lib/transcribe-piano-route.mjs';
import { audioContext, decode, decodeFile, monoWindow, peaks, play, wavDataUrl } from './audio.js';
import About from './About.jsx';
import Recorder from './Recorder.jsx';
import ResultView from './ResultView.jsx';
import ToyStats, { likeLabelZh } from '../ToyStats.jsx';
import { example } from './example.js';
import styles from './transcribe.module.css';

// The transcriber shares the home-screen Worker: same host, its own routes.
const reviewUrl = import.meta.env.PUBLIC_HOMESCREEN_API_URL;
const api = reviewUrl ? reviewUrl.replace(/\/review\/?$/, '') + '/transcribe' : '';

const STAGES = { draft: '本机草稿', quick: '模型校对过', deep: '精扒', piano: '钢琴模型' };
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
// What the piano model found, where the browser can run it: the notes and the
// pedal, with nothing uploaded. A score also needs the tempo, the meter and
// the key, and those are a guess until the visitor sets them or asks the
// model that listens (`answer`). `deep` is whether a deep run is on offer after that.
function pianoResult(base, { rows, pedal }, answer, deep = false) {
  return { ...base, stage: 'piano', rows, notes: candidateNotes(rows), ghosts: [], summary: '', deep, named: Boolean(answer), pedal: pedal.length ? pedal : null,
    sheet: answer ? sheetOf(answer) : { tempo: 100, meter: [4, 4], key: { tonic: 'C', minor: false }, downbeat: rows[0][0] } };
}
// The rows a request may carry: when there are too many, the ones the detector is surest of, back in time order.
const strongest = rows => rows.length <= MAX_CANDIDATES ? rows
  : rows.slice().sort((a, b) => b[3] - a[3]).slice(0, MAX_CANDIDATES).sort((a, b) => a[0] - b[0] || a[2] - b[2]);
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

// Starts a run on the server. Null when the visitor gave up while the request
// was on its way: the run it started is stopped there, or it would go on
// costing with nobody waiting for it.
async function begin(body, alive) {
  const started = await call('', body);
  if (alive()) return started;
  call('/cancel', { id: started.id }).catch(() => {});
  return null;
}

// Asks until the answer is there, or gives null once the visitor has given up.
// One missed poll is not a failed transcription, so rate limits and network
// blips get a few more tries.
async function waitFor(id, count, { every, limit, alive }) {
  const deadline = Date.now() + limit;
  let misses = 0;
  while (Date.now() < deadline) {
    await sleep(every);
    if (!alive()) return null;
    try {
      const data = await call('/result', { id, count });
      // An answer that arrives after giving up is not shown.
      if (!alive()) return null;
      if (data.state === 'done') return data;
      misses = 0;
    } catch (error) {
      if (!alive()) return null;
      const passing = !error.status || error.status === 429 || error.status === 503;
      if (!passing || ++misses > 5) throw error;
    }
  }
  throw new Error('等得太久，这次没扒完，请重试。');
}

export default function Transcriber({ statsId }) {
  const [panel, setPanel] = useState('tool');
  const [track, setTrack] = useState(null);       // the visitor's recording: { name, buffer, wave }, `live` when it came from the microphone
  const [start, setStart] = useState(0);          // where the window to transcribe begins
  const [instrument, setInstrument] = useState('guitar');
  const [busy, setBusy] = useState('');           // '', reading, recording, detecting, correcting, deep
  const [progress, setProgress] = useState(0);
  const [step, setStep] = useState('');           // what the piano model is doing: look (whether it can run here), download, start, notes
  const [local, setLocal] = useState(false);      // a piano is transcribed by the piano model here, with nothing uploaded
  const [waited, setWaited] = useState(0);
  const [error, setError] = useState('');
  const [advice, setAdvice] = useState('');       // what to do better next time, about a take just recorded
  const [result, setResult] = useState(exampleResult);
  const [auditioning, setAuditioning] = useState(false);  // the chosen window is playing
  const [dragging, setDragging] = useState(false);
  const input = useRef(null);
  const run = useRef(0);                          // bumps to abandon whatever is in flight
  const sent = useRef(null);                      // the last upload, kept for a deep run
  const heard = useRef(null);                     // what the piano model found, kept for the model that names tempo, meter and key
  const pianoFailed = useRef(false);              // the piano model did not run here, so it is not tried again
  const asked = useRef(0);                        // bumps with each question whether the piano model can run here; the newest answer counts
  const job = useRef('');                         // the model run being waited for
  const exampleAudio = useRef(null);
  const playing = useRef(null);
  const view = useRef(null);                      // the result on show, to stop its playback
  const length = track ? Math.min(MAX_SECONDS, track.buffer.duration - start) : 0;
  const working = busy !== '';

  const quiet = useCallback(() => { playing.current?.stop(); playing.current = null; setAuditioning(false); }, []);
  // Everything that sounds: the window being auditioned and the result.
  const stop = useCallback(() => { quiet(); view.current?.stop(); }, [quiet]);
  useEffect(() => stop, [stop]);
  function audition() {
    stop();
    playing.current = play({ buffer: track.buffer, start, seconds: length, notes: [], mix: 'original', onEnd: () => { playing.current = null; setAuditioning(false); } });
    setAuditioning(true);
  }
  // The recording a result's notes came from, to hear next to them. The example's is fetched the first time.
  const recording = useCallback(async () => {
    if (result?.source !== 'example') return track?.buffer || null;
    if (!exampleAudio.current) {
      try { exampleAudio.current = await decode(await (await fetch(example.audio)).arrayBuffer()); }
      catch { setError('示例录音没加载出来，先听扒出来的音。'); }
    }
    return exampleAudio.current;
  }, [result, track]);
  function show(next) { stop(); setResult(next); }

  const choose = useCallback(async files => {
    const file = files.find(kindOf);
    if (!file || working) { if (!file && files.length) setError('请放一个有声音的文件：录音、视频或录屏。'); return; }
    run.current++;
    stop(); setError(''); setBusy('reading');
    try {
      const buffer = await decodeFile(file);
      setTrack({ name: file.name.replace(/\.[^.]+$/, ''), buffer, wave: peaks(buffer, WAVE_BARS) });
      setStart(0); setResult(null); setAdvice(''); sent.current = null; heard.current = null;
    } catch (err) { setError(err.message); }
    finally { setBusy(''); }
  }, [working, stop]);

  // A take from the microphone becomes the recording, the same as a chosen file.
  function recordTake() {
    if (working) return;
    run.current++;
    // Inside the click: Safari only lets sound start from one.
    audioContext().resume();
    stop(); setError(''); setBusy('recording');
  }
  function keepTake(buffer) {
    setBusy('');
    if (buffer.duration < 1) { setError('录音太短了，至少要 1 秒。'); return; }
    // Judged as it came in, then brought up to a normal level if it was quiet.
    const samples = buffer.getChannelData(0).slice();
    const said = takeAdvice(samples);
    const gain = takeGain(samples);
    if (gain > 1) buffer.copyToChannel(samples.map(sample => sample * gain), 0);
    const now = new Date();
    const name = `麦克风录音 ${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')}`;
    setTrack({ name, buffer, wave: peaks(buffer, WAVE_BARS), live: true });
    setStart(0); setResult(null); setAdvice(said); sent.current = null; heard.current = null;
  }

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

  // Whether a piano is transcribed by the piano model in this browser. The
  // page says what leaves the device before anything is started, so it has to know.
  useEffect(() => {
    if (instrument !== 'piano' || pianoFailed.current) { setLocal(false); return; }
    let current = true;
    const mine = ++asked.current;
    // The answer can come late. It does not put the notice back after a click has run the model and
    // seen it fail, and it gives way to the answer a click has had since.
    import('./piano.js').then(piano => piano.pianoProvider()).then(provider => {
      if (current && asked.current === mine) setLocal(pianoStaysHere({ provider, failed: pianoFailed.current }));
    }, () => {});
    return () => { current = false; };
  }, [instrument]);

  // A piano's notes and pedal from the piano model, or null where this browser
  // does not get it. Where it should have run and did not, nothing is sent
  // anywhere in its place: the page was saying that nothing would be, so it
  // says what happened and leaves the other way to a second click. `local` is
  // what the visitor was reading when they clicked, and pianoRoute holds to it
  // whatever the browser answers now and whatever happened before.
  async function pianoModel() {
    let found = null;
    try {
      setStep('look');
      // From the click on, the notice changes only by what this click finds out: an answer to an
      // earlier question that is still on its way is dropped, and one that has just arrived is undone.
      asked.current++;
      setLocal(local);
      // After a failure the model is not asked for again, so the other way does not wait on code that may not have loaded.
      if (pianoFailed.current) {
        if (pianoRoute({ provider: null, promised: local, failed: true }) === 'detector') return null;
      } else {
        const { PIANO_SAMPLE_RATE, pianoNotes, pianoProvider } = await import('./piano.js');
        const provider = await pianoProvider();
        const route = pianoRoute({ provider, promised: local });
        if (route === 'detector') { setLocal(false); return null; }
        if (route === 'model') {
          setLocal(true);
          setStep('download');
          found = await pianoNotes(await monoWindow(track.buffer, start, length, PIANO_SAMPLE_RATE), length, provider,
            (stage, done) => { setStep(stage); setProgress(done); });
        }
      }
    } catch (error) {
      console.warn('The piano model did not run.', error);
    } finally { setStep(''); setProgress(0); }
    if (found?.rows.length) return found;
    pianoFailed.current = true;
    setLocal(false);
    throw new Error((found ? '钢琴模型没识别到音符。' : '钢琴模型这次没能跑起来。')
      + '再点一次「开始扒谱」会改用通用的办法：本机先找音，再把这段录音发给 OpenAI 的模型校对。');
  }

  const transcribe = () => work('detecting', async alive => {
    const base = { source: 'upload', name: track.name, instrument, seconds: length, start };
    setProgress(0);
    const piano = instrument === 'piano' ? await pianoModel() : null;
    if (!alive()) return;
    if (piano) {
      // Nothing more unless it is asked for: the model that listens is the visitor's choice here.
      heard.current = { base, piano, buffer: track.buffer };
      show(pianoResult(base, piano));
      return;
    }
    const { detect, DETECT_SAMPLE_RATE } = await import('./detect.js');
    const rows = strongest(await detect(await monoWindow(track.buffer, start, length, DETECT_SAMPLE_RATE), setProgress));
    if (!alive()) return;
    if (!rows.length) throw new Error('没识别到音符。换一段更清楚的独奏试试。');
    show(draftResult(base, rows));
    if (!api) throw new Error('模型校对还没有接通，下面是本机识别的草稿。');
    setBusy('correcting');
    const audio = await wavDataUrl(await monoWindow(track.buffer, start, length, UPLOAD_SAMPLE_RATE), UPLOAD_SAMPLE_RATE);
    if (!alive()) return;
    const started = await begin({ audio, instrument, notes: rows, mode: 'quick' }, alive);
    if (!started) return;
    sent.current = { audio, instrument, rows, base };
    job.current = started.id;
    const answer = await waitFor(started.id, rows.length, { every: 3000, limit: 5 * 60000, alive });
    if (!answer) return;
    job.current = '';
    show(quickResult(base, rows, answer, Boolean(started.deep)));
  });

  // The step a visitor may add to the piano model's result: the model that
  // listens hears the window and names the tempo, the meter and the key. It is
  // one quick run of the day's. The notes stay the piano model's, whatever it says about them.
  const nameSheet = () => work('correcting', async alive => {
    const { base, piano, buffer } = heard.current;
    const audio = await wavDataUrl(await monoWindow(buffer, base.start, base.seconds, UPLOAD_SAMPLE_RATE), UPLOAD_SAMPLE_RATE);
    if (!alive()) return;
    const rows = strongest(piano.rows);
    const started = await begin({ audio, instrument: base.instrument, notes: rows, mode: 'quick' }, alive);
    if (!started) return;
    sent.current = { audio, instrument: base.instrument, rows, base };
    job.current = started.id;
    const answer = await waitFor(started.id, rows.length, { every: 3000, limit: 5 * 60000, alive });
    if (!answer) return;
    job.current = '';
    show(pianoResult(base, piano, answer, Boolean(started.deep)));
  });

  const deepen = () => work('deep', async alive => {
    const { audio, rows, base } = sent.current;
    const started = await begin({ audio, instrument: sent.current.instrument, mode: 'deep' }, alive);
    if (!started) return;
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
    stop(); setTrack(null); setError(''); setAdvice(''); sent.current = null; heard.current = null;
    setResult(exampleResult); setInstrument('guitar');
  }

  let status = '';
  if (busy === 'reading') status = '正在读取录音…';
  if (busy === 'recording') status = '正在录音…';
  const percent = Math.round(progress * 100);
  if (busy === 'detecting') {
    status = step === 'look' ? '正在准备…'
      : step === 'download' ? `正在下载钢琴模型（几十 MB，只有第一次慢）… ${percent}%`
      : step === 'start' ? '正在启动钢琴模型…'
      : step === 'notes' ? `钢琴模型在本机识别音符… ${percent}%`
      : progress > 0 ? `本机识别音符… ${percent}%` : '正在加载识别模型（约 1 MB）…';
  }
  if (busy === 'correcting') status = result?.stage === 'piano' ? `正在识别速度、拍号和调… ${waited} 秒（通常 15–40 秒）` : `模型在听并校对… ${waited} 秒（通常 15–40 秒）`;
  // A piano's deep run also works out the pedal, which took it a few minutes longer.
  const deepTakes = (sent.current?.instrument || result?.instrument) === 'piano' ? '5–10 分钟' : '1–6 分钟';
  if (busy === 'deep') status = `精扒中… 已用 ${clock(waited)}（通常 ${deepTakes}）`;

  return <section lang="zh-Hans" className={'wrap ' + styles.page}>
    {dragging && <div className={styles.dropOverlay} aria-hidden="true"><strong>松开即可放入</strong></div>}
    <h1>听音扒谱<span>.</span><small lang="en">Note for Note</small></h1>
    <p className={styles.intro}>放一段吉他或钢琴独奏：录音、视频、录屏都行，也可以现场录。每次扒其中 {MAX_SECONDS} 秒，扒出每个音：卷帘、五线谱、六线谱和 MIDI。</p>
    {statsId && <ToyStats statsId={statsId} title="听音扒谱" countVisit viewsLabel="{n} 次访问" likeLabel={likeLabelZh('听音扒谱')} className={styles.stats} />}
    <div className={styles.panelBar}><div className={styles.panelTabs} role="tablist" aria-label="听音扒谱">
      {[['tool', '扒谱'], ['about', '说明']].map(([id, label]) => <button key={id} type="button" role="tab" id={id + '-tab'}
        aria-selected={panel === id} aria-controls={id + '-panel'} tabIndex={panel === id ? 0 : -1}
        onClick={() => setPanel(id)} onKeyDown={event => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === 'Home' ? 'tool' : event.key === 'End' ? 'about' : id === 'tool' ? 'about' : 'tool';
          setPanel(next);
          document.getElementById(next + '-tab')?.focus();
        }}>{label}</button>)}
    </div><a className={styles.libraryLink} href={LIBRARY_PATH + '/'}>谱子库 →</a></div>
    <div id="about-panel" role="tabpanel" aria-labelledby="about-tab" hidden={panel !== 'about'}><About /></div>
    <div id="tool-panel" role="tabpanel" aria-labelledby="tool-tab" hidden={panel !== 'tool'}>
      <section className={styles.source} aria-label="录音">
        <input ref={input} type="file" accept={ACCEPT} hidden onChange={event => {
          const files = Array.from(event.target.files);
          event.target.value = '';
          choose(files);
        }} />
        {busy === 'recording' ? <Recorder onTake={keepTake} onCancel={() => setBusy('')}
          onFail={message => { setBusy(''); setError(message); }} />
        : !track ? <div className={styles.pick}>
          <button type="button" className={styles.drop} disabled={working} onClick={() => input.current.click()}>
            <span className={styles.plus} aria-hidden="true">＋</span>
            <strong>{busy === 'reading' ? '正在读取…' : '选一个文件'}</strong>
            <small>录音、视频、录屏都行，也可以直接拖进来</small>
            <small>视频只取声音 · 独奏最准，乐队和人声混在一起的扒不好</small>
          </button>
          <button type="button" className={styles.mic} disabled={working} onClick={recordTake}>
            <span className={styles.dot} aria-hidden="true" />用麦克风现场录一段
          </button>
        </div> : <div className={styles.take}>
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
            <button type="button" onClick={() => auditioning ? stop() : audition()}>{auditioning ? '停止' : '试听这一段'}</button>
            <button type="button" disabled={working} onClick={() => input.current.click()}>换一个文件</button>
            <button type="button" disabled={working} onClick={recordTake}>{track.live ? '重录' : '现场录'}</button>
            <button type="button" disabled={busy === 'reading' || busy === 'detecting'} onClick={reset}>看示例</button>
          </div>
          {advice && <p className={styles.advice}>{advice}</p>}
        </div>}
        <div className={styles.setup}>
          <div className={styles.row}><h2>这是什么乐器</h2></div>
          <div className={styles.modes} role="group" aria-label="乐器">
            {instruments.map(i => <button key={i.key} type="button" disabled={working} aria-pressed={instrument === i.key}
              onClick={() => setInstrument(i.key)}>{i.label}</button>)}
          </div>
          <p className={styles.hint}>{instrument === 'piano' && local
            ? '钢琴的音符和踏板直接在你的浏览器里扒，不上传录音，也不限次数。扒完后如果想自动识别速度和调，或者精扒，那时才会把这段录音发给 OpenAI。'
            : '音符先在你的浏览器里识别，不上传。点「开始扒谱」后，选中的这段录音和识别到的音符会发给 OpenAI 的模型校对。'}</p>
          {error && <p role="alert" className={styles.error}>{error}</p>}
          <button type="button" className={styles.action} disabled={!track || working} onClick={transcribe}>
            {status || (track ? '开始扒谱' : '先放一段录音')}
          </button>
          {(busy === 'correcting' || busy === 'deep') && <button type="button" className={styles.cancel} onClick={cancel}>不等了</button>}
        </div>
      </section>

      <section className={styles.result} aria-live="polite" aria-busy={working}>
        {!result ? <p className={styles.empty}>选好乐器，点「开始扒谱」。扒出来的音会出现在这里。</p>
          : <ResultView ref={view} result={result} badge={result.source === 'example' ? '示例' : STAGES[result.stage]} recording={recording} onPlay={quiet}
            credit={result.source === 'example' && <span className={styles.credit}>示例录音来自 <a href="https://guitarset.weebly.com/" rel="noopener">GuitarSet</a>（CC BY 4.0）</span>}>
            {result.stage === 'quick' && result.deep && sent.current && <div className={styles.deep}>
              <div><strong>还不够准？试试精扒</strong>
                <p>模型会在沙盒里自己写分析代码，从录音重新扒一遍。测下来准得多，但要等 {deepTakes}，每天名额很少。
                  {result.instrument === 'guitar' && '吉他还会判断调弦和变调夹，标出每个音在哪根弦、第几品。'}
                  {result.instrument === 'piano' && '钢琴还会扒出延音踏板，试听和 MIDI 里都带上。'}</p></div>
              <button type="button" disabled={working} onClick={deepen}>{busy === 'deep' ? '精扒中…' : '精扒这一段'}</button>
            </div>}
            {result.stage === 'piano' && !result.named && heard.current && api && <div className={styles.deep}>
              <div><strong>五线谱还差速度、拍号和调</strong>
                <p>音符和踏板已经扒好，卷帘、试听和 MIDI 现在就能用。五线谱暂时按默认的速度 100、4/4 拍、C 调排：你可以在上面直接改，也可以点「自动识别」，GPT-6.3 Astra 会听一遍这段录音，大约 20 秒。这一步会把录音发给 OpenAI，每人每天次数有限。</p></div>
              <button type="button" disabled={working} onClick={nameSheet}>{busy === 'correcting' ? '识别中…' : '自动识别'}</button>
            </div>}
            {result.stage === 'piano' && result.named && result.deep && sent.current && <div className={styles.deep}>
              <div><strong>听着不对？试试精扒</strong>
                <p>GPT-6.3 Astra 会在沙盒里自己写分析代码，从录音重新扒出音符和踏板，换掉上面的结果。要等 {deepTakes}，每天名额很少。在我们测试的钢琴录音上，它不如上面这个结果准，所以只建议在明显扒错的时候用。</p></div>
              <button type="button" disabled={working} onClick={deepen}>{busy === 'deep' ? '精扒中…' : '精扒这一段'}</button>
            </div>}
          </ResultView>}
      </section>
    </div>
  </section>;
}
