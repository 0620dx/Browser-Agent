(()=>{
  const box=document.createElement('dialog');
  box.style.cssText='background:#111e31;color:#e0eaff;border:1px solid #405675;border-radius:16px;width:min(740px,94vw);max-height:88vh;padding:22px;overflow:auto';
  box.innerHTML='<button id="exit" style="float:right">关闭</button><h2>V2EX · 按首页顺序采集</h2>'+
    '<p>复用最近一次兼容录制的题目和内容。每次回放重新读取首页，按帖子编号去重，不进入回复或侧栏。仅当前页。</p>'+
    '<label>最多 <input id="count" type="number" min="1" max="50" value="3" style="width:72px"> 条</label>　<button id="read">读取首页并预览</button>'+
    '<p><input style="width:100%" maxlength="200" id="goal" placeholder="可选：给 DeepSeek 的要求，例如从下往上取 2 条。不要填写敏感信息。"></p>'+
    '<div id="status" role="status" style="color:#ffd486"></div>'+
    '<section hidden><p id="source"></p><details><summary>模型消息预览 · 不含帖子正文</summary><pre id="packet"></pre></details>'+
    '<p><button id="model">发送给 DeepSeek 生成规则</button></p>'+
    '<label>处理方向 <select id="order"><option value="down">从上往下</option><option value="up">从下往上</option></select></label>　'+
    '<label><input type="checkbox" id="skip" style="width:auto"> 排除示范帖子</label>　<label><input id="next" type="checkbox" style="width:auto"> 跳过本次会话已采集的帖子</label>'+
    '<pre id="items"></pre><p>每条执行：打开帖子 → 核对题目 → 提取正文 → 后退。首页会变化，运行以当时的顺序为准。</p>'+
    '<button class="green" id="save">保存为新工作流</button></section>';
  document.body.append(box);
  const el=id=>box.querySelector('#'+id),section=box.querySelector('section');
  for(const p of box.querySelectorAll('pre'))p.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;max-height:220px;overflow:auto';
  let x,plan,sourceId,pending=false;
  const msg=s=>el('status').textContent=s;
  const post=(op,data={})=>req('/topics/'+op,{method:'POST',body:JSON.stringify({
    limit:Number(el('count').value),goal:el('goal').value,key:x?.key,sourceId,...data})});
  async function run(fn){
    if(pending)return;
    pending=true;
    const fields=[...box.querySelectorAll('button:not(#exit),input,select')];
    fields.forEach(e=>e.disabled=true);
    msg('正在处理…');
    try{await fn()}catch(e){msg(e.message)}
    finally{pending=false;fields.forEach(e=>e.disabled=false)}
  }
  function display(){
    plan.direction=el('order').value;plan.skipDemo=el('skip').checked;plan.skipCollected=el('next').checked;
    const rows=x.rows.filter(r=>(!plan.skipDemo||r.url!==x.s.demo)&&(!plan.skipCollected||!r.done));
    if(plan.direction==='up')rows.reverse();
    el('items').textContent=rows.slice(0,plan.limit).map((r,i)=>(i+1)+'. '+r.text+'\n'+r.url).join('\n')||'首页暂无符合条件的帖子。';
  }
  function apply(p){
    plan={...p};el('order').value=p.direction;el('skip').checked=p.skipDemo;el('next').checked=p.skipCollected;display();
  }
  function reset(){section.hidden=true;msg('读取首页将使用兼容窗口，不会发送给模型。')}
  el('count').oninput=el('goal').oninput=reset;
  el('next').onchange=el('skip').onchange=el('order').onchange=display;
  el('exit').onclick=()=>box.close();
  window.openTopics=id=>{if(!pending){sourceId=id;reset();box.showModal()}};
  document.getElementById('topicFeed').onclick=()=>window.openTopics();
  el('read').onclick=()=>run(async()=>{
    section.hidden=true;
    if(!el('count').checkValidity()||!el('count').value)throw Error('条数为 1 到 50');
    x=await post('preview');
    el('source').textContent=x.s.name+' · '+x.s.title+' / '+x.s.body+' · 忽略示范后 '+x.s.ignored+' 个多余动作';
    el('packet').textContent=JSON.stringify(x.messages,null,2);
    section.hidden=false;apply(x.local);
    msg('本地规则 · 发现 '+x.rows.length+' 条主题，未调用模型。');
  });
  el('model').onclick=()=>run(async()=>{
    if(!confirm('请核对消息。确认发送至 DeepSeek？'))return msg('未发送');
    const ans=await post('ai',{messages:x.messages});
    apply(ans.plan);msg(ans.model+' · 已生成规则，请核对顺序与条数。');
  });
  el('save').onclick=()=>run(async()=>{
    await post('save',{plan,confirm:true});
    box.close();await refresh();
  });
})();
