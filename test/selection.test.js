import {test} from 'node:test';
import assert from 'node:assert/strict';
import {countInGoal,checkCount} from '../src/post-count.js';
import {chooseSource} from '../src/assistant-rules.js';
test('文字里的数量不能被旧默认 5 截断',()=>{
  for(const text of ['照着我上次的录制，从上往下采集20个帖子','二十篇帖子','提取２０条','继续抓 20 帖','间隔3秒，提取20个']){
    assert.equal(countInGoal(text),20);
    assert.equal(checkCount(text,20),20);
    assert.throws(()=>checkCount(text,5));
  }
  assert.equal(countInGoal('从第3个帖子开始，往下取十二条'),12);
  assert.equal(countInGoal('按上次录制，间隔3秒从上往下'),null);
  assert.throws(()=>checkCount('20个帖子，再取10篇',20));
  assert.throws(()=>checkCount('采集51条',50));
});
test('不勾选或引用无效不回退到最近录制',()=>{
  const refs=[{id:'newest'},{id:'user-picked'}];
  assert.throws(()=>chooseSource(refs));
  assert.throws(()=>chooseSource(refs,'unknown'));
  assert.equal(chooseSource(refs,'user-picked'),refs[1]);
});

import {expandTopics,home,template} from '../src/topic-plan.js';
test('兼容旧的全页 h1 规则，执行时仅取帖子头部，不更改已保存的模板',()=>{
  const wf=template({title:'题目',body:'内容',demo:home+'t/1'},{limit:1,row:'topic',direction:'down',skipDemo:true,skipCollected:true});
  wf.steps[1].target.selector='//*[@id="Main"]//h1';
  const resolved=expandTopics(wf,[{url:home+'t/2',text:'title'}]);
  assert.match(resolved.steps[1].target.selector,/ header /);
  assert.equal(resolved.steps[1].topicTitle,'title');
  assert.equal(wf.steps[1].target.selector,'//*[@id="Main"]//h1');
});
