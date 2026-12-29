// Browser-only functions serialized into the active top document.
export function pageTools(control,action){
  function path(el){
    const parts=[];
    const unique=x=>{
      const m=document.evaluate(x,document,null,7,null);
      return m.snapshotLength===1&&m.snapshotItem(0)===el;
    };
    for(let n=el;n;n=n.parentElement){
      const name=n.localName;
      const tag=n.namespaceURI==='http://www.w3.org/1999/xhtml'&&/^[a-z][\w-]*$/.test(name)
        ?name:"*[local-name()='"+name+"']";
      for(const attr of ['data-testid','id','name','aria-label','placeholder']){
        const v=n.getAttribute(attr);
        if(!v||v.length>100||/[\r\n"'<>]/.test(v)||attr==='id'&&/^(?:\d|:r|el-id-)|[a-f0-9]{12,}/i.test(v))continue;
        const x='//'+tag+'[@'+attr+"='"+v+"']"+parts.join('');
        if(unique(x))return x;
      }
      let i=1;
      for(let s=n.previousElementSibling;s;s=s.previousElementSibling)if(s.localName===name)i++;
      parts.unshift('/'+tag+'['+i+']');
    }
    const x=parts.join('');
    return unique(x)?x:'';
  }
  const sensitive=el=>{
    const marker=[el.type,el.name,el.id,el.autocomplete,el.placeholder,el.getAttribute('aria-label'),el.labels?.[0]?.innerText].join(' ');
    return /password|passcode|passwd|token|secret|one.time|otp|pin\b|cvv|csrf|cc-number|credit.card|api.key|captcha|username|验证码|校验码|密码|口令|密钥|令牌|银行卡|身份证/i.test(marker)||
      !!el.form?.querySelector('input[type=password],input[autocomplete=one-time-code]')||
      /\/(?:login|sign-?in|sign-?up|register|passport|reset-password)(?:\/|$)/i.test(location.pathname);
  };
  const input=el=>el?.matches?.('input,select,textarea')&&!sensitive(el)&&
    /^(text|search|number|email|tel|url|date|month|week|time|datetime-local|textarea|select-one|checkbox|radio)$/.test(el.type);
  const searchLabel=s=>/^(搜索|搜一下|查询|查找|检索|筛选|过滤|立即查询|search|find|filter|apply filters?|query|lookup)$/i.test(s.trim());
  function searchButton(el){
    if(!el?.matches?.('button,input[type=submit],input[type=button]')||sensitive(el))return false;
    const f=el.form;
    if(f&&(new URL(el.getAttribute('formaction')||f.action,location.href).origin!==location.origin||
      !['','_self'].includes(el.formTarget||f.target)))return false;
    const label=el.innerText?.trim()||el.getAttribute('aria-label')||el.title||(el.localName==='input'?el.value:'');
    return searchLabel(label)||(!label&&f?.getAttribute('role')==='search'&&f.method==='get');
  }
  function enter(el){
    if(!input(el)||el.localName!=='input'||!['text','search','number'].includes(el.type))return false;
    const form=el.form;
    if(!form)return true;
    const btn=form.querySelector('button:not([type]),button[type=submit],input[type=submit]');
    return btn?searchButton(btn):form.method==='get'&&new URL(form.action).origin===location.origin&&
      (el.type==='search'||form.getAttribute('role')==='search'||/search|query|keyword|搜索|查询/i.test([el.name,el.id,el.placeholder].join(' ')));
  }
  function verification(){
    if(/^(just a moment|attention required!.*cloudflare|security verification|请稍候[.…]|安全验证|人机验证)/i.test(document.title.trim()))return true;
    const visible=n=>n.getClientRects().length&&getComputedStyle(n).visibility==='visible';
    if([...document.querySelectorAll('iframe[src*="challenges.cloudflare.com"],iframe[src*="recaptcha/api2/anchor"],iframe[src*="hcaptcha.com"],#challenge-running')].some(visible))return true;
    return /verify (that )?you are human|checking your browser before accessing|正在验证您是否是真人|请完成以下人机验证/i.test((document.body?.innerText||'').slice(0,900));
  }
  // Look only at the same column of sibling rows. No page HTML or field values.
  function listHint(el){
    if(!el.matches('a[href]'))return;
    const match='li,tr,article,[role=row],.cell,.list-item,[role=listitem]';
    let row=el.parentElement?.closest(match);
    while(row?.parentElement&&row.parentElement.getElementsByTagName(row.localName).length<2)row=row.parentElement.closest(match);
    if(!row||!row.parentElement)return;
    const parts=[];
    for(let n=el;n!==row;n=n.parentElement){
      let i=1;
      for(let p=n.previousElementSibling;p;p=p.previousElementSibling)if(p.localName===n.localName)i++;
      parts.unshift(n.localName+':nth-of-type('+i+')');
    }
    const items=[],seen=new Set();
    for(const r of [...row.parentElement.children].slice(0,150)){
      if(r.localName!==row.localName)continue;
      const a=r.querySelector(':scope > '+parts.join(' > '));
      if(!a||a.origin!==location.origin||a.username||a.password||a.search||a.hash||a.pathname===location.pathname||
        a.hasAttribute('download')||a.target&&a.target!=='_self'||a.hasAttribute('onclick')||
        !a.getClientRects().length||getComputedStyle(a).visibility!=='visible'||seen.has(a.href))continue;
      const text=a.innerText.trim().replace(/\s+/g,' '),raw=a.getAttribute('href');
      if(!raw||!text||text.length>100||a.href.length>240||raw.length>240||/logout|signout|delete|remove|unsubscribe|token|退出|删除|付款|购买|取消订阅/i.test(a.href+' '+text))continue;
      seen.add(a.href);items.push({href:a.href,text,raw});
      if(items.length===10)break;
    }
    if(items.length>1&&seen.has(el.href))return {row:row.localName,example:el.href,items};
  }
  if(control==='verification')return verification();
  if(control)return action==='enter'?enter(control):input(control);
  return {path,input,searchButton,enter,sensitive,listHint,verification};
}

// A pick is never a recorded click. No form values or HTML are read by the picker.
export function pickElement(token,tools){
  window.__baPicker?.abort();
  if(!token)return true;
  const ctl=window.__baPicker=new AbortController();
  const box=document.createElement('div'),tip=document.createElement('div');
  const style='all:initial;position:fixed;pointer-events:none;z-index:2147483647;box-sizing:border-box;';
  box.style.cssText=style+'border:2px solid #06c8bb;background:#06c8bb20;display:none';
  tip.style.cssText=style+'font:13px/1.5 Consolas,monospace;color:#fff;background:#0e2338;padding:7px 10px;border-radius:6px;max-width:85vw;overflow-wrap:anywhere;';
  const root=document.querySelector('dialog:modal')||document.documentElement;
  root.append(box,tip);
  tip.textContent='悬停查看 XPath · 单击选取 · Esc 取消';
  tip.style.left='16px';tip.style.top='12px';
  const finish=xpath=>{
    ctl.abort();
    window.chrome.webview.postMessage({pick:token,xpath});
  };
  ctl.signal.addEventListener('abort',()=>{box.remove();tip.remove()},{once:true});
  const on=(name,fn)=>window.addEventListener(name,fn,{capture:true,signal:ctl.signal});
  const block=e=>{e.preventDefault();e.stopImmediatePropagation()};
  let last;
  on('pointermove',e=>{
    if(!(e.target instanceof Element))return;
    const el=e.target,b=el.getBoundingClientRect();
    Object.assign(box.style,{display:'block',left:b.left+'px',top:b.top+'px',width:b.width+'px',height:b.height+'px'});
    if(last!==el){
      last=el;
      tip.textContent=tools.path(el)||'请选择普通页面元素';
    }
    tip.style.left=Math.max(5,Math.min(innerWidth-tip.offsetWidth-10,e.clientX+14))+'px';
    tip.style.top=(e.clientY+tip.offsetHeight+28<innerHeight?e.clientY+18:Math.max(5,e.clientY-tip.offsetHeight-12))+'px';
  });
  for(const name of ['pointerdown','pointerup','mousedown','mouseup','dblclick','auxclick'])on(name,block);
  on('keydown',e=>{if(e.key==='Escape'){block(e);finish('')}});
  on('click',e=>{
    block(e);
    if(e.isTrusted&&e.target instanceof Element)finish(tools.path(e.target));
  });
  return true;
}

export function replayControl(step,popupDom,tools){
  if(document.readyState!=='complete')return false;
  const {kind,target:t,value}=step;
  const matches=document.evaluate(t.xpath,document,null,7,null);
  if(matches.snapshotLength!==1)return false;
  const el=matches.snapshotItem(0);
  if(el.localName!==t.tag||el.type!==t.type||el.disabled||el.closest('[hidden],[inert],[aria-disabled=true]'))return false;
  const toggle=['check','uncheck'].includes(kind);
  const surface=toggle&&el.labels?.[0]?.getClientRects().length?el.labels[0]:el;
  if(!surface.getClientRects().length||getComputedStyle(surface).visibility!=='visible')return false;
  if(kind==='search'?!tools.searchButton(el):!tools.input(el))return 'denied';
  if(kind==='fill'&&['checkbox','radio','select-one'].includes(el.type)||
     kind==='select'&&el.type!=='select-one'||
     ['check','uncheck'].includes(kind)&&!['checkbox','radio'].includes(el.type))return 'denied';
  const {blocked,popup,moving,indices}=popupDom([el],t.popup);
  if(moving)return false;
  if(blocked||!indices.length)return popup==='page'?'waiting':'blocked';
  surface.scrollIntoView({block:'center',behavior:'instant'});
  const b=surface.getBoundingClientRect();
  if(!surface.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2)))return 'blocked';
  el.focus({preventScroll:true});
  if(kind==='search'){el.click();return true}
  if(kind==='enter'){
    if(!tools.enter(el))return 'denied';
    const key=type=>el.dispatchEvent(new KeyboardEvent(type,{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true,cancelable:true}));
    if(key('keydown')&&key('keypress')&&el.form){
      const btn=el.form.querySelector('button:not([type]),button[type=submit],input[type=submit]');
      if(btn?.disabled)return 'denied';
      el.form.requestSubmit(btn||undefined);
    }
    key('keyup');return true;
  }
  if(kind==='check'||kind==='uncheck'){
    const desired=kind==='check';
    if(el.checked!==desired)el.click();
    return el.checked===desired?true:'rejected';
  }
  if(el.readOnly)return 'denied';
  if(kind==='select'&&![...el.options].some(o=>o.value===value&&!o.disabled))return false;
  const proto=el.localName==='select'?HTMLSelectElement.prototype:el.localName==='textarea'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto,'value').set.call(el,value);
  el.dispatchEvent(new Event('input',{bubbles:true}));
  el.dispatchEvent(new Event('change',{bubbles:true}));
  return el.value===value?true:'rejected';
}
