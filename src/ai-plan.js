import {clean,safeStep} from './observations.js';
import {normalizeWorkflowProposal} from './replay/replay-core.js';

export function prepareEvidence(view,recording,goal){
  const steps=[],notes=[],source=recording?.steps || [];
  const startUrl=recording?.startUrl||view.startUrl;
  const origin=new URL(startUrl).origin;
  if(origin!==view.site) throw Error('录制与当前网站不同，请回到对应站点');
  if(recording && !source.length) notes.push('录制没有动作，请重新录制');
  if(source.length>40)notes.push('录制超过 40 个动作，请拆分后生成');
  if(recording && recording.endUrl!==view.startUrl)notes.push('当前页面与录制终点不同，请回到录制结束页');
  if(new URL(startUrl).username||new URL(startUrl).password||/[?&#](token|code|sign|secret|session|password)=/i.test(startUrl))notes.push('起点含敏感参数，不能生成流程');
  for(const [i,s] of source.slice(0,40).entries()){
    const t=s.target||{};
    let action=s.kind;
    if(action==='extract'&&t.selectorType==='xpath'&&t.selector&&t.label&&new URL(s.url).origin===origin){
      // A model only sees the existence of a local extraction step, not selectors or field values.
      steps.push({action,target:{selectorType:'xpath',selector:t.selector,label:t.label,...(t.unique?{unique:true}:{}),...(t.dialogTitle?{dialogTitle:t.dialogTitle}:{})},
        evidence:['behavior-traces.jsonl#'+s.id],sourceIndex:i});
      continue;
    }
    if(action==='navigation'){
      if(!['click','enter'].includes(steps.at(-1)?.action))continue;
      if(new URL(s.url).origin!==origin){notes.push('跨站导航不能自动转为提案');break;}
      action='navigate';
    } else if(!safeStep(s)||new URL(s.url).origin!==origin){
      notes.push('含敏感或跨域动作，仅支持分析，不生成可执行提案');break;
    }
    if(action==='change' && t.tag==='select') action='select';
    if(action==='change' && t.tag==='input')continue; // click / fill already recorded
    if(action==='submit'||/删除|支付|购买|转账|下单|退出登录|注销|delete|pay now|checkout/i.test(t.text||'')){
      notes.push('录制包含提交或高影响动作，不能自动生成可执行提案');break;
    }
    if(!['click','enter','fill','select','navigate','check','uncheck'].includes(action)){
      notes.push('录制动作暂不支持：'+action);break;
    }
    const target=action==='navigate'?{url:s.url}:Object.fromEntries(
      ['selector','role','name','tag','type','placeholder','text','accessibleName','popup']
        .map(k=>[k,t[k]||(k==='accessibleName'?t.ariaLabel:undefined)])
        .filter(([k,v])=>typeof v==='string'&&v.length>0 && !(k==='text' && action!=='click')));
    if(['fill','select'].includes(action) && s.value==null){notes.push('缺失输入，不能生成提案');break;}
    steps.push({action,target,...(['fill','select'].includes(action)?{value:s.value}:{}),
      evidence:['behavior-traces.jsonl#'+s.id],sourceIndex:i});
  }
  const packet={goal:clean(goal,400)||'解释网页功能、已观察的请求，并给出可验证的工作流建议',site:view.site,
    pages:view.views,controls:view.controls,apis:view.apis,
    recording:steps.map((s,i)=>({id:'S'+(i+1),action:s.action,
      ...(s.action==='extract'?{description:'本地取值，不需要推断内容'}:s.action==='navigate'?{destination:'同站路由变化'}:safeStep(source[s.sourceIndex]))})),notes};
  return {packet,steps,startUrl,notes,recordingId:recording?.id};
}

function text(x,max=500){return typeof x==='string'?clean(x,max):''}
export function validateOutput(input,raw){
  const {packet,steps,startUrl,recordingId,notes}=input;
  if(!text(raw?.summary)) throw Error('模型响应缺少分析摘要，请重试');
  const items=(key,list)=>list.map(item=>{
    const result=Array.isArray(raw[key])?raw[key].find(x=>x?.id===item.id):null;
    return {...item,purpose:text(result?.purpose)||'模型未解释',confidence:['高','中','低'].includes(result?.confidence)?result.confidence:'未知',
      reason:text(result?.reason)};
  });
  const analysis={summary:text(raw.summary,1200),pages:items('pages',packet.pages),apis:items('apis',packet.apis),
    guidance:Array.isArray(raw.guidance)?raw.guidance.slice(0,8).map(x=>text(x)).filter(Boolean):[]};
  const plan=raw.workflow;
  const issues=[...notes];
  if(!plan || !Array.isArray(plan.steps) || plan.steps.length!==steps.length ||
    steps.some((s,i)=>plan.steps[i]?.id!=='S'+(i+1)||!text(plan.steps[i]?.expectedOutcome)))
    issues.push('模型没有按顺序覆盖录制动作，未生成可执行流程');
  const checks=Array.isArray(plan?.checks)?[...new Set(plan.checks)].slice(0,3):[];
  const controls=checks.map(id=>packet.controls.find(c=>c.id===id));
  if(!checks.length||controls.some(x=>!x))issues.push('没有可核验的终点控件，请确认页面加载完毕再分析');
  if(issues.length)return {analysis,issues};
  return {analysis,proposal:compileProposal(input,plan,controls),issues:[]};
}

export function localProposal(input,check){
  const selected=input.packet.controls.find(c=>c.id===check);
  if(!selected||input.notes.length)throw Error('请确认录制完整，并选择已观察的终点控件');
  const name='本地录制检查 · '+selected.text;
  const steps=input.steps.map(s=>({expectedOutcome:'按原录制执行 '+s.action}));
  return compileProposal(input,{name,purpose:'不调用模型，核对终点内容',steps},[selected]);
}

function compileProposal(input,plan,controls){
  const {steps,startUrl,recordingId}=input;
  // Only bind actions from the original local recording. The LLM cannot supply URLs, code, selectors or form inputs.
  const actions=steps.map(({sourceIndex,...s},i)=>({...s,expectedOutcome:text(plan.steps[i].expectedOutcome)}));
  for(const c of controls) actions.push({action:'assert_visible',target:{text:c.text},expectedOutcome:'页面显示「'+c.text+'」',evidence:['controls#'+c.id]});
  const proposal={schemaVersion:'1.0.0',workflows:[{name:text(plan.name,100)||'页面检查',
    purpose:text(plan.purpose),startUrl,steps:actions,
    replaySafety:steps.length?'requires_confirmation':'read_only',
    evidence:recordingId?['workflows.jsonl#'+recordingId]:['current-page'],unknowns:[]}]};
  normalizeWorkflowProposal(proposal);
  return proposal;
}
