// Local development telemetry. Never accept event records from the dashboard or target site.
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID, createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

const scope=new AsyncLocalStorage();
const listeners=new Set();
const recent=[];
const filePattern=/^\d{8}T\d{9}Z-[a-f\d]{8}$/;
let directory,session,seq=0,writer,writeError='',bytes=0;
const hidden='[REDACTED]';
const sensitive=/^(?:authorization|proxy-authorization|set-cookie|cookie|headers?|api[_-]?key|key|password|passwd|access[_-]?token|refresh[_-]?token|token|secret|signkey|signature|sessionid|csrf|otp|value|requestBody|responseBody|reasoning_content)$/i;
export const digest=s=>createHash('sha256').update(s).digest('hex');
export function cleanLog(value, depth=0){
  if(depth>14)return '[depth limit]';
  if(Array.isArray(value))return value.slice(0,200).map(v=>cleanLog(v,depth+1));
  if(value && typeof value==='object'){
    const out=Object.create(null);
    for(const [k,v] of Object.entries(value)){
      if(sensitive.test(k))out[k]=hidden;
      else if((k==='error'||k==='message')&&typeof v==='string')out[k]=cleanLog(v.split(/[\r\n]/,1)[0].slice(0,600),depth+1);
      else if(k==='content' && typeof v==='string' && /^\s*[\[{]/.test(v)){
        try{
          const obj=JSON.parse(v), safe=cleanLog(obj,depth+1);
          out[k]=JSON.stringify(obj)===JSON.stringify(safe)?v:JSON.stringify(safe);
        }catch{out[k]=cleanLog(v,depth+1)}
      }else out[k]=cleanLog(v,depth+1);
    }
    return out;
  }
  if(typeof value!=='string')return value;
  return value.slice(0,180000)
    .replace(/(https?:\/\/)[^/\s"'<>]+@/ig,'$1')
    .replace(/(https?:\/\/[^?#\s"'<>]+)[?#][^\s"'<>]*/ig,'$1')
    .replace(/\b(?:bearer|basic)\s+[a-z0-9._~+/=-]+|\bsk-[a-z0-9_-]{8,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+/ig,hidden)
    .replace(/\b(?:cookie|set-cookie|authorization)\s*[:=]\s*[^\r\n]*/ig,hidden)
    .replace(/((?:api[_-]?key|token|password|passwd|secret|signkey|验证码|密码)["']?\s*[:=：]\s*)(?:"[^"]*"|'[^']*'|[^\r\n,;]+)/ig,'$1'+hidden)
    .replace(/(\/(?:token|signkey|secret|password|session|reset-password)\/)[^/?#\s"']+/ig,'$1'+hidden)
    .replace(/[\w.+-]{1,128}@[\w.-]{1,180}\.\w+/g,'[email]');
}
function badDisk(e){
  writeError=e.code||'write error';
  console.error('Monitor log unavailable:',writeError);
}
function openFile(){
  writer?.end();
  recent.length=0;
  session=new Date().toISOString().replace(/[-:.]/g,'')+'-'+randomUUID().slice(0,8);
  bytes=0;
  writer=fs.createWriteStream(path.join(directory,session+'.jsonl'),{flags:'ax',mode:0o600});
  writer.on('error',badDisk);
}
export const logRef=()=>({session,seq});
export const traceId=()=>scope.getStore()?.trace;
export const withTrace=(trace,fn)=>scope.run({trace},fn);
export function event(area,type,title,detail={},status='info',extra={}){
  if(!directory)return;
  try{
    const row=cleanLog({seq:++seq,at:new Date().toISOString(),area,type,title,status,
      trace:extra.trace||traceId()||'service',durationMs:extra.durationMs,detail});
    const line=JSON.stringify(row)+'\n';
    const size=Buffer.byteLength(line);
    if(bytes+size>16*1024*1024)openFile();
    if(!writer.destroyed)writer.write(line);
    bytes+=size;
    recent.push({row,size});
    let limit=0;
    for(let i=recent.length-1;i>=0;i--){
      limit+=recent[i].size;
      if(limit>6*1024*1024||recent.length-i>1500){recent.splice(0,i+1);break}
    }
    const frame='id: '+session+':'+row.seq+'\ndata: '+JSON.stringify(row)+'\n\n';
    for(const client of listeners){
      if(client.destroyed || client.writableLength>8*1024*1024){listeners.delete(client);client.destroy();continue;}
      if(client.monitorSession!==session){
        client.monitorSession=session;
        client.write('event: sync\ndata: '+JSON.stringify({session,writeError,items:[]})+'\n\n');
      }
      client.write(frame);
    }
    return row.seq;
  }catch(e){console.error('Monitor event skipped:',e.name)}
}
export function span(area,type,title,detail={},trace=traceId()){
  const start=Date.now();
  const parent=event(area,type+'.start',title,detail,'start',{trace});
  return (data={},status='ok')=>event(area,type+'.end',title,{parent,...data},status,{trace,durationMs:Date.now()-start});
}
const commands={
  '/browser/open':['browser','打开网址'],'/browser/refresh':['browser','刷新页面'],'/browser/close':['browser','关闭浏览器'],
  '/explore':['explore','探索站点'],'/assets/harvest':['explore','采集静态资源'],
  '/recording/start':['record','开始录制'],'/recording/stop':['record','停止并保存录制'],
  '/ai/config':['model','配置 DeepSeek'],'/ai/preview':['model','生成发送预览'],'/ai/analyze':['model','分析并校验提案'],
  '/ai/import':['model','导入模型提案'],'/ai/local':['record','生成本地检查'],
  '/workflows/import':['replay','导入工作流'],'/replay':['replay','回放工作流'],'/test':['network','单次 API 测试'],
  '/handoff/export':['system','导出交接包'],'/selectors/preview':['browser','预览定位器'],'/selectors/annotate':['browser','标注定位器']
};
function action(req,res,next){
  if(req.method!=='POST')return next();
  const key=req.path.endsWith('/replay')?'/replay':req.path.endsWith('/test')?'/test':req.path;
  if(!Object.hasOwn(commands,key))return next();
  const trace=randomUUID().slice(0,12);
  withTrace(trace,()=>{
    const [area,label]=commands[key];
    // Capture only explicitly permitted command fields. Never serialize req.body or authentication.
    const input={route:req.path};
    if(key==='/browser/open')input.url=typeof req.body?.url==='string'&&/^https?:\/\//i.test(req.body.url)?req.body.url:'[invalid URL]';
    if(key==='/explore')input.maxPages=req.body?.maxPages;
    if(key==='/ai/config')input.mode=req.body?.clear?'clear':'verify';
    if(key==='/ai/analyze'||key==='/ai/import')input.ref=req.body?.id;
    const finish=span(area,'command',label,input,trace);
    const original=res.json;
    let result={};
    res.json=function(body){
      const {ok,error,reportUrl,imported,id,completed,visited,steps,assets,model,usage,errors}=body||{};
      result={ok,error,reportUrl,imported,id,completed,visited,steps:Array.isArray(steps)?steps.length:undefined,
        assets:typeof assets==='number'?assets:undefined,model,usage,errorCount:errors?.length};
      return original.call(this,body);
    };
    res.once('close',()=>{
      const failed=!res.writableFinished||res.statusCode>=400||result.ok===false;
      finish({...result,http:res.statusCode,interrupted:!res.writableFinished},failed?'fail':result.errorCount?'warn':'ok');
    });
    next();
  });
}
export function mountMonitor(app,root,dataDir){
  directory=path.join(dataDir,'monitor');
  try{fs.mkdirSync(directory,{recursive:true})}catch(e){badDisk(e)}
  openFile();
  app.use(action);
  app.get(['/monitor','/monitor.js','/monitor.css'],(req,res)=>{
    res.set({'Cache-Control':'no-store','X-Frame-Options':'SAMEORIGIN',
      'Content-Security-Policy':"default-src 'self'; connect-src 'self'; frame-ancestors 'self'; object-src 'none'; base-uri 'none'"});
    res.sendFile(path.join(root,req.path==='/monitor'?'monitor.html':req.path.slice(1)));
  });
  app.use('/debug',(_q,r,next)=>{r.set('Cache-Control','no-store');next()});
  app.get('/debug/model-history',async(_q,r)=>{
    r.set('Cache-Control','no-store');
    const files=(await fs.promises.readdir(directory,{withFileTypes:true})).filter(f=>f.isFile()&&f.name.endsWith('.jsonl')&&filePattern.test(f.name.slice(0,-6))).map(f=>f.name).sort().reverse().slice(0,12);
    const entries=[];
    for(const file of files){
      const requests=new Map(),found=[];
      if(file===session+'.jsonl'&&!writer.destroyed)await new Promise(done=>writer.write('',done));
      for await(const line of createInterface({input:fs.createReadStream(path.join(directory,file)),crlfDelay:Infinity})){
        if(!line.includes('model.request')&&!line.includes('model.response'))continue;
        try{
          const row=JSON.parse(line),d=row.detail;
          if(row.type==='model.request'){
            const input=JSON.parse(d.body.messages[1].content);
            if(input.task==='recorded-topics-v2')requests.set(row.seq,input);
          }
          if(row.type==='model.response'&&requests.has(d.parent)){
            const input=requests.get(d.parent);
            found.push({session:file.slice(0,-6),seq:row.seq,at:row.at,goal:input.goal,maximum:input.maximum,raw:d.content});
          }
        }catch{}
      }
      entries.push(...found.reverse());
      if(entries.length>=12)break;
    }
    r.json(entries.slice(0,12));
  });
  app.get('/debug/sessions',async(_q,r)=>{
    const files=(await fs.promises.readdir(directory,{withFileTypes:true}).catch(e=>{badDisk(e);return []}))
      .filter(f=>f.isFile()&&f.name.endsWith('.jsonl')&&filePattern.test(f.name.slice(0,-6)))
      .map(f=>f.name.slice(0,-6)).sort().reverse();
    r.json({session,files,writeError,seq});
  });
  app.get('/debug/log/:id',async(q,r)=>{
    if(!filePattern.test(q.params.id))return r.sendStatus(404);
    const file=path.join(directory,q.params.id+'.jsonl');
    if(!(await fs.promises.lstat(file).catch(()=>null))?.isFile())return r.sendStatus(404);
    if(q.params.id===session&&!writer.destroyed)await new Promise(resolve=>writer.write('',resolve));
    if(q.query.download==='1')return r.download(file);
    const rows=[];
    for await(const line of createInterface({input:fs.createReadStream(file),crlfDelay:Infinity})){
      try{rows.push(JSON.parse(line))}catch{/* incomplete final line */}
    }
    r.json(rows);
  });
  app.get('/debug/live',(q,r)=>{
    r.set({'Content-Type':'text/event-stream','Connection':'keep-alive','X-Accel-Buffering':'no'});
    r.flushHeaders();
    r.monitorSession=session;
    const [previous,id]=String(q.headers['last-event-id']||'').split(':');
    const cursor=previous===session?Number(id)||0:0;
    const items=recent.filter(x=>x.row.seq>cursor).map(x=>x.row);
    r.write('id: '+session+':'+seq+'\nevent: sync\ndata: '+JSON.stringify({session,writeError,items})+'\n\n');
    listeners.add(r);
    const timer=setInterval(()=>r.write('event: health\ndata: '+JSON.stringify({session,writeError})+'\n\n'),10000);
    r.once('close',()=>{clearInterval(timer);listeners.delete(r)});
  });
  event('system','service.start','监控已启动',{session,node:process.version},'ok');
}
