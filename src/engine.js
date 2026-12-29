import {checkPage,prompt as verificationHint} from './verification.js';
let goingBack=false;
const challenges=new WeakSet();
function verificationStatus(prompt){
  Object.assign(replayState,{phase:prompt?'verification':'running',prompt,popupHint:prompt?'等待人工验证':''});
  syncDocks();
}
import {pageTools} from './page-tools.js';
import {popupDom,settledPopup} from './popup.js';
import {compatibleStatus,closeCompatible,replayCompatible} from './webview.js';
import {newReplayTab} from './replay-tab.js';
import {attachDock,updateDock} from './recorder-dock.js';
import {fieldTarget,readField,saveValues,listValues,suggestDialogPath,bindDialog} from './field-values.js';
import {locateRecorded} from './recorded-target.js';
import {guardNavigation,observeNavigationReason,pauseDescription,assertReady,paused,resetGuard,pauseMessage} from './navigation-guard.js';
import {event as note,span,traceId} from './monitor.js';
import {monitorPage} from './browser-monitor.js';
let browserTrace;
import { observe, snapshot, recentRequests } from './observations.js';
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { bundled, parseModel, executeModel } from './replay/integration.js';
import { previousRecording, DATA_DIR, PATHS, SESSION_DIR, saveApi, saveBehavior, saveWorkflow, saveReplay, listApis, listBehaviors, listWorkflows, listReplays } from './store.js';
import { redactObject, redactHeaders, safeUrl } from './security.js';

let context, page, browserInfo, recording=false, activeWorkflow=null, exploring=false;
const liveRequests=new Map();
const requestMap=new WeakMap();
const attached=new WeakMap();
const managed=new Set();
let replayTab;
export async function stopReplay(){
  if(replayState.active&&compatibleStatus()?.busy){closeCompatible();return}
  if(!replayState.active||!replayTab)throw Error('回放页尚未就绪或已结束');
  await replayTab.close();
}
function manage(tab){
  if(managed.has(tab))return;
  managed.add(tab);
  tab.once('close',()=>{
    managed.delete(tab);
    if(page===tab&&!replayState.active&&!activeWorkflow)page=[...managed].at(-1);
  });
}
function syncDocks(){
  for(const p of managed)if(!p.isClosed())void updateDock(p);
}
async function prepareReplayTab(startUrl){
  const existing=!!context;
  await launchBrowser(null,false,startUrl);
  const source=page;
  if(existing||source.url()!=='about:blank'){
    const next=await newReplayTab(source,startUrl);
    await attachPage(next);
    if(next.isClosed()||next.url()!=='about:blank')throw Error('回放标签页不可用');
    manage(next);
    page=next;
  }else note('replay','replay.tab','新窗口首个空白标签用于回放',{preserved:false},'ok');
  replayTab=page;
  await page.bringToFront();
  syncDocks();
}
const saving=new Set();
const MAX_CAPTURE=150000;
const state={explore:{running:false,visited:0,completed:0,maxPages:0,currentUrl:null,errors:[]},lastSnapshot:null};
const now=()=>new Date().toISOString();
const hashName=s=>Buffer.from(String(s)).toString('base64url').slice(0,100);

function selectorFor(el) {
  if (!el || el.nodeType!==1) return null;
  if (el.id) return `#${CSS.escape(el.id)}`;
  const parts=[]; let n=el;
  while(n && n.nodeType===1 && parts.length<7) {
    let p=n.tagName.toLowerCase();
    const test=n.getAttribute('data-testid'); const name=n.getAttribute('name');
    if(test) p+=`[data-testid="${CSS.escape(test)}"]`;
    else if(name) p+=`[name="${CSS.escape(name)}"]`;
    else if(n.classList?.length) p+='.'+[...n.classList].slice(0,2).map(x=>CSS.escape(x)).join('.');
    const parent=n.parentElement;
    if(parent){const same=[...parent.children].filter(x=>x.tagName===n.tagName);if(same.length>1)p+=`:nth-of-type(${same.indexOf(n)+1})`;}
    parts.unshift(p); n=parent;
  }
  return parts.join(' > ');
}

