import { useEffect, useRef, useState } from 'react';
import { paint } from './poster.js';
import Icon from './Icon.jsx';

export default function Poster({ canvas, src, book, draft, line, frame, onReady, expand, children }) {
  const image = useRef(null);
  const [loaded, setLoaded] = useState(null);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const ready = (!src || loaded === src) && !!draft;
  const failed = !!src && error === src;

  useEffect(() => {
    // The server-rendered example may finish loading before React starts.
    if (image.current?.complete && image.current.naturalWidth) setLoaded(src);
    else setLoaded(null);
  }, [src, attempt]);

  useEffect(() => {
    const drawable = ready && (!src || (image.current.complete && image.current.naturalWidth));
    if (drawable) paint(canvas.current, image.current, book, draft, line);
    onReady(drawable ? frame : null);
  }, [canvas, ready, book, draft, line, frame, onReady, src]);

  return <figure className="jb-poster">
    <div className="jb-print" aria-busy={!ready && !failed}>
      {src && <img key={attempt} ref={image} src={src} alt="" width="1080" height="1440"
        onLoad={() => { setError(null); setLoaded(src); }} onError={() => setError(src)}
        style={{visibility: ready || failed ? 'hidden' : 'visible'}}/>}
      <canvas ref={canvas} width="1080" height="1440" role="img"
        aria-label={draft ? [draft.title, draft.quote, line, draft.end].join(' ') : '正在排版'}
        style={{visibility: ready ? 'visible' : 'hidden'}}/>
      {ready && expand && <button type="button" className="jb-expand" aria-label="查看大图，长按保存" onClick={expand}/>}
      {failed && <button className="jb-btn" onClick={() => { setError(null); setAttempt(attempt + 1); }}>重新加载底图</button>}
    </div>
    {children && <figcaption>{children}</figcaption>}
  </figure>;
}

// Mobile webviews may skip the download attribute on blob URLs. Put the
// final, lettered PNG in an image element so the OS can save it directly.
export function LargePoster({ src, close }) {
  const ref = useRef(null);
  useEffect(()=>{ ref.current.showModal(); },[]);
  return <dialog className="jb-large" ref={ref} aria-label="拼车海报大图"
    onClick={e=>{if(e.target===e.currentTarget) ref.current.close();}} onClose={close}>
    <img src={src} alt="排版完成的拼车海报" width={1080} height={1440}/>
    <div>
      <button type="button" onClick={()=>ref.current.close()}>关闭 <Icon type="close"/></button>
    </div>
  </dialog>;
}

export function SavePoster({ canvas, filename, text, ready, tell, expand }) {
  const [share, setShare] = useState(false);
  useEffect(() => {
    setShare(Boolean(navigator.canShare?.({files:[new File([''], 'poster.png', {type:'image/png'})]})));
  }, []);

  async function save(send) {
    if (!send && /MicroMessenger/i.test(navigator.userAgent)) return expand();
    const blob = await new Promise(resolve => canvas.current.toBlob(resolve));
    if (!blob) return tell('导出失败，请重试。');
    const name = filename.replace(/[\\/:*?"<>|]/g, '-') + '.png';
    if (send) {
      try { await navigator.share({files:[new File([blob], name, {type:'image/png'})], text}); }
      catch (e) { if (e.name !== 'AbortError') tell('分享失败，请先保存海报。'); }
      return;
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }

  return <>
    <button className="jb-btn jb-primary" disabled={!ready} onClick={() => save(false)}><Icon type="save"/>保存海报</button>
    {share && <button className="jb-btn jb-square" aria-label="分享图文" disabled={!ready} onClick={() => save(true)}>
      <Icon type="share"/>
    </button>}
  </>;
}
