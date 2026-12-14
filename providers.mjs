// Normal website requests, without private credentials, captcha bypass or paid calls.
import {checkYuzu} from './yuzu.mjs';
export const PROVIDERS = [
  {id:'localenglish',name:'本机英文字体比对',url:'https://learn.microsoft.com/en-us/typography/fonts/font-faq',mode:'auto',primary:true,defaultSelected:true,icon:'Aa',note:'离线逐一比对本机已安装字体、字重与斜体；未安装字体不在识别范围'},
  {id:'whatfontis',name:'WhatFontIs · 英文字库',url:'https://www.whatfontis.com/',mode:process.env.WHATFONTIS_API_KEY?'auto':'check',primary:true,icon:'W',note:process.env.WHATFONTIS_API_KEY?'已配置官方 API；勾选后发送截图并消耗账户额度':'需配置官方 API 密钥；当前可在官网识别后导入结果'},
  {id:'whatthefont',name:'WhatTheFont · MyFonts',url:'https://www.myfonts.com/pages/whatthefont',mode:'manual',primary:true,icon:'M',note:'外部英文字库辅助核对：下载框选图，在官网上传后导入候选；尚未自动接入'},
  {id:'matcherator',name:'Fontspring Matcherator',url:'https://www.fontspring.com/matcherator',mode:'manual',primary:true,icon:'Fs',note:'外部英文字库辅助核对：下载框选图，在官网上传后导入候选；尚未自动接入'},
  {id:'qiuziti',name:'求字体网',url:'https://www.qiuziti.com/',mode:'auto',note:'上传、拆字、识别、候选名称自动汇总'},
  {id:'souziti',name:'搜字体',url:'https://www.souziti.com/',mode:'auto',note:'独立检索来源；先尝试本机 OCR，支持文字校正'},
  {id:'hellofont',name:'字由 AI',url:'https://www.hellofont.cn/font-ai',mode:'check',note:'当前仅检查网站状态与导入人工结果，自动识别尚未接入'},
  {id:'likefont',name:'LikeFont 识字体',url:'https://www.likefont.com/',mode:'check',note:'当前仅检查网站状态与导入人工结果，官方 API 待接入'},
  {id:'yuzu',name:'YuzuMarker · CJK 模型',url:'https://huggingface.co/spaces/gyrojeff/YuzuMarker.FontDetection',mode:'auto',note:'开源中日韩字体模型；默认将框选图发送至 Hugging Face，可配置本机服务'},
];

export class ProviderError extends Error {
  constructor(status,message){super(message);this.status=status;}
}

