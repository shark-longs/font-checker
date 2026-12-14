const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const labels={pending:'等待',running:'检测中',available:'网站可访问',success:'已返回结果',manual:'人工记录',not_selected:'未选择',maintenance:'维护中',not_integrated:'尚未接入',unavailable:'暂不可用',error:'请求失败',no_match:'无匹配',action_required:'需人工处理',cancelled:'已取消',completed:'检测完成',interrupted:'已中断'};
const reviewLabels={pending:'待核实',evidence:'已记录授权依据',replace:'拟替换字体'};
let bootstrap,currentJob=null,bitmap=null,crop=null,anchor=null,view=null,pollTimer,health={},busy=false,fileName='截图.png',loadVersion=0;

function notice(message){$('#notice').textContent=message;$('#notice').hidden=!message;}
async function api(route,data){
  const r=await fetch(route,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json','X-FontCheck-Token':bootstrap.token},body:JSON.stringify(data)});
  const d=await r.json();if(!r.ok)throw new Error(d.error||'请求失败');return d;
}
function providerName(id){return bootstrap.providers.find(p=>p.id===id)?.name||id;}
function badge(status,text){return `<span class="tag ${esc(status)}">${status==='running'?'<span class="spinner"></span>':''}${esc(text||labels[status]||status)}</span>`;}
function providerList(){
  const checked=[...document.querySelectorAll('[name=provider]:checked')].map(x=>x.value);
  const first=!$('#providers').children.length;
  const expanded=$('#extra-providers')?.open;
  const card=p=>`<div class="provider"><span class="provider-icon">${esc(p.icon||({qiuziti:'求',souziti:'搜',hellofont:'由',likefont:'Lf',yuzu:'柚'}[p.id])||'Aa')}</span><span><label class="provider-title" for="source-${p.id}">${esc(p.name)} ${badge(health[p.id]?.status||'pending',health[p.id]?undefined:p.mode==='manual'?'官网辅助':p.mode==='auto'?(p.id==='localenglish'?'默认 · 离线':'自动接入'):'待接入')}</label><span class="provider-desc">${esc(health[p.id]?.message||p.note)}</span>${p.primary&&p.id!=='localenglish'?`<a class="provider-help" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">打开官网识别 ↗</a>`:''}</span><input id="source-${p.id}" type="checkbox" name="provider" value="${p.id}" ${(first?p.defaultSelected:checked.includes(p.id))?'checked':''} ${busy||p.mode==='manual'?'disabled':''} aria-label="选择${esc(p.name)}"></div>`;
  $('#providers').innerHTML=bootstrap.providers.filter(p=>p.primary).map(card).join('')+`<details id="extra-providers" ${expanded?'open':''}><summary>其他来源 · 中文 / CJK 辅助</summary>${bootstrap.providers.filter(p=>!p.primary).map(card).join('')}</details>`;
}
function imageCheckList(){
  const selected=[...document.querySelectorAll('[name=image-check]:checked')].map(x=>x.value),first=!$('#image-check-options').children.length;
  $('#image-check-options').innerHTML=(bootstrap.imageChecks||[]).map(p=>`<label class="image-check-option"><span class="provider-icon">${p.id==='rf123'?'123':'T'}</span><span><strong>${esc(p.name)}</strong><small>${esc(p.note)}</small><span class="tag ${p.id==='rf123'?'available':'not_integrated'}">${p.id==='rf123'?'自动检查':p.configured?'API 查询 · 消耗账户额度':'官网辅助 · 尚未反查'}</span></span><input type="checkbox" name="image-check" value="${p.id}" ${!first&&selected.includes(p.id)?'checked':''} ${busy?'disabled':''} aria-label="启用${esc(p.name)}"></label>`).join('');
}
function setBusy(value){busy=value;$('#start').disabled=value||!bitmap;$('#file').disabled=value;$('#image-text').disabled=value;$('#replace-image').disabled=value;$('#reset-crop').disabled=value||!bitmap;$('#download-crop').disabled=value||!bitmap;$('#new-job').disabled=value;$('#save-context').disabled=value||!currentJob;$('#usage').disabled=value;$('#holder').disabled=value;providerList();imageCheckList();}

function draw(){
  if(!bitmap)return;
  const canvas=$('#canvas'),box=$('#canvas-box'),w=box.clientWidth,h=box.clientHeight,dpr=window.devicePixelRatio||1;
  canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
  const ctx=canvas.getContext('2d');ctx.scale(dpr,dpr);ctx.clearRect(0,0,w,h);
  const scale=Math.min((w-24)/bitmap.width,(h-24)/bitmap.height);
  view={scale,x:(w-bitmap.width*scale)/2,y:(h-bitmap.height*scale)/2,w,h};
  ctx.drawImage(bitmap,view.x,view.y,bitmap.width*scale,bitmap.height*scale);
  if(crop){
    const x=view.x+crop.x*scale,y=view.y+crop.y*scale,cw=crop.w*scale,ch=crop.h*scale;
    ctx.fillStyle='#1f443050';ctx.fillRect(view.x,view.y,bitmap.width*scale,bitmap.height*scale);
    ctx.drawImage(bitmap,crop.x,crop.y,crop.w,crop.h,x,y,cw,ch);
    ctx.strokeStyle='#087b68';ctx.lineWidth=1.5;ctx.setLineDash([5,3]);ctx.strokeRect(x,y,cw,ch);ctx.setLineDash([]);
    for(const [cx,cy] of [[x,y],[x+cw,y],[x,y+ch],[x+cw,y+ch]]){ctx.fillStyle='#fff';ctx.fillRect(cx-3,cy-3,6,6);ctx.strokeStyle='#087b68';ctx.strokeRect(cx-3,cy-3,6,6);}
    $('#crop-note').textContent=`已框选 ${Math.round(crop.w)} × ${Math.round(crop.h)} px`;
  }else $('#crop-note').textContent=`整图 ${bitmap.width} × ${bitmap.height} px · 拖动框选`;
}
async function loadImage(file,{keepJob=false}={}){
  if(busy)return;
  if(!file||!/^image\/(png|jpeg|webp)$/.test(file.type))return notice('请选择 PNG、JPG 或 WEBP 图片。');
  if(file.size>12*1024*1024)return notice('图片不能超过 12 MB，请先缩小图片。');
  const version=++loadVersion;
  try{
    const next=await createImageBitmap(file);
    if(next.width*next.height>40000000){next.close();throw new Error('图片像素过大，请先裁剪或缩小。');}
    if(version!==loadVersion){next.close();return;}
    bitmap?.close();bitmap=next;crop=null;fileName=file.name||'粘贴截图.png';
    $('#dropzone').hidden=true;$('#canvas-box').hidden=false;$('#image-meta').textContent=fileName;
    if(!keepJob){currentJob=null;stopPolling();renderEmpty();$('#image-text').value='';}
    notice('');setBusy(false);draw();
  }catch(e){notice('图片读取失败：'+e.message);}
}
function point(event){
  const r=$('#canvas').getBoundingClientRect();
  return {x:Math.max(0,Math.min(bitmap.width,(event.clientX-r.left-view.x)/view.scale)),y:Math.max(0,Math.min(bitmap.height,(event.clientY-r.top-view.y)/view.scale))};
}
$('#canvas').addEventListener('pointerdown',e=>{if(!bitmap||busy)return;anchor=point(e);$('#canvas').setPointerCapture(e.pointerId);});
$('#canvas').addEventListener('pointermove',e=>{if(!anchor||busy)return;const p=point(e);crop={x:Math.min(anchor.x,p.x),y:Math.min(anchor.y,p.y),w:Math.abs(anchor.x-p.x),h:Math.abs(anchor.y-p.y)};draw();});
$('#canvas').addEventListener('pointerup',()=>{if(!anchor)return;anchor=null;if(crop&&(crop.w<8||crop.h<8))crop=null;draw();});
$('#canvas').addEventListener('pointercancel',()=>{anchor=null;draw();});
new ResizeObserver(draw).observe($('#canvas-box'));
async function preparedImage({whole=false}={}){
  if(!bitmap)throw new Error('请先上传图片。');
  const r=(!whole&&crop)||{x:0,y:0,w:bitmap.width,h:bitmap.height};
  if(r.w<8||r.h<8)throw new Error('框选区域太小。');
  const scale=Math.min(1,2400/Math.max(r.w,r.h));
  const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(r.w*scale));canvas.height=Math.max(1,Math.round(r.h*scale));
  const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,r.x,r.y,r.w,r.h,0,0,canvas.width,canvas.height);
  let data=canvas.toDataURL('image/png');
  for(const q of [.93,.84,.72,.6]){if(data.length*3/4<=800000)break;data=canvas.toDataURL('image/jpeg',q);}
  if(data.length*3/4>800000)throw new Error('框选图片仍超过 800 KB，请缩小检测区域。');
  return data;
}
function stopPolling(){clearTimeout(pollTimer);pollTimer=null;}
function renderEmpty(){
  $('#results-empty').hidden=false;$('#job-results').hidden=true;$('#job-state').textContent='等待检测';$('#job-state').className='tag';
  $('#metric-sources').textContent='—';$('#metric-overlap').textContent='—';
  for(const id of ['manual','aliases','export'])$('#'+id).disabled=true;
  $('#image-check-results').innerHTML='<p class="muted">上传图片并开始检测后，在这里查看两种图片检查结果。</p>';
  $('#rights-results').innerHTML='<p class="rights-disclaimer">完成识别后，在这里核对候选字体身份、官方许可、用途与授权主体。</p>';
  $('#optional-image-results').hidden=true;
  document.querySelectorAll('.steps li:not(.steps-note)').forEach((x,i)=>x.classList.toggle('current',i===0));
}
function renderJob(job){
  currentJob=job;const c=job.comparison,running=job.status==='running';setBusy(running);
  $('#usage').value=job.context?.usage||'video';$('#holder').value=job.context?.holder||'';
  $('#results-empty').hidden=true;$('#job-results').hidden=false;
  $('#job-state').outerHTML=`<span id="job-state" class="tag ${running?'running':job.status==='completed'?'success':'error'}">${running?'<span class="spinner"></span>':''}${esc(labels[job.status]||job.status)}</span>`;
  $('#metric-sources').textContent=c.successfulSources;
  $('#metric-overlap').textContent=c.candidates.filter(x=>x.support>1).length;
  $('#comparison-message').textContent=running?'正在请求识别来源，结果会陆续更新。':c.message;
  $('#cancel').hidden=!running;
  for(const id of ['manual','aliases','export'])$('#'+id).disabled=running;
  $('#retry-all').disabled=running;
  document.querySelectorAll('.steps li:not(.steps-note)').forEach((x,i)=>x.classList.toggle('current',i===(running?1:2)));
  const ocrText=job.text||job.ocr?.text||Object.values(job.results).find(r=>r.text)?.text||'';
  $('#recognition-text').innerHTML=`<span>${job.text?'填写文字':job.ocr?.ok?'本机 OCR':'来源 OCR'}：</span><strong>${esc(ocrText||'尚未获得文字')}</strong>${running?'':`<p>拆字或文字不准确时，可校正后重新检测：<input id="corrected-text" maxlength="160" value="${esc(ocrText)}" aria-label="校正识别文字"><button class="text-button" id="correct-and-retry">校正并重检 ↻</button></p>`}`;
  $('#correct-and-retry')?.addEventListener('click',async()=>{try{await retry({text:$('#corrected-text').value});}catch(e){notice(e.message);}});
  $('#source-results').innerHTML=Object.values(job.results).map(r=>`<div class="source-result"><div><strong>${esc(providerName(r.id))}</strong>${badge(r.status,r.method==='manual'?'人工录入':undefined)}</div><p>${esc(r.message)}</p>${(r.warnings||[]).map(w=>`<p class="warnings">${esc(w)}</p>`).join('')}<div><a href="${esc(bootstrap.providers.find(p=>p.id===r.id).url)}" target="_blank" rel="noopener noreferrer">打开官网 ↗</a>${!running?`<button class="text-button retry-source" data-provider="${r.id}">重试</button>`:''}</div></div>`).join('');
  document.querySelectorAll('.retry-source').forEach(b=>b.addEventListener('click',()=>retry({provider:b.dataset.provider}).catch(e=>notice(e.message))));
  $('#candidate-rows').innerHTML=c.candidates.length?c.candidates.map((x,i)=>{
    const review=job.reviews[x.key]||{status:'pending'};
    return `<tr><td><span class="font-name">${esc(x.name)}</span>${x.names.length>1?`<span class="font-alias">别名：${x.names.map(esc).join(' / ')}</span>`:''}</td><td><span class="${x.support>1?'support-pill':'muted'}">${x.support} / ${c.successfulSources} 来源</span>${x.topSupport>1?'<span class="font-alias">多个来源首选一致</span>':''}</td><td>${x.sources.map(s=>`<a class="rank-link" href="${esc(s.url||bootstrap.providers.find(p=>p.id===s.provider).url)}" target="_blank" rel="noopener noreferrer" title="${esc(s.score===null?'未提供分数':`${s.scoreLabel}：${s.score}`)}">${esc(providerName(s.provider))} #${s.rank}${s.method==='manual'?' · 人工':''} ↗</a>`).join('')}</td><td>${badge(review.status==='evidence'?'success':'not_integrated',reviewLabels[review.status])}</td><td><button class="text-button review-font" data-index="${i}">核查记录</button></td></tr>`;
  }).join(''):'<tr><td colspan="5" class="muted">尚无可显示的候选。请查看上方来源状态；可裁剪图片、校正文字后重试，或导入官网识别结果。</td></tr>';
  document.querySelectorAll('.review-font').forEach(b=>b.addEventListener('click',()=>reviewDialog(c.candidates[Number(b.dataset.index)])));
  c.candidates.forEach((candidate,index)=>{
    for(const hint of new Set(candidate.sources.map(s=>s.licenseHint).filter(Boolean))){
      const detail=document.createElement('span');detail.className='font-alias';detail.textContent=hint+'（未核验）';
      $('#candidate-rows').children[index]?.children[3]?.append(detail);
    }
  });
  renderImageResults(job);
  renderRights(job);
}
async function poll(id){
  stopPolling();
  try{const job=await api('/api/jobs/'+id);if(currentJob?.id!==id)return;renderJob(job);if(job.status==='running')pollTimer=setTimeout(()=>poll(id),1400);else refreshHistoryCount();}
  catch(e){setBusy(false);notice('检测记录读取失败：'+e.message+'。可从检测记录重新打开。');}
}
async function retry(data={}){notice('');const job=await api('/api/jobs/'+currentJob.id+'/retry',data);renderJob(job);poll(job.id);}
$('#start').addEventListener('click',async()=>{
  try{notice('');const image=await preparedImage();const selected=[...document.querySelectorAll('[name=provider]:checked')].map(x=>x.value);const imageChecks=[...document.querySelectorAll('[name=image-check]:checked')].map(x=>x.value);const auditImage=imageChecks.length?await preparedImage({whole:true}):undefined;setBusy(true);
    const job=await api('/api/jobs',{name:fileName,image,auditImage,text:$('#image-text').value,providers:selected,imageChecks,context:{usage:$('#usage').value,holder:$('#holder').value}});renderJob(job);poll(job.id);$('#results-title').scrollIntoView({behavior:'smooth',block:'center'});
  }catch(e){setBusy(false);notice(e.message);}
});
$('#retry-all').addEventListener('click',()=>retry().catch(e=>notice(e.message)));
$('#cancel').addEventListener('click',async()=>{try{await api('/api/jobs/'+currentJob.id+'/cancel',{});notice('已请求取消，等待当前来源停止。');}catch(e){notice(e.message);}});
$('#dropzone').addEventListener('click',()=>$('#file').click());$('#replace-image').addEventListener('click',()=>$('#file').click());
$('#file').addEventListener('change',e=>{loadImage(e.target.files[0]);e.target.value='';});
for(const event of ['dragenter','dragover'])$('#dropzone').addEventListener(event,e=>{e.preventDefault();$('#dropzone').classList.add('drag-over');});
$('#dropzone').addEventListener('dragleave',()=>$('#dropzone').classList.remove('drag-over'));
document.addEventListener('dragover',e=>e.preventDefault());
document.addEventListener('drop',e=>{e.preventDefault();$('#dropzone').classList.remove('drag-over');if(!busy&&e.dataTransfer.files.length)loadImage(e.dataTransfer.files[0]);});
document.addEventListener('paste',e=>{if(busy)return;const item=[...(e.clipboardData?.items||[])].find(x=>x.type.startsWith('image/'));if(item){e.preventDefault();loadImage(item.getAsFile());}});
$('#reset-crop').addEventListener('click',()=>{crop=null;draw();});
$('#download-crop').addEventListener('click',async()=>{try{const data=await preparedImage(),a=document.createElement('a');a.href=data;a.download='字检-英文框选图'+(data.startsWith('data:image/jpeg')?'.jpg':'.png');a.click();}catch(e){notice(e.message);}});
$('#new-job').addEventListener('click',()=>{if(busy)return;stopPolling();bitmap?.close();bitmap=null;crop=null;currentJob=null;$('#canvas-box').hidden=true;$('#dropzone').hidden=false;$('#image-meta').textContent='PNG / JPG / WEBP';$('#image-text').value='';$('#crop-note').textContent='图片上传后，可拖动框选文字';renderEmpty();setBusy(false);notice('');window.scrollTo({top:0,behavior:'smooth'});});
$('#workspace').addEventListener('click',()=>window.scrollTo({top:0,behavior:'smooth'}));
$('#check-health').addEventListener('click',async()=>{const button=$('#check-health');button.disabled=true;button.textContent='检查中…';try{health=Object.fromEntries((await api('/api/health',{})).map(x=>[x.id,x]));providerList();}catch(e){notice(e.message);}finally{button.disabled=false;button.textContent='检查连接 ↗';}});

