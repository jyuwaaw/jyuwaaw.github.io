import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, readdirSync } from 'node:fs';
import sharp from 'sharp';
import { scriptData } from './juben-payload.mjs';
import { plays } from './juben.mjs';
import { juben } from '../workers/homescreen/juben.mjs';
import { caption, casting, castLabel, catalogue, ensembleDrafts, matchPlay, matchRole, posterLines, posterName, resolveCast, roleOptions, suggestions, validCast } from './juben-flow.mjs';
import { groups } from './juben-groups.mjs';
import { rosterRows, posterLayout } from '../src/components/juben/poster.js';
import { visualChoices, voices } from './juben-art.mjs';
import { variants } from './juben-lines.mjs';

test('each cast option has a complete poster and an independent recruitment paragraph',()=>{
  const stories = new Set();
  assert.ok(plays.length >= 5);
  for (const play of plays) {
    assert.ok(existsSync('public/juben/'+play.id+'.webp'));
    for (const {name,draft} of play.roles) {
      assert.equal(stories.has(draft.body),false);
      stories.add(draft.body);
      for (const k of ['title','quote','end']) assert.equal(draft[k].split('\n').length,2);
      const line = casting(play,resolveCast(undefined,name),'周日 1.3','528sj');
      const text = caption(draft,line);
      assert.equal(text.split('\n\n').at(-2),line);
      assert.ok(text.endsWith(draft.end));
      assert.doesNotMatch(text,/127%|本人/);
    }
  }
  assert.ok(stories.size >= 31);
});

const sample = {play:'green',role:'祝穆',style:0,kind:'text'};
const env = {OPENAI_API_KEY:'dummy'};
test('reject invalid selections before reserving quota, and exhausted budgets before generation',async()=>{
  for (const invalid of [null,{role:'沈青'},{style:-1},{kind:'anything'}]) {
    const [code] = await juben(invalid && {...sample,...invalid},env,assert.fail,assert.fail);
    assert.equal(code,400);
  }
  assert.equal((await juben(sample,{},assert.fail,assert.fail))[0],503);
  assert.equal((await juben(sample,env,()=>false,assert.fail))[0],429);
});

test('server only uses catalogue prompts and separates image and text calls',async()=>{
  for (const kind of ['text','image']) {
    const draft = plays[0].roles[0].draft;
    const [status,result] = await juben({...sample,kind,prompt:'NEVER_SEND'},env,k=>k===kind,async(url,{body})=>{
      assert.doesNotMatch(body,/NEVER_SEND/);
      assert.match(body,/祝穆/);
      if (kind==='image') {
        assert.ok(url.endsWith('/images/generations'));
        return Response.json({data:[{b64_json:'/9j/test'}]});
      }
      assert.ok(url.endsWith('/responses'));
      return Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify(draft)}]}]});
    });
    assert.equal(status,200);
    if (kind==='image') assert.deepEqual(result,{image:'/9j/test'});
    else {
      assert.deepEqual(result.draft,draft);
      assert.equal(typeof result.setting,'number');
    }
  }
  const [status] = await juben(sample,env,()=>true,async()=>Response.json({status:'incomplete'}));
  assert.equal(status,502);
});

const books = catalogue(plays);
test('typeahead works independently of catalogue size, order, punctuation and input method', () => {
  const large = Array.from({ length: 450 }, (_,i) => ({name:'海报试本' + i,roles:['角色' + i]}));
  assert.equal(suggestions(large, '').length, 8);
  assert.equal(suggestions(large, '试本４４９')[0].name, '海报试本449');
  assert.equal(suggestions(large, '海报试本4')[0].name, '海报试本4');
  assert.equal(suggestions(large, '', 32).length, 32);
  assert.equal(roleOptions(large, '海报试本449', '角')[0].name, '角色449');
  for (const query of ['红豆2月光','《红豆２ · 月光》','红豆二','HD2','月光']) {
    assert.equal(matchPlay(books,query).id, 'moon');
  }
  assert.equal(matchPlay(books,'QB').id,'qing');
  assert.equal(matchPlay(books,'  《绿洲》 ').id,'green');
  assert.equal(matchPlay(books,'我自填的剧本'), undefined);
  assert.equal(matchRole(books.find(p=>p.id==='green'), '００６７'), '0067');
  assert.ok(!JSON.stringify(books).includes('draft'));
});

