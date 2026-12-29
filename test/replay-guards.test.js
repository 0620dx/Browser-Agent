import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {normalizeWorkflowProposal} from '../src/replay/replay-core.js';
import {renderReport} from '../src/replay/report.js';
const source=await readFile(new URL('../examples/workflow-proposals.json',import.meta.url),'utf8');
for (const [name,edit] of [
  ['empty workflow', wf=>wf.steps=[]],
  ['sensitive input',wf=>wf.steps[0].sensitive=true],
  ['cross-origin URL',wf=>wf.steps[1].target.url='https://elsewhere.test/offline'],
  ['arbitrary action',wf=>wf.steps[0].action='evaluate'],
  ['unresolved value',wf=>Object.assign(wf.steps[0],{action:'fill',value:'{{user}}'})]
]) test('rejects '+name,()=>{
  const payload=JSON.parse(source);
  edit(payload.workflows[0]);
  assert.throws(()=>normalizeWorkflowProposal(payload));
});
test('report escapes model and browser data',()=>{
  const html=renderReport({workflow:'<script>bad()</script>',steps:[{index:1,error:'<img onerror=bad>'}]});
  assert.ok(!html.includes('<script>') && !html.includes('<img onerror'));
});
