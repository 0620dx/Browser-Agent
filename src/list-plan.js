import {randomUUID} from 'node:crypto';
import {listWorkflows,saveWorkflow} from './store.js';
import {analyze,buildPayload} from './deepseek.js';
import {fieldTarget} from './field-values.js';
import {event} from './monitor.js';

const help='请在列表页重新录制：点一条同站详情链接 → 可选保存 XPath 标签 → 工具栏后退 → 停止保存。仅支持同列、不同路径的普通链接。';
function simple(url,origin){
  const u=new URL(url);
  if(!/^https?:$/.test(u.protocol)||u.origin!==origin||u.search||u.hash||u.username||u.password)throw Error(help);
  return u.href;
}
export function example(w){
  if(!w||w.status!=='recorded'||w.interrupted||w.replaySafety==='unsafe_do_not_replay')throw Error(help);
  const origin=new URL(w.startUrl).origin,start=simple(w.startUrl,origin);
  const [click,...tail]=w.steps.filter(s=>s.kind!=='navigation');
  const hint=click?.target?.list;
  if(click?.kind!=='click'||click.sensitive||click.url!==start||!Array.isArray(hint?.items)||hint.items.length>10)throw Error(help);
  const done=tail.at(-1)?.kind==='back'?tail.pop():null;
  if(done?(done.url!==hint.example||done.target.url!==start||w.endUrl!==start):w.endUrl!==hint.example)throw Error(help);
  const fields=tail.map((s,i)=>{
    if(s.kind!=='extract'||s.url!==hint.example||s.target.selectorType!=='xpath'||s.target.unique)throw Error(help);
    return {id:'F'+(i+1),target:fieldTarget(s.target.selector,s.target.label)};
  });
  if(fields.length>8)throw Error('每条最多 8 个标签');
  const rows=[],seen=new Set();
  for(const item of hint.items){
    const href=simple(item.href,origin),{raw,text}=item;
    if(typeof raw!=='string'||typeof text!=='string'||!text||text.length>100||raw.length>240||
       /[\x00-\x1f]/.test(raw)||new URL(raw,start).href!==href||href===start||seen.has(href)||
       /logout|signout|delete|remove|unsubscribe|token|退出|删除|付款|购买|取消订阅/i.test(decodeURIComponent(href)+' '+text))continue;
    seen.add(href);rows.push({id:'R'+(rows.length+1),href,raw,text});
  }
  const demo=rows.find(r=>r.href===hint.example);
  if(rows.length<2||!demo)throw Error(help);
  return {start,fields,rows,demo:demo.id,row:['li','tr','article','div'].includes(hint.row)?hint.row:'row'};
}
export function compile(w,x,plan,limit){
  const pick=(ids,choices)=>{
    if(!Array.isArray(ids)||new Set(ids).size!==ids.length)throw Error('步骤编号重复或类型不正确');
    return ids.map(id=>{
      const v=choices.find(a=>a.id===id);
      if(!v)throw Error('计划包含未录制的编号');
      return v;
    });
  };
  if(!plan||Object.keys(plan).sort().join(',')!=='fields,items'||!Number.isInteger(limit)||limit<1||limit>10)throw Error('计划只能包含 items 和 fields');
  const rows=pick(plan.items,x.rows),fields=pick(plan.fields,x.fields);
  if(!rows.length||rows.length>limit||x.fields.length&&!fields.length)throw Error('请检查条数上限和标签选择');
  const steps=[];
  for(const r of rows){
    steps.push({kind:'click',url:x.start,target:{tag:'a',raw:r.raw,rowHref:r.href,text:r.text,popup:'page'}});
    for(const f of fields)steps.push({kind:'extract',url:r.href,target:f.target});
    steps.push({kind:'back',url:r.href,target:{url:x.start,text:'后退'}});
  }
  return {id:randomUUID(),name:'列表 · '+rows.length+' 条 · '+w.name,status:'recorded',driver:w.driver,
    sourceId:w.id,format:'list-v1',plan,startUrl:x.start,endUrl:x.start,endedAt:new Date().toISOString(),replaySafety:'requires_confirmation',steps};
}
const short=s=>s.replace(/https?:\/\/\S+|\S+@\S+|\d{6,}|[\w-]{24,}/gi,'…').slice(0,64);
export function mountLists(app){
  app.post('/lists/:mode',async(q,r)=>{
    try{
      const {id,limit,goal,titles,plan}=q.body;
      const w=(await listWorkflows()).find(w=>w.id===id),x=example(w);
      if(!Number.isInteger(limit)||limit<1||limit>10||typeof goal!=='string'||goal.length>300)throw Error('请填写 1–10 条及 300 字以内的要求');
      const fields=x.fields.map(f=>f.id);
      const packet={task:'list-v1',goal,limit,row:x.row,
        recording:[{click:x.demo},...fields.map(extract=>({extract})),{back:'list'}],
        rows:x.rows.map(v=>({id:v.id,title:titles===true?short(v.text):undefined})),
        fields:x.fields.map(v=>({id:v.id,label:titles===true?short(v.target.label):undefined}))};
      const messages=buildPayload(packet).messages;
      if(q.params.mode==='preview')return r.json({messages,rows:x.rows,fields:x.fields,
        plan:{items:x.rows.slice(0,limit).map(v=>v.id),fields}});
      if(q.params.mode==='ai'){
        if(JSON.stringify(q.body.messages)!==JSON.stringify(messages))throw Error('请求已改变，请重新预览');
        event('model','list.request','发送列表编排请求',{messages});
        const {data,model}=await analyze(packet);
        compile(w,x,data,limit);
        event('model','list.response','列表草案已校验，等待确认',{model,plan:data},'ok');
        return r.json({plan:data,model});
      }
      const flow=compile(w,x,plan,limit);
      if(q.params.mode==='check')return r.json(flow);
      if(q.params.mode!=='save'||q.body.confirm!==true)throw Error('请确认后再保存');
      await saveWorkflow(flow);
      event('record','list.saved','已保存列表工作流',{id:flow.id,steps:flow.steps.length},'ok');
      r.json(flow);
    }catch(e){r.status(400).json({error:e.message})}
  });
}
