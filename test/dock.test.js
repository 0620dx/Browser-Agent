import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareEvidence,validateOutput,localProposal} from '../src/ai-plan.js';

const site='https://example.test';
const startUrl=site+'/summary';
const view={site,startUrl,views:[],apis:[],controls:[{id:'C1',tag:'h1',text:'项目'}]};
const target={selectorType:'xpath',label:'内部标签',selector:'//article/p'};
const row={id:'rec',startUrl,endUrl:startUrl,steps:[{kind:'extract',target,id:'field',url:startUrl,detail:{values:['private-sample']}}]};

test('XPath and tag contents stay local; compilation retains the original extraction target',()=>{
  const input=prepareEvidence(view,row,'check');
  assert.deepEqual(input.notes,[]);
  assert.equal(input.packet.recording[0].action,'extract');
  assert.doesNotMatch(JSON.stringify(input.packet),/private-sample|内部标签|article/);
  const local=localProposal(input,'C1');
  assert.deepEqual(local.workflows[0].steps[0].target,target);
  const result=validateOutput(input,{summary:'ok',workflow:{
    name:'demo',purpose:'test',steps:[{id:'S1',target:{selector:'//other'},expectedOutcome:'结果'}],checks:['C1']}});
  assert.deepEqual(result.proposal.workflows[0].steps[0].target,target);
});
test('no extraction proposal for a different origin',()=>{
  const input=prepareEvidence(view,{...row,steps:[{...row.steps[0],url:'https://different.example/'}]},'check');
  assert.ok(input.notes.length);
  assert.equal(input.steps.length,0);
});

test('compiled steps retain the local modal scope, not a model-selected background button',()=>{
  const popup='dialog:附件预览';
  const step={kind:'click',id:'close',url:startUrl,target:{tag:'button',text:'关闭',popup}};
  const input=prepareEvidence(view,{...row,steps:[step]},'close');
  assert.deepEqual(input.notes,[]);
  assert.equal(localProposal(input,'C1').workflows[0].steps[0].target.popup,popup);
  assert.doesNotMatch(JSON.stringify(input.packet),/dialog:附件预览/);
  const result=validateOutput(input,{summary:'ok',workflow:{
    name:'close',purpose:'test',steps:[{id:'S1',target:{popup:'page'},expectedOutcome:'返回详情'}],checks:['C1']}});
  assert.equal(result.proposal.workflows[0].steps[0].target.popup,popup);
});

test('form values stay local while explicit Enter, select and check survive compilation',()=>{
  const steps=['fill','select','check','enter'].map((kind,i)=>({
    kind,id:String(i),url:startUrl,target:{tag:i===1?'select':'input',selector:'#field'+i,
    type:['search','select-one','checkbox','search'][i]},value:i<2?'local-input-'+i:undefined
  }));
  const input=prepareEvidence(view,{...row,steps},'search');
  assert.deepEqual(input.notes,[]);
  assert.doesNotMatch(JSON.stringify(input.packet),/local-input/);
  const compiled=localProposal(input,'C1').workflows[0].steps;
  assert.deepEqual(compiled.slice(0,4).map(s=>s.action),steps.map(s=>s.kind));
  assert.equal(compiled[0].value,'local-input-0');
});

test('legacy portal migration preserves all inner ordinals and requires independent evidence',async()=>{
  const {planField}=await import('../src/field-values.js');
  const xpath='/html[1]/body[1]/div[4]/section[1]/div[2]/button[1]/span[2]';
  const extract={kind:'extract',url:startUrl,target:{...target,selector:xpath}};
  const close={kind:'click',url:startUrl,target:{popup:'dialog:详情',
    selector:'div:nth-of-type(4) > section:nth-of-type(1) > div:nth-of-type(1) > button:nth-of-type(1)'}};
  const plan=planField([extract,extract,close],0);
  assert.equal(plan.originalSelector,xpath);
  assert.equal(plan.dialogTitle,'详情');
  assert.ok(plan.selector.startsWith('/html/body/div/section[1]/div[2]/button[1]/span[2]['));
  assert.equal(extract.target.selector,xpath);
  for(const other of [undefined,{...close,url:site},{...close,target:{...close.target,popup:'page'}},
    {...close,target:{...close.target,selector:close.target.selector.replace('(4)','(3)')}}])
    assert.equal(planField([extract,other],0),extract.target);
});