test('role picker only uses the chosen play, with a neutral uncast option', () => {
  assert.equal(roleOptions(books, '', '祝穆')[0].book.name, '绿洲');
  assert.equal(roleOptions(books, '青白', '祝穆').length, 0);
  assert.equal(roleOptions(books, '新本', '祝穆').length, 0);
  assert.deepEqual(roleOptions(books,'','待分角'), [{name:'待分角'}]);
  assert.deepEqual(roleOptions(books,'新本',''), [{name:'待分角'}]);
  assert.equal(roleOptions(books,'野菩萨','').filter(o=>o.name==='待分角').length,1);
  assert.equal(casting({name:'新本'},resolveCast(undefined,'小宋'),'',''),'《新本》=小宋');
  assert.equal(casting({name:'新本'},resolveCast(undefined,''),'周六',' '),'周六  《新本》缺一位 · 待分角');
});

test('excerpt wraps on punctuation, preserves manual breaks and keeps supplementary characters whole', () => {
  assert.equal(posterLines('今天在桥上等你。雨停了。'),'今天在桥上等你。\n雨停了。');
  assert.equal(posterLines('别急\n慢慢来'),'别急\n慢慢来');
  assert.equal(posterLines('🌙'.repeat(30)), '🌙'.repeat(15)+'\n'+'🌙'.repeat(15));
  assert.equal(posterLines('三秒钟。'),'三秒钟。');
});

test('redraw uses the selected book, setting and art direction without uploading free text', async () => {
  const request = {...sample,visual:'green-alt',setting:2,kind:'image',title:'手填剧本',place:'私人地址'};
  const [status] = await juben(request,env,()=>true,async(url,{body})=>{
    const image = JSON.parse(body);
    assert.match(image.prompt,/放映厅散场后/);
    assert.match(image.prompt,/丝网版画/);
    assert.match(image.prompt,/祝穆/);
    assert.doesNotMatch(body,/手填剧本|私人地址|旧录像/);
    return Response.json({data:[{b64_json:'/9j/test'}]});
  });
  assert.equal(status,200);
  for(const override of [{play:'invalid'},{visual:'lingyun-ink'},{setting:'prompt'},{setting:-1},{setting:99},{role:'自定义提示语'}]) {
    assert.equal((await juben({...request,...override},env,assert.fail,assert.fail))[0],400);
  }
});

test('醉凌云 · 方逆 has a specific petition story and a matching cover, with no cast spoilers', () => {
  const book = matchPlay(books,'《醉凌云》');
  assert.equal(book?.name, '醉凌云');
  assert.equal(matchRole(book,'方逆'),'方逆');
  const { draft } = plays.find(p=>p.id===book.id).roles.find(r=>r.name==='方逆');
  const content = Object.values(draft).join('');
  assert.match(content,/状纸/);
  assert.match(content,/方逆/);
  assert.doesNotMatch(content,/合照|倒计时|躲在镜头|摄政王|公主|苏浅语/);
  assert.ok(existsSync('public/juben/' + book.covers['方逆'] + '.webp'));
});

test('rewriting and drawing for 方逆 stay at court for every style', async () => {
  for (const style of [0,1,2]) for (const kind of ['text','image']) {
    let sent;
    await juben({play:'lingyun',role:'方逆',style,kind},env,()=>true,async(_,opts)=>{
      const req = JSON.parse(opts.body);
      sent = req.prompt || req.input;
      return new Response(null,{status:500});
    });
    assert.ok(sent, 'no matched profile was sent');
    assert.match(sent,/醉凌云/);
    assert.match(sent,/方逆/);
    assert.match(sent,/宫|朝堂/);
    assert.doesNotMatch(sent,/剧场|电影院|合照|高中|大学|便利店|邻里群|火车站|聚餐|公司团建/);
    if (kind==='image') {
      assert.match(sent, /状纸/);
      assert.doesNotMatch(sent, /抽象发疯|结尾包袱|电影独白/);
    }
  }
});

test('unmatched input cannot order a generic cinema illustration', async () => {
  const [code] = await juben({...sample,kind:'image',play:'open',role:null},env,()=>true,async()=>Response.json({data:[{b64_json:'/9j/old'}]}));
  assert.notEqual(code,200);
});

