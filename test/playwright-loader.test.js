import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findPlaywrightEntry } from '../src/replay/playwright-loader.js';

test('finds an already-installed Playwright package in a supplied node_modules root', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'playwright-existing-'));
  try {
    const pkg = path.join(dir, 'node_modules', 'playwright');
    await fs.mkdir(pkg, { recursive: true });
    await fs.writeFile(path.join(pkg, 'package.json'), JSON.stringify({ name: 'playwright', main: 'index.js' }));
    await fs.writeFile(path.join(pkg, 'index.js'), 'exports.chromium = {};');
    const found = findPlaywrightEntry([path.join(dir, 'node_modules')]);
    assert.equal(found.entry, path.join(pkg, 'index.js'));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('reports missing Playwright without attempting installation', () => {
  assert.throws(() => findPlaywrightEntry([path.join(os.tmpdir(), 'definitely-no-playwright-here')]), error => error.code === 'PLAYWRIGHT_NOT_FOUND' && /will NOT install or download/.test(error.message));
});
