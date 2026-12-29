import {randomUUID} from 'node:crypto';
import {previousRecording,saveWorkflow} from './store.js';
import {buildPayload,analyze} from './deepseek.js';
import {listValues} from './field-values.js';
import {event} from './monitor.js';

export const home='https://www.v2ex.com/';
const format='v2ex-feed-v1';
const link=/^https:\/\/www\.v2ex\.com\/t\/[1-9]\d*$/;
const oldTitlePath='//*[@id="Main"]//h1';
const titlePath='//*[@id="Main"]//*[contains(concat(" ",normalize-space(@class)," ")," header ")]/h1';
const bodyPath='//*[@id="Main"]//*[contains(concat(" ",normalize-space(@class)," ")," topic_content ")]';

// Serialized into the visible WebView. Never follow sidebar, member or reply links.
export function scanTopics(){
  if(location.pathname!=='/'||location.search||document.readyState!=='complete')return [];
  const seen=new Set(),rows=[];
  for(const a of document.querySelectorAll('#Main .item_title a[href]')){
    if(a.origin!==location.origin||a.username||a.password||a.search||
       !/^\/t\/[1-9]\d*$/.test(a.pathname)||a.hash&&!/^#reply\d+$/.test(a.hash)||
       a.target&&a.target!=='_self'||a.hasAttribute('download')||a.hasAttribute('onclick')||
       a.closest('[inert],[hidden],[aria-hidden=true]')||!a.getClientRects().length||
       getComputedStyle(a).visibility!=='visible'||seen.has(a.pathname))continue;
    const text=a.innerText.replace(/\s+/g,' ').trim();
    if(!text||text.length>250)continue;
    seen.add(a.pathname);
    rows.push({url:a.origin+a.pathname,text,raw:a.getAttribute('href'),rowHref:a.href,
      shape:[a.parentElement.localName,a.localName,a.classList.contains('topic-link')]});
    if(rows.length===50)break;
  }
  return rows;
}
export function sample(w){
  if(w?.driver!=='webview2'||w.startUrl!==home||w.status!=='recorded'||w.sourceId||w.interrupted||
     w.replaySafety==='unsafe_do_not_replay'||!Array.isArray(w.steps))return;
  const [first,...rest]=w.steps;
  if(first?.kind!=='click'||first.url!==home||first.target?.tag!=='a')return;
  const demo=rest[0]?.url;
  if(!link.test(demo))return;
  const fields=[];
  for(const s of rest){
    if(s.kind!=='extract'||s.url!==demo)break;
    if(s.target?.selectorType!=='xpath'||s.target.unique)return;
    fields.push(s.target);
  }
  const title=fields.find(t=>/^(题目|标题|帖子标题)$/.test(t.label)&&/\/h1\b/i.test(t.selector));
  const body=fields.find(t=>/^(内容|正文|帖子内容)$/.test(t.label));
  if(!title||!body||title===body)return;
  return {id:w.id,name:w.name,demo,title:title.label,body:body.label,
    ignored:rest.length-fields.length,paths:[title.selector,body.selector]};
}
function validate(plan,max=50){
  if(!plan||Object.keys(plan).sort().join(',')!=='direction,limit,row,skipCollected,skipDemo'||
    !['down','up'].includes(plan.direction)||plan.row!=='topic'||typeof plan.skipDemo!=='boolean'||typeof plan.skipCollected!=='boolean'||
    !Number.isInteger(plan.limit)||plan.limit<1||plan.limit>max)throw Error('只接受当前页的主题列表规则，请检查条数和方向。');
}
export function template(s,plan){
  validate(plan);
  const steps=[{kind:'click',target:{text:'按主题链接打开下一条'}},
    {kind:'extract',target:{label:s.title,selectorType:'xpath',selector:titlePath}},
    {kind:'extract',target:{label:s.body,selectorType:'xpath',selector:bodyPath}},
    {kind:'back',target:{text:'后退',url:home}}];
  return {id:randomUUID(),name:'V2EX · 动态采集 '+plan.limit+' 帖 · '+(plan.direction==='down'?'从上往下':'从下往上'),
    format,sourceId:s.id,demo:s.demo,plan,steps,status:'recorded',driver:'webview2',
    startUrl:home,endUrl:home,replaySafety:'requires_confirmation',endedAt:new Date().toISOString()};
}
export function selectRows(rows,plan,demo,completed=[]){
  validate(plan);
  const seen=new Set(plan.skipDemo?[demo]:[]),result=[];
  if(plan.skipCollected)for(const url of completed)seen.add(url);
  for(const r of plan.direction==='up'?[...rows].reverse():rows){
    if(!link.test(r.url)||seen.has(r.url))continue;
    seen.add(r.url);result.push(r);
    if(result.length===plan.limit)break;
  }
  return result;
}
export function expandTopics(wf,rows,completed=[]){
  if(wf.format!==format||wf.startUrl!==home)throw Error('无效的帖子工作流');
  const chosen=selectRows(rows,wf.plan,wf.demo,completed);
  if(!chosen.length)throw Error('当前首页没有未采集的主题，可稍后再试或调整去重设置');
  const steps=chosen.flatMap(r=>[
    {kind:'click',url:home,target:{tag:'a',text:r.text,rowHref:r.rowHref,raw:r.raw,popup:'page',topic:r.url}},
    ...wf.steps.slice(1,3).map(s=>[titlePath,oldTitlePath].includes(s.target.selector)?
      {...s,target:{...s.target,selector:titlePath},url:r.url,topicTitle:r.text}:{...s,url:r.url,topicBody:true}),
    {...wf.steps[3],url:r.url}]);
  return {...wf,steps};
}
export async function topicResults(){
  const groups=new Map();
  for(const row of await listValues()){
    if(!row.runId||!link.test(row.page))continue;
    const key=row.runId+'|'+row.page;
    const pair=groups.get(key)||{runId:row.runId,workflowId:row.workflowId,url:row.page};
    if(/^(题目|标题|帖子标题)$/.test(row.label))pair.title=row.values[0];
    if(/^(内容|正文|帖子内容)$/.test(row.label))pair.content=row.values[0]??'';
    groups.set(key,pair);
  }
  return [...groups.values()].filter(v=>v.title&&v.content!==undefined);
}
export function mountTopics(app,inspect){
  let current;
  app.get('/topics/results',async(q,r)=>{
    r.set('Cache-Control','no-store');
    if(q.query.download)r.attachment('v2ex-topics.json');
    r.json(await topicResults());
  });
  app.post('/topics/:op',async(q,r)=>{
    try{
      const {op}=q.params;
      if(op==='preview'){
        const s=sample(await previousRecording(new URL(home).origin,'webview2',w=>(!q.body.sourceId||w.id===q.body.sourceId)&&!!sample(w)));
        if(!s)throw Error('未找到 V2EX 兼容录制：请从首页打开一篇帖子，保存「题目」和「内容」两个标签。');
        const rows=await inspect(home);
        current={key:randomUUID(),s,rows,completed:(await topicResults()).map(v=>v.url)};
      }
      const {limit,goal='',key}=q.body;
      if(!current||op!=='preview'&&key!==current.key)throw Error('请重新读取首页');
      const {s,rows}=current;
      if(typeof goal!=='string'||goal.length>200)throw Error('要求最多 200 字');
      const local={row:'topic',limit,direction:'down',skipDemo:true,skipCollected:true};
      validate(local);
      const packet={task:format,goal,maximum:limit,recording:['click topic','extract h1','extract topic_content','return list'],
        page:{rows:rows.length,alreadyCollected:rows.filter(r=>current.completed.includes(r.url)).length,scope:'#Main .item_title',firstThree:rows.slice(0,3).map(v=>({tags:v.shape.slice(0,2),topicLink:v.shape[2],path:'/t/{id}',replyAnchor:v.rowHref.includes('#reply')}))},
        rule:local};
      const messages=buildPayload(packet).messages;
      if(op==='preview')return r.json({key:current.key,s,rows:rows.map(({url,text})=>({url,text,done:current.completed.includes(url)})),local,messages});
      if(op==='ai'){
        if(JSON.stringify(messages)!==JSON.stringify(q.body.messages))throw Error('请重新核对发送内容');
        const {data,model}=await analyze(packet);
        validate(data,limit);
        return r.json({plan:data,model});
      }
      if(op!=='save'||q.body.confirm!==true)throw Error('请先确认规则');
      validate(q.body.plan,limit);
      const wf=template(s,q.body.plan);
      expandTopics(wf,rows,current.completed);
      await saveWorkflow(wf);
      event('record','topics.saved','保存动态帖子工作流',{id:wf.id,plan:wf.plan},'ok');
      r.json(wf);
    }catch(e){r.status(400).json({error:e.message})}
  });
}
