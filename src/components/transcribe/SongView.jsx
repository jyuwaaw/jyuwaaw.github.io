import { memo, useEffect, useRef, useState } from 'react';
import { VOICES } from '@/lib/transcribe-voices.mjs';
import { mountSong } from './song-editor.js';
import styles from './transcribe.module.css';
import look from './song.module.css';

// A whole song as a result, laid out by what someone does with it, in this order:
// listen (what plays, on what voice, where in the song), read along (the chords, the numbers or the staff), correct a note
// (a mode of its own, with buttons a tablet can use), take it away (the downloads, last).
// Everything that moves is song-editor.js; this is its frame, drawn once per song so that React leaves the
// editor's own changes alone.
function SongView({ data, base }) {
  const root = useRef(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true, takeDown = null;
    setFailed(false);
    import('abcjs').then(module => {
      if (!current) return;
      takeDown = mountSong(root.current, data, { abcjs: module.renderAbc ? module : module.default, base, classes: look });
    }).catch(error => { console.error(error); if (current) setFailed(true); });
    return () => { current = false; takeDown?.(); };
  }, [data, base]);

  const sung = data.kind !== 'piano';
  const facts = [sung ? `唱的旋律 ${data.notes.length} 个音` : `${data.notes.length} 个音`, data.part && `伴奏 ${data.part.length} 个音`,
    // A piano piece whose tempo and meter have not been asked for yet shows none: the score is set on a guess.
    data.named !== false && `${data.tempo} 拍/分`, data.named !== false && `${data.meter} 拍`, sung && (data.capo ? `吉他变调夹 ${data.capo} 品` : '吉他不用变调夹')].filter(Boolean);
  return <div ref={root} className={look.song}>
    <div className={styles.resultHead}>
      <h2>{data.title}</h2>
      <span className={styles.badge}>{data.own ? '整首' : '示例 · 整首'}</span>
      <span className={styles.tally}>{facts.join(' · ')}</span>
    </div>
    <p className={look.sub}>{data.sub ? data.sub.replace(/[。.]\s*$/, '') + '。' : ''}{data.writtenShift ? '旋律按高八度记，实际唱的低一个八度。' : ''}</p>
    {failed && <p className={styles.error}>乐谱没画出来，刷新再试一次。</p>}

    <div className={look.dock} data-el="dock">
      <div className={look.listen}>
        <button type="button" data-el="play" className={styles.playButton}>▶ 播放</button>
        <div className={styles.modes} role="group" aria-label="听什么">
          <button type="button" data-mode="original">原声</button>
          <button type="button" data-mode="notes">扒出来的</button>
          <button type="button" data-mode="both">一起</button>
        </div>
        <label className={styles.voice}>音色<select data-el="voice" defaultValue="built-in">
          {VOICES.map(voice => <option key={voice.id} value={voice.id}>{voice.label}</option>)}</select>
          <span data-el="voice-note" role="status" /></label>
        <span data-el="clock" className={look.clock}>0:00</span>
      </div>
      <div data-el="timeline" className={look.timeline} role="slider" tabIndex={0} aria-label="位置" aria-valuemin={0} aria-valuemax={100} aria-valuenow={0} />
      <div className={look.switches}>
        {sung && <div className={styles.views} role="group" aria-label="怎么看">
          <button type="button" data-view="chords">和弦谱</button>
          <button type="button" data-view="jianpu">简谱</button>
          <button type="button" data-view="score">五线谱</button>
        </div>}
        <button type="button" data-el="edit" data-only="notes" className={look.editToggle}>修改音符</button>
      </div>
      <div className={look.editBar} data-only="edit">
        <strong data-el="status">点谱上的一个音或休止符</strong>
        <div className={look.pad}>
          <span><button type="button" data-act="down" title="键盘 ↓">↓ 低半音</button><button type="button" data-act="up" title="键盘 ↑">↑ 高半音</button></span>
          <span><button type="button" data-act="left" title="键盘 ←">← 提前</button><button type="button" data-act="right" title="键盘 →">推后 →</button></span>
          <span><button type="button" data-act="shorter" title="键盘 Option+←">变短</button><button type="button" data-act="longer" title="键盘 Option+→">变长</button></span>
          <span><button type="button" data-act="remove" title="键盘 Delete">删掉</button><button type="button" data-act="add" title="键盘 A">在光标处加一个音</button></span>
          <span><button type="button" data-act="undo" title="键盘 ⌘Z">撤销</button><button type="button" data-act="redo" title="键盘 ⇧⌘Z">重做</button><button type="button" data-act="reset">全部恢复原样</button></span>
        </div>
        <span data-el="count" className={look.count} />
        <details className={look.keys}>
          <summary>键盘快捷键</summary>
          <p><kbd>↑</kbd> <kbd>↓</kbd> 升降半音，加 <kbd>Shift</kbd> 是八度 · <kbd>←</kbd> <kbd>→</kbd> 挪一格 · <kbd>Option</kbd>+<kbd>←</kbd> <kbd>→</kbd> 变短变长 · <kbd>Delete</kbd> 删掉 · <kbd>A</kbd> 加一个音 · <kbd>⌘Z</kbd> 撤销 · <kbd>⇧⌘Z</kbd> 重做 · <kbd>Esc</kbd> 取消选中。一格是一个十六分音符。挪一个音时，它前后的音会跟着接上，不留空。</p>
        </details>
      </div>
    </div>

    <div className={look.stage}>
      {sung && <div data-panel="chords">
        {/* How the chords are written sits with the chords, not in the dock: it is set once, and the dock keeps one height. */}
        {data.capo > 0 && <div className={look.shapes}><div className={styles.modes} role="group" aria-label="和弦怎么写">
          <button type="button" data-shape="real">实际和弦</button>
          <button type="button" data-shape="capo">变调夹 {data.capo} 品的指型</button>
        </div></div>}
        <div data-el="chords" />
        <p className={look.tip}>一格是一小节，点哪格就从哪里放。灰色的是上一小节的和弦还在响。</p>
      </div>}
      {sung && <div data-panel="jianpu">
        <div className={`${look.paper} ${look.jianpu}`}><div data-el="jianpu" /></div>
        <p className={look.tip}>简谱只记唱的旋律：1 是这个调的主音，数字上下的点是高低八度。点任何一处就从那里放；扒错的音点上面的「修改音符」来改。{data.part ? '伴奏弹的音在五线谱里。' : ''}</p>
      </div>}
      <div data-panel="score">
        <div className={look.paper}><div data-el="paper" aria-label="乐谱" /></div>
        <p className={look.tip}>点谱上任何一处，就从那里放。扒错的音可以自己改：点上面的「修改音符」。</p>
      </div>
    </div>

    {/* To keep: first what anyone can open (a PDF, pictures of the sheet on show), then the files for music software. */}
    <div className={`${styles.footer} ${look.keep}`}>
      <button type="button" data-keep="pdf">存成 PDF</button>
      <button type="button" data-keep="png">保存图片</button>
      <span data-el="keep-note" className={look.keepNote} aria-live="polite">存的是现在看的这种谱</span>
    </div>
    <div className={styles.footer}>
      <button type="button" data-el="save-midi">下载 MIDI</button>
      <button type="button" data-el="save-abc">下载 ABC 谱</button>
      <button type="button" data-el="save-notes">下载音符</button>
      <span className={styles.credit}>{data.own ? (data.kept === false ? '这首还没存进这个浏览器' : '这首谱子和录音只存在这个浏览器里') : data.audio ? '本地演示：原声文件只在这台电脑上，不会进网站' : '这里只有扒出来的谱子，没有原声录音'}</span>
    </div>
  </div>;
}

export default memo(SongView);
