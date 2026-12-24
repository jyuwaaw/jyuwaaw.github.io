import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  MAX_CANDIDATES, MAX_SECONDS, UPLOAD_SAMPLE_RATE, applyCorrections, candidateNotes, instruments,
} from '@/lib/transcribe.mjs';
import { ACCEPT, kindOf, takeAdvice, takeGain } from '@/lib/transcribe-input.mjs';
import { LIBRARY_PATH, pieces } from '@/lib/transcribe-library.mjs';
import { pianoRoute, pianoStaysHere } from '@/lib/transcribe-piano-route.mjs';
import { PIECE_MAX_SECONDS, pieceData, pieceSheet, pieceWindow } from '@/lib/transcribe-piece.mjs';
import { SONG_MAX_SECONDS, SONG_MIN_SECONDS, SONG_SAMPLE_RATE } from '@/lib/transcribe-song.mjs';
import { audioContext, decode, decodeFile, monoWindow, peaks, play, wavBlob, wavDataUrl } from './audio.js';
import { PENDING, dropSong, listSongs, loadSong, saveSong } from './song-store.js';
import { SONG_PLAYS, SONG_STOP } from './song-events.js';
import About from './About.jsx';
import Recorder from './Recorder.jsx';
import ResultView from './ResultView.jsx';
import ToyStats, { likeLabelZh } from '../ToyStats.jsx';
import { example } from './example.js';
import styles from './transcribe.module.css';
import look from './song.module.css';

// The song view and its editor are fetched when a song is opened: most visitors never open one.
const SongView = lazy(() => import('./SongView.jsx'));

// The transcriber shares the home-screen Worker: same host, its own routes.
const reviewUrl = import.meta.env.PUBLIC_HOMESCREEN_API_URL;
const api = reviewUrl ? reviewUrl.replace(/\/review\/?$/, '') + '/transcribe' : '';

