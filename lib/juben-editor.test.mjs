import assert from 'node:assert/strict';
import { test } from 'node:test';
import { editorFor, applyEdit } from './juben-editor.mjs';
import { caption } from './juben-flow.mjs';

const choices = ['故事','玩梗','心里话'].map(name=>({
  title:name+'标题', quote:name+'对白', body:name+'正文', end:name+'落款',
}));
const view = (entry, side)=>editorFor(entry,side,choices);
const act = (entry, side, action)=>applyEdit(entry,side,view(entry,side),action);
const start = {picture:'green', lookup:{profile:'green'}};

test('manual poster lettering and a change of poster voice do not edit the group message',()=>{
  const line = '《绿洲》=卡戎';
  const before = caption(view(start,'copy').draft,line);
  const edited = act(start,'poster',{type:'edit',fields:{end:'仅用于海报的落款'}});
  assert.equal(view(edited,'poster').draft.end,'仅用于海报的落款');
  assert.equal(caption(view(edited,'copy').draft,line),before);
  const joke = act(edited,'poster',{type:'select',tone:1});
  assert.equal(view(joke,'poster').draft.title,'玩梗标题');
  assert.equal(view(joke,'copy').tone,0);
  assert.equal(caption(view(joke,'copy').draft,line),before);
  assert.equal(joke.picture,start.picture);
  assert.equal(view(act(joke,'poster',{type:'select',tone:0}),'poster').draft.end,'仅用于海报的落款');
});

test('each editor keeps its own keywords, generated text, previous version and reset',()=>{
  let state = act(start,'poster',{type:'keywords',value:'疯批'});
  state = act(state,'poster',{type:'edit',fields:{title:'手写标题'}});
  state = act(state,'poster',{type:'generate',draft:{title:'新标题',quote:'新对白',end:'新落款'}});
  const poster = view(state,'poster');
  assert.equal(poster.draft.title,'新标题');
  assert.equal(view(state,'copy').keywords,'');
  state = act(state,'copy',{type:'keywords',value:'拉扯'});
  state = act(state,'copy',{type:'generate',draft:{...choices[0],body:'新故事',end:'新结尾'}});
  assert.deepEqual(view(state,'poster'),poster);
  state = act(state,'poster',{type:'undo'});
  assert.equal(view(state,'poster').draft.title,'手写标题');
  state = act(state,'poster',{type:'reset'});
  assert.equal(view(state,'poster').draft.title,'故事标题');
  assert.equal(view(state,'copy').draft.end,'新结尾');
  assert.equal(view(state,'copy').keywords,'拉扯');
  assert.equal(state.lookup,start.lookup);
  assert.equal(state.picture,'green');
});

test('a deliberate excerpt changes only the current poster title, including after a rewrite',()=>{
  const chosen = act(start,'poster',{type:'select',tone:2});
  const art = act(chosen,'poster',{type:'generate',draft:{title:'旧标题',quote:'保留对白',end:'保留落款'}});
  const next = act(art,'poster',{type:'edit',fields:{title:'选中的一句'}});
  assert.deepEqual(view(next,'poster').draft,{title:'选中的一句',quote:'保留对白',end:'保留落款'});
  assert.equal(view(next,'copy').draft,choices[0]);
  assert.equal(choices[2].title,'心里话标题');
});

test('editing after a reset offers the prior draft and keeps picture preferences separate',()=>{
  let state = {...start,imageKeywords:'冷色调、远景'};
  state = act(state,'poster',{type:'edit',fields:{title:'旧标题'}});
  state = act(state,'poster',{type:'reset'});
  assert.equal(view(state,'poster').undo,'撤销恢复');
  state = act(state,'poster',{type:'edit',fields:{title:'手改标题'}});
  assert.equal(view(state,'poster').undo,'切回上一稿');
  state = act(state,'poster',{type:'undo'});
  assert.equal(view(state,'poster').draft.title,'旧标题');
  state = act(state,'poster',{type:'undo'});
  assert.equal(view(state,'poster').draft.title,'手改标题');
  assert.equal(state.imageKeywords,'冷色调、远景');
});