async function pageSnapshot(p=page, label='snapshot') {
  if(!p || p.isClosed()) return null;
  const data=await p.evaluate(()=>{
    const cleanText=(s)=>String(s||'').replace(/\s+/g,' ').trim().slice(0,300);
    const interactives=[...document.querySelectorAll('button,a,input,textarea,select,[role="button"],[role="link"],[role="menuitem"],[role="tab"]')].slice(0,500).map((el,i)=>{
      const e=el; const type=e.getAttribute('type')||''; const marker=[e.getAttribute('name'),e.id,e.getAttribute('autocomplete'),e.getAttribute('placeholder')].filter(Boolean).join(' ');
      const sensitive=/password|hidden|file/i.test(type)||/password|token|secret|otp|csrf|验证码/i.test(marker);
      return {index:i,tag:e.tagName.toLowerCase(),role:e.getAttribute('role')||'',text:cleanText(e.innerText||e.textContent),ariaLabel:e.getAttribute('aria-label'),title:e.getAttribute('title'),placeholder:e.getAttribute('placeholder'),name:e.getAttribute('name'),id:e.id||null,type,disabled:e.disabled===true,value:sensitive?undefined:(('value' in e)?String(e.value).slice(0,300):undefined),checked:('checked' in e)?e.checked:undefined,outerHTML:e.outerHTML.slice(0,900)};
    });
    const body=document.body;
    let html=body?.outerHTML?.slice(0,80000)||'';
    html=html.replace(/(<input[^>]*(?:type=[\"']password[\"']|name=[\"'][^\"']*(?:token|secret|csrf|password)[^\"']*[\"'])[^>]*>)/gi,'[REDACTED-SENSITIVE-INPUT]');
    html=html.replace(/((?:token|secret|password|csrf|authorization|api[_-]?key)\s*[=:]\s*[\"'][^\"']+[\"'])/gi,'[REDACTED-SENSITIVE-ASSIGNMENT]');
    return {url:location.href,title:document.title,readyState:document.readyState,viewport:{width:innerWidth,height:innerHeight},scroll:{x:scrollX,y:scrollY},text:cleanText(body?.innerText).slice(0,12000),html,interactiveElements:interactives,links:[...document.querySelectorAll('a[href]')].slice(0,250).map(a=>({text:cleanText(a.innerText),href:a.href})),scripts:[...document.scripts].map(s=>s.src).filter(Boolean),stylesheets:[...document.querySelectorAll('link[rel="stylesheet"]')].map(s=>s.href)};
  });
  const id=`${Date.now()}-${randomUUID()}`;
  const file=path.join(PATHS.pages,`${id}.json`);
  const record={id,label,capturedAt:now(),...data};
  await fs.writeFile(file,JSON.stringify(record,null,2),'utf8');
  state.lastSnapshot={id,file,url:record.url,title:record.title};
  return {id,file:path.relative(SESSION_DIR,file),url:record.url,title:record.title,text:record.text,interactiveCount:record.interactiveElements.length};
}

async function clickShot(tab,eventId,phase){
  const shot=path.join(PATHS.pages,Date.now()+'-'+eventId+'-'+phase+'.png');
  try{
    await tab.screenshot({path:shot,fullPage:false,animations:'disabled',timeout:5000});
    return path.relative(SESSION_DIR,shot);
  }catch{
    note('record','screenshot.skipped','点击参考截图不可用',{phase},'warn',{trace:browserTrace});
    return null;
  }
}

async function recordBehavior(raw) {
  if(!recording || !activeWorkflow) return;
  const owner=activeWorkflow;
  const tab=page;
  const event={id:randomUUID(),timestamp:raw.timestamp||now(),kind:raw.kind,sensitive:!!raw.sensitive,url:safeUrl(raw.url||page?.url()),title:raw.title||'',target:raw.target||{},value:raw.sensitive?undefined:raw.value,detail:raw.detail||{},trace:{before:null,after:null,screenshotBefore:null,screenshotAfter:null,networkRequestIds:[]}};
  owner.steps.push(event);
  void updateDock(page);
  const info={workflowId:owner.id,step:owner.steps.length,action:event.kind,url:event.url};
  if(!event.sensitive && event.kind==='click'){
    const t=event.target;
    info.target={tag:t.tag,text:t.tag==='input'?undefined:String(t.text||'').slice(0,120),role:t.role};
  }
  const withShots=owner.screenshots===true&&event.kind==='click'&&!event.sensitive;
  const recorded=span('record','record.action','录制第 '+info.step+' 步 · '+event.kind,info,browserTrace);
  try {
    const before=await pageSnapshot(tab,'before:'+event.kind); event.trace.before=before?.file||null;
    if(withShots&&!tab.isClosed())event.trace.screenshotBefore=await clickShot(tab,event.id,'before');
  } catch {}
  await new Promise(resolve=>setTimeout(resolve,withShots?550:180));
  if(tab===page){
    try {
      if(!page || page.isClosed()) throw Error('closed');
      const after=await pageSnapshot(tab,'after:'+event.kind); event.trace.after=after?.file||null;
      if(withShots)event.trace.screenshotAfter=await clickShot(tab,event.id,'after');
      const apis=await listApis(); const t=Date.parse(event.timestamp);
      event.trace.networkRequestIds=[...new Set(apis.filter(a=>Date.parse(a.timestamp)>=t && Date.parse(a.timestamp)<=t+3000).map(a=>a.id))];
      event.trace.apiCorrelation=event.trace.networkRequestIds.length?'time-window candidates; not proven causal':'none observed';
    } catch {}
  }
  try{
    await saveBehavior(event);
    recorded({...info,traceRefs:event.trace},!event.trace.after?'warn':'ok');
  }catch(e){recorded({...info,error:e.message},'fail');throw e}
}

function attachPage(p){
  if(!attached.has(p))attached.set(p,installPage(p));
  return attached.get(p);
}
async function installPage(p) {
  monitorPage(p,()=>p===page?browserTrace:null);
  guardNavigation(p,()=>p===page?browserTrace:null,()=>{
    if(p!==page)return;
    if(activeWorkflow){recording=false;activeWorkflow.interrupted=pauseMessage;}
  });
  observe(p);
  await p.exposeBinding('__baEmit',async(source,raw)=>{
    if(goingBack||!recording || p!==page || /\/(login|signin|passport)(\/|$)/i.test(new URL(p.url()).pathname) || source.frame!==p.mainFrame() || !raw || typeof raw!=='object' || !['click','change','fill','navigation','submit','select','check','uncheck','enter'].includes(raw.kind))return;
    const op=recordBehavior(raw);
    saving.add(op);
    try { await op; } finally { saving.delete(op); }
  }).catch(()=>{});
  const setupRecording=function(popupDom,tools){
    const esc=s=>String(s).replace(/([ #;?%&,.+*~\':"!^$[\]()=>|/@])/g,'\\$1');
    const selector=el=>{if(!el||el.nodeType!==1)return null;if(el.id)return '#'+esc(el.id);let parts=[],n=el;while(n&&n.nodeType===1&&parts.length<7){let p=n.tagName.toLowerCase();const test=n.getAttribute('data-testid'),name=n.getAttribute('name');if(test)p+='[data-testid="'+test.replace(/"/g,'\\"')+'"]';else if(name)p+='[name="'+name.replace(/"/g,'\\"')+'"]';else if(n.classList.length)p+='.'+[...n.classList].slice(0,2).map(esc).join('.');const par=n.parentElement;if(par){const siblings=[...par.children].filter(x=>x.tagName===n.tagName);if(siblings.length>1)p+=':nth-of-type('+(siblings.indexOf(n)+1)+')';}parts.unshift(p);n=par;}return parts.join(' > ')};
    const sensitive=el=>{if(!el||tools.sensitive(el))return true;const type=(el.type||'').toLowerCase();const marker=[el.name,el.id,el.autocomplete,el.placeholder,el.getAttribute('aria-label')].filter(Boolean).join(' ');return ['password','hidden','file'].includes(type)||/password|token|secret|otp|csrf|验证码/i.test(marker)};
    const emit=(kind,el,extra={})=>{if(tools.verification())return;if(kind!=='navigation'&&el?.closest?.('[data-ba-dock]'))return;if(kind==='click'&&el){const a=el.closest('button,a,[role="button"],[role="link"],[role="menuitem"],input[type="submit"],input[type="button"],[aria-label][tabindex],[title][tabindex],.ant-modal-close,.el-dialog__headerbtn,[data-dismiss="modal"],[data-bs-dismiss="modal"]');if(a)el=a;}const s=kind!=='navigation'&&sensitive(el);const label=el&&(el.labels?.[0]?.innerText||'');const item={id:crypto.randomUUID(),timestamp:new Date().toISOString(),kind,url:location.href,title:document.title,target:el?{popup:popupDom([el]).popup,selector:selector(el),tag:el.tagName.toLowerCase(),role:el.getAttribute('role')||'',text:el.matches('textarea,select,input,form')?'':(el.innerText||el.textContent||'').trim().slice(0,180),ariaLabel:el.getAttribute('aria-label')||el.getAttribute('title')||el.querySelector('svg title')?.textContent||null,label,placeholder:el.getAttribute('placeholder'),name:el.getAttribute('name'),id:el.id||null,type:el.getAttribute('type'),list:kind==='click'&&!s?tools.listHint(el):undefined,href:el.href||null}: {},value:s||!['select','fill','change'].includes(kind)?undefined:(el&&('value'in el)?String(el.value).slice(0,500):undefined),sensitive:s,detail:extra};window.__baEmit?.(item)};
    // A single committed edit must precede its search action, even on fast
    // Enter/blur. Never append the browser's implicit click/submit a second time.
    const edits=new Set();
    let entered,submitted;
    const finish=el=>{
      if(!edits.delete(el)||!tools.input(el)||!el.isConnected||el.value.length>500||
         /^(?:Bearer |sk-[\w-]{12,}|eyJ[\w-]+\.)/i.test(el.value))return;
      emit('fill',el);
    };
    const flush=()=>[...edits].forEach(finish);
    document.addEventListener('input',e=>{
      if(e.isTrusted&&tools.input(e.target)&&!['checkbox','radio','select-one'].includes(e.target.type))edits.add(e.target);
    },true);
    document.addEventListener('blur',e=>finish(e.target),true);
    window.addEventListener('blur',flush);
    document.addEventListener('change',e=>{
      const el=e.target;
      if(!e.isTrusted||!tools.input(el))return;
      if(el.type==='select-one')emit('select',el);
      else if(el.type==='checkbox'||el.type==='radio')emit(el.checked?'check':'uncheck',el);
      else finish(el);
    },true);
    document.addEventListener('keydown',e=>{
      if(!e.isTrusted||e.key!=='Enter'||e.repeat||e.isComposing||e.keyCode===229||!tools.enter(e.target))return;
      flush();emit('enter',e.target);entered=e.target.form;
      setTimeout(()=>{entered=null},0);
    },true);
    document.addEventListener('click',e=>{
      const el=e.target;
      if(!e.isTrusted||!(el instanceof Element)||el.closest('[data-ba-dock]'))return;
      flush();
      if(el.closest('select,textarea,input:not([type=button]):not([type=submit])')||el.closest('label')?.control&&!el.closest('a,button'))return;
      const btn=el.closest('button,input[type=submit]');
      if(btn?.type==='submit'&&btn.form){
        if(entered===btn.form&&e.detail===0)return;
        submitted=btn.form;setTimeout(()=>{submitted=null},0);
      }
      emit('click',el);
    },true);
    document.addEventListener('submit',e=>{
      if(e.target===entered||e.target===submitted||tools.sensitive(e.target))return;
      emit('submit',e.target);
    },true);
    let last=location.href;
    const nav=()=>{if(last!==location.href){last=location.href;emit('navigation',null,{navigation:true})}};
    addEventListener('popstate',nav);const ps=history.pushState;history.pushState=function(...a){const r=ps.apply(this,a);setTimeout(nav,0);return r};const rs=history.replaceState;history.replaceState=function(...a){const r=rs.apply(this,a);setTimeout(nav,0);return r};
  };
  await p.addInitScript({content:'('+setupRecording.toString()+')('+popupDom.toString()+',('+pageTools.toString()+')());'});
  p.on('request',async req=>{
    if(p!==page||(!recording&&!exploring)) return;
    let u;try{u=new URL(req.url())}catch{return};if(!['http:','https:'].includes(u.protocol))return;
    const headers=req.headers();const body=req.postData();const id=randomUUID();
    const row={id,timestamp:now(),startedAtMs:Date.now(),url:safeUrl(req.url()),origin:u.origin,method:req.method(),resourceType:req.resourceType(),requestHeaders:redactHeaders(headers),requestBody:redactObject(parseBody(body)),status:null,responseHeaders:null,responseBody:null,failed:null,initiator:null,classification:classify(req.url(),req.resourceType()),evidence:{source:'browser-network',requestId:null}};
    liveRequests.set(id,{headers,body,row});
    requestMap.set(req,{id,headers,body,row});
    req.allHeaders().then(full=>Object.assign(headers,full)).catch(()=>{});
    await saveApi(row);
  });
  p.on('response',async res=>{
    const req=res.request();const live=requestMap.get(req);
    if(!live)return; const row=live.row;row.status=res.status();row.durationMs=Date.now()-row.startedAtMs;delete row.startedAtMs;row.responseHeaders=redactHeaders(await res.allHeaders().catch(()=>({})));
    const ct=row.responseHeaders['content-type']||'';
    if(/json|text|javascript|xml|graphql/i.test(ct)){row.responseBody=redactPayload((await res.text().catch(()=>'' )).slice(0,MAX_CAPTURE));row.responseSchema=schemaOf(row.responseBody);}
    row.requestSchema=schemaOf(row.requestBody);row.endpointKey=endpointKey(req.url());await saveApi(row);
  });
  p.on('requestfailed',async req=>{const live=requestMap.get(req);if(live){live.row.failed=req.failure()?.errorText||'request failed';await saveApi(live.row)}});
  const cdp=await p.context().newCDPSession(p).catch(()=>null);
  if(cdp){
    await observeNavigationReason(p,cdp).catch(e=>note('browser','navigation.unavailable','无法获取导航原因',{error:e.message},'warn'));
    await attachDock(p,cdp,()=>dockState(p),cmd=>handleDock(p,cmd)).catch(err=>note('browser','dock.error','无法挂载页内工具栏',{error:err.message},'warn'));
    await cdp.send('Network.enable',{maxTotalBufferSize:100000000,maxResourceBufferSize:5000000}).catch(()=>{});
    cdp.on('Network.requestWillBeSent',e=>{for(const live of liveRequests.values())if(live.row.url===safeUrl(e.request.url)&&live.row.method===e.request.method&&!live.row.evidence.requestId){live.row.evidence.requestId=e.requestId;live.row.initiator=e.initiator;break}});
  }
}
function parseBody(body){if(!body)return null;try{return redactObject(JSON.parse(body))}catch{return redactObject(String(body).slice(0,MAX_CAPTURE))}}
function redactPayload(body){try{return redactObject(JSON.parse(body))}catch{return redactObject(body)}}
function sanitizeSource(text){return String(text).replace(/((?:token|secret|password|passwd|authorization|api[_-]?key|client_secret)\s*[:=]\s*)([\"'][^\"']+[\"'])/gi,'$1\"[REDACTED]\"').replace(/Bearer\s+[A-Za-z0-9._~+\/-]+=*/gi,'Bearer [REDACTED]')}
function schemaOf(value){try{const x=typeof value==='string'?JSON.parse(value):value;const walk=(v,d=0)=>{if(d>4)return typeof v;if(Array.isArray(v))return {type:'array',items:v.length?walk(v[0],d+1):'unknown'};if(v&&typeof v==='object')return {type:'object',properties:Object.fromEntries(Object.entries(v).slice(0,80).map(([k,z])=>[k,walk(z,d+1)]))};return v===null?'null':typeof v};return walk(x)}catch{return null}}
function endpointKey(raw){try{const u=new URL(raw);return u.pathname.replace(/\b\d{2,}\b/g,':id').replace(/[0-9a-f]{16,}/gi,':hash')}catch{return raw}}
function classify(url,type){if(type==='image'||type==='font'||type==='stylesheet'||type==='media')return 'static';if(/analytics|track|collect|pixel|beacon/i.test(url))return 'telemetry';if(/login|logout|auth|token|session/i.test(url))return 'authentication';return 'candidate-api'}

export async function launchBrowser(url,headless=false,initialURL=url){
  if(compatibleStatus())throw Error('请先关闭兼容窗口');
  if(url&&(changing||activeWorkflow||exploring))throw Error('请先结束录制或探索再打开网址');
  if(!activeWorkflow)browserTrace=traceId();
  note('browser','browser.prepare',context?'复用浏览器会话':'准备启动浏览器',{url:initialURL,headless});
  const origin = initialURL ? new URL(initialURL).origin : '';
  const ignoreHTTPSErrors = !!origin && origin===process.env.REPLAY_TEST_ORIGIN;
  if (context && browserInfo.ignoreHTTPSErrors!==ignoreHTTPSErrors)
    throw new Error('请先点击「关闭受控窗口」再切换证书模式不同的网站');
  if(!context){const pref=(process.env.BROWSER_CHANNEL||'auto').toLowerCase();const candidates=pref==='chrome'?[['Google Chrome',{channel:'chrome'}]]:pref==='msedge'?[['Microsoft Edge',{channel:'msedge'}]]:pref==='chromium'?[['Playwright Chromium',{}]]:[['Google Chrome',{channel:'chrome'}],['Microsoft Edge',{channel:'msedge'}],['Playwright Chromium',{}]];const failures=[];
    for(const [name,opts] of candidates){try{const dir=path.resolve(DATA_DIR,'profiles',name.toLowerCase().replace(/\s+/g,'-'));await fs.mkdir(dir,{recursive:true});context=await chromium.launchPersistentContext(dir,{ignoreHTTPSErrors,headless,viewport:{width:1440,height:950},acceptDownloads:false,args:['--start-maximized'],...opts});browserInfo={name,headless,ignoreHTTPSErrors,channel:opts.channel||'chromium',version:context.browser()?.version?.()||'unknown',profile:dir};note('browser','browser.ready','浏览器已启动',{name,version:browserInfo.version,ignoreHTTPSErrors},'ok');break}catch(e){note('browser','browser.fallback','启动候选失败',{name,error:e.message},'warn');failures.push(`${name}: ${e.message}`);context=undefined}}
    if(!context)throw new Error('No supported browser could start. '+failures.join(' | '));
    const launched=context;
    launched.once('close',()=>{
      if (context===launched) {context=undefined;page=undefined;browserInfo=undefined;liveRequests.clear();}
    });
    context.on('page',p=>attachPage(p).catch(()=>{}));
  }
  if(!page || page.isClosed()) page=context.pages()[0]||await context.newPage();
  manage(page);await attachPage(page);if(url){
    const tab=page;
    challenges.delete(tab);
    resetGuard(page,url);
    const finish=span('browser','browser.goto','进入目标页面',{url});
    try{
      const response=await page.goto(url,{waitUntil:'domcontentloaded',timeout:60000});
      if(await tab.evaluate(pageTools,'verification').catch(()=>false)){
        challenges.add(tab);syncDocks();
        void checkPage(tab).catch(()=>{}).finally(()=>{challenges.delete(tab);syncDocks()});
      }
      finish({url:page.url(),title:await page.title(),http:response?.status()},response?.status()>=400?'warn':'ok');
    }catch(e){finish({url,error:e.message},'fail');throw e}
  }
  return currentPage();
}
export function getBrowserInfo(){return browserInfo}
export async function currentPage(){if(!page||page.isClosed())throw new Error('Browser is not open');return {url:page.url(),title:await page.title(),browser:browserInfo,recording,exploring}}
export async function closeBrowser(){closeCompatible();browserTrace=traceId();await context?.close();context=undefined;page=undefined;browserInfo=undefined;recording=false;activeWorkflow=null}
export async function refreshPage(){assertReady(page);if(!activeWorkflow)browserTrace=traceId();await page.reload({waitUntil:'domcontentloaded'});return currentPage()}

export async function exploreSite(maxPages=12){assertReady(page);if(!page)throw new Error('Open a URL first');if(exploring||recording)throw new Error('请先结束探索或录制');exploring=true;state.explore={running:true,visited:0,completed:0,maxPages:Math.max(1,Math.min(50,maxPages)),currentUrl:null,errors:[]};const origin=new URL(page.url()).origin;const start=page.url();const seen=new Set([start]);const queue=[start];
  browserTrace=traceId();
  try{
    while(queue.length && state.explore.completed<state.explore.maxPages){
      assertReady(page);
      const url=queue.shift();
      if(seen.has(url)&&url!==start)continue;
      seen.add(url);
      state.explore.currentUrl=url;
      state.explore.visited=seen.size;
      const index=seen.size;
      const finish=span('explore','explore.page','探索第 '+index+' 页 · '+new URL(url).pathname,
        {index,url,limit:state.explore.maxPages,queued:queue.length});
      try{
        const reuse=url===start&&page.url()===start;
        const res=reuse?null:await page.goto(url,{waitUntil:'domcontentloaded',timeout:25000});
        await page.waitForTimeout(700);
        assertReady(page);
        const tab=page;
        await checkPage(tab,hint=>{
          if(hint)challenges.add(tab);else challenges.delete(tab);
          state.explore.verification=!!hint;syncDocks();
        });
        if(new URL(tab.url()).origin!==origin)throw Error('验证后页面已离开起始站点');
        await attachPage(page);
        const snap=await pageSnapshot(page,'explore');
        const view=await snapshot(page).catch(e=>{
          note('explore','explore.skipped','跳过此页模型摘要',{url,reason:e.message},'warn');
        });
        state.explore.completed++;
        const links=await page.locator('a[href]').evaluateAll(as=>as.map(a=>a.href));
        const before=queue.length;
        for(const href of links){
          try{
            const u=new URL(href);
            if(u.origin===origin && /^https?:$/.test(u.protocol) && !seen.has(u.href) &&
                !/logout|signout/i.test(u.href) && !queue.includes(u.href))queue.push(u.href);
          }catch{}
        }
        finish({index,url,reuse,landed:page.url(),http:res?.status(),title:snap?.title,artifact:snap?.file,
          controls:snap?.interactiveCount,requestGroups:view?.apis.length,links:links.length,
          enqueued:queue.length-before,remaining:queue.length,next:queue[0]},res?.status()>=400?'warn':'ok');
      }catch(e){
        state.explore.errors.push(url+': '+e.message.slice(0,250));
        finish({index,url,error:e.message},'fail');
        if(state.explore.verification)break;
        assertReady(page);
      }
    }
  }finally{
    if(!state.explore.verification&&page&&!page.isClosed()&&!paused(page)&&page.url()!==start){
      const finish=span('explore','explore.return','返回探索起点',{start});
      try{await page.goto(start,{waitUntil:'domcontentloaded',timeout:30000});finish({url:page.url()})}
      catch(e){finish({error:e.message},'warn')}
    }
    exploring=false;void updateDock(page);
    state.explore.running=false;
    state.explore.currentUrl=null;
    browserTrace=null;
  }
  return {...state.explore,apiCount:(await listApis()).length,assetCount:(await fs.readdir(PATHS.assets)).length};}
export async function evidenceView(){
  assertReady(page);
  if(activeWorkflow||exploring||getReplayState().active) throw Error('请在录制、探索或回放结束后分析');
  return snapshot(page);
}
export function getExploreStatus(){return state.explore}

export async function harvestAssets(p=page){
  assertReady(p);
  if(!p)throw new Error('Browser not open');
  const current=await p.evaluate(()=>({
    html:document.documentElement.outerHTML,
    scripts:[...document.scripts].map(s=>s.src).filter(Boolean),
    inlineScripts:[...document.scripts].filter(s=>!s.src&&s.textContent?.trim()).map(s=>s.textContent),
    styles:[...document.querySelectorAll('link[rel="stylesheet"]')].map(s=>s.href),
    inlineStyles:[...document.querySelectorAll('style')].map(s=>s.textContent||'')
  }));
  const htmlFile=path.join(PATHS.assets,`page-${Date.now()}.html`);
  await fs.writeFile(htmlFile,sanitizeSource(current.html).slice(0,2000000),'utf8');
  const extracted=[];
  const candidates=[...new Set([...current.scripts,...current.styles])].filter(u=>{try{return new URL(u).origin===new URL(p.url()).origin}catch{return false}}).slice(0,100);
  const inspectText=(text)=>{
    const pathMatches=[...text.matchAll(/(?:['"`])((?:\/api\/|\/graphql\b|https?:\/\/[^'"`\s]+\/api\/)[^'"`\s]*)['"`]/g)].slice(0,500).map(m=>({path:m[1],context:text.slice(Math.max(0,m.index-220),Math.min(text.length,m.index+420))}));
    const symbols=[...text.matchAll(/(?:function\s+|const\s+|let\s+|var\s+)([A-Za-z_$][\w$]{1,80})\s*(?:=\s*(?:async\s*)?\(?|\()/g)].map(m=>m[1]).slice(0,300);
    return {apiPathCandidates:pathMatches,symbolCandidates:[...new Set(symbols)]};
  };
  for(let i=0;i<current.inlineScripts.length;i++){
    const text=sanitizeSource(current.inlineScripts[i]).slice(0,500000);const file=path.join(PATHS.assets,`inline-${Date.now()}-${i}.js`);await fs.writeFile(file,text,'utf8');extracted.push({url:p.url(),file:path.relative(SESSION_DIR,file),type:'inline-js',bytes:Buffer.byteLength(text),...inspectText(text)});
  }
  for(let i=0;i<current.inlineStyles.length;i++){
    const text=sanitizeSource(current.inlineStyles[i]).slice(0,300000);const file=path.join(PATHS.assets,`inline-${Date.now()}-${i}.css`);await fs.writeFile(file,text,'utf8');extracted.push({url:p.url(),file:path.relative(SESSION_DIR,file),type:'inline-css',bytes:Buffer.byteLength(text)});
  }
  for(const url of candidates){
    try{
      const response=await p.context().request.get(url,{timeout:15000});if(!response.ok())continue;
      const raw=(await response.text()).slice(0,2000000);const text=sanitizeSource(raw);const ext=new URL(url).pathname.endsWith('.css')?'css':'js';const file=path.join(PATHS.assets,`${hashName(url)}.${ext}`);await fs.writeFile(file,text,'utf8');
      const entry={url:safeUrl(url),file:path.relative(SESSION_DIR,file),type:ext,bytes:Buffer.byteLength(text),...inspectText(text)};
      const mapRef=text.match(/[#@]\s*sourceMappingURL=([^\s*]+)/);
      if(ext==='js'&&mapRef){try{const mapUrl=new URL(mapRef[1],url);if(mapUrl.origin===new URL(p.url()).origin){const mapResponse=await p.context().request.get(mapUrl.href,{timeout:15000});if(mapResponse.ok()){const mapRaw=await mapResponse.text();let mapObj=JSON.parse(mapRaw);if(Array.isArray(mapObj.sourcesContent))mapObj.sourcesContent=mapObj.sourcesContent.map(x=>typeof x==='string'?sanitizeSource(x):x);const mapFile=path.join(PATHS.assets,`${hashName(mapUrl.href)}.map.json`);await fs.writeFile(mapFile,JSON.stringify(mapObj),'utf8');entry.sourceMapFile=path.relative(SESSION_DIR,mapFile);entry.sourceMapSources=(mapObj.sources||[]).slice(0,300);}}}catch(e){entry.sourceMapError=String(e.message||e).slice(0,180)}}
      extracted.push(entry);
    }catch(e){extracted.push({url:safeUrl(url),error:String(e.message||e)})}
  }
  const indexFile=path.join(PATHS.evidence,`asset-index-${Date.now()}.json`);
  await fs.writeFile(indexFile,JSON.stringify({capturedAt:now(),page:p.url(),htmlFile:path.relative(SESSION_DIR,htmlFile),assets:extracted},null,2),'utf8');
  return {htmlFile:path.relative(SESSION_DIR,htmlFile),assetIndex:path.relative(SESSION_DIR,indexFile),assets:extracted.length,extracted};
}

let latestRecording=null,dockMessage='',dockResults='',dockFailed=false,fieldBusy=false,changing=false;
const summarize=rows=>rows.map(r=>r.label+' · '+r.values.length+' 项\n'+r.values.join('\n')).join('\n\n').slice(0,1400);
function dockState(p){
  if(!p||!managed.has(p)||!/^https?:/.test(p.url()))return null;
  const same=rec=>rec&&new URL(rec.startUrl).origin===new URL(p.url()).origin;
  const last=same(latestRecording)?latestRecording:null;
  const active=p===page&&same(activeWorkflow);
  return {recording:!!active,count:active?activeWorkflow.steps.length:0,playing:replayState.active,
    popupHint:replayState.active?replayState.popupHint:'',
    verification:challenges.has(p)||replayState.active&&replayState.phase==='verification',login:replayState.active&&replayState.phase==='login',replayTab:p===replayTab,
    busy:exploring||replayState.active||changing||fieldBusy||!!(activeWorkflow&&!active),
    step:replayState.step||0,total:replayState.active?replayState.total:last?.steps.length,
    latest:last?.name,id:last?.id,message:challenges.has(p)?verificationHint:replayState.active&&['verification','login'].includes(replayState.phase)?(replayState.prompt||'请在回放页登录后继续'):(active||last)?dockMessage:'',failed:dockFailed,
    results:active||last?dockResults:''};
}
async function recordField(cmd,preview=false){
  const wf=activeWorkflow,p=page;
  if(!recording||!wf||!p||new URL(wf.startUrl).origin!==new URL(p.url()).origin)throw Error('请在录制的同一站点保存标签');
  if(fieldBusy)throw Error('正在保存标签');
  fieldBusy=true;
  try{
    const target=fieldTarget(cmd.selector,preview&&!cmd.label?'预览':cmd.label);
    if(!preview&&wf.steps.some(s=>s.kind==='extract'&&s.target?.label===target.label))throw Error('标签名已存在，请换一个名称');
    const url=p.url();
    let values;
    try{values=await readField(p,target,1400)}
    catch(e){
      if(preview&&e.message.includes('未命中')&&p.url()===url){
        const suggestion=await suggestDialogPath(p,target.selector);
        if(suggestion)return {suggestion:suggestion.selector,preview:'原路径未命中。已改为弹窗内唯一匹配，请核对后保存：\n'+suggestion.values[0].slice(0,800)};
      }
      throw e;
    }
    if(preview)return {preview:'命中 '+values.length+' 项\n'+values.join('\n').slice(0,800)};
    await bindDialog(p,target);
    if(wf!==activeWorkflow||!recording||p!==page||p.url()!==url)throw Error('网页或录制已经变化，请重试');
    const row={id:randomUUID(),timestamp:now(),kind:'extract',target,url:safeUrl(url),detail:{count:values.length}};
    const step=wf.steps.push(row);
    try{
      const stored=await saveValues({workflowId:wf.id,step,target,values,url});
      await saveBehavior(row);
      dockResults=summarize([stored]);dockMessage='已保存标签「'+target.label+'」· 第 '+step+' 步';
    }catch(e){wf.steps.splice(wf.steps.indexOf(row),1);throw e}
    return {label:target.label,count:values.length,step};
  }finally{fieldBusy=false;void updateDock(p)}
}
async function handleDock(p,cmd){
  if(!managed.has(p)||p.isClosed()||exploring||replayState.active||changing||fieldBusy||(activeWorkflow&&page!==p))throw Error('当前页面正忙，请稍后重试');
  assertReady(p);
  page=p;
  if(cmd.op==='restore'){
    if(activeWorkflow)throw Error('请先结束当前录制');
    const origin=new URL(p.url()).origin;
    const prior=await previousRecording(origin);
    if(!prior)throw Error('未找到本站的历史录制，请先开始录制。');
    if(page!==p||new URL(p.url()).origin!==origin||activeWorkflow)throw Error('页面或录制状态已改变');
    if(!(await listWorkflows()).some(w=>w.id===prior.id))await saveWorkflow(prior);
    latestRecording=prior;dockMessage='已载入：'+prior.name+' · 请核对后回放';dockResults='';dockFailed=false;
    note('record','record.restored','载入本站历史录制',{id:prior.id,steps:prior.steps.length},'ok');
  }
  if(cmd.op==='back')return recordBack();
  if(cmd.op==='start')await startRecording(cmd.name||'录制 · '+new URL(p.url()).hostname,cmd.screenshots===true);
  if(cmd.op==='stop')await stopRecording();
  if(cmd.op==='preview'||cmd.op==='save')return recordField(cmd,cmd.op==='preview');
  if(cmd.op==='play'){
    if(!latestRecording||cmd.id!==latestRecording.id||!dockState(p)?.id)throw Error('请先保存本站录制');
    await replayWorkflow(latestRecording.id,true);
  }
}
export const recordBack=()=>transition(async()=>{
  if(!recording||!activeWorkflow||!page||replayState.active)throw Error('请先在操作页开始录制');
  const tab=page,url=tab.url();
  if(await tab.evaluate(pageTools,'verification'))throw Error(verificationHint);
  if(!activeWorkflow.steps.length||await tab.evaluate(()=>history.length)<2)throw Error('请先在录制中打开详情页');
  goingBack=true;
  try{
    await tab.goBack({waitUntil:'domcontentloaded',timeout:15000});
    const dest=new URL(tab.url());
    if(dest.origin!==new URL(url).origin||tab.url()===url)throw Error('没有返回到同站的不同页面，未记录后退');
    await recordBehavior({kind:'back',url,target:{url:safeUrl(dest.href),text:'后退'}});
  }finally{goingBack=false}
});
async function transition(fn){
  if(changing||fieldBusy)throw Error('录制状态正在更新，请稍后重试');
  changing=true;
  try{return await fn()}finally{changing=false;syncDocks()}
}
export const startRecording=(name,screenshots=false)=>transition(()=>beginRecording(name,screenshots===true));
export const stopRecording=()=>transition(endRecording);


async function beginRecording(name='Workflow',screenshots=false){assertReady(page);if(replayState.active)throw Error('回放中不能开始录制');if(!page)throw new Error('Open a browser page first');if(activeWorkflow||exploring)throw new Error('请先结束录制或探索');if(await page.evaluate(pageTools,'verification'))throw Error(verificationHint);browserTrace=traceId();await snapshot(page);const snap=await pageSnapshot(page,'workflow-start');assertReady(page);activeWorkflow={id:randomUUID(),name,screenshots,startedAt:now(),startUrl:page.url(),startTitle:await page.title(),startSnapshot:snap?.file,steps:[]};recording=true;dockMessage=dockResults='';dockFailed=false;void updateDock(page);note('record','record.ready','录制起点已锁定',{screenshots,workflowId:activeWorkflow.id,url:page.url(),name,artifact:snap?.file},'ok');return {recording:true,...activeWorkflow,steps:undefined}}
async function endRecording(){if(!activeWorkflow)throw new Error('No active recording');recording=false;const wf=activeWorkflow;await Promise.allSettled([...saving]);activeWorkflow=null;const final=wf.interrupted?null:await pageSnapshot(page,'workflow-end');const row={...wf,endedAt:now(),endUrl:wf.interrupted?undefined:page?.url(),endSnapshot:final?.file,steps:wf.steps,status:wf.interrupted?'interrupted':'recorded',...(wf.interrupted?{replaySafety:'unsafe_do_not_replay'}:{})};
  if(!row.interrupted&&['click','enter'].includes(row.steps.at(-1)?.kind))
    row.endPopup=await settledPopup(()=>page.locator('html').evaluateAll(popupDom));
  await saveWorkflow(row);
  if(!row.interrupted&&row.steps.length)latestRecording=row;
  else latestRecording=null;
  dockMessage=row.interrupted||(!row.steps.length?'没有录到动作，请重新录制':'已保存 · '+wf.name);
  dockFailed=!!row.interrupted;
  void updateDock(page);
  note('record','record.saved','录制已保存',{workflowId:wf.id,start:wf.startUrl,end:row.endUrl,steps:row.steps.length,artifact:final?.file},'ok',{trace:browserTrace});browserTrace=null;return row}
export async function listWorkflowData(){
  const rows=(await listWorkflows()).reverse();
  // The supplied example is virtual, not a recording in the user's export.
  return rows.some(w=>w.status==='model-proposed' && w.name===bundled.name && w.startUrl===bundled.startUrl)
    ? rows : [...rows,bundled];
}

export async function previewSelector(selector,type='css'){if(!page)throw new Error('Browser not open');const loc=type==='xpath'?page.locator(`xpath=${selector}`):page.locator(selector);const count=await loc.count();const samples=[];for(let i=0;i<Math.min(count,5);i++){const x=loc.nth(i);samples.push(await x.evaluate(el=>({tag:el.tagName,text:(el.innerText||el.textContent||'').trim().slice(0,200),html:el.outerHTML.slice(0,800)})))}return {page:{url:page.url(),title:await page.title()},selector,selectorType:type,count,samples,matched:count>0}}
export async function annotateSelector(selector,description,type='css'){
  if(type==='xpath'&&activeWorkflow)return recordField({selector,label:description});
  const preview=await previewSelector(selector,type);if(!preview.matched)throw new Error('Selector does not match the current page');const row={id:randomUUID(),timestamp:now(),kind:'selector-annotation',url:safeUrl(page.url()),target:{selector,selectorType:type,description},detail:preview};await saveBehavior(row);return row}

export async function apiList(){const rows=await listApis();const map=new Map();for(const row of rows){
  const key=row.method+' '+endpointKey(row.url);
  if(row.id!==map.get(key)?.id || row.status || row.failed)map.set(key,row);
}return [...map.values()].reverse()}
export async function apiDetail(id){return (await listApis()).filter(x=>x.id===id).at(-1)||null}
export async function testApi(id,confirmSideEffects=false){const rows=await listApis();const row=rows.find(x=>x.id===id);if(!row)throw new Error('API capture not found');const live=liveRequests.get(id);if(!live)throw new Error('Original live request is no longer in memory. Trigger the API again in the browser before testing.');const safe=['GET','HEAD','OPTIONS'].includes(row.method.toUpperCase());if(!safe&&!confirmSideEffects)throw new Error('Potentially mutating request. Explicit confirmation required.');const headers={...live.headers};for(const k of Object.keys(headers))if(['host','content-length','connection'].includes(k.toLowerCase()))delete headers[k];const start=Date.now();let result;try{const r=await context.request.fetch(row.url,{method:row.method,headers,data:live.body||undefined,timeout:30000,maxRedirects:5});const ct=r.headers()['content-type']||'';const body=/json|text|xml/i.test(ct)?(await r.text()).slice(0,50000):'[non-text response omitted]';result={id:randomUUID(),apiId:id,method:row.method,url:row.url,status:r.status(),ok:r.ok(),durationMs:Date.now()-start,contentType:ct,responseBody:redactPayload(body),testedAt:now(),sideEffectsConfirmed:!safe};}catch(e){result={id:randomUUID(),apiId:id,method:row.method,url:row.url,ok:false,error:String(e.message||e),durationMs:Date.now()-start,testedAt:now()}}await saveReplay(result);return result}
export const apiTestResults=async()=> (await listReplays()).filter(x=>x.type!=='workflow').reverse();

function expectedTextFromOutcome(value){const s=String(value||'');const m=s.match(/[“"]([^”"]{2,100})[”"]/);return m?.[1]||null;}
const loginPath=u=>/\/(login|signin|passport)(\/|$)/i.test(u.pathname);
async function waitForHumanLogin(expectedOrigin, timeoutMs=Number(process.env.LOGIN_TIMEOUT_MS||300000)){
  const deadline=Date.now()+timeoutMs;
  const looksLikeLogin=async()=>{
    try{return await page.evaluate(()=>{const visible=(el)=>!!el&&(el.getClientRects().length>0)&&getComputedStyle(el).visibility!=='hidden';return [...document.querySelectorAll('input[type="password"],input[autocomplete="one-time-code"],iframe[src*="captcha"]')].some(visible)||/login|signin|passport|auth/i.test(location.pathname)});}catch{return true;}
  };
  let since;
  while(Date.now()<deadline){
    assertReady(page);
    if(!page||page.isClosed())throw new Error('Browser was closed while waiting for manual login');
    const sameOrigin=(()=>{try{return new URL(page.url()).origin===expectedOrigin}catch{return false}})();
    if(sameOrigin&&!await looksLikeLogin()){
      since??=Date.now();if(Date.now()-since>=750)return;
    }else since=undefined;
    await page.waitForTimeout(250);
  }
  throw new Error('等待人工登录超时，请在回放标签页登录后再试');
}
let replayState = {active:false,phase:'idle'};
export const getReplayState = () => ({...replayState});
export async function replayWorkflow(id,confirmRisk=false){
  assertReady(page);
  if (changing || replayState.active || activeWorkflow || exploring) throw new Error('请等待当前回放、录制或探索结束');
  replayState={active:true,phase:'starting',workflowId:id,step:0};
  try {
    const wf=(await listWorkflowData()).find(w=>w.id===id);
    if(!wf) throw new Error('工作流不存在');
    if(wf.status==='recorded'&&!wf.driver)latestRecording=wf;
    Object.assign(replayState,{name:wf.name,total:wf.steps.length});
    browserTrace=traceId();
    dockMessage='';dockResults='';dockFailed=false;
    syncDocks();
    note('replay','replay.plan','载入回放计划',{id,name:wf.name,startUrl:wf.startUrl,steps:wf.steps.length,safety:wf.replaySafety});
    let result;
    if(wf.driver==='webview2'){
      if(context)throw Error('请先关闭 Playwright 受控窗口');
      result=await replayCompatible(wf,confirmRisk,patch=>Object.assign(replayState,patch));
    } else if(wf.status==='model-proposed'){
      if(compatibleStatus())throw Error('请先关闭兼容窗口');
      const getSession = async startUrl=>{
        await prepareReplayTab(startUrl);
        if(browserInfo.headless) throw new Error('请关闭无头会话后使用可见浏览器');
        return {page,context,onVerification:verificationStatus,channel:browserInfo.channel,ignoreHTTPSErrors:browserInfo.ignoreHTTPSErrors};
      };
      result=await executeModel(wf,confirmRisk,getSession,patch=>{Object.assign(replayState,patch);syncDocks()});
      await saveReplay(result);
    } else {
      if(compatibleStatus())throw Error('请先关闭兼容窗口');
      result=await replayRecording(wf,confirmRisk);
    }
    dockFailed=!result.ok;
    dockMessage=result.ok?'回放通过 · '+result.steps.length+' / '+(result.total||wf.steps.length)+' 步':'回放失败 · '+(result.error||'未知错误').split('\n')[0].slice(0,150);
    dockResults=summarize((await listValues()).filter(v=>v.runId===result.id));
    note('replay','replay.result',result.ok?'回放完成':'回放未通过',{id,passed:result.steps.filter(s=>s.ok).length,
      total:result.total||wf.steps.length,reportUrl:result.reportUrl,error:result.error},result.ok?'ok':'fail');
    Object.assign(replayState,{phase:result.ok?'passed':'failed',reportUrl:result.reportUrl,
      passed:result.steps.filter(s=>s.ok).length, error:result.error?.split('\n')[0]});
    return result;
  } catch (err) {
    dockFailed=true;dockMessage='回放失败 · '+err.message.split('\n')[0].slice(0,120);
    Object.assign(replayState,{phase:'failed',error:err.message});
    throw err;
  } finally { replayTab=null;replayState.active=false; replayState.finishedAt=now();browserTrace=null;if(page?.isClosed())page=[...managed].at(-1);syncDocks(); }
}

// Raw recorder events include change/submit/navigation, not proposal actions.
async function replayRecording(wf,confirmRisk){
  if(wf.replaySafety==='unsafe_do_not_replay')throw new Error('This workflow is marked unsafe_do_not_replay and cannot be executed.');
  if(['requires_confirmation','unknown'].includes(wf.replaySafety)&&!confirmRisk)throw new Error('This model-proposed workflow requires explicit human confirmation before replay.');
  await prepareReplayTab(wf.startUrl);
  const origin=new URL(wf.startUrl).origin;
  const run={id:randomUUID(),workflowId:wf.id,name:wf.name,startedAt:now(),startUrl:wf.startUrl,steps:[],ok:false,loginHandling:'manual'};
  const visited=new Set(),tab=page;
  const track=frame=>{if(frame===tab.mainFrame())visited.add(frame.url())};
  tab.on('framenavigated',track);
  try{
    if(page.url()!==wf.startUrl||wf.endUrl===wf.startUrl){
      await page.goto(wf.startUrl,{waitUntil:'domcontentloaded',timeout:60000});
    }
    await checkPage(tab,verificationStatus);
    const promptLogin=async dest=>{
      if(run.waitingForManualLogin)throw Error('登录未完成');
      run.waitingForManualLogin=true;
      const target=dest&&dest.origin===origin&&!dest.search&&!dest.hash&&!dest.username&&!dest.password&&
        !loginPath(dest)&&visited.has(dest.href);
      const prompt='请在回放页完成登录。'+(target?'登录后将返回 '+dest.pathname+'，不会重复已执行的点击。':'完成后自动继续。');
      Object.assign(replayState,{phase:'login',prompt});syncDocks();
      note('replay','login.waiting','等待回放页人工登录',{origin,step:replayState.step},'warn');
      await waitForHumanLogin(origin);
      if(target&&new URL(page.url()).pathname!==dest.pathname){
        note('replay','login.resume','登录后返回刚才访问过的页面',{url:dest.href});
        await page.goto(dest.href,{waitUntil:'domcontentloaded',timeout:30000});
      }
      run.waitingForManualLogin=false;run.manualLoginCompletedAt=now();
      Object.assign(replayState,{phase:'running',prompt:''});syncDocks();
      note('replay','login.check.completed','人工登录完成，继续核对步骤',{origin},'ok');
      return true;
    };
    const verifyRoute=async dest=>{
      await checkPage(tab,verificationStatus);
      if(dest.origin!==origin)throw Error('录制导航跨越站点，已停止');
      const arrived=u=>u.origin===origin&&u.pathname===dest.pathname&&u.hash===dest.hash;
      await page.waitForURL(u=>arrived(u)||loginPath(u),{timeout:12000,waitUntil:'domcontentloaded'});
      if(loginPath(new URL(page.url()))&&!loginPath(dest))await promptLogin(dest);
      await page.waitForURL(arrived,{timeout:12000,waitUntil:'domcontentloaded'});
    };
    if(loginPath(new URL(page.url()))||await page.locator('input[type=password]:visible,input[autocomplete=one-time-code]:visible').count())
      await promptLogin(new URL(wf.startUrl));
    for(let i=0;i<wf.steps.length;i++){
      assertReady(page);
      const s=wf.steps[i],kind=s.kind||s.action;
      Object.assign(replayState,{phase:'running',step:i+1,action:kind});
      syncDocks();
      const finish=span('replay','recorded.step','回放第 '+(i+1)+' 步 · '+kind,{index:i+1,kind,url:page.url()});
      const r={index:i+1,kind,target:s.target,expectedOutcome:s.expectedOutcome||s.detail?.expectedOutcome||'',ok:false};
      try{
        await checkPage(tab,verificationStatus);
        if(kind==='back'){
          const dest=new URL(s.target.url);
          if(dest.origin!==origin)throw Error('禁止跨站后退');
          await verifyRoute(new URL(s.url));
          if(await tab.evaluate(()=>history.length)<2)throw Error('没有可返回的历史页面');
          await tab.goBack({waitUntil:'domcontentloaded',timeout:15000});
          await checkPage(tab,verificationStatus);
          if(new URL(tab.url()).href===s.url)throw Error('后退未改变页面，已停止');
          await verifyRoute(dest);
          r.locatedBy='history.back';
        }else if(kind==='extract'&&s.target?.selectorType==='xpath'){
          const dest=new URL(s.url,wf.startUrl);
          await verifyRoute(dest);
          const values=await readField(page,s.target,Number(process.env.STEP_TIMEOUT_MS||12000),{gate:()=>checkPage(tab,verificationStatus)});
          const saved=await saveValues({workflowId:wf.id,runId:run.id,step:i+1,target:s.target,values,url:page.url()});
          r.field={label:saved.label,count:values.length,id:saved.id};r.locatedBy='xpath';
        }else if(kind==='navigation'){
          // Navigation is an observed consequence of the preceding UI action, not another action.
          if(s.url){
            const dest=new URL(s.url,wf.startUrl);
            await verifyRoute(dest);
          }
          r.note='已核对录制路由，不重复跳转。';
        } else if(kind==='navigate') {
          const destination=s.value||s.target?.url;
          if(!destination)throw new Error('navigate step is missing a URL');
          const absolute=new URL(destination,wf.startUrl).href;
          await page.waitForURL(url=>url.href===absolute||url.pathname===new URL(absolute).pathname,{timeout:12000}).catch(async()=>{
            if(page.url()!==absolute && new URL(page.url()).pathname!==new URL(absolute).pathname)
              throw new Error(`Expected navigation to ${absolute}, but current URL is ${page.url()}. The preceding UI action may not have navigated.`);
          });
          r.note='Verified URL consequence; did not replace the recorded click with direct navigation.';
        } else {
          if(s.sensitive)throw Error('敏感操作需要人工完成，请在登录后重新录制');
          if(s.target?.rowHref)await verifyRoute(new URL(s.url));
          const found=await locateRecorded(page,s,origin,async()=>{
            if(run.manualLoginCompletedAt)throw Error('登录状态仍无效，已停止以免重复执行');
            return promptLogin(new URL(s.url||wf.startUrl,wf.startUrl));
          },hint=>{
            Object.assign(replayState,{popupHint:hint,action:hint||kind});
            syncDocks();
          },()=>checkPage(tab,verificationStatus));
          const loc=found.locator;r.locatedBy=found.matchedBy;
          if(['enter','fill','select','check','uncheck'].includes(kind)&&!await loc.evaluate(pageTools,kind))
            throw Error('表单已变化或包含敏感字段，已停止');
          if(kind==='click'){
            await loc.scrollIntoViewIfNeeded({timeout:10000});await loc.click({timeout:15000});
          } else if(kind==='assert_visible'||kind==='wait_for'){
            await loc.waitFor({state:'visible',timeout:15000});
          } else if(kind==='assert_text'){
            const expected=String(s.value??expectedTextFromOutcome(s.expectedOutcome)??'');
            const actual=await loc.innerText();if(!expected||!actual.includes(expected))throw new Error(`Expected text "${expected}" not found in target.`);
          } else if(kind==='extract') r.extracted=await loc.innerText();
          else if(kind==='fill'){
            if(s.value===undefined||(/^\s*\{\{[^}]+\}\}\s*$/.test(String(s.value))))throw new Error('This step needs a runtime input value; placeholder was not executed');
            await loc.fill(String(s.value));
          } else if(kind==='enter')await loc.press('Enter');
          else if(kind==='select') await loc.selectOption(String(s.value));
          else if(kind==='change'){
            if(s.target?.type==='checkbox') (s.value===true||s.value==='true')?await loc.check():await loc.uncheck();
            else if(s.target?.type==='radio')await loc.check();
            else if((s.target?.tag||'').toLowerCase()==='select')await loc.selectOption(String(s.value));
          } else if(kind==='check')await loc.check();
          else if(kind==='uncheck')await loc.uncheck();
          else if(kind==='submit')await loc.evaluate(el=>{if(el instanceof HTMLFormElement)el.requestSubmit();else el.closest('form')?.requestSubmit();});
          else throw new Error(`Unsupported replay action: ${kind}`);
        }
        await page.waitForLoadState('domcontentloaded',{timeout:2500}).catch(()=>{});
        await page.waitForTimeout(350);
        await checkPage(tab,verificationStatus);
        if(s.target?.rowHref)await verifyRoute(new URL(s.target.rowHref));
        assertReady(page);
        if(new URL(page.url()).origin!==origin)throw Error('页面已离开录制站点');
        if(i===wf.steps.length-1&&wf.endPopup)
          await settledPopup(()=>page.locator('html').evaluateAll(popupDom),wf.endPopup);
        r.ok=true;r.afterUrl=page.url();r.afterTitle=await page.title();
        const expected=expectedTextFromOutcome(r.expectedOutcome);
        if(expected && ['click','navigate','wait_for'].includes(kind)){
          const visible=await page.getByText(expected,{exact:false}).first().isVisible().catch(()=>false);
          r.expectedText=expected;r.expectedTextVisible=visible;
          if(!visible)r.validationWarning=`Expected page text not observed: ${expected}`;
        }
        finish({index:i+1,url:page.url(),locatedBy:r.locatedBy,warning:r.validationWarning},r.validationWarning?'warn':'ok');
      }catch(e){finish({index:i+1,error:e.message},'fail');r.error=String(e.message||e);r.afterUrl=page.url();r.afterTitle=await page.title().catch(()=>null);run.steps.push(r);throw new Error(`Step ${i+1} (${kind}) failed: ${r.error}`)}
      run.steps.push(r);
    }
    run.ok=true;
  }catch(e){run.error=String(e.message||e)}
  tab.off('framenavigated',track);
  run.finishedAt=now();run.finalUrl=tab.url();await saveReplay({type:'workflow',...run});return run;
}
export async function importWorkflowProposals(payload){
  const imported=parseModel(payload);
  for(const row of imported) await saveWorkflow(row);
  note('replay','workflow.imported','工作流已导入',{workflows:imported.map(w=>({id:w.id,name:w.name,steps:w.steps.length,safety:w.replaySafety}))},'ok');
  return {imported:imported.length,workflows:imported};
}
export const workflowRuns=async()=> (await listReplays()).filter(x=>x.type==='workflow').reverse();

export async function exportModelHandoff(){const apis=await listApis(),behaviors=await listBehaviors(),workflows=await listWorkflows();const pageFiles=await fs.readdir(PATHS.pages);const assetFiles=await fs.readdir(PATHS.assets);const manifest={schemaVersion:'1.0.0',sessionId:path.basename(SESSION_DIR),createdAt:now(),siteOrigin:page?new URL(page.url()).origin:null,counts:{apiCaptures:apis.length,behaviorEvents:behaviors.length,workflows:workflows.length,pageSnapshots:pageFiles.length,assets:assetFiles.length},sensitiveDataPolicy:'Secrets redacted at collection. Browser live auth headers are intentionally excluded from model handoff.',files:['api-captures.jsonl','behavior-traces.jsonl','workflows.jsonl','pages/*.json','pages/*.png','assets/*','evidence/*','schemas/*.json','MODEL_TASK.md','COPY_PASTE_PROMPT.txt','manifest.json']};await fs.writeFile(path.join(SESSION_DIR,'api-captures.jsonl'),apis.map(x=>JSON.stringify(x)).join('\n')+'\n','utf8');await fs.writeFile(path.join(SESSION_DIR,'behavior-traces.jsonl'),behaviors.map(x=>JSON.stringify(x)).join('\n')+'\n','utf8');await fs.writeFile(path.join(SESSION_DIR,'workflows.jsonl'),workflows.map(x=>JSON.stringify(x)).join('\n')+'\n','utf8');await fs.writeFile(path.join(SESSION_DIR,'manifest.json'),JSON.stringify(manifest,null,2),'utf8');await fs.copyFile(path.resolve('prompts/MODEL_TASK.md'),path.join(SESSION_DIR,'MODEL_TASK.md'));
  await fs.copyFile(path.resolve('prompts/COPY_PASTE_PROMPT.txt'),path.join(SESSION_DIR,'COPY_PASTE_PROMPT.txt'));
  await fs.mkdir(path.join(SESSION_DIR,'schemas'),{recursive:true});
  await fs.copyFile(path.resolve('schemas/model-analysis.schema.json'),path.join(SESSION_DIR,'schemas/model-analysis.schema.json'));
  await fs.copyFile(path.resolve('schemas/workflow-proposals.schema.json'),path.join(SESSION_DIR,'schemas/workflow-proposals.schema.json'));
  const zipPath=path.join(SESSION_DIR,`browser-agent-handoff-${Date.now()}.zip`);const {default:archiver}=await import('archiver');const fsSync=await import('node:fs');await new Promise((resolve,reject)=>{const out=fsSync.createWriteStream(zipPath);const arc=archiver('zip',{zlib:{level:6}});out.on('close',resolve);arc.on('error',reject);arc.pipe(out);for(const name of ['manifest.json','MODEL_TASK.md','COPY_PASTE_PROMPT.txt','api-captures.jsonl','behavior-traces.jsonl','workflows.jsonl'])arc.file(path.join(SESSION_DIR,name),{name});for(const dir of ['pages','assets','evidence','schemas'])arc.directory(path.join(SESSION_DIR,dir),dir);arc.finalize()});return {zipPath,downloadName:path.basename(zipPath),manifest};}
export async function dashboardState(){return {navigationPause:pauseDescription(paused(page)),pausedEntry:paused(page)?.entry,observed:recentRequests(page),browser:browserInfo,recording:!!activeWorkflow,activeWorkflow:activeWorkflow?{id:activeWorkflow.id,name:activeWorkflow.name,startUrl:activeWorkflow.startUrl,steps:activeWorkflow.steps.length}:null,explore:state.explore,counts:{apis:(await listApis()).length,behaviors:(await listBehaviors()).length,workflows:(await listWorkflowData()).length,assets:await fs.readdir(PATHS.assets).then(x=>x.length).catch(()=>0)}}}

// In-process access for integration tests; not exposed through the HTTP API.
export const controlledPage = () => page;