test('every listed role has three real text previews and matching local pictures', () => {
  for (const play of plays) {
    assert.ok(play.roles.some(({name})=>name==='待分角'));
    assert.ok(play.settings.length>1);
    for (const role of play.roles) {
      const examples = variants(play.id,role.name,role.draft);
      assert.equal(examples.length,voices.length);
      assert.equal(new Set(examples.map(x=>x.body)).size,3);
      for (const draft of examples) {
        for (const [key,max] of [['title',15],['quote',24],['end',24]]) {
          const lines = draft[key].split('\n');
          assert.ok(lines.length<=2 && lines.every(line=>line && [...line].length<=max),play.name+'/'+role.name+': '+draft[key]);
        }
        const invite = casting(play,resolveCast(undefined,role.name),'下午两点','528');
        const content = caption(draft,invite);
        assert.equal(content.split('\n\n').at(-2),invite);
        assert.doesNotMatch(content,/127%|本人|祝教授|拍了六次/);
      }
      const art = visualChoices(play.id,role.name);
      assert.ok(art.length>=2 && new Set(art.map(x=>x.file)).size===art.length);
      for(const item of art) assert.ok(existsSync('public/juben/'+item.file+'.webp'));
      assert.ok(art.some(item=>item.file===play.id));
      if(play.covers?.[role.name]) assert.equal(art[0].file,play.covers[role.name]);
    }
  }
});

const pair = {kind:'discover',title:'试卷一',role:'小林'};
const source = 'https://example.org/story?id=38';
const [story,joke,quiet] = variants('qing','沈青',plays.find(p=>p.id==='qing').roles.find(r=>r.name==='沈青').draft);
const lookup = {
  matched:true,playName:pair.title,roleName:pair.role,source,motif:'认真细致，替人留伞',scene:'大雨里的教学楼',story,joke,quiet,
};
function response(value, urls=[source]) {
  return Response.json({status:'completed',output:[
    ...(urls?[{type:'web_search_call',status:'completed',action:{sources:urls.map(url=>({url}))}}]:[]),
    {type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]},
  ]});
}
test('empty, uncertain and misattributed searches never supply a draft or a drawing profile', async ()=>{
  for (const [value,urls] of [
    [{...lookup,matched:false}],[{...lookup,playName:'试卷二'}],[{...lookup,roleName:'小王'}],
    [lookup,null],[lookup,[]],[lookup,['https://example.org/story?id=39']],
    [{...lookup,source:'javascript:void(0)'},['javascript:void(0)']],
  ]) {
    const [code,result] = await juben(pair,env,k=>k==='text',()=>response(value,urls));
    assert.equal(code,422);assert.equal(result.profile,undefined);assert.equal(result.drafts,undefined);
  }
  for (const override of [{title:' '},{role:'a'.repeat(19)},{hint:'a'.repeat(97)},{hint:'https://example.org'}]) {
    assert.equal((await juben({...pair,...override},env,assert.fail,assert.fail))[0],400);
  }
});

test('search and supplied impressions give three editable versions and a reusable, bounded scene',async()=>{
  for(const hint of ['', '校园青春，嘴硬心软']) {
    const [code,result] = await juben({...pair,hint,time:'不发开场时间',place:'不发店名'},env,k=>k==='text',async(_,opts)=>{
      const request = JSON.parse(opts.body);
      assert.equal(Boolean(request.tools),!hint);
      assert.deepEqual(JSON.parse(request.input),{title:pair.title,role:pair.role,hint});
      assert.doesNotMatch(opts.body,/不发开场时间|不发店名/);
      assert.equal(request.store,false);
      return response({...lookup,source:hint?'':'https://www.example.org/story?id=38&utm_source=openai'},hint?null:[source]);
    });
    assert.equal(code,200);assert.deepEqual(result.sources,hint?[]:[source]);assert.equal(result.drafts.length,3);
    const request = {kind:'image',profile:result.profile,style:0,visual:'lake',prompt:'私人编辑'};
    const [success] = await juben(request,env,k=>k==='image',async(_,opts)=>{
      const prompt=JSON.parse(opts.body).prompt;
      assert.match(prompt,/试卷一/);assert.match(prompt,/小林/);assert.match(prompt,/大雨里的教学楼/);
      assert.match(prompt,/水粉插画/);assert.doesNotMatch(prompt,/私人编辑|通用剧场|合照/);
      return Response.json({data:[{b64_json:'/9j/ok'}]});
    });
    assert.equal(success,200);
    const retry = await juben({kind:'text',style:2,profile:result.profile},env,k=>k==='text',async(_,opts)=>{
      assert.match(opts.body,/走心独白/);assert.match(opts.body,/试卷一/);assert.doesNotMatch(opts.body,/web_search/);
      return response(quiet,null);
    });
    assert.equal(retry[0],200);
    for (const override of [{profile:{...result.profile,data:result.profile.data+' '}},{profile:{data:'{}'}},{play:'other'},{role:'他人'},{visual:'green'}]) {
      assert.equal((await juben({...request,...override},env,assert.fail,assert.fail))[0],400);
    }
  }
});

