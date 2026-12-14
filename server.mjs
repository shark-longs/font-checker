import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {PROVIDERS,ProviderError,checkProvider,qiuziti,souziti} from './providers.mjs';
import {compare,validateCandidates} from './compare.mjs';
import {IMAGE_CHECKS,imageCheckOptions,runImageCheck} from './image-checks.mjs';
import {yuzu,yuzuUrl} from './yuzu.mjs';
import {USAGES,rightsSummary,validateContext,validateReview} from './rights.mjs';
import {localEnglish,whatFontIs} from './english.mjs';

const ROOT=path.dirname(fileURLToPath(import.meta.url));
const DATA=process.env.FONTCHECK_DATA?path.resolve(process.env.FONTCHECK_DATA):path.join(ROOT,'data');
await fs.mkdir(DATA,{recursive:true});
const token=crypto.randomBytes(24).toString('hex');
const jobs=new Map(),controllers=new Map();
const pendingWrites=new Map();
const run=promisify(execFile);
const MAX_BODY=2800000;

// Serialize saves for each job, then atomically replace its JSON file.
function save(job){
  const serialized=JSON.stringify(job,null,2);
  const p=(pendingWrites.get(job.id)||Promise.resolve()).catch(()=>{}).then(async()=>{
    const dest=path.join(DATA,job.id+'.json');
    await fs.writeFile(dest+'.tmp',serialized);
    await fs.rename(dest+'.tmp',dest);
  });pendingWrites.set(job.id,p);return p;
}
for(const name of await fs.readdir(DATA)){
  if(!/^[a-f0-9-]{36}\.json$/.test(name))continue;
  try{const j=JSON.parse(await fs.readFile(path.join(DATA,name),'utf8'));if(j.id+'.json'!==name)continue;
    if(j.status==='running'){j.status='interrupted';for(const r of [...Object.values(j.results),...Object.values(j.imageResults||{})])if(['running','pending'].includes(r.status)){r.status='interrupted';r.message='上次运行已中断，可重试。';}}
    jobs.set(j.id,j);
  }catch{}
}
function publicJob(job){const comparison=compare(job.results,job.aliases);return {...job,comparison,rights:rightsSummary(job,comparison)};}
function json(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));}
function imageData(value){
  if(typeof value!=='string')throw new Error('请选择图片。');
  const m=/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(value);
  if(!m)throw new Error('仅接受 PNG 或 JPG 图片。');
  const bytes=Buffer.from(m[2],'base64');
  if(bytes.length>819200||bytes.length<20)throw new Error('识别图片须小于 800 KB，请裁剪后重试。');
  const isPng=bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  const isJpeg=bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
  if((m[1]==='png'&&!isPng)||(m[1]==='jpeg'&&!isJpeg))throw new Error('图片格式与文件内容不符。');
  if(isPng&&(bytes.length<24||bytes.readUInt32BE(16)>4096||bytes.readUInt32BE(20)>4096))throw new Error('图片尺寸过大或不完整，请先裁剪。');
  return {bytes,mime:'image/'+m[1],ext:m[1]==='png'?'.png':'.jpg'};
}
async function ocr(job,image,signal){
  if(process.platform!=='win32')return {ok:false,text:'',error:'当前系统未启用 Windows OCR。'};
  const filename=path.join(DATA,job.id+image.ext);
  try{
    const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(ROOT,'ocr.ps1'),'-ImagePath',filename],{windowsHide:true,timeout:20000,maxBuffer:200000,signal,encoding:'utf8'});
    return JSON.parse(stdout.replace(/^\uFEFF/,''));
  }catch{return {ok:false,text:'',error:'Windows OCR 不可用，请填写图片中的文字。'};}
}
async function execute(job,selected,selectedChecks=[]){
  const control=new AbortController();controllers.set(job.id,control);
  const {signal}=control;
  const image=imageData(job.image);
  const progress=(id,message)=>{const r=job.results[id];r.status='running';r.message=message;};
  job.status='running';
  try{
    const hint=job.text.trim();
    if(!hint&&selected.some(x=>['localenglish','qiuziti','souziti'].includes(x))){
      job.ocr={ok:false,text:'',status:'running'};await save(job);
      job.ocr=await ocr(job,image,signal);
    }
    const detected=hint||job.ocr?.text||'';
    await save(job);
    const imageTasks=Promise.all(selectedChecks.map(async id=>{
      const r=job.imageResults[id];r.status='running';r.message='正在连接图片检查来源';r.startedAt=new Date().toISOString();
      try{Object.assign(r,await runImageCheck(id,imageData(job.auditImage||job.image),signal,message=>{r.message=message;}));}
      catch(e){r.status=signal.aborted?'cancelled':e.status||'error';r.message=signal.aborted?'检测已取消。':String(e.message).slice(0,300);}
      finally{r.finishedAt=new Date().toISOString();await save(job);}
    }));
    // Independent providers run concurrently. Souziti may wait for QiuZiTi OCR if local OCR was unavailable.
    let resolveText;const textReady=new Promise(resolve=>{resolveText=resolve;});
    if(detected||!selected.includes('qiuziti'))resolveText(detected);
    await Promise.all(selected.map(async id=>{
      const result=job.results[id];result.status='running';result.message='正在连接识别来源';
      result.startedAt=new Date().toISOString();
      try{
        let found;
        if(id==='localenglish'){
          found=await localEnglish(path.join(DATA,job.id+image.ext),detected,signal,m=>progress(id,m));
        }else if(id==='whatfontis'){
          found=await whatFontIs(image,signal,m=>progress(id,m));
          if(found.status){Object.assign(result,found);return;}
        }else if(id==='qiuziti'){
          found=await qiuziti(image,detected,signal,m=>progress(id,m));
          resolveText(found.text||'');
        }else if(id==='souziti'){
          const input=detected||await textReady;
          if(signal.aborted)throw new Error('已取消');
          found=await souziti(image,input,signal,m=>progress(id,m));
          if(!detected)found.warnings.push('本次文字由求字体 OCR 辅助，字体检索来自搜字体。');
        }else if(id==='yuzu'){
          found=await yuzu(image,signal,m=>progress(id,m));
        }else{
          const status=await checkProvider(id,signal);
          Object.assign(result,status,{candidates:[]});return;
        }
        Object.assign(result,found,{status:found.candidates.length?'success':'no_match',method:found.method||'automatic',message:found.candidates.length?`获得 ${found.candidates.length} 个字体候选`:'来源未返回匹配字体；本机未安装该字体或图片条件不足时也可能无匹配。'});
      }catch(e){result.status=signal.aborted?'cancelled':e.status||'error';result.message=signal.aborted?'检测已取消。':String(e.message).slice(0,300);result.candidates=[];}
      finally{if(id==='qiuziti')resolveText('');result.finishedAt=new Date().toISOString();await save(job);}
    }));
    await imageTasks;
    job.status=signal.aborted?'cancelled':'completed';
  }catch(e){job.status=signal.aborted?'cancelled':'error';job.error=e.message;}
  finally{job.finishedAt=new Date().toISOString();controllers.delete(job.id);await save(job);}
}

