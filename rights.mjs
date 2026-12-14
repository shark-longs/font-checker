import {normalizeName} from './compare.mjs';

export const USAGES={video:'视频 / 自媒体',advertising:'商业广告',print:'印刷 / 包装',web:'网页字体嵌入',app:'软件 / 游戏嵌入',font_distribution:'字体文件再分发',personal:'个人学习'};
export const RISK_LABELS={identity:'字体身份待确认',unknown:'授权证据不足',conflict:'发现授权冲突',conditional:'已记录覆盖依据',replace:'建议替换'};
const checkedAt='2026-10-22';
// Exact names only. This small catalogue offers reference links; it never grants a licence by substring.
const registry=[
  ...[
    ['Inter','https://github.com/rsms/inter/blob/master/LICENSE.txt'],
    ['Roboto','https://github.com/google/fonts/blob/main/ofl/roboto/OFL.txt'],
    ['Open Sans','https://github.com/google/fonts/blob/main/ofl/opensans/OFL.txt'],
    ['Montserrat','https://github.com/google/fonts/blob/main/ofl/montserrat/OFL.txt'],
    ['Source Sans 3','https://github.com/adobe-fonts/source-sans/blob/release/LICENSE.md'],
  ].map(([name,url])=>({name,kind:'open',names:[name,...['Regular','Bold','Italic','Bold Italic'].map(style=>name+' '+style)],license:'SIL OFL 1.1（须核对实际版本）',url,checkedAt})),
  ...['Arial','Times New Roman','Georgia','Verdana','Tahoma','Trebuchet MS','Impact','Consolas','Courier New','Segoe UI','Calibri','Cambria','Microsoft Sans Serif'].map(name=>({name,names:[name,...['Regular','Bold','Italic','Bold Italic'].map(style=>name+' '+style)],license:'按字体来源与许可场景核查；系统字体不等于任意用途免费',url:'https://learn.microsoft.com/en-us/typography/fonts/font-faq',checkedAt})),
  {names:['思源黑体','思源黑体 CN Regular','Source Han Sans','Source Han Sans CN Regular','SourceHanSansSC-Regular','SourceHanSansCN-Regular'],name:'思源黑体 / Source Han Sans',kind:'open',license:'SIL OFL 1.1',url:'https://github.com/adobe-fonts/source-han-sans/blob/master/LICENSE.txt',checkedAt},
  {names:['思源宋体','思源宋体 CN Regular','Source Han Serif','Source Han Serif CN Regular','SourceHanSerifSC-Regular','SourceHanSerifCN-Regular'],name:'思源宋体 / Source Han Serif',kind:'open',license:'SIL OFL 1.1',url:'https://github.com/adobe-fonts/source-han-serif/blob/master/LICENSE.txt',checkedAt},
];
export function licenseReference(candidate){
  // Do not infer a licence from aliases: only an original candidate name/file can match.
  const keys=(candidate.names||[candidate.name]).map(n=>normalizeName(n.split(/[\\/]/).at(-1).replace(/\.(otf|ttf|ttc)$/i,'')));
  const match=registry.find(r=>r.names.some(n=>keys.includes(normalizeName(n))));
  return match?{name:match.name,kind:match.kind||'unknown',license:match.license,url:match.url,checkedAt:match.checkedAt}:null;
}
export function today(){return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());}
export function validateContext(value={}){
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('使用场景格式错误。');
  const usage=value.usage??'video';if(!Object.hasOwn(USAGES,usage))throw new Error('未知使用场景。');
  return {usage,holder:String(value.holder||'').trim().slice(0,160)};
}
export function validateReview(value){
  const licenseKind=value.licenseKind??'unknown';
  if(!['unknown','open','paid','restricted'].includes(licenseKind))throw new Error('未知授权类型。');
  const allowedUsages=value.allowedUsages??[];
  if(!Array.isArray(allowedUsages)||allowedUsages.some(u=>!Object.hasOwn(USAGES,u)))throw new Error('授权用途格式错误。');
  const expires=String(value.expires||'');
  if(expires&&(!/^\d{4}-\d{2}-\d{2}$/.test(expires)||!Number.isFinite(Date.parse(expires))||new Date(expires).toISOString().slice(0,10)!==expires))throw new Error('请输入有效的授权截止日期。');
  const evidence=String(value.evidence||'').trim();
  if(evidence){const u=new URL(evidence);if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw new Error('授权依据须为 HTTP 或 HTTPS 链接。');}
  if(evidence.length>1200)throw new Error('依据链接过长。');
  return {licenseKind,allowedUsages:[...new Set(allowedUsages)],expires,evidence,holder:String(value.holder||'').trim().slice(0,160),identityConfirmed:value.identityConfirmed===true,scopeConfirmed:value.scopeConfirmed===true,perpetual:value.perpetual===true};
}
export function assessRights(candidate,review={},context={},date=today()){
  const reference=licenseReference(candidate),usage=context.usage||'video';
  const result=(state,reasons)=>({state,label:RISK_LABELS[state],reasons,reference,usage:USAGES[usage],evaluatedOn:date});
  if(!review.identityConfirmed)return result('identity',['尚未人工确认此候选的字形、字重与版本；候选并不等于截图实际使用的字体。']);
  if(review.status==='replace')return result('replace',['该字体已标记为拟替换，请在发布前完成替换。']);
  if(review.licenseKind==='restricted')return result('conflict',['人工核查记录表明该许可不覆盖本次用途，请补充授权或替换。']);
  if(!['open','paid'].includes(review.licenseKind))return result('unknown',['请记录版权方许可或购买凭证；第三方“免费商用”标签不足以确认授权。']);
  if(review.expires&&review.expires<date)return result('conflict',['所记录的授权已于 '+review.expires+' 到期。']);
  if(!(review.allowedUsages||[]).includes(usage))return result('conflict',['所记录的许可用途未包含“'+USAGES[usage]+'”。']);
  if(review.licenseKind==='paid'){
    if(!context.holder||!review.holder)return result('unknown',['请填写实际使用主体和凭证被授权主体。']);
    if(context.holder.normalize('NFKC').trim()!==review.holder.normalize('NFKC').trim())return result('conflict',['实际使用主体与记录的被授权主体不一致。']);
    if(!review.expires&&!review.perpetual)return result('unknown',['请记录授权截止日期，或确认凭证明确为永久授权。']);
  }
  if(!review.evidence||!review.scopeConfirmed)return result('unknown',['请提供原始许可 / 凭证链接，并核实地域、平台、版本与其他限制覆盖本次使用。']);
  return result('conditional',['依据人工填写的字体身份、许可用途和主体记录，本次使用有覆盖依据；软件未向版权方验证凭证真实性。']);
}
export function rightsSummary(job,comparison){
  const context=validateContext(job.context||{});
  const items=comparison.candidates.map(c=>({key:c.key,name:c.name,...assessRights(c,job.reviews?.[c.key],context)}));
  return {context,items,counts:Object.fromEntries(Object.keys(RISK_LABELS).map(k=>[k,items.filter(x=>x.state===k).length])),notice:'以下为候选字体的授权核查，不代表这些候选均被使用。未识别、未匹配或有覆盖依据均不构成侵权与否的法律结论。'};
}
