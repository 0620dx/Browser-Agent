(()=>{
  const post=(url,data={})=>req('/ai/'+url,{method:'POST',body:JSON.stringify(data)});
  let preview=null,result=null,config={},loading=false;
  const status=(id,message,fail=false)=>{
    $(id).textContent=message;
    $(id).style.color=fail?'#ffafa9':'#91d9c2';
  };
  function controls(){
    $('aiSend').disabled=loading||!preview||!config.configured;
    $('aiPreview').disabled=loading;
    $('dsSave').disabled=loading;
    $('dsClear').disabled=loading;
    $('aiGoal').disabled=loading;
    $('recordingChoice').disabled=loading;
    $('lastRecording').disabled=loading;
    $('localImport').disabled=loading;
  }
  function reset(){
    preview=null;result=null;
    $('summaryDetails').hidden=true;$('localBox').hidden=true;
    $('aiCounts').textContent='';
    $('aiPacket').textContent='';
    $('aiOutput').hidden=true;
    status('analysisStatus','');
    controls();
  }
  function configure(c){
    config=c;
    $('aiBadge').textContent=c.configured?(c.checked?'已连接 · ':'已配置 · ')+c.model:'未设置密钥';
    $('dsModel').value=c.model;
    controls();
  }
  req('/ai/status').then(configure).catch(e=>status('dsNotice',e.message,true));
  $('dsSave').onclick=async()=>{
    loading=true;controls();
    const key=$('dsKey').value.trim();
    $('dsKey').value='';
    status('dsNotice','正在验证密钥和可用模型…');
    try{
      configure(await post('config',{key,model:$('dsModel').value}));
      status('dsNotice','官方模型列表验证通过。实际推理将在发送摘要时进行。');
    }catch(e){status('dsNotice',e.message+'，之前的有效设置未改变。',true)}
    finally{loading=false;controls()}
  };
  $('dsClear').onclick=async()=>{
    try{
      $('dsKey').value='';
      configure(await post('config',{clear:true}));
      status('dsNotice','已从本次服务内存清除密钥。');
    }catch(e){status('dsNotice',e.message,true)}
  };
  $('dsModel').onchange=()=>status('dsNotice','点击「验证并启用」后切换模型。');
  $('aiGoal').oninput=reset;
  $('recordingChoice').onchange=reset;
  window.updateChoices=rows=>{
    const select=$('recordingChoice');
    const recorded=rows.filter(x=>x.status==='recorded');
    if(select.dataset.signature===recorded.map(x=>x.id).join(','))return;
    const old=select.value;
    select.dataset.signature=recorded.map(x=>x.id).join(',');
    select.replaceChildren(new Option('当前网站 · 不含录制',''));
    recorded.forEach(x=>select.add(new Option(x.name+' · '+x.steps.length+' 步 · '+new URL(x.startUrl).hostname,x.id)));
    if(recorded.some(x=>x.id===old)) select.value=old;
  };
  window.updateChoices(workflows);
  $('lastRecording').onclick=()=>{
    const choice=$('recordingChoice');
    if(choice.options.length<=1)return status('analysisStatus','还没有录制，请先在左侧开始录制。',true);
    choice.selectedIndex=1;reset();
  };
  $('closeSession').onclick=async()=>{
    if(!confirm('关闭受控浏览器？尚未保存的操作可能丢失。'))return;
    try{await req('/browser/close',{method:'POST',body:'{}'});reset();await refresh()}catch(e){alert(e.message)}
  };
  const open=$('open').onclick;
  $('open').onclick=async()=>{
    reset();$('open').disabled=true;
    $('browserStatus').textContent='正在打开…';
    try{await open()}finally{$('open').disabled=false}
  };
  const stop=$('recStop').onclick;
  $('recStop').onclick=async()=>{
    const old=workflows.find(w=>w.status==='recorded')?.id;
    await stop();
    const latest=workflows.find(w=>w.status==='recorded');
    if(latest&&latest.id!==old){
      tab='ai';render();$('recordingChoice').value=latest.id;reset();
      status('analysisStatus','已选择刚才的录制。请确认终点页面已加载，然后预览。');
    }
  };
  $('aiPreview').onclick=async()=>{
    reset();loading=true;controls();status('analysisStatus','正在提取当前站点的摘要…');
    try{
      preview=await post('preview',{recordingId:$('recordingChoice').value,goal:$('aiGoal').value});
      const e=preview.evidence;
      $('aiCounts').textContent=e.pages.length+' 页 · '+e.apis.length+' 组请求 · '+e.controls.length+' 个控件 · '+e.recording.length+' 步';
      $('aiPacket').textContent=JSON.stringify(e,null,2);
      $('summaryDetails').hidden=false;
      $('localBox').hidden=!!e.notes.length || !e.controls.length;
      $('localCheck').replaceChildren(...e.controls.map(c=>new Option(c.text,c.id)));
      const title=e.controls.find(c=>/^h[12]$/.test(c.tag));
      if(title)$('localCheck').value=title.id;
      status('analysisStatus',e.notes.join('；')||(!config.configured?'摘要已就绪。请先验证 DeepSeek 密钥。':
        e.recording.length?'录制已就绪，分析后请核对动作再导入。':'没有选录制：只生成当前页可见性检查，不推测业务点击。'));
    }catch(e){status('analysisStatus',e.message,true)}
    finally{loading=false;controls()}
  };
  function display(x){
    const a=x.analysis;
    const lines=a.apis.map(i=>'<tr><td><code>'+esc(i.method+' '+i.path)+'</code><br>HTTP '+esc(i.status)+'</td><td>'+esc(i.purpose)+'<br><span class="muted">'+esc(i.reason)+'</span></td><td>'+esc(i.confidence)+'</td></tr>');
    const wf=x.proposal?.workflows[0];
    $('aiResult').innerHTML='<p class="flag">'+esc(x.model)+' · '+esc(x.site)+' · '+esc(x.usage??'—')+' tokens</p><p>'+esc(a.summary)+'</p>'+
      '<details><summary>页面分析 · '+a.pages.length+'</summary>'+a.pages.map(p=>'<p>'+esc(p.title)+' · '+esc(p.purpose)+'</p>').join('')+'</details>'+
      (lines.length?'<table><thead><tr><th>实测请求</th><th>模型解释与依据</th><th>置信度</th></tr></thead><tbody>'+lines.join('')+'</tbody></table>':'本次没有观察到业务请求。')+
      a.guidance.map(s=>'<p>· '+esc(s)+'</p>').join('')+
      x.issues.map(s=>'<p class="bad">'+esc(s)+'</p>').join('')+
      (wf?'<b>'+esc(wf.name)+'</b> · '+esc(wf.replaySafety)+'<ol>'+wf.steps.map(s=>'<li>'+esc(s.action)+' '+esc(s.target.text||s.target.name||'')+' — '+esc(s.expectedOutcome)+'</li>').join('')+'</ol>':'');
    $('aiOutput').hidden=false;
    $('aiImport').hidden=$('aiDownload').hidden=!wf;
    $('aiImport').disabled=false;
  }
  $('localImport').onclick=async()=>{
    if(!preview)return;
    $('localImport').disabled=true;
    try {
      await post('local',{id:preview.id,check:$('localCheck').value});
      tab='workflows';await refresh();
      $('fileState').textContent='已导入本地流程，未调用模型。请核对后开始回放。';
    }catch(e){status('analysisStatus',e.message,true)}
    finally{$('localImport').disabled=false}
  };
  $('aiSend').onclick=async()=>{
    if(!preview||!confirm('将预览摘要发送给 DeepSeek 官方 API？这会消耗你的模型额度。'))return;
    loading=true;controls();
    $('aiOutput').hidden=true;
    status('analysisStatus','DeepSeek 正在分析页面、请求与录制…');
    try{
      result=await post('analyze',{id:preview.id,confirmed:true});
      display(result);status('analysisStatus','分析完成，未执行任何网站操作。');
      $('aiOutput').scrollIntoView({behavior:'smooth',block:'nearest'});
    }catch(e){status('analysisStatus',e.message,true)}
    finally{loading=false;controls()}
  };
  $('aiImport').onclick=async()=>{
    $('aiImport').disabled=true;
    try{
      await post('import',{id:result.id});
      tab='workflows';await refresh();
      $('fileState').textContent='已导入 DeepSeek 提案。请查看步骤后手动开始回放。';
      $('replayBox').scrollIntoView({block:'center'});
    }catch(e){status('analysisStatus',e.message,true);$('aiImport').disabled=false}
  };
  function download(name,payload){
    const url=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  $('aiDownload').onclick=()=>download('workflow-proposals.json',result.proposal);
  $('aiReport').onclick=()=>download('deepseek-analysis.json',result.analysis);
})();
