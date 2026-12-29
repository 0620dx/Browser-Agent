import {countInGoal,checkCount} from '/post-count.js';
const root=document.getElementById('adaptiveBox');
root.innerHTML='<p class="hint">适用于列表 → 同站详情链接 → XPath 取值。勾选一条录制，AI 将根据当前页面重复元素和详情结构选择行、链接、字段和滚动策略。模型只接收任务、标签和结构摘要，不发送正文和登录信息。</p>'+
'<button id="reload">刷新录制与断点</button><div id="refs" style="max-height:212px;overflow:auto"></div>'+
'<label>任务来源 <select id="legacy" style="max-width:100%"></select></label>'+
'<textarea id="goal" maxlength="260" placeholder="例如：按演示向下采集 30 条，保留全部字段，遇到列表未加载完时继续向下滚动。"></textarea>'+
'<div class="row" style="margin:10px 0"><label>目标 <input id="limit" type="number" value="3" min="1" max="50" style="min-width:0;width:76px"></label>'+
'<button id="plan" class="primary">交给 DeepSeek 推断</button><button id="pause" hidden>暂停并保留断点</button></div>'+
'<p class="hint">执行前请核对链接是否只读。字段异常时会自动把失败原因及当前结构发给模型，尝试一次修正；无法确认则停在当前条目。旧任务若没有保存剩余队列，将从失败地址与当前列表重建，已完成项不回采。</p>'+
'<div id="msg" role="status" style="color:#78dcca;white-space:pre-wrap;overflow-wrap:anywhere"></div>'+
'<pre id="preview" class="detail" hidden></pre><h3>任务与断点</h3><div id="jobs"></div>';
const q=id=>root.querySelector('#'+id),say=text=>q('msg').textContent=text;
const el=(tag,text)=>{const n=document.createElement(tag);n.textContent=text;return n};
const source=()=>q('refs').querySelector('input:checked')?.value;
let data={legacy:[],jobs:[]},working=false,timer;
const states={ready:'已规划',running:'执行中或上次意外停止',paused:'已暂停',complete:'已完成',exhausted:'可用记录不足'};
function controls(){
  for(const n of root.querySelectorAll('button:not(#pause),textarea,input,select'))n.disabled=working;
  q('pause').hidden=!working;
  q('plan').disabled=working||!source();
}
function pick(){
  q('legacy').replaceChildren(new Option('新建任务 · 跳过同一录制已保存的记录',''));
  for(const v of data.legacy.filter(v=>v.sourceId===source()))
    q('legacy').add(new Option('恢复 '+v.saved+'/'+v.limit+' 条 · '+(v.failed||'重建未完成项'),v.id));
  q('preview').hidden=true;controls();
}
q('legacy').onchange=()=>{
  const v=data.legacy.find(v=>v.id===q('legacy').value);
  if(v){
    q('limit').value=v.limit;
    q('goal').value='从上次失败的位置继续，累计采集'+v.limit+'条。保留全部示范字段，合并同一正文的补充段落。';
    say('原记录 '+v.saved+' 条不会重采。'+v.error+'。原先未保存的字段会标为未采集。');
  }
};
q('goal').oninput=()=>{try{const n=countInGoal(q('goal').value);if(n)q('limit').value=n}catch(e){say(e.message)}};
function display(j){
  const c=el('div','');c.style.cssText='padding:12px;margin-top:10px;background:#0b1628;border-radius:10px;overflow-wrap:anywhere';
  c.append(el('strong',states[j.status]+' · '+j.saved+'/'+j.limit+' 条 · '+j.source));
  c.append(el('p',j.goal+' · '+j.fields.join(' / ')));
  if(j.next)c.append(el('p','断点：'+j.next+' · 队列剩余 '+j.remaining+' 条'));
  if(j.error)c.append(el('p',j.error));
  if(j.remaining||j.status==='exhausted'||j.status==='paused'&&j.saved<j.limit){
    const go=el('button',j.status==='ready'?'确认并执行':j.status==='exhausted'?'按原规则补充未采集项':'从断点继续');
    go.className='green';go.onclick=()=>run('run',{id:j.id});c.append(go);
  }
  const link=el('a','　下载本任务 JSON ↓');link.href='/adaptive/results/'+j.id+'?download=1';link.className='aiLink';c.append(link);
  if(j.group&&j.rule){
    const names={one:'唯一',all:'合并',optional:'可为空'};
    const modes=j.rule.fields.map((x,i)=>j.fields[i]+' '+x.selector+'（'+names[x.mode]+'）');
    c.append(el('p','列表：'+j.group.shape+' · '+(j.rule.order==='up'?'从下往上':'从上往下')+' · '+(j.rule.more==='scroll'?'滚动补充':'当前页')+' · '+modes.join(' / ')));
    if(j.prior)c.append(el('p','沿用旧结果 '+j.prior+' 条，不补抓缺失字段。下载后可查 notRecorded。'));
  }
  const details=el('details','');details.append(el('summary','列表路径、取值规则与模型原文'));
  details.append(el('pre',JSON.stringify({list:j.group,rule:j.rule},null,2)));
  for(const v of j.logs){
    const a=el('a',(v.type==='adaptive-plan'?'模型规划':'失败修复')+' · '+v.model+' ↗');
    if(v.log)a.href='/monitor?session='+encodeURIComponent(v.log.session)+'&seq='+v.log.seq;
    a.target='_blank';a.rel='noopener';a.className='aiLink';
    details.append(a,el('pre',v.raw));
  }
  for(const p of details.querySelectorAll('pre'))p.className='detail';
  c.append(details);return c;
}
async function update(){
  const prior=source();
  data=await req('/adaptive/state');
  q('refs').replaceChildren();
  for(const s of data.sources){
    const l=el('label',''),n=document.createElement('input');
    n.type='radio';n.name='adaptiveSource';n.value=s.id;n.checked=s.id===prior;n.onchange=pick;
    n.style.cssText='min-width:16px;width:16px;';
    l.style.cssText='display:flex;gap:10px;align-items:center;cursor:pointer;padding:10px;border-bottom:1px solid #30435a;overflow-wrap:anywhere';
    l.append(n,el('span',s.name+' · '+new Date(s.at).toLocaleString('zh-CN')+' · '+s.driver+' · '+s.labels.join(' / ')+' · '+s.start));
    q('refs').append(l);
  }
  if(!data.sources.length)q('refs').textContent='请先录制一次打开同站列表链接并保存 XPath 标签。';
  q('jobs').replaceChildren(...data.jobs.map(display));
  pick();if(data.busy&&!working)watch();
}
async function run(mode,body){
  if(working)return;
  working=true;controls();q('preview').hidden=true;say('正在处理…');
  const interval=setInterval(progress,1100);
  try{
    const result=await req('/adaptive/'+mode,{method:'POST',body:JSON.stringify({...body,confirm:true})});
    say(states[result.status]+' · 已保存 '+result.saved+' / '+result.limit+' 条 · 剩余队列 '+result.remaining);
    if(mode==='plan'){
      q('preview').textContent=JSON.stringify({list:result.group,rule:result.rule,first:result.preview},null,2);
    }
  }catch(e){say(e.message)}
  finally{
    clearInterval(interval);working=false;
    await update().catch(e=>say(e.message));controls();
    if(mode==='plan'&&q('preview').textContent)q('preview').hidden=false;
  }
}
async function progress(){
  try{const x=await req('/adaptive/progress');if(x.busy&&working)say((x.message||'正在处理')+(x.url?'\n'+x.url:''));return x.busy}catch{return true}
}
function watch(){
  working=true;controls();
  timer=setInterval(async()=>{if(!await progress()){clearInterval(timer);working=false;await update();controls();say('任务已停止或完成，请查看下方记录')}},1500);
}
q('plan').onclick=()=>{
  const goal=q('goal').value.trim();
  try{
    const limit=checkCount(goal,Number(q('limit').value));
    if(!goal)throw Error('请先输入任务');
    q('preview').textContent='';
    run('plan',{sourceId:source(),legacy:q('legacy').value||null,limit,goal});
  }catch(e){say(e.message)}
};
q('pause').onclick=()=>req('/adaptive/pause',{method:'POST',body:'{}'}).then(()=>say('等待安全断点…'));
q('reload').onclick=()=>update().catch(e=>say(e.message));
controls();update().catch(e=>say(e.message));

