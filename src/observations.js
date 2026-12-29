// Bounded per-tab evidence: never pass network payloads, selectors or form values to the model.
const observations = new WeakMap();
const privateField = /passw|passwd|token|secret|cookie|authorization|signature|signkey|session|api.?key|captcha|验证码|密码|手机号|otp|csrf/i;
const privatePath = /(?:^|\/)(?:oauth|auth|login|logout|password|verify|token|sign(?:in|out)|captcha|sms|payment|session|register)(?:[./_-]|$)/i;
export function clean(value, limit=96){
  return String(value??'').replace(/\s+/g,' ').replace(/https?:\/\/\S+/gi,'[URL]')
    .replace(/[\w.+-]+@[\w.-]+\.\w+/g,'[邮箱]').replace(/(?:bearer\s+|sk-)[\w._-]+/ig,'[隐藏]')
    .replace(/(password|token|密码|验证码|secret|cookie|authorization|key)\s*[:=：]\s*\S+/ig,'[隐藏]')
    .replace(/[\w-]{26,}|\d{5,}/g,'[隐藏]').trim().slice(0,limit);
}
function route(url){
  const u=new URL(url);
  return u.origin+u.pathname.split('/').map(x=>/^\d+$|%40|@|[0-9a-f]{12}|.{36}/i.test(x)?':id':clean(x,35)).join('/').slice(0,180);
}
function fields(object){
  if (Array.isArray(object)) return ['array',...fields(object[0])];
  if(!object||typeof object!=='object')return [];
  return Object.keys(object).filter(k=>/^[a-zA-Z_][\w.-]{0,35}$/.test(k)&&!privateField.test(k)).slice(0,18);
}
function ledger(page,origin){
  let book=observations.get(page);
  if(!book||book.origin!==origin){
    book={origin,pages:new Map(),apis:new Map()};
    observations.set(page,book);
  }
  return book;
}
export function recentRequests(page){
  if(!page || page.isClosed())return [];
  const current=observations.get(page);
  if(!current || new URL(page.url()).origin!==current.origin)return [];
  return [...current.apis.values()].sort((a,b)=>b.at-a.at).slice(0,24)
    .map(({at,...x},i)=>({id:'A'+(i+1),...x}));
}
export function observe(page){
  page.on('framenavigated',frame=>{
    if(frame===page.mainFrame() && /^https?:/.test(frame.url())) ledger(page,new URL(frame.url()).origin);
  });
  page.on('response',async response=>{
    try{
      const request=response.request();
      if (!['fetch','xhr'].includes(request.resourceType()) || request.frame()!==page.mainFrame()) return;
      const u=new URL(response.url());
      const site=new URL(page.url());
      if (!/^https?:/.test(u.protocol)||!/^https?:/.test(site.protocol)||privatePath.test(u.pathname) ||
          privatePath.test(site.pathname)||/analytics|doubleclick|telemetry|tracking|sentry/i.test(u.hostname))return;
      const book=ledger(page,site.origin);
      const path=route(u), method=request.method(), key=method+' '+path;
      const row={method,path,status:response.status(),calls:(book.apis.get(key)?.calls||0)+1,
        page:route(site),query:fields(Object.fromEntries(u.searchParams)),at:Date.now()};
      book.apis.set(key,row);
      if(book.apis.size>80)book.apis.delete(book.apis.keys().next().value);
      const headers=response.headers();
      if (!/json/i.test(headers['content-type']||'')||Number(headers['content-length']||0)>350000)return;
      const size=await request.sizes();
      if(size.responseBodySize>350000)return;
      const data=await response.json();
      row.responseKeys=fields(data);
      const arr=Array.isArray(data)?data:Object.values(data||{}).find(Array.isArray);
      if(arr){row.rows=arr.length;row.itemKeys=fields(arr[0]);}
    }catch{ /* a redirected response or non-JSON body may have no readable content */ }
  });
}
export async function snapshot(page){
  if(!page||page.isClosed()||!/^https?:/.test(page.url())) throw Error('请先打开要分析的网址');
  const url=new URL(page.url());
  if (privatePath.test(url.pathname) || await page.locator('input[type=password]:visible,input[autocomplete=one-time-code]:visible').count())
    throw Error('请先在受控窗口手动完成登录，再分析业务页面');
  const view=await page.evaluate(()=>{
    const raw=[];
    const nodes=document.querySelectorAll('h1,h2,h3,h4,button,a,[role=button],[role=tab],label,summary');
    for(const el of nodes){
      if (!el.getClientRects().length||getComputedStyle(el).visibility==='hidden'||el.closest('[contenteditable],form [type=password]'))continue;
      const text=(el.innerText||'').replace(/\s+/g,' ').trim();
      if(text&&text.length<=75)raw.push({tag:el.localName,text});
      if(raw.length>300)break;
    }
    return {title:document.title,raw};
  });
  const controls=view.raw.filter(x=>!privateField.test(x.text)&&clean(x.text)===x.text &&
    view.raw.filter(y=>x.text===y.text).length===1).slice(0,48).map((x,i)=>({id:'C'+(i+1),...x}));
  const book=ledger(page,url.origin);
  const path=route(url);
  book.pages.delete(path);
  book.pages.set(path,{path,title:clean(view.title),labels:controls.slice(0,10).map(c=>c.text)});
  if(book.pages.size>12)book.pages.delete(book.pages.keys().next().value);
  return {startUrl:url.href,site:url.origin,views:[...book.pages.values()].map((x,i)=>({id:'P'+(i+1),...x})),
    controls,apis:recentRequests(page)};
}
export function safeStep(s){
  const t=s.target||{};
  const fields=[t.name,t.type,t.placeholder,t.ariaLabel,t.selector,t.text].join(' ');
  if(s.sensitive||privateField.test(fields)||/^(password|file|hidden)$/i.test(t.type))return null;
  return {tag:t.tag||'',text:clean(t.text||t.ariaLabel||t.placeholder||t.name||'',72)};
}
