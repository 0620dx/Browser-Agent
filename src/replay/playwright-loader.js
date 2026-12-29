import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';

const moduleDir = path.dirname(fileURLToPath(import.meta.url));

function candidateRoots() {
  const roots = [];
  const add = value => { if (value && !roots.includes(path.resolve(value))) roots.push(path.resolve(value)); };
  // Explicit override is useful when Playwright is installed in a separate project.
  add(process.env.PLAYWRIGHT_MODULE_PATH);
  add(process.env.PLAYWRIGHT_PACKAGE_ROOT);

  // Search this module's ancestors and the current working directory's ancestors.
  for (const start of [moduleDir, process.cwd()]) {
    let dir = path.resolve(start);
    while (true) {
      add(path.join(dir, 'node_modules'));
      // Common layout used by the Browser Agent workspace: sibling ./work/node_modules.
      add(path.join(dir, 'work', 'node_modules'));
      add(path.join(dir, 'browser-agent-core', 'node_modules'));
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }

  // npm global installations; no install or browser download is performed.
  const globalRoots = [process.env.npm_config_prefix, process.env.APPDATA && path.join(process.env.APPDATA, 'npm')];
  for (const root of globalRoots) if (root) add(path.join(root, 'node_modules'));
  return roots;
}

export function findPlaywrightEntry(roots = candidateRoots()) {
  const failures = [];
  for (const root of roots) {
    const packageRoot = path.basename(root).toLowerCase() === 'playwright' ? path.dirname(root) : root;
    const req = createRequire(path.join(moduleDir, '__playwright_resolver__.cjs'));
    try {
      const entry = req.resolve('playwright', { paths: [packageRoot] });
      return { entry, resolvedFrom: packageRoot };
    } catch (error) {
      failures.push(`${packageRoot}: ${error.code || error.message}`);
    }
  }
  const error = new Error(
    'Playwright package was not found. The replay module will NOT install or download it. ' +
    'It searches nearby Browser Agent node_modules and global npm locations. ' +
    'If your existing installation is elsewhere, set PLAYWRIGHT_MODULE_PATH to its node_modules folder. ' +
    'Searched: ' + (failures.join(' | ') || '(no candidate paths)')
  );
  error.code = 'PLAYWRIGHT_NOT_FOUND';
  throw error;
}

export async function loadPlaywright() {
  const { entry, resolvedFrom } = findPlaywrightEntry();
  const mod = await import(pathToFileURL(entry).href);
  const chromium = mod.chromium ?? mod.default?.chromium;
  if (!chromium?.launchPersistentContext) {
    throw new Error(`Found Playwright at ${entry}, but its chromium.launchPersistentContext API is unavailable.`);
  }
  return { chromium, resolvedFrom: entry, version: JSON.parse(fs.readFileSync(path.join(path.dirname(entry),'package.json'),'utf8')).version };
}

