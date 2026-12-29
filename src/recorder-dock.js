import {randomUUID} from 'node:crypto';
import {dockView} from './dock-view.js';
import {event,withTrace} from './monitor.js';
const docks=new WeakMap();
export const updateDock=(page,reply)=>docks.get(page)?.(reply);

export async function attachDock(page,cdp,read,handle){
  const world='ba-'+randomUUID(),channel='action_'+randomUUID().replaceAll('-','');
  let current,busy=false;
  const frames=new Map();
  const push=async reply=>{
    if(!current||page.isClosed())return;
    const state=read();
    if(!state)return;
    const expression='globalThis.updateRecorder?.('+JSON.stringify({...state,busy:busy||state.busy})+','+JSON.stringify(reply||null)+')';
    await cdp.send('Runtime.evaluate',{contextId:current,expression,returnByValue:true}).catch(()=>{});
  };
  docks.set(page,push);
  cdp.on('Runtime.executionContextCreated',({context})=>{
    if(context.name===world)frames.set(context.id,context.auxData?.frameId);
  });
  cdp.on('Runtime.executionContextDestroyed',({executionContextId:id})=>{
    frames.delete(id);if(id===current)current=undefined;
  });
  cdp.on('Runtime.executionContextsCleared',()=>{frames.clear();current=undefined});
  cdp.on('Runtime.bindingCalled',async({name,payload,executionContextId:id})=>{
    if(name!==channel||!frames.has(id)||payload.length>15000)return;
    let data;try{data=JSON.parse(payload)}catch{return}
    if(data.op==='ready'){
      const tree=await cdp.send('Page.getFrameTree').catch(()=>null);
      if(!tree||tree.frameTree.frame.id!==frames.get(id))return;
      current=id;return push();
    }
    if(!current||id!==current||busy||!read())return;
    const op=data.op;
    if(!['start','stop','play','save','preview','restore','back'].includes(op))return;
    busy=true;
    await withTrace(randomUUID().slice(0,12),async()=>{
      const reply={op};
      try{
        event('record','dock.command','页内操作 · '+op,{op},'start');
        Object.assign(reply,await handle(data));
      }catch(e){
        reply.error=String(e.message||e).split('\n')[0].slice(0,165);
        event('record','dock.error','页内操作失败',{op,error:reply.error},'fail');
      }finally{busy=false;await push(reply)}
    });
  });
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Runtime.addBinding',{name:channel,executionContextName:world});
  await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:'('+dockView.toString()+')('+JSON.stringify(channel)+')',worldName:world});
}
