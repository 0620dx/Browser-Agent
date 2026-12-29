import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
export const SESSION_ID = process.env.SESSION_ID || randomUUID();
export const SESSION_DIR = path.join(DATA_DIR, 'sessions', SESSION_ID);
export const PATHS = {
  apis: path.join(SESSION_DIR, 'api-captures.jsonl'),
  behaviors: path.join(SESSION_DIR, 'behavior-traces.jsonl'),
  workflows: path.join(SESSION_DIR, 'workflows.jsonl'),
  replay: path.join(SESSION_DIR, 'workflow-replays.jsonl'),
  pages: path.join(SESSION_DIR, 'pages'),
  assets: path.join(SESSION_DIR, 'assets'),
  evidence: path.join(SESSION_DIR, 'evidence')
};
await Promise.all([SESSION_DIR, PATHS.pages, PATHS.assets, PATHS.evidence].map(p => fs.mkdir(p, {recursive:true})));
export async function appendJsonl(file, value) { await fs.appendFile(file, JSON.stringify(value)+'\n', 'utf8'); }
export async function readJsonl(file) { try { return (await fs.readFile(file,'utf8')).split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line)); } catch { return []; } }
export const saveApi = v => appendJsonl(PATHS.apis,v);
export const saveBehavior = v => appendJsonl(PATHS.behaviors,v);
export const saveWorkflow = v => appendJsonl(PATHS.workflows,v);
export const saveReplay = v => appendJsonl(PATHS.replay,v);
export const listApis = () => readJsonl(PATHS.apis);
export const listBehaviors = () => readJsonl(PATHS.behaviors);
export const listWorkflows = () => readJsonl(PATHS.workflows);
export const listReplays = () => readJsonl(PATHS.replay);

// Explicit, read-only lookup. Do not enumerate other origins in the business page.
export async function previousRecording(origin,driver,accept=w=>w.format!=='v2ex-feed-v1'){
  return (await matchingRecordings(origin,driver,accept))[0];
}
export async function matchingRecordings(origin,driver,accept){
  const records=new Map();
  const root=path.join(DATA_DIR,'sessions');
  for(const entry of await fs.readdir(root,{withFileTypes:true})){
    if(!entry.isDirectory())continue;
    const file=path.join(root,entry.name,'workflows.jsonl');
    if(!(await fs.lstat(file).catch(()=>null))?.isFile())continue;
    for(const wf of await readJsonl(file)){
      if((driver!=='all'&&(driver==='webview2')!==(wf.driver==='webview2'))||wf.status!=='recorded'||wf.interrupted||wf.replaySafety==='unsafe_do_not_replay'||!wf.steps?.length||
         !URL.canParse(wf.startUrl)||(origin&&new URL(wf.startUrl).origin!==origin)||
         !URL.canParse(wf.endUrl)||new URL(wf.endUrl).origin!==new URL(wf.startUrl).origin||
         /\/(login|signin|passport)(\/|$)/i.test(new URL(wf.endUrl).pathname))continue;
      if(!accept(wf))continue;
      records.set(wf.id,wf);
    }
  }
  return [...records.values()].sort((a,b)=>Date.parse(b.endedAt)-Date.parse(a.endedAt));
}
