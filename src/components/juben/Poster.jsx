import { useEffect, useRef, useState } from 'react';
import { paint } from './poster.js';
import { exportOptions, sharePng } from './exports.mjs';
import Icon from './Icon.jsx';

export default function Poster({ canvas, src, book, draft, line, frame, onReady, expand, children }) {
  const image = useRef(null);
  const [loaded, setLoaded] = useState(null);
  const [typeReady, setTypeReady] = useState(false);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const ready = typeReady && (!src || loaded === src) && !!draft;
  const failed = !!src && error === src;

  useEffect(() => {
    // Canvas does not repaint when a font arrives. Wait for the title face
    // once, allowing the system fallback if this webview cannot load it.
    const done = () => setTypeReady(true);
    if (document.fonts?.load) document.fonts.load('400 96px "Ma Shan Zheng"','邀').then(done,done);
    else done();
  }, []);

  useEffect(() => {
    // The server-rendered example may finish loading before React starts.
    if (image.current?.complete && image.current.naturalWidth) setLoaded(src);
    else setLoaded(null);
  }, [src, attempt]);

  useEffect(() => {
    const drawable = ready && (!src || (image.current.complete && image.current.naturalWidth));
    if (drawable) paint(canvas.current, image.current, book, draft);
    onReady(drawable ? frame : null);
  }, [canvas, ready, book, draft, frame, onReady, src]);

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
      <span>长按海报存到相册</span>
      <button type="button" onClick={()=>ref.current.close()}>关闭 <Icon type="close"/></button>
    </div>
  </dialog>;
}

export function SavePoster({ canvas, filename, text, ready, tell, expand }) {
  const [{album,download,share}, setOptions] = useState({download:true});
  useEffect(() => { setOptions(exportOptions(navigator)); }, []);

  async function save(destination) {
    const photos = destination==='album';
    if (photos && album==='press') return expand();
    const blob = await new Promise(resolve => canvas.current.toBlob(resolve,'image/png'));
    if (!blob) return photos ? expand() : tell('导出失败，请重试。');
    const name = filename.replace(/[\\/:*?"<>|]/g, '-') + '.png';
    if (destination!=='download') {
      const file = new File([blob],name,{type:'image/png'});
      const result = await sharePng(navigator,file,photos ? undefined : text);
      if (result==='unavailable') return photos ? expand() : tell('分享失败，请先保存海报。');
      return;
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }

  return <>
    {album && <button className="jb-btn jb-primary jb-album" disabled={!ready} onClick={() => save('album')}>
      <Icon type="image"/>存到相册
    </button>}
    {download && <button className={album ? 'jb-btn' : 'jb-btn jb-primary'} disabled={!ready} onClick={() => save('download')}>
      <Icon type="save"/>{album ? '下载文件' : '保存海报'}
    </button>}
    {share && <button className="jb-btn" disabled={!ready} onClick={() => save('share')}>
      <Icon type="share"/>分享图文
    </button>}
  </>;
}
