import {randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {DATA_DIR,matchingRecordings,readJsonl} from './store.js';
import {inspectDOM} from './adaptive-dom.js';
import {event,cleanLog} from './monitor.js';
import {analyze,configuration} from './deepseek.js';
import {readField} from './field-values.js';
import {adaptiveHost,compatibleStatus} from './webview.js';
import {checkPage} from './verification.js';
import {checkCount} from './post-count.js';
import {popupDom} from './popup.js';

const dir=path.join(DATA_DIR,'adaptive');
const file=id=>path.join(dir,id+'.json');
let busy=false,cancelled=false,live={};
export const adaptiveBusy=()=>busy;
const now=()=>new Date().toISOString();
const assertRun=()=>{if(cancelled)throw Error('已暂停，保留当前条目和取值进度')};
function uri(url){
  try{
    const u=new URL(url);
    if(!/^https?:$/.test(u.protocol)||u.username||u.password||/token|secret|password|logout|delete|signout|[?&](?:key|auth|session|sign)=/i.test(u.href))return '';
    if(/^#(?:reply|comment|post|fragment|section)?[-_]?\d*$/i.test(u.hash))u.hash='';
    return u.href;
  }catch{return ''}
}
export function demo(w){
  if(w.status!=='recorded'||w.sourceId||w.interrupted||w.replaySafety==='unsafe_do_not_replay'||!uri(w.startUrl))return;
  const start=uri(w.startUrl),a=w.steps.findIndex(s=>s.kind==='click'&&s.target?.tag==='a'&&uri(s.url)===start);
  if(a<0||w.steps.slice(0,a).some(s=>s.kind!=='navigation'))return;
  const fields=[];
  let example;
  for(const step of w.steps.slice(a+1)){
    if(step.kind==='navigation')continue;
    if(step.kind!=='extract'||step.target?.selectorType!=='xpath'||step.target.unique)break;
    const url=uri(step.url);
    if(!url||url===start||new URL(url).origin!==new URL(start).origin||example&&example!==url)return;
    example=url;
    const {label,selector}=step.target;
    if(!label||!selector||/password|token|secret|密码|密钥|凭据|验证码/i.test(label+selector))return;
    fields.push({id:'F'+(fields.length+1),label,paths:[selector]});
  }
  if(!fields.length||fields.length>8||new Set(fields.map(f=>f.label)).size!==fields.length)return;
  return {id:w.id,name:w.name,start,example,fields,at:w.endedAt,driver:w.driver||'playwright',
    selector:String(w.steps[a].target.selector||'').replace(/:nth-of-type\(\d+\)/g,'').slice(-260)};
}
const sources=async()=> (await matchingRecordings(null,'all',v=>!!demo(v))).map(demo);
async function persist(job){
  await fs.mkdir(dir,{recursive:true});
  job.updated=now();
  const tmp=file(job.id)+'.tmp';
  await fs.writeFile(tmp,JSON.stringify(job),{mode:0o600});
  await fs.rename(tmp,file(job.id));
}
async function jobs(){
  const entries=await fs.readdir(dir).catch(()=>[]);
  const result=[];
  for(const n of entries.filter(n=>/^[a-f0-9-]{36}\.json$/.test(n))){
    const job=JSON.parse(await fs.readFile(path.join(dir,n),'utf8'));
    result.push(job);
  }
  return result.sort((a,b)=>b.updated.localeCompare(a.updated));
}
function summary(j){
  const {id,source,status,goal,limit,records,queue,updated,error,rule,logs,legacy,prior}=j;
  return {id,source:source.name,sourceId:source.id,start:source.start,status,goal,updated,error,rule,logs,legacy,limit,
    saved:records.length,group:j.group,prior,remaining:queue.length,next:queue[0]?.url,fields:source.fields.map(f=>f.label)};
}
// Recover old runs from their actual workflow ID and committed tag pairs.
// Old releases saved the failing URL but did not persist the unvisited tail.
async function legacyRuns(refs,existing){
  const root=path.join(DATA_DIR,'sessions'),result=[];
  for(const entry of await fs.readdir(root,{withFileTypes:true})){
    if(!entry.isDirectory())continue;
    const read=n=>readJsonl(path.join(root,entry.name,n+'.jsonl'));
    const candidates=(await read('workflows')).filter(w=>w.agent&&refs.some(s=>s.id===w.sourceId));
    if(!candidates.length)continue;
    for(const run of await read('workflow-replays')){
      const w=candidates.find(c=>c.id===run.workflowId);
      if(!w||run.ok||existing.some(j=>j.legacy===run.id))continue;
      const source=refs.find(s=>s.id===w.sourceId);
      const tags=await read('tag-values'),pairs=new Map();
      for(const t of tags.filter(t=>t.runId===run.id)){
        const fields=pairs.get(t.page)||{};
        fields[t.label]=t.values.join('\n');pairs.set(t.page,fields);
      }
      const records=[...pairs].filter(([,f])=>Object.keys(f).length>=2).map(([url,values])=>({url,values,legacy:true,
        notRecorded:source.fields.map(f=>f.label).filter(l=>!Object.hasOwn(values,l))}));
      const last=run.steps.filter(s=>s.ok).length;
      const next=uri(tags.findLast(t=>t.runId===run.id)?.page);
      if(!records.length||records.length>=w.plan.limit)continue;
      let failed='';
      for(const f of await fs.readdir(path.join(DATA_DIR,'monitor')).catch(()=>[])){
        if(!/^[\dTZ-]+[a-f0-9]+\.jsonl$/.test(f))continue;
        const logs=await readJsonl(path.join(DATA_DIR,'monitor',f));
        const row=logs.findLast(e=>e.trace===run.id&&e.type==='compat.step'&&e.detail.step===last);
        if(row){failed=uri(row.detail.url);break}
      }
      result.push({legacy:run.id,limit:w.plan.limit,source,records,error:run.error,
        failed:failed&&failed!==source.start&&failed!==next&&new URL(failed).origin===new URL(source.start).origin?failed:'',
        exclude:tags.filter(t=>t.runId).map(t=>t.page),endedAt:run.finishedAt});
    }
  }
  return result.sort((a,b)=>b.endedAt.localeCompare(a.endedAt));
}
const state=(message,patch={})=>{live={...live,...patch,message}};
async function browser(engine,s){
  let h;
  if(s.driver==='webview2'){
    if(engine.getBrowserInfo())throw Error('请关闭普通受控窗口再运行兼容录制');
    h=await adaptiveHost(s.start,msg=>state(msg));
  }else{
    if(compatibleStatus())throw Error('请关闭兼容窗口再运行普通录制');
    if(!engine.getBrowserInfo())await engine.launchBrowser(null,false,s.start);
    const page=await engine.controlledPage().context().newPage();
    h={open:url=>page.goto(url,{waitUntil:'domcontentloaded'}),back:()=>page.goBack({waitUntil:'domcontentloaded'}),
      eval:(fn,arg)=>page.evaluate(fn,arg),gate:()=>checkPage(page,msg=>state(msg)),show:async()=>{},
      release:()=>page.close().catch(()=>{})};
  }
  const ready=async url=>{
    for(let i=0;i<90;i++){
      assertRun();
      const info=await h.eval(()=>({url:location.href,state:document.readyState})).catch(()=>null);
      if(info?.state==='complete'){
        await h.gate();assertRun();
        if(uri(info.url)===url)return;
        if(/\/(login|signin|passport)(\/|$)/i.test(new URL(info.url).pathname))throw Error('请手动登录后从断点继续');
      }
      await delay(240);
    }
    throw Error('页面未到达指定地址，已保留断点');
  };
  h.ready=ready;
  h.visit=async url=>{
    if(!uri(url)||new URL(url).origin!==new URL(s.start).origin)throw Error('仅允许示范站点的已确认地址');
    assertRun();await h.open(url);await ready(url);
  };
  return h;
}
function shapes(rows){
  return rows.map((r,i)=>({id:'G'+(i+1),shape:r.shape,route:r.structure,recordedLinkPresent:r.exampleHit,
    similarRoute:r.routeMatch,count:r.items.length,titleLengths:r.items.slice(0,5).map(v=>v.text.length)}));
}
function fieldSummary(source,stats){
  return source.fields.map((f,i)=>({field:f.id,label:f.label,selectors:stats[i].stats.map(x=>({...x,
    path:x.path.replace(/(['"])([^'"]{1,240})\1/g,(_,quote,val)=>/^[a-zA-Z _-]{1,36}$/.test(val)?quote+val+quote:'"…"')}))}));
}
export function validateFixes(fixes,fields){
  if(!Array.isArray(fixes)||fixes.length!==fields.length)throw Error('模型必须逐一覆盖所有录制字段');
  return fields.map(f=>{
    const x=fixes.find(v=>v?.field===f.id);
    if(!x||Object.keys(x).sort().join()!=='field,mode,selector'||!['one','all','optional'].includes(x.mode)||
      !/^S[1-9]\d?$/.test(x.selector)||!f.paths[+x.selector.slice(1)-1])throw Error('未认可的字段规则：'+f.label);
    return {field:x.field,selector:x.selector,mode:x.mode};
  });
}
export function validatePlan(p,rows,fields){
  if(!p||Object.keys(p).sort().join()!=='fields,group,more,order'||!/^G[1-9]\d?$/.test(p.group)||
    !rows[+p.group.slice(1)-1]||!['down','up'].includes(p.order)||!['stop','scroll'].includes(p.more))throw Error('模型未选出合法列表，不执行');
  return {...p,fields:validateFixes(p.fields,fields)};
}
async function ask(j,packet){
  assertRun();state(packet.task==='adaptive-repair'?'正在请求 DeepSeek 诊断当前失败字段':'正在请求 DeepSeek 判断行结构和取值策略');
  const reply=await analyze(cleanLog(packet));
  j.logs.push({type:packet.task,at:now(),model:reply.model,raw:reply.raw,log:reply.log});
  return reply.data;
}
function addRows(j,pool,skip){
  const seen=new Set([...skip,...j.records.map(v=>v.url),...j.queue.map(v=>v.url),j.source.example]);
  for(const row of j.rule.order==='up'?[...pool.items].reverse():pool.items){
    if(j.records.length+j.queue.length>=j.limit)break;
    if(uri(row.url)!==row.url||seen.has(row.url)||new URL(row.url).origin!==new URL(j.source.start).origin)continue;
    seen.add(row.url);j.queue.push(row);
  }
}
async function plan(h,j,skip){
  const s=j.source;
  state('读取列表与示范详情的真实结构');
  await h.visit(s.start);
  const rows=await h.eval(inspectDOM,{mode:'list',example:s.example});
  if(!rows.length)throw Error('未发现可验证的重复同站详情链接，未猜测点击');
  await h.visit(s.example);
  const stats=await h.eval(inspectDOM,{mode:'fields',fields:s.fields});
  s.fields.forEach((f,i)=>{
    f.paths=stats[i].paths;f.frozen=true;
    const base=stats[i].stats[0].examples[0];
    const pos=stats[i].stats.findIndex((v,k)=>k>0&&v.examples[0]?.parent===base?.node&&v.examples[0]?.length===base?.length&&base?.length>0);
    if(pos>0)f.childIndex=pos;
  });
  const output=await ask(j,{task:'adaptive-plan',goal:j.goal,maximum:j.limit,recording:{action:'open → extract each field → return',link:s.selector},
    groups:shapes(rows),fields:fieldSummary(s,stats),previous:j.legacy?'旧任务因多个正文片段中断，请保留全部录制字段并合并同一正文的补充片段':undefined});
  j.rule=validatePlan(output,rows,s.fields);
  const pool=rows[+j.rule.group.slice(1)-1];
  j.key=pool.key;j.group=shapes(rows).find(v=>v.id===output.group);
  addRows(j,pool,skip);
  if(j.rule.more==='scroll'&&j.records.length+j.queue.length<j.limit){
    await h.visit(s.start);
    for(let i=0;i<8&&j.records.length+j.queue.length<j.limit;i++){
      assertRun();await h.gate();
      await h.eval(inspectDOM,{mode:'scroll'});await delay(1200);
      const next=(await h.eval(inspectDOM,{mode:'list',example:s.example})).find(v=>v.key===j.key);
      if(next)addRows(j,next,skip);
    }
  }
  if(!j.queue.length)throw Error('当前可用列表没有新条目；未重复执行');
  j.status='ready';await persist(j);
}


async function readItem(h,j,row){
  const s=j.source;
  const page={url:()=>row.url,waitForTimeout:delay,evaluate:async(fn,arg)=>{
    const at=uri(await h.eval(()=>location.href));
    if(at!==row.url)throw Error('读取前记录地址改变，停止');
    return h.eval(fn,arg);
  }};
  const stats=await h.eval(inspectDOM,{mode:'fields',fields:s.fields});
  const corrections={};
  const evaluate=async (f,i,r)=>{
    const idx=Number(r.selector.slice(1))-1;
    const chosen=stats[i].stats[idx];
    if(chosen.count>1&&row.legacy&&!corrections[f.id]&&!row.fix?.[f.id]&&j.legacy)
      throw Error('旧回放在当前详情遇到多个匹配，需确认是否同一字段的补充片段');
    if(r.mode!=='all'&&chosen.count>1)throw Error('匹配到多个元素');
    if(!chosen.count){
      if(r.mode==='one')throw Error('未匹配必需元素');
      return '';
    }
    if(idx===0&&f.childIndex&&stats[i].stats[f.childIndex]?.count===0)
      throw Error('原位置仍存在，但示范的内容容器已缺失，需核对是否为空');
    if(chosen.examples.every(v=>v.length===0)&&r.mode!=='one')return '';
    if(r.mode!=='all'&&stats[i].stats.some(x=>x.count>1&&x.examples.some(v=>v.parent===chosen.examples[0]?.node)&&
        x.path.includes('contains(')&&x.examples.some(v=>v.parent!==chosen.examples[0]?.node))&&!corrections[f.id])
      throw Error('单节点可能漏掉同类补充片段');
    const values=await readField(page,{selector:f.paths[idx],label:f.label},2000,{textLimit:150000,maskSecrets:true,gate:()=>h.gate()});
    if(r.mode!=='all'&&values.length!==1)throw Error('字段不唯一');
    if(/^(标题|题目|title|帖子标题)$/i.test(f.label)&&row.text&&r.mode==='one'&&
       !row.text.endsWith('...')&&!row.text.endsWith('…')&&values[0].replace(/\s+/g,' ').trim()!==row.text)
      throw Error('列表标题与详情标题不一致');
    if(values.some(v=>v.includes('[已遮盖]')))event('replay','adaptive.mask','疑似凭据片段已在浏览器内遮盖',{field:f.id,index:j.records.length+1},'warn');
    return values.join('\n\n');
  };
  row.values??={};
  const failed=[];
  for(const [i,f] of s.fields.entries()){
    assertRun();
    if(Object.hasOwn(row.values,f.label))continue;
    try{
      row.values[f.label]=await evaluate(f,i,row.fix?.[f.id]||j.rule.fields[i]);
      await persist(j);
    }catch(e){
      if(/凭据|地址改变|敏感|已关闭|验证|登录|暂停|过长|表单/.test(e.message))throw e;
      failed.push({field:f.id,reason:e.message.slice(0,65)});
    }
  }
  if(failed.length){
    const broken=s.fields.filter(f=>failed.some(v=>v.field===f.id));
    if(!configuration().configured)throw Error('此项需要模型修复，请先在此控制台启用 DeepSeek 再继续');
    if(row.repairTried)throw Error('本条自动修复未通过，请在控制台检查后再继续');
    row.repairTried=true;await persist(j);
    const packet={task:'adaptive-repair',index:j.records.length+1,failed,previous:j.rule.fields,
      fields:fieldSummary(s,stats).filter(x=>broken.some(f=>x.field===f.id))};
    event('model','adaptive.failed','当前字段读取失败，提交结构诊断',{job:j.id,failed,index:packet.index},'warn');
    const data=await ask(j,packet);
    if(Object.keys(data).join()!=='fixes')throw Error('模型未能安全修复，断点已保存');
    const fixes=validateFixes(data.fixes,broken);
    row.fix??={};
    for(const x of fixes)row.fix[x.field]=corrections[x.field]=x;
    await persist(j);
    for(const f of broken){
      const index=s.fields.indexOf(f);
      row.values[f.label]=await evaluate(f,index,row.fix[f.id]);
      await persist(j);
    }
    event('model','adaptive.repaired','仅重读当前失败字段，修复成功',{job:j.id,index:packet.index,fixes},'ok');
  }
  if(!Object.values(row.values).some(Boolean))throw Error('本条所有字段均为空，未计入完成数');
  if(uri(await h.eval(()=>location.href))!==row.url)throw Error('记录地址已改变，未提交');
}
async function run(h,j){
  const start=j.source.start;
  let atList=false;
  const already=new Set((await jobs()).filter(x=>x.source.id===j.source.id&&x.id!==j.id).flatMap(x=>x.records.map(v=>v.url)));
  j.queue=j.queue.filter(v=>!already.has(v.url)&&!j.records.some(k=>k.url===v.url));
  if(j.records.length+j.queue.length<j.limit){
    await h.visit(start);atList=true;
    const pool=(await h.eval(inspectDOM,{mode:'list',example:j.source.example})).find(v=>v.key===j.key);
    if(pool){
      const old=j.queue.length;
      addRows(j,pool,new Set([...already,...(j.exclude||[])]));
      event('replay','adaptive.refill','保留原断点，按同一结构补充队尾',{job:j.id,added:j.queue.length-old});
    }
  }
  j.status='running';delete j.error;await persist(j);
  while(j.queue.length&&j.records.length<j.limit){
    const row=j.queue[0],n=j.records.length+1;
    assertRun();
    const msg='第 '+n+' / '+j.limit+' 条 · 已保存 '+(n-1)+' 条';
    state(msg,{id:j.id,index:n,saved:n-1,url:row.url});
    await h.show(msg);
    if(n>j.prior+1)await delay(2600);
    assertRun();
    let clicked=false;
    if(!row.entered&&!row.legacy){
      if(!atList)await h.visit(start);
      await h.gate();
      for(let k=0;k<50;k++){
        assertRun();
        const popup=await h.eval(popupDom,[]);
        const result=popup.popup!=='page'||popup.moving?{state:'blocked'}:await h.eval(inspectDOM,{mode:'click',example:j.source.example,choice:{key:j.key,url:row.url}});
        if(result.state==='clicked'){clicked=true;break}
        if(result.state==='missing'||result.state==='separate')break;
        if(result.state!=='blocked')throw Error('同一行链接不唯一，保留当前位置');
        state('弹窗遮挡，等待人工处理后重新定位');await delay(500);
        if(k===49)throw Error('弹窗仍遮挡，已暂停');
      }
    }
    row.entered=true;await persist(j);
    if(clicked)await h.ready(row.url);
    else await h.visit(row.url);
    await h.gate();await delay(400);
    event('replay','adaptive.detail','核对详情地址',{job:j.id,index:n,url:row.url,method:clicked?'click':'saved-link'});
    await readItem(h,j,row);
    assertRun();
    j.records.push({url:row.url,values:row.values,at:now(),repaired:!!row.fix});
    j.queue.shift();
    await persist(j);
    state('已保存 '+n+' / '+j.limit+' 条',{saved:n});
    event('replay','adaptive.commit','逐条存盘 · '+n+'/'+j.limit,{job:j.id,url:row.url,fields:Object.keys(row.values),saved:n},'ok');
    atList=false;
    if(clicked){
      try{await h.back();await h.ready(start);atList=true}
      catch(e){if(cancelled)throw e;event('replay','adaptive.back','返回失败，下一条从列表恢复，不重复读取',{index:n},'warn')}
    }
  }
  j.status=j.records.length===j.limit?'complete':'exhausted';
  await persist(j);
}
export function mountAdaptive(app,engine){
  app.get('/adaptive/state',async(_q,r)=>{
    try{
      const all=await jobs(),refs=await sources();
      const old=await legacyRuns(refs,all);
      r.set('Cache-Control','no-store').json({sources:refs.map(s=>({id:s.id,name:s.name,at:s.at,start:s.start,
        example:s.example,driver:s.driver,labels:s.fields.map(f=>f.label)})),jobs:all.map(summary),
        legacy:old.map(v=>({id:v.legacy,sourceId:v.source.id,failed:v.failed,saved:v.records.length,limit:v.limit,error:v.error})),busy,live});
    }catch(e){r.status(400).json({error:e.message})}
  });
  app.get('/adaptive/progress',(_q,r)=>r.json({busy,...live}));
  app.get('/adaptive/results/:id',async(q,r)=>{
    const j=(await jobs()).find(v=>v.id===q.params.id);
    if(!j)return r.sendStatus(404);
    r.set('Cache-Control','no-store');
    if(q.query.download)r.attachment('records-'+j.id+'.json');
    r.json({summary:summary(j),records:j.records});
  });
  app.post('/adaptive/pause',(_q,r)=>{cancelled=true;r.json({stopping:true})});
  app.post('/adaptive/:mode',async(q,r)=>{
    if(busy)return r.status(409).json({error:'已有列表任务运行中'});
    busy=true;cancelled=false;live={};
    let h,j;
    try{
      const {mode}=q.params,{id,sourceId,goal,limit,legacy,confirm}=q.body;
      if(!confirm||!['plan','run'].includes(mode))throw Error('请先确认任务');
      if(mode==='plan'&&!configuration().configured)throw Error('请在此控制台启用 DeepSeek');
      const status=await engine.dashboardState();
      if(engine.getReplayState().active||status.recording||status.explore?.running||compatibleStatus()?.busy||compatibleStatus()?.recording)
        throw Error('请先结束当前录制、探索或回放');
      const all=await jobs();
      if(mode==='plan'){
        const refs=await sources();
        const source=refs.find(v=>v.id===sourceId);
        if(!source)throw Error('请勾选参考录制');
        if(typeof goal!=='string'||goal.length>260||!goal.trim()||/token=|sk-|password|密钥|密码|cookie/i.test(goal))throw Error('请填写非敏感目标');
        checkCount(goal,limit);
        const old=legacy&&(await legacyRuns(refs,all)).find(v=>v.legacy===legacy&&v.source.id===sourceId);
        if(legacy&&(!old||limit!==old.limit))throw Error('恢复任务与原录制或目标数量不匹配');
        const skip=new Set([...(old?.exclude||[]),...all.filter(x=>x.source.id===sourceId).flatMap(x=>x.records.map(v=>v.url))]);
        j={id:randomUUID(),source,goal,limit,exclude:old?.exclude||[],legacy:old?.legacy,prior:old?.records.length||0,records:old?.records||[],queue:[],logs:[]};
        if(old?.failed&&!skip.has(old.failed))j.queue.push({url:old.failed,legacy:true});
        h=await browser(engine,source);
        await plan(h,j,skip);
        event('model','adaptive.planned','模型已选择列表和字段策略',{job:j.id,sourceId,rule:j.rule,group:j.group,queued:j.queue.length,prior:j.prior},'ok');
      }else{
        j=all.find(x=>x.id===id);
        if(!j||j.records.length>=j.limit)throw Error('任务已结束或不存在');
        if(j.legacy&&!j.exclude)j.exclude=(await legacyRuns([j.source],[])).find(v=>v.legacy===j.legacy)?.exclude||[];
        if(j.queue[0]?.repairTried)j.queue[0].repairTried=false;
        h=await browser(engine,j.source);
        await run(h,j);
      }
      r.json({...summary(j),group:j.group,preview:j.queue.slice(0,8).map(x=>({url:x.url,text:x.text}))});
    }catch(e){
      if(j?.rule&&j.status){
        j.status='paused';j.error=e.message;
        await persist(j);
      }
      event('replay','adaptive.pause','已停止，保留上一次完整写入',{job:j?.id,error:e.message},'warn');
      r.status(400).json({error:e.message,id:j?.id,logs:j?.logs});
    }finally{
      await h?.release('列表任务 · '+(j?.status==='complete'?'完成':'已停止')+' · 请查看控制台').catch(()=>{});
      busy=false;live={};
    }
  });
}

