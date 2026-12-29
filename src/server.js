import {mountTools} from './tool-routes.js';
import {mountAdaptive,adaptiveBusy} from './adaptive.js';
import {mountAssistant} from './assistant-rules.js';
import {mountTopics} from './topic-plan.js';
import {inspectTopics} from './webview.js';
import {mountLists} from './list-plan.js';
import {openCompatible,compatibleStatus} from './webview.js';
import {listValues} from './field-values.js';
import {mountMonitor} from './monitor.js';
import {mountAI} from './ai-routes.js';
import {reportRoot} from './replay/integration.js';
import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as engine from './engine.js';
import { DATA_DIR, listApis, listBehaviors, listWorkflows, listReplays, SESSION_DIR } from './store.js';
const __dirname=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(__dirname,'..');
const app=express();
app.use((_req,res,next)=>{res.set({'X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'});next()});app.disable('x-powered-by');app.use(cors({origin:false}));app.use(express.json({limit:'3mb'}));
app.use((err,_req,res,_next)=>res.status(400).json({error:'请求格式错误或过大'}));
const port=Number(process.env.PORT||18816);
app.use((req,res,next)=>{
  const allowed=['127.0.0.1:'+port,'localhost:'+port];
  if(!allowed.includes(req.headers.host) || (req.headers.origin && !allowed.includes(req.headers.origin.replace(/^http:\/\//,''))))
    return res.status(403).json({error:'Local dashboard only'});
  if(req.method==='POST' && !req.is('application/json')) return res.status(415).json({error:'JSON required'});
  next();
});
mountMonitor(app,root,DATA_DIR);
app.use((req,res,next)=>{
  if(req.method==='POST' && engine.getReplayState().active && !['/browser/close','/replay/cancel'].includes(req.path))
    return res.status(409).json({error:'回放运行中，请勿重复操作'});
  next();
});
app.post('/replay/cancel',async(_q,r)=>{try{await engine.stopReplay();r.json({closed:true})}catch(e){r.status(409).json({error:e.message})}});
app.get('/workflow-status',(_q,r)=>r.json(engine.getReplayState()));
app.get('/workflow-reports/:id/:file',(q,r)=>{
  const {id,file}=q.params;
  if (!/^replay-[\dTZ-]+$/.test(id) ||
      !/^(?:index\.html|report\.json|events\.jsonl|errors\.jsonl|replay\.log|step-\d+\.png|failure-step-(?:\d+|startup)\.png)$/.test(file))
    return r.sendStatus(404);
  r.set({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
    'Content-Security-Policy':"default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'"});
  r.sendFile(path.join(reportRoot,id,file));
});
mountTools(app,root);
mountAdaptive(app,engine);
app.get('/adaptive.js',(_q,r)=>r.sendFile(path.join(root,'adaptive.js')));
app.use((q,r,next)=>{
  if(q.method==='POST'&&adaptiveBusy())return r.status(409).json({error:'跨站任务运行中，请先暂停任务'});
  next();
});
mountAI(app);
mountLists(app);
const readTopics=async url=>{
  if(engine.getBrowserInfo())throw Error('请先关闭 Playwright 窗口，然后使用兼容录制');
  return inspectTopics(url);
};
mountTopics(app,readTopics);
mountAssistant(app,readTopics,engine.replayWorkflow);
app.get('/post-count.js',(_q,r)=>r.sendFile(path.join(root,'src','post-count.js')));
app.get('/assistant.js',(_q,r)=>r.sendFile(path.join(root,'assistant.js')));
app.get('/topics.js',(_q,r)=>r.sendFile(path.join(root,'topics.js')));
app.get('/list-panel.js',(_q,r)=>r.sendFile(path.join(root,'list-panel.js')));
app.get('/tag-values',async(q,r)=>{
  r.set('Cache-Control','no-store');
  if(q.query.download==='1')r.attachment('tag-values.json');
  r.json(await listValues());
});
app.get('/ai-panel.js',(_q,r)=>r.sendFile(path.join(root,'ai-panel.js')));
app.get('/',(_q,r)=>r.sendFile(path.join(root,'dashboard.html')));
app.get('/health',async(_q,r)=>r.json({ok:true,service:'Browser Agent Core',version:'1.13.0',compatible:compatibleStatus(),...(await engine.dashboardState())}));
app.post('/browser/open',async(q,r)=>{try{const url=String(q.body?.url||'');if(!/^https?:\/\//i.test(url))return r.status(400).json({error:'Enter a complete http(s) URL'});if(q.body?.mode==='compat'){
  if(engine.getBrowserInfo())throw Error('请先关闭 Playwright 受控窗口');
  return r.json(await openCompatible(url));
}
r.json(await engine.launchBrowser(url,!!q.body?.headless))}catch(e){r.status(500).json({error:String(e.message||e)})}});
app.post('/browser/refresh',async(_q,r)=>{try{r.json(await engine.refreshPage())}catch(e){r.status(400).json({error:String(e.message||e)})}});
app.get('/browser/current',async(_q,r)=>{try{r.json(await engine.currentPage())}catch(e){r.status(400).json({error:String(e.message||e)})}});
app.post('/browser/close',async(_q,r)=>{await engine.closeBrowser();r.json({closed:true})});
app.post('/explore',async(q,r)=>{try{r.json(await engine.exploreSite(Number(q.body?.maxPages||12)))}catch(e){r.status(400).json({error:String(e.message||e)})}});
app.get('/explore/status',(_q,r)=>r.json(engine.getExploreStatus()));
app.post('/assets/harvest',async(_q,r)=>{try{r.json(await engine.harvestAssets())}catch(e){r.status(400).json({error:String(e.message||e)})}});
app.get('/apis',async(_q,r)=>r.json(await engine.apiList()));
app.get('/apis/:id',async(q,r)=>{const x=await engine.apiDetail(q.params.id);if(!x)return r.status(404).json({error:'API capture not found'});r.json(x)});
app.post('/apis/:id/test',async(q,r)=>{try{r.json(await engine.testApi(q.params.id,!!q.body?.confirmSideEffects))}catch(e){r.status(400).json({error:String(e.message||e)})}});
app.get('/api-tests',async(_q,r)=>r.json(await engine.apiTestResults()));
app.get('/behaviors',async(_q,r)=>r.json((await listBehaviors()).reverse()));
app.get('/workflows',async(_q,r)=>r.json(await engine.listWorkflowData()));
app.post('/workflows/import',async(q,r)=>{try{r.json(await engine.importWorkflowProposals(q.body))}catch(e){r.status(400).json({error:String(e.message||e)})}});
app.post('/recording/start',async(q,r)=>{try{r.json(await engine.startRecording(String(q.body?.name||'Recorded workflow'),q.body?.screenshots===true))}catch(e){r.status(400).json({error:String(e.message||e)})}});
app.post('/recording/stop',async(_q,r)=>{try{r.json(await engine.stopRecording())}catch(e){r.status(400).json({error:String(e.message||e)})}});
app.post('/workflows/:id/replay',async(q,r)=>{try{r.json(await engine.replayWorkflow(q.params.id,q.body?.confirmRisk===true))}catch(e){r.status(400).json({error:String(e.message||e)})}});
app.get('/workflow-runs',async(_q,r)=>r.json(await engine.workflowRuns()));
app.post('/selectors/preview',async(q,r)=>{try{r.json(await engine.previewSelector(String(q.body?.selector||''),String(q.body?.type||'css')))}catch(e){r.status(400).json({error:String(e.message||e)})}});
app.post('/selectors/annotate',async(q,r)=>{try{r.json(await engine.annotateSelector(String(q.body?.selector||''),String(q.body?.description||''),String(q.body?.type||'css')))}catch(e){r.status(400).json({error:String(e.message||e)})}});
app.post('/handoff/export',async(_q,r)=>{try{const x=await engine.exportModelHandoff();r.json({download:`/handoff/download/${encodeURIComponent(path.basename(x.zipPath))}`,manifest:x.manifest})}catch(e){r.status(500).json({error:String(e.message||e)})}});
app.get('/handoff/download/:name',(q,r)=>{const name=path.basename(q.params.name);const file=path.join(SESSION_DIR,name);if(!fs.existsSync(file))return r.status(404).send('Not found');r.download(file)});
app.listen(port,'127.0.0.1',async()=>{
  const url='http://127.0.0.1:'+port;
  console.log('Browser Agent Core 1.13.0: '+url);
  if (process.platform==='win32' && process.env.OPEN_DASHBOARD==='1'){
    const {spawn}=await import('node:child_process');
    spawn('rundll32.exe',['url.dll,FileProtocolHandler',url],{windowsHide:true,stdio:'ignore'}).unref();
  }
});
