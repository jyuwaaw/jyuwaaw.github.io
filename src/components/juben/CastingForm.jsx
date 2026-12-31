import { useEffect, useId, useRef, useState } from 'react';
import { jubenTitle, cleanTitle, matchPlay, maxRoster, roleOptions, suggestions } from '../../../lib/juben-flow.mjs';
import { artwork } from './resources.mjs';
import Icon from './Icon.jsx';

function Picker({ label, value, placeholder, items, onChange, onPick, field, maxLength, error, onNext, children, fixed, allowMultiple, custom }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [editing, setEditing] = useState(false);
  const [composition, setComposition] = useState(null);
  const composing = composition !== null;
  const [limit, setLimit] = useState(16);
  const options = open && !fixed ? items(editing ? value : '', limit) : [];
  if (custom && open && !fixed) options.unshift({name:custom,custom:true});
  const exact = editing && value && (custom && !allowMultiple
    ? options.length === 2 && !!matchPlay(options.slice(1), value)
    : options.length === 1 && options[0].name === value.trim() && !options[0].note);
  const expanded = open && !composing && !exact && options.length > 0;
  const current = expanded && active >= 0 ? options[active] : null;
  const menu = useRef(null);

  // A software keyboard can leave less room below the role field than above.
  useEffect(() => {
    if (!expanded) return;
    function position() {
      if (!field.current || !menu.current) return;
      const viewport = window.visualViewport;
      const { top, bottom } = field.current.getBoundingClientRect();
      const above = top - (viewport?.offsetTop ?? 0) - 100;
      const below = (viewport?.height ?? window.innerHeight) + (viewport?.offsetTop ?? 0) - bottom - 12;
      const flip = below < 225 && above > below;
      menu.current.classList.toggle('jb-above', flip);
      menu.current.style.maxHeight = Math.max(102, Math.min(320, flip ? above : below)) + 'px';
    }
    position();
    const viewport = window.visualViewport || window;
    viewport.addEventListener('resize', position);
    return () => viewport.removeEventListener('resize', position);
  }, [expanded,field]);

  function choose(item) {
    setOpen(false);
    field.current.blur();
    onPick(item);
  }

  function navigate(event) {
    if (composing || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      setOpen(false);
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && options.length) {
      event.preventDefault();
      setOpen(true);
      const n = options.length;
      const next = event.key === 'ArrowDown' ? (active + 1) % n : (active <= 0 ? n - 1 : active - 1);
      setActive(next);
      if (next >= limit - 1) setLimit(limit + 16);
      requestAnimationFrame(() => document.getElementById(id + '-' + next)?.scrollIntoView({ block: 'nearest' }));
    } else if (event.key === 'Enter' && current) {
      event.preventDefault();
      choose(current);
    } else if (event.key === 'Enter' && onNext && cleanTitle(value)) {
      event.preventDefault();
      onNext();
    }
  }

  return <div className="jb-field">
    <div className="jb-field-heading"><label htmlFor={id}>{label}</label>{children}</div>
    <div className="jb-combo">
      <Icon type={allowMultiple ? 'cast' : 'script'} size={20}/>
      <input id={id} value={composition ?? value} ref={field} placeholder={placeholder} maxLength={maxLength}
        enterKeyHint={onNext ? 'next' : 'done'}
        role="combobox" autoComplete="off" aria-autocomplete="list" aria-expanded={expanded}
        aria-controls={expanded ? id + '-options' : undefined} aria-activedescendant={current ? id + '-' + active : undefined}
        aria-invalid={!!error} aria-describedby={error ? id + '-error' : undefined}
        onFocus={e => {
          setEditing(false);
          setLimit(16);
          setOpen(true);
          setActive(-1);
          if (!allowMultiple) e.target.select();
        }}
        onClick={() => { if (exact) setEditing(false); setOpen(true); }}
        onBlur={() => { setActive(-1); setOpen(false); }}
        onChange={e => {
          setLimit(16);
          if (menu.current) menu.current.scrollTop = 0;
          setActive(-1);
          setEditing(true);
          setOpen(true);
          if (composing || e.nativeEvent.isComposing) setComposition(e.target.value);
          else onChange(e.target.value);
        }}
        onKeyDown={navigate}
        onCompositionStart={e => setComposition(e.target.value)}
        onCompositionEnd={e => { setComposition(null); onChange(e.target.value); }}
      />
      {(!fixed || value) && <button type="button" className="jb-field-icon" tabIndex={-1}
        aria-label={value ? '清空' + label : '选择' + label}
        onMouseDown={e => e.preventDefault()}
        onClick={() => {
          if (value) onChange('');
          if (expanded && !value) return setOpen(false);
          field.current.focus();
          setOpen(true);
          setEditing(false);
          setActive(-1);
        }}>
        <Icon type={value ? 'close' : 'down'}/>
      </button>}
      {expanded && <ul className="jb-options" ref={menu} role="listbox" id={id + '-options'} aria-label={label}
        onScroll={e => {
          const el = e.currentTarget;
          if (options.length >= limit && el.scrollTop + el.clientHeight > el.scrollHeight - 80) setLimit(limit + 16);
        }}>
        {options.map((item, i) => <li key={(item.book?.id || '') + item.name} role="option"
          className={item.custom ? "jb-free-choice" : undefined} id={id + '-' + i} aria-selected={active === i}
          onMouseDown={e => e.preventDefault()} onClick={() => choose(item)}>
          {item.custom && <Icon type="plus" size={16}/>}
          {item.id && <img src={artwork(item.id,true)} width="31" height="39" loading="lazy" alt=""/>}
          <span>{item.name}</span>
          {item.era && <small>{item.era.split(' · ')[0]}</small>}
          {item.note && <small>{item.note}</small>}
          {value.trim() === item.name && <Icon type="check"/>}
        </li>)}
      </ul>}
    </div>
    {error && <span id={id + '-error'} className="jb-error">{error}</span>}
  </div>;
}

