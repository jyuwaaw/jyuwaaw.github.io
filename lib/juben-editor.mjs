// The two editors share the opening presets, never the user's changes.
// The event itself (cast, time and place) and picture live outside either draft.
export function editorFor(entry, side, presets) {
  const { tone=0, versions={} } = entry[side] || {};
  const current = versions[tone] || {};
  const choices = presets.map((preset,i)=>versions[i]?.draft ?? preset);
  return {
    tone, choices, draft:choices[tone], keywords:current.keywords || '',
    modified:!!current.draft,
    undo:current.previous && (current.draft ? '切回上一稿' : '撤销恢复'),
  };
}

export function applyEdit(entry={}, side, editor, action) {
  const sheet = entry[side] || {};
  if (action.type==='select') return { ...entry, [side]:{...sheet, tone:action.tone} };

  const { tone, draft } = editor;
  const versions = sheet.versions || {};
  const current = versions[tone] || {};
  let next;
  switch (action.type) {
    case 'keywords':
      next = {...current, keywords:action.value};
      break;
    case 'edit':
      next = {...current, draft:{...(current.draft || draft),...action.fields}};
      break;
    case 'generate':
      // The first rewrite can always return to its preset via reset.
      next = {...current, draft:action.draft, previous:current.draft};
      break;
    case 'reset':
      next = {...current, draft:null, previous:current.draft};
      break;
    case 'undo':
      next = {...current, draft:current.previous, previous:current.draft};
      break;
    default: throw new Error('Unknown writing action');
  }
  return {...entry, [side]:{...sheet, versions:{...versions, [tone]:next}}};
}
