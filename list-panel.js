(()=>{
  const d=document.createElement('dialog');
  d.style.cssText='width:min(760px,94vw);max-height:88vh;background:#111e31;color:#e0eaff;border:1px solid #405675;border-radius:15px;padding:22px;overflow:auto';
  d.innerHTML='<button style="float:right" id="dismiss">关闭</button><h2>列表编排</h2>'+
    '<p>只回放已录制列表中的详情链接和取值，逐条后退。不自动翻页。请核对链接是否只读。</p>'+
    '<label>最多 <input type="number" min="1" max="10" value="3" style="width:72px" id="limit"> 条</label>　'+
    '<label><input style="width:auto" type="checkbox" id="titles"> 允许发送简短标题和标签名</label>'+
    '<p><input style="width:100%" maxlength="300" id="goal" placeholder="给 DeepSeek 的要求，例如：按页面顺序选择标题含“教程”的条目。请勿输入敏感信息"></p>'+
    '<button id="preview">预览 / 本地按顺序生成</button> <button id="ai">发送给 DeepSeek</button>'+
    '<p id="info" role="status" style="color:#ffce80"></p><section hidden>'+
    '<details><summary>将发给模型的完整消息（先核对）</summary><pre id="packet"></pre></details>'+
    '<h3>本机记录 · 编号对照</h3><pre id="rows"></pre>'+
    '<label>草案 JSON · 可手改编号和顺序<textarea id="draft" rows="3" style="width:100%"></textarea></label>'+
    '<p>复用编排编号 <input type="file" id="loadPlan" accept=".json" style="width:55%">（不执行文件中的代码或步骤）</p>'+
    '<button id="check">核对步骤</button><pre id="result"></pre>'+
    '<button id="export">下载工作流 JSON</button> <button class="green" id="save">确认保存为新工作流</button></section>';
  document.body.append(d);
  const el=id=>d.querySelector('#'+id),section=d.querySelector('section');
  for(const p of d.querySelectorAll('pre'))p.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;max-height:210px;overflow:auto';
  let id,messages,flow,waiting=false;
  const reset=()=>{flow=null;el('result').textContent='';el('export').disabled=el('save').disabled=true};
  const invalidate=()=>{reset();messages=null;section.hidden=el('ai').disabled=true;el('info').textContent='请预览本次编排。'};
  const post=(mode,extra={})=>req('/lists/'+mode,{method:'POST',body:JSON.stringify({id,limit:Number(el('limit').value),
    titles:el('titles').checked,goal:el('goal').value,...extra})});
  const plan=()=>JSON.parse(el('draft').value);
  async function review(){
    reset();
    flow=await post('check',{plan:plan()});
    el('result').textContent=flow.steps.map((s,i)=>(i+1)+'. '+(s.kind==='click'?'打开 '+s.target.text+' · '+s.target.rowHref:s.kind==='back'?'后退至列表':'取值 '+s.target.label+' · '+s.target.selector)).join('\n');
    el('export').disabled=el('save').disabled=false;
  }
  async function run(fn){
    if(waiting)return;
    waiting=true;d.querySelectorAll('input,textarea').forEach(n=>n.disabled=true);
    el('info').textContent='处理中…';
    try{await fn()}catch(e){el('info').textContent=e.message}
    finally{waiting=false;d.querySelectorAll('input,textarea').forEach(n=>n.disabled=false)}
  }
  async function preview(){
    invalidate();
    const x=await post('preview');
    messages=x.messages;
    el('packet').textContent=JSON.stringify(messages,null,2);
    el('rows').textContent=[...x.rows.map(v=>v.id+' · '+v.text+'  '+v.href),...x.fields.map(v=>v.id+' · '+v.target.label+' '+v.target.selector)].join('\n');
    section.hidden=el('ai').disabled=false;
    el('draft').value=JSON.stringify(x.plan);
    await review();
    el('info').textContent='本地草案 · 未发送模型，不解析文字要求。';
  }
  for(const n of d.querySelectorAll('input:not([type=file])'))n.oninput=invalidate;
  el('dismiss').onclick=()=>d.close();
  el('preview').onclick=()=>run(preview);
  el('draft').oninput=reset;
  el('loadPlan').onchange=()=>run(async()=>{
    reset();
    const file=el('loadPlan').files[0];
    if(!file||file.size>256000)throw Error('请选择小于 256 KB 的列表 JSON');
    const data=JSON.parse(await file.text());
    el('draft').value=JSON.stringify(data.format==='list-v1'?data.plan:data);
    await review();
    el('info').textContent='已按当前示范的行号和字段重新生成。未使用文件中的旧地址，请核对。';
  });
  el('check').onclick=()=>run(async()=>{await review();el('info').textContent='校验通过，请核对每条地址和提取字段。'});
  el('ai').onclick=()=>run(async()=>{
    if(!confirm('确认已核对模型消息，发送给 DeepSeek？')){el('info').textContent='未发送';return}
    reset();
    const x=await post('ai',{messages});
    el('draft').value=JSON.stringify(x.plan);
    await review();el('info').textContent=x.model+' 草案已生成，尚未保存或执行。';
  });
  el('export').onclick=()=>{
    if(!flow)return;
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([JSON.stringify(flow,null,2)],{type:'application/json'}));
    a.download='list-workflow.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);
  };
  el('save').onclick=()=>run(async()=>{
    if(!flow)throw Error('请先核对步骤');
    await post('save',{plan:plan(),confirm:true});d.close();await refresh();
  });
  window.openList=id0=>{
    if(waiting)return;
    id=id0;el('loadPlan').value='';el('titles').checked=false;el('goal').value='';el('limit').value=3;
    d.showModal();run(preview);
  };
})();
