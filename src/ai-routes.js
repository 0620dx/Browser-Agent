import {event} from './monitor.js';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {configure,configuration,buildPayload,analyze} from './deepseek.js';
import {prepareEvidence,validateOutput,localProposal} from './ai-plan.js';
import {listWorkflows,SESSION_DIR} from './store.js';
import {evidenceView,importWorkflowProposals} from './engine.js';

export function mountAI(app){
  let preview, latest;
  const route=fn=>async(req,res)=>{
    res.set('Cache-Control','no-store');
    try{res.json(await fn(req.body||{}))}
    catch(e){res.status(400).json({error:e.message?.slice(0,300)||'模型处理失败'})}
  };
  app.get('/ai/status',route(configuration));
  app.post('/ai/config',route(configure));
  app.post('/ai/preview',route(async({recordingId,goal})=>{
    const view=await evidenceView();
    const selected=recordingId && (await listWorkflows()).find(w=>w.id===recordingId&&w.status==='recorded');
    if(recordingId&&!selected)throw Error('找不到录制，请刷新页面');
    const input=prepareEvidence(view,selected,goal);
    preview={id:randomUUID(),input,at:Date.now(),url:view.startUrl};
    event('model','model.preview','请求预览 · 尚未发送',{id:preview.id,recordingId,body:buildPayload(input.packet)});
    return {id:preview.id,evidence:input.packet};
  }));
  app.post('/ai/analyze',route(async({id,confirmed})=>{
    const active=preview;
    if(confirmed!==true||!active||active.id!==id||Date.now()-active.at>900000)throw Error('请重新预览并确认发送');
    if((await evidenceView()).startUrl!==active.url)throw Error('浏览器已切换页面，请重新预览');
    const result=await analyze(active.input.packet);
    const output=validateOutput(active.input,result.data);
    const record={...output,id:randomUUID(),model:result.model,usage:result.usage,at:new Date().toISOString(),site:active.input.packet.site};
    const {proposal,...metadata}=record;
    await writeFile(path.join(SESSION_DIR,'deepseek-'+record.id+'.json'),JSON.stringify(metadata,null,2));
    event('model','model.validated','工作流提案校验',{id:record.id,preview:active.id,model:record.model,
      issues:record.issues,accepted:!!proposal,steps:proposal?.workflows?.[0]?.steps?.map(s=>({action:s.action,expectedOutcome:s.expectedOutcome}))},proposal?'ok':'warn');
    latest=record;
    return record;
  }));
  app.post('/ai/local',route(async({id,check})=>{
    const active=preview;
    if(!active || active.id!==id || Date.now()-active.at>900000 || (await evidenceView()).startUrl!==active.url)
      throw Error('页面或摘要已改变，请重新预览');
    return importWorkflowProposals(localProposal(active.input,check));
  }));
  app.post('/ai/import',route(async({id})=>{
    if(!latest?.proposal||latest.id!==id)throw Error('没有可导入的提案');
    if(latest.imported)throw Error('已导入，请切换到工作流回放');
    const record=latest;
    record.imported=true;
    try{return await importWorkflowProposals(record.proposal)}
    catch(e){record.imported=false; throw e}
  }));
}
