import * as lark from '@larksuiteoapi/node-sdk';
import {WSClient as WecomClient} from '@wecom/aibot-node-sdk';
import {randomUUID} from 'node:crypto';
import {event} from '../src/monitor.js';
import {callTool,intent,render,catalog} from '../src/toolbox.js';
const states=new Map(),seen=new Map(),last=new Map();
const mute=()=>{},logger={debug:mute,info:mute,warn:mute,error:mute,trace:mute,fatal:mute};
const env={feishu:['FEISHU_APP_ID','FEISHU_APP_SECRET'],wecom:['WECOM_BOT_ID','WECOM_BOT_SECRET']};
export function status(){
  return Object.entries(env).map(([key,vars])=>{
    const s=states.get(key);
    return {key,configured:vars.every(v=>!!process.env[v]),active:!!s?.close,state:s?.state||'未连接',received:s?.received||0,replied:s?.replied||0};
  });
}
function update(s,msg){
  if(states.get(s.key)!==s)return;
  s.state=msg;
  event('replay','tool.channel','机器人连接状态',{channel:s.key,msg});
}
export function stop(key){
  const s=states.get(key);
  states.delete(key);s?.close?.();
}
export function acceptable(key,kind,sender,id,body){
  if(!sender||!id||typeof body!=='string'||body.length>120||!body.trim())return false;
  const users=String(process.env[key.toUpperCase()+'_ALLOWED_USERS']||'').split(',').filter(Boolean);
  if(users.length&&!users.includes(sender))return false;
  if(kind!==(key==='feishu'?'p2p':'single'))return false;
  const now=Date.now();
  for(const map of [seen,last])for(const [k,t] of map)if(t<=now)map.delete(k);
  if(seen.has(key+':'+id)||last.has(key+':'+sender))return false;
  seen.set(key+':'+id,now+600000);last.set(key+':'+sender,now+4000);
  return true;
}
async function answer(s,kind,sender,id,body,reply){
  if(states.get(s.key)!==s||!acceptable(s.key,kind,sender,id,body))return;
  s.received++;
  let msg;
  try{
    if(/^(工具|帮助|help)$/i.test(body.trim())){
      const list=(await catalog()).filter(x=>x.name.startsWith('workflow_')).slice(0,8);
      msg='试试：程序员最新5条帖子、对比程序员最新3条帖子、全网搜索程序员帖子。'+list.map(x=>'\n'+x.description+'\n工具:'+x.name).join('');
    }else{
      const {name,limit}=intent(body);
      msg=render(await callTool(name,limit,s.key));
    }
  }catch(e){msg=e.message.slice(0,130)}
  if(states.get(s.key)!==s)return;
  try{
    await reply(msg);
    s.replied++;
    event('replay','tool.reply','机器人回复已确认',{channel:s.key},'ok');
  }catch{event('replay','tool.reply','回复失败，请检查机器人权限或连接',{channel:s.key},'warn')}
}
async function feishuInfo(appId,appSecret){
  const api=async(route,options)=>(await fetch('https://open.feishu.cn/open-apis/'+route,{
    ...options,redirect:'error',signal:AbortSignal.timeout(10000)})).json();
  const auth=await api('auth/v3/tenant_access_token/internal',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({app_id:appId,app_secret:appSecret})});
  if(!auth.tenant_access_token)return '飞书鉴权未通过 '+Number(auth.code);
  const info=await api('bot/v3/info/',{headers:{Authorization:'Bearer '+auth.tenant_access_token}});
  if(info.code===11205)return '11205 · 应用已鉴权，但尚未启用机器人能力';
  if(info.code||!info.bot?.open_id)return '无法确认机器人 '+Number(info.code);
  return '';
}
export async function connect(key,id,secret){
  if(!Object.hasOwn(env,key))throw Error('未知渠道');
  const [a,b]=env[key];
  if(!id&&!secret){id=process.env[a];secret=process.env[b]}
  if(typeof id!=='string'||typeof secret!=='string'||!id||!secret||id.length>180||secret.length>512)throw Error('请填写此渠道的 ID 和 Secret，或预先配置环境变量');
  if(states.get(key)?.close)throw Error('已有连接，请先断开');
  const s={key,received:0,replied:0,close:mute};
  states.set(key,s);update(s,'连接中');
  try{
    if(key==='feishu'){
      const problem=await feishuInfo(id,secret);
      if(states.get(key)!==s)return;
      if(problem){s.close=null;update(s,problem);return}
      const conf={appId:id,appSecret:secret,loggerLevel:lark.LoggerLevel.error,logger};
      const client=new lark.Client(conf);
      const ws=new lark.WSClient({...conf,onReady:()=>update(s,'已连接'),onError:()=>update(s,'连接异常，请断开后重试'),
        onReconnecting:()=>update(s,'断线重连中'),onReconnected:()=>update(s,'已连接')});
      s.close=()=>ws.close({force:true});
      const dispatcher=new lark.EventDispatcher({logger}).register({'im.message.receive_v1':async data=>{
        const m=data.message;
        if(data.sender?.sender_type!=='user'||m?.message_type!=='text')return;
        let body;try{body=JSON.parse(m.content).text}catch{return}
        void answer(s,m.chat_type,data.sender.sender_id?.open_id,m.message_id,body,async text=>{
          const r=await client.im.message.reply({path:{message_id:m.message_id},data:{msg_type:'text',content:JSON.stringify({text}),uuid:randomUUID()}});
          if(r.code!==0)throw Error('未确认发送');
        }).catch(mute);
      }});
      await ws.start({eventDispatcher:dispatcher});
    }else{
      const ws=new WecomClient({botId:id,secret,logger});
      s.close=()=>ws.disconnect();
      ws.on('authenticated',()=>update(s,'已连接'));
      ws.on('disconnected',()=>update(s,'连接已中断'));
      ws.on('error',()=>update(s,'连接异常，请检查配置'));
      ws.on('message.text',frame=>{
        const m=frame.body;
        void answer(s,m?.chattype,m?.from?.userid,m?.msgid,m?.text?.content,async text=>{
          const r=await ws.replyStream(frame,randomUUID(),text,true);
          if(r?.errcode)throw Error('未确认发送');
        }).catch(mute);
      });
      ws.connect();
    }
  }catch{try{s.close?.()}catch{}s.close=null;update(s,'连接失败，请检查服务连通性与配置')}
}
