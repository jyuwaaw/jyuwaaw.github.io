import { useEffect, useRef, useState } from 'react';
import { MAX_RECORD_SECONDS } from '@/lib/transcribe-input.mjs';
import { clock } from '@/lib/transcribe-library.mjs';
import { record } from './record.js';
import styles from './transcribe.module.css';

// A meter that still moves for a quiet microphone: 60 dB of range, in decibels.
const shown = peak => Math.max(0, Math.min(1, 1 + Math.log10(Math.max(peak, 1e-6)) / 3));

// A take from the microphone in progress. It asks for the microphone when it
// appears, shows that sound is arriving, and hands the take over as an
// AudioBuffer when it is stopped or as long as one may be.
export default function Recorder({ onTake, onFail, onCancel }) {
  const [phase, setPhase] = useState('asking');   // asking, recording, saving
  const [seconds, setSeconds] = useState(0);
  const [level, setLevel] = useState(0);
  const take = useRef(null);
  const latest = useRef(null);

  async function finish() {
    const recorder = take.current;
    if (!recorder) return;
    take.current = null;
    setPhase('saving');
    try { onTake(await recorder.stop()); }
    catch { onFail('录音没能保存下来，请再录一次。'); }
  }
  latest.current = { finish, onFail };

  useEffect(() => {
    let gone = false;
    let held = 0;
    // Leaving before the microphone has started lets go of it at once.
    const leaving = new AbortController();
    record({
      signal: leaving.signal,
      onProgress(at, peak) {
        // The meter falls back slowly, so a single plucked note can be seen.
        held = Math.max(peak, held * 0.8);
        setSeconds(at);
        setLevel(held);
      },
      onFull: () => latest.current.finish(),
    }).then(recorder => {
      if (gone) { recorder.cancel(); return; }
      take.current = recorder;
      setPhase('recording');
    }, error => { if (!gone) latest.current.onFail(error.message); });
    return () => { gone = true; leaving.abort(); take.current?.cancel(); take.current = null; };
  }, []);

  const title = phase === 'asking' ? '等待麦克风…' : phase === 'saving' ? '正在保存…' : '正在录音';
  return <div className={styles.recorder} role="group" aria-label="录音">
    <div className={styles.row}>
      <h2><span className={styles.dot} data-live={phase === 'recording'} aria-hidden="true" />{title}</h2>
      <span>{clock(seconds)} / {clock(MAX_RECORD_SECONDS)}</span>
    </div>
    <div className={styles.meter} aria-hidden="true"><i style={{ width: `${shown(level) * 100}%` }} /></div>
    <p className={styles.hint}>{phase === 'asking'
      ? '浏览器会问能不能用麦克风，点「允许」。'
      : `这条在动，就是录到声音了。离乐器近一点，周围安静一点，最长 ${MAX_RECORD_SECONDS / 60} 分钟。`}</p>
    <div className={styles.tools}>
      <button type="button" className={styles.keep} disabled={phase !== 'recording' || seconds < 1} onClick={finish}>录好了</button>
      <button type="button" disabled={phase === 'saving'} onClick={onCancel}>取消</button>
    </div>
  </div>;
}
