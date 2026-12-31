import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exportOptions, sharePng } from '../src/components/juben/exports.mjs';

const phone = {
  userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile Safari',
  maxTouchPoints:5,
  canShare:({files})=>files?.length===1 && files[0].type==='image/png',
  share:async()=>{},
};
const png = new File(['poster'],'青白-沈青-拼车.png',{type:'image/png'});

test('iPhone and desktop-mode iPad offer Photos and Files separately',()=>{
  const mac = { ...phone, userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X) Safari' };
  assert.deepEqual(exportOptions(phone),{album:'share',download:true,share:true});
  assert.deepEqual(exportOptions(mac),exportOptions(phone));
  assert.deepEqual(exportOptions({...mac,maxTouchPoints:0}),{album:null,download:true,share:true});
});

test('WeChat opens a long-press image and Safari without file sharing keeps a download',()=>{
  const embedded = {...phone,userAgent:phone.userAgent+' MicroMessenger/8.0'};
  assert.equal(exportOptions(embedded).album,'press');
  assert.equal(exportOptions(embedded).download,false);
  assert.deepEqual(exportOptions({...phone,canShare:()=>false}),{album:'press',download:true,share:false});
  assert.deepEqual(exportOptions({...phone,share:undefined}),{album:'press',download:true,share:false});
});

test('the album sheet receives only one PNG and sharing a message retains its text',async()=>{
  const sent=[];
  const nav={...phone,share:async data=>sent.push(data)};
  await sharePng(nav,png);
  await sharePng(nav,png,'还有一位，等你来。');
  assert.deepEqual(sent,[{files:[png]},{files:[png],text:'还有一位，等你来。'}]);
});

test('dismissal ends the action while unavailable sharing requests a fallback',async()=>{
  const failing=name=>({...phone,share:async()=>{throw new DOMException('share',name);}});
  assert.equal(await sharePng(failing('AbortError'),png),'cancelled');
  assert.equal(await sharePng(failing('NotAllowedError'),png),'unavailable');
  assert.equal(await sharePng({...phone,canShare:()=>false},png),'unavailable');
});

test('a blocked capability check leaves the long-press and download controls available',()=>{
  const blocked={...phone,canShare:()=>{ throw new DOMException('policy','NotAllowedError'); }};
  assert.deepEqual(exportOptions(blocked),{album:'press',download:true,share:false});
});