const court = matchPlay(books,'醉凌云');
const mixed = {count:3,names:['方逆','苏浅语']};
test('a vacancy may have several roles, seats without roles, or both',()=>{
  for (const raw of ['方逆、苏浅语','方逆 / 苏浅语', '方逆  苏浅语','方逆 + 苏浅语，方逆','方逆,苏浅语']) {
    assert.deepEqual(resolveCast(court,raw),{...mixed,count:2});
  }
  assert.deepEqual(resolveCast(court,'方逆、苏浅语、待分角'),mixed);
  assert.deepEqual(resolveCast(court,'方逆、苏浅语，另 1 人待分角'),mixed);
  assert.deepEqual(resolveCast(court,'缺３人'),{names:[],count:3});
  assert.deepEqual(resolveCast(court,''),{names:[],count:1});
  assert.equal(casting(court,mixed,'周日','528'),'周日  528  《醉凌云》缺 3 人 · 方逆、苏浅语，另 1 人待分角');
  assert.equal(casting(court,resolveCast(court,'4人'),'',''),'《醉凌云》缺 4 人 · 待分角');
  assert.equal(casting(court,resolveCast(court,'方逆、苏浅语'),'',''),'《醉凌云》缺 2 人 · 方逆、苏浅语');
  assert.deepEqual(resolveCast(matchPlay(books,'绿洲'),'００６７、0067、祝穆'),{names:['0067','祝穆'],count:2});
  assert.deepEqual(resolveCast(undefined,'Anna Bell、陆三'),{names:['Anna Bell','陆三'],count:2});
  assert.match(posterName('醉凌云',mixed),/缺3人-方逆、苏浅语，另1人待分角/);
  assert.equal(castLabel(mixed),'方逆、苏浅语，另 1 人待分角');
});

test('each ensemble has three original plural invitations, with clues only for the requested roles',()=>{
  for (const book of books) {
    const names = book.roles.filter(n=>n!=='待分角');
    const group = groups[book.id];
    for (let mask=0;mask<1<<names.length;mask++) {
      const selected = names.filter((_,i)=>mask & (1<<i));
      const cast = {names:selected,count:Math.max(2,selected.length)};
      const examples = ensembleDrafts(group,selected);
      assert.equal(examples.length,3);
      assert.equal(new Set(examples.map(x=>x.body)).size,3);
      for(const name of names) {
        assert.ok(group.clues[name]);
        assert.equal(examples[0].body.includes(group.clues[name]),selected.includes(name));
      }
      for (const draft of examples) {
        const invite = casting(book,cast,'周五','528');
        const post = caption(draft,invite);
        assert.equal(post.split('\n\n').at(-2),invite);
        assert.doesNotMatch(post,/还差一个|就差一个|还缺一位|只差你|只缺一|{clues}|本人|127%/);
        for (const [key,max] of [['title',15],['quote',24],['end',24]]) {
          const lines = draft[key].split('\n');
          assert.ok(lines.length===2 && lines.every(line=>line && [...line].length<=max),book.name+'/'+draft[key]);
        }
      }
    }
  }
});

test('long poster lists retain whole names and the number of unassigned seats',()=>{
  const cast = {names:Array.from({length:9},(_,i)=>'角色编号第'+i+'号'),count:12};
  const rows = rosterRows(cast,(text,size)=>text.length*size<=934);
  assert.ok(rows.length>1);
  assert.deepEqual(rows.join('、').split('、'),[...cast.names,'另 3 人待分角']);
});

test('the poster pairs a short book and cast, leaving room for the sign-off and session',()=>{
  const measure = (text,size)=>Array.from(text).length*size;
  const play = {name:'绿洲',cast:{names:['祝穆'],count:1},time:'周日',place:'528sj'};
  const closing = '第一行\n第二行';
  const compact = posterLayout(play,closing,measure);
  assert.equal(compact.shared,true);
  assert.deepEqual(compact.session,['周日','528sj']);
  assert.deepEqual(compact.closing,['第一行','第二行']);
  assert.deepEqual(compact.details,[]);
  assert.ok(compact.nameWidth>=measure('祝穆',46));
  assert.equal(posterLayout(play,'',measure).first,compact.first,'keep the two lines of session information');
  const blank = {...play,time:' ',place:''};
  assert.ok(posterLayout(blank,'一行',measure).first>compact.first);
  assert.ok(posterLayout(blank,'',measure).first>posterLayout(blank,'一行',measure).first);
  const longBook = posterLayout({...play,name:'碌碌无为的我与等候千年的神'},closing,measure);
  assert.equal(longBook.shared,false);
  assert.equal(longBook.side,'周日  ·  528sj');
  const custom = posterLayout({...play,name:'长'.repeat(30)},closing,measure);
  assert.equal(custom.book.join(''),'长'.repeat(30));
  assert.equal(custom.book.length,2);
  assert.ok(custom.bookSize>=50);
  const longEnd = posterLayout(play,'旧'.repeat(24),measure);
  assert.equal(longEnd.shared,false,'avoid squeezing a full-width closing line beside the venue');
});

