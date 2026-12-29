import {scopedTarget} from './popup.js';
import {assertReady} from './navigation-guard.js';
import {event} from './monitor.js';

// Resolve an unambiguous visible match after SPA hydration. Never pick an arbitrary
// "first" button when a list has multiple identical labels.
export async function locateRecorded(page,step,origin,onLogin,onPopup=()=>{},gate){
  const t=step.target||{}, options=[];
  const tag=String(t.tag||'').toLowerCase(), text=String(t.text||'').replace(/\s+/g,' ').trim();
  const add=(method,loc)=>options.push({method,loc:loc.filter({visible:true})});
  const role=t.role||({button:'button',a:'link'})[tag];
  const label=t.accessibleName||t.ariaLabel;
  if(role&&(label||text))add('role+name',page.getByRole(role,{name:label||text,exact:true}));
  if(label&&validName(tag))add('title',page.locator(tag+'[title='+JSON.stringify(label)+']'));
  function validName(v){return /^[a-z][a-z0-9-]*$/.test(v)}
  if(t.placeholder)add('placeholder',page.getByPlaceholder(t.placeholder,{exact:true}));
  if(t.name)add('name',page.locator('[name='+JSON.stringify(t.name)+']'));
  const validTag=/^[a-z][a-z0-9-]*$/.test(tag);
  const exact=text?page.getByText(text,{exact:true}):null;
  if(exact&&validTag)add('tag+exact-text',page.locator(tag).and(exact));
  if(t.selector){
    // innerText contains line breaks between block children, whereas hasText
    // uses their concatenated textContent. Compare rendered text below.
    add('recorded-selector',page.locator(t.selector));
  }
  if(/(?:li|tr)(?:[.#][\w-]+)*:nth-of-type\(/i.test(t.selector||'')){
    // Do not take a transient unique button from a partially loaded list instead of its recorded row.
    for(let i=options.length-1;i>=0;i--)if(options[i].method!=='recorded-selector')options.splice(i,1);
  }
  if(exact&&!validTag)add('exact-text',exact);
  if(text&&validTag&&!/(?:li|tr)(?:[.#][\w-]+)*:nth-of-type\(/i.test(t.selector||''))add('tag+text',page.locator(tag).filter({hasText:text}));
  if(t.rowHref){
    options.length=0;
    if(new URL(t.rowHref).origin!==origin)throw Error('列表链接已跨站');
    add('list-link',page.locator('a[href='+JSON.stringify(t.raw)+']:not([download]):not([onclick])').filter({hasText:t.text}));
  }
  if(!options.length)throw Error('缺少可用定位信息');
  let started=Date.now();const timeout=Number(process.env.STEP_TIMEOUT_MS||15000);
  let counts={},waiting=false,blocked=false,notice='',extra=false;
  do{
    assertReady(page);
    if(gate)started+=await gate();
    if(page.isClosed())throw Error('受控窗口已关闭');
    if(new URL(page.url()).origin!==origin)throw Error('页面已离开录制站点，停止执行');
    if(/\/(login|signin|passport)(\/|$)/i.test(new URL(page.url()).pathname)){
      if(!onLogin||!await onLogin())throw Error('登录已失效，请重新登录后再回放');
      started=Date.now();continue;
    }
    counts={};
    for(const {method,loc:base} of options){
      const match=await scopedTarget(base,t.popup);
      blocked=match.blocked;
      counts[method]=match.count;
      if(blocked){
        extra=match.popup!=='page';
        const message=extra?'出现额外弹窗，请手动处理后继续':'等待录制时的弹窗出现';
        if(message!==notice){
          event('replay','recorded.popup',message,{expected:t.popup,actual:match.popup},extra?'warn':'info');
          notice=message;onPopup(message);
        }
        break;
      }
      if(notice){notice='';extra=false;onPopup('')}
      const loc=match.locator;
      if(!loc)continue;
      if(t.rowHref&&!await loc.evaluate((a,t)=>a.href===t.rowHref&&(!a.target||a.target==='_self')&&a.innerText.trim().replace(/\s+/g,' ')===t.text,t).catch(()=>false))continue;
      if(text&&['tag+text','recorded-selector'].includes(method)){
        const observed=await loc.evaluate(el=>(el.innerText||el.textContent||'').replace(/\s+/g,' ').trim(),undefined,{timeout:450}).catch(()=>'');
        if(observed!==text&&!(text.length>=175&&observed.startsWith(text)))continue;
      }
      event('replay','recorded.locator','已定位录制元素',{method,counts,waitMs:Date.now()-started},'ok');
      return {locator:loc,matchedBy:match.popup==='page'?method:'dialog+'+method};
    }
    if(!waiting){waiting=true;event('replay','recorded.wait','等待页面渲染或唯一匹配',{counts,timeout})}
    await page.waitForTimeout(180);
  }while(Date.now()-started<(extra?Math.max(30000,timeout):timeout));
  if(blocked)throw Error(t.popup==='page'?'有额外弹窗遮挡，未点击底层按钮。请先处理弹窗':'没有等到录制时的弹窗，已停止以免误点底层页面');
  const ambiguous=Object.values(counts).some(n=>n>1);
  throw Error((ambiguous?'存在多个同名元素，无法唯一定位':'页面未出现可见目标')+'：'+(text||label||t.placeholder||tag).slice(0,55)+'（等待 '+timeout+' ms）');
}
