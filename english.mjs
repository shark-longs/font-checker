import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
const run=promisify(execFile);
export async function localEnglish(imagePath,text,signal,progress){
  if(process.platform!=='win32')throw Object.assign(new Error('本机英文字体比对目前需要 Windows。'),{status:'action_required'});
  if(!/^[\x20-\x7e]+$/.test(text)||text.length>80||(text.match(/[a-z]/gi)||[]).length<3)throw Object.assign(new Error('请框选一行英文，并填写完全一致的文字（保留大小写、空格与标点，3–80 字符）。'),{status:'action_required'});
  progress('正在与本机已安装字体的常规、粗体和斜体字形比对（离线）');
  let stdout;
  try{({stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./english-match.ps1',import.meta.url)),'-ImagePath',imagePath,'-TextBase64',Buffer.from(text).toString('base64')],{windowsHide:true,signal,timeout:60000,maxBuffer:300000,encoding:'utf8'}));}
  catch(e){if(signal.aborted)throw e;console.error('English matcher failed:',e.code,String(e.stderr||'').slice(0,2000));throw new Error('本机字形比对失败或超时，请使用清晰的一行英文、核对文字后重试；详见本机 server-error.log。');}
  const d=JSON.parse(stdout.replace(/^\uFEFF/,''));
  const candidates=(d.candidates||[]).filter(c=>c.score>=.55).map((c,i)=>({name:c.family+' '+c.style,rank:i+1,score:c.score,scoreLabel:'本机字形相似度（非正确概率）',url:'',license:'unknown',raw:{family:c.family,style:c.style}}));
  return {candidates,text,installedFamilies:d.installedFamilies,testedFaces:d.testedFaces,testedRenderings:d.testedRenderings,method:'local',warnings:[`仅比对本机 ${d.installedFamilies} 个已安装字体家族、${d.testedFaces} 个常规 / 粗体 / 斜体组合（部分样式可能由系统合成）。未安装字体无法精确识别，最近似候选也可能错误。`,'适合水平、单行、纯色背景英文。透视、连字、描边、渐变与字距变化会影响结果；安装字体不等于拥有本次用途的授权。']};
}
export function parseWhatFontIs(data){
  if(!Array.isArray(data))throw new Error('WhatFontIs 未返回候选列表，请检查 API 密钥、额度或官网接口说明。');
  return data.slice(0,10).map((c,i)=>{
    if(typeof c.title!=='string'||!c.title.trim()||typeof c.url!=='string')throw new Error('WhatFontIs 返回的字体结构不符合官方文档。');
    const u=new URL(c.url);if(u.protocol!=='https:')throw new Error('WhatFontIs 候选链接不是 HTTPS。');
    return {name:c.title.trim().slice(0,160),rank:i+1,url:u.href,score:null,scoreLabel:'来源未提供可比较分数',license:'unknown'};
  });
}
export async function whatFontIs(image,signal,progress){
  if(!process.env.WHATFONTIS_API_KEY)return {candidates:[],status:'not_integrated',message:'未配置官方 API 密钥。请在官网识别后导入结果；尚未执行自动识别。'};
  progress('正在调用 WhatFontIs 官方英文识别 API（消耗账户额度）');
  const r=await fetch('https://www.whatfontis.com/api2/',{method:'POST',body:new URLSearchParams({API_KEY:process.env.WHATFONTIS_API_KEY,IMAGEBASE64:'1',urlimagebase64:image.bytes.toString('base64'),limit:'10',mode:'fast'}),signal:AbortSignal.any([signal,AbortSignal.timeout(45000)])});
  if(!r.ok)throw new Error('WhatFontIs 返回 HTTP '+r.status+'，请检查账户或额度。');
  return {candidates:parseWhatFontIs(await r.json()),text:'',warnings:['官方服务的名称与排名仅用于辅助识别；第三方免费 / 个人使用标签不能直接作为商用授权。']};
}