export default function CastingForm({ books, form, cast, change, proceed, warning, loading, returning, cancel, search, busy, hasProfile, simple, online, startBlank }) {
  const title = useRef(null);
  const role = useRef(null);
  const [manualBook, setManualBook] = useState(false);
  const [manualRole, setManualRole] = useState(false);
  const [details, setDetails] = useState(Boolean(returning || form.time || form.place));
  const [error, setError] = useState('');
  const current = matchPlay(books, form.title);
  const hint = form.hint;
  const openSeats = cast.count - cast.names.length;
  const roles = current?.roles.filter(name=>name!=='待分角');
  const extra = current ? cast.names.filter(name=>!roles.includes(name)) : [];
  const preference = current && !current.seatsOnly && cast.names.length===1 &&
    current.moods?.[current.roles.indexOf(cast.names[0])];
  function toggle(name) {
    const names = cast.names.includes(name) ? cast.names.filter(n=>n!==name) : [...cast.names,name];
    if (form.role.trim() && openSeats>0) names.push(openSeats+'人待分角');
    change({role:names.join('、')});
  }

  function enterTitle(value) {
    setError('');
    const switching = hasProfile || (current && matchPlay(books, value) !== current) ||
      (!current && form.title && matchPlay(books,value) && cast.names.length && !cast.names.every(n=>matchPlay(books,value).roles.includes(n)));
    if (switching || !current && matchPlay(books,value)) setManualRole(false);
    if (!value && !manualBook) setManualRole(false);
    change({ title: value, ...(switching ? { role: '' } : {}) });
  }

  function submit(stage) {
    if (!cleanTitle(form.title)) {
      setError('title');
      title.current.focus();
    } else if (!loading) {
      role.current?.blur();
      proceed(stage);
    }
  }

  return <form className="jb-form" onSubmit={e => {
    e.preventDefault();
    submit(e.nativeEvent.submitter?.value || returning || 'copy');
  }}>
    {returning ? <div className="jb-form-heading">
      <h1>拼车信息</h1>
      <button className="jb-link" type="button" onClick={cancel} disabled={busy}>取消</button>
    </div> : <h1 className="jb-title">{jubenTitle}<span className="jb-seal" aria-hidden="true">邀</span></h1>}
    <fieldset disabled={busy}>
    <Picker field={title} label="剧本名" placeholder={manualBook?"输入自定义剧本名":"搜索或自定义剧本"} fixed={manualBook} custom="自定义剧本" maxLength={30} value={form.title}
      items={(query, limit) => suggestions(books, query, limit)} error={error === 'title' && '先填一下剧本名'}
      onNext={() => { title.current.blur(); role.current?.focus(); }} onChange={enterTitle} onPick={book => {
        if (book.custom) {
          if (current) enterTitle('');
          setManualBook(true);
          requestAnimationFrame(()=>title.current?.focus());
        } else enterTitle(book.name);
      }}>
      {!manualBook && current && <small>{current.era}</small>}
      {manualBook && <button className="jb-link" type="button" onClick={()=>{setManualBook(false);title.current.focus()}}>返回选本</button>}
    </Picker>
    {current ? <div className="jb-field">
      <div className="jb-field-heading">
        <span>还缺谁 {cast.names.length>0 && <small>已选 {cast.count} 人</small>}</span>
        <button type="button" className="jb-link" aria-expanded={manualRole} onClick={()=>{
          setManualRole(!manualRole);
          if (!manualRole) {
            const value = form.role.trimEnd();
            if (value && !/[、，,；;/／+＋|｜]$/.test(value) && value.length<maxRoster) change({role:value+'、'});
            requestAnimationFrame(()=>{
              const el=role.current;
              el?.focus();
              if (el) el.setSelectionRange(el.value.length,el.value.length);
            });
          }
        }}><Icon type={manualRole?"minus":"plus"} size={14}/>{manualRole?"收起输入":"自定义角色"}</button>
      </div>
      <div className={'jb-role-list'+([...roles,...extra].some(n=>n.length>5)?' jb-wide':'')} role="group" aria-label="还缺谁">
        {[...roles,...extra].map(name=><button type="button" key={name} onClick={()=>toggle(name)} aria-pressed={cast.names.includes(name)}>
          {cast.names.includes(name) && <Icon type="check" size={14}/>}{name}
        </button>)}
      </div>
      {manualRole && <label className="jb-extra">自定义角色名
        <input ref={role} aria-label="自定义角色名" value={form.role} maxLength={maxRoster}
          placeholder="角色一、角色二" onChange={e=>change({role:e.target.value})}/>
      </label>}
      {current.id==='zero' && <p className="jb-assigned">临时席位 · 角色名待核实</p>}
      {cast.count===1 && preference && <p className="jb-assigned">{cast.names[0]}视角 · {preference}</p>}
    </div> : <Picker field={role} label="还缺谁" placeholder="角色一、角色二" maxLength={maxRoster} value={form.role}
      fixed={manualRole || !!cleanTitle(form.title)} allowMultiple custom="自定义角色"
      items={(query,limit)=>roleOptions(books,form.title,query,limit).map(item=>({...item,note:item.book?.name}))}
      onChange={value=>{setError("");change({role:value})}} onPick={item=>{
        setError("");
        if(item.custom) {
          setManualRole(true);
          requestAnimationFrame(()=>role.current?.focus());
        } else change({title:item.book?.name??form.title,role:item.name==="待分角"?"":item.name});
      }}>
      {manualRole && !cleanTitle(form.title) && <button className="jb-link" type="button"
        onClick={()=>{setManualRole(false);role.current?.focus()}}>返回选角</button>}
    </Picker>}
    {openSeats>0 && current && form.role.trim() && <p className="jb-assigned">{cast.names.length ? '另 ' : ''}{openSeats} 人待分角</p>}
    {warning && <p className="jb-error" role="alert">{warning}</p>}
    {(search && !loading || hasProfile) && <div className="jb-discover">
      <label>角色印象（选填）
        <input value={hint} onChange={e=>change({hint:e.target.value})} maxLength={96} placeholder="古风朝堂、嘴硬心软、护短"/>
      </label>
    </div>}
    {simple && online && <button type="button" className="jb-link jb-basic" onClick={()=>change({simple:false})}>改用角色查询</button>}
    <button type="button" className="jb-link jb-add" aria-expanded={details} onClick={() => setDetails(!details)}>
      <Icon type={details ? 'minus' : form.time || form.place ? 'pen' : 'plus'} size={16}/>
      {details ? '收起时间和地点' : [form.time, form.place].filter(Boolean).join(' · ') || '添加时间和地点'}
    </button>
    {details && <div className="jb-session">
      <label>开场时间<input maxLength={20} value={form.time} placeholder="例：周日 12pm"
        onChange={e => change({ time:e.target.value })}/></label>
      <label>地点<input maxLength={18} value={form.place} placeholder="例：528sj"
        onChange={e => change({ place:e.target.value })}/></label>
    </div>}
    {loading && !warning && <small role="status">正在加载角色文案…</small>}
    <div className="jb-actions">
      {returning ?
        <button className="jb-btn jb-primary" value={returning} disabled={loading}>{busy ? '正在创作…' : search ? (hint.trim() ? '按描述创作' : '查资料并更新') : '保存修改'} <Icon type="arrow"/></button>
      : <>
        <button className="jb-btn jb-primary" value="copy" disabled={loading}><Icon type="nib" size={18}/>{busy==='copy' ? '正在创作…' : search && !hint.trim() ? '查资料写文案' : simple ? '自己写文案' : '写拼车文案'}</button>
        <button className="jb-btn" value="poster" disabled={loading}><Icon type="image"/>{busy==='poster' ? '正在创作…' : search && !hint.trim() ? '查资料做海报' : '直接做海报'}</button>
      </>}
    </div>
    {search && <button type="button" className="jb-link jb-basic" onClick={startBlank}>自己排版 <Icon type="arrow" size={16}/></button>}
    </fieldset>
  </form>;
}
