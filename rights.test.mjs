import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {assessRights,licenseReference,validateReview,validateContext} from './rights.mjs';
import {parseYuzu,yuzu} from './yuzu.mjs';

const candidate={name:'SourceHanSansSC-Regular'};
const context={usage:'video',holder:'测试公司'};
const paid={identityConfirmed:true,scopeConfirmed:true,licenseKind:'paid',holder:'测试公司',allowedUsages:['video'],perpetual:true,evidence:'https://example.org/receipt'};
test('risk rules require identity and evidence; never treat a free label or no match as clearance',()=>{
  assert.equal(assessRights(candidate,{},context).state,'identity');
  assert.equal(assessRights(candidate,{...paid,identityConfirmed:false},context).state,'identity');
  assert.equal(assessRights(candidate,{...paid,evidence:''},context).state,'unknown');
  assert.equal(assessRights(candidate,{...paid,scopeConfirmed:false},context).state,'unknown');
  assert.equal(assessRights(candidate,{...paid,licenseKind:'unknown'},context).state,'unknown');
  assert.equal(assessRights(candidate,paid,context).state,'conditional');
  assert.equal(assessRights(candidate,{...paid,licenseKind:'open'},context).state,'conditional');
});
test('risk rules catch expiry, scope and holder conflicts, including re-evaluation after context changes',()=>{
  assert.equal(assessRights(candidate,{...paid,expires:'2026-10-21'},context,'2026-10-22').state,'conflict');
  assert.equal(assessRights(candidate,{...paid,expires:'2026-10-22'},context,'2026-10-22').state,'conditional');
  assert.equal(assessRights(candidate,paid,{...context,usage:'app'}).state,'conflict');
  assert.equal(assessRights(candidate,paid,{...context,holder:'另一个公司'}).state,'conflict');
  assert.equal(assessRights(candidate,{...paid,holder:'A-B Ltd'},{...context,holder:'A B Ltd'}).state,'conflict');
  assert.equal(assessRights(candidate,paid,{...context,holder:''}).state,'unknown');
  assert.equal(assessRights(candidate,{...paid,perpetual:false},context).state,'unknown');
  assert.equal(assessRights(candidate,{...paid,licenseKind:'restricted'},context).state,'conflict');
});
test('licence references match exact original names, and reject lookalikes and invalid inputs',()=>{
  assert.ok(licenseReference(candidate));
  assert.equal(licenseReference({name:'Fake SourceHanSansSC-Regular Extra'}),null);
  assert.equal(licenseReference({name:'renamed',names:['Unknown Font']}),null);
  assert.throws(()=>validateReview({expires:'2026-02-30'}));
  assert.throws(()=>validateReview({evidence:'javascript:alert(1)'}));
  assert.throws(()=>validateReview({allowedUsages:['all']}));
  assert.throws(()=>validateContext({usage:'all'}));
  assert.equal(validateReview({identityConfirmed:'true'}).identityConfirmed,false);
});
test('Yuzu parser preserves original class names and distinguishes scores from identity probability',()=>{
  const result=parseYuzu({data:[{confidences:[{label:'folder/Example-Regular.otf',confidence:.18}]}]});
  assert.equal(result.candidates[0].name,'Example-Regular');
  assert.equal(result.candidates[0].raw.fontPath,'folder/Example-Regular.otf');
  assert.equal(result.candidates[0].license,'unknown');
  assert.match(result.candidates[0].scoreLabel,/非正确概率/);
  assert.throws(()=>parseYuzu({data:[]}));
  assert.throws(()=>parseYuzu({data:[{confidences:[{label:'x',confidence:1.1}]}]}));
});
test('Yuzu adapter discovers the real prediction index and sends only the image',async()=>{
  const original=globalThis.fetch,calls=[];
  globalThis.fetch=async(url,options)=>{
    calls.push({url,options});
    return Response.json(calls.length===1?{version:'3.24.1',components:[{id:4,type:'image'},{id:5,type:'label'}],dependencies:[{backend_fn:false},{backend_fn:true,inputs:[4],outputs:[5]}]}:{data:[{confidences:[{label:'fonts/Example.otf',confidence:.8}]}]});
  };
  try{const result=await yuzu({bytes:Buffer.from('image'),mime:'image/png'},new AbortController().signal,()=>{});assert.equal(result.candidates[0].name,'Example');assert.deepEqual(JSON.parse(calls[1].options.body),{fn_index:1,data:['data:image/png;base64,aW1hZ2U=']});}
  finally{globalThis.fetch=original;}
});
test('local API persists review evidence, re-evaluates scope and rejects cross-site writes',async()=>{
  const data=await fs.mkdtemp(path.join(os.tmpdir(),'fontcheck-test-'));
  const child=spawn(process.execPath,['server.mjs'],{cwd:new URL('.',import.meta.url),env:{...process.env,FONTCHECK_PORT:'0',FONTCHECK_DATA:data,TINEYE_API_KEY:''},windowsHide:true,stdio:['ignore','pipe','pipe']});
  try{
    const base=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('server startup timeout')),10000);
      child.once('error',reject);child.stdout.on('data',chunk=>{const m=String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timer);resolve(m[0]);}});
    });
    const boot=await(await fetch(base+'/api/bootstrap')).json();
    assert.equal(boot.version,'0.4.0');assert.ok(boot.providers.some(p=>p.id==='yuzu'));assert.deepEqual(boot.providers.filter(p=>p.defaultSelected).map(p=>p.id),['localenglish']);
    const headers={'Content-Type':'application/json','X-FontCheck-Token':boot.token};
    const post=async(route,value)=>{const r=await fetch(base+route,{method:'POST',headers,body:JSON.stringify(value)});const j=await r.json();assert.ok(r.ok,JSON.stringify(j));return j;};
    const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1ioAAAAASUVORK5CYII=','base64');
    let job=await post('/api/jobs',{name:'自动化测试（合成图）',image:'data:image/png;base64,'+bytes.toString('base64'),text:'测试',providers:[],imageChecks:['tineye'],context});
    for(let n=0;n<50&&job.status==='running';n++){await new Promise(r=>setTimeout(r,30));job=await(await fetch(base+'/api/jobs/'+job.id)).json();}
    assert.equal(job.status,'completed');
    job=await post('/api/jobs/'+job.id+'/manual',{provider:'yuzu',candidates:[{name:candidate.name}]});
    const key=job.comparison.candidates[0].key;
    assert.equal(job.rights.items[0].state,'identity');
    job=await post('/api/jobs/'+job.id+'/review',{...paid,key,status:'evidence'});
    assert.equal(job.rights.items[0].state,'conditional');
    job=await post('/api/jobs/'+job.id+'/context',{...context,usage:'app'});
    assert.equal(job.rights.items[0].state,'conflict');
    const saved=JSON.parse(await fs.readFile(path.join(data,job.id+'.json'),'utf8'));
    assert.equal(saved.reviews[key].evidence,paid.evidence);assert.equal(saved.context.usage,'app');
    const blocked=await fetch(base+'/api/jobs',{method:'POST',headers:{...headers,Origin:'https://example.org'},body:'{}'});assert.equal(blocked.status,403);
    const bad=await fetch(base+'/api/jobs/'+job.id+'/review',{method:'POST',headers,body:JSON.stringify({key,expires:'2026-02-30'})});assert.equal(bad.status,400);
    await post('/api/shutdown',{});
  }finally{child.kill();}
});
