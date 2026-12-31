import { useEffect, useMemo, useRef, useState } from 'react';
import { jubenTitle, caption, casting, castLabel, cleanTitle, ensembleDrafts, matchPlay, posterName, resolveCast, validCast } from '../../../lib/juben-flow.mjs';
import ToyStats, { likeLabelZh } from '../ToyStats.jsx';
import { papers, visualChoices } from '../../../lib/juben-art.mjs';
import { artwork, readBook } from './resources.mjs';
import CastingForm from './CastingForm.jsx';
import { editorFor, applyEdit } from '../../../lib/juben-editor.mjs';
import { Writing, Artwork, References } from './Draft.jsx';
import Icon from './Icon.jsx';
import ViewTrend from './ViewTrend.jsx';
import Poster, { LargePoster, SavePoster } from './Poster.jsx';
import './studio.css';

const review = import.meta.env.PUBLIC_HOMESCREEN_API_URL;
const viewsEndpoint = (import.meta.env.PUBLIC_PHOTO_LIKES_API || '').trim() || (import.meta.env.DEV ? '/api/juben-stats' : '');
const api = import.meta.env.DEV ? '/api/juben/' : review && review.replace(/\/review\/?$/, '') + '/juben';
const blank = { title:'', role:'', time:'', place:'', hint:'', simple:false };
const plain = [{title:'有空的话，\n一起开本吧。',quote:'',body:'',end:''}];

// The opening illustration is embedded. Only fetch the selected script's other
// stories, and keep them available when going back and forth between roles.
function useDrafts(book, role, first, example) {
  const [cache, setCache] = useState({});
  const [failed, setFailed] = useState(null);
  const included = book === first && role === first.roles[0];
  const id = book?.id;
  const drafts = cache[id];
  useEffect(() => {
    if (!id || included || drafts || !role) return;
    const controller = new AbortController();
    const timer = setTimeout(() => { setFailed(id); controller.abort(); }, 8000);
    setFailed(null);
    readBook(id, controller.signal)
      .then(data => {
        if (!controller.signal.aborted) setCache(old => ({...old, [id]:data}));
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(id); })
      .finally(() => clearTimeout(timer));
    return () => { clearTimeout(timer); controller.abort(); };
  }, [id, included, drafts, role]);
  return { draft: included ? example : drafts?.[role], references:drafts?.references, notes:drafts?.notes,
    unavailable: failed === id || Boolean(drafts && !drafts[role]) };
}

