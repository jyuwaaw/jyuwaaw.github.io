export const jubenTitle = '入戏帖';

// The picker needs names only. Each script's actual text is fetched after a match.
export function catalogue(plays) {
  return plays.map(({ id, name, color, era, roles, aliases = [], covers = {}, roleAliases, seatsOnly }) => ({
    id, name, color, era, aliases, covers, roleAliases, seatsOnly,
    roles: roles.map(role => role.name),
    moods: roles.map(({motif})=>motif.split(/[，。、；]/)[0]),
  }));
}

export function cleanTitle(value) {
  return value.trim().replace(/^《\s*|\s*》$/g, '').trim();
}

function normalized(value) {
  return value.normalize('NFKC').toLowerCase().replace(/[\s·•:：。，,《》_—\-]/g, '');
}

function match(item, needle) {
  return [item.name, ...(item.aliases || [])].some(name => normalized(name) === needle);
}

export function matchPlay(books, value) {
  const needle = normalized(value);
  if (!needle) return;
  return books.find(book => normalized(book.name) === needle) || books.find(book => match(book, needle));
}

export function matchRole(book, value) {
  const needle = normalized(value);
  const alias = Object.entries(book?.roleAliases || {}).find(([from])=>normalized(from)===needle);
  return alias?.[1] || book?.roles.find(name => normalized(name) === needle);
}

// Limit the visible suggestions, not the number of searchable books. A partial
// name can still be submitted as typed without accepting the first match.
const featured = ['liumang','xuexiang','qieyuntai','guihe','green','wenchuang','lulu','wild','lingyun','qing','moon','sound'];
export function suggestions(items, value, limit = 8) {
  const needle = normalized(value);
  const exact = [], prefix = [], rest = [];
  for (const item of items) {
    const words = [item.name, ...(item.aliases || [])].map(normalized);
    if (words.includes(needle)) exact.push(item);
    else if (words.some(word => word.startsWith(needle))) prefix.push(item);
    else if (words.some(word => word.includes(needle))) rest.push(item);
  }
  if (!needle && items[0]?.id) {
    const weight = item=>featured.includes(item.id) ? featured.indexOf(item.id) : featured.length;
    prefix.sort((a,b)=>weight(a)-weight(b));
  }
  return [...exact, ...prefix, ...rest].slice(0, limit);
}

export function roleOptions(books, title, value, limit = 8) {
  const play = matchPlay(books, title);
  const pool = play ? [play] : cleanTitle(title) ? [] : books;
  const items = pool.flatMap(book => book.roles.filter(name => name !== '待分角').map(name => ({
    name, book, aliases:Object.keys(book.roleAliases || {}).filter(alias=>book.roleAliases[alias]===name),
  })));
  const choices = suggestions(items, value, limit);
  if (!value || '待分角'.includes(value)) {
    choices.push({ name: '待分角' });
  }
  return choices;
}

// Keep full phrases together when fitting a passage on two poster lines.
export function posterLines(value, target = 10, max = 15) {
  const chars = Array.from(value);
  if (value.includes('\n') || chars.length <= target) return value;
  const middle = Math.ceil(chars.length / 2);
  const min = Math.max(chars.length - max, Math.floor(chars.length / 4));
  const last = Math.min(max, chars.length - min);
  let pivot = middle;
  let best = Infinity;
  for (let i = min; i <= last; i++) {
    const after = /[，。？！、：；」”…,?! ]/.test(chars[i - 1]);
    const awkward = /[，。？！、：；」”…,?! ]/.test(chars[i]) || /[「“《（]/.test(chars[i - 1]);
    const score = Math.abs(middle - i) + (awkward ? 30 : after ? -6 : 0);
    if (score < best) { best = score; pivot = i; }
  }
  return chars.slice(0, pivot).join('').trimEnd() + '\n' + chars.slice(pivot).join('').trimStart();
}

export function caption(draft, line) {
  return [draft.body, line, draft.end].filter(p => p.trim()).join('\n\n');
}

export const maxSeats = 99;
export const maxRoster = 96;

// There is no separate headcount. A pasted list may include unnamed seats.
export function resolveCast(book, raw) {
  const names = [];
  const seen = new Set();
  let unassigned = 0;
  for (const item of raw.split(/[\n\r、，,；;\/／+＋|｜\t]+/u)) {
    const value = item.trim();
    if (!value) continue;
    const count = value.normalize('NFKC').replace(/\s/g,'').match(/^(?:另|再)?(?:缺)?(\d{1,2})(?:人|位)(?:待分角)?$/);
    if (value === '待分角' || count) {
      unassigned += count ? Number(count[1]) : 1;
      continue;
    }
    // Split pasted, space-separated catalogue names but keep names with spaces.
    const words = value.split(/\s+/);
    for (const word of words.every(w=>matchRole(book,w)) ? words : [value]) {
      const name = matchRole(book,word) || word;
      const key = normalized(name);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      names.push(name);
    }
  }
  return { names, count:Math.max(1,names.length+unassigned) };
}

export function validCast(cast) {
  return Number.isInteger(cast?.count) && cast.count>=1 && cast.count<=maxSeats &&
    Array.isArray(cast.names) && cast.names.length<=cast.count &&
    cast.names.every(name=>typeof name==='string' && name.length<=18 && name.trim()===name && !!normalized(name) &&
      name!=='待分角' && !/[\u0000-\u001f、，,；;\/／+＋|｜]/.test(name)) &&
    new Set(cast.names.map(normalized)).size===cast.names.length && cast.names.join('、').length<=maxRoster;
}

export function castLabel({ names, count }) {
  if (!names.length) return '待分角';
  const open = count - names.length;
  return names.join('、') + (open ? '，另 ' + open + ' 人待分角' : '');
}

export function ensembleDrafts(group, names) {
  if (!group) return;
  const clues = names.map(name=>group.clues[name]).filter(Boolean).join('\n\n') || group.fallback;
  return group.drafts.map(draft=>({...draft,body:draft.body.replace('{clues}',clues)}));
}

export function posterName(title, cast) {
  const label = cast.count>1 ? '缺'+cast.count+'人-'+castLabel(cast).replace(/\s/g,'') : castLabel(cast);
  const file = title+'-'+label;
  return (Array.from(file).length>65 ? Array.from(file).slice(0,64).join('')+'…' : file)+'-拼车';
}

export function casting(play, cast, time, place) {
  const {names,count} = cast;
  const roles = count>1 ? '缺 ' + count + ' 人 · ' + castLabel(cast) :
    names.length ? '='+names[0] : '缺一位 · 待分角';
  return [time.trim(), place.trim(), '《' + play.name + '》' + roles].filter(Boolean).join('  ');
}
