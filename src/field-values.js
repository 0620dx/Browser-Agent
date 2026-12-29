import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {SESSION_DIR,appendJsonl,readJsonl} from './store.js';
import {event} from './monitor.js';

const file=path.join(SESSION_DIR,'tag-values.jsonl');
export const listValues=()=>readJsonl(file);
export function fieldTarget(selector,label){
  selector=String(selector??'').trim().replace(/^xpath=/i,'');
  label=String(label??'').trim();
  if(!label||label.length>60||/[\x00-\x1f]/.test(label))throw Error('请输入 1–60 个字符的标签名');
  if(!selector||selector.length>2048)throw Error('请输入 XPath（最长 2048 个字符）');
  return {selectorType:'xpath',selector,label};
}
// A portal is dynamically appended to <body>. Only its outer div ordinal may
// float. Keep all child ordinals (including button[1] vs button[2]) intact.
const portal=/^\/html(?:\[1\])?\/body(?:\[1\])?\/div\[(\d+)\]((?:\/[a-z][\w-]*(?:\[\d+\])?){2,})$/i;
const scope='[ancestor-or-self::*[@role="dialog" or @role="alertdialog" or @aria-modal="true" or self::dialog]]';
function dialogPath(selector){
  const m=portal.exec(selector);
  if(m)return '/html/body/div'+m[2]+scope;
}

// Historical WebView recordings lack an extraction scope. Require independent
// evidence: an adjacent same-page click in the same portal, with a named panel.
export function planField(steps,index){
  const step=steps[index],t=step.target;
  if(t.unique||t.originalSelector||t.selectorType!=='xpath')return t;
  const m=portal.exec(t.selector);
  if(!m)return t;
  const seg=/^\/([a-z][\w-]*)\[(\d+)\]/i.exec(m[2]);
  if(!seg)return t;
  const prefix='div:nth-of-type('+m[1]+') > '+seg[1]+':nth-of-type('+seg[2]+') > ';
  const names=new Set();
  for(const direction of [1,-1]){
    let j=index+direction;
    while(steps[j]?.kind==='extract'&&steps[j].url===step.url&&portal.exec(steps[j].target?.selector)?.[1]===m[1])
      j+=direction;
    const adj=steps[j],p=adj?.target;
    if(adj?.kind!=='click'||adj.url!==step.url||!p?.selector?.startsWith(prefix)||
       !p.popup?.startsWith('dialog:')||p.popup.length<=7)continue;
    names.add(p.popup.slice(7));
  }
  if(names.size!==1)return t;
  return {...t,unique:true,originalSelector:t.selector,selector:dialogPath(t.selector),dialogTitle:[...names][0]};
}