export default function Studio({ statsId, books, example, firstSources, firstNotes }) {
  const [form, setForm] = useState(blank);
  const [sample, setSample] = useState(0);
  const [stage, setStage] = useState('start');
  const [returnTo, setReturnTo] = useState(null);
  const steps = useRef(new Map());
  const [entries, setEntries] = useState({});
  const [preferred, setPreferred] = useState({});
  const uploads = useRef(new Map());
  useEffect(()=>{
    const urls = uploads.current;
    return ()=>urls.forEach(item=>URL.revokeObjectURL(item.src));
  },[]);
  const [busy, setBusy] = useState(false);
  const [message, tell] = useState('');
  const [ready, setReady] = useState(null);
  const [largeImage, setLargeImage] = useState('');
  const heading = useRef(null);
  const canvas = useRef(null);

  const selected = matchPlay(books, form.title);
  const empty = !returnTo && !form.title.trim() && !form.role.trim();
  const complete = !!cleanTitle(form.title);
  const book = selected || (empty ? books[sample] : undefined);
  const selection = useMemo(()=>resolveCast(selected,form.role),[selected,form.role]);
  const cast = useMemo(()=>empty ? resolveCast(book,book.roles[0]) : selection,[book,empty,selection]);
  const group = cast.count>1;
  const role = cast.names[0] || '待分角';
  const names = cast.names.join('、');
  const recognized = book && (cast.names.length ? cast.names.every(name=>book.roles.includes(name)) : book.roles.includes('待分角'));
  const chosen = recognized ? (group ? 'ensemble' : role) : undefined;
  const invalidCast = !validCast(cast);
  const name = book?.name || cleanTitle(form.title);
  const hint = form.hint;
  // A change in the number of open seats alone should keep the same group
  // text, artwork, edits and profile. The invitation line updates separately.
  const simple = (form.simple || (!api && complete)) && !chosen;
  // A hand-written invitation belongs to the event. Editing its roster should
  // update the recruitment line without discarding the custom story.
  const key = simple ? JSON.stringify([name,'manual']) :
    JSON.stringify([name,group,cast.names,chosen ? '' : hint.trim()]);
  const saved = complete ? entries[key] || {} : {};
  const { draft:source, references, notes, unavailable } = useDrafts(book, chosen, books[0], example);
  const original = useMemo(()=>group ? ensembleDrafts(source,cast.names) : source, [source,group,cast]);
  const custom = saved.lookup;
  const searching = complete && !chosen && !custom && !invalidCast && !simple;
  const choices = simple ? plain : custom?.drafts || original || [];
  const copyEditor = editorFor(saved,'copy',choices);
  const posterEditor = editorFor(saved,'poster',choices);
  const draft = copyEditor.draft;
  const posterDraft = posterEditor.draft;
  const online = !!api && !simple;
  const baseImages = book ? visualChoices(book.id, role, group ? cast : null) : custom || simple ? papers : [];
  const uploaded = uploads.current.get(name);
  const images = [...baseImages,...(saved.generated || []),...(uploaded ? [uploaded] : [])];
  const activeImage = Math.max(0, images.findIndex(item=>item.file === (saved.picture || preferred[name] || choices[posterEditor.tone]?.visual)));
  const picture = images[activeImage];
  const src = picture?.src || (picture && !picture.paper ? artwork(picture.file) : null);
  const paper = picture?.paper;
  const titleWidth = picture?.titleWidth;
  const color = paper?.[2] || book?.color || '#e9c183';
  const time = empty && !form.time && !form.place ? '1.3 周日' : form.time;
  const place = empty && !form.time && !form.place ? '528sj' : form.place;
  const mark = group ? '缺 '+cast.count+' 人' : role;
  const poster = useMemo(() => ({name, color, time, place, cast, mark, paper, titleWidth}), [name, color, time, place, cast, mark, paper, titleWidth]);
  const line = casting(poster, cast, time, place);
  const text = draft ? caption(draft,line) : '';
  const frame = useMemo(() => ({}), [src, line, posterDraft, poster]);
  const start = stage === 'start';
  const story = stage === 'copy';
  const warning = invalidCast ? '每个角色名最多 18 字，多个名字用顿号隔开，人数最多 99 人。' :
    unavailable && chosen ? '角色稿加载失败，请刷新后重试。' : '';
  const [problem, setProblem] = useState('');
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const demo = params.get('demo');
    const play = books.find(b => b.id === demo);
    if (play) {
      const party = params.has('group');
      const demoRole = play.roles.find(role=>role===params.get('role'));
      const role = party ? play.roles.filter(r=>r!=='待分角').slice(0,2).join('、') : demoRole || play.roles[0];
      setForm({...blank,title:play.name,role});
      const view = params.get('view');
      setStage(['start','copy'].includes(view) ? view : 'poster');
    }
  }, []);

  function change(values) {
    const newTitle = values.title !== undefined && values.title !== form.title;
    const newPair = newTitle || (values.role !== undefined && values.role !== form.role);
    if (newPair || values.hint !== undefined) setProblem('');
    setForm(prev => ({...prev,...values, ...(newPair && {hint:''}), ...(newTitle && {simple:false})}));
  }
  function update(values) {
    setEntries(prev => ({...prev, [key]:{...prev[key],...values}}));
  }
  function dispatch(side,action) {
    const editor = side==='copy' ? copyEditor : posterEditor;
    setEntries(prev=>({...prev,[key]:applyEdit(prev[key],side,editor,action)}));
  }
  function show(step) {
    setLargeImage('');
    setForm(step.form);
    setStage(step.stage);
    setReturnTo(step.returnTo);
    tell('');
    requestAnimationFrame(() => {
      if (step.stage !== 'start') heading.current?.focus({preventScroll:true});
      window.scrollTo({top:0,behavior:'instant'});
    });
  }

  // Both editors share one history entry. Back returns to the form, and
  // cancelling a form change restores the last active tab.
  function go(next, overrides = {}) {
    if (busy) return;
    if (next===stage) return;
    if (stage!=='start' && next!=='start') {
      const step = {stage:next,form,returnTo:null};
      const id = history.state?.jubenStep;
      if (steps.current.has(id)) steps.current.set(id,step);
      show(step);
      return;
    }
    const previous = { stage, form, returnTo };
    const step = {
      stage:next,
      form:next === 'start' ? form : {...form,...overrides,title:name,role:cast.count>cast.names.length && group ? form.role : names},
      returnTo:next === 'start' ? previous : null,
    };
    const id = steps.current.size;
    steps.current.set(id, previous);
    steps.current.set(id + 1, step);
    history.replaceState({...history.state, jubenStep:id}, '');
    history.pushState({...history.state, jubenStep:id + 1}, '');
    show(step);
  }
  useEffect(() => {
    function restore(event) {
      const step = steps.current.get(event.state?.jubenStep);
      if (step) show(step);
    }
    window.addEventListener('popstate',restore);
    return () => window.removeEventListener('popstate',restore);
  }, []);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => tell(''), 4000);
    return () => clearTimeout(timer);
  }, [message]);

  function expand() {
    if (!busy && ready === frame && canvas.current) setLargeImage(canvas.current.toDataURL('image/png'));
  }

  function revealPoster() {
    // On phones the preview sits above the controls. Desktop already pins it.
    if (stage==='poster' && window.matchMedia('(max-width:800px)').matches) {
      canvas.current?.scrollIntoView({block:'nearest'});
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      tell('文案已复制');
    } catch {
      const area = document.createElement('textarea');
      area.value = text;
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      tell(ok ? '文案已复制' : '请打开文案，长按或选中复制。');
    }
  }

  async function request(data) {
    const res = await fetch(api, {
      method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify(data), signal:AbortSignal.timeout(150000),
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || '生成未完成，请稍后再试。');
    return result;
  }

  function pick(index) {
    const item = images[index];
    if (baseImages.includes(item) || item === uploaded) setPreferred(previous=>({...previous, [name]:item.file}));
    update({picture:item.file});
  }
  async function upload(file) {
    if (busy) return;
    if (!/^image\/(png|jpeg|webp|avif)$/.test(file.type)) return tell('请选择 JPG、PNG、WebP 或 AVIF 图片。');
    const src = URL.createObjectURL(file);
    setBusy(true);
    try {
      const image = new Image();
      image.src = src;
      await image.decode();
      const item = {src,label:'我的底图',file:'local'};
      if (uploaded) URL.revokeObjectURL(uploaded.src);
      uploads.current.set(name,item);
      setPreferred(previous=>({...previous,[name]:item.file}));
      update({picture:item.file});
      revealPoster();
    } catch {
      URL.revokeObjectURL(src);
      tell('这张图片打不开，换一张试试。');
    } finally { setBusy(false); }
  }

  async function redraw(profile) {
    const result = await request({kind:'image', style:0, ...profile});
    const image = new Image();
    image.src = 'data:image/jpeg;base64,' + result.image;
    await image.decode();
    const previous = saved.generated || [];
    const item = {src:image.src, visual:profile.visual, label:'新画面 '+(previous.length+1), file:'generated-'+previous.length};
    update({generated:[...previous,item],picture:item.file});
  }

  async function generate(kind) {
    if (busy) return;
    setBusy(kind);
    try {
      const profile = custom ? {profile:custom.profile} :
        {play:book.id,...(group ? {group:cast} : {role})};
      const visual = picture?.src ? picture.visual : picture?.file;
      if (kind==='image') {
        const imageKeywords = saved.imageKeywords?.trim();
        await redraw({...profile,visual,...(imageKeywords && {imageKeywords})});
      } else {
        const poster = kind==='poster';
        const editor = poster ? posterEditor : copyEditor;
        const keywords = editor.keywords.trim();
        const result = await request({...profile,kind,style:editor.tone,
          ...(poster && {visual}),...(keywords && {keywords})});
        dispatch(poster?'poster':'copy',{type:'generate',draft:result.draft});
      }
      revealPoster();
      tell(kind === 'image' ? '已更新底图' : kind === 'poster' ? '已更新海报文字' : '已更新文案');
    } catch (e) { tell(e.name === 'Error' ? e.message : '暂时无法生成，原稿已保留。'); }
    finally { setBusy(false); }
  }

  async function proceed(next) {
    if (!searching) return go(next);
    if (!api || busy) return;
    setBusy(next);
    setProblem('');
    try {
      const lookup = await request({kind:'discover', title:name, ...(group ? {group:cast} : {role}), hint:hint.trim()});
      update({lookup});
      go(next);
      if (next === 'poster' && !book) {
        setBusy('image');
        try { await redraw({profile:lookup.profile}); }
        catch (e) { tell((e.name==='Error'?e.message:'专属底图未生成。')+'已保留文案和文字海报。'); }
      }
    } catch (e) {
      setProblem(e.name==='Error' ? e.message : '暂时查不到资料。你也可以补充时代和角色性格。');
    } finally { setBusy(false); }
  }

  return <section className={'jb wrap jb-page-' + stage}>
    {start ? <CastingForm books={books} form={form} cast={selection} change={change} proceed={proceed}
      warning={warning || problem} search={searching} online={!!api} simple={simple} startBlank={()=>go(returnTo?.stage || 'poster',{simple:true})} hasProfile={!!custom} busy={busy}
      returning={returnTo?.stage}
      cancel={() => window.history.back()} loading={invalidCast || (searching ? !api : complete && !draft)}/>
    : <header className="jb-result">
      <h1 className="sr-only">{jubenTitle}</h1>
      <div className="jb-event">
        <button className="jb-link" onClick={()=>go('start')} disabled={busy}><Icon type="back"/>改拼车信息</button>
        <p>{line}</p>
      </div>
      <div role="tablist" aria-label="拼车内容" className="jb-tabs" onKeyDown={e=>{
        const next = {ArrowLeft:story?'poster':'copy', ArrowRight:story?'poster':'copy', Home:'copy', End:'poster'}[e.key];
        if (next) { e.preventDefault(); go(next); }
      }}>
        {['copy','poster'].map(side=><button key={side} role="tab" id={'jb-tab-'+side}
          aria-selected={stage===side} aria-controls="jb-panel" disabled={busy}
          tabIndex={stage===side?0:-1} ref={stage===side?heading:null} onClick={()=>go(side)}>
          {side==='copy'?'拼车文案':'拼车海报'}
        </button>)}
      </div>
    </header>}

    {!start && draft && <div className="jb-content" role="tabpanel" id="jb-panel"
      aria-labelledby={'jb-tab-'+stage}>
      {story && <div className="jb-actions jb-output">
        <button className="jb-btn jb-primary" onClick={copy} disabled={busy}><Icon type="copy"/>复制文案</button>
      </div>}
      <Writing key={stage+key} editor={story?copyEditor:posterEditor} poster={!story} line={line}
        dispatch={action=>dispatch(stage,action)} online={online} busy={busy} generate={generate} onDone={revealPoster}
        useTitle={title=>{dispatch('poster',{type:'edit',fields:{title}}); tell('已设为海报标题');}}/>
      {!story && <Artwork images={images} selected={activeImage} pick={pick} role={mark} upload={upload}
        keywords={saved.imageKeywords || ''} change={imageKeywords=>update({imageKeywords})}
        busy={busy} online={online} generate={generate}/>}
      {!simple && (story || custom) && <References key={key} book={book} cast={cast}
        custom={custom} hint={hint} notes={notes || firstNotes} references={custom?.sources || references || firstSources || []}/>}
    </div>}

    <div className="jb-proof">
      {searching || invalidCast || (!book && !complete) || unavailable && !draft ? <aside className="jb-wait">
        {src && <img src={src} alt="" width="1080" height="1440"/>}
        <h2>{name && <>《{name}》<br/></>}{group ? '缺 '+cast.count+' 人 · ' : ''}{castLabel(cast)}</h2>
        {busy && <p role="status">{hint.trim() ? '正在创作…' : '正在查找角色资料…'}</p>}
      </aside> : <Poster canvas={canvas} src={src} book={poster} draft={posterDraft} line={line} frame={frame} onReady={setReady} expand={!busy && ready===frame ? expand : null}>
        {start && !returnTo && (!complete ? <>
          {empty && <button className="jb-pager" aria-label="上一个示例"
            onClick={() => setSample((sample + books.length - 1) % books.length)}><Icon type="prev"/></button>}
          {empty || selected ? <button className="jb-sample" onClick={() => {
            change({title:name,role:names,time,place});
            window.scrollTo({top:0,behavior:'instant'});
          }}>
            <span>示例 · {name} / {role}</span><strong>填入</strong>
          </button> : <span>示例 · {name} / {role}</span>}
          {empty && <button className="jb-pager" aria-label="下一个示例"
            onClick={() => setSample((sample + 1) % books.length)}><Icon type="next"/></button>}
        </> : images.length>1 ? <>
          <button className="jb-pager" aria-label="上一张底图" disabled={busy}
            onClick={()=>pick((activeImage+images.length-1)%images.length)}><Icon type="prev"/></button>
          <span className="jb-art-label" aria-live="polite">选底图 · {picture.label}　{activeImage+1}/{images.length}</span>
          <button className="jb-pager" aria-label="下一张底图" disabled={busy}
            onClick={()=>pick((activeImage+1)%images.length)}><Icon type="next"/></button>
        </> : <span>海报预览</span>)}
      </Poster>}
      {stage==='poster' && posterDraft && <div className="jb-actions jb-output">
        <SavePoster canvas={canvas} expand={expand} filename={posterName(name,cast)} text={text} ready={!busy && ready===frame} tell={tell}/>
      </div>}
    </div>
    {viewsEndpoint && <ToyStats statsId={statsId} title={jubenTitle} countVisit viewsEndpoint={viewsEndpoint} trend={ViewTrend}
      viewsLabel="{n} 次浏览" likeLabel={likeLabelZh(jubenTitle)} className="jb-stats"/>}
    {largeImage && <LargePoster src={largeImage} close={()=>setLargeImage('')}/>}
    {message && <div className="jb-toast" role="status">{message}</div>}
  </section>;
}