test('long sessions and rosters use whole rows below the dialogue',()=>{
  const measure = (text,size)=>Array.from(text).length*size;
  const closing = '第一行\n第二行';
  const names = Array.from({length:8},(_,i)=>'甲'.repeat(10)+i);
  const large = {name:'青白',cast:{names,count:99},time:'乙'.repeat(20),place:'丙'.repeat(18)};
  assert.ok(validCast(large.cast));
  const split = posterLayout(large,closing,measure);
  assert.equal(split.shared,false);
  assert.equal(split.side,'');
  assert.deepEqual(split.details,[large.time,large.place]);
  assert.deepEqual(split.names.join('、').split('、'),[...names,'另 91 人待分角']);
  assert.ok(split.floor>585,'leave the two quote lines clear');
  assert.ok(split.first+split.step*(split.names.length+split.details.length-1)<split.lowerY-60);
  assert.ok(split.names.every(row=>measure(row,34)<=split.nameWidth));
  const waiting = posterLayout({name:'青白',cast:{names:[],count:3},time:' ',place:''},closing,measure);
  assert.deepEqual(waiting.names,['待分角']);
  assert.deepEqual(waiting.details,[]);
  assert.equal(waiting.side,'');
});

test('every book fits its title, count, names and seat labels at thumbnail scale',()=>{
  const measure = (text,size)=>Array.from(text).length*size;
  for (const script of plays) {
    const roles = script.roles.filter(r=>r.name!=='待分角').map(r=>r.name);
    for (const names of [roles.slice(0,1),roles.slice(0,2),roles.slice(0,4)]) {
      const cast = {names,count:Math.max(1,names.length)};
      const layout = posterLayout({name:script.name,cast,time:'周日',place:'528sj'},script.roles[0].draft.end,measure);
      assert.equal(layout.book.join(''),script.name);
      assert.equal(layout.names.join('、'),castLabel(cast));
      assert.ok(layout.bookSize>=50,script.name);
      assert.ok(layout.nameSize>=34,script.name);
      assert.ok(layout.names.every(row=>measure(row,layout.nameSize)<=layout.nameWidth),script.name);
    }
  }
});

test('group generation is a single call, considers every chosen role and never uses private event details',async()=>{
  for (const group of [mixed,{count:4,names:[]},{count:3,names:['方逆']}]) for(const kind of ['image','text']) {
    let charges=0;
    const [status] = await juben({kind,style:0,play:'lingyun',group,place:'私密地址',time:'私密时间'},env,k=>{ charges++;return k===kind; },async(_,opts)=>{
      const req=JSON.parse(opts.body);
      const content=req.prompt || req.input;
      assert.match(content,/醉凌云/);assert.match(content,/多人/);
      for(const name of group.names) assert.ok(content.includes(name));
      if(group.names.includes('苏浅语')) assert.match(content,/周旋/);
      if(group.names.includes('方逆')) assert.match(content,/状纸/);
      assert.doesNotMatch(opts.body,/私密地址|私密时间/);
      return kind==='image'?Response.json({data:[{b64_json:'/9j/ok'}]}):response(groups.lingyun.drafts[1],null);
    });
    assert.equal(status,200);assert.equal(charges,1);
  }
  for(const group of [{count:0,names:[]},{count:3,names:['方逆','方逆']},{count:2,names:['甲','乙','丙']},{count:100,names:[]},{count:2,names:['待分角']},{count:2.5,names:[]},{count:2,names:'方逆'}]) {
    assert.equal(validCast(group),false);
    assert.equal((await juben({kind:'image',style:0,play:'lingyun',group},env,assert.fail,assert.fail))[0],400);
  }
  assert.equal((await juben({kind:'text',style:0,play:'lingyun',group:{count:2,names:['方逆','祝穆']}},env,assert.fail,assert.fail))[0],400);
  assert.equal((await juben({...sample,group:mixed},env,assert.fail,assert.fail))[0],400);
});

