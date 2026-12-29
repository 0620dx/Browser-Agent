import {scanTopics,expandTopics,topicResults,home as topicHome} from './topic-plan.js';
import {waitVerification} from './verification.js';
import {inspectElement} from './webview-inspect.js';
import {pageTools,pickElement,replayControl} from './page-tools.js';
import {popupDom,settledPopup} from './popup.js';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {DATA_DIR,saveWorkflow,saveReplay,saveBehavior,listWorkflows,previousRecording} from './store.js';
import {readField,fieldTarget,saveValues,bindDialog,planField} from './field-values.js';
import {event} from './monitor.js';

const now=()=>new Date().toISOString();
let current;
export function compatibleStatus(){return current?.status}
export function closeCompatible(){current?.child.stdin.end()}
function localPath(url,origin){
  const u=new URL(url);
  if(!['https:','http:'].includes(u.protocol)||u.origin!==origin||u.username||u.password)
    throw Error('仅支持当前站点的 HTTP(S) 地址');
  return u.origin+u.pathname;
}

// This function runs inside the operation document, only during recording.
// Commit the final field value on change/blur/Enter, not a stream of keystrokes.
function capture(key,popupDom,tools){
  const pending=window.__agentClickController?.pending?.()||[];
  window.__agentClickController?.abort();
  if(!key)return pending;
  const controller=window.__agentClickController=new AbortController();
  const dirty=new Set(),opts={capture:true,signal:controller.signal};
  const message=(el,kind)=>{
    const xpath=tools.path(el);
    if(!xpath||xpath.length>2048)return;
    const value=kind==='fill'||kind==='select'?el.value:undefined;
    if(value!==undefined&&(value.length>500||/^(?:Bearer |sk-[\w-]{12,}|eyJ[\w-]+\.)/i.test(value)))return;
    return {key,kind,value,url:location.origin+location.pathname,
      target:{tag:el.localName,type:el.type,xpath,popup:popupDom([el]).popup}};
  };
  const post=row=>{if(row&&!tools.verification())window.chrome.webview.postMessage(row)};
  const take=el=>{
    if(!dirty.delete(el)||!tools.input(el)||!el.isConnected)return;
    return message(el,'fill');
  };
  controller.pending=()=>[...dirty].map(take).filter(Boolean);
  const flush=()=>controller.pending().forEach(post);
  document.addEventListener('input',e=>{
    const el=e.target;
    if(e.isTrusted&&tools.input(el)&&!['checkbox','radio','select-one'].includes(el.type))dirty.add(el);
  },opts);
  document.addEventListener('blur',e=>post(take(e.target)),opts);
  document.addEventListener('change',e=>{
    const el=e.target;if(!e.isTrusted||!tools.input(el))return;
    if(el.type==='select-one')post(message(el,'select'));
    else if(el.type==='checkbox'||el.type==='radio')post(message(el,el.checked?'check':'uncheck'));
    else post(take(el));
  },opts);
  let entered;
  document.addEventListener('keydown',e=>{
    if(e.key!=='Enter'||!e.isTrusted||e.isComposing||e.keyCode===229||e.repeat||!tools.enter(e.target))return;
    flush();post(message(e.target,'enter'));
    entered=e.target.form;
    setTimeout(()=>{entered=null},0);
  },opts);
  document.addEventListener('click',e=>{
    if(tools.verification()||!e.isTrusted||e.button!==0||!(e.target instanceof Element))return;
    flush();
    const submit=e.target.closest('button,input[type=submit],input[type=button]');
    if(submit&&tools.searchButton(submit)){
      if(!(entered&&entered===submit.form&&e.detail===0))post(message(submit,'search'));
      return;
    }
    const el=e.target.closest('a,button,[role=button],[role=tab],[role=link],[role=menuitem],[aria-label][tabindex],[title][tabindex],.ant-modal-close,.el-dialog__headerbtn,[data-dismiss=modal],[data-bs-dismiss=modal],li')||e.target;
    if(e.target.closest('input,textarea,select,[contenteditable],label')||
      el.matches('html,body,button[type=submit],button:not([type])[form]')||
      el.closest('form')&&el.matches('button:not([type])')||el.querySelector('input,textarea'))return;
    if(el.tagName==='A'&&(el.origin!==location.origin||el.target==='_blank'||el.hasAttribute('download')))return;
    const text=(el.innerText?.trim()||el.getAttribute('aria-label')||el.getAttribute('title')||el.querySelector('svg title')?.textContent||(el.matches('.ant-modal-close,.el-dialog__headerbtn,button.close,[data-dismiss=modal],[data-bs-dismiss=modal]')?'关闭':'')).trim().replace(/\s+/g,' ');
    if(!text||text.length>150)return;
    const parts=[];
    for(let n=el;n&&n!==document.body&&parts.length<22;n=n.parentElement){
      let i=1;
      for(let s=n.previousElementSibling;s;s=s.previousElementSibling)if(s.localName===n.localName)i++;
      parts.unshift(n.localName+':nth-of-type('+i+')');
    }
    window.chrome.webview.postMessage({key,url:location.origin+location.pathname,
      target:{popup:popupDom([el]).popup,tag:el.localName,text,list:tools.listHint(el),selector:parts.join(' > ')}});
  },{capture:true,signal:controller.signal});
  return true;
}
function findAndClick(t,popupDom){
  // Links can be visible in streamed HTML before the modal handlers load.
  // Never retry the actual click after dispatch, only the readiness checks.
  if(document.readyState!=='complete')return false;
  const candidates=[...document.getElementsByTagName(t.tag)].filter(el=>
    (!t.topic||el.matches('#Main .item_title a[href]')&&el.origin+el.pathname===t.topic&&!el.search&&
      (!el.hash||/^#reply\d+$/.test(el.hash))&&!el.username&&!el.password&&!el.hasAttribute('onclick')&&(!el.target||el.target==='_self'))&&
    (t.topic||!t.rowHref||el.href===t.rowHref&&el.getAttribute('href')===t.raw&&!el.hasAttribute('onclick')&&(!el.target||el.target==='_self'))&&
    el.getClientRects().length&&getComputedStyle(el).visibility==='visible'&&
    !el.closest('[hidden],[inert],[aria-disabled=true],input,textarea,select,[contenteditable],label')&&
    !el.matches(':disabled,button[type=submit]')&&!(el.closest('form')&&el.matches('button:not([type])'))&&
    !el.querySelector('input,textarea')&&
    (el.innerText?.trim()||el.getAttribute('aria-label')||el.getAttribute('title')||el.querySelector('svg title')?.textContent||(el.matches('.ant-modal-close,.el-dialog__headerbtn,button.close,[data-dismiss=modal],[data-bs-dismiss=modal]')?'关闭':'')).trim().replace(/\s+/g,' ')===t.text);
  const {indices,blocked,popup,moving}=popupDom(candidates,t.popup);
  if(moving)return false;
  if(blocked)return popup==='page'?'waiting':'blocked';
  const hits=indices.map(i=>candidates[i]);
  const el=hits.length===1?hits[0]:t.rowHref?null:hits.find(n=>n.matches(t.selector));
  if(!el||typeof el.click!=='function')return false;
  if(el.tagName==='A'&&(el.origin!==location.origin||el.target==='_blank'||el.hasAttribute('download')))return false;
  el.scrollIntoView({block:'center'});
  const b=el.getBoundingClientRect();
  if(!el.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2)))return 'blocked';
  el.click();return true;
}

