import {event as note,traceId} from '../monitor.js';
import { readFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { normalizeWorkflowProposal, runWorkflow } from './replay-core.js';
import { createPlaywrightAdapter } from './playwright-adapter.js';
import { createDiagnostics } from './diagnostics.js';
import { DATA_DIR } from '../store.js';

export const reportRoot = path.join(DATA_DIR, 'workflow-reports');
const example = await readFile(new URL('../../examples/workflow-proposals.json',import.meta.url));
const exampleSource = JSON.parse(example);
const [sample] = normalizeWorkflowProposal(exampleSource);
export const bundled = {
  ...sample, id:'example-homework', status:'model-proposed', bundled:true,
  inputSHA256:createHash('sha256').update(example).digest('hex')
};

export function parseModel(payload) {
  const flows = normalizeWorkflowProposal(payload);
  return flows.map((workflow,i) => ({
    ...workflow, id:randomUUID(), status:'model-proposed', createdAt:new Date().toISOString(),
    description:workflow.purpose, startTitle:'Model-proposed workflow',
    steps:workflow.steps.map(s=>({...s, id:randomUUID(), kind:s.action,
      detail:{source:'model-proposal',expectedOutcome:s.expectedOutcome,evidence:s.evidence,apiEvidence:s.apiEvidence}})),
    proposalDigest:createHash('sha256').update(JSON.stringify(payload.workflows[i])).digest('hex')
  }));
}

// Core owns the context and page. A run only borrows them and removes its own listeners.
export async function executeModel(wf, confirmRisk, getSession, update) {
  const [workflow] = normalizeWorkflowProposal({schemaVersion:'1.0.0',workflows:[wf]});
  if (workflow.replaySafety==='unsafe_do_not_replay') throw new Error('此流程禁止回放');
  if (workflow.replaySafety!=='read_only' && !confirmRisk) throw new Error('需要先明确确认工作流风险');
  const diagnostics = await createDiagnostics(reportRoot);
  const id = path.basename(diagnostics.dir);
  const startedAt = new Date().toISOString();
  const trace=traceId();
  const onEvent = async (type, data={}) => {
    const step=data.index?'第 '+data.index+' 步 · '+data.action:'';
    const names={'login.waiting':'等待人工登录','login.expired':'登录已过期','login.check.completed':'登录检查完成',
      'step.started':step+' · 开始','step.completed':step+' · 验证通过','step.failed':step+' · 失败',
      'locator.resolved':'定位成功 · '+data.locatedBy,'business.response':'业务响应 · '+data.status,
      'navigation.started':'前往起点','navigation.completed':'起点已加载','browser.config':'浏览器配置'};
    if(type==='network.request.failed'||type==='network.response.error'){
      // Include resource errors outside document/XHR/fetch (e.g. cancelled media).
      const url=/^https?:/i.test(data.url)?data.url:String(data.url||'').split(':',1)[0]+':';
      note('network',type,'回放资源异常 · '+(data.failure||data.status),
        {run:id,url,method:data.method,http:data.status,error:data.failure},
        data.failure==='net::ERR_ABORTED'?'warn':'fail',{trace});
    }
    if(names[type]){
      const status=type.endsWith('failed')?'fail':/waiting|expired/.test(type)?'warn':
        type.endsWith('started')?'start':'ok';
      const {target,...rest}=data;
      const safeTarget=target && typeof target==='object'?{tag:target.tag,role:target.role,
        text:['click','assert_visible','assert_text','wait_for'].includes(data.action)?target.text:undefined}:target;
      note('replay',type,names[type],{run:id,...rest,target:safeTarget},status,{trace,durationMs:data.durationMs});
    }
    if (type==='login.waiting') update({phase:'login'});
    if (type==='step.started') update({phase:'running',step:data.index,action:data.action});
    await diagnostics.event(type,data);
  };
  const options = {confirmRisk, onEvent, loginTimeoutMs:Number(process.env.LOGIN_TIMEOUT_MS||600000),
    stepTimeoutMs:Number(process.env.STEP_TIMEOUT_MS||20000)};
  let adapter, report;
  try {
    await onEvent('run.initialized',{id,workflowId:wf.id});
    const session = await getSession(workflow.startUrl);
    adapter = await createPlaywrightAdapter({...session,workflow,onField:async field=>{
      const {saveValues}=await import('../field-values.js');
      await saveValues({...field,workflowId:wf.id,runId:id});
    },diagnostics:{...diagnostics,event:onEvent}});
    await adapter.page.bringToFront();
    report = await runWorkflow(workflow,adapter,options);
    // A stale session can show the home page and expire only on the first business click.
    if (!report.ok && report.steps.length && workflow.replaySafety==='read_only' &&
        await adapter.loginPage().catch(()=>false)) {
      const previous = report;
      await onEvent('login.expired',{step:report.steps.at(-1).index});
      const login = await adapter.ensureHumanLogin(new URL(workflow.startUrl).origin,options.loginTimeoutMs);
      report = await runWorkflow(workflow,adapter,options);
      report.interruptedAttempt = previous;
      report.relogin = login;
    }
  } catch (e) {
    report = {...report,ok:false,error:e.message,stack:e.stack};
  } finally {
    await adapter?.close();
  }
  Object.assign(report,{
    id, type:'workflow',engine:'replay-0.1.4',workflowId:wf.id,name:wf.name,workflow:wf.name,
    startedAt,finishedAt:new Date().toISOString(), totalMs:Date.now()-Date.parse(startedAt),
    startUrl:wf.startUrl,steps:report.steps || [],responses:adapter?.network || [],
    inputSHA256:wf.inputSHA256, proposalDigest:wf.proposalDigest,
    reportUrl:'/workflow-reports/'+id+'/index.html'
  });
  if (!report.ok) {
    await diagnostics.saveFailureArtifacts(adapter?.page,report.steps.at(-1)?.index || 'startup')
      .catch(e=>diagnostics.error('capture.failed',e));
  }
  for (const step of report.steps) step.kind=step.action;
  await diagnostics.saveReport(report);
  await onEvent(report.ok?'run.completed':'run.failed',{ok:report.ok,error:report.error});
  // Return the same redacted data that was written to disk.
  return JSON.parse(await readFile(path.join(diagnostics.dir,'report.json'),'utf8'));
}
