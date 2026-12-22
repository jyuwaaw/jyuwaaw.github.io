import { useEffect, useRef, useState } from 'react';
import { noteName } from '@/lib/transcribe.mjs';
import styles from './transcribe.module.css';

// A short clip stretches to fill the box; a long one on a phone scrolls instead.
const MIN_PX_PER_SECOND = 30;
const GUTTER = 34;
const TOP = 8;
const RIGHT = 18;  // room for the last second's label
const AXIS = 20;
const PEDAL = 14;  // the lane under the notes that shows when the pedal is down
const BLACK = [1, 3, 6, 8, 10];

// Time runs left to right, pitch bottom to top. `ghosts` are detector notes the
// model threw out, drawn as outlines so you can see what it changed. `pedal`
// is when the sustain pedal is down, and `rung` the same notes with the
// endings the pedal gives them: the part past the key's release is drawn pale.
export default function PianoRoll({ notes, ghosts = [], seconds, pedal, rung, player, onSeek }) {
  const scroller = useRef(null);
  const head = useRef(null);
  const [room, setRoom] = useState(0);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setRoom(entry.contentRect.width));
    observer.observe(scroller.current);
    return () => observer.disconnect();
  }, []);
  const perSecond = Math.max(MIN_PX_PER_SECOND, (room - GUTTER - RIGHT) / seconds);
  const pitches = [...notes, ...ghosts].map(n => n.pitch);
  const low = (pitches.length ? Math.min(...pitches) : 57) - 2;
  const high = (pitches.length ? Math.max(...pitches) : 72) + 2;
  const rows = high - low + 1;
  const rowHeight = Math.max(6, Math.min(12, Math.floor(440 / rows)));
  const width = GUTTER + Math.floor(seconds * perSecond) + RIGHT;
  const bottom = TOP + rows * rowHeight + (pedal ? PEDAL : 0);
  const lane = bottom - PEDAL + 4;
  const x = time => GUTTER + time * perSecond;
  const y = pitch => TOP + (high - pitch) * rowHeight;
  const bar = note => ({ x: x(note.onset), y: y(note.pitch) + 0.5, height: rowHeight - 1,
    width: Math.max(2.5, (Math.min(note.offset, seconds) - note.onset) * perSecond - 1) });

  // A piece that opens with silence would show an empty first screen where the roll scrolls,
  // so it opens at its first note. Once per piece: scrolling back afterwards stays put.
  const first = notes.reduce((time, note) => Math.min(time, note.onset), Infinity);
  const piece = `${notes.length}:${first}`;
  const opened = useRef(null);
  useEffect(() => {
    const box = scroller.current;
    if (!room || opened.current === piece) return;
    opened.current = piece;
    if (Number.isFinite(first) && x(first) > box.clientWidth * 0.6) box.scrollLeft = x(first) - GUTTER - 20;
  }, [room, piece]);

  useEffect(() => {
    const line = head.current;
    if (!player) { line.style.visibility = 'hidden'; return; }
    line.style.visibility = 'visible';
    let frame;
    const tick = () => {
      const at = x(player.time());
      line.setAttribute('transform', `translate(${at} 0)`);
      // Keep the playhead in view where the roll is wider than the screen.
      const box = scroller.current;
      if (at < box.scrollLeft + GUTTER || at > box.scrollLeft + box.clientWidth - 40) box.scrollLeft = at - GUTTER - 20;
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [player, perSecond]);

  const pitchRows = Array.from({ length: rows }, (_, i) => low + i);
  return <div ref={scroller} className={styles.roll}>
    <svg width={width} height={bottom + AXIS} role="img" aria-label={`钢琴卷帘：${notes.length} 个音，${Math.round(seconds)} 秒`}
      onClick={event => {
        const time = (event.clientX - event.currentTarget.getBoundingClientRect().left - GUTTER) / perSecond;
        if (time >= 0 && time < seconds) onSeek?.(time);
      }}>
      {pitchRows.filter(p => BLACK.includes(p % 12)).map(p =>
        <rect key={p} className={styles.blackRow} x={GUTTER} y={y(p)} width={width - GUTTER - RIGHT} height={rowHeight} />)}
      {pitchRows.filter(p => p % 12 === 0).map(p => <g key={p}>
        <line className={styles.octave} x1={GUTTER} x2={width - RIGHT} y1={y(p) + rowHeight} y2={y(p) + rowHeight} />
        <text className={styles.rollLabel} x={GUTTER - 6} y={y(p) + rowHeight} textAnchor="end">{noteName(p)}</text>
      </g>)}
      {pedal && <text className={styles.rollLabel} x={GUTTER - 6} y={lane + 8} textAnchor="end">踏板</text>}
      {Array.from({ length: Math.floor(seconds) + 1 }, (_, second) => <g key={second}>
        <line className={second % 5 ? styles.second : styles.fifth} x1={x(second)} x2={x(second)} y1={TOP} y2={bottom} />
        {second % 5 === 0 && <text className={styles.rollLabel} x={x(second)} y={bottom + 14} textAnchor="middle">{second}s</text>}
      </g>)}
      {pedal?.map(([down, up], i) => <rect key={'p' + i} className={styles.pedal} rx="2" x={x(down)} y={lane}
        width={Math.max(2, (Math.min(up, seconds) - down) * perSecond - 1)} height={PEDAL - 6} />)}
      {ghosts.map((note, i) => <rect key={'g' + i} className={styles.ghost} rx="1.5" {...bar(note)} />)}
      {rung?.map((note, i) => note.offset > notes[i].offset && <rect key={'r' + i} className={styles.rung} rx="1.5"
        {...bar({ ...note, onset: notes[i].offset })} />)}
      {notes.map((note, i) => <rect key={i} className={styles[note.source] || styles.kept} rx="1.5" {...bar(note)}>
        <title>{`${noteName(note.pitch)} · ${note.onset.toFixed(2)}s`}</title>
      </rect>)}
      <line ref={head} className={styles.playhead} x1="0" x2="0" y1={TOP - 4} y2={bottom} style={{ visibility: 'hidden' }} />
    </svg>
  </div>;
}
