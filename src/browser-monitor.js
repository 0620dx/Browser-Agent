import {event,span} from './monitor.js';
import {randomUUID} from 'node:crypto';

export function monitorPage(page, activity){
  const tab=randomUUID().slice(0,8);
  const ongoing=new WeakMap();
  const frame=()=>({trace:activity()||'tab-'+tab});
  let previous='';
  const navigation=(type,title)=>{
    const url=page.url();
    if(!/^https?:/.test(url))return;
    event('browser',type,title,{tab,url,from:type==='page.route'?previous:undefined},'info',frame());
    previous=url;
  };
  page.on('framenavigated',f=>{if(f===page.mainFrame())navigation('page.route','主页面地址变化')});
  page.on('domcontentloaded',()=>navigation('page.dom','DOM 就绪'));
  page.on('load',()=>navigation('page.load','页面加载完成'));
  page.on('close',()=>event('browser','page.close','标签页已关闭',{tab},'info',frame()));
  page.on('crash',()=>event('browser','page.crash','标签页异常退出',{tab},'fail',frame()));
  page.on('console',msg=>{
    if(!['error','warning'].includes(msg.type()))return;
    const {url,lineNumber,columnNumber}=msg.location();
    event('browser','page.console','页面控制台 · '+msg.type(),{tab,page:page.url(),
      source:/^https?:/.test(url)?url:undefined,line:lineNumber+1,column:columnNumber+1,
      note:'未收集原始控制台文本'},msg.type()==='error'?'fail':'warn',frame());
  });
  page.on('pageerror',e=>event('browser','page.error','页面脚本异常',{tab,url:page.url(),name:e.name,message:e.message.slice(0,400)},'fail',frame()));
  page.on('request',req=>{
    if(!['document','xhr','fetch'].includes(req.resourceType())||!/^https?:/.test(req.url()))return;
    if(!URL.canParse(req.url()))return;
    const url=new URL(req.url());
    const meta={tab,kind:req.resourceType(),method:req.method(),url:req.url(),page:page.url(),
      queryFields:[...new Set(url.searchParams.keys())].map(k=>/^[\w.-]{1,40}$/.test(k)?k:'…')};
    const finish=span('network','http',req.method()+' '+url.host+url.pathname,meta,frame().trace);
    ongoing.set(req,{finish,meta});
  });
  page.on('response',response=>{
    const active=ongoing.get(response.request());
    if(active)active.status=response.status();
  });
  page.on('requestfinished',req=>{
    const active=ongoing.get(req);
    if(!active)return;
    ongoing.delete(req);
    active.finish({...active.meta,http:active.status},active.status>=400?'fail':'ok');
  });
  page.on('requestfailed',req=>{
    const active=ongoing.get(req);
    if(!active)return;
    ongoing.delete(req);
    const error=req.failure()?.errorText;
    active.finish({...active.meta,http:active.status,error},error==='net::ERR_ABORTED'?'warn':'fail');
  });
}
