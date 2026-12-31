import { useRef, useState } from 'react';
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

function VoicePicker({ choices, tone, select, busy }) {
  if (choices.length<2) return null;
  return <div className="jb-voices" role="group" aria-label="文案写法">
    {choices.map((item,index) => {
      const sample = index === 1 && item.title === choices[0].title ? item.quote : item.title;
      const example = (sample || item.quote || item.body.slice(0,22)).replaceAll('\n','');
      return <button key={index} aria-pressed={tone===index} disabled={busy} onClick={() => select(index)}>
        <strong>{voices[index]}</strong><span>{example}</span>
        {tone===index && <Icon type="check" size={16}/>}
      </button>;
    })}
  </div>;
}

export function Story({ draft, edit, line, busy, choices, tone, select, children }) {
  const [writing, setWriting] = useState(choices.length===1 && !draft.body);
  const [excerpt, setExcerpt] = useState('');

  return <>
    <div className="jb-tools">
      <span>{choices.length>1?'选个写法':'自写文案'}</span>
      <button className="jb-link" disabled={busy} onClick={() => { setWriting(!writing); setExcerpt(''); }}>
        <Icon type={writing ? 'check' : 'pen'}/>{writing ? '完成编辑' : '编辑文案'}
      </button>
    </div>
    <VoicePicker choices={choices} tone={tone} busy={busy}
      select={index => { select(index); setExcerpt(''); setWriting(false); }}/>
    {children}
    {writing ? <div className="jb-writing">
      <label>故事正文
        <textarea rows="8" readOnly={busy} value={draft.body} aria-label="故事正文"
          onChange={e => { edit({body:e.target.value}); setExcerpt(''); }}
          onSelect={e => {
            const { value, selectionStart, selectionEnd } = e.target;
            setExcerpt(value.slice(selectionStart, selectionEnd).trim().replace(/\n+/g, ''));
          }}/>
      </label>
      {excerpt && Array.from(excerpt).length <= 30 &&
        <button className="jb-link" onMouseDown={e => e.preventDefault()}
          onClick={() => { edit({title:posterLines(excerpt)}); setExcerpt(''); }}>
          <Icon type="image"/>设为海报标题
        </button>}
      <p className="jb-line">{line}</p>
      <PosterField field="end" draft={draft} edit={edit} busy={busy}/>
    </div> : <article className="jb-story">
      {draft.body && <p>{draft.body}</p>}
      <p className="jb-line">{line}</p>
      {draft.end && <p>{draft.end}</p>}
    </article>}
  </>;
}

export function PosterEditor({ draft, edit, busy, images, selected, pick, choices, tone, select, role, upload }) {
  const file = useRef(null);
  return <>
    {images.length > 0 && <>
      <div className="jb-tools">
        <span>选张底图</span>
        <button className="jb-link" disabled={busy} onClick={()=>file.current.click()}>
          <Icon type="image" size={16}/>用自己的图
        </button>
        <input hidden ref={file} type="file" aria-label="选择本地底图" accept="image/jpeg,image/png,image/webp,image/avif"
          onChange={e=>{const image=e.target.files?.[0]; if (image) upload(image); e.target.value='';}}/>
      </div>
      <div className="jb-scenes" role="group" aria-label="海报画面">
        {images.map((image,i) => <button key={image.file} disabled={busy} aria-pressed={selected===i}
          onClick={() => pick(i)}>
          {image.paper ? <b aria-hidden="true" style={{
            color:image.paper[2],background:'linear-gradient(135deg,'+image.paper[0]+','+image.paper[1]+')'
          }}>{role}</b> : <img src={image.src || artwork(image.file,true)} alt=""/>}
          <span>{image.label}</span>
          {selected===i && <i><Icon type="check" size={14}/></i>}
        </button>)}
      </div>
    </>}
    <details className="jb-manual">
      <summary><Icon type="pen"/>编辑海报文字 <small>{choices.length>1?voices[tone]:''}</small></summary>
      <VoicePicker choices={choices} tone={tone} select={select} busy={busy}/>
      <div className="jb-writing">
        {Object.keys(fields).map(key => <PosterField key={tone+key} field={key} draft={draft} edit={edit} busy={busy}/>)}
      </div>
    </details>
  </>;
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

const flavors = ['纯爱','疯批','征服感','拉扯','嘴硬心软','沙雕','宿命感','克制'];
export function Remix({ kind, busy, generate, saved, update, draft, online, label, inherited = '' }) {
  const text = kind === 'text';
  const keywords = saved.keywords ?? inherited;
  const tags = [...new Set(keywords.split(/[\s、，,；;＋+]+/u).filter(Boolean))];
  function toggle(word) {
    const list = tags.includes(word) ? tags.filter(tag=>tag!==word) : [...tags,word];
    update({keywords:list.join('、')});
  }
  return <div className="jb-remix">
    {online && <details className="jb-preference">
      <summary><Icon type="star" size={16}/>自定义文风 <small>{keywords.trim() || label}</small></summary>
      <div className="jb-tags" role="group" aria-label="文案关键词">
        {flavors.map(word=><button key={word} type="button" aria-pressed={tags.includes(word)}
          disabled={busy || (!tags.includes(word) && [...tags,word].join('、').length>48)}
          onClick={()=>toggle(word)}>{word}</button>)}
      </div>
      <input value={keywords} aria-label="自定义文案关键词" placeholder="自定义关键词" disabled={busy}
        maxLength={48} onChange={e=>update({keywords:e.target.value})}/>
      {text && <button className="jb-btn jb-rewrite" disabled={busy} onClick={()=>generate(kind)}>
        {busy ? '正在写文案…' : keywords.trim() ? '按关键词重写' : '按人设再写一篇'}
      </button>}
    </details>}
    {online && !text && <div className="jb-ai-actions">
      <button className="jb-btn" disabled={busy} onClick={() => generate('poster')}>
        <Icon type="pen"/>{busy === 'poster' ? '正在写海报…' : 'AI 重写文字'}
      </button>
      <button className="jb-btn" disabled={busy} onClick={() => generate('image')}>
        <Icon type="image"/>{busy === 'image' ? '正在绘图…' : 'AI 重绘底图'}
      </button>
    </div>}
    {(saved.previous || saved.draft) && <div className="jb-undo">
      {saved.previous && <button className="jb-link" disabled={busy}
        onClick={() => update({draft:saved.previous,previous:draft,applied:saved.previousStyle,previousStyle:saved.applied,
          ...(text && {lettering:saved.previousLettering,previousLettering:saved.lettering})})}>切回上一稿</button>}
      {saved.draft && <button className="jb-link" disabled={busy}
        onClick={() => update({draft:null,previous:draft,applied:'',previousStyle:saved.applied,
          ...(text && {lettering:null,previousLettering:saved.lettering})})}>恢复原稿</button>}
    </div>}
  </div>;
}
