import test from 'node:test';
import assert from 'node:assert/strict';
import {compare,normalizeName,validateCandidates} from './compare.mjs';
import {qiuziti,souziti,ProviderError} from './providers.mjs';

const result=(id,names,status='success')=>({id,status,candidates:names.map((name,i)=>({name,rank:i+1,score:null,url:''}))});
test('cross-check distinguishes top agreement, overlap, disagreement and missing evidence',()=>{
  assert.equal(compare({a:result('a',['Font A']),b:result('b',['Font A'])}).state,'top_agreement');
  const overlap=compare({a:result('a',['Font A','Font B']),b:result('b',['Font B','Font C'])});
  assert.equal(overlap.state,'candidate_overlap');assert.equal(overlap.candidates[0].name,'Font B');
  assert.equal(compare({a:result('a',['Font A']),b:result('b',['Font B'])}).state,'disagreement');
  const single=compare({a:result('a',['Font A']),b:result('b',['Font A'],'error')});
  assert.equal(single.state,'single_source');assert.equal(single.candidates[0].support,1);
  assert.equal(compare({a:result('a',[],'no_match')}).state,'no_results');
});
test('each provider has one vote and weights or versions are never silently merged',()=>{
  const x=compare({a:result('a',['Font A','Font A']),b:result('b',['Font A Bold'])});
  assert.equal(x.candidates.length,2);assert.equal(x.candidates[0].support,1);
  assert.notEqual(normalizeName('Source Han Sans CN Regular'),normalizeName('Source Han Sans CN Bold'));
  assert.notEqual(normalizeName('思源黑体 CN'),normalizeName('思源黑体 SC'));
  const alias=compare({a:result('a',['思源黑体 CN Regular']),b:result('b',['Source Han Sans CN Regular'])},{'思源黑体 CN Regular':'Source Han Sans CN Regular'});
  assert.equal(alias.candidates[0].support,2);assert.equal(alias.candidates[0].license,'unknown');
});
test('manual result imports reject unsafe URLs and retain explicit order',()=>{
  assert.throws(()=>validateCandidates([{name:'a',url:'javascript:alert(1)'}]));
  assert.throws(()=>validateCandidates([{name:''}]));
  assert.deepEqual(validateCandidates([{name:'Font B'},{name:'Font A'}]).map(x=>x.rank),[1,2]);
});
test('provider adapter corrects OCR and joins names by identifier, not metadata response order',async()=>{
  const original=globalThis.fetch;
  const responses=[{success:true,data:[{imgData:'glyphA'},{imgData:'glyphB'}]},{success:true,bHandCorrect:true,searchData:{word:'中;文;'}},{success:true,text:'中文',data:[{md5:'a',similarity:.9},{md5:'b',similarity:.8}]},{success:true,data:{data:[{md5:'b',id:2,fontName:'B',copyrightState:'0'},{md5:'a',id:1,fontName:'A',copyrightState:'1'}]}}];
  const calls=[];
  globalThis.fetch=async(url,options)=>{calls.push({url,options});return new Response(JSON.stringify(responses.shift()),{status:200,headers:{'Content-Type':'application/json'}});};
  try{
    const r=await qiuziti({bytes:Buffer.from('test'),mime:'image/png',ext:'.png'},'中文',new AbortController().signal,()=>{});
    assert.deepEqual(r.candidates.map(x=>x.name),['A','B']);
    assert.equal(calls[2].options.body.get('word'),'中;文');
    assert.equal(r.candidates[0].license,'unknown');assert.match(r.candidates[0].licenseHint,/需授权/);
  }finally{globalThis.fetch=original;}
});
test('captcha or login refusals do not produce invented candidates',async()=>{
  const original=globalThis.fetch;globalThis.fetch=async()=>new Response('blocked',{status:403});
  try{await assert.rejects(qiuziti({bytes:Buffer.from('x'),mime:'image/png',ext:'.png'},'',new AbortController().signal,()=>{}),e=>e instanceof ProviderError&&e.status==='action_required');}
  finally{globalThis.fetch=original;}
});
test('SouZiTi reads the follow-up cached results instead of treating an empty submit response as no match',async()=>{
  const original=globalThis.fetch,calls=[];
  const responses=[{result:'OK',autoFiles:['a','b'],autoGroup:[0,1],md5str:'current-job-id'},{result:'OK',files:[],words:'AB'},{result:'OK',words:'AB',files:[{post_title:'Example font',post_name:'example-font',score:88}]}];
  globalThis.fetch=async(url)=>{calls.push(url);return new Response(JSON.stringify(responses.shift()),{status:200});};
  try{
    const r=await souziti({bytes:Buffer.from('test'),mime:'image/png',ext:'.png'},'AB',new AbortController().signal,()=>{});
    assert.equal(r.candidates[0].name,'Example font');assert.match(calls[2],/search22\/cache\?recovery_md5str=current-job-id/);
  }finally{globalThis.fetch=original;}
});
