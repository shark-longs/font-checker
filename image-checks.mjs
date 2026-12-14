import {ProviderError} from './providers.mjs';
export const IMAGE_CHECKS=[
  {id:'rf123',name:'123RF AI Image Checker',url:'https://tools.123rf.com/ai-image-checker',note:'检查品牌、地标、人物与艺术作品等风险；返回 AI 估计，不覆盖字体授权。'},
  {id:'tineye',name:'TinEye 反向图像搜索',url:'https://tineye.com/',note:'反查相似图片与来源网页；无 API 密钥时使用官网辅助模式。'},
];
export function imageCheckOptions(){return IMAGE_CHECKS.map(x=>({...x,configured:x.id==='rf123'||!!process.env.TINEYE_API_KEY}));}
function safeUrl(value){try{const u=new URL(value);return ['https:','http:'].includes(u.protocol)?u.href:'';}catch{return '';}}
async function readJson(response){
  const text=await response.text();
  let d;try{d=JSON.parse(text);}catch{throw new ProviderError('unavailable','来源没有返回预期数据，请通过官网检查。');}
  if(!response.ok)throw new ProviderError([401,403,429].includes(response.status)?'action_required':'error',String(d.error||d.messages?.join('; ')||`来源返回 HTTP ${response.status}`).slice(0,240));
  return d;
}
export function parseTinEye(d){
  if(d.code!==200)throw new ProviderError('error',String(d.messages?.join('; ')||'TinEye 查询未成功。').slice(0,240));
  if(!Array.isArray(d.results?.matches))throw new ProviderError('error','TinEye 未返回预期的匹配列表。');
  return {
    status:'success',method:'api',message:`TinEye 返回 ${d.results.matches.length} 条匹配记录；未匹配不代表没有版权风险。`,
    matches:d.results.matches.slice(0,10).map(m=>({domain:String(m.domain||''),score:Number.isFinite(m.score)?m.score:null,imageUrl:safeUrl(m.image_url),backlinks:(m.backlinks||[]).slice(0,8).map(b=>({url:safeUrl(b.backlink||b.url),crawlDate:String(b.crawl_date||'')})).filter(x=>x.url)})),
    stats:d.stats||{},sourceUrl:IMAGE_CHECKS[1].url,
  };
}
export async function runImageCheck(id,image,signal,progress){
  if(id==='rf123'){
    progress('正在上传整图并检查内容与版权风险');
    const form=new FormData();form.append('image',new Blob([image.bytes],{type:image.mime}),'screenshot'+image.ext);
    const response=await fetch('https://tools.123rf.com/ai-image-checker/api/check-image',{method:'POST',body:form,headers:{Referer:IMAGE_CHECKS[0].url,Origin:'https://tools.123rf.com'},signal:AbortSignal.any([signal,AbortSignal.timeout(60000)])});
    const d=await readJson(response);
    if(!d.result?.contentSafety||!d.result?.copyrightAndResale)throw new ProviderError('error','123RF 未返回完整检查结果。');
    return {status:'success',method:'automatic',message:'已获得 123RF 的 AI 风险估计；不是授权或侵权结论。',assessment:d.result,sourceUrl:IMAGE_CHECKS[0].url};
  }
  if(id==='tineye'){
    const key=process.env.TINEYE_API_KEY;
    if(!key)return {status:'action_required',method:'website',message:'未配置 TinEye API 密钥，当前为官网辅助模式：下载本次整图，到官网上传，再保存来源链接。尚未执行反向搜索。',matches:[],sourceUrl:IMAGE_CHECKS[1].url};
    progress('正在通过官方 API 反查整图（消耗账户查询额度）');
    const form=new FormData();form.append('image_upload',new Blob([image.bytes],{type:image.mime}),'screenshot'+image.ext);
    form.append('limit','10');form.append('offset','0');form.append('sort','score');form.append('order','desc');
    const response=await fetch('https://api.tineye.com/rest/search/',{method:'POST',body:form,headers:{'x-api-key':key},signal:AbortSignal.any([signal,AbortSignal.timeout(60000)])});
    return parseTinEye(await readJson(response));
  }
  throw new Error('未知图片检查方式。');
}
