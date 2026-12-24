import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { TONICS, sustained } from '@/lib/transcribe.mjs';
import { toAbc, toMidi } from '@/lib/transcribe-score.mjs';
import { audioContext, play } from './audio.js';
import PianoRoll from './PianoRoll.jsx';
import Score from './Score.jsx';
import Tab from './Tab.jsx';
import { BUILT_IN, VOICES, loadVoice, readyVoice } from './voices.js';
import styles from './transcribe.module.css';

const METERS = ['2/4', '3/4', '4/4', '6/8', '9/8', '12/8'];
const MIXES = [['original', '原声'], ['notes', '扒出来的'], ['both', '一起']];

function save(name, data, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// One transcription, shown and played: the roll, the tab when the notes are
// fingered, the score, the voices to hear it on, and the files to take away.
// The transcriber shows its results with it and the library its pieces.
//   result     what to show: { name, instrument, seconds, start, stage, notes, ghosts, summary, sheet, tab, pedal }
//   badge      the word in front of its name
//   recording  gives the recording the notes came from, when there is one to hear next to them
//   onPlay     told just before the notes start to play
//   credit     goes at the end of the row of downloads; children go under it
//   ref        gets { stop }
export default function ResultView({ result, badge, recording, onPlay, credit, children, ref }) {
  const [shown, setShown] = useState(result);
  const [sheet, setSheet] = useState(result.sheet);
  // A fingered tab is what a deep run on a guitar is for, so open on it.
  const [view, setView] = useState(result.tab ? 'tab' : 'roll');
  const [mix, setMix] = useState('both');
  const [voice, setVoice] = useState(BUILT_IN);   // what the notes are played on
  const [fetching, setFetching] = useState(null); // { loaded, total } while a recorded voice downloads
  const [voiceError, setVoiceError] = useState('');
  const [waiting, setWaiting] = useState(false);  // playback is waiting for that download
  const [pedalOn, setPedalOn] = useState(true);
  const [player, setPlayer] = useState(null);     // { stop, time } while the notes play
  const playing = useRef(null);
  const asked = useRef(0);                        // bumps when playback is asked for or stopped
  const fetches = useRef(0);                      // the newest voice download is the one shown
  if (shown !== result) {
    setShown(result);
    setSheet(result.sheet);
    if (result.tab) setView('tab');
  }

  // Stopping also calls off a playback that is still waiting for its voice.
  const stop = useCallback(() => { asked.current++; setWaiting(false); playing.current?.stop(); playing.current = null; setPlayer(null); }, []);
  // Another result, or leaving the page, ends what was playing.
  useEffect(() => stop, [result, stop]);
  useImperativeHandle(ref, () => ({ stop }), [stop]);
  useEffect(() => {
    try {
      const saved = localStorage.getItem('by-ear-voice');
      if (VOICES.some(v => v.id === saved)) setVoice(saved);
    } catch { /* no storage: the built-in voice */ }
  }, []);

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
  async function listen(from = 0, { withMix = mix, withVoice = voice, withPedal = pedalOn } = {}) {
    // Safari only lets a tap start sound, so wake the audio clock before any waiting.
    audioContext().resume();
    stop();
    onPlay?.();
    const mine = ++asked.current;
    const buffer = recording ? await recording() : null;
    const heard = buffer ? withMix : 'notes';
    // Under the pedal a note rings on after its key is let go.
    const notes = withPedal ? sustained(result.notes, result.pedal) : result.notes;
    let recorded = null;
    if (withVoice !== BUILT_IN && heard !== 'original' && asked.current === mine) {
      setWaiting(true);
      recorded = await voiceFor(withVoice, notes);
    }
    if (asked.current !== mine) return;
    setWaiting(false);
    const next = play({ buffer, start: result.start, seconds: result.seconds, notes, mix: heard, from,
      voice: recorded || (result.instrument === 'guitar' ? 'string' : 'tone'),
      onEnd: () => { playing.current = null; setPlayer(null); } });
    playing.current = next;
    setPlayer(next);
  }
  function chooseVoice(id) {
    setVoice(id);
    try { localStorage.setItem('by-ear-voice', id); } catch { /* not remembered */ }
    if (player || waiting) listen(player ? player.time() : 0, { withVoice: id });
    // Fetched as soon as it is picked, so that play starts at once.
    else if (id !== BUILT_IN) voiceFor(id, result.notes);
    // Picking the built-in voice drops the notice of a download still on its way.
    else { fetches.current++; setFetching(null); setVoiceError(''); }
  }

  // A guitar tuned down has notes below a standard guitar's lowest; its tab says how far down it goes.
  const lowest = result.tab ? Math.min(...result.tab.tuning) + result.tab.capo : undefined;
  const abc = useMemo(() => toAbc(result.notes, { ...sheet, instrument: result.instrument, lowest }), [result, sheet, lowest]);
  const rung = useMemo(() => result.pedal ? sustained(result.notes, result.pedal) : null, [result]);
  const meter = sheet.meter.join('/');
  // Only a result with fingering has a tab of its own to show.
  const showing = view === 'tab' && !result.tab ? 'roll' : view;
  const count = source => result.notes.filter(note => note.source === source).length;

  return <>
    <div className={styles.resultHead}>
      <span className={styles.badge} data-stage={result.stage}>{badge}</span>
      <h2>{result.name}</h2>
      <span className={styles.tally}>{result.notes.length} 个音
        {result.stage === 'quick' && <> · 去掉 {result.ghosts.length} · 改音高 {count('repitched')} · 补 {count('added')}</>}
        {result.tab && <> · {result.tab.capo ? `变调夹 ${result.tab.capo} 品` : '无变调夹'}</>}
        {result.pedal && <> · 踏板 {result.pedal.length} 次</>}</span>
    </div>
    {result.summary && <p className={styles.summary}>{result.summary}</p>}
    <div className={styles.bar}>
      <div className={styles.transport}>
        <button type="button" className={styles.playButton} onClick={() => player || waiting ? stop() : listen()}>
          {waiting ? '■ 取消' : player ? '■ 停止' : '▶ 播放'}</button>
        {recording && <div className={styles.modes} role="group" aria-label="听什么">
          {MIXES.map(([key, label]) => <button key={key} type="button" aria-pressed={mix === key} onClick={() => {
            setMix(key);
            if (player) listen(player.time(), { withMix: key });
          }}>{label}</button>)}
        </div>}
        {result.pedal && <div className={styles.modes} role="group" aria-label="踏板">
          <button type="button" aria-pressed={pedalOn} disabled={Boolean(recording) && mix === 'original'} title="踩着踏板时，松开的键继续响" onClick={() => {
            setPedalOn(!pedalOn);
            if (player) listen(player.time(), { withPedal: !pedalOn });
          }}>踏板</button>
        </div>}
        {/* The voice is what the notes are played on: with only the recording playing there is nothing to choose. */}
        <label className={styles.voice}>音色<select value={voice} disabled={Boolean(recording) && mix === 'original'}
          title={recording && mix === 'original' ? '原声是录音本身，选「扒出来的」或「一起」才用得上音色' : undefined} onChange={event => chooseVoice(event.target.value)}>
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
      <button type="button" aria-pressed={showing === 'roll'} onClick={() => setView('roll')}>卷帘</button>
      {result.tab && <button type="button" aria-pressed={showing === 'tab'} onClick={() => setView('tab')}>六线谱</button>}
      <button type="button" aria-pressed={showing === 'score'} onClick={() => setView('score')}>{result.instrument === 'guitar' && !result.tab ? '五线谱 + 六线谱' : '五线谱'}</button>
    </div>
    {showing === 'roll' ? <>
      <PianoRoll notes={result.notes} ghosts={result.ghosts} seconds={result.seconds} pedal={result.pedal} rung={pedalOn ? rung : null}
        player={player} onSeek={time => listen(time)} />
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
    </> : showing === 'tab' ? <Tab notes={result.notes} sheet={sheet} tab={result.tab} player={player} onSeek={time => listen(time)} />
      // Without the model's fingering, the engraver places the tab itself: lowest fret, no capo.
      : <Score abc={abc} guitar={result.instrument === 'guitar' && !result.tab} />}
    <div className={styles.footer}>
      <button type="button" onClick={() => save(result.name + '.mid', toMidi(result.notes, { tempo: sheet.tempo, instrument: result.instrument, pedal: result.pedal || [] }), 'audio/midi')}>下载 MIDI</button>
      <button type="button" onClick={() => save(result.name + '.abc', abc, 'text/plain')}>下载 ABC 谱</button>
      {credit}
    </div>
    {children}
  </>;
}
