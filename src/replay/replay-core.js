/**
 * Isolated workflow replay core.
 * The core knows workflow semantics; the adapter owns browser-specific operations.
 */
export function normalizeWorkflowProposal(payload) {
  const workflows = Array.isArray(payload?.workflows) ? payload.workflows : [];
  if (!workflows.length) throw new Error('Proposal contains no workflows');
  return workflows.map((wf, wfIndex) => {
    if (!wf.name || !wf.startUrl || !Array.isArray(wf.steps)) {
      throw new Error(`Workflow ${wfIndex + 1} must contain name, startUrl and steps`);
    }
    const start = new URL(wf.startUrl);
    if (!['http:', 'https:'].includes(start.protocol)) throw new Error('Only HTTP(S) workflow start URLs are allowed');
    if (payload.schemaVersion !== '1.0.0' || !wf.steps.length || start.username || start.password ||
        !Array.isArray(wf.evidence) || !['read_only','requires_confirmation','unknown','unsafe_do_not_replay'].includes(wf.replaySafety))
      throw new Error('Invalid workflow metadata, schema version or empty workflow');
    const steps = wf.steps.map((step, index) => {
      const action = step.action || step.kind;
      const allowed = new Set(['click','enter','navigate','fill','select','check','uncheck','wait_for','assert_visible','assert_text','extract']);
      if (!allowed.has(action)) throw new Error(`Unsupported action at step ${index + 1}: ${action}`);
      if (action !== 'navigate' && (!step.target || typeof step.target !== 'object')) {
        throw new Error(`Step ${index + 1} (${action}) has no target`);
      }
      if (step.sensitive || /password|one-time-code/i.test(step.target?.type || ''))
        throw new Error('Sensitive inputs require manual interaction');
      if (!Array.isArray(step.evidence) || typeof step.expectedOutcome !== 'string' ||
          Array.isArray(step.target) || (step.apiEvidence && !Array.isArray(step.apiEvidence)))
        throw new Error('Invalid step metadata: ' + (index+1));
      if (action === 'navigate') {
        const to = step.target?.url || step.value;
        if (typeof to !== 'string' || !to.trim()) throw new Error('Missing navigation URL');
        const dest = new URL(to,start);
        if (dest.origin !== start.origin || dest.username || dest.password) throw new Error('Cross-origin navigation denied');
      }
      if (['fill','select'].includes(action) && (step.value == null || /^\s*\{\{/.test(String(step.value))))
        throw new Error('Missing input or unresolved placeholder');
      return {
        index: index + 1,
        action,
        target: step.target || {},
        value: step.value,
        expectedOutcome: step.expectedOutcome || '',
        evidence: step.evidence || [],
        apiEvidence: step.apiEvidence || []
      };
    });
    return { name: wf.name, evidence: wf.evidence, purpose: wf.purpose || '', startUrl: start.href, replaySafety: wf.replaySafety || 'unknown', steps, unknowns: wf.unknowns || [] };
  });
}

export function expectedPathFromUrl(url) {
  const u = new URL(url);
  return { origin: u.origin, pathname: u.pathname, search: u.search };
}

export async function runWorkflow(workflow, adapter, options = {}) {
  const timeoutMs = options.stepTimeoutMs ?? 15000;
  const run = {
    workflow: workflow.name, evidence: workflow.evidence, replaySafety: workflow.replaySafety,
    runtime: adapter.runtime,
    startedAt: new Date().toISOString(),
    startUrl: workflow.startUrl,
    loginMode: 'human-managed',
    steps: [],
    ok: false
  };
  const emit = async (type, data = {}) => { if (options.onEvent) await options.onEvent(type, data).catch(() => {}); };
  try {
    if (workflow.replaySafety === 'unsafe_do_not_replay' ||
        (workflow.replaySafety !== 'read_only' && !options.confirmRisk)) throw new Error('Workflow safety check failed');
    await emit('browser.open.start', { url: workflow.startUrl });
    await adapter.open(workflow.startUrl);
    await emit('browser.open.completed', { url: await adapter.currentUrl() });
    const login = await adapter.ensureHumanLogin(new URL(workflow.startUrl).origin, options.loginTimeoutMs ?? 300000);
    run.login = login;
    await emit('login.check.completed', login);

    const origin = new URL(workflow.startUrl).origin;
    for (const step of workflow.steps) {
      const started = Date.now();
      const result = {
        index: step.index,
        action: step.action,
        target: step.target,
        expectedOutcome: step.expectedOutcome,
        evidence: step.evidence, apiEvidence: step.apiEvidence,
        startedAt: new Date(started).toISOString(), beforeUrl: await adapter.currentUrl(),
        beforeTitle: await adapter.currentTitle(),
        ok: false
      };
      try {
        if (new URL(result.beforeUrl).origin !== origin) throw new Error('Unexpected origin');
        await adapter.beginStep?.(step);
        await emit('step.started', { index: step.index, action: step.action, target: step.target, expectedOutcome: step.expectedOutcome });
        if (step.action === 'navigate') {
          const expected = new URL(step.target.url || step.value, workflow.startUrl);
          const observed = ['click','enter'].includes(workflow.steps[step.index-2]?.action);
          if (!observed) await adapter.open(expected.href);
          await adapter.waitForUrl(expected.href, timeoutMs);
          result.locatedBy = observed ? 'waitForURL' : 'goto+waitForURL';
        } else if (step.action === 'click') {
          const clicked = await adapter.click(step.target, { timeoutMs, expectedOutcome: step.expectedOutcome });
          result.locatedBy = clicked.locatedBy;
          result.targetDescription = clicked.description;
        } else if (step.action === 'enter') {
          await adapter.enter(step.target, { timeoutMs });
        } else if (step.action === 'fill') {
          await adapter.fill(step.target, step.value, { timeoutMs });
        } else if (step.action === 'select') {
          await adapter.select(step.target, step.value, { timeoutMs });
        } else if (step.action === 'check' || step.action === 'uncheck') {
          await adapter.setChecked(step.target, step.action === 'check', { timeoutMs });
        } else if (step.action === 'wait_for' || step.action === 'assert_visible') {
          await adapter.assertVisible(step.target, { timeoutMs });
        } else if (step.action === 'assert_text') {
          await adapter.assertText(step.target, String(step.value ?? extractQuotedText(step.expectedOutcome) ?? ''), { timeoutMs });
        } else if (step.action === 'extract') {
          result.extracted = await adapter.extractText(step.target, { timeoutMs });
        }
        result.validation = await adapter.verify?.(step,timeoutMs) ?? {check:step.action};
        result.locatedBy ??= adapter.lastStrategy?.();
        result.candidates = adapter.candidates?.();
        result.afterUrl = await adapter.currentUrl();
        if (new URL(result.afterUrl).origin !== origin) throw new Error('Unexpected origin after action');
        result.durationMs = Date.now()-started;
        result.afterTitle = await adapter.currentTitle();
        result.ok = true;
        await emit('step.completed', { index: step.index, action: step.action, afterUrl: result.afterUrl, afterTitle: result.afterTitle, beforeUrl:result.beforeUrl, durationMs:result.durationMs, validation:result.validation, locatedBy: result.locatedBy, candidates:result.candidates });
      } catch (error) {
        result.durationMs = Date.now()-started;
        result.locatedBy ??= adapter.lastStrategy?.();
        result.candidates = adapter.candidates?.();
        result.stack = error.stack;
        result.error = error?.message || String(error);
        await emit('step.failed', { index: step.index, action: step.action, error:result.error.split('\n')[0], durationMs:result.durationMs, candidates:result.candidates });
        result.afterUrl = await adapter.currentUrl().catch(() => null);
        result.afterTitle = await adapter.currentTitle().catch(() => null);
        run.steps.push(result);
        throw new Error(`Step ${step.index} (${step.action}) failed: ${result.error}`);
      }
      run.steps.push(result);
    }
    run.ok = true;
    await emit('workflow.completed', { stepCount: run.steps.length });
  } catch (error) {
    run.stack = error.stack;
    run.error = error?.message || String(error);
    await emit('workflow.failed', { error: run.error });
  } finally {
    run.finishedAt = new Date().toISOString();
    run.finalUrl = await adapter.currentUrl().catch(() => null);
    run.finalTitle = await adapter.currentTitle().catch(() => null);
  }
  return run;
}

function extractQuotedText(text) {
  const match = String(text || '').match(/[“"]([^”"]{2,100})[”"]/);
  return match?.[1] || null;
}
