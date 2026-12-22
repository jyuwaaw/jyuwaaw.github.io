import { useEffect, useRef, useState } from 'react';
import styles from './transcribe.module.css';

// Standard guitar tuning, in the written octave the staff above it uses.
const GUITAR = [{ instrument: 'guitar', label: '', tuning: ['E,', 'A,', 'D', 'G', 'B', 'e'] }];

// Engraves the ABC text with abcjs, loaded on first use.
export default function Score({ abc, guitar }) {
  const paper = useRef(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    setFailed(false);
    import('abcjs').then(module => {
      if (!current) return;
      const abcjs = module.renderAbc ? module : module.default;
      abcjs.renderAbc(paper.current, abc, {
        responsive: 'resize', foregroundColor: 'currentColor', staffwidth: 900, paddingleft: 0, paddingright: 0,
        ...(guitar ? { tablature: GUITAR } : {}),
      });
    }).catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [abc, guitar]);
  return <div className={styles.score}>
    {failed && <p className={styles.error}>乐谱没画出来，可以先下载 MIDI。</p>}
    <div ref={paper} className={styles.paper} aria-label="五线谱" />
  </div>;
}
