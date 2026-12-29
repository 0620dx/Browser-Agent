import test from 'node:test';
import assert from 'node:assert/strict';
import {example,compile} from '../src/list-plan.js';
import {buildPayload} from '../src/deepseek.js';
const start='https://example.org/';
const items=['a','b','c'].map(raw=>({raw,href:start+raw,text:'详情'}));
const target={list:{row:'li',example:items[0].href,items}};
const source={status:'recorded',startUrl:start,endUrl:start,driver:'webview2',steps:[
  {kind:'click',target,url:start},
  {kind:'extract',url:start+'a',target:{selectorType:'xpath',selector:'//h1',label:'标题'}},
  {kind:'back',url:start+'a',target:{url:start}}
]};
test('列表编排：仅以示范中的字段和候选链接编译',()=>{
  const x=example(source),plan={items:['R3','R1'],fields:['F1']};
  const wf=compile(source,x,plan,2);
  assert.deepEqual(wf.steps.map(s=>s.kind),['click','extract','back','click','extract','back']);
  assert.equal(wf.steps[0].target.rowHref,start+'c');
  assert.equal(wf.steps[1].url,start+'c');
  assert.equal(wf.steps[2].target.url,start);
  assert.equal(wf.driver,'webview2');
  assert.equal(wf.replaySafety,'requires_confirmation');
  assert.equal(source.steps.length,3);
  assert.match(buildPayload({task:'list-v1'}).messages[0].content,/items/);
});
test('拒绝脚本、超限、重复、空字段与非法编号',()=>{
  const x=example(source);
  for(const bad of [{items:['R2','R2']},{items:['R7']},{items:['R1','R2','R3']},{items:[]},{fields:[]},{fields:['F2']},{script:'alert(1)'},{url:start}]){
    assert.throws(()=>compile(source,x,{items:['R1'],fields:['F1'],...bad},2));
  }
});
test('拒绝跨站、未结束、夹杂其他业务动作的演示',()=>{
  assert.throws(()=>example({...source,interrupted:true}));
  assert.throws(()=>example({...source,steps:[...source.steps,{kind:'fill'}]}));
  const bad=structuredClone(source);
  bad.steps[0].target.list.items[1].href='https://other.example.org/b';
  assert.throws(()=>example(bad));
});
