import {checkCount} from './post-count.js';
import {randomUUID} from 'node:crypto';
import {matchingRecordings,saveWorkflow,listReplays} from './store.js';
import {home,sample,template,topicResults,selectRows} from './topic-plan.js';
import {buildPayload,analyze,configuration} from './deepseek.js';
import {event} from './monitor.js';

const format='recorded-topics-v2';
export function rule(data,maximum){
  if(!data||Object.keys(data).sort().join(',')!=='direction,limit,onMissing,steps'||
      !Number.isInteger(data.limit)||data.limit<1||data.limit>maximum||
      !['down','up'].includes(data.direction)||!['rescan','stop'].includes(data.onMissing)||
      !Array.isArray(data.steps)||!['["open","title","body","back"]','["open","body","title","back"]'].includes(JSON.stringify(data.steps)))
    throw Error('模型没有给出可执行的只读列表规则。请指定题目、正文、方向和条数，不要要求跨页或其他操作。');
  return {row:'topic',limit:data.limit,direction:data.direction,skipDemo:true,skipCollected:true};
}
function evidence(w,s,rows,goal,maximum,previous,completed){
  const route=url=>url===home?'home':url===s.demo?'example':'other';
  const steps=w.steps.slice(0,16).map((v,i)=>{
    const out={step:i+1,page:route(v.url),kind:['click','extract','back'].includes(v.kind)?v.kind:'ignored'};
    if(v.kind==='click'&&v.target?.tag==='a'){
      out.element='a';out.destination=route(w.steps[i+1]?.url||w.endUrl);
      const path=String(v.target.selector||'');
      if(/^[a-z0-9:() >-]{1,500}$/.test(path))out.domPath=path;
    }
    if(v.kind==='extract'){
      const t=v.target;
      out.field=t.label===s.title?'title':t.label===s.body?'body':'other';
      if(/^\/\/div\[@id=['"]Main['"]\](?:\/(?:div|h1)(?:\[\d+\])?)+$/.test(t.selector))out.xpath=t.selector;
    }
    return out;
  });
  return {task:format,goal,maximum,recording:{driver:w.driver,steps},
    live:{list:'V2EX /',rowCount:rows.length,completedOnPage:rows.filter(r=>completed.includes(r.url)).length,
      sample:rows.slice(0,3).map((r,i)=>({index:i+1,tags:r.shape.slice(0,2),topicClass:r.shape[2],route:'/t/{id}',hasReplyAnchor:r.rowHref.includes('#reply')}))},
    previousFailure:previous};
}
export async function references(){
  return matchingRecordings(new URL(home).origin,'webview2',w=>!!sample(w));
}
export function chooseSource(list,id){
  const w=typeof id==='string'&&list.find(w=>w.id===id);
  if(!w)throw Error('请先勾选一条有效的 V2EX 兼容录制，不会自动使用最近一次。');
  return w;
}
export function mountAssistant(app,inspect,replay){
  let draft,planning=false;
  const route=fn=>async(q,r)=>{
    r.set('Cache-Control','no-store');
    try{r.json(await fn(q.body||{}))}catch(e){r.status(400).json({error:e.message.slice(0,300)})}
  };
  app.get('/assistant/sources',route(async()=> (await references()).map(w=>({
    id:w.id,name:w.name,start:w.startUrl,example:sample(w).demo,at:w.endedAt,steps:w.steps.length,
    fields:[sample(w).title,sample(w).body]
  }))));
  app.post('/assistant/plan',route(async({goal,maximum,send,sourceId})=>{
    if(planning)throw Error('已在生成规则，请稍候');
    if(!sourceId)throw Error('请先勾选参考录制');
    checkCount(goal,maximum);
    if(send!==true||!configuration().configured)throw Error('请先在当前控制台启用 DeepSeek');
    if(!Number.isInteger(maximum)||maximum<1||maximum>50||typeof goal!=='string'||!goal.trim()||goal.length>260||
      /sk-[\w-]{8,}|bearer\s|password|cookie|token=|密钥|密码/i.test(goal))throw Error('请输入非敏感采集要求，条数上限 1–50');
    planning=true;draft=undefined;
    try{
      const w=chooseSource(await references(),sourceId),s=sample(w);
      if(!s)throw Error('缺少 V2EX 首页兼容示范。请录制点击帖子并提取题目和内容。');
      const rows=await inspect(home),completed=(await topicResults()).map(r=>r.url);
      const last=(await listReplays()).filter(r=>r.startUrl===home).at(-1);
      const previous=last&&!last.ok?{step:last.steps.length+1,reason:/弹窗|遮挡/.test(last.error)?'blocked':/目标|定位/.test(last.error)?'missing':'stopped'}:undefined;
      const packet=evidence(w,s,rows,goal,maximum,previous,completed);
      event('model','assistant.request','已确认参考录制和目标帖数',{sourceId,source:s.name,requested:maximum,rows:rows.length,sessionCount:completed.length});
      const modelReply=await analyze(packet);
      const {data,model,usage}=modelReply;
      const audit={source:s.name,sourceId:s.id,model,usage,rule:data,raw:modelReply.raw,log:modelReply.log,
        requested:maximum,sessionCount:completed.length,messages:buildPayload(packet).messages};
      if(data?.limit!==maximum){
        event('model','assistant.mismatch','目标与模型数量不一致，未执行',{requested:maximum,returned:data?.limit},'warn');
        return {...audit,blocked:'要求 '+maximum+' 帖，模型返回 '+(data?.limit??'无有效数量')+'。已停止，请重新规划。'};
      }
      let plan;
      try{plan=rule(data,maximum)}catch(e){return {...audit,blocked:e.message}}
      const selected=selectRows(rows,plan,s.demo,completed);
      if(!selected.length)return {...audit,blocked:'当前页没有可用主题，未创建工作流'};
      const wf=template(s,plan);
      wf.name='DeepSeek · '+wf.name;
      if(data.steps[1]==='body')[wf.steps[1],wf.steps[2]]=[wf.steps[2],wf.steps[1]];
      wf.agent={model,steps:data.steps,onMissing:data.onMissing,delayMs:3000};
      const ticket=randomUUID();
      draft={ticket,wf,expires:Date.now()+300000};
      event('model','assistant.plan','AI 列表规则已校验',{model,usage,sourceId:s.id,workflowId:wf.id,rule:data},'ok');
      return {...audit,ticket,available:selected.length,
        candidates:selected.map(r=>({title:r.text,url:r.url}))};
    }finally{planning=false}
  }));
  app.post('/assistant/execute',route(async({ticket,confirm})=>{
    if(confirm!==true||!draft||ticket!==draft.ticket||Date.now()>draft.expires)throw Error('草案已使用或过期，请重新生成');
    const {wf}=draft;draft=undefined;
    await saveWorkflow(wf);
    const run=await replay(wf.id,true);
    const all=await topicResults(),results=all.filter(r=>r.runId===run.id);
    const counts={requested:wf.plan.limit,available:run.total?run.total/4:0,saved:results.length,
      withBody:results.filter(r=>r.content).length,sessionCount:all.length};
    const complete=run.ok&&counts.saved===counts.requested;
    event('model','assistant.summary','本轮采集结果 · '+counts.saved+'/'+counts.requested+' 帖',
      {sourceId:wf.sourceId,workflowId:wf.id,runId:run.id,...counts,steps:run.steps.filter(s=>s.ok).length,error:run.error},complete?'ok':'warn');
    return {id:run.id,ok:run.ok,complete,...counts,steps:run.steps.filter(s=>s.ok).length,error:run.error,results};
  }));
}