// Establish the binding against the exact node selected by the user. Titles and
// structural selectors only: never store the extracted value as a locator.
export async function bindDialog(page,target){
  const candidate=dialogPath(target.selector);
  if(!candidate)return;
  const binding=await page.evaluate(inspectField,{selector:candidate,original:target.selector});
  if(binding?.ambiguous)throw Error('弹窗内匹配不唯一，请关闭重复弹窗后再次拾取');
  if(binding?.bound){
    target.originalSelector=target.selector;
    target.selector=candidate;
    target.unique=true;
    if(binding.title)target.dialogTitle=binding.title;
  }
}
export async function suggestDialogPath(page,selector){
  const candidate=dialogPath(selector);
  if(!candidate)return;
  try{
    const values=await readField(page,fieldTarget(candidate,'预览'),700);
    if(values.length===1)return {selector:candidate,values};
  }catch{}
}
// This function is serialized into Chrome and WebView2, so a portal match and
// its visibility, title, uniqueness and text are checked in one DOM snapshot.
function inspectField({selector,original,title,unique,verify,textLimit=12000,maskSecrets=false}){
  const find=x=>document.evaluate(x,document,null,XPathResult.ORDERED_NODE_SNAPSHOT_TYPE,null);
  let matches;
  try{matches=find(selector)}catch{return {error:'XPath 无效，请指向可见元素或文本节点'}}
  const total=matches.snapshotLength;
  if(total>100)return {error:'匹配超过 100 项，请缩小 XPath 范围'};
  const items=[];
  let hidden=0,wrong=0;
  for(let n=0;n<total;n++){
    const node=matches.snapshotItem(n),el=node.nodeType===3?node.parentElement:node;
    if(!el||el.nodeType!==1||el.closest('input,textarea,select,script,style,[contenteditable],[data-ba-dock]')||
       el.matches('html,body')||el.querySelector('input[type=password],input[autocomplete=one-time-code]'))
      return {error:'仅能提取可见业务文本，不能读取表单、凭据或整页'};
    if(!el.getClientRects().length||getComputedStyle(el).visibility!=='visible'||
       el.closest('[hidden],[inert],[aria-hidden=true]')||el.checkVisibility?.({opacityProperty:true})===false){
      hidden++;continue;
    }
    const panel=el.closest('dialog,[role=dialog],[role=alertdialog],[aria-modal=true]');
    let heading='';
    if(panel&&(original||title)){
      heading=(panel.getAttribute('aria-label')||
        document.getElementById(panel.getAttribute('aria-labelledby')||'')?.innerText||
        panel.querySelector('h1,h2,h3,h4,h5,h6,[role=heading],.ant-modal-title,.el-dialog__title,.modal-title')?.innerText||'')
        .replace(/\s+/g,' ').trim().slice(0,100);
    }
    if(title&&(!panel||title!==heading)){wrong++;continue}
    items.push({node,el,heading});
  }
  if(original){
    const picked=find(original);
    if(picked.snapshotLength!==1)return {bound:false};
    const item=items.find(i=>i.node===picked.snapshotItem(0));
    if(!item)return {bound:false};
    if(items.filter(i=>!item.heading||i.heading===item.heading).length!==1)return {ambiguous:true};
    return {bound:true,title:item.heading};
  }
  if(unique&&items.length>1)return {values:[],reason:'弹窗内匹配不唯一，未选取任意一项'};
  const values=[];
  for(const {node,el} of items){
    let value=(node.nodeType===3?node.textContent:el.innerText||'').trim();
    if(!value)continue;
    if(maskSecrets)value=value.replace(/\b(?:Bearer\s+\S+|sk-[\w-]{12,}|eyJ[\w-]+\.[\w-]+\.[\w-]+)/gi,'[已遮盖]')
      .replace(/([?&](?:token|access_token|api_key|password|session|secret)=)[^&\s]+/gi,'$1[已遮盖]');
    if(value.length>textLimit||/\b(?:Bearer\s+\S+|sk-[\w-]{12,}|eyJ[\w-]+\.[\w-]+\.[\w-]+)/i.test(value))
      return {error:'内容过长或包含疑似凭据，请缩小选择范围'};
    // Diagnostics can check the original node without exporting its contents.
    values.push(verify?true:value);
  }
  return {values,reason:!total?'XPath 没有匹配节点':items.length?'匹配节点尚无可见文字':wrong?'弹窗标题与录制不符':hidden?'匹配节点仍被隐藏':'页面正在渲染'};
}
export async function readField(page,target,timeout=0,{verify=false,gate,textLimit=12000,maskSecrets=false}={}){
  const {selector}=fieldTarget(target.selector,target.label);
  let start=Date.now();const url=new URL(page.url());
  const unique=!!target.unique||selector.endsWith(scope)||selector.endsWith('[ancestor-or-self::*[@role="dialog"]]');
  let last='',reason='';
  do{
    if(gate)start+=await gate();
    const data=await page.evaluate(inspectField,{selector,title:target.dialogTitle,unique,verify,textLimit,maskSecrets}).catch(e=>{
      if(/context was destroyed|navigation/i.test(e.message))return {values:[],reason:'页面正在导航'};
      throw e;
    });
    if(data.error)throw Error(data.error);
    const current=new URL(page.url());
    if(current.origin!==url.origin||current.pathname!==url.pathname)throw Error('提取时页面发生变化，请重新确认 XPath');
    reason=data.reason;
    if(data.values.length){
      const key=JSON.stringify(data.values);
      if(!timeout||last===key)return data.values;
      last=key;reason='文本尚未稳定';
    }else last='';
    if(!timeout)break;
    await page.waitForTimeout(180);
  }while(Date.now()-start<timeout);
  throw Error('未命中可见文本：'+(reason||'请确认弹窗已加载'));
}
export async function saveValues({workflowId,runId,step,target,values,url}){
  const u=new URL(url);
  const item={id:randomUUID(),at:new Date().toISOString(),source:runId?'replay':'record',
    workflowId,runId,step,label:target.label,page:u.origin+u.pathname,values};
  await appendJsonl(file,item);
  event(runId?'replay':'record','field.saved','标签取值已保存',
    {workflowId,runId,step,count:values.length},'ok');
  return item;
}
