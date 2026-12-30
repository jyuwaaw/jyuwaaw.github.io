import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import worker from '../workers/homescreen/index.mjs';
import { reserveJuben, localBudget } from '../workers/homescreen/juben-limits.mjs';

function setup(t) {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec('CREATE TABLE quadrant_daily (day TEXT PRIMARY KEY,calls INTEGER NOT NULL) WITHOUT ROWID');
  const env = {
    QUADRANT_DB:{ prepare:sql=>({bind:(...args)=>({
      all:()=>({results:db.prepare(sql).all(Object.fromEntries(args.map((v,i)=>['?'+(i+1),v])))}),
      run:()=>db.prepare(sql).run(Object.fromEntries(args.map((v,i)=>['?'+(i+1),v])))
    })}) },
    JUBEN_IMAGE_VISITOR_LIMIT:'10',JUBEN_IMAGE_LIMIT:'30',
    JUBEN_TEXT_VISITOR_LIMIT:'10',JUBEN_TEXT_LIMIT:'30',
  };
  return {db,env};
}

test('Juben image and copy limits reject without debiting the other budget and reset at midnight UTC',async t=>{
  const {db,env}=setup(t);
  const before = new Date('2026-12-30T23:59:59.999Z');
  const after = new Date('2026-12-31T00:00:00Z');
  const run = (name,kind='image')=>reserveJuben(env,kind,name,before);
  for (const name of ['a','b','c']) {
    const results=await Promise.all(Array.from({length:15},()=>run(name)));
    assert.equal(results.filter(Boolean).length,10);
  }
  assert.equal(await run('d'),false);
  assert.equal(db.prepare('SELECT calls FROM quadrant_daily WHERE day=?').get('juben-image:2026-12-30').calls,30);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM quadrant_daily WHERE day LIKE 'visitor-juben-image:%'").get().n,3);
  assert.equal(await run('a','text'),true);
  assert.equal(await reserveJuben(env,'image','a',after),true);
  assert.equal(await reserveJuben({...env,JUBEN_IMAGE_LIMIT:0},'image','a',after),false);
  assert.equal(await reserveJuben({...env,JUBEN_IMAGE_VISITOR_LIMIT:undefined},'image','a',after),false);
  const local=localBudget();
  for (let i=0;i<10;i++) assert.equal(local('image',before),true);
  assert.equal(local('image',before),false);
  assert.equal(local('text',before),true);
  assert.equal(local('image',after),true);
});

test('worker checks the actual request, IPv6 prefix, both quotas and cleanup with a simulated image provider',async t=>{
  const {db,env}=setup(t);
  const origin='https://example.org';
  let calls=0;
  const visits=[];
  Object.assign(env,{
    ALLOWED_ORIGINS:origin, OPENAI_API_KEY:'local-test',
    REVIEW_LIMIT:{limit:async ({key})=>{ visits.push(key); return {success:true}; }},
  });
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    assert.equal(url,'https://api.openai.com/v1/images/generations');
    calls++;
    const data=JSON.parse(init.body);
    assert.equal(data.n,1);
    assert.equal(data.size,'1104x1472');
    assert.equal(data.quality,'medium');
    assert.equal(data.model,'gpt-image-2.6-flare');
    assert.match(data.prompt,/沈青/);
    assert.doesNotMatch(data.prompt,/TEST_VENUE/);
    return Response.json({data:[{b64_json:'/9j/ok'}]});
  });
  const image={kind:'image',style:0,play:'qing',role:'沈青',place:'TEST_VENUE'};
  const send=async(ip,body=image,headers={},config=env)=>{
    const request=new Request('https://test.invalid/juben',{
      method:'POST',headers:{Origin:origin,'CF-Connecting-IP':ip,'Content-Type':'application/json', ...headers},
      body:JSON.stringify(body),
    });
    return worker.fetch(request,config);
  };
  const address='2001:db8:3210:7::1';
  assert.equal((await send(address,image,{Origin:'https://elsewhere.invalid'})).status,403);
  assert.equal((await send(address,{...image,role:'别的剧本'})).status,400);
  assert.equal((await send(address,{...image,padding:'x'.repeat(4200)})).status,400);
  assert.equal((await send(address,image,{}, {...env,REVIEW_LIMIT:{limit:async()=>({success:false})}})).status,429);
  assert.equal(calls,0);
  for(let j=0;j<10;j++) {
    const res=await send('2001:0db8:3210:0007::'+(j+1));
    assert.equal(res.status,200);
    assert.equal(res.headers.get('cache-control'),'no-store');
    assert.equal(res.headers.get('access-control-allow-origin'),origin);
  }
  assert.equal((await send(address)).status,429);
  assert.ok(visits.every(k=>k==='juben:2001:db8:3210:7::/64'));
  assert.equal(calls,10);
  assert.equal((await send('192.0.2.6')).status,200);
  assert.equal((await send('192.0.2.7',image,{}, {...env,JUBEN_IMAGE_LIMIT:'11'})).status,429);
  assert.equal(calls,11);
  db.exec("INSERT INTO quadrant_daily (day,calls) VALUES ('visitor-juben-image:stale:2000-01-01',10)");
  await worker.scheduled({},env);
  const days=db.prepare('SELECT day FROM quadrant_daily').all().map(r=>r.day);
  assert.equal(days.length,3);
  assert.doesNotMatch(days.join(' '),/192\.0|db8:|stale/);
});
