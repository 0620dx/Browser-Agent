import fs from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';
import {DATA_DIR} from './store.js';
import {event} from './monitor.js';
import {inspectDOM} from './adaptive-dom.js';
import {readField} from './field-values.js';

const nodeFeed='https://www.v2ex.com/feed/programmer.xml';
const question='程序员的帖子最新有哪些';
const search='https://cn.bing.com/search?format=rss&q='+encodeURIComponent(question);
const allFeed='https://www.v2ex.com/api/topics/latest.json';
// New sources must be approved locally, outside chat/model inputs.
const publicRoots=new Map([
  ['https://books.toscrape.com/','/catalogue/{id}/index.html'],
  ['https://www.v2ex.com/','/t/{id}']
]);
async function rules(){
  let rows;
  try{rows=JSON.parse(await fs.readFile(path.join(DATA_DIR,'tool-sources.json'),'utf8'))}
  catch(e){if(e.code==='ENOENT')return publicRoots;throw Error('本地工具来源配置格式错误')}
  if(!Array.isArray(rows))throw Error('工具来源配置必须是数组');
  const result=new Map(publicRoots);
  for(const row of rows){
    const u=new URL(row.start);
    if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||!u.hostname.includes('.')||
      /(?:\.local|\.internal|\.localhost|\.\d+)$/.test(u.hostname)||u.port||u.href!==row.start||result.has(row.start)||
      !/^\/[\w./-]*\{id\}[\w./-]*$/.test(row.detail))throw Error('请核对工具来源 HTTPS 地址和详情路径模板');
    result.set(row.start,row.detail);
  }
  return result;
}
export function allowedDetail(value,start,template){
  try{
    const u=new URL(value),[a,b]=template.split('{id}');
    if(u.origin!==new URL(start).origin||u.username||u.password||u.search||u.hash||
       !u.pathname.startsWith(a)||!u.pathname.endsWith(b))return false;
    const id=u.pathname.slice(a.length,u.pathname.length-b.length);
    return /^[\w-]{1,180}$/.test(id)&&!/(?:logout|delete|signout|remove|purchase|unsubscribe)/i.test(id)&&
      (start!=='https://www.v2ex.com/'||/^\d+$/.test(id));
  }catch{return false}
}
const catalogFile=path.join(DATA_DIR,'public-tools.json');
const builtins=[
  ['programmer_latest','V2EX 程序员节点新帖，按原帖发布时间倒序'],
  ['web_programmer_search','必应公开搜索「'+question+'」，按搜索相关性，不保证新鲜度'],
  ['compare_programmer','对比程序员节点新帖与必应公开搜索的来源和重合度']
];
const nameFor=id=>'workflow_'+id.replaceAll('-','');
async function published(){
  try{return JSON.parse(await fs.readFile(catalogFile,'utf8'))}
  catch(e){if(e.code==='ENOENT')return [];throw e}
}
export async function candidates(){
  const roots=await rules();
  const root=path.join(DATA_DIR,'adaptive'),out=[];
  for(const file of await fs.readdir(root).catch(()=>[])){
    if(!/^[a-f0-9-]{36}\.json$/.test(file))continue;
    const j=JSON.parse(await fs.readFile(path.join(root,file),'utf8'));
    if(j.id+'.json'!==file||j.status!=='complete'||!roots.has(j.source.start)||!j.key||!allowedDetail(j.source.example,j.source.start,roots.get(j.source.start)))continue;
    const field=j.source.fields.find(f=>/^(标题|题目|title|帖子标题)$/i.test(f.label));
    const rule=j.rule.fields.find(f=>f.field===field?.id);
    if(!field||rule?.mode!=='one')continue;
    const selector=field.paths[Number(rule.selector.slice(1))-1];
    if(!selector)continue;
    out.push({name:nameFor(j.id),description:'实时读取 '+new URL(j.source.start).hostname+' 工作流 '+j.id.slice(0,8)+' 的列表标题与链接（列表顺序，不等于发布时间）',
      id:j.id,key:j.key,template:roots.get(j.source.start),start:j.source.start,example:j.source.example,selector,order:j.rule.order,at:j.updated});
  }
  return out;
}
export async function catalog(){
  const ids=await published();
  return [...builtins.map(([name,description])=>({name,description})),...(await candidates()).filter(j=>ids.includes(j.name)).map(({name,description})=>({name,description}))];
}
let publishing=false;
export async function publish(name,enable){
  if(typeof enable!=='boolean'||!(await candidates()).some(j=>j.name===name)||publishing)throw Error('不是可发布的公开工作流或正在保存');
  publishing=true;
  try{
    const set=new Set(await published());
    if(enable)set.add(name);else set.delete(name);
    await fs.writeFile(catalogFile+'.tmp',JSON.stringify([...set]),{mode:0o600});
    await fs.rename(catalogFile+'.tmp',catalogFile);
    event('replay','tool.publish',enable?'发布只读工具':'撤销只读工具',{name});
  }finally{publishing=false}
}
const text=v=>String(v??'').replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim().slice(0,160);
export function normalize(items,kind,limit){
  const urls=new Set(),out=[];
  for(const v of items){
    try{
      const u=new URL(v.url);
      if(!/^https?:$/.test(u.protocol)||u.username||u.password||u.href.length>600||/token=|password=|secret=/i.test(u.href))continue;
      if(kind==='feed'&&(u.origin!=='https://www.v2ex.com'||!/^\/t\/\d+$/.test(u.pathname)))continue;
      u.hash='';
      const title=text(v.title);
      if(!title||urls.has(u.href))continue;
      const time=Date.parse(v.published);
      if(kind==='feed'&&(!Number.isFinite(time)||time>Date.now()+300000))continue;
      urls.add(u.href);
      out.push({title,url:u.href,domain:u.hostname,...(kind==='feed'?{published:new Date(time).toISOString()}:{})});
    }catch{}
  }
  if(kind==='feed')out.sort((a,b)=>b.published.localeCompare(a.published));
  return out.slice(0,limit);
}
async function isolated(fn){
  const b=await chromium.launch({headless:true,channel:'chrome'}).catch(()=>chromium.launch({headless:true}));
  try{
    const context=await b.newContext({javaScriptEnabled:false,serviceWorkers:'block',acceptDownloads:false});
    const p=await context.newPage();
    p.setDefaultTimeout(12000);
    let allow='';
    await context.route('**/*',r=>{
      const req=r.request(),u=new URL(req.url());
      if(req.method()==='GET'&&(req.resourceType()==='document'&&u.href===allow||
        req.resourceType()==='stylesheet'&&u.origin===new URL(allow).origin))return r.continue();
      return r.abort();
    });
    const open=async url=>{
      allow=url;
      const res=await p.goto(url,{waitUntil:'domcontentloaded'});
      if(!res||res.status()!==200)throw Error('HTTP '+(res?.status()??'未知'));
      if(p.url()!==url&&!(url===search&&p.url()===search.replace('cn.bing','www.bing')))throw Error('来源重定向');
      return res;
    };
    return await fn(p,open);
  }finally{await b.close()}
}
function section(label,source,items,note){
  if(!items.length)throw Error('没有可核验的记录');
  return {label,source,items,note,readAt:new Date().toISOString()};
}
async function rss(kind,limit){
  const feed=kind==='feed',source=feed?nodeFeed:search;
  return isolated(async(p,open)=>{
    const res=await open(source);
    if(!/xml/i.test(res.headers()['content-type']))throw Error('来源未返回订阅数据');
    const xml=await res.text();
    if(xml.length>2000000||/<!DOCTYPE/i.test(xml))throw Error('订阅格式不支持');
    const records=await p.evaluate(({xml,feed})=>{
      const doc=new DOMParser().parseFromString(xml,'application/xml');
      return [...doc.querySelectorAll(feed?'entry':'item')].map(n=>({
        title:n.querySelector('title')?.textContent,
        url:feed?n.querySelector('link[rel="alternate"]')?.getAttribute('href'):n.querySelector('link')?.textContent,
        published:n.querySelector('published')?.textContent
      }));
    },{xml,feed});
    return section(feed?'V2EX · 程序员':'必应 · 开放搜索',res.url(),normalize(records,kind,limit),
      feed?'订阅源内按原帖发布时间倒序':'按搜索排名；索引时间不是发帖时间');
  });
}
async function workflow(j,limit){
  return isolated(async(p,open)=>{
    const v2ex=j.start==='https://www.v2ex.com/';
    let reason;
    try{await open(j.start)}catch(e){reason=e.message.match(/HTTP \d+/)?.[0]||'页面未加载'}
    if(reason){
      if(!v2ex)throw Error('工作流列表不可用：'+reason);
      const res=await open(allFeed);
      const items=(await res.json()).filter(v=>Number.isFinite(v.created)).map(v=>({title:v.title,url:v.url,published:new Date(v.created*1000).toISOString()}));
      return section('V2EX · 全站最新（备用）',allFeed,normalize(items,'feed',limit),'原列表 '+reason+'；改用公开全站接口，不代表程序员节点或原工作流执行成功');
    }
    const groups=await p.evaluate(inspectDOM,{mode:'list',example:j.example});
    const group=groups.find(g=>g.key===j.key);
    if(!group)throw Error('原列表结构不匹配，请在控制台重新确认工作流');
    const pool=j.order==='up'?[...group.items].reverse():group.items;
    const items=normalize(pool.filter(r=>allowedDetail(r.url,j.start,j.template)).map(r=>({title:r.text,url:r.url})),'list',limit);
    let verified=0;
    for(const item of items.slice(0,3)){
      try{
        await open(item.url);
        const values=await readField(p,{label:'标题',selector:j.selector},0,{maskSecrets:true});
        if(values.length===1&&text(values[0])){item.title=text(values[0]);item.detailVerified=true;verified++}
      }catch{/* A list title remains a list title, not a verified detail. */}
    }
    return section('工作流 '+j.id.slice(0,8),j.start,items,'按录制的列表规则读取；详情 XPath 核验 '+verified+'/'+items.length+'，其余仅列表标题');
  });
}
export function intent(input){
  const s=String(input||'').trim().replace(/\s+/g,'');
  if(!s||s.length>120||/https?:|密钥|密码|删除|付款|发送给/.test(s))throw Error('请只查询公开的程序员帖子');
  const explicit=s.match(/^工具:?(workflow_[a-f0-9]{32})(?:[，,]?(\d+)条?)?$/);
  if(explicit)return {name:explicit[1],limit:Number(explicit[2]||3)};
  if(!/程序员|帖子|新帖|v2ex|技术帖/i.test(s))throw Error('试试：程序员最新有哪些帖子？或 对比程序员最新5条帖子');
  const n=s.match(/(\d+|[一二两三四五六七八九十])(?:个|条|篇|帖)/)?.[1];
  const count=n==='两'?2:'一二三四五六七八九十'.indexOf(n)+1;
  return {name:/对比|比较|两边/.test(s)?'compare_programmer':/搜索|全网|必应|搜一下/.test(s)?'web_programmer_search':'programmer_latest',limit:count||Number(n||5)};
}
const pending=new Map();
export async function callTool(name,limit=5,via='local'){
  if(!Number.isInteger(limit)||limit<1||limit>10)throw Error('每次请查询 1–10 条');
  if(!(await catalog()).some(t=>t.name===name))throw Error('工具未发布或已撤销');
  const key=name+':'+limit;
  if(pending.has(key))return pending.get(key);
  if(pending.size>=2)throw Error('浏览器忙，请稍后重试');
  const task=(async()=>{
    event('replay','tool.start','调用只读工具',{name,limit,via});
    const parts=[],warnings=[];
    if(name.startsWith('workflow_')){
      const j=(await candidates()).find(j=>j.name===name);
      parts.push(await workflow(j,limit));
    }else{
      const kinds=name==='compare_programmer'?['feed','search']:[name==='programmer_latest'?'feed':'search'];
      for(const kind of kinds){
        try{parts.push(await rss(kind,limit))}catch(e){
          warnings.push((kind==='feed'?'节点订阅':'搜索')+'不可用：'+(e.message.match(/HTTP \d+/)?.[0]||'连接失败或数据不可核验'));
        }
      }
      if(!parts.length)throw Error(warnings.join('；'));
    }
    const overlap=parts.length===2?parts[0].items.filter(x=>parts[1].items.some(y=>x.url===y.url)).length:null;
    event('replay','tool.done','已核对来源',{name,via,overlap,warnings,sources:parts.map(p=>({source:p.source,count:p.items.length,urls:p.items.map(i=>i.url)}))},'ok');
    return {name,parts,overlap,warnings};
  })();
  pending.set(key,task);
  try{return await task}
  catch(e){
    const msg=/^(节点订阅|搜索不可用|工作流列表|原列表结构|没有可核验)/.test(e.message)?e.message:'来源读取失败，请稍后再试';
    event('replay','tool.error','工具失败',{name,via,msg},'warn');throw Error(msg);
  }finally{pending.delete(key)}
}
export function render(result,max=3300){
  const lines=[...result.warnings];
  if(result.overlap!==null)lines.push('两个来源按原链接重合 '+result.overlap+' 条；要看新帖优先看节点，扩展资料再看搜索。');
  for(const part of result.parts){
    lines.push('【'+part.label+'】'+part.note+' · 读取 '+part.readAt.slice(0,19)+' UTC');
    let budget=Math.floor((max-400)/result.parts.length);
    for(const [i,v] of part.items.entries()){
      const t=v.published?new Date(Date.parse(v.published)+28800000).toISOString().slice(5,16).replace('T',' ')+' 北京时间 · ':'';
      const line=(i+1)+'. '+t+v.title.replace(/[@<>\[\]*_~\x60\\]/g,' ')+' · '+v.domain+'\n'+v.url;
      const size=Buffer.byteLength(line)+1;
      if(size>budget){lines.push('篇幅有限，已省略其余结果');break}
      budget-=size;lines.push(line);
    }
  }
  return lines.join('\n');
}
