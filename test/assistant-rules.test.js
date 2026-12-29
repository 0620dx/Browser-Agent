import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rule} from '../src/assistant-rules.js';
import {template,expandTopics,home} from '../src/topic-plan.js';
const plan={direction:'down',limit:3,steps:['open','body','title','back'],onMissing:'rescan'};
test('DeepSeek 只读规则白名单：禁止脚本、跨站、重复操作和超量',()=>{
  assert.equal(rule(plan,3).limit,3);
  for(const bad of [{steps:['open','title','back']},{steps:['open','body','submit','back']},{steps:['open','open','title','back']},
    {limit:4},{limit:0},{limit:1.5},{url:'https://example.org/'},{code:'run()'},{onMissing:'guess'},{direction:'left'}])
    assert.throws(()=>rule({...plan,...bad},3));
});
test('字段顺序调整后，题目仍按标题校验、正文仍按帖子配对',()=>{
  const wf=template({id:'sample',title:'题目',body:'内容',demo:home+'t/2'},rule(plan,5));
  [wf.steps[1],wf.steps[2]]=[wf.steps[2],wf.steps[1]];
  const rows=[1,2,3,4].map(i=>({url:home+'t/'+i,text:'Title '+i}));
  const flow=expandTopics(wf,rows,[home+'t/1']);
  assert.equal(flow.steps.length,8);
  assert.equal(flow.steps[1].topicBody,true);
  assert.equal(flow.steps[2].topicTitle,'Title 3');
  assert.equal(flow.steps[6].topicTitle,'Title 4');
});
