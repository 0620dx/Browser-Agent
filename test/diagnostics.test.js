import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createDiagnostics } from '../src/replay/diagnostics.js';

test('diagnostics writes readable, structured and error logs with secret redaction', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'replay-logs-'));
  const d = await createDiagnostics(root);
  await d.event('step.started', { index: 1, authorization: 'Bearer abc123' });
  await d.error('step.failed', new Error('request failed token=secret123'), { index: 1 });
  const events = await fs.readFile(path.join(d.dir, 'events.jsonl'), 'utf8');
  const errors = await fs.readFile(path.join(d.dir, 'errors.jsonl'), 'utf8');
  const readable = await fs.readFile(path.join(d.dir, 'replay.log'), 'utf8');
  assert.match(events, /REDACTED/);
  assert.doesNotMatch(events, /abc123/);
  assert.match(errors, /step.failed/);
  assert.match(readable, /step.started/);
  await fs.rm(root, { recursive: true, force: true });
});
