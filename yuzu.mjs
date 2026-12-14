// Adapter for the original project's Gradio 3 HTTP API; no model weights or fonts are redistributed.
const PUBLIC_URL='https://gyrojeff-yuzumarker-fontdetection.hf.space';
export function yuzuUrl(){
  const u=new URL(process.env.YUZU_URL||PUBLIC_URL);
  if(u.username||u.password||u.search||u.hash||!(u.protocol==='https:'||(u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname))))throw new Error('YUZU_URL 须为 HTTPS 地址或本机 HTTP 服务地址。');
  return u.href.replace(/\/$/,'');
}
function unavailable(message,status='unavailable'){return Object.assign(new Error(message),{status});}
async function request(route,signal,body){
  let response;
  try{response=await fetch(yuzuUrl()+route,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,signal:AbortSignal.any([signal,AbortSignal.timeout(body?60000:15000)])});}
  catch(e){if(signal.aborted)throw e;throw unavailable('YuzuMarker 连接失败或超时，请重试或配置本机 YUZU_URL。');}
  if(!response.ok)throw unavailable(`YuzuMarker 返回 HTTP ${response.status}，本次未获得字体候选。`,[401,403,429].includes(response.status)?'action_required':'unavailable');
  let d;try{d=await response.json();}catch{throw unavailable('YuzuMarker 未返回预期的 JSON 数据。');}
  if(d.error!==undefined)throw unavailable('YuzuMarker 推理失败：'+String(d.error||'服务内部错误').slice(0,160),'error');
  return d;
}
function dependency(config){
  if(!String(config.version||'').startsWith('3.'))throw unavailable('当前适配器支持原项目 Gradio 3；服务版本已变化，请在官网识别后导入结果。','action_required');
  const components=new Map((config.components||[]).map(c=>[c.id,c.type]));
  const index=(config.dependencies||[]).findIndex(d=>d.backend_fn&&d.inputs?.length===1&&components.get(d.inputs[0])==='image'&&components.get(d.outputs?.[0])==='label');
  if(index<0||config.enable_queue)throw unavailable('YuzuMarker 接口结构或队列方式已变化，请在官网识别并导入结果。','action_required');
  return index;
}
export async function checkYuzu(signal){
  try{dependency(await request('/config',signal));return {status:'available',message:'Gradio 3 接口可连接；实际推理以本次结果为准。'};}
  catch(e){return {status:e.status||'unavailable',message:e.message};}
}
export function parseYuzu(data){
  const label=data.data?.[0];
  if(!Array.isArray(label?.confidences)||!label.confidences.length)throw unavailable('模型未返回候选列表，不能据此判断字体或授权。','error');
  const candidates=label.confidences.slice(0,9).map((c,i)=>{
    if(typeof c.label!=='string'||!c.label.trim()||c.label.length>1000||!Number.isFinite(c.confidence)||c.confidence<0||c.confidence>1)throw unavailable('模型返回了无效的候选或分数。','error');
    return {name:c.label.split(/[\\/]/).at(-1).replace(/\.(?:otf|ttf|ttc)$/i,''),rank:i+1,score:c.confidence,scoreLabel:'模型 softmax 分数（非正确概率）',url:'https://huggingface.co/spaces/gyrojeff/YuzuMarker.FontDetection',license:'unknown',raw:{fontPath:c.label}};
  });
  return {candidates,text:'',warnings:['模型仅覆盖训练字库，且可能把未知字体匹配到已有类别。低分或首选一致都不能证明字体身份或授权。'],model:'YuzuMarker.FontDetection',duration:data.duration??null};
}
export async function yuzu(image,signal,progress){
  progress('正在检查 YuzuMarker 模型接口');
  const index=dependency(await request('/config',signal));
  progress('正在运行 CJK 字体模型（最长约 60 秒）');
  const result=parseYuzu(await request('/api/predict/',signal,{fn_index:index,data:[`data:${image.mime};base64,${image.bytes.toString('base64')}`]}));
  return {...result,endpoint:yuzuUrl(),checkedAt:new Date().toISOString()};
}