function modal(title,html){$('#modal-title').textContent=title;$('#modal-body').innerHTML=html;$('#modal').showModal();}
$('#close-modal').addEventListener('click',()=>$('#modal').close());
$('#modal').addEventListener('click',e=>{if(e.target===$('#modal')){const r=$('#modal').getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)$('#modal').close();}});
async function refreshHistoryCount(){try{$('#history-count').textContent=(await api('/api/jobs')).length;}catch{}}
$('#history').addEventListener('click',async()=>{
  try{const jobs=await api('/api/jobs');modal('本机检测记录',jobs.length?jobs.map(j=>`<button class="history-row" data-id="${j.id}"><span><strong>${esc(j.name)}</strong><small>${esc(new Date(j.createdAt).toLocaleString('zh-CN'))} · ${j.successfulSources} 个来源获得候选</small></span>${badge(j.status)}</button>`).join(''):'<p>还没有检测记录。开始第一次检测后，记录会保存在本机。</p>');
    document.querySelectorAll('.history-row').forEach(b=>b.addEventListener('click',async()=>{if(busy)return notice('请先等待当前检测完成或取消。');try{const j=await api('/api/jobs/'+b.dataset.id);const blob=await(await fetch(j.image)).blob();await loadImage(new File([blob],j.name,{type:blob.type}),{keepJob:true});$('#image-text').value=j.text;$('#modal').close();renderJob(j);if(j.status==='running')poll(j.id);}catch(e){notice(e.message);}}));
  }catch(e){notice(e.message);}
});
$('#manual').addEventListener('click',()=>{
  modal('导入官网识别结果',`<p>在对应官网完成识别后，按排名粘贴字体名称。人工导入会替换该来源的当前结果，并明确标记为人工录入。</p><label for="manual-provider">结果来源</label><select id="manual-provider">${bootstrap.providers.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select><label for="manual-text">每行一个候选：字体名称，或 字体名称 + Tab + 结果链接</label><textarea id="manual-text" placeholder="思源黑体 CN Regular&#10;Source Han Sans CN Regular"></textarea><button class="button primary" id="save-manual">保存来源结果</button><p id="modal-error" role="status"></p>`);
  $('#save-manual').addEventListener('click',async()=>{try{const candidates=$('#manual-text').value.split(/\r?\n/).filter(x=>x.trim()).map(line=>{const [name,url]=line.split('\t');return {name:name.trim(),url:url?.trim()||''};});if(!candidates.length)throw new Error('请至少填写一个候选字体。');const j=await api('/api/jobs/'+currentJob.id+'/manual',{provider:$('#manual-provider').value,candidates});$('#modal').close();renderJob(j);}catch(e){$('#modal-error').textContent=e.message;}});
});
$('#aliases').addEventListener('click',()=>{
  modal('字体名称别名',`<p>不同网站可能使用中文名、英文名或 PostScript 名。仅在确认是同一款字体、同一字重和版本时合并。每行填写：原名称 = 统一名称。只对当前检测记录生效。</p><textarea id="alias-text" aria-label="字体别名映射">${esc(Object.entries(currentJob.aliases).map(([a,b])=>a+' = '+b).join('\n'))}</textarea><button class="button primary" id="save-alias">保存并重新核对</button><p id="modal-error" role="status"></p>`);
  $('#save-alias').addEventListener('click',async()=>{try{const aliases={};for(const line of $('#alias-text').value.split(/\r?\n/).filter(x=>x.trim())){const idx=line.indexOf('=');if(idx<1||!line.slice(idx+1).trim())throw new Error('请按“原名称 = 统一名称”填写。');aliases[line.slice(0,idx).trim()]=line.slice(idx+1).trim();}const j=await api('/api/jobs/'+currentJob.id+'/alias',{aliases});$('#modal').close();renderJob(j);}catch(e){$('#modal-error').textContent=e.message;}});
});
function reviewDialog(candidate){
  const review=currentJob.reviews[candidate.key]||{status:'pending',notes:'',evidence:''};
  const ref=currentJob.rights?.items.find(x=>x.key===candidate.key)?.reference;
  modal('授权核查 · '+candidate.name,`<div class="report-summary">当前用途：${esc(bootstrap.usages[currentJob.context?.usage||'video'])}；实际主体：${esc(currentJob.context?.holder||'未填写')}。请对照截图确认字体字重与版本，再依据官方许可填写下列项目。软件未验证凭证真实性。</div>${ref?`<p class="rights-suggestion">找到许可参考：${esc(ref.name)} · ${esc(ref.license)}<br><a href="${esc(ref.url)}" target="_blank" rel="noopener noreferrer">查看版权方原始许可 ↗</a><button class="text-button" id="use-reference">填入此参考链接</button><br>核对日期 ${esc(ref.checkedAt)}，仍需核对实际字体文件与版本。</p>`:''}<label class="confirm-row"><input type="checkbox" id="identity-confirmed" ${review.identityConfirmed?'checked':''}>我已核对截图，确认此候选的字体、字重和版本</label><div class="rights-form-grid"><div><label for="review-kind">依据中的授权类型</label><select id="review-kind">${Object.entries({unknown:'尚未查明',open:'开源 / 公开免费许可',paid:'购买 / 书面授权',restricted:'明确不覆盖本次用途'}).map(([k,v])=>`<option value="${k}" ${k===(review.licenseKind||'unknown')?'selected':''}>${v}</option>`).join('')}</select></div><div><label for="review-status">核查记录状态</label><select id="review-status">${Object.entries(reviewLabels).map(([k,v])=>`<option value="${k}" ${k===review.status?'selected':''}>${v}</option>`).join('')}</select></div></div><label for="review-evidence">官方许可或购买凭证链接</label><input id="review-evidence" type="url" value="${esc(review.evidence)}" placeholder="https://…"><label>依据明确覆盖的用途</label><div class="scope-options">${Object.entries(bootstrap.usages).map(([k,v])=>`<label><input name="allowed-usage" type="checkbox" value="${k}" ${(review.allowedUsages||[]).includes(k)?'checked':''}>${esc(v)}</label>`).join('')}</div><div class="rights-form-grid"><div><label for="review-holder">凭证被授权主体（购买授权必填）</label><input id="review-holder" maxlength="160" value="${esc(review.holder||'')}" placeholder="须与实际使用主体一致"></div><div><label for="review-expires">授权截止日期</label><input type="date" id="review-expires" value="${esc(review.expires||'')}"></div></div><label class="confirm-row"><input type="checkbox" id="review-perpetual" ${review.perpetual?'checked':''}>凭证明确为永久授权（购买授权无截止日期时需确认）</label><label class="confirm-row"><input type="checkbox" id="scope-confirmed" ${review.scopeConfirmed?'checked':''}>我已核实地域、平台、主体、字体版本与其他限制覆盖本次使用</label><label for="review-notes">核查备注 / 凭证位置</label><textarea id="review-notes" placeholder="实际字库版本、许可条款、发布平台、地域、原始文件位置…">${esc(review.notes)}</textarea><button class="button primary" id="save-review">保存并核查风险</button><p id="modal-error" role="status"></p>`);
  $('#use-reference')?.addEventListener('click',()=>{$('#review-evidence').value=ref.url;$('#review-kind').value=ref.kind||'unknown';});
  $('#save-review').addEventListener('click',async()=>{try{const j=await api('/api/jobs/'+currentJob.id+'/review',{key:candidate.key,status:$('#review-status').value,evidence:$('#review-evidence').value,notes:$('#review-notes').value,licenseKind:$('#review-kind').value,identityConfirmed:$('#identity-confirmed').checked,scopeConfirmed:$('#scope-confirmed').checked,holder:$('#review-holder').value,expires:$('#review-expires').value,perpetual:$('#review-perpetual').checked,allowedUsages:[...document.querySelectorAll('[name=allowed-usage]:checked')].map(x=>x.value)});$('#modal').close();renderJob(j);}catch(e){$('#modal-error').textContent=e.message;}});
}
function renderRights(job){
  const r=job.rights;if(!r)return;
  $('#rights-results').innerHTML=`<div class="rights-totals"><span>字体待确认<b>${r.counts.identity}</b></span><span>证据不足<b>${r.counts.unknown}</b></span><span>授权冲突 / 拟替换<b>${r.counts.conflict+r.counts.replace}</b></span><span>有覆盖依据<b>${r.counts.conditional}</b></span></div><p class="rights-disclaimer">${esc(r.notice)}</p>${r.items.length?r.items.map((item,i)=>`<article class="rights-card"><div class="rights-card-head"><strong>${esc(item.name)}</strong><span class="tag risk-${item.state}">${esc(item.label)}</span></div><p>${item.reasons.map(esc).join('<br>')}</p>${item.reference?`<p class="reference">许可参考：<a href="${esc(item.reference.url)}" target="_blank" rel="noopener noreferrer">${esc(item.reference.name)} · ${esc(item.reference.license)} ↗</a>（仍需核对实际版本）</p>`:''}<button class="text-button inspect-rights" data-index="${i}" ${job.status==='running'?'disabled':''}>核查字体与授权 →</button></article>`).join(''):'<p class="rights-disclaimer">没有候选可核查；请先完成字体识别。无匹配结果不能说明没有授权风险。</p>'}<p class="model-credit">英文默认使用本机字形比对；外部英文字库可辅助核对。可选 CJK 来源 <a href="https://github.com/JeffersonQin/YuzuMarker.FontDetection" target="_blank" rel="noopener noreferrer">YuzuMarker.FontDetection</a>。识别模型和字体许可各自独立；本软件未附带第三方字库。</p>`;
  document.querySelectorAll('.inspect-rights').forEach(b=>b.addEventListener('click',()=>reviewDialog(job.comparison.candidates[Number(b.dataset.index)])));
  r.items.forEach((item,i)=>{const cell=$('#candidate-rows').children[i]?.children[3];if(cell){const tag=document.createElement('span');tag.className='tag risk-'+item.state;tag.textContent=item.label;cell.prepend(tag,document.createElement('br'));}});
}
$('#save-context').addEventListener('click',async()=>{try{const j=await api('/api/jobs/'+currentJob.id+'/context',{usage:$('#usage').value,holder:$('#holder').value});renderJob(j);notice('使用场景已更新，授权风险已重新核查。');}catch(e){notice(e.message);}});
function renderImageResults(job){
  $('#optional-image-results').hidden=!Object.keys(job.imageResults||{}).length;
  const running=job.status==='running';
  $('#audit-target-note').textContent=job.auditImage?'检查对象：'+(job.auditTarget||'整图'):'旧记录仅保存检测区域';
  $('#image-check-results').innerHTML=(bootstrap.imageChecks||[]).map(p=>{
    const r=job.imageResults?.[p.id]||{status:'not_selected',message:'本次尚未使用这种检查方式。'};
    let content='';
    if(r.assessment){
      const a=r.assessment,s=a.contentSafety,c=a.copyrightAndResale;
      const fields=[['品牌 / 标志',c.brandedContent],['可识别地标',c.recognizableLandmarks],['可识别人像',c.recognizableIndividuals],['艺术作品',c.artisticWorks],['源站建议用途',c.recommendedUsage]];
      content=`<div class="image-verdict">内容安全估计：${esc(s.overallSafetyRating)}<br>版权与转售估计：${esc(c.overallResaleEligibility)}</div><dl class="image-findings">${fields.map(([k,v])=>`<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>${c.potentialIssues?.length?`<ul>${c.potentialIssues.map(x=>`<li>${esc(x)}</li>`).join('')}</ul>`:''}<details><summary>查看源站分析原文</summary><p>${esc(a.explanation)}</p></details><p class="audit-caution">123RF 返回 AI 估计，不是商用许可，不覆盖字体授权，也不能证明没有侵权。</p>`;
    }
    if(p.id==='tineye'){
      const links=[...(r.evidenceUrls||[]),...(r.matches||[]).flatMap(m=>m.backlinks.map(b=>b.url))];
      content+=`<ul class="image-match-list">${links.map(url=>`<li><a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(url)} ↗</a></li>`).join('')}</ul>${r.notes?`<p>${esc(r.notes)}</p>`:''}<p class="audit-caution">相似图和网页是来源线索，不能证明谁拥有版权；未检索到也不表示可自由使用。</p>`;
    }
    return `<article class="image-result-card"><div class="image-result-header"><h3>${esc(p.name)}</h3>${badge(r.status,r.status==='success'?'已返回估计 / 线索':undefined)}</div><p>${esc(r.message)}</p>${content}<div class="image-result-actions"><a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${p.id==='tineye'?'打开 TinEye 上传':'打开官方检查页'} ↗</a><button class="text-button download-audit" ${running?'disabled':''}>下载${job.auditImage?'整图':'保存区域'}</button>${p.id==='tineye'?`<button class="text-button" id="record-image-evidence" ${running?'disabled':''}>记录来源链接</button>`:''}<button class="text-button retry-image" data-check="${p.id}" ${running?'disabled':''}>${p.id==='tineye'&&!p.configured?'检查接入状态':'重新检查'}</button></div></article>`;
  }).join('');
  document.querySelectorAll('.download-audit').forEach(b=>b.addEventListener('click',()=>{const data=job.auditImage||job.image,a=document.createElement('a');a.href=data;a.download='字检-整图-'+job.id.slice(0,8)+(data.startsWith('data:image/jpeg')?'.jpg':'.png');a.click();}));
  document.querySelectorAll('.retry-image').forEach(b=>b.addEventListener('click',async()=>{try{const j=await api('/api/jobs/'+job.id+'/retry-image',{check:b.dataset.check});renderJob(j);poll(j.id);}catch(e){notice(e.message);}}));
  $('#record-image-evidence')?.addEventListener('click',()=>{
    const r=job.imageResults?.tineye||{};
    modal('TinEye · 记录反向搜索线索',`<p>先下载本次整图，到 TinEye 官网上传。记录结果页或匹配图片所在网页的链接。这些属于人工核查线索，不会增加字体匹配票数。</p><label for="image-evidence-urls">来源链接，每行一个，最多 20 条</label><textarea id="image-evidence-urls">${esc((r.evidenceUrls||[]).join('\n'))}</textarea><label for="image-evidence-notes">核查备注</label><textarea id="image-evidence-notes">${esc(r.notes||'')}</textarea><button class="button primary" id="save-image-evidence">保存来源线索</button><p id="modal-error" role="status"></p>`);
    $('#save-image-evidence').addEventListener('click',async()=>{try{const j=await api('/api/jobs/'+job.id+'/image-evidence',{urls:$('#image-evidence-urls').value,notes:$('#image-evidence-notes').value});$('#modal').close();renderJob(j);}catch(e){$('#modal-error').textContent=e.message;}});
  });
}
function reportHtml(j){
  const section=`<h2>图片内容与来源检查</h2><p class="note">检查对象：${esc(j.auditTarget||'保存区域')}。123RF 返回 AI 风险估计，TinEye 返回来源线索，不参与字体投票，不是授权或无侵权证明。</p>${j.auditImage?`<img src="${j.auditImage}" alt="图片检查所用整图">`:''}${Object.entries(j.imageResults||{}).map(([id,r])=>`<h3>${esc(bootstrap.imageChecks.find(x=>x.id===id)?.name||id)} · ${esc(labels[r.status]||r.status)}</h3><p>${esc(r.message)}</p><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(JSON.stringify(r,null,2))}</pre>`).join('')}`;
  const rights=`<h2>字体授权风险核查</h2><p>用途：${esc(bootstrap.usages[j.context?.usage||'video'])}；实际主体：${esc(j.context?.holder||'未填写')}</p><p class="note">${esc(j.rights.notice)}</p>${j.rights.items.map(item=>`<h3>${esc(item.name)} · ${esc(item.label)}</h3><p>${item.reasons.map(esc).join('<br>')}</p><p>核查日期：${esc(item.evaluatedOn)}（Asia/Shanghai）</p><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(JSON.stringify(j.reviews[item.key]||{},null,2))}</pre>${item.reference?`<p>许可参考：<a href="${esc(item.reference.url)}">${esc(item.reference.name)} · ${esc(item.reference.license)}</a></p>`:''}`).join('')}<p>英文默认使用本机字形比对（仅覆盖已安装字体）。可选 CJK 模型：<a href="https://github.com/JeffersonQin/YuzuMarker.FontDetection">YuzuMarker.FontDetection</a>。模型分数不等于字体身份的正确概率。</p>`;
  return fontReportHtml(j).replace('</html>',rights+(Object.keys(j.imageResults||{}).length?section:'')+'</html>');
}
function download(name,content,type){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([content],{type}));a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}
function fontReportHtml(j){
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>字体检测报告</title><style>body{font-family:"Microsoft YaHei",sans-serif;max-width:1100px;margin:40px auto;padding:0 25px;color:#254236;font-size:13px;line-height:1.8}h1{font-size:26px}img{max-width:600px;max-height:260px;border:1px solid #ddd}table{border-collapse:collapse;width:100%;margin:25px 0}td,th{border:1px solid #ddd;padding:12px;text-align:left;vertical-align:top}p,li{overflow-wrap:anywhere}.note{padding:15px;background:#f2f6f3}.source{border-top:1px solid #ddd;padding-top:12px}@media print{body{margin:0;padding:0}tr{break-inside:avoid}}</style><h1>字检 · 多源字体检测报告</h1><p>文件：${esc(j.name)}<br>检测时间：${esc(new Date(j.createdAt).toLocaleString('zh-CN'))}<br>任务编号：${esc(j.id)}</p><img alt="本次识别的图片区域" src="${j.image}"><p class="note">${esc(j.comparison.message)}<br>本报告记录字体候选与人工核查依据，不是授权证明或侵权鉴定；没有匹配结果不代表不存在风险。</p><h2>来源状态</h2>${Object.values(j.results).map(r=>`<div class="source"><strong>${esc(providerName(r.id))} · ${esc(labels[r.status]||r.status)} · ${r.method==='manual'?'人工录入':r.method==='local'?'本机离线比对':'自动请求'}</strong><p>${esc(r.message)}<br>识别文字：${esc(r.text||j.text||j.ocr?.text||'')}<br>${(r.warnings||[]).map(esc).join('<br>')}</p></div>`).join('')}<h2>交叉核对结果</h2><table><thead><tr><th>候选字体</th><th>来源及排名</th><th>授权核查</th></tr></thead><tbody>${j.comparison.candidates.map(c=>{const review=j.reviews[c.key]||{status:'pending'};return `<tr><td>${esc(c.name)}<br>${c.names.map(esc).join(' / ')}</td><td>${c.sources.map(s=>`${esc(providerName(s.provider))} #${s.rank}（${s.method==='manual'?'人工':'自动'}）${s.url?`<br><a href="${esc(s.url)}">来源详情</a>`:''}`).join('<br>')}</td><td>${esc(reviewLabels[review.status])}<br>${esc(review.notes||'')}${review.evidence?`<br><a href="${esc(review.evidence)}">核查依据</a>`:''}</td></tr>`;}).join('')}</tbody></table><p>排序采用来源支持数及来源内排名；不同来源的分数不互相平均，不作为身份概率。文字校正与手动别名记录包含于 JSON 报告。</p></html>`;
}
$('#export').addEventListener('click',()=>{
  modal('导出检测报告',`<p>HTML 报告包含图片、来源状态、候选排名和核查记录，打开后可用浏览器打印为 PDF。JSON 包含完整记录，便于留存和复核。</p><div class="modal-actions"><button class="button primary" id="export-html">下载 HTML 报告</button><button class="button secondary" id="export-json">下载 JSON 数据</button></div>`);
  const name='字体检测-'+currentJob.id.slice(0,8);
  $('#export-html').addEventListener('click',()=>download(name+'.html',reportHtml(currentJob),'text/html;charset=utf-8'));
  $('#export-json').addEventListener('click',()=>download(name+'.json',JSON.stringify(currentJob,null,2),'application/json;charset=utf-8'));
});
$('#guide').addEventListener('click',()=>modal('英文截图 · 使用说明',`<p><strong>1. 框选一行英文。</strong>约 10–30 个字母、水平、背景纯净，尽量保留完整大小写与标点。填写的文字必须与框选区域完全一致；留空会尝试本机 OCR。</p><p><strong>2. 默认本机离线比对。</strong>逐一比较已安装字体的常规、粗体和斜体字形；部分样式可能由系统合成。未安装字体不在识别范围，最近似结果可能错误。安装字体不代表拥有商用授权。</p><p><strong>3. 外部英文字库辅助。</strong>点击“下载框选图”，在 WhatTheFont / Fontspring Matcherator 官网上传，再通过“导入来源结果”保存排名。两者尚未自动接入。WhatFontIs 配置官方 API 密钥后才可自动识别，需符合提供商接入许可。YuzuMarker 位于“其他来源”，仅作为 CJK 辅助，不是英文默认模型。</p><p><strong>4. 核对字体身份与授权。</strong>确认家族、字重、斜体与版本后，在核查记录保存官方许可或购买凭证。按实际用途、被授权主体、期限与其他限制核查；网页嵌入、软件嵌入和图像输出的许可不能直接互换。</p><p><strong>5. 导出与数据。</strong>HTML 报告可打印为 PDF，JSON 保留原始候选、分数和人工依据。记录位于软件 data 文件夹。默认本机识别不上传截图；勾选网络来源后才会发送对应图片。字体匹配不构成侵权或无侵权结论。</p>`));

try{bootstrap=await api('/api/bootstrap');providerList();imageCheckList();$('#usage').innerHTML=Object.entries(bootstrap.usages).map(([k,v])=>`<option value="${k}">${esc(v)}</option>`).join('');$('.version').innerHTML=`本地版 ${esc(bootstrap.version)} <span>WINDOWS</span>`;refreshHistoryCount();}catch(e){notice('软件连接失败：'+e.message+'。请通过“启动字检.cmd”启动，不要直接打开 HTML 文件。');}
