import {setTimeout as delay} from 'node:timers/promises';
import {event} from './monitor.js';
import {pageTools} from './page-tools.js';
export const prompt='等待人工验证：请在当前网页完成验证，完成后自动继续。';
// Only observe the top document. Never interact with challenge frames, reload
// the page or retry an action whose side effects may already have happened.
export async function waitVerification(read,notify=()=>{}){
  const start=Date.now();
  if(!await read())return 0;
  event('replay','verification.wait',prompt,{},'warn');
  await notify(prompt);
  let clear=0;
  while(Date.now()-start<180000){
    await delay(450);
    const state=await read();
    clear=state===false?clear+1:0;
    if(clear>=2){
      await notify('');
      event('replay','verification.clear','验证提示已消失，继续核对页面',{},'ok');
      return Date.now()-start;
    }
  }
  throw Error('等待人工验证超过 3 分钟，回放已停止');
}
export function checkPage(page,notify){
  return waitVerification(async()=>{
    if(page.isClosed())throw Error('回放页已关闭');
    return page.evaluate(pageTools,'verification').catch(()=>null);
  },notify);
}