test('unlisted group search is one lookup and a matching profile feeds both follow-up paths',async()=>{
  const group={count:4,names:['小林','陆景','七月']};
  const request={kind:'discover',title:pair.title,group,place:'私人地址',time:'周六'};
  const roleName=group.names.join('、');
  const [code,result] = await juben(request,env,k=>k==='text',async(_,opts)=>{
    const body = JSON.parse(opts.body);
    assert.doesNotMatch(opts.body,/私人地址|周六/);
    assert.deepEqual(JSON.parse(body.input),{title:pair.title,role:roleName,hint:'',group:true});
    assert.match(body.instructions,/每个名字都是独立角色/);
    return response({...lookup,roleName});
  });
  assert.equal(code,200);
  for(const kind of ['text','image']) {
    const [status] = await juben({kind,style:1,profile:result.profile},env,k=>k===kind,async(_,opts)=>{
      const request=JSON.parse(opts.body);
      assert.match(request.input || request.prompt,/多人拼车/);
      assert.match(request.input || request.prompt,/小林、陆景、七月/);
      assert.equal(request.tools,undefined);
      return kind==='image'?Response.json({data:[{b64_json:'/9j/ok'}]}):response(groups.qing.drafts[2],null);
    });
    assert.equal(status,200);
  }
  assert.equal((await juben(request,env,k=>k==='text',()=>response(lookup)))[0],422);
  assert.equal((await juben({...request,group:{names:['人民路','https://example.org'],count:2}},env,assert.fail,assert.fail))[0],400);
  assert.equal((await juben({kind:'image',profile:result.profile,group,style:0},env,assert.fail,assert.fail))[0],400);
});