class Session {
  constructor(origin){
    this.origin=origin;
    this.status={origin,diagnostics:false,responses:0,message:'启动兼容窗口…',recording:false,busy:true};
    this.waiters=new Map(); this.seq=0;
    this.queue=Promise.resolve();
    this.blocked=false;
    this.child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-STA','-File',
      fileURLToPath(new URL('WebViewHost.ps1',import.meta.url))],{
        windowsHide:true,env:{...process.env,BA_WEBVIEW_PROFILE:path.join(DATA_DIR,'profiles','webview2')}});
    const child=this.child;
    this.ready=new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>{child.kill();reject(Error('WebView2 启动超时'))},20000);
      const shutdown=()=>{
        clearTimeout(timeout);
        const err=Error('兼容窗口已关闭或无法启动，请检查本机 WebView2 和 WinForms 组件');
        reject(err);
        for(const w of this.waiters.values())w.reject(err);
        this.waiters.clear();
        if(current===this)current=undefined;
      };
      child.once('close',shutdown);child.on('error',shutdown);
      child.stdin.on('error',shutdown);
      child.stderr.on('data',()=>event('browser','compat.host','WebView2 组件启动异常',{},'warn'));
      createInterface({input:child.stdout}).on('line',line=>{
        let msg;try{msg=JSON.parse(line)}catch{return}
        if(msg.ready){clearTimeout(timeout);resolve();return}
        if(msg.id){
          const w=this.waiters.get(msg.id);
          if(msg.error)w?.reject(Error(msg.error));else w?.resolve(msg.value);
          return;
        }
        if(typeof msg.diagnostics==='boolean'){
          this.status.diagnostics=msg.diagnostics;
          event('network','compat.diagnostics',msg.diagnostics?'兼容网络诊断已开启':'兼容网络诊断已停止',{},'info');
          return;
        }
        if(msg.resource===true){
          if(!this.status.diagnostics)return;
          const {method,route,code,category,duration}=msg;
          if(!/^(?:GET|HEAD|OPTIONS|POST|PUT|PATCH|DELETE|OTHER)$/.test(method)||
             !/^R(?:\d{3}|\+)$/.test(route)||!Number.isInteger(code)||!Number.isInteger(duration)||
             !/^[a-zA-Z]{1,32}$/.test(category))return;
          const tab=msg.tab===1?'回放页':'操作页';
          this.status.responses++;
          const detail={tab,method,route,code,category,headersMs:duration<0?null:duration};
          if(msg.tab===1&&Number.isInteger(msg.step)&&msg.step>0)detail.step=msg.step;
          event('network','compat.response',tab+' · '+method+' '+route+' · '+code,detail,
            code>=400||!code?'fail':code>=300?'warn':'ok',{trace:msg.run||undefined,durationMs:duration<0?undefined:duration});
          return;
        }
        if(msg.blocked!=null){
          this.blocked=true;
          this.fail(Error('站点反复进入错误页，请关闭兼容窗口')).catch(()=>{});
          return;
        }
        if(msg.nav!=null){
          event('browser','compat.navigation','兼容窗口 · 文档导航',{tab:msg.nav,path:msg.path});
        }
        if(msg.loaded!=null||msg.click||msg.action)
          this.queue=this.queue.then(()=>this.dispatch(msg)).catch(e=>this.fail(e)).catch(()=>{});
      });
    });
  }
  async send(op,tab=0,fields={}){
    if(!this.child.stdin.writable)throw Error('兼容窗口已关闭');
    const id=++this.seq;
    let timer;
    try{return await new Promise((resolve,reject)=>{
      this.waiters.set(id,{resolve,reject});
      timer=setTimeout(()=>reject(Error('兼容窗口没有响应')),16000);
      this.child.stdin.write(JSON.stringify({id,op,tab,...fields})+'\n');
    })}finally{clearTimeout(timer);this.waiters.delete(id)}
  }
  async show(message,busy=false){
    if(this.blocked){message='站点反复进入错误页，请关闭兼容窗口';busy=true}
    Object.assign(this.status,{message,busy,recording:!!this.wf,saved:!!this.last,picking:!!this.pickToken});
    await this.send('state',0,{...this.status,step:this.activeStep||0,run:this.activeRun||''});
  }
  async fail(e){
    event('browser','compat.failure','兼容窗口操作失败',{error:e.message},'fail');
    await this.show('未完成：'+e.message);
  }
  async evaluate(tab,fn,arg,expected){
    if(this.blocked)throw Error('站点反复进入错误页');
    const guard=expected?' && location.origin+location.pathname==='+JSON.stringify(expected):'';
    const args=[JSON.stringify(arg)];
    if([capture,findAndClick,replayControl].includes(fn))args.push(popupDom.toString());
    if([capture,pickElement,replayControl,inspectElement].includes(fn))args.push('('+pageTools.toString()+')()');
    const script='location.origin==='+JSON.stringify(this.origin)+guard+
      ' ? ('+fn.toString()+')('+args.join(',')+') : null';
    const result=JSON.parse(await this.send('eval',tab,{script}));
    if(result===null)throw Error('页面正在导航或页面地址已变更');
    return result;
  }
  async here(tab){
    return localPath(await this.evaluate(tab,()=>location.origin+location.pathname),this.origin);
  }
  async field(tab,wf,target,url,runId,step,verify=false,topicStep){
    const page={url:()=>url,waitForTimeout:sleep,evaluate:(fn,arg)=>this.evaluate(tab,fn,arg,url)};
    if(!tab)await bindDialog(page,target);
    let values;
    // A title-only topic can have an unrelated recommendation cell, and no
    // .topic_buttons. Confirm the topic shell before classifying an empty body.
    let empty=false;
    if(topicStep?.topicBody){
      for(let attempt=0;attempt<25;attempt++){
        await this.verification();
        const state=await this.evaluate(tab,()=>{
          const h=document.querySelector('#Main h1'),box=h?.closest('.box');
          if(document.readyState!=='complete'||!h?.closest('.header')||!box||!h.getClientRects().length)return 'waiting';
          const article=box.querySelector('.topic_content');
          if(article&&!article.getClientRects().length)return 'waiting';
          return article?.innerText.trim()?'text':'empty';
        },{},url);
        if(state==='text')break;
        if(state==='empty'&&empty)break;
        empty=state==='empty';
        await sleep(240);
      }
    }
    if(empty){
      values=[];
      event('replay','topics.empty','帖子未显示正文，保留空值',{step,url},'warn');
    }else values=await readField(page,target,tab?12000:1400,{verify,gate:tab?()=>this.verification():undefined});
    if(topicStep?.topicTitle&&!verify&&(values.length!==1||values[0].replace(/\s+/g,' ').trim()!==topicStep.topicTitle))throw Error('详情标题与列表不一致，未写入');
    if(topicStep?.topicBody&&values.length>1)throw Error('正文匹配不唯一，未写入');
    event(tab?'replay':'record','compat.field','元素定位成功',{step,scope:target.unique?'dialog':'xpath',
      verifiedOnly:verify,count:values.length},'ok');
    if(!verify){
      const row={workflowId:wf.id,runId,step,target,values,url};
      if(wf.agent){
        (this.staged??=[]).push(row);
        if(this.staged.length===2){
          if(this.staged.some(v=>v.url!==url||v.runId!==runId))throw Error('跨帖子取值，已停止');
          for(const v of this.staged)await saveValues(v);
          this.staged=[];
        }
      }else await saveValues(row);
    }
    return values.length;
  }
  async append(kind,target,url,value){
    const row={id:randomUUID(),timestamp:now(),kind,url,target,value};
    this.wf.steps.push(row);
    await saveBehavior(row);
    event('record','compat.action','兼容录制 · '+kind,{step:this.wf.steps.length,url});
    await this.show('正在录制 · '+this.wf.steps.length+' 步 · '+(target.label||target.text||({fill:'填写输入框',select:'选择筛选项',check:'勾选',uncheck:'取消勾选',enter:'回车查询',search:'点击查询'})[kind]));
  }
  async control(data){
    const t=data?.target,kind=data?.kind;
    if(!this.wf||data.key!==this.wf.id||!['fill','select','check','uncheck','enter','search'].includes(kind)||
       !t||!['input','select','textarea','button'].includes(t.tag)||typeof t.type!=='string'||
       typeof t.xpath!=='string'||t.xpath.length>2048||!t.xpath.startsWith('/')||
       /password|token|secret|otp|验证码|密码/i.test(t.xpath)||typeof t.popup!=='string')return;
    const value=['fill','select'].includes(kind)?data.value:undefined;
    if(['fill','select'].includes(kind)&&(typeof value!=='string'||value.length>500))return;
    await this.append(kind,{tag:t.tag,type:t.type,xpath:t.xpath,popup:t.popup.slice(0,107)},localPath(data.url,this.origin),value);
  }
  async inspect(tab,xpath,move='',index=0){
    const data=await this.evaluate(tab,inspectElement,{xpath,move,index});
    // Detailed selectors go only to the private UI channel, never the timeline.
    const details={original:xpath,message:String(data.message||'').slice(0,100),
      index:Number.isInteger(data.index)?data.index:0,path:move?String(data.path||'').slice(0,2048):'',
      attrs:String(data.attrs||'').slice(0,300),tree:String(data.tree||'').slice(0,400),
      css:String(data.css||'').slice(0,4096),node:String(data.node||'').slice(0,100)};
    await this.send('details',tab,details);
    event('browser','compat.inspect','兼容窗口 · 元素检查',{tab:tab?'回放页':'操作页',
      matches:Number(data.count)||0,visible:Number(data.visible)||0},data.visible?'ok':'warn');
  }
  async dispatch(m){
    if(m.action==='inspect'){
      if(!this.status.busy&&!this.pickToken)await this.inspect(m.tab===1?1:0,String(m.xpath||''),m.move,m.index);
      return;
    }
    if(m.loaded===0&&this.pickToken){
      this.pickToken=null;
      await this.show('页面已变化，已退出拾取');
    }
    if(m.action==='pick'&&!this.status.busy){
      const token=this.pickToken?null:randomUUID();
      await this.evaluate(0,pickElement,token);
      this.pickToken=token;
      return this.show(token?'悬停查看 XPath，单击选取，不会执行原点击。Esc 取消。':'已取消拾取');
    }
    if(m.loaded===0&&m.success){
      if(this.wf)await this.evaluate(0,capture,this.wf.id);
      if(!this.activeRun&&await this.evaluate(0,pageTools,'verification').catch(()=>false))
        return this.show('请在操作页手动完成人机验证，再继续操作');
      if(!this.activeRun&&this.status.message.includes('完成人机验证'))
        await this.show(this.wf?'正在录制':'请手动登录后开始录制');
    }
    if(m.click){
      let data;try{data=JSON.parse(m.click)}catch{return}
      if(this.pickToken&&data?.pick===this.pickToken&&typeof data.xpath==='string'){
        this.pickToken=null;
        if(!data.xpath)return this.show('已取消拾取');
        if(data.xpath.length>2048||!data.xpath.startsWith('/'))return this.show('路径不可用，请选择更外层的元素');
        await this.send('path',0,{xpath:data.xpath});
        await this.inspect(0,data.xpath);
        return this.show('已填入唯一 XPath，点「调试面板」查看属性，或填写标签名后保存');
      }
      if(!this.wf||this.pickToken)return;
      if(data?.kind)return this.control(data);
      const t=data?.target;
      if(data?.key!==this.wf.id||!t||typeof t.tag!=='string'||!/^[a-z][\w-]*$/.test(t.tag)||typeof t.text!=='string'||!t.text||/^(?:input|textarea|select|html|body|script|form|label)$/.test(t.tag)||
        t.text.length>150||typeof t.selector!=='string'||!/^([a-z][\w-]*:nth-of-type\(\d+\)( > |$))+$/.test(t.selector))return;
      return this.append('click',{tag:t.tag,list:t.list,selector:t.selector,text:t.text,popup:typeof t.popup==='string'?t.popup.slice(0,107):undefined},localPath(data.url,this.origin));
    }
    if(!m.action||this.status.busy)return;
    if(m.action==='restore'&&!this.wf&&!this.pickToken){
      const wf=await previousRecording(this.origin,'webview2');
      if(!wf)throw Error('没有找到本站已保存的兼容录制');
      if(!(await listWorkflows()).some(row=>row.id===wf.id))await saveWorkflow(wf);
      this.last=wf;
      const count=wf.steps.filter((s,i)=>s.kind==='extract'&&planField(wf.steps,i)!==s.target).length;
      return this.show('已载入本站上次录制 · '+wf.steps.length+' 步'+(count?' · 可修复 '+count+' 个弹窗定位':'')+' · 请核对后点立即回放');
    }
    if(['start','save','back'].includes(m.action)&&await this.evaluate(0,pageTools,'verification'))throw Error('请先在操作页完成人机验证');
    if(m.action==='back'&&this.wf){
      if(!this.wf.steps.length)throw Error('请先在录制中打开详情页');
      const url=await this.here(0);
      await this.show('正在后退…',true);
      await this.send('back',0);
      for(let i=0;i<60;i++){
        await sleep(180);
        const dest=await this.here(0).catch(()=>'');
        if(dest&&dest!==url)return this.append('back',{url:dest,text:'后退'},url);
      }
      throw Error('没有返回到不同路径，未记录后退');
    }
    if(m.action==='start'&&!this.wf){
      await this.send('select',0);
      const startUrl=await this.here(0),id=randomUUID();
      await this.evaluate(0,capture,id,startUrl);
      this.wf={id,name:'兼容录制 · '+new Date().toLocaleTimeString('zh-CN'),startedAt:now(),startUrl,
        driver:'webview2',status:'recorded',steps:[],screenshots:false,replaySafety:'requires_confirmation'};
      await this.show('正在录制 · 普通输入和筛选值将保存到本地，请勿填写敏感信息');
    }else if(m.action==='save'&&this.wf){
      const target=fieldTarget(m.xpath,m.label),url=await this.here(0);
      await this.field(0,this.wf,target,url,undefined,this.wf.steps.length+1);
      await this.append('extract',target,url);
      if(target.originalSelector){
        await this.send('path',0,{xpath:target.selector});
        await this.show('正在录制 · '+this.wf.steps.length+' 步 · 已绑定弹窗内唯一元素，保留原 XPath');
      }
    }else if(m.action==='stop'&&this.wf){
      const endUrl=await this.here(0);
      for(const data of await this.evaluate(0,capture,null))await this.control(data);
      if(!this.wf.steps.length){this.wf=null;return this.show('没有可保存的操作，请重新录制')}
      const endPopup=['click','search','enter'].includes(this.wf.steps.at(-1).kind)?await settledPopup(()=>this.evaluate(0,popupDom,[],endUrl)):undefined;
      const row={...this.wf,endUrl,endPopup,endedAt:now()};
      await saveWorkflow(row);this.last=row;this.wf=null;
      await this.show('已保存 '+row.steps.length+' 步 · 立即回放将在新标签真实点击，请先确认操作');
    }else if(m.action==='play'&&!this.wf&&this.last){
      await this.replay(this.last);
    }
  }
  async verification(){
    return waitVerification(async()=>{
      if(!this.child.stdin.writable)throw Error('兼容窗口已关闭');
      return this.evaluate(1,pageTools,'verification').catch(()=>null);
    },async hint=>{
      this.progress?.({phase:hint?'verification':'running',prompt:hint});
      await this.show(hint||'继续核对第 '+this.activeStep+' 步',true);
    });
  }
  async waitPath(url){
    let start=Date.now();
    do{
      if(this.blocked)throw Error('站点反复进入错误页');
      if(!this.child.stdin.writable)throw Error('兼容窗口已关闭');
      start+=await this.verification();
      if(await this.here(1).catch(()=>'')===url)return;
      await sleep(200);
    }while(Date.now()-start<15000);
    throw Error('未到达 '+new URL(url).pathname+'，请检查登录状态与页面路径');
  }
  async topics(tab){
    for(let i=0;i<60;i++){
      if(!this.child.stdin.writable)throw Error('兼容窗口已关闭');
      if(tab&&this.activeRun)await this.verification();
      else if(await this.evaluate(tab,pageTools,'verification').catch(()=>false))throw Error('请在当前网页手动完成验证，再重新读取首页');
      const rows=await this.evaluate(tab,scanTopics,{},topicHome).catch(()=>[]);
      if(rows.length)return rows;
      await sleep(250);
    }
    throw Error('未识别到首页主题，请确认已进入 V2EX 首页且页面加载完成');
  }
  async replay(wf,progress=()=>{},{verifyFields=false}={}){
    if(this.status.busy||this.wf||wf.replaySafety==='unsafe_do_not_replay')throw Error('窗口正忙或工作流不可回放');
    const run={id:randomUUID(),type:'workflow',driver:'webview2',workflowId:wf.id,name:wf.name,
      startedAt:now(),startUrl:wf.startUrl,steps:[],ok:false};
    try{
      this.progress=progress;
      this.staged=[];
      this.activeRun=run.id;
      await this.show('正在新标签打开录制起点…',true);
      await this.send('open',1,{url:wf.startUrl});
      if(wf.format==='v2ex-feed-v1'){
        await this.waitPath(wf.startUrl);
        wf=expandTopics(wf,await this.topics(1),(await topicResults()).map(r=>r.url));
        run.total=wf.steps.length;
        run.requested=wf.plan.limit;
        progress({total:run.total,requested:run.requested,available:run.total/4,saved:0});
        event('replay','topics.expanded','按当前首页生成去重后的采集步骤',{count:run.total/4,steps:run.total},'ok');
      }
      for(const [i,s] of wf.steps.entries()){
        const step=i+1;
        this.activeStep=step;
        progress({phase:'running',step,action:s.kind});
        await this.show((run.requested?'第 '+Math.ceil(step/4)+' / '+run.requested+' 帖 · ':'')+'步骤 '+step+'/'+wf.steps.length+' · '+s.kind,true);
        await this.waitPath(s.url);
        if(s.target?.topic&&i){
          const delayMs=wf.agent?3000:1300;
          if(wf.agent)await this.show('请求间隔 3 秒 · 已完成 '+(i/4)+' 条',true);
          await sleep(delayMs);
        }
        if(s.kind==='back'){
          if(s.target.url!==(wf.steps[i+1]?.url||wf.endUrl))throw Error('后退目标与后续步骤不一致');
          await this.send('back',1);
        }else if(['click','fill','select','check','uncheck','search','enter'].includes(s.kind)){
          let start=Date.now();
          let prior,repaired=false;
          for(;;){
            start+=await this.verification();
            const outcome=s.kind==='click'?await this.evaluate(1,findAndClick,s.target,s.url):
              await this.evaluate(1,replayControl,{kind:s.kind,target:s.target,value:s.value},s.url);
            if(outcome==='denied')throw Error('表单类型或敏感属性变化，已停止');
            if(outcome==='rejected')throw Error('页面未接受录制时的值');
            if(outcome===true){
              if(prior==='blocked'){
                event('replay','assistant.recovered','遮挡已解除，已重新定位并点击一次',{step},'ok');
                progress({phase:'running',step,action:s.kind,prompt:''});
              }
              break;
            }
            if(s.target?.topic&&wf.agent?.onMissing==='rescan'&&!repaired&&outcome===false&&Date.now()-start>1200){
              repaired=true;
              const fresh=await this.evaluate(1,scanTopics,{},topicHome);
              const exact=fresh.filter(r=>r.url===s.target.topic);
              if(exact.length===1){
                const item=exact[0];
                Object.assign(s.target,{text:item.text,rowHref:item.rowHref,raw:item.raw});
                const title=wf.steps.slice(i+1,i+3).find(v=>v.topicTitle);
                if(title)title.topicTitle=item.text;
                event('replay','assistant.relocated','重新扫描，绑定同一主题的新位置或标题',{step},'ok');
                continue;
              }
              throw Error('当前主题已不在首页，未替换为其他链接；请重新生成下一批');
            }
            if(outcome!==prior){
              if(outcome==='blocked'){
                const prompt='有弹窗遮挡，正在等待。若未自行消失，请在回放页手动处理。';
                progress({phase:'blocked',prompt,step});
                event('replay','assistant.blocked',prompt,{step},'warn');
                await this.show(prompt,true);
              }
              if(outcome==='waiting')await this.show('等待录制时的弹窗出现…',true);
              prior=outcome;
            }
            if(Date.now()-start>=(outcome==='blocked'?30000:15000))
              throw Error(outcome==='blocked'?'仍有弹窗遮挡，未点击底层页面':outcome==='waiting'?'未等到对应弹窗':'未找到唯一可见点击目标');
            await sleep(220);
          }
          await sleep(400);
        }else if(s.kind==='extract'){
          const target=planField(wf.steps,i);
          if(target!==s.target)event('replay','compat.field.rebound','根据相邻步骤识别历史弹窗',{step},'ok');
          const count=await this.field(1,wf,target,s.url,run.id,step,verifyFields,s);
          (run.fields??=[]).push({step,count,dialog:!!target.unique,verifyOnly:!!verifyFields});
          if(run.requested&&step%4===3&&!verifyFields){
            run.saved=Math.ceil(step/4);progress({saved:run.saved});
          }
        }
        else throw Error('兼容窗口不支持此动作');
        await this.waitPath(wf.steps[i+1]?.url||wf.endUrl);
        if(i===wf.steps.length-1&&wf.endPopup)
          await settledPopup(()=>this.evaluate(1,popupDom,[],wf.endUrl),wf.endPopup);
        run.steps.push({step,kind:s.kind,ok:true});
        event('replay','compat.step','兼容回放 · '+s.kind,{step,url:s.url},'ok',{trace:run.id});
      }
      run.finalUrl=await this.here(1);run.ok=run.finalUrl===wf.endUrl;
      if(!run.ok)throw Error('终点不一致');
    }catch(e){
      run.error='第 '+(run.steps.length+1)+' 步：'+e.message;
      if(wf.agent)event('replay','assistant.stopped','停止执行，保留完整结果',{step:run.steps.length+1,error:run.error},'warn');
    }
    this.staged=[];this.activeStep=null;this.activeRun=null;
    run.finishedAt=now();
    if(!verifyFields)await saveReplay(run);
    const countText=run.requested?'已保存 '+(run.saved||0)+' / '+run.requested+' 帖 · ':'';
    const message=countText+(run.ok?(run.requested&&run.saved<run.requested?'本页可用不足 · ':'回放通过 · ')+run.steps.length+'/'+wf.steps.length+' 步 · '+new URL(run.finalUrl).pathname:'回放失败 · '+run.error);
    event('replay','compat.result',message,{id:run.id},run.ok?'ok':'fail',{trace:run.id});
    if(this.child.stdin.writable)await this.show(message);
    return run;
  }
}