async function body(req){
  if(!String(req.headers['content-type']||'').startsWith('application/json'))throw new Error('请求须使用 JSON。');
  let size=0,chunks=[];
  for await(const chunk of req){size+=chunk.length;if(size>MAX_BODY)throw new Error('请求过大。');chunks.push(chunk);}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

const server=http.createServer(async(req,res)=>{
  try{
    const host=req.headers.host||'';
    if(!/^(127\.0\.0\.1|localhost):\d+$/.test(host))return json(res,403,{error:'仅允许本机访问。'});
    const url=new URL(req.url,'http://'+host),route=url.pathname;
    if(req.headers.origin&&req.headers.origin!=='http://'+host)return json(res,403,{error:'拒绝跨站请求。'});
    if(req.method==='POST'&&req.headers['x-fontcheck-token']!==token)return json(res,403,{error:'请刷新软件后重试。'});
    if(req.method==='GET'&&route==='/api/bootstrap')return json(res,200,{application:'font-checker',token,providers:PROVIDERS.map(p=>p.id==='yuzu'?{...p,note:'中日韩辅助来源；识别图片发送至 '+yuzuUrl()+'。英文字体不建议默认使用。'}:p),imageChecks:imageCheckOptions(),usages:USAGES,version:'0.4.0'});
    if(req.method==='POST'&&route==='/api/shutdown'){json(res,200,{ok:true});setTimeout(shutdown,100);return;}
    if(req.method==='GET'&&route==='/api/jobs')return json(res,200,[...jobs.values()].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).map(j=>({id:j.id,name:j.name,status:j.status,createdAt:j.createdAt,successfulSources:compare(j.results,j.aliases).successfulSources})).slice(0,100));
    if(req.method==='POST'&&route==='/api/health'){
      const control=new AbortController();
      return json(res,200,await Promise.all(PROVIDERS.map(async p=>({id:p.id,...await checkProvider(p.id,control.signal)}))));
    }
    if(req.method==='POST'&&route==='/api/jobs'){
      if(controllers.size>=3)return json(res,429,{error:'已有 3 个检测任务运行，请稍后再试。'});
      const d=await body(req),image=imageData(d.image);
      if(typeof d.text!=='string'||d.text.length>160)throw new Error('图片文字不能超过 160 字。');
      const selected=[...new Set(d.providers||[])].filter(id=>PROVIDERS.some(p=>p.id===id));
      const selectedChecks=[...new Set(d.imageChecks||[])].filter(id=>IMAGE_CHECKS.some(p=>p.id===id));
      if(!selected.length&&!selectedChecks.length)throw new Error('请至少选择一种检测方式。');
      if(selectedChecks.length)imageData(d.auditImage||d.image);
      const id=crypto.randomUUID(),now=new Date().toISOString();
      const job={id,createdAt:now,name:String(d.name||'未命名图片').slice(0,120),image:d.image,text:d.text,status:'running',context:validateContext(d.context),aliases:{},reviews:{},results:Object.fromEntries(selected.map(id=>[id,{id,status:'pending',message:'等待检测',candidates:[]}]))};
      if(selectedChecks.length){job.auditImage=d.auditImage||d.image;job.auditTarget='整图';job.imageResults=Object.fromEntries(selectedChecks.map(id=>[id,{id,status:'pending',message:'等待图片检查'}]));}
      await fs.writeFile(path.join(DATA,id+image.ext),image.bytes);
      jobs.set(id,job);await save(job);
      void execute(job,selected,selectedChecks).catch(e=>console.error('Job error:',e.message));
      return json(res,201,publicJob(job));
    }
    const match=/^\/api\/jobs\/([a-f0-9-]{36})(?:\/(retry|cancel|manual|alias|review|context|retry-image|image-evidence))?$/.exec(route);
    if(match){
      const job=jobs.get(match[1]);if(!job)return json(res,404,{error:'未找到检测记录。'});
      if(req.method==='GET'&&!match[2])return json(res,200,publicJob(job));
      if(req.method==='POST'){
        const action=match[2];
        if(action==='cancel'){controllers.get(job.id)?.abort();return json(res,200,{ok:true});}
        if(controllers.has(job.id))return json(res,409,{error:'请等待检测完成或取消后再修改。'});
        const d=await body(req);
        if(action==='retry'){
          if(controllers.size>=3)return json(res,429,{error:'运行任务过多。'});
          const ids=d.provider?[d.provider]:Object.keys(job.results).filter(id=>job.results[id].method!=='manual');
          if(ids.some(id=>!PROVIDERS.some(p=>p.id===id)))throw new Error('无效来源。');
          if(d.text!==undefined){if(typeof d.text!=='string'||d.text.length>160)throw new Error('文字过长。');job.text=d.text;}
          // Results must share the same text input; changing it invalidates earlier automatic evidence.
          const selected=d.text!==undefined?Object.keys(job.results).filter(id=>job.results[id].method!=='manual'):ids;
          for(const id of selected)job.results[id]={id,status:'pending',message:'等待重试',candidates:[]};
          job.status='running';delete job.finishedAt;await save(job);
          void execute(job,selected).catch(e=>console.error('Retry error:',e.message));
        }else if(action==='retry-image'){
          if(!IMAGE_CHECKS.some(x=>x.id===d.check))throw new Error('未知图片检查方式。');
          if(controllers.size>=3)return json(res,429,{error:'运行任务过多。'});
          job.imageResults??={};job.imageResults[d.check]={id:d.check,status:'pending',message:'等待重试'};
          job.status='running';await save(job);void execute(job,[],[d.check]).catch(e=>console.error(e.message));
        }else if(action==='image-evidence'){
          const urls=String(d.urls||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
          if(urls.length>20)throw new Error('最多记录 20 个来源链接。');
          for(const value of urls){const u=new URL(value);if(!['https:','http:'].includes(u.protocol))throw new Error('来源链接必须为 HTTP 或 HTTPS。');}
          const notes=String(d.notes||'').slice(0,3000);if(!urls.length&&!notes.trim())throw new Error('请填写链接或核查备注。');
          job.imageResults??={};
          job.imageResults.tineye={id:'tineye',status:'manual',method:'manual',message:'人工记录的反向搜索线索，未通过 API 自动核验。',sourceUrl:'https://tineye.com/',evidenceUrls:urls,notes,finishedAt:new Date().toISOString()};await save(job);
        }else if(action==='manual'){
          if(!PROVIDERS.some(p=>p.id===d.provider))throw new Error('无效来源。');
          const candidates=validateCandidates(d.candidates);
          job.results[d.provider]={id:d.provider,status:candidates.length?'success':'no_match',method:'manual',message:'人工录入结果；不是自动检测结果',candidates,finishedAt:new Date().toISOString()};
          await save(job);
        }else if(action==='alias'){
          if(!d.aliases||typeof d.aliases!=='object'||Array.isArray(d.aliases)||Object.keys(d.aliases).length>50)throw new Error('别名映射格式错误。');
          for(const [a,b] of Object.entries(d.aliases))if(typeof b!=='string'||!a.trim()||!b.trim()||a.length>160||b.length>160)throw new Error('别名格式错误。');
          job.aliases=d.aliases;await save(job);
        }else if(action==='context'){
          job.context=validateContext(d);await save(job);
        }else if(action==='review'){
          const key=String(d.key||'');if(!compare(job.results,job.aliases).candidates.some(c=>c.key===key))throw new Error('无效字体。');
          const status=['pending','evidence','replace'].includes(d.status)?d.status:'pending';
          const notes=String(d.notes||'').slice(0,1500),evidence=String(d.evidence||'').slice(0,1200);
          if(evidence){const u=new URL(evidence);if(!['https:','http:'].includes(u.protocol))throw new Error('请输入有效的授权依据链接。');}
          job.reviews[key]={status,notes,...validateReview(d),updatedAt:new Date().toISOString()};await save(job);
        }else return json(res,404,{error:'接口不存在。'});
        return json(res,200,publicJob(job));
      }
    }
    const staticFiles={'/':'index.html','/app.js':'app.js','/style.css':'style.css','/image-checks.css':'image-checks.css','/rights.css':'rights.css'};
    if(req.method==='GET'&&staticFiles[route]){
      res.writeHead(200,{'Content-Type':route.endsWith('.js')?'text/javascript; charset=utf-8':route.endsWith('.css')?'text/css; charset=utf-8':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",'Referrer-Policy':'no-referrer'});
      return res.end(await fs.readFile(path.join(ROOT,staticFiles[route])));
    }
    json(res,404,{error:'未找到页面。'});
  }catch(e){if(!res.headersSent)json(res,400,{error:String(e.message).slice(0,240)});else res.end();}
});
const preferred=Number(process.env.FONTCHECK_PORT||4320);
server.on('error',e=>{if(e.code==='EADDRINUSE'){console.error(`端口 ${preferred} 已占用，请打开 http://127.0.0.1:${preferred} 或设置 FONTCHECK_PORT。`);}else console.error(e.message);process.exitCode=1;});
server.listen(preferred,'127.0.0.1',()=>console.log(`FontCheck ready: http://127.0.0.1:${server.address().port}`));
function shutdown(){for(const c of controllers.values())c.abort();server.close();setTimeout(()=>process.exit(),1000).unref();}
process.on('SIGINT',shutdown);process.on('SIGTERM',shutdown);
