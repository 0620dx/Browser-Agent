'use strict';
const $=id=>document.getElementById(id);
if(new URLSearchParams(location.search).has('embed'))document.body.classList.add('embed');
const areas={'':'全部',browser:'浏览器',explore:'探索',network:'网络',record:'录制',model:'模型',replay:'回放',system:'系统'};
const statuses={ok:'成功',fail:'失败',warn:'警告',start:'开始',info:'信息'};
const fmt=d=>new Date(d).toLocaleTimeString('zh-CN',{hour12:false,fractionalSecondDigits:3,hour:'2-digit',minute:'2-digit',second:'2-digit'});
const pretty=v=>JSON.stringify(v,null,2);
const parse=s=>{try{return JSON.parse(s)}catch{return s}};
const el=(tag,text,cl)=>{const x=document.createElement(tag);if(text!=null)x.textContent=text;if(cl)x.className=cl;return x};
const btn=(text,fn,cl)=>{const b=el('button',text,cl);b.onclick=fn;return b};
let rows=[],stream,current='',area='',trace='',chosen,live=true,follow=true,pausedAt=null,disk='',connected=false;
let timer,version=0,copyTimer;
const categories=new Map(), index=new WeakMap();
for(const [id,label] of Object.entries(areas)){
  const b=btn(label,()=>{area=id;draw(true)});
  b.append(el('b','0'));categories.set(id,b);$('areas').append(b);
}
function status(){
  const pending=pausedAt!==null?rows.filter(r=>r.seq>pausedAt).length:0;
  $('pause').textContent=pausedAt===null?'暂停显示':'继续显示 (+'+pending+')';
  $('pause').disabled=!live;
  $('health').className=disk||live&&!connected?'fail':!live||pausedAt!==null?'warn':'ok';
  $('health').textContent=!live?'◷ 历史记录':disk?'写盘失败 · '+disk:!connected?'● 正在重连…':
    pausedAt!==null?'● 已暂停显示 · 仍在记录':'● 实时连接 · 本机记录';
}
function describe(row){
  const d=row.detail;
  if(row.type==='model.response'&&d.content)return '模型原文 · '+d.content.slice(0,140);
  if(row.type==='assistant.summary')return '有正文 '+d.withBody+' · 会话累计 '+d.sessionCount;
  if(row.type==='compat.response')return [d.category,d.headersMs==null?'耗时未知':d.headersMs+' ms',d.step?'回放第 '+d.step+' 步':''].filter(Boolean).join(' · ');
  return d.error||d.url||d.landed||d.from||d.route||d.body?.model||d.model||d.target?.text||d.name||d.reportUrl||row.type;
}
function inspect(row){
  chosen=row;
  $('meta').replaceChildren();$('tabs').replaceChildren();
  $('same').disabled=$('copy').disabled=!row;
  $('same').textContent=trace?'取消关联':'同一操作';
  if(!row){$('json').textContent='没有匹配的事件';return}
  const d=row.detail;
  $('meta').append(el('strong',row.title),el('span','　'+statuses[row.status],row.status),
    el('p','#'+row.seq+' · '+row.type+' · '+new Date(row.at).toLocaleDateString()+' '+fmt(row.at)+(row.durationMs!=null?' · '+row.durationMs+' ms':'')),
    el('p','操作 '+row.trace+(d.parent?'　关联 #'+d.parent:'')));
  if(d.validation?.screenshot&&/^replay-[\dTZ-]+$/.test(d.run)&&/^step-\d+\.png$/.test(d.validation.screenshot)){
    const a=el('a','查看步骤截图 ↗');a.href='/workflow-reports/'+d.run+'/'+d.validation.screenshot;a.target='_blank';a.rel='noopener';$('meta').append(a);
  }
  if(row.type==='model.request')$('meta').append(el('span',d.redacted?'请求正文已脱敏 · 哈希对应发送原文':'正文与发送内容一致 · 不含鉴权头','ok'));
  if(/^\/workflow-reports\/replay-[\dTZ-]+\/index\.html$/.test(d.reportUrl)){
    const a=el('a','打开回放报告 ↗');a.href=d.reportUrl;a.target='_blank';a.rel='noopener';$('meta').append(a);
  }
  const views=[];
  if(d.body?.messages){
    const {messages,...params}=d.body;
    views.push(['请求体',d.body],['系统提示',messages[0].content],['用户消息',parse(messages[1].content)],['参数',params]);
  }
  if(row.type==='model.response'&&d.content){
    const request=rows.find(v=>v.seq===d.parent&&v.type==='model.request');
    const input=parse(request?.detail?.body?.messages?.[1]?.content);
    const output=parse(d.content);
    if(input?.task==='adaptive-plan'||input?.task==='adaptive-repair'){
      const info=input.task==='adaptive-plan'?
        '目标 '+input.maximum+' 条（程序控制数量） · 列表 '+(output?.group??'未选择')+' · 字段 '+(output?.fields?.length??0)+' 个':
        '第 '+input.index+' 条 · 失败 '+(input.failed?.length??0)+' 个字段 · 建议修正 '+(output?.fixes?.length??0)+' 个';
      $('meta').append(el('p',info+' · HTTP '+d.http));
      views.push(['返回原文',d.content],['对应请求',input]);
    }else if(input?.maximum!=null){
      $('meta').append(el('p','请求数量参数 '+input.maximum+' 帖 · 模型返回 '+(output?.limit??'无')+' 帖 · HTTP '+d.http));
      views.push(['返回原文',d.content],['对应请求',input]);
    }else views.push(['返回原文',d.content]);
    views.push(['回答',output],['用量',d.usage||{}]);
  }
  views.push(['完整事件',row]);
  for(const [name,v] of views){
    const tab=btn(name,()=>{
      for(const b of $('tabs').children)b.classList.toggle('active',b===tab);
      $('json').textContent=typeof v==='string'?v:pretty(v);
      $('data').scrollTop=0;
      $('copy').textContent=typeof v==='string'?'复制文本':'复制 JSON';
    });
    $('tabs').append(tab);
  }
  $('tabs').firstChild.click();
}
function draw(jump=false){
  status();
  const events=pausedAt==null?rows:rows.filter(r=>r.seq<=pausedAt);
  const q=$('query').value.trim().toLowerCase(),level=$('level').value;
  $('netScope').hidden=area!=='network';
  const net=area==='network'?$('netScope').value:'';
  const total={}, matches=[];
  for(const r of events){
    total[r.area]=(total[r.area]||0)+1;
    if((area&&r.area!==area)||(trace&&r.trace!==trace))continue;
    if(net&&(r.type!=='compat.response'||(net!=='both'&&r.detail.tab!==net)))continue;
    if(level&&(level==='problem'?!['warn','fail'].includes(r.status):level!==r.status))continue;
    if(q){
      if(!index.has(r))index.set(r,(r.title+' '+statuses[r.status]+' '+areas[r.area]+' '+JSON.stringify(r)).toLowerCase());
      if(!index.get(r).includes(q))continue;
    }
    matches.push(r);
  }
  for(const [id,b] of categories){
    b.classList.toggle('active',area===id);
    b.lastChild.textContent=id?(total[id]||0):events.length;
  }
  $('follow').classList.toggle('active',follow);
  $('trace').hidden=!trace;$('trace').textContent=trace+' ×';
  $('count').textContent=net?matches.length+' 次响应 · '+matches.filter(r=>r.status==='fail').length+' 次异常':matches.length+' / '+events.length+' 条';
  $('tail').textContent=live?'实时窗口 · 最近 '+events.length+' 条':'本文件 · '+events.length+' 条';
  const pick=follow||!matches.includes(chosen)?matches.at(-1):chosen;
  if(chosen!==pick||jump)inspect(pick);
  const list=$('events');
  const top=list.scrollTop, frag=document.createDocumentFragment();
  let selected;
  // Limit DOM nodes for large log files. Filters always search the whole loaded set.
  const center=matches.indexOf(pick);
  const start=Math.max(0,Math.min(center-200,matches.length-400));
  function more(label,i){
    frag.append(btn(label,()=>{follow=false;chosen=matches[i];draw(true)},'row'));
  }
  if(start>0)more('↑ 查看更早的事件',start-1);
  for(const r of matches.slice(start,start+400)){
    const b=btn('',()=>{
      follow=false;
      list.querySelector('.selected')?.classList.remove('selected');
      b.classList.add('selected');$('follow').classList.remove('active');inspect(r);
    },'row');
    b.dataset.seq=r.seq;b.dataset.type=r.type;
    const label=el('span','','label'),timing=el('span','','timing');
    label.append(el('span',r.title,'title'),el('span',describe(r),'sub'));
    timing.append(el('span',(r.detail.http?r.detail.http+' · ':'')+statuses[r.status],r.status));
    if(r.durationMs!=null)timing.append(el('span',r.durationMs+' ms'));
    b.append(el('time',fmt(r.at)),el('span',areas[r.area],'tag '+r.area),label,timing);
    if(r===pick){b.classList.add('selected');selected=b}
    frag.append(b);
  }
  if(start+400<matches.length)more('↓ 查看之后的事件',start+400);
  if(!matches.length)frag.append(el('div','没有匹配的事件，试试其他筛选条件。','empty'));
  list.replaceChildren(frag);
  if(follow)list.scrollTop=list.scrollHeight;
  else if(jump&&selected)selected.scrollIntoView({block:'nearest'});
  else list.scrollTop=top;
}
function schedule(){
  if(timer)return;
  timer=setTimeout(()=>{timer=null;if(pausedAt===null)draw();else status()},120);
}
function reset(){
  chosen=undefined;trace=area=$('netScope').value=$('query').value=$('level').value='';
}
$('netScope').onchange=$('level').onchange=$('query').oninput=()=>draw(true);
$('follow').onclick=()=>{follow=!follow;draw(true)};
$('same').onclick=()=>{trace=trace?'':chosen.trace;area='';$('query').value=$('level').value='';draw(true)};
$('trace').onclick=()=>{trace='';draw(true)};
$('pause').onclick=()=>{pausedAt=pausedAt===null?(rows.at(-1)?.seq||0):null;draw()};
$('model').onclick=()=>{
  const list=pausedAt==null?rows:rows.filter(r=>r.seq<=pausedAt);
  const pick=list.findLast(r=>r.type==='model.request')||list.findLast(r=>r.type==='model.preview');
  reset();area='model';follow=!pick;chosen=pick;draw(true);
  if(!pick)$('json').textContent='当前记录中还没有分析请求或预览。请在 DeepSeek 分析页生成预览。';
};
$('copy').onclick=async()=>{
  const before=$('copy').textContent;
  try{await navigator.clipboard.writeText($('json').textContent);$('copy').textContent='已复制'}
  catch{$('copy').textContent='请手动复制'}
  clearTimeout(copyTimer);copyTimer=setTimeout(()=>{$('copy').textContent=before},1200);
};
async function get(url){
  const response=await fetch(url);
  if(!response.ok)throw Error('HTTP '+response.status);
  return response.json();
}
async function sessions(){
  const meta=await get('/debug/sessions');
  disk=meta.writeError;
  const selected=$('session').value;
  $('session').replaceChildren(new Option('当前会话 · 实时',''));
  for(const id of meta.files){
    const t=id.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(\d{3})Z-.*/,'$1-$2-$3T$4:$5:$6.$7Z');
    $('session').add(new Option((id===meta.session?'当前文件 · ':'')+new Date(t).toLocaleString('zh-CN',{hour12:false})+' · '+id.slice(-4),id));
  }
  $('session').value=selected;
  return meta;
}
function name(id){current=id;$('export').href='/debug/log/'+id+'?download=1'}
async function load(){
  const v=++version;
  stream?.close();
  const id=$('session').value;
  reset();rows=[];pausedAt=null;follow=true;live=!id;connected=false;draw(true);
  if(id){
    name(id);
    const data=await get('/debug/log/'+id);
    if(v!==version)return;
    rows=data;draw(true);return;
  }
  stream=new EventSource('/debug/live');
  stream.addEventListener('sync',e=>{
    const data=JSON.parse(e.data);
    if(current!==data.session){rows=[];pausedAt=null;name(data.session);sessions().catch(failed)}
    disk=data.writeError;connected=true;
    const last=rows.at(-1)?.seq||0;
    rows.push(...data.items.filter(r=>r.seq>last));
    if(rows.length>1500)rows=rows.slice(-1500);
    schedule();
  });
  stream.onmessage=e=>{
    const row=JSON.parse(e.data);rows.push(row);
    if(rows.length>1500)rows.shift();
    schedule();
  };
  stream.addEventListener('health',e=>{disk=JSON.parse(e.data).writeError;status()});
  stream.onerror=()=>{connected=false;status()};
}
function failed(e){$('health').className='fail';$('health').textContent='读取失败 · '+e.message}
$('session').onchange=()=>load().catch(failed);
async function init(){
  const params=new URLSearchParams(location.search);
  if(params.has('session')){
    const meta=await sessions();
    const id=params.get('session');
    if(meta.files.includes(id)){
      $('session').value=id;
      await load();
      const pick=rows.find(r=>r.seq===Number(params.get('seq')));
      if(pick){area=pick.area;follow=false;chosen=pick;draw(true)}
      return;
    }
  }
  await load();
}
init().catch(failed);