export async function openCompatible(url){
  const u=new URL(url);
  localPath(url,u.origin);
  if(current)throw Error('请先关闭已有兼容窗口');
  const s=current=new Session(u.origin);
  try{
    await s.ready;
    s.last=(await listWorkflows()).reverse().find(w=>w.format!=='v2ex-feed-v1'&&w.driver==='webview2'&&new URL(w.startUrl).origin===u.origin);
    await s.send('open',0,{url:u.href});
    await s.show('请手动登录后点「开始录制」 · 支持搜索、筛选和 XPath 拾取 · 录制值保存在本机');
    return s.status;
  }catch(e){s.child.kill();throw e}
}
export async function replayCompatible(wf,confirmed,progress,options){
  if(!confirmed)throw Error('请确认真实点击');
  if(!current)await openCompatible(wf.startUrl);
  if(current.origin!==new URL(wf.startUrl).origin)throw Error('请先关闭其他站点的兼容窗口');
  return current.replay(wf,progress,options);
}

export async function inspectTopics(url){
  if(url!==topicHome)throw Error('仅支持 V2EX 首页');
  if(!current)await openCompatible(url);
  const tab=current;
  if(tab.origin!==new URL(url).origin||tab.status.busy||tab.pickToken||tab.wf)throw Error('请结束当前录制，或关闭其他站点的兼容窗口');
  await tab.show('正在读取首页主题结构…',true);
  try{
    const active=await tab.here(0).catch(()=>'');
    const useReplay=active&&active!==url;
    if(useReplay)await tab.send('open',1,{url});
    const rows=await tab.topics(useReplay?1:0);
    await tab.show('已识别 '+rows.length+' 条主题 · 请在控制台核对规则');
    return rows;
  }catch(e){await tab.show(e.message);throw e}
}

// A bounded browser interface for the list planner. The browser host remains
// scoped to the recorded origin and owns tabs, navigation and verification.
export async function adaptiveHost(start,notify){
  if(!current)await openCompatible(start);
  const tab=current;
  if(tab.origin!==new URL(start).origin||tab.status.busy||tab.pickToken||tab.wf)throw Error('请关闭其他站点的兼容窗口或结束录制');
  tab.activeRun=randomUUID();
  tab.progress=p=>notify(p.prompt||'验证结束，核对页面');
  await tab.show('列表任务 · 准备回放页',true);
  return {
    open:url=>tab.send('open',1,{url}),
    back:()=>tab.send('back',1),
    eval:(fn,arg)=>tab.evaluate(1,fn,arg),
    gate:()=>tab.verification(),
    show:text=>tab.show(text,true),
    release:async message=>{
      tab.activeRun=null;tab.progress=null;
      if(tab.child.stdin.writable)await tab.show(message);
    }
  };
}
