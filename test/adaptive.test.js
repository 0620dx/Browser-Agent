import test from 'node:test';
import assert from 'node:assert/strict';
import {demo,validatePlan,validateFixes} from '../src/adaptive.js';

const startUrl='https://example.org/orders';
const recording={status:'recorded',startUrl,steps:[
  {kind:'click',url:startUrl,target:{tag:'a',selector:'tr:nth-of-type(2) > td > a'}},
  ...['单号','品类','数量'].map((label,i)=>({kind:'extract',url:startUrl+'/21',target:{
    selectorType:'xpath',selector:'//table/tr/td['+(i+1)+']',label
  }}))
]};
test('retains all demonstrated labels and removes positional row indexes',()=>{
  const d=demo(recording);
  assert.equal(d.selector,'tr > td > a');
  assert.deepEqual(d.fields.map(x=>x.label),['单号','品类','数量']);
});
test('reject cross-site, mixed details, duplicate and sensitive labels, pre-click writes',()=>{
  for(const mutate of [
    w=>w.steps[1].url='https://example.net/x',
    w=>w.steps[2].url=startUrl+'/22',
    w=>w.steps[2].target.label='单号',
    w=>w.steps[3].target.label='登录密码',
    w=>w.steps.unshift({kind:'fill'})
  ]){
    const w=structuredClone(recording);mutate(w);
    assert.equal(demo(w),undefined);
  }
});
const rows=[{},{}],fields=demo(recording).fields;
const p={group:'G2',order:'up',more:'scroll',fields:fields.map((f,i)=>({
  field:f.id,selector:'S1',mode:['one','all','optional'][i]
}))};
test('group, direction, scrolling and all labels are chosen from observed candidates',()=>{
  assert.deepEqual(validatePlan(p,rows,fields),p);
  for(const bad of [{group:'G3'},{order:'random'},{more:'execute'},{js:'click()'},{fields:p.fields.slice(1)}])
    assert.throws(()=>validatePlan({...p,...bad},rows,fields));
});
test('repair is restricted to the exact failed field and its observed selectors',()=>{
  const fix=p.fields[1],broken=[fields[1]];
  assert.deepEqual(validateFixes([fix],broken),[fix]);
  for(const bad of [{field:'F1'},{selector:'S2'},{mode:'eval'},{url:startUrl}])
    assert.throws(()=>validateFixes([{...fix,...bad}],broken));
});
