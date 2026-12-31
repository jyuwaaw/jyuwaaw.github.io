import { useEffect, useId, useRef, useState } from 'react';
import { voices } from '../../../lib/juben-art.mjs';
import { posterLines } from '../../../lib/juben-flow.mjs';
import { artwork } from './resources.mjs';
import Icon from './Icon.jsx';

const fields = { title:'海报标题', quote:'对白', end:'落款' };

function PosterField({ field, draft, edit, busy }) {
  const [hint,setHint] = useState(false);
  const max = field === 'title' ? 15 : 24;
  return <label>{fields[field]}
    <textarea value={draft[field]} readOnly={busy} rows="2" aria-label={fields[field]}
      onChange={e => {
        const value = posterLines(e.target.value, max, max);
        const rows = value.split('\n');
        const valid = rows.length <= 2 && rows.every(row => Array.from(row).length <= max);
        setHint(!valid);
        if (valid) edit({[field]: value});
      }}/>
    {hint && <span className="jb-error" role="status">最多两行，每行 {max} 字。请缩短后再试。</span>}
  </label>;
}

const wordSuggestions = ['纯爱','疯批','征服感','拉扯','嘴硬心软','沙雕','宿命感','克制'];
const imageSuggestions = ['雨夜','薄雾','暖光','冷色调','电影感','水墨','远景','人物靠右'];
const actions = {
  text:['AI 重写文案','正在写文案…'],
  poster:['AI 重写文字','正在写文字…'],
  image:['AI 重绘底图','正在绘图…'],
};

