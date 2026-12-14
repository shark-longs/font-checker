export function normalizeName(name) {
  // Keep foundry, style, weight, script and version; do not merge visually different fonts.
  return String(name).normalize('NFKC').toLocaleLowerCase('en-US').replace(/[\s_\-–—]+/g,' ').trim();
}

export function compare(results, aliases={}) {
  const alias=new Map(Object.entries(aliases).map(([a,b])=>[normalizeName(a),normalizeName(b)]));
  const groups=new Map();
  const successful=Object.values(results).filter(r=>r.status==='success'&&r.candidates?.length);
  for(const source of successful){
    const seen=new Set();
    for(const item of source.candidates){
      let key=normalizeName(item.name);key=alias.get(key)||key;
      if(!key||seen.has(key))continue;seen.add(key);
      if(!groups.has(key))groups.set(key,{key,name:item.name,names:[],sources:[],support:0,topSupport:0,rankScore:0,license:'unknown'});
      const g=groups.get(key);
      if(!g.names.includes(item.name))g.names.push(item.name);
      g.sources.push({provider:source.id,rank:item.rank,score:item.score,scoreLabel:item.scoreLabel,url:item.url,name:item.name,licenseHint:item.licenseHint||'',method:source.method||'automatic'});
      g.support++;if(item.rank===1)g.topSupport++;
      g.rankScore+=1/(60+item.rank);
    }
  }
  const candidates=[...groups.values()].sort((a,b)=>b.support-a.support||b.topSupport-a.topSupport||b.rankScore-a.rankScore||a.name.localeCompare(b.name));
  let state='no_results',message='尚无可参与交叉核对的字体候选。';
  if(successful.length===1){state='single_source';message='仅 1 个来源获得候选，尚未形成交叉核对。';}
  if(successful.length>=2){
    if(candidates[0]?.topSupport>=2){state='top_agreement';message='多个来源的首选名称一致，仍需核对字形、字重和授权。';}
    else if(candidates[0]?.support>=2){state='candidate_overlap';message='多个来源的候选列表有交集，首选结果尚未一致。';}
    else{state='disagreement';message='多个来源未找到同名候选，需要人工核对或补充更多单字。';}
  }
  return {state,message,successfulSources:successful.length,candidates};
}

export function validateCandidates(items) {
  if(!Array.isArray(items)||items.length>20)throw new Error('最多导入 20 个字体候选。');
  return items.map((x,i)=>{
    const name=String(x.name||'').trim();
    if(!name||name.length>160)throw new Error('字体名称须为 1–160 个字符。');
    let url='';if(x.url){const u=new URL(x.url);if(u.protocol!=='https:')throw new Error('结果链接必须使用 HTTPS。');url=u.href;}
    return {name,rank:i+1,score:null,scoreLabel:'人工录入，不提供自动分数',url,license:'unknown'};
  });
}
