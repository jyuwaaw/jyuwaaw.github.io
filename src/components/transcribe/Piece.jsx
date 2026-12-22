import { useEffect, useState } from 'react';
import { LIBRARY_PATH, pieceFile, pieceResult } from '@/lib/transcribe-library.mjs';
import ResultView from './ResultView.jsx';
import styles from './transcribe.module.css';

// One piece of the library: whose it is, its notes in the same views the
// transcriber shows a result in, and how far to trust them.
export default function Piece({ piece }) {
  const [result, setResult] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    fetch(pieceFile(piece.slug)).then(response => response.ok ? response.json() : Promise.reject(new Error(String(response.status))))
      .then(data => { if (current) setResult(pieceResult(piece, data)); })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [piece]);

  return <section lang="zh-Hans" className={'wrap ' + styles.page}>
    <p className={styles.crumbs}><a href="/transcribe/">听音扒谱</a> / <a href={LIBRARY_PATH + '/'}>谱子库</a></p>
    <h1 className={styles.pieceTitle}>{piece.title}</h1>
    <p className={styles.intro}>{piece.credit}。{piece.part ? `这里只有一段：${piece.part}。` : ''}
      <a href={piece.source} rel="noopener">去看原视频</a></p>
    <section className={styles.result} aria-live="polite" aria-busy={!result && !failed}>
      {failed ? <p className={styles.empty}>谱子没加载出来，刷新再试一次。</p>
        : !result ? <p className={styles.empty}>正在取谱子…</p>
          : <ResultView result={result} badge={piece.part ? '片段' : '整首'}
            credit={<span className={styles.credit}>试听是页面合成的声音，不是原录音</span>} />}
    </section>
    <ul className={styles.pieceFacts}>
      <li><b>怎么来的。</b>{piece.route}。没有参考任何现成的谱子。</li>
      <li><b>会有错。</b>这是模型听写的草稿，没有人校对过：个别音会漏、会多、会差一个八度，节奏是按十六分音符格子排的。拿来练琴前请对着原曲听一遍。</li>
      <li><b>曲子是别人的。</b>作品和编配都属于原作者，这里只留了听写出来的音符，没有原录音。{piece.part && '编配者自己有完整的谱，想学整首请去找原作者。'}如果你是作者、不希望它出现在这里，<a href="/about/">告诉我</a>，我会撤下。</li>
    </ul>
    <p className={styles.pieceNext}><a href="/transcribe/">扒一段你自己的录音 →</a></p>
  </section>;
}
