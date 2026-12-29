import {event} from './monitor.js';

// Open from the signed-in page in the same browser context. This leaves normal
// tab-session inheritance to Chromium. We never read or inject browser storage.
export async function newReplayTab(source,startUrl){
  const ctx=source.context();
  let tab;
  if(/^https?:/.test(source.url())&&new URL(source.url()).origin===new URL(startUrl).origin){
    const cdp=await ctx.newCDPSession(source);
    try{
      const {frameTree}=await cdp.send('Page.getFrameTree');
      const {executionContextId}=await cdp.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'ba-tab-launch'});
      const opened=source.waitForEvent('popup',{timeout:4000}).catch(()=>null);
      const {result}=await cdp.send('Runtime.evaluate',{contextId:executionContextId,userGesture:true,
        expression:'(()=>{const tab=window.open("about:blank","_blank");if(!tab)return false;tab.opener=null;return true})()'});
      if(result.value){
        tab=await opened;
        if(!tab||tab.url()!=='about:blank')throw Error('未能确认空白回放标签页，请重试');
      }
    }finally{await cdp.detach().catch(()=>{})}
  }
  if(!tab)tab=await ctx.newPage();
  if(tab===source||tab.context()!==ctx)throw Error('回放标签页创建失败');
  await tab.bringToFront();
  event('replay','replay.tab','已创建独立回放标签页',{preserved:true,tabs:ctx.pages().length},'ok');
  return tab;
}