function KeywordAction({ kind, value, change, busy, generate }) {
  const [open, setOpen] = useState(false);
  const input = useRef(null);
  const area = useRef(null);
  const art = kind==='image';
  const label = art ? '画面关键词' : '文风关键词';
  const max = art ? 64 : 48;
  const suggestions = art ? imageSuggestions : wordSuggestions;
  const tags = value.split(/[、，,；;＋+]+/u).map(tag=>tag.trim()).filter(Boolean);
  function nextValue(word) {
    return (tags.includes(word) ? tags.filter(tag=>tag!==word) : [...tags,word]).join('、');
  }

  useEffect(()=>{
    if (!open) return;
    area.current.scrollIntoView({block:'nearest'});
    // Close after the click lands so collapsing the list can't move its target.
    function outside(event) {
      if (!area.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('click',outside);
    return ()=>document.removeEventListener('click',outside);
  },[open]);

  return <div className="jb-remix" ref={area} onKeyDown={e=>{
    if (e.key==='Escape' && open) { input.current.focus(); setOpen(false); }
    if (e.key==='Tab' && open) requestAnimationFrame(()=>{
      if (!area.current?.contains(document.activeElement)) setOpen(false);
    });
  }}>
    <div className="jb-keyword">
      <input ref={input} value={value} aria-label={label} placeholder={art ? '自定义画面' : label}
        maxLength={max} disabled={busy} onFocus={()=>setOpen(true)} onClick={()=>setOpen(true)}
        onChange={e=>change(e.target.value)}/>
      <button aria-label={label+'推荐'} aria-expanded={open} disabled={busy} onClick={()=>setOpen(!open)}>
        <Icon type="down" size={16}/>
      </button>
    </div>
    <button className="jb-btn" disabled={busy} onClick={()=>{setOpen(false); generate(kind);}}>
      <Icon type="star" size={16}/>{actions[kind][busy===kind ? 1 : 0]}
    </button>
    {open && <div className="jb-tags" role="group" aria-label={label+'选项'}>
      {suggestions.map(word=><button key={word} aria-pressed={tags.includes(word)}
        disabled={busy || nextValue(word).length>max} onClick={()=>change(nextValue(word))}>{word}</button>)}
    </div>}
  </div>;
}

function VoicePicker({ editor, select, busy, poster }) {
  const name = useId();
  const { choices, tone } = editor;
  if (choices.length<2) return null;
  return <div className="jb-voices" role="radiogroup" aria-label={poster ? '海报写法' : '文案写法'}>
    {choices.map((item,index)=><label key={index}>
      <input type="radio" name={name} value={index} checked={tone===index} disabled={busy}
        aria-label={voices[index]} aria-describedby={poster ? undefined : name+'-'+index}
        onChange={()=>select(index)}/>
      <strong>{voices[index]}</strong>
      {!poster && <span id={name+'-'+index}>{item.body?.split('\n')[0] || item.end || '空白文案'}</span>}
    </label>)}
  </div>;
}

export function Writing({ poster, editor, dispatch, line, useTitle, busy, online, generate, onDone }) {
  const {draft, tone, choices, modified, undo, keywords} = editor;
  const [writing, setWriting] = useState(choices.length===1 && !draft.body);
  const [excerpt, setExcerpt] = useState('');
  const edit = fields=>dispatch({type:'edit',fields});
  function choose(action) {
    setExcerpt('');
    dispatch(action);
  }
  return <section className="jb-wording">
    <div className="jb-tools">
      <h2>{poster ? '海报文字' : '群发文案'}</h2>
      <button className="jb-link" disabled={busy} aria-expanded={writing}
        onClick={e=>{
          if (writing) onDone();
          else if (window.matchMedia('(max-width:800px)').matches) {
            e.currentTarget.closest('.jb-wording').scrollIntoView({block:'start'});
          }
          setWriting(!writing);
          setExcerpt('');
        }}>
        <Icon type={writing ? 'check' : 'pen'} size={16}/>{writing ? '完成编辑' : poster ? '编辑文字' : '编辑文案'}
      </button>
    </div>
    <VoicePicker editor={editor} poster={poster} busy={busy} select={tone=>choose({type:'select',tone})}/>
    {online && <KeywordAction kind={poster?'poster':'text'} value={keywords}
      change={value=>dispatch({type:'keywords',value})} generate={kind=>{setExcerpt(''); generate(kind);}} busy={busy}/>}
    {writing && <div className="jb-writing" key={tone}>
      {poster ? Object.keys(fields).map(key=>
        <PosterField key={key} field={key} draft={draft} edit={edit} busy={busy}/>) : <>
        <label>故事正文
          <textarea rows="8" readOnly={busy} value={draft.body} aria-label="故事正文"
            onChange={e=>{edit({body:e.target.value}); setExcerpt('');}}
            onSelect={e=>{
              const { value, selectionStart, selectionEnd } = e.target;
              setExcerpt(value.slice(selectionStart,selectionEnd).trim().replace(/\n+/g,''));
            }}/>
        </label>
        {excerpt && Array.from(excerpt).length<=30 &&
          <button className="jb-link" disabled={busy} onMouseDown={e=>e.preventDefault()}
            onClick={()=>{useTitle(posterLines(excerpt)); setExcerpt('');}}>
            <Icon type="image"/>设为海报标题
          </button>}
        <p className="jb-line">{line}</p>
        <PosterField field="end" draft={draft} edit={edit} busy={busy}/>
      </>}
    </div>}
    {(modified || undo) && <div className="jb-undo">
      {undo && <button className="jb-link" disabled={busy} onClick={()=>choose({type:'undo'})}>{undo}</button>}
      {modified && <button className="jb-link" disabled={busy} onClick={()=>choose({type:'reset'})}>恢复原稿</button>}
    </div>}
    {!writing && !poster && <article className="jb-story">
      {draft.body && <p>{draft.body}</p>}
      <p className="jb-line">{line}</p>
      {draft.end && <p>{draft.end}</p>}
    </article>}
  </section>;
}

export function Artwork({ images, selected, pick, role, upload, keywords, change, busy, online, generate }) {
  const file = useRef(null);
  return <section className="jb-artwork">
    <div className="jb-tools">
      <h2>海报底图</h2>
      <button className="jb-link" disabled={busy} onClick={()=>file.current.click()}>
        <Icon type="image" size={16}/>上传底图
      </button>
      <input hidden ref={file} type="file" aria-label="选择本地底图" accept="image/jpeg,image/png,image/webp,image/avif"
        onChange={e=>{const image=e.target.files?.[0]; if (image) upload(image); e.target.value='';}}/>
    </div>
    <div className="jb-scenes" role="group" aria-label="海报画面">
      {images.map((image,i)=><button key={image.file} disabled={busy} aria-pressed={selected===i}
        onClick={()=>pick(i)}>
        {image.paper ? <b aria-hidden="true" style={{
          color:image.paper[2],background:'linear-gradient(135deg,'+image.paper[0]+','+image.paper[1]+')'
        }}>{role}</b> : <img src={image.src || artwork(image.file,true)} alt=""/>}
        <span>{image.label}</span>
        {selected===i && <i><Icon type="check" size={14}/></i>}
      </button>)}
    </div>
    {online && <KeywordAction kind="image" value={keywords} change={change} busy={busy} generate={generate}/>}
  </section>;
}

export function References({book, cast, custom, hint, notes, references}) {
  const angles = book && !custom && !book.seatsOnly ?
    cast.names.map(name => name + ' · ' + (notes?.angles?.[name] || book.moods[book.roles.indexOf(name)])) : [];
  const note = custom && (references.length ? custom.angle : hint);
  return <details className="jb-origin">
    <summary>{custom && !references.length ? '按你的描述创作' : '查看创作依据'}</summary>
    {book && <p>《{book.name}》 · {book.era}</p>}
    {notes?.background && !custom && <p>{notes.background}</p>}
    {custom?.scene && references.length>0 && <p>{custom.scene}</p>}
    {!!angles.length && angles.map(angle=><p key={angle}>{angle}</p>)}
    {note && <p>{note}</p>}
    {!!references.length && <p>资料可能含剧透</p>}
    {!!references.length && <div className="jb-sources">
      {references.map((url,i)=><a key={url} href={url} target="_blank" rel="noreferrer">{new URL(url).hostname.replace(/^www\./,'')} {i+1} ↗</a>)}
    </div>}
  </details>;
}
