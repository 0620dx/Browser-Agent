import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { normalizeWorkflowProposal, runWorkflow, expectedPathFromUrl } from '../src/replay/replay-core.js';

const payload = JSON.parse(await fs.readFile(new URL('../examples/workflow-proposals.json', import.meta.url), 'utf8'));

class FakeAdapter {
  constructor() { this.url = 'about:blank'; this.title = 'Fixture'; this.calls = []; this.dialogs = 0; }
  async open(url) { this.calls.push(['open',url]); this.url = url; }
  async ensureHumanLogin() { this.calls.push(['human-login-check']); return { required:false, completed:true }; }
  async waitForUrl(url) { this.calls.push(['waitForUrl',url]); this.url = url; }
  async click(target) {
    this.calls.push(['click',target.text || target.accessibleName || target.selector]);
    if (target.text === '线下班一览') this.url = 'https://admin.yanquezhihong.cn/offline';
    if (target.text === '点击查看 →') this.url = 'https://admin.yanquezhihong.cn/offline/homework';
    if (target.text === '查看详情') this.dialogs = 1;
    if (target.text === '预览附件') this.dialogs = 2;
    if ((target.accessibleName || target.text) === 'Close') this.dialogs--;
    return { locatedBy: 'fake-semantic', description: target.text || '' };
  }
  async fill() {} async select() {} async setChecked() {} async assertVisible() {} async assertText() { return true; } async extractText() { return 'fixture'; }
  async currentUrl() { return this.url; } async currentTitle() { return this.title; }
}

test('imports the supplied model proposal and preserves all 10 steps', () => {
  const [wf] = normalizeWorkflowProposal(payload);
  assert.equal(wf.steps.length, 10);
  assert.equal(wf.steps[1].action, 'navigate');
  assert.equal(wf.steps[1].target.url, 'https://admin.yanquezhihong.cn/offline');
  assert.equal(wf.steps[9].target.accessibleName, 'Close');
});

test('navigation entries assert the prior click result and do not issue a second navigation', async () => {
  const [wf] = normalizeWorkflowProposal(payload);
  const adapter = new FakeAdapter();
  const report = await runWorkflow(wf, adapter);
  assert.equal(report.ok, true, report.error);
  assert.equal(report.steps.length, 10);
  assert.equal(adapter.calls.filter(c => c[0] === 'open').length, 1);
  assert.equal(adapter.calls.filter(c => c[0] === 'waitForUrl').length, 2);
  assert.equal(adapter.calls.filter(c => c[0] === 'click').length, 8);
  assert.equal(adapter.dialogs, 0, 'both nested dialogs should be closed in order');
});

test('stops on a failed step and includes precise step number', async () => {
  const [wf] = normalizeWorkflowProposal(payload);
  const adapter = new FakeAdapter();
  adapter.click = async target => { if (target.text === '线下班一览') throw new Error('fixture click failure'); return {locatedBy:'fake'}; };
  const report = await runWorkflow(wf, adapter);
  assert.equal(report.ok, false);
  assert.match(report.error, /Step 1 \(click\) failed/);
  assert.equal(report.steps.length, 1);
  assert.equal(report.steps[0].ok, false);
});

test('rejects non-http start URLs', () => {
  assert.throws(() => normalizeWorkflowProposal({workflows:[{name:'bad',startUrl:'file:///tmp/x',steps:[]}]}), /HTTP\(S\)/);
});

test('parses expected path components', () => {
  assert.deepEqual(expectedPathFromUrl('https://example.com/a?b=1'), {origin:'https://example.com',pathname:'/a',search:'?b=1'});
});
