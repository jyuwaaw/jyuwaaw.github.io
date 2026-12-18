import { useEffect, useMemo, useRef, useState } from 'react';
import { slurred } from '@/lib/transcribe.mjs';
import { beamGroups, tabLayout, tabStep, tuningLabel } from '@/lib/transcribe-tab.mjs';
import styles from './transcribe.module.css';

const HEAD = 26;      // the letters TAB at the start of each line
const TOP = 46;       // above string 1: bar numbers, and the letters over hammer-ons, slides and artificial harmonics
const LINE = 15;      // from one string to the next
const STEM = 40;      // from string 6 down to the beam
const PAD = 17;       // after a bar line, before the bar's first note
const SLOT = 17;      // the room a sixteenth gets before a line takes fewer bars
const TIGHT = 12;     // the least it can do with, when one bar is all a line holds
const BARS_PER_LINE = 4;
const MARK = { hammer: 'H', pull: 'P', slide: 'sl.' };

const y = string => TOP + (string - 1) * LINE;
const BOTTOM = y(6);
const BEAM = BOTTOM + STEM;

// A guitar tab with the strings and frets the model chose: fret numbers on six
// lines, counted from the capo, and under them the rhythm as stems and beams.
// A harmonic is the fret it is touched at in angle brackets, as tabs write it.
// While `player` plays, a playhead follows it; a click asks `onSeek` to play from the nearest event.
export default function Tab({ notes, sheet, tab, player, onSeek }) {
  const box = useRef(null);
  const heads = useRef([]);
  const [room, setRoom] = useState(0);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setRoom(entry.contentRect.width));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);
  const layout = useMemo(() => tabLayout(notes, sheet, tab), [notes, sheet, tab]);
  const groups = useMemo(() => beamGroups(layout), [layout]);
  const { bars, barSteps, events } = layout;

  // As many bars to a line as fit comfortably. One bar squeezes onto a phone; a bar too wide even for that scrolls.
  const perLine = Math.max(1, Math.min(BARS_PER_LINE, Math.floor((room - HEAD - 1) / (PAD + barSteps * SLOT))));
  const barWidth = Math.max(PAD + barSteps * TIGHT, (room - HEAD - 1) / perLine);
  const lines = room ? Array.from({ length: Math.ceil(bars / perLine) }, (_, i) => i * perLine) : [];
  const xAt = (bar, at) => HEAD + (bar % perLine) * barWidth + PAD + at * (barWidth - PAD - 3) / barSteps;
  const x = event => xAt(event.bar, event.at);
  const lineOf = event => Math.floor(event.bar / perLine);
  const some = test => events.some(event => event.notes.some(test));
  const legend = [
    some(note => slurred(note.how)) && 'H 击弦，P 勾弦，sl. 滑音',
    some(note => note.how === 'harmonic') && '<12> 是泛音：手指在那一品上轻触琴弦，不按下去',
    some(note => note.artificial) && 'A.H. 是人工泛音：按住括号里的品，在高十二品处轻触',
  ].filter(Boolean);

  useEffect(() => {
    const lines = heads.current;
    for (const head of lines) if (head) head.style.visibility = 'hidden';
    if (!player || !bars) return;
    let frame, shown = -1;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      const step = Math.min(tabStep(layout, player.time()), bars * barSteps - 0.001);
      const whole = Math.floor(step), bar = Math.floor(whole / barSteps), line = Math.floor(bar / perLine);
      const head = lines[line];
      if (!head) return;
      // From this sixteenth to the next: over the bar line when the next bar is on this line, else out to the line's end.
      const nextBar = Math.floor((whole + 1) / barSteps);
      const there = nextBar < bars && Math.floor(nextBar / perLine) === line ? xAt(nextBar, (whole + 1) % barSteps)
        : HEAD + (bar % perLine + 1) * barWidth;
      const here = xAt(bar, whole % barSteps);
      const at = here + (step - whole) * (there - here);
      if (line !== shown) {
        if (lines[shown]) lines[shown].style.visibility = 'hidden';
        shown = line;
        head.style.visibility = 'visible';
        // The page follows when the playing moves to a line that is off the screen.
        head.ownerSVGElement.scrollIntoView({ block: 'nearest' });
      }
      head.setAttribute('transform', `translate(${at} 0)`);
      // And sideways, where one bar is wider than a phone.
      const scroller = box.current;
      if (at < scroller.scrollLeft || at > scroller.scrollLeft + scroller.clientWidth - 30) scroller.scrollLeft = at - 30;
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [player, layout, perLine, barWidth]);

  return <div className={styles.tab}>
    <p className={styles.tabHead}>
      {tab.capo ? `变调夹夹在 ${tab.capo} 品` : '不用变调夹'} · {tuningLabel(tab.tuning)}
      {tab.capo ? ' · 数字是从变调夹数起的品位' : ''}{legend.map(line => ' · ' + line)}
    </p>
    <div ref={box} className={styles.tabLines + (onSeek ? ' ' + styles.tabSeek : '')}>
      {lines.map((first, line) => {
        const count = Math.min(perLine, bars - first);
        const width = HEAD + count * barWidth;
        const here = events.map((event, i) => [event, i]).filter(([event]) => lineOf(event) === line);
        return <svg key={first} width={width + 1} height={BEAM + 8} role="img"
          aria-label={count > 1 ? `六线谱，第 ${first + 1} 到 ${first + count} 小节` : `六线谱，第 ${first + 1} 小节`}
          onClick={onSeek && (click => {
            const at = click.clientX - click.currentTarget.getBoundingClientRect().left;
            const nearest = here.reduce((best, [event]) => (!best || Math.abs(x(event) - at) < Math.abs(x(best) - at) ? event : best), null);
            if (nearest) onSeek(nearest.time);
          })}>
          {[1, 2, 3, 4, 5, 6].map(string => <line key={string} className={styles.tabString} x1="0.5" x2={width} y1={y(string)} y2={y(string)} />)}
          {['T', 'A', 'B'].map((letter, i) => <text key={letter} className={styles.tabLetters} x="7" y={y(2) + 2 + i * 1.55 * LINE}>{letter}</text>)}
          {Array.from({ length: count + 1 }, (_, i) => {
            const at = i ? HEAD + i * barWidth : 0.5;
            return <g key={i}>
              <line className={styles.tabBar} x1={at} x2={at} y1={y(1)} y2={BOTTOM} />
              {i < count && <text className={styles.tabNumber} x={i ? at + 3 : 1} y="10">{first + i + 1}</text>}
            </g>;
          })}
          {here.map(([event, i]) => {
            const at = x(event);
            // A whole note has no stem, a half note a short one.
            const stemEnd = event.value >= 8 ? BEAM - 15 : BEAM;
            return <g key={i}>
              {event.notes.map(note => {
                const harmonic = note.how === 'harmonic';
                const text = harmonic ? `<${note.fret}>` : String(note.fret);
                // Where a hammer-on, pull-off or slide starts: the note before it on the string, when that is close by on this line.
                const origin = note.from >= 0 && lineOf(events[note.from]) === line ? events[note.from] : null;
                const from = origin && at - x(origin) <= barWidth / 2 ? origin : null;
                const left = from ? x(from) : at - 20;
                const before = from?.notes.find(n => n.string === note.string)?.fret;
                const lean = before === undefined || note.fret >= before ? 3 : -3;
                return <g key={note.string}>
                  <rect className={styles.tabGap} x={at - text.length * 4 - 1.5} y={y(note.string) - 7} width={text.length * 8 + 3} height="14" />
                  <text className={styles.tabFret} x={at} y={y(note.string) + 4.8} textAnchor="middle">
                    {harmonic ? <><tspan className={styles.tabAngle}>&lt;</tspan>{note.fret}<tspan className={styles.tabAngle}>&gt;</tspan></> : text}
                  </text>
                  {note.artificial && <text className={styles.tabMark} x={at} y={TOP - 20} textAnchor="middle">A.H.</text>}
                  {slurred(note.how) && <>
                    {note.how === 'slide'
                      ? <line className={styles.tabArc} x1={left + 7} x2={at - 7} y1={y(note.string) + lean} y2={y(note.string) - lean} />
                      // An arc over the two numbers, low enough to clear the string above.
                      : <path className={styles.tabArc} d={`M${left} ${y(note.string) - 8.5} Q${(left + at) / 2} ${y(note.string) - 18} ${at} ${y(note.string) - 8.5}`} />}
                    <text className={styles.tabMark} x={(left + at) / 2} y={TOP - 20} textAnchor="middle">{MARK[note.how]}</text>
                  </>}
                </g>;
              })}
              {event.value < 16 && <line className={styles.tabStem} x1={at} x2={at} y1={BOTTOM + 11} y2={stemEnd} />}
              {[3, 6, 12].includes(event.value) && <circle className={styles.tabDot} cx={at + 5} cy={stemEnd - (event.value === 3 ? 10 : 3)} r="1.7" />}
            </g>;
          })}
          {groups.filter(group => lineOf(events[group[0]]) === line).map(group => {
            const at = group.map(i => x(events[i]));
            const sixteenth = group.map(i => events[i].value === 1);
            const beams = [];
            // The beam every note of the group hangs from; a note alone gets a flag.
            beams.push([at[0], group.length > 1 ? at.at(-1) : at[0] + 7, BEAM]);
            // Sixteenths get a second one: joined to the next sixteenth, or a stub toward their neighbour.
            sixteenth.forEach((is, k) => {
              if (!is) return;
              if (sixteenth[k + 1]) beams.push([at[k], at[k + 1], BEAM - 6]);
              else if (!sixteenth[k - 1]) beams.push(k > 0 ? [at[k] - 7, at[k], BEAM - 6] : [at[k], at[k] + 7, BEAM - 6]);
            });
            return <g key={group[0]}>{beams.map(([x1, x2, level], k) =>
              <line key={k} className={styles.tabBeam} x1={x1 - 0.6} x2={x2 + 0.6} y1={level - 1.75} y2={level - 1.75} />)}</g>;
          })}
          <line ref={head => { heads.current[line] = head; }} className={styles.playhead} x1="0" x2="0" y1={y(1) - 9} y2={BOTTOM + 9}
            style={{ visibility: 'hidden' }} />
        </svg>;
      })}
    </div>
    {onSeek && <p className={styles.tabTip}>点谱子从那里开始听</p>}
  </div>;
}
