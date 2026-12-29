import {test} from 'node:test';
import assert from 'node:assert/strict';
import {prepareEvidence,validateOutput} from '../src/ai-plan.js';
import {clean} from '../src/observations.js';
const view={startUrl:'https://app.test/result',site:'https://app.test',views:[{id:'P1'}],
  controls:[{id:'C1',text:'Result'}],apis:[{id:'A1',method:'GET',path:'https://app.test/list',status:200}]};
const rec={id:'test',startUrl:'https://app.test/',endUrl:view.startUrl,steps:[
  {id:'event',url:'https://app.test/',kind:'fill',target:{name:'q',selector:'#q',tag:'input'},value:'LOCAL-ONLY'}
]};
const example={summary:'Overview',apis:[{id:'A1',purpose:'List',status:503},{id:'A2',purpose:'Invisible'}],
  workflow:{name:'Test',steps:[{id:'S1',expectedOutcome:'Visible'}],checks:['C1']}};
test('model sees no form values and cannot change action, selector, destination or HTTP status',()=>{
  const input=prepareEvidence(view,rec,'Find information');
  assert.doesNotMatch(JSON.stringify(input.packet),/LOCAL-ONLY|#q/);
  const raw=structuredClone(example);
  Object.assign(raw.workflow.steps[0],{action:'click',target:{selector:'button'},value:'untrusted'});
  raw.workflow.startUrl='https://elsewhere.test';
  const {proposal,analysis}=validateOutput(input,raw);
  const flow=proposal.workflows[0];
  assert.equal(flow.startUrl,rec.startUrl);
  assert.equal(flow.replaySafety,'requires_confirmation');
  assert.equal(flow.steps[0].action,'fill');
  assert.equal(flow.steps[0].value,'LOCAL-ONLY');
  assert.equal(flow.steps[0].target.selector,'#q');
  assert.equal(flow.steps[1].action,'assert_visible');
  assert.equal(analysis.apis.length,1);
  assert.equal(analysis.apis[0].status,200);
});
test('unrecorded page can only yield assertions referencing known controls',()=>{
  const input=prepareEvidence(view,null,'');
  assert.ok(!validateOutput(input,example).proposal);
  const raw=structuredClone(example);raw.workflow.steps=[];
  assert.deepEqual(validateOutput(input,raw).proposal.workflows[0].steps.map(s=>s.action),['assert_visible']);
  raw.workflow.checks=['C99'];
  assert.ok(!validateOutput(input,raw).proposal);
});
test('unknown step, wrong origin, secret field and empty model output cannot be imported',()=>{
  const input=prepareEvidence(view,rec,'');
  assert.throws(()=>validateOutput(input,{}));
  const raw=structuredClone(example);raw.workflow.steps[0].id='S15';
  assert.ok(!validateOutput(input,raw).proposal);
  assert.throws(()=>prepareEvidence(view,{...rec,startUrl:'https://other.test/'},''));
  const sensitive=structuredClone(rec);sensitive.steps[0].target.type='password';
  assert.ok(prepareEvidence(view,sensitive,'').notes.length);
});
test('email, bearer, query values are removed from free text',()=>{
  assert.doesNotMatch(clean('a@b.cn Bearer exAMPLE123 https://demo.test/?q=HIDDEN'),/a@b|exAMPLE|HIDDEN/);
});
