const quantity=await import('/post-count.js').catch(()=>null);
(()=>{
  if(!quantity){
    $('agentAsk').disabled=$('agentReload').disabled=true;
    $('agentStatus').textContent='当前仍为旧服务，需要启动新版才能选择历史录制。';
    const link=document.createElement('a');link.className='aiLink';link.href='http://127.0.0.1:18811/';link.textContent='打开新版控制台';
    $('agentSources').append(link);return;
  }
  const {checkCount,countInGoal}=quantity;
  let draft,working=false,executing=false,download,loading=false;
  const post=(url,data)=>req(url,{method:'POST',body:JSON.stringify(data)});
  const say=s=>$('agentStatus').textContent=s;
  const source=()=>$('agentSources').querySelector('input:checked')?.value;
  const goal=()=>$('agentGoal').value.trim();
  const target=()=>Number($('agentLimit').value);
  function controls(){
    for(const id of ['agentGoal','agentLimit','agentReload'])$(id).disabled=working||loading;
    for(const input of $('agentSources').querySelectorAll('input'))input.disabled=working;
    let warning='';
    try{checkCount(goal(),target())}catch(e){warning=e.message}
    $('agentHint').textContent=warning||(!source()?'请先勾选一条录制。':'本轮目标 '+target()+' 帖；输入明确帖数会自动更新，不再用默认值截断。');
    $('agentAsk').disabled=working||loading||!source()||!!warning||!goal();
    $('agentRun').disabled=working||!draft;
    $('agentStop').hidden=!executing;
  }
  function reset(){
    draft=null;
    for(const k of ['agentDetails','agentResponse','agentResults'])$(k).hidden=true;
    say('');controls();
  }
  async function refreshSources(){
    if(working||loading)return;
    loading=true;const list=$('agentSources');list.replaceChildren();reset();
    list.textContent='正在读取已保存的兼容录制…';
    try{
      const refs=await req('/assistant/sources');
      list.replaceChildren();
      if(!refs.length)list.textContent='未找到可用录制。请从 V2EX 首页开始兼容录制，打开帖子并保存题目、内容两个 XPath 标签。';
      for(const v of refs){
        const label=document.createElement('label'),radio=document.createElement('input'),text=document.createElement('span');
        radio.type='radio';radio.name='agentReference';radio.value=v.id;radio.onchange=reset;
        radio.style.cssText='min-width:16px;width:16px;accent-color:#5adac0';
        label.style.cssText='display:flex;align-items:center;gap:12px;padding:10px;margin:5px 0;cursor:pointer;border:1px solid #3f5677;border-radius:9px';
        text.style.cssText='white-space:pre-line;overflow-wrap:anywhere;line-height:1.7';
        text.textContent=v.name+' · '+new Date(v.at).toLocaleString('zh-CN')+' · '+v.steps+' 步 · '+v.id.slice(0,8)+'\n'+v.start+' → '+v.example+' · '+v.fields.join(' / ');
        label.append(radio,text);list.append(label);
      }
    }catch(e){list.textContent='未能读取参考录制，请确认服务已升级至 1.11，再点刷新录制。'}
    finally{loading=false;controls()}
  }
  $('agentReload').onclick=refreshSources;
  $('agentGoal').oninput=()=>{
    try{const n=countInGoal(goal());if(n!==null)$('agentLimit').value=n}catch{}
    reset();
  };
  $('agentLimit').oninput=reset;
  $('agentAsk').onclick=async()=>{
    if(working||!source())return;
    reset();
    working=true;controls();say('正在读取勾选的录制和实时首页，发送给 DeepSeek…');
    try{
      const x=await post('/assistant/plan',{goal:goal(),maximum:checkCount(goal(),target()),sourceId:source(),send:true});
      $('agentRaw').textContent='模型返回原文 · '+x.model+' · '+(x.usage||0)+' tokens\n'+(x.raw||JSON.stringify(x.rule));
      $('agentLog').hidden=!x.log;
      if(x.log)$('agentLog').href='/monitor?session='+encodeURIComponent(x.log.session)+'&seq='+x.log.seq;
      $('agentResponse').hidden=false;
      $('agentPayload').textContent=JSON.stringify({sourceId:x.sourceId,messages:x.messages,rule:x.rule,candidates:x.candidates},null,2);
      $('agentDetails').hidden=false;
      if(x.blocked)return say(x.blocked);
      if(x.sourceId!==source()||x.rule.limit!==target())throw Error('返回的录制或帖数与选择不一致，已阻止执行。');
      const names={open:'打开帖子',title:'取题目',body:'取正文',back:'返回列表'};
      say(x.source+' · 目标 '+x.requested+' 帖 · 模型计划 '+x.rule.limit+' 帖 · 本页可用 '+x.available+' 帖 · 会话已有 '+x.sessionCount+' 帖\n'+
        (x.available<x.requested?'本页数量不足，实际可能少于目标。':'')+(x.rule.direction==='down'?'从上往下':'从下往上')+' · '+
        x.rule.steps.map(k=>names[k]).join(' → ')+' · 执行前重新读取首页');
      draft=x.ticket;
    }catch(e){say(e.message)}finally{working=false;controls()}
  };
  $('agentRun').onclick=async()=>{
    if(!draft||working)return;
    const ticket=draft;draft=null;working=executing=true;controls();
    $('agentResults').hidden=true;say('正在新标签页执行…');
    const timer=setInterval(async()=>{
      try{
        const s=await req('/workflow-status');
        if(executing&&s.active)say(s.prompt||('本轮已保存 '+(s.saved||0)+' / '+target()+' 帖 · 操作 '+s.step+' / '+s.total+' 步 · '+(s.action||'读取首页')));
      }catch{}
    },650);
    try{
      const x=await post('/assistant/execute',{ticket,confirm:true});
      executing=false;
      say((x.complete?'本轮完成':x.ok?'本页可用不足':'已停止 · '+x.error)+' · 本轮新增 '+x.saved+' / '+x.requested+' 帖 · 有正文 '+x.withBody+' · 无可见正文 '+(x.saved-x.withBody)+' · 会话累计 '+x.sessionCount+' 帖 · 成功操作 '+x.steps+' 步');
      if(download)URL.revokeObjectURL(download);
      download=URL.createObjectURL(new Blob([JSON.stringify(x.results,null,2)],{type:'application/json'}));
      $('agentDownload').href=download;
      $('agentRows').textContent=x.results.map(r=>r.title+'\n'+r.url+'\n'+(r.content||'（无可见正文）')).join('\n\n');
      $('agentResults').hidden=!x.results.length;
    }catch(e){say(e.message)}finally{clearInterval(timer);working=executing=false;controls();await refresh();await historyReport()}
  };
  $('agentStop').onclick=async()=>{try{await post('/replay/cancel',{})}catch(e){say(e.message)}};
  const history=$('agentHistory'),table=$('agentHistoryRows');
  let urls=[];
  async function historyReport(){
    if(!history.open)return;
    table.textContent='读取本次会话…';
    urls.forEach(u=>URL.revokeObjectURL(u));urls=[];
    try{
      const {session}=await req('/debug/sessions');
      const [log,runs,items]=await Promise.all([req('/debug/log/'+session),req('/workflow-runs'),req('/topics/results')]);
      const batches=runs.filter(v=>v.startUrl==='https://www.v2ex.com/');
      table.textContent='本会话累计 '+items.length+' 帖 · 已执行 '+batches.length+' 轮';
      for(const run of batches){
        const stepRows=items.filter(i=>i.runId===run.id);
        const ref=log.find(e=>e.type==='assistant.plan'&&e.detail.workflowId===run.workflowId);
        const response=ref&&log.findLast(e=>e.type==='model.response'&&e.seq<ref.seq);
        const n=stepRows.filter(v=>v.content).length;
        const card=document.createElement('div');
        card.style.cssText='border-top:1px solid #30435a;padding:10px 0;line-height:1.8';
        card.textContent=new Date(run.startedAt).toLocaleString('zh-CN')+' · 目标 '+(run.requested??ref?.detail.rule.limit??'—')+' · 保存 '+stepRows.length+' · 有正文 '+n+' · 成功操作 '+run.steps.filter(s=>s.ok).length+' 步'+(run.ok?'':' · 已中断')+'　';
        if(response){
          const a=document.createElement('a');a.className='aiLink';a.target='_blank';a.rel='noopener';
          a.href='/monitor?session='+encodeURIComponent(session)+'&seq='+response.seq;a.textContent='模型原文 ↗';card.append(a);
        }
        if(stepRows.length){
          const a=document.createElement('a');a.className='aiLink';a.download='posts-'+run.id+'.json';
          a.href=URL.createObjectURL(new Blob([JSON.stringify(stepRows,null,2)],{type:'application/json'}));
          urls.push(a.href);a.textContent='　下载该轮 JSON ↓';card.append(a);
        }
        table.append(card);
      }
    }catch(e){table.textContent=e.message}
  }
  history.ontoggle=historyReport;
  $('recentAI').ontoggle=async()=>{
    if(!$('recentAI').open)return;
    const target=$('recentRows');
    target.textContent='正在查找…';
    try{
      const entries=await req('/debug/model-history');
      target.textContent=entries.length?'最近 12 个监控文件中的对话任务':'最近没有相关模型回复';
      for(const v of entries){
        const a=document.createElement('a'),p=document.createElement('pre');
        a.href='/monitor?session='+encodeURIComponent(v.session)+'&seq='+v.seq;
        a.target='_blank';a.rel='noopener';a.className='aiLink';
        a.textContent=new Date(v.at).toLocaleString('zh-CN')+' · 发送参数 '+v.maximum+' 帖 · 查看请求和原文 ↗';
        p.className='detail';p.textContent=v.goal+'\n'+v.raw;
        const card=document.createElement('div');
        card.append(a,p);target.append(card);
      }
    }catch{target.textContent='请打开独立监控查看历史回复。'}
  };
  refreshSources();
})();
