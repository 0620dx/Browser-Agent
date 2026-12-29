import test from 'node:test';
import assert from 'node:assert/strict';
import {home,sample,selectRows,template,expandTopics} from '../src/topic-plan.js';
const row=id=>({url:home+'t/'+id,text:'topic '+id,rowHref:home+'t/'+id+'#reply2',raw:'/t/'+id+'#reply2'});
const list=[row(1),row(1),row(2),row(3),row(4),row(5)];
const plan={direction:'down',row:'topic',limit:2,skipDemo:true,skipCollected:true};
const source={status:'recorded',driver:'webview2',startUrl:home,steps:[
  {kind:'click',url:home,target:{tag:'a'}},
  ...[['内容','//div[2]'],['题目','//div/h1[1]']].map(([label,selector])=>({kind:'extract',url:row(2).url,target:{label,selector,selectorType:'xpath'}})),
  {kind:'click',url:row(2).url,target:{text:'V2EX'}},{kind:'click',url:home,target:{tag:'a'}}
]};
test('从旧的五步录制提取示范，不重复执行尾部点击',()=>{
 const demo=sample(source);
 assert.equal(demo.ignored,2);
 const wf=expandTopics(template(demo,plan),list);
 assert.equal(wf.steps.length,8);
 assert.deepEqual(wf.steps.filter(s=>s.kind==='click').map(s=>s.target.topic),[row(1).url,row(3).url]);
 assert.deepEqual(wf.steps.slice(1,3).map(s=>s.target.label),['题目','内容']);
});
test('下一轮按主题去重，不执行模型指定地址或脚本',()=>{
 const done=[row(1).url,row(3).url];
 assert.deepEqual(selectRows(list,plan,row(2).url,done).map(v=>v.url),[row(4).url,row(5).url]);
 for(const extra of [{url:'https://example.org'}, {script:'run'}, {limit:51},{skipCollected:1},{direction:'both'}])
   assert.throws(()=>template(sample(source),{...plan,...extra}));
 assert.equal(selectRows([{url:home+'member/name'}, {url:home+'t/1?a=1'}],plan,row(2).url).length,0);
});
