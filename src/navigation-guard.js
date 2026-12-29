// Observe completed documents, not API polling or history.replaceState events.
// A pause stops the tab; it never skips an error page to go on to a business page.
import {event} from './monitor.js';

export const pauseMessage='检测到页面与错误页反复跳转，已暂停此标签页。请检查网站状态后手动重新打开网址。';
const states=new WeakMap();
const errorRoute=/(?:^|\/)(?:error(?:[-_]?page)?|[45]\d\d)(?:\.html?)?\/?$/i;
function pathOf(raw){
  if(!/^https?:\/\//i.test(raw)||!URL.canParse(raw))return '';
  const u=new URL(raw);
  return u.origin+u.pathname;
}
export function detector(){
  let current='',from='',hits=[],pair='';
  return {
    navigate(url){
      const next=pathOf(url);
      if(next!==current){from=current;current=next}
    },
    document(url,now=Date.now()){
      const target=pathOf(url);
      if(!target||target!==current||!from||new URL(from).origin!==new URL(target).origin||
          !errorRoute.test(new URL(target).pathname)||errorRoute.test(new URL(from).pathname)){
        hits=[];pair='';return;
      }
      // The source can change from /login to /dashboard without a successful document.
      const key=target;
      if(key!==pair)hits=[];
      pair=key;
      hits=hits.filter(t=>now-t<=30000);
      hits.push(now);
      // Require another transition FROM the business route before the next hit.
      const source=from;
      from='';
      if(hits.length>=3)return {from:source,url:target,count:hits.length,windowMs:now-hits[0]};
    }
  };
}
// Browser protocol: a script requested the error document, its router
// went back without loading another document, then the same error committed.
// Only count committed main-frame documents, never requests or URL updates.
export function scriptDetector(){
  let current='',pending,previous;
  return {
    intent(url,reason){
      const target=pathOf(url);
      pending=undefined;
      if(reason!=='scriptInitiated'||!current||!target||
         new URL(current).origin!==new URL(target).origin||
         !errorRoute.test(new URL(target).pathname)||errorRoute.test(new URL(current).pathname))return;
      pending={from:current,url:target,reason};
      return pending;
    },
    within(url,type){
      current=pathOf(url);
      if(previous&&type==='historyApi'&&current&&new URL(current).origin===new URL(previous.url).origin&&
          !errorRoute.test(new URL(current).pathname))previous.returned=current;
    },
    commit(url,now=Date.now()){
      current=pathOf(url);
      const hit=pending;
      pending=undefined;
      if(!hit||hit.url!==current){previous=undefined;return}
      if(previous?.returned&&previous.url===current&&now-previous.at<=30000){
        return {...hit,count:2,windowMs:now-previous.at,firstFrom:previous.from,returned:previous.returned};
      }
      previous={...hit,at:now};
    }
  };
}
export function pauseDescription(reason){
  if(!reason)return null;
  const path=new URL(reason.url).pathname;
  return (reason.reason==='scriptInitiated'?'站点脚本重复跳转':'页面连续跳转')+'至 '+path+
    '（'+reason.count+' 次），已暂停此标签页。';
}
export async function observeNavigationReason(page,cdp){
  const state=states.get(page);
  if(!state)return;
  await cdp.send('Page.enable');
  const {frameTree}=await cdp.send('Page.getFrameTree');
  let main=frameTree.frame.id;
  state.script.commit(frameTree.frame.url);
  cdp.on('Page.frameRequestedNavigation',e=>{
    if(e.frameId!==main||state.reason)return;
    const intent=state.script.intent(e.url,e.reason);
    if(intent)event('browser','navigation.intent','页面脚本请求跳转到错误页',intent,'warn',{trace:state.activity()});
  });
  cdp.on('Page.navigatedWithinDocument',e=>{
    if(e.frameId===main&&!state.reason)state.script.within(e.url,e.navigationType);
  });
  cdp.on('Page.frameNavigated',({frame})=>{
    if(frame.parentId)return;
    main=frame.id;
    if(state.reason)return;
    const reason=state.script.commit(frame.url);
    if(reason)void state.pause(reason);
  });
}
export const paused=page=>states.get(page)?.reason;
export function assertReady(page){if(paused(page))throw Error(pauseDescription(paused(page)))}
export function resetGuard(page,url){
  const s=states.get(page);
  if(!s)return;
  if(s.stopping)throw Error('正在停止循环跳转，请稍后重试');
  s.reason=null;
  s.track=detector();s.script=scriptDetector();s.entry=pathOf(url);
}
export function guardNavigation(page,activity,onPause){
  const state={track:detector(),script:scriptDetector(),activity,reason:null,stopping:false};
  states.set(page,state);
  page.on('framenavigated',frame=>{
    if(frame!==page.mainFrame())return;
    if(state.reason&&!state.stopping&&/^https?:/.test(frame.url()))resetGuard(page,frame.url());
    if(!state.reason)state.track.navigate(frame.url());
  });
  page.on('domcontentloaded',async()=>{
    if(state.reason||page.isClosed())return;
    const reason=state.track.document(page.url());
    if(reason)await state.pause(reason);
  });
  state.pause=async reason=>{
    if(state.reason||page.isClosed())return;
    const first=reason.firstFrom||reason.from;
    reason.entry=state.entry&&new URL(state.entry).origin===new URL(first).origin?state.entry:first;
    state.reason=reason;
    state.stopping=true;
    const trace=activity();
    event('browser','navigation.loop','连续错误跳转 · 停止当前标签页',reason,'warn',{trace});
    onPause?.();
    try{
      await page.goto('about:blank',{waitUntil:'commit',timeout:4000});
      if(page.url()!=='about:blank')throw Error('暂停页被新导航打断');
      const route=[reason.firstFrom,reason.firstFrom&&reason.url,reason.returned,
        reason.returned!==reason.from?reason.from:null,reason.url].filter(Boolean).map(x=>new URL(x).pathname).join(' → ');
      await page.setContent('<!doctype html><meta charset="utf-8"><title>Browser Agent · 已暂停循环跳转</title>'+
        '<main style="margin:14vh auto;max-width:680px;padding:28px;font:16px/1.8 system-ui;color:#223148">'+
        '<small style="color:#16756c">Browser Agent　／　导航保护</small><h1>已暂停循环跳转</h1>'+
        '<p id="why"></p><p id="route" style="padding:16px;background:#eff5fa;border-radius:10px;overflow-wrap:anywhere"></p>'+
        '<p>此标签页已停止请求，不会自动重试。浏览器配置没有清除。如在录制，请先停止并保存。</p>'+
        '<p>可在控制台点击「普通浏览器对照」，或在监控调试中搜索 navigation.loop 查看详情。</p></main>',
        {waitUntil:'domcontentloaded',timeout:3000});
      await page.evaluate(({why,route})=>{
        document.getElementById('why').textContent=why;
        document.getElementById('route').textContent=route;
      },{why:pauseDescription(reason),route});
      event('browser','navigation.paused','已暂停，等待手动操作',{},'ok',{trace});
    }catch(e){
      // Stop only the looping tab if it is still navigating; leave the profile and other tabs alone.
      if(!page.isClosed()&&page.url()!=='about:blank')await page.close().catch(()=>{});
      event('browser','navigation.interrupted','暂停页面未能显示',{error:e.message,closed:page.isClosed()},'warn',{trace});
    }finally{state.stopping=false}
  };
}