function refuse(body) {
  if (/临时维护公告|网站维护中|系统维护中/.test(body)) throw new ProviderError('maintenance','网站正在维护，未获得识别结果。');
  if (/<meta[^>]+http-equiv=["']refresh/i.test(body)) throw new ProviderError('unavailable','网站返回跳转占位页，暂时无法识别。');
}

// Each recognition job gets its own short-lived public website session.
export function session(signal, referer) {
  const cookies=new Map();
  return async function request(url,body,json=true) {
    const headers={'User-Agent':'Mozilla/5.0','Referer':referer,'Origin':new URL(referer).origin};
    const cookie=cookies.get(new URL(url).hostname);
    if(cookie) headers.Cookie=cookie;
    const r=await fetch(url,{method:body?'POST':'GET',body,headers,redirect:'manual',signal:AbortSignal.any([signal,AbortSignal.timeout(20000)])});
    const set=r.headers.getSetCookie?.()||[];
    if(set.length) cookies.set(new URL(url).hostname,set.map(x=>x.split(';')[0]).join('; '));
    if(r.status===401||r.status===403||r.status===429) throw new ProviderError('action_required',`来源返回 HTTP ${r.status}，需要在官网处理登录、验证码或额度限制。`);
    const text=await r.text();
    refuse(text);
    if(!r.ok) throw new ProviderError('error',`来源返回 HTTP ${r.status}。`);
    if(!json)return text;
    let d;
    try{d=JSON.parse(text);}catch{throw new ProviderError('unavailable','来源没有返回预期的识别数据。');}
    if(d.success===false||d.is_success===false||['ERROR','NOTOK'].includes(d.result)) {
      const msg=String(d.error||d.err_msg||d.msg||d.message||'识别服务拒绝了请求。').slice(0,240);
      throw new ProviderError(/登录|验证码|次数|额度|会员/.test(msg)?'action_required':'error',msg);
    }
    return d;
  };
}

export async function checkProvider(id,signal) {
  if(id==='localenglish')return {status:process.platform==='win32'?'available':'unavailable',message:process.platform==='win32'?'本机比对可用，识别全程离线；仅覆盖已安装字体。':'需要 Windows 本机字体与绘图组件。'};
  if(id==='whatfontis')return {status:process.env.WHATFONTIS_API_KEY?'available':'not_integrated',message:process.env.WHATFONTIS_API_KEY?'已配置 API 密钥；是否有效及额度以识别请求为准。':'未配置官方 API 密钥，请在官网识别后导入结果。'};
  if(id==='yuzu')return checkYuzu(signal);
  const p=PROVIDERS.find(x=>x.id===id);
  const request=session(signal,p.url);
  try {
    await request(p.url,undefined,false);
    return {status:p.mode==='auto'?'available':'not_integrated',message:p.mode==='auto'?'网站可访问；识别是否成功以本次请求为准。':'网站可访问，自动识别尚未接入；可打开官网识别并导入结果。'};
  }catch(e){return {status:e.status||'unavailable',message:e.message};}
}

function textChars(text){return Array.from(text.normalize('NFKC')).filter(c=>/[\p{L}\p{N}]/u.test(c));}
function wordChoices(raw){return String(raw||'').split(';').filter(Boolean).map(x=>Array.from(x)[0]);}

export async function qiuziti(image,hint,signal,progress) {
  const request=session(signal,PROVIDERS.find(p=>p.id==='qiuziti').url);
  progress('正在上传图片并寻找单字');
  const form=new FormData();form.append('file',new Blob([image.bytes],{type:image.mime}),'screenshot'+image.ext);
  const upload=await request('https://s.qiuziti.com/font/uploadFontImg',form);
  let pieces=(upload.data||[]).filter(x=>x.imgData);
  if(!pieces.length&&upload.base64){
    const parts=await request('https://s.qiuziti.com/font/getComponents',new URLSearchParams({base64:upload.base64,merge_type:'1',bNeedRevertBack:'0'}));
    pieces=(parts.data||[]).filter(x=>x.imgData);
  }
  if(!pieces.length)throw new ProviderError('no_match','未拆分出可识别文字，请裁出一行清晰文字后重试。');
  pieces=pieces.slice(0,4);
  const query=new FormData();for(const x of pieces)query.append('base64[]',x.imgData);
  progress('正在识别文字与字形');
  let result=await request('https://s.qiuziti.com/font/confirmComponents',query);
  const guessed=wordChoices(result.searchData?.word||result.text);
  const supplied=textChars(hint);
  const count=pieces.length;
  const chars=(supplied.length>=count?supplied:guessed).slice(0,count);
  const needsCorrection=!!result.bHandCorrect||!!result.searchData?.b_hand_correct_;
  const warnings=[];
  if(supplied.length&&supplied.length<count)warnings.push('填写文字少于自动拆字数，本次使用来源 OCR 猜测，需核对拆字。');
  if(supplied.length===count&&hint)warnings.push('文字按自动拆字的阅读顺序对应，请核对有无拆散偏旁或粘连。');
  if(needsCorrection||supplied.length>=count){
    if(chars.length!==count)throw new ProviderError('action_required','文字识别不完整，请填写截图中的文字后重试。');
    progress('正在匹配候选字体');
    query.append('word',chars.join(';'));
    result=await request('https://s.qiuziti.com/font/confirmComponents',query);
    if(!supplied.length)warnings.push('使用来源 OCR 猜测文字自动续查；请核对识别文字及单字切分，结果属于初筛。');
  }
  const raw=(result.data||[]).slice(0,10);
  if(!raw.length)return {candidates:[],text:result.text||chars.join(''),warnings,pieces:count};
  progress('正在获取字体名称');
  const names=await request('https://s.qiuziti.com/simpleGetByIds?'+new URLSearchParams({fontId:raw.map(x=>x.md5).join(',')}));
  const byId=new Map((names.data?.data||[]).map(x=>[x.md5,x]));
  const candidates=raw.map((r,i)=>{
    const n=byId.get(r.md5);if(!n?.fontName)return null;
    const hints={'0':'源站标注：商用免费','1':'源站标注：商用需授权','2':'源站标注：可商用但保留著作权','3':'源站标注：可商用但需书面授权','4':'源站标注：阿里巴巴旗下平台免费商用','5':'源站标注：京东平台免费使用','99':'源站标注：商用需授权'};
    return {name:n.fontName,rank:i+1,score:Number.isFinite(r.similarity)?r.similarity:null,scoreLabel:'源站相似度（非概率）',url:'https://www.qiuziti.com/download?id='+encodeURIComponent(r.md5),licenseHint:hints[n.copyrightState]||'源站未提供授权提示',raw:{md5:r.md5,id:n.id,copyrightState:n.copyrightState,originalDistance:r.orginSimilarity},license:'unknown'};
  }).filter(Boolean);
  if(raw.length&&!candidates.length)throw new ProviderError('error','获得了候选编号，但未能获取名称，不能参与交叉核对。');
  return {candidates,text:result.text||chars.join(''),warnings,pieces:count};
}

export async function souziti(image,hint,signal,progress) {
  const request=session(signal,PROVIDERS.find(p=>p.id==='souziti').url);
  progress('正在上传图片并拆字');
  const form=new FormData();form.append('transData','{}');form.append('blob',new Blob([image.bytes],{type:image.mime}),'screenshot'+image.ext);
  const upload=await request('https://dynamic.souziti.com/shibie/file21',form);
  const files=upload.autoFiles||[],groups=upload.autoGroup||[];
  const chars=textChars(hint);
  if(!files.length)throw new ProviderError('no_match','未能拆分出单字，请裁出清晰的文字区域。');
  // ponytail: do not guess the mapping when a Chinese radical was split; ask for a tighter crop.
  if(files.length!==chars.length)throw new ProviderError('action_required',`来源拆出 ${files.length} 个字块，识别文字有 ${chars.length} 个字，无法可靠对应；请裁出间距清晰的一行，填写准确文字后重试。`);
  const count=Math.min(4,files.length);
  if(!count)throw new ProviderError('action_required','需要填写图片文字，才能对应独立来源的字块。');
  progress('正在检索候选字体');
  const parts=chars.slice(0,count).map((c,i)=>'aa'+String(groups[i]??i).split(',').at(-1)+'|'+c);
  let d=await request('https://dynamic.souziti.com/shibie/search',new URLSearchParams({str:parts.join(','),words:chars.slice(0,count).join(''),md5str:upload.md5str,shoushen:'1'}));
  // The current homepage submits a search, then its results page reads this job's cached result.
  if(d.result==='OK'&&!d.files?.length){
    progress('正在读取官网后续识别结果');
    d=await request('https://dynamic.souziti.com/search22/cache?'+new URLSearchParams({recovery_md5str:upload.md5str}));
    if(d.result==='EXPIRE')throw new ProviderError('action_required','官网识别结果已过期，请重新检测。');
  }
  const candidates=(d.files||[]).slice(0,10).map((x,i)=>({name:x.post_title,rank:i+1,score:Number.isFinite(Number(x.score))?Number(x.score):null,scoreLabel:'源站相似度 %（非概率）',url:'https://www.souziti.com/font/'+encodeURIComponent(x.post_name)+'/',raw:{id:x.id,post_name:x.post_name},license:'unknown'})).filter(x=>x.name);
  return {candidates,text:d.words||hint,warnings:['按文字顺序对应来源自动拆字；多个候选的重合不等于字体身份已确认。']};
}