// Whole songs. Transcribing one is for those who opened a link with a key in it (/transcribe/?k=<key>): a run
// costs dollars, so the page does not offer it to everybody. The key is then kept in the browser. The songs a visitor has had transcribed are
// kept in their browser. The songs already transcribed are shown to everybody (SONGS below).
// A link cannot be pasted: a page may not fetch another site's video, so the way in is a screen recording.
const ONLINE = '曲子在 YouTube 或 B 站上？用手机或平板边播放边录屏，把带声音的录屏放进来就行。';
// Whole songs that are shown to everybody: the notes, chords and sections, never the recording.
const SONGS = '/transcribe/songs/';
// The dev server also has the same songs with their recordings, in a folder that is never committed.
const LOCAL_SONGS = import.meta.env.DEV ? '/transcribe/songs.local/' : '';
const SONG_NAME = /^[a-z0-9-]+$/;
const SONG_WAIT = 60 * 60000;   // how long a run is waited for in one sitting, from its start
const SONG_KEPT = 30 * 86400000;   // how long OpenAI keeps a stored run: until then a visit asks for it again
const KEY_KEPT = 'note-for-note-song-key';   // where this browser keeps the key a link brought
const keptKey = () => { try { return localStorage.getItem(KEY_KEPT) || ''; } catch { return ''; } };
// The stored response of a run is deleted at OpenAI once nobody needs it. If this fails it expires by itself.
const forget = id => call('/song/forget', { id }).catch(() => {});
// The wait that is kept is one record: it is dropped only by the run it is for, never under a newer one.
const dropWait = async id => { const kept = await loadSong(PENDING).catch(() => null); if (kept?.job?.id === id) await dropSong(PENDING).catch(() => {}); };
const SONGS_HERE = 'note-for-note-songs';   // set once this browser has kept a song or a wait, so that a visit knows to look
const songsHere = () => { try { return Boolean(localStorage.getItem(SONGS_HERE)); } catch { return false; } };
const songName = run => 'my-' + run.started.toString(36);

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
async function waitFor(id, count, { every, limit, alive, patient = false, soon = false, ask = () => call('/result', { id, count }) }) {
  const deadline = Date.now() + limit;
  let misses = 0, first = soon;
  while (Date.now() < deadline) {
    // `soon`: a run picked up again may long be finished, so the first question does not wait.
    await sleep(first ? 300 : every); first = false;
    if (!alive()) return null;
    try {
      const data = await ask();
      // An answer that arrives after giving up is not shown.
      if (!alive()) return null;
      if (data.state === 'done') return data;
      misses = 0;
    } catch (error) {
      if (!alive()) return null;
      const passing = !error.status || error.status === 429 || error.status === 503;
      // `patient`: a run already paid for is asked after until its deadline, however long the network stays away.
      if (!passing || (!patient && ++misses > 5)) throw error;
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
  const [demos, setDemos] = useState(null);       // the examples there are to open; [] when this machine has none
  const [song, setSong] = useState(null);         // the whole song on show
  const [songKey, setSongKey] = useState('');     // the key the link carried
  const [listFailed, setListFailed] = useState(false);   // the list of songs could not be fetched
  const [listAsked, setListAsked] = useState(0);          // counts the asking again
  const [songOpen, setSongOpen] = useState(false); // the Worker took that key: whole songs can be started here
  const [mine, setMine] = useState([]);           // the songs this browser has had transcribed
  const shownAudio = useRef('');                  // the blob address of the recording on show, to let it go
  const waitFrom = useRef(0);                     // when the run being waited for began, if that was before now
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
  const piece = useRef(null);                     // the whole piano piece on show, as the piano model found it
  const pieceRun = useRef(null);                  // what stops the piano model while it hears a whole piece
  const [pieceRunning, setPieceRunning] = useState(false);
  const opening = useRef(0);                      // counts the songs asked for, so that the last one asked for is the one shown
  const shelf = useRef(null);                     // where results appear, to scroll a song into view
  const length = track ? Math.min(MAX_SECONDS, track.buffer.duration - start) : 0;
  const working = busy !== '';

  const quiet = useCallback(() => { playing.current?.stop(); playing.current = null; setAuditioning(false); }, []);
  // Everything that sounds: the window being auditioned, the result, and a song or piece on show (which
  // has its own player and hears of it by an event).
  const stop = useCallback(() => { quiet(); view.current?.stop(); window.dispatchEvent(new Event(SONG_STOP)); }, [quiet]);
  useEffect(() => stop, [stop]);
  useEffect(() => { window.addEventListener(SONG_PLAYS, quiet); return () => window.removeEventListener(SONG_PLAYS, quiet); }, [quiet]);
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
  // A short result takes the place of a whole piano piece that was on show: both live under the piano.
  function show(next) { stop(); setResult(next); setSong(now => now?.own && now.kind === 'piano' ? null : now); }
  // The list of songs already transcribed is asked for the first time that choice is made. On the dev
  // server a song that is also there with its recording is listed once, as that one.
  useEffect(() => {
    if (instrument !== 'song' || demos) return;
    let current = true;
    const list = base => fetch(base + 'index.json').then(response => { if (!response.ok) throw new Error('no list'); return response.json(); })
      .then(found => (Array.isArray(found) ? found : []));
    // The dev server's own folder may well not be there; the published list has to be.
    Promise.all([LOCAL_SONGS ? list(LOCAL_SONGS).catch(() => []) : [], list(SONGS)]).then(([local, shown]) => {
      if (current) { setDemos([...local, ...shown.filter(d => !local.some(l => l.key === d.key))]); setListFailed(false); }
    }, () => { if (current) setListFailed(true); });
    return () => { current = false; };
  }, [instrument, demos, listAsked]);
  // A link can open a song directly: /transcribe/?song=<key>, or ?song alone for the list.
  // And a link with a key opens whole songs: the Worker says whether the key is one of its own. The key
  // leaves the address at once and is kept in this browser, so that an address copied to show somebody
  // a song does not hand them the key, and the next visit needs no link.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search), wanted = params.get('song'), given = params.get('k') || '';
    const key = given || keptKey();
    if (given) { const url = new URL(window.location.href); url.searchParams.delete('k'); window.history.replaceState(null, '', url); }
    // Songs kept here stay reachable with no key at all: a key that was withdrawn does not lock them away.
    if (!key && !songsHere() && wanted === null) return;
    // The link, or the address of a song, opens the songs; a key from an earlier visit only offers them.
    // A song kept here says itself where it belongs (openSong): a piano piece under the piano.
    if (given || (wanted !== null && !wanted.startsWith('my-'))) setInstrument('song');
    listSongs().then(setMine, () => {});
    if (wanted) openSong(wanted);
    // A run that was being waited for when the page was closed is asked after again, however long ago that
    // was: it is kept at OpenAI until it is collected, and collecting it needs no key. Only one older than
    // OpenAI keeps it is let go.
    if (api) loadSong(PENDING).then(pending => {
      if (pending?.job && Date.now() - pending.job.started < SONG_KEPT) { setInstrument('song'); resumeSong(pending); }
      else if (pending) { dropSong(PENDING).catch(() => {}); if (pending.job?.id) forget(pending.job.id); }
    }, () => {});
    if (!key) return;
    setSongKey(key);
    if (!api) { if (given) setError('整首歌扒谱还没有接通。'); return; }
    call('/song/check', { key }).then(async () => {
      setSongOpen(true);
      try { localStorage.setItem(KEY_KEPT, key); } catch { /* the link still works each time it is opened */ }
    }, err => {
      if (err.status === 403) {
        // Not a key, or not one any more.
        try { if (keptKey() === key) localStorage.removeItem(KEY_KEPT); } catch { /* nothing kept */ }
        if (!given) { setSongKey(''); return; }
      }
      if (given) setError(err.status ? err.message : '连不上扒谱服务，整首歌现在扒不了。');
    });
  }, []);
  useEffect(() => () => { if (shownAudio.current) URL.revokeObjectURL(shownAudio.current); }, []);
  // The address follows what is open, so a reload or a copied link comes back to the same song.
  const settled = useRef(false);
  useEffect(() => {
    if (!settled.current) { settled.current = true; return; }
    const url = new URL(window.location.href);
    const ownPiece = song?.own && song.kind === 'piano';   // a whole piano piece lives under the piano, not among the songs
    if (instrument === 'song') url.searchParams.set('song', ownPiece ? '' : song?.key || '');
    else if (instrument === 'piano' && ownPiece) url.searchParams.set('song', song.key);
    else url.searchParams.delete('song');
    window.history.replaceState(null, '', url);
  }, [instrument, song]);
  const toResult = () => setTimeout(() => { const top = shelf.current?.getBoundingClientRect().top; if (top != null) window.scrollBy({ top: top - 88, behavior: 'smooth' }); }, 60);
  // A song of the visitor's own is shown with the recording it was made from, as a blob address.
  function showSong(data, audio) {
    if (shownAudio.current) URL.revokeObjectURL(shownAudio.current);
    shownAudio.current = audio ? URL.createObjectURL(audio) : '';
    setSong({ ...data, audio: shownAudio.current || undefined });
    toResult();   // the result is below the list: bring it up, clear of the site's header
  }
  async function openSong(key) {
    if (song?.key === key) { toResult(); return; }   // already open: only bring it into view
    stop(); setError('');
    const mine = ++opening.current;   // a song asked for after this one takes its place
    try {
      if (key.startsWith('my-')) {
        const kept = await loadSong(key);
        if (opening.current !== mine) return;
        if (!kept) throw new Error('gone');
        setInstrument(kept.data.kind === 'piano' ? 'piano' : 'song');
        showSong(kept.data, kept.audio);
      } else {
        if (!SONG_NAME.test(key)) throw new Error('no such song');
        // On the dev server the copy with the recording comes first.
        let found = null;
        for (const base of [LOCAL_SONGS, SONGS].filter(Boolean)) {
          const response = await fetch(base + key + '.json').catch(() => null);
          if (response?.ok) { found = { ...await response.json(), base }; break; }
        }
        if (opening.current !== mine) return;
        if (!found) throw new Error('no such song');
        setSong(found);
        toResult();
      }
    }
    catch { if (opening.current === mine) setError(key.startsWith('my-') ? '这首已经不在这个浏览器里了。' : '这首没加载出来，再点一次试试。'); }
  }
  // The corrections a visitor made by hand to a song kept here.
  function dropEdits(key) {
    try { for (const name of Object.keys(localStorage)) if (name.startsWith('note-for-note-edit:' + key + ':')) localStorage.removeItem(name); } catch { /* nothing kept */ }
  }
  async function forgetSong(key) {
    if (!window.confirm('把这首谱子和它的录音从这个浏览器里删掉？')) return;
    await dropSong(key).catch(() => {});
    dropEdits(key);
    if (song?.key === key) { stop(); setSong(null); }
    const left = await listSongs().catch(() => []);
    setMine(left);
    if (!left.length && !(await loadSong(PENDING).catch(() => null))) { try { localStorage.removeItem(SONGS_HERE); } catch { /* nothing kept */ } }
  }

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
    // Among the songs, a recording has somewhere to go only where a song can be started.
    const takes = panel === 'tool' && (instrument !== 'song' || songOpen);
    function over(event) {
      if (!isFiles(event)) return;
      event.preventDefault();
      const accepts = takes && !working;
      event.dataTransfer.dropEffect = accepts ? 'copy' : 'none';
      setDragging(accepts);
    }
    function leave(event) { if (!event.relatedTarget) setDragging(false); }
    function drop(event) {
      setDragging(false);
      if (!isFiles(event)) return;
      event.preventDefault();
      if (takes) choose(Array.from(event.dataTransfer.files));
    }
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, [choose, panel, working, instrument, songOpen]);

  // Seconds spent waiting on the model, shown next to how long it usually takes.
  useEffect(() => {
    if (busy !== 'correcting' && busy !== 'deep' && busy !== 'song') return;
    const began = busy === 'song' && waitFrom.current ? waitFrom.current : Date.now();
    const tick = () => setWaited(Math.round((Date.now() - began) / 1000));
    tick();   // a wait picked up again starts at the time already gone
    const timer = setInterval(tick, 1000);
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
  async function pianoModel(from = start, seconds = length, piece = null) {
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
          found = await pianoNotes(await monoWindow(track.buffer, from, seconds, PIANO_SAMPLE_RATE), seconds, provider,
            (stage, done) => { setStep(stage); setProgress(done); }, piece?.signal);
        }
      }
    } catch (error) {
      if (!piece?.signal.aborted) console.warn('The piano model did not run.', error);
    } finally { setStep(''); setProgress(0); }
    if (piece?.signal.aborted) return null;   // stopped by the visitor: nothing failed
    if (found?.rows.length) return found;
    // A whole piece asks far more of the graphics card than half a minute does: its failure does not
    // take the model away from the short window, which may well still run.
    if (piece) throw new Error((found ? '钢琴模型没识别到音符。' : '钢琴模型这次没能把整首跑下来。') + '可以再试一次，或者只扒其中 30 秒。');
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

  // A whole piano piece: the piano model hears all of it in this browser, nothing is uploaded and no run of
  // the day is used. It is kept here with its recording, like a song, and shown in the song view.
  const transcribePiece = () => work('detecting', async alive => {
    const seconds = track.buffer.duration;
    if (seconds > PIECE_MAX_SECONDS) throw new Error(`这首有 ${clock(seconds)}，整首最长 ${PIECE_MAX_SECONDS / 60} 分钟。`);
    setProgress(0);
    const stopper = new AbortController();
    pieceRun.current = stopper; setPieceRunning(true);
    let piano;
    try { piano = await pianoModel(0, seconds, stopper); }
    finally { if (pieceRun.current === stopper) { pieceRun.current = null; setPieceRunning(false); } }
    if (!alive()) return;
    if (!piano) throw new Error('这个浏览器跑不了钢琴模型，整首扒不了。可以选其中 30 秒，点「开始扒谱」。');
    setStep('keep');
    try {
      const audio = wavBlob(await monoWindow(track.buffer, 0, seconds, SONG_SAMPLE_RATE), SONG_SAMPLE_RATE);
      if (!alive()) return;
      const key = 'my-' + Date.now().toString(36), title = track.name;
      await keepPiece({ key, title, saved: Date.now(), seconds, rows: piano.rows, pedal: piano.pedal, audio });
    } finally { setStep(''); }
  });
  // Shows a piece and keeps it in the browser, with what the piano model found, so that it can be named later.
  // `reset`: the score is set on another grid than before, and corrections made on the old one would land on
  // the wrong notes. They go once the new score is safely kept. Where it could not be kept, the browser still
  // holds the old score with its corrections, and the new one is shown under a name of its own, apart from them.
  async function keepPiece(record, reset = false) {
    const kept = await saveSong({ ...record, data: pieceData(record) }).then(() => true, () => false);
    if (kept) {
      if (reset) dropEdits(record.key);
      try { localStorage.setItem(SONGS_HERE, '1'); } catch { /* found again by its address */ }
      setMine(await listSongs().catch(() => []));
    } else {
      if (reset) record = { ...record, key: record.key + '-named' };
      setError('这首没能存进这个浏览器。现在可以看，也可以存成 PDF；这一页关掉后就没有了。');
    }
    piece.current = record;
    showSong({ ...pieceData(record), kept }, record.audio);
  }
  // The step a visitor may add to a whole piece: the model that listens hears its first half minute and names
  // the tempo, the meter and the key. One quick run of the day's. The notes stay the piano model's.
  const namePiece = () => work('correcting', async alive => {
    const record = piece.current?.key === song.key ? piece.current : await loadSong(song.key);
    if (!record?.rows) throw new Error('这首已经不在这个浏览器里了。');
    const opening = pieceWindow(record.rows, record.seconds);
    const buffer = await decode(await record.audio.arrayBuffer());
    const audio = await wavDataUrl(await monoWindow(buffer, opening.from, opening.span, UPLOAD_SAMPLE_RATE), UPLOAD_SAMPLE_RATE);
    if (!alive()) return;
    const started = await begin({ audio, instrument: 'piano', notes: opening.rows, mode: 'quick' }, alive);
    if (!started) return;
    job.current = started.id;
    const answer = await waitFor(started.id, opening.rows.length, { every: 3000, limit: 5 * 60000, alive });
    if (!answer) return;
    job.current = '';
    await keepPiece({ ...record, sheet: pieceSheet(answer, opening.from) }, true);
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

  // A whole song: the recording goes up as it is, one run works on it for some minutes, and the
  // answer is kept in this browser with the recording. The run's id is kept too while it is waited for.
  const transcribeSong = () => work('uploading', async alive => {
    // A song still owed comes first: a new upload would take the place of its wait, and its run would be lost.
    const owed = await loadSong(PENDING).catch(() => null);
    if (owed?.job && song?.key === songName(owed.job)) {
      // It is on show already and could not be kept here: the visitor has it and now asks for another.
      await dropWait(owed.job.id); forget(owed.job.id);
    } else if (owed?.job) {
      await awaitSong(owed, alive);
      if (alive()) setError(now => now || '先取回了之前扒的那首。要扒刚选的这首，再点一次「开始扒整首」。');
      return;
    }
    const length = track.buffer.duration;
    if (length < SONG_MIN_SECONDS) throw new Error('这段不到半分钟，不像一整首歌。短的独奏请选上面的乐器来扒。');
    if (length > SONG_MAX_SECONDS) throw new Error(`这首有 ${clock(length)}，整首歌最长 ${SONG_MAX_SECONDS / 60} 分钟。`);
    const samples = await monoWindow(track.buffer, 0, length, SONG_SAMPLE_RATE);
    const audio = wavBlob(samples, SONG_SAMPLE_RATE);
    if (!alive()) return;
    const response = await fetch(api + '/song', { method: 'POST', headers: { 'Content-Type': 'audio/wav', 'X-Song-Key': songKey }, body: audio, signal: AbortSignal.timeout(240000) });
    const started = await response.json();
    if (!response.ok) throw Object.assign(new Error(started.error || '扒谱暂时不可用，请稍后再试。'), { status: response.status });
    if (!alive()) { call('/cancel', { id: started.id }).catch(() => {}).then(() => forget(started.id)); return; }
    const pending = { key: PENDING, job: { id: started.id, seconds: samples.length / SONG_SAMPLE_RATE, title: track.name, started: Date.now() }, audio };
    // Where the browser keeps nothing (storage switched off), the wait lives only in this page.
    const loose = await saveSong(pending).then(() => false, () => true);
    if (!loose) { try { localStorage.setItem(SONGS_HERE, '1'); } catch { /* the key still leads back to it */ } }
    if (loose) setError('这个浏览器现在存不了东西（不让网页存，或者空间满了）：这首歌扒完之前别关这一页，关了就取不回来了。');
    await awaitSong({ ...pending, loose }, alive);
  });
  const resumeSong = pending => work('song', alive => awaitSong(pending, alive));
  async function awaitSong({ job: run, audio, loose }, alive) {
    job.current = run.id; waitFrom.current = run.started; setBusy('song');
    let answer;
    try {
      // The run is paid for once it starts, so a network that stays away is waited out until the deadline:
      // giving up early would put the start button back while the run goes on.
      answer = await waitFor(run.id, 0, { every: 10000, limit: Math.max(60000, run.started + SONG_WAIT - Date.now()), alive, patient: true, soon: Date.now() - run.started > 30000,
        ask: () => call('/song/result', { id: run.id, seconds: run.seconds }) });
    } catch (err) {
      // A deadline passed ends nothing: the wait stays kept, and the next visit or the next press asks again.
      // An ending the Worker reported is final. One case of it is no ending at all: another tab of this browser
      // collected the song and let the run go, and then the song is here.
      if (err.status && err.status !== 429 && err.status !== 503) {
        const here = await loadSong(songName(run)).catch(() => null);
        await dropWait(run.id);
        if (here?.data) {
          if (!alive()) return;
          job.current = '';
          setMine(await listSongs().catch(() => []));
          showSong(here.data, here.audio);
          return;
        }
        forget(run.id);
      }
      throw err;
    }
    if (!answer) return;
    job.current = '';
    const key = songName(run);
    const data = { ...answer.song, key, title: run.title, sub: answer.song.summary, own: true };
    // The run is let go of only once the song is safe here. If the browser will not keep it (no room), the run
    // stays at OpenAI and the wait stays kept: a reload fetches the song again.
    const kept = await saveSong({ key, title: run.title, saved: Date.now(), data, audio }).then(() => true, () => false);
    if (kept) {
      await dropWait(run.id);
      forget(run.id);
      try { localStorage.setItem(SONGS_HERE, '1'); } catch { /* the key still leads back to them */ }
      setMine(await listSongs().catch(() => []));
    } else if (loose) {
      // Nothing of it can be kept here and nothing could ask for it again: the run is let go.
      forget(run.id);
      setError('这首没能存进这个浏览器。现在可以看，也可以存成 PDF；这一页关掉后就没有了。');
    } else setError('这首没能存进这个浏览器（空间不够）。现在可以看，也可以存成 PDF。删掉一首存着的歌腾出空间，再刷新页面，它会重新取回来。');
    showSong({ ...data, kept }, audio);
  }

  // Giving up also stops the run on the server, so it stops costing.
  function cancel() {
    run.current++;
    setBusy('');
    pieceRun.current?.abort();   // a whole piano piece: the model stops computing
    const id = job.current, wasSong = busy === 'song';
    if (id && wasSong) dropWait(id);
    if (id) call('/cancel', { id }).catch(() => {}).then(() => { if (wasSong) forget(id); });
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
      : step === 'keep' ? '正在把谱子存进这个浏览器…'
      : progress > 0 ? `本机识别音符… ${percent}%` : '正在加载识别模型（约 1 MB）…';
  }
  const whole = instrument === 'song';
  // A whole piano piece of the visitor's own is shown under the piano, where it was made.
  const pieceOn = !whole && instrument === 'piano' && song?.own && song.kind === 'piano' ? song : null;
  const onShow = whole ? (song?.own && song.kind === 'piano' ? null : song) : pieceOn;
  if (busy === 'correcting') status = pieceOn || result?.stage === 'piano' ? `正在识别速度、拍号和调… ${waited} 秒（通常 15–40 秒）` : `模型在听并校对… ${waited} 秒（通常 15–40 秒）`;
  // A piano's deep run also works out the pedal, which took it a few minutes longer.
  const deepTakes = (sent.current?.instrument || result?.instrument) === 'piano' ? '5–10 分钟' : '1–6 分钟';
  if (busy === 'deep') status = `精扒中… 已用 ${clock(waited)}（通常 ${deepTakes}）`;
  if (busy === 'uploading') status = '正在上传整首录音…';
  // A run from an earlier sitting is long finished or nearly: its age is not how long there is left to wait.
  if (busy === 'song') status = waited * 1000 > SONG_WAIT ? '正在取回之前扒的那首…' : `在扒了… 已用 ${clock(waited)}（通常 5–20 分钟）`;
  const pianoMine = mine.filter(kept => kept.kind === 'piano'), sungMine = mine.filter(kept => kept.kind !== 'piano');
  const long = Boolean(track) && track.buffer.duration > MAX_SECONDS;
  // The songs or pieces kept in this browser, to open or to delete.
  const keptList = list => list.map(d => <li key={d.key} className={look.own}>
    <button type="button" aria-pressed={song?.key === d.key} onClick={() => openSong(d.key)}>
      <span>{d.title}</span><small>{new Date(d.saved).toLocaleDateString('zh-CN')} · {clock(d.seconds)}</small></button>
    <button type="button" className={look.forget} aria-label={`删掉 ${d.title}`} title="从这个浏览器里删掉" disabled={working} onClick={() => forgetSong(d.key)}>×</button></li>);
  const pianoShelf = instrument === 'piano' && pianoMine.length > 0 && <div className={look.shelf}>
    <div className={styles.row}><h2>扒好的钢琴曲</h2><span>点一首看谱</span></div>
    <ul className={look.demos}>{keptList(pianoMine)}</ul>
  </div>;

  return <section lang="zh-Hans" className={'wrap ' + styles.page}>
    {dragging && <div className={styles.dropOverlay} aria-hidden="true"><strong>松开即可放入</strong></div>}
    <h1>听音扒谱<span>.</span><small lang="en">Note for Note</small></h1>
    <p className={styles.intro}>放一段吉他或钢琴独奏：录音、视频、录屏都行，也可以现场录。扒出每个音：卷帘、五线谱、六线谱和 MIDI。一次扒其中 {MAX_SECONDS} 秒；钢琴在电脑上可以扒整首。</p>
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
    </div><a className={styles.libraryLink} href={LIBRARY_PATH + '/'}>谱子库<small>{pieces.length} 首</small> →</a></div>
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
        : whole ? <div>
          {/* The song to transcribe, where the link's key allows one; under it, the songs there are to open. */}
          {songOpen && (!track ? <div className={styles.pick}>
            <button type="button" className={styles.drop} disabled={working} onClick={() => input.current.click()}>
              <span className={styles.plus} aria-hidden="true">＋</span>
              <strong>{busy === 'reading' ? '正在读取…' : '选一首歌'}</strong>
              <small>录音、视频、录屏都行，也可以直接拖进来</small>
              <small>要有人唱、有伴奏 · 半分钟到 {SONG_MAX_SECONDS / 60} 分钟</small>
            </button>
            <p className={styles.noTake}>{ONLINE}</p>
          </div> : <div className={styles.take}>
            <div className={styles.row}><h2>{track.name}</h2><span>整首 {clock(track.buffer.duration)}</span></div>
            <svg className={styles.wave} viewBox={`0 0 ${WAVE_BARS} 40`} preserveAspectRatio="none" aria-hidden="true">
              {track.wave.map((peak, i) => <rect key={i} className={styles.peak} x={i + 0.15} width="0.7"
                y={20 - Math.max(0.5, peak * 18)} height={Math.max(1, peak * 36)} />)}
            </svg>
            <div className={styles.tools}>
              <button type="button" disabled={working} onClick={() => input.current.click()}>换一首</button>
            </div>
          </div>)}
          {(sungMine.length > 0 || demos?.length > 0) && <div className={look.shelf}>
            <div className={styles.row}><h2>扒好的歌</h2><span>点一首看谱</span></div>
            <ul className={look.demos}>
              {keptList(sungMine)}
              {(demos || []).map(d => <li key={d.key}>
                <button type="button" aria-pressed={song?.key === d.key} onClick={() => openSong(d.key)}>
                  <span>{d.title}</span><small>{d.sub} · {clock(d.seconds)}</small></button></li>)}
            </ul>
          </div>}
          {listFailed ? <p className={styles.hint}>扒好的歌的列表没取到。<button type="button" className={look.again} onClick={() => { setListFailed(false); setListAsked(n => n + 1); }}>再试一次</button></p>
            : !songOpen && !sungMine.length && !demos?.length && <p className={styles.hint}>{demos ? '这里还没有扒好的歌。' : '正在取列表…'}</p>}
        </div>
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
          <p className={styles.noTake}>{ONLINE}</p>
          <p className={styles.noTake}>手边没有录音？<a href={LIBRARY_PATH + '/'}>谱子库里有 {pieces.length} 首扒好的，可以直接听、直接看谱 →</a></p>
          {pianoShelf}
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
          {pianoShelf}
        </div>}
        <div className={styles.setup}>
          <div className={styles.row}><h2>录音里是什么</h2></div>
          <div className={styles.modes} role="group" aria-label="乐器">
            {instruments.map(i => <button key={i.key} type="button" disabled={working} aria-pressed={instrument === i.key}
              onClick={() => setInstrument(i.key)}>{i.label}</button>)}
            <button type="button" disabled={working} aria-pressed={whole} onClick={() => { stop(); setInstrument('song'); }}>一首歌</button>
          </div>
          <p className={styles.hint}>{whole
            ? (songOpen ? '有人唱、有伴奏的整首歌：扒出唱的旋律、每小节的和弦和段落。点「开始扒整首」后，整首录音会发给 OpenAI 的模型，要等 5–20 分钟：页面可以放着不管，关掉再打开也会接着等。扒好的谱子和录音只存在这个浏览器里。每天名额很少。'
              : '有人唱、有伴奏的整首歌：唱的旋律、每小节的和弦和段落。「扒好的歌」里是已经扒好的几首，点开就能看谱、试听。扒自己的歌一首要跑 5–20 分钟，暂时只对拿到专门链接的人开放。')
            : instrument === 'piano' && local
            ? `钢琴的音符和踏板直接在你的浏览器里扒，不上传录音，也不限次数，整首也行（最长 ${PIECE_MAX_SECONDS / 60} 分钟）。扒完后如果想自动识别速度和调，或者精扒，那时才会把一段录音发给 OpenAI。`
            : '音符先在你的浏览器里识别，不上传。点「开始扒谱」后，选中的这段录音和识别到的音符会发给 OpenAI 的模型校对。'}</p>
          {error && <p role="alert" className={styles.error}>{error}</p>}
          {/* A whole song can be started only where the link's key allows it: otherwise no button that only says no. */}
          {/* A piano longer than one window, where the piano model runs: the whole piece first, the window second. */}
          {!whole && instrument === 'piano' && local && long ? <>
            <button type="button" className={styles.action} disabled={working} onClick={transcribePiece}>
              {status || `扒整首（${clock(track.buffer.duration)}）`}
            </button>
            {!working && <button type="button" className={look.second} onClick={transcribe}>只扒选中的 {MAX_SECONDS} 秒</button>}
          </> : !whole && <button type="button" className={styles.action} disabled={!track || working} onClick={transcribe}>
            {status || (track ? '开始扒谱' : '先放一段录音')}
          </button>}
          {!whole && instrument === 'piano' && !local && long && <p className={styles.hint}>{pianoFailed.current
            ? '钢琴模型刚才没跑起来，所以现在只有通用的办法。刷新页面可以再试钢琴模型和整首。'
            : `钢琴整首要在电脑上的 Chrome 或 Safari 里扒；这里一次扒 ${MAX_SECONDS} 秒。`}</p>}
          {whole && (songOpen || busy === 'song') && <button type="button" className={styles.action} disabled={!track || working || !songOpen} onClick={transcribeSong}>
            {status || (track ? '开始扒整首' : '先放一首歌')}
          </button>}
          {(busy === 'correcting' || busy === 'deep' || busy === 'song') && <button type="button" className={styles.cancel} onClick={cancel}>不等了</button>}
          {busy === 'detecting' && pieceRunning && <button type="button" className={styles.cancel} onClick={cancel}>停下</button>}
        </div>
      </section>

      <section ref={shelf} className={styles.result} aria-live="polite" aria-busy={working}>
        {whole || pieceOn ? (onShow ? <>
          {/* Above the score: it says why the bars look wrong before anyone reads them. */}
          {pieceOn && !pieceOn.named && api && <div className={`${styles.deep} ${look.above}`}>
            <div><strong>五线谱还差速度、拍号和调</strong>
              <p>音符和踏板已经扒好，试听和 MIDI 现在就能用。五线谱暂时按速度 100、4/4 拍、C 调排，小节线和升降号对不上。点「自动识别」，GPT-6.3 Astra 会听开头的 {MAX_SECONDS} 秒（大约 20 秒）：那 {MAX_SECONDS} 秒录音会发给 OpenAI，每人每天次数有限。识别后谱子会重新排，之前手改的音符不保留。</p></div>
            <button type="button" disabled={working} onClick={namePiece}>{busy === 'correcting' ? '识别中…' : '自动识别'}</button>
          </div>}
          <Suspense fallback={<p className={styles.empty}>正在打开谱子…</p>}><SongView key={onShow.key} data={onShow} base={onShow.base || SONGS} /></Suspense>
        </>
          : <p className={styles.empty}>{songOpen ? '放一首歌，点「开始扒整首」。扒好的和弦谱、简谱和五线谱会出现在这里。' : '在上面点一首扒好的歌，它的和弦谱、简谱和五线谱会出现在这里。'}</p>)
          : !result ? <p className={styles.empty}>选好乐器，点「开始扒谱」。扒出来的音会出现在这里。</p>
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
