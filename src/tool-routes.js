import path from 'node:path';
import {catalog,candidates,callTool,intent,render,publish} from './toolbox.js';
import {connect,status,stop} from '../bridge/channels.js';

export function mountTools(app,root){
  const route=fn=>async(req,res)=>{
    res.set('Cache-Control','no-store');
    const via=req.get('X-Browser-Agent');
    if(req.method==='POST'&&via!=='dashboard'&&!(via==='mcp'&&req.path==='/tools/call'))return res.status(403).json({error:'只允许本机控制台操作'});
    try{res.json(await fn(req.body||{},via))}
    catch(e){res.status(400).json({error:/^[\u4e00-\u9fff]/.test(e.message)?e.message.slice(0,140):'本地服务异常，请检查连接'})}
  };
  app.get('/tools',(_q,r)=>r.sendFile(path.join(root,'toolbox.html')));
  app.get('/tools/list',route(catalog));
  app.get('/tools/status',route(async()=>({channels:status(),tools:await catalog(),
    workflows:(await candidates()).map(({id,name,description,start,at})=>({id,name,description,start,at}))})));
  app.post('/tools/publish',route(async({name,enable})=>{await publish(name,enable);return catalog()}));
  app.post('/tools/channel',route(async({key,action,id,secret})=>{
    if(action==='connect')await connect(key,id,secret);
    else if(action==='disconnect')stop(key);
    else throw Error('无效操作');
    return status();
  }));
  app.post('/tools/call',route(async(body,via)=>{
    if(Object.keys(body).some(k=>!['name','limit','question'].includes(k)))throw Error('不允许其他参数');
    const {name,limit}=body.question&&via==='dashboard'?intent(body.question):body;
    const result=await callTool(name,limit,via);
    return {result,reply:render(result)};
  }));
}