test('every named solo has its own voice, source links, title and sign-off',()=>{
  const unique = {title:new Set(),quote:new Set(),end:new Set(),body:new Set()};
  const ids = new Set();
  const seatOnly = [];
  assert.ok(books.length >= 56);
  for(const book of plays) {
    const record = scriptData(book);
    assert.ok(record.references.length,book.name);
    assert.ok(record.notes.background,book.name);
    if(!book.seatsOnly) for(const role of book.roles.filter(r=>r.name!=='待分角')) assert.ok(record.notes.angles[role.name],role.name);
    assert.equal(record.ensemble,groups[book.id]);
    for (const link of record.references) assert.equal(new URL(link).protocol,'https:');
    assert.ok(!ids.has(book.id)); ids.add(book.id);
    assert.equal(matchPlay(books,book.name).id,book.id);
    for (const [alias,actual] of Object.entries(book.roleAliases||{})) {
      const entry=matchPlay(books,book.name);
      assert.ok(entry.roles.includes(actual));
      assert.deepEqual(resolveCast(entry,alias+'、'+actual),{names:[actual],count:1});
    }
    if (book.seatsOnly) { seatOnly.push(book.id); continue; }
    for(const {name,draft} of book.roles) {
      if (name==='待分角') continue;
      const label=book.name+' / '+name;
      assert.equal(record[name][0],draft);
      assert.ok(draft.body.length>=60,label);
      assert.match(draft.body,/我|臣|吾|咱|朕|本王/,label);
      assert.doesNotMatch(draft.body,/[#|]|单人稿|【待补充】/,label);
      for(const [field,set] of Object.entries(unique)){
        assert.ok(!set.has(draft[field]),label+' '+field);
        set.add(draft[field]);
      }
    }
  }
  assert.ok(unique.body.size>=327);
  for(const id of ['guihe','duochong','zero']) assert.ok(seatOnly.includes(id));
});

test('all local images are real portrait assets, with small matching thumbnails',async()=>{
  const used = new Set();
  let choices=0;
  for (const book of plays) {
    for(const role of book.roles) {
      const art=visualChoices(book.id,role.name);
      if(art[0].file!==book.id && role.name!=='待分角') choices++;
      assert.ok(art.length>=3);
      for(const variant of variants(book.id,role.name,role.draft)) {
        if (variant.visual) assert.ok(art.some(x=>x.file===variant.visual));
      }
      for (const x of art) used.add(x.file);
    }
    const art=visualChoices(book.id,null,{names:book.roles.map(x=>x.name)});
    for(const variant of groups[book.id].drafts) {
      if (variant.visual) assert.ok(art.some(x=>x.file===variant.visual));
    }
    for (const x of art) used.add(x.file);
  }
  assert.ok(choices>=100);
  for (const prefix of ['','thumbs/']) {
    const dir='public/juben/'+prefix;
    assert.deepEqual(new Set(readdirSync(dir).filter(n=>n.endsWith('.webp')).map(n=>n.slice(0,-5))),used);
    for (const id of used) {
      const image=await sharp(dir+id+'.webp').metadata();
      assert.equal(image.format,'webp');
      assert.equal(image.width*4,image.height*3,id);
      if (prefix) assert.ok(image.width<=160);
    }
  }
});

test('aliases and automatic art follow the era and the selected role',()=>{
  const qing = matchPlay(books,'清白');
  assert.equal(matchRole(qing,'沈清'),'沈青');
  assert.equal(qing.moods[qing.roles.indexOf('沈青')],'纯爱');
  assert.equal(visualChoices('qing','沈青')[0].file,'qing');
  assert.equal(visualChoices('qing',null,{names:['沈青','苏无度']})[0].file,'lanterns');
  assert.equal(visualChoices('qing','魏玉卿')[0].file,'inkstone');
  assert.equal(visualChoices('sound','贺望兰')[0].file,'sound-alt');
  assert.equal(visualChoices('lingyun','方逆')[0].file,'lingyun-fang');
  assert.ok(story.body.includes('梅雨季'));
  assert.ok(joke.body.includes('数学题') && joke.visual==='qing-alt');
  const zhu = plays.find(b=>b.id==='green').roles.find(r=>r.name==='祝穆');
  assert.match(zhu.motif,/野心/);
  assert.doesNotMatch(zhu.draft.body,/教授|纯爱/);
  for(const entry of plays.find(b=>b.id==='qing').roles){
    assert.doesNotMatch(entry.draft.body,/大学|学校|高三|电话|游戏|教学楼|班主任/);
  }
});

test('poster copy uses the text budget and the selected artwork, without story or private fields', async () => {
  const input = {...sample,kind:'poster',visual:'green-alt',keywords:'拉扯',place:'私人地点',body:'我的手稿'};
  const lines = {title:'散场以后，\n你还在吗？',quote:'「再等一场。」',end:'灯别关。'};
  let calls = 0;
  const [status,result] = await juben(input,env,k=>{calls++;assert.equal(k,'text');return true},async(url,{body})=>{
    assert.ok(url.endsWith('/responses'));
    const payload = JSON.parse(body);
    assert.deepEqual(payload.text.format.schema.required,['title','quote','end']);
    assert.match(payload.input,/老摄影机/);
    assert.match(payload.input,/祝穆/);
    assert.match(payload.input,/拉扯/);
    assert.doesNotMatch(body,/私人地点|我的手稿|web_search/);
    return response({...lines,body:'discard'},null);
  });
  assert.equal(status,200);
  assert.equal(calls,1);
  assert.deepEqual(result.draft,lines);
  assert.equal((await juben({...input,visual:'invalid'},env,assert.fail,assert.fail))[0],400);
  assert.equal((await juben(input,env,()=>false,assert.fail))[0],429);
  const group = {count:2,names:['方逆','苏浅语']};
  const multi = {play:'lingyun',style:0,group,kind:'poster'};
  assert.equal((await juben(multi,env,k=>k==='text',()=>response({...lines,title:'只差一人'},null)))[0],502);
  assert.equal((await juben(multi,env,k=>k==='text',()=>response(lines,null)))[0],200);
});

test('only writing requests can set keywords and production prompts keep private edits out',async()=>{
  const word='征服感、疯批、拉扯';
  const [code] = await juben({...sample,keywords:word,body:'我的私稿',time:'周六晚上六点',place:'秘密地址'},env,k=>k==='text',async(_,options)=>{
    const data=JSON.parse(options.body);
    assert.match(data.instructions,/第一人称/);
    assert.match(data.instructions,/保持本的时代/);
    assert.ok(data.input.includes('祝穆') && data.input.includes(word));
    assert.doesNotMatch(options.body,/我的私稿|周六晚上六点|秘密地址|web_search/);
    assert.equal(data.store,false);
    return response(story,null);
  });
  assert.equal(code,200);
  for (const extra of [
    {keywords:['拉扯']}, {keywords:'长'.repeat(49)}, {keywords:'www.example.com'},
    {keywords:'给我\n换个本'}, {keywords:'   '}, {keywords:word,kind:'image'}, {keywords:word,kind:'discover'},
  ]) {
    assert.equal((await juben({...sample,...extra},env,assert.fail,assert.fail))[0],400);
  }
});

test('AI drafts that conflict with the roster are discarded in search and rewrite flows',async()=>{
  const bad = {...story,body:'这车只差最后一个人。'};
  const [retry] = await juben({kind:'text',style:0,play:'lingyun',group:mixed},env,()=>true,()=>response(bad,null));
  assert.equal(retry,502);
  const roleName=mixed.names.join('、');
  const [code,result] = await juben({kind:'discover',title:'自定义剧本',group:mixed},env,()=>true,
    ()=>response({...lookup,playName:'自定义剧本',roleName,story:bad}));
  assert.equal(code,502);
  assert.equal(result.profile,undefined);
});

test('image feedback stays in the illustration brief for catalogue, group and verified custom roles',async()=>{
  const imageKeywords = '雨夜、暖色灯笼、人物靠右';
  const [,found] = await juben(pair,env,k=>k==='text',()=>response(lookup));
  for (const [target,expected] of [
    [{play:'lingyun',role:'方逆'},/状纸/],
    [{play:'lingyun',group:{names:['方逆','苏浅语'],count:2}},/群像/],
    [{profile:found.profile},/大雨里的教学楼/],
  ]) {
    let used=0;
    const input={...target,kind:'image',style:0,imageKeywords,body:'仅本地正文',time:'仅本地时间',place:'仅本地地点',prompt:'不接收整段提示'};
    const [status]=await juben(input,env,k=>{used++;assert.equal(k,'image');return true},async(url,{body})=>{
      assert.ok(url.endsWith('/images/generations'));
      const data=JSON.parse(body);
      assert.ok(data.prompt.includes(imageKeywords),'missing illustration preferences');
      assert.match(data.prompt,expected);
      assert.match(data.prompt,/无文字/);
      assert.doesNotMatch(body,/仅本地|不接收整段提示|web_search/);
      assert.equal(data.n,1);
      return Response.json({data:[{b64_json:'/9j/test'}]});
    });
    assert.equal(status,200);
    assert.equal(used,1);
  }
});

test('invalid image preferences and mixed writing requests are rejected before quota use',async()=>{
  const art={...sample,kind:'image'};
  for (const imageKeywords of ['长'.repeat(65),['柔光'],null,4,'换\n行','   ','https://example.org','<script>']){
    assert.equal((await juben({...art,imageKeywords},env,assert.fail,assert.fail))[0],400);
  }
  for (const input of [sample,pair,{...sample,kind:'poster'}]) {
    assert.equal((await juben({...input,imageKeywords:'雨夜'},env,assert.fail,assert.fail))[0],400);
  }
  assert.equal((await juben({...art,imageKeywords:'薄雾'},env,()=>false,assert.fail))[0],429);
});

test('an explicit scene or object leads the redraw instead of competing with the preset story',async()=>{
  const base={kind:'image',play:'wild',role:'银屏',style:0,visual:'wild-group'};
  async function promptFor(params) {
    let prompt;
    const [status]=await juben({...base,...params},env,k=>k==='image',async(_,{body})=>{
      const request=JSON.parse(body);
      prompt=request.prompt;
      assert.equal(request.n,1);
      return Response.json({data:[{b64_json:'/9j/mocked'}]});
    });
    assert.equal(status,200);
    return prompt;
  }
  const preset=await promptFor({});
  assert.equal(await promptFor({imageKeywords:''}),preset);
  assert.match(preset,/海滩.*汽水瓶/);
  assert.match(preset,/二八大杠/);
  for (const [imageKeywords,setting] of [['银幕',undefined],['旧录像厅，银幕占满背景，放映机的光穿过烟雾',0],['雨夜、桥下的旧售票亭、蓝色霓虹',undefined]]) {
    const prompt=await promptFor({imageKeywords,setting});
    assert.ok(prompt.includes(JSON.stringify(imageKeywords)));
    assert.ok(prompt.indexOf(imageKeywords)<prompt.indexOf('海滩'),'keyboard input has priority over the selected preset');
    assert.match(prompt,/银屏/);
    assert.match(prompt,/九十年代/);
    assert.match(prompt,/主体.*物件.*地点/);
    assert.match(prompt,/清晰可见/);
    assert.match(prompt,/无文字/);
    assert.doesNotMatch(prompt,/仅用于调整|优先保留剧本时代、人物、场景|地点只用此处|二八大杠/);
  }
  const lighting=await promptFor({imageKeywords:'薄雾、冷色调'});
  assert.match(lighting,/薄雾、冷色调/);
  assert.match(lighting,/只.*光影.*沿用.*海滩.*汽水瓶/);
});
