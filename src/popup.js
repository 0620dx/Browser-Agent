// Serialized into both browsers. Keep this self-contained: no page globals,
// framework hooks, mutation of business elements, or unconditional dismissals.
export function popupDom(nodes,expected){
  const query='dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true],'+
    '.ant-modal,.ant-drawer-content,.el-dialog,.el-message-box,.el-drawer,.van-popup,'+
    '.modal.show,.modal.in,.MuiDialog-paper,.v-dialog.v-overlay--active,.swal2-popup,[popover]:popover-open';
  const visible=el=>{
    const b=el.getBoundingClientRect(),css=getComputedStyle(el);
    return b.width>0&&b.height>0&&b.bottom>0&&b.right>0&&b.left<innerWidth&&b.top<innerHeight&&
      !el.closest('[hidden],[inert],[aria-hidden=true],[data-ba-dock]')&&
      css.visibility==='visible'&&Number(css.opacity)>0;
  };
  const layers=[...document.querySelectorAll(query)].filter(visible);
  // UI libraries often put role=dialog on a parent of the actual panel.
  const panels=layers.filter(el=>!layers.some(other=>el!==other&&el.contains(other)));
  const hit=el=>{
    const b=el.getBoundingClientRect();
    const x=(Math.max(0,b.left)+Math.min(innerWidth,b.right))/2;
    const y=(Math.max(0,b.top)+Math.min(innerHeight,b.bottom))/2;
    return el.contains(document.elementsFromPoint(x,y).find(e=>!e.closest('[data-ba-dock]'))||null);
  };
  const possible=panels.filter(hit);
  const ranked=possible.length?possible:panels;
  function level(el){
    if(el.matches(':modal,:popover-open'))return Infinity;
    let z=0;
    for(let n=el;n;n=n.parentElement)z=Math.max(z,Number(getComputedStyle(n).zIndex)||0);
    return z;
  }
  const top=ranked.sort((a,b)=>level(a)-level(b)).at(-1);
  const heading=top&&(top.getAttribute('aria-label')||
    document.getElementById(top.getAttribute('aria-labelledby')||'')?.innerText||
    top.querySelector('h1,h2,h3,h4,h5,h6,[role=heading],.ant-modal-title,.el-dialog__title,.modal-title')?.innerText||'');
  const popup=top?'dialog:'+heading.replace(/\s+/g,' ').trim().slice(0,100):'page';
  const moving=!!top&&top.getAnimations({subtree:true}).some(a=>
    a.playState==='running'&&a.effect?.getTiming().iterations!==Infinity&&
    (!a.transitionProperty||/^(transform|opacity|translate|scale|top|left)$/.test(a.transitionProperty)));
  const blocked=!!expected&&expected!==popup;
  const indices=[];
  if(!blocked)nodes.forEach((node,i)=>{
    if(!top||top.contains(node)&&!node.closest('[data-ba-dock]'))indices.push(i);
  });
  return {popup,blocked,indices,moving,query};
}

// Re-evaluate on every attempt: a previously unique page button can be
// a false match while an asynchronously mounted dialog is still loading.
export async function scopedTarget(locator,expected){
  const result=await locator.evaluateAll(popupDom,expected).catch(()=>null);
  if(!result)return {count:-1};
  if(result.moving)return {count:0,popup:result.popup};
  const {indices,popup,blocked}=result;
  const count=indices.length;
  if(count!==1)return {count,popup,blocked};
  // A dialog locator must not fall through to the document if it disappears.
  const narrowed=popup==='page'?locator:locator.and(locator.page().locator(':is('+result.query+') *'));
  if(popup==='page')return {count,popup,locator:narrowed};
  const check=await narrowed.evaluateAll(popupDom,popup).catch(()=>null);
  if(check?.indices.length!==1)return {count:0,popup};
  return {count,popup,locator:narrowed.nth(check.indices[0])};
}

// On the last click the URL may not change at all. Observe the actual
// post-click layer rather than treating dispatch as business success.
export async function settledPopup(read,expected){
  const deadline=Date.now()+(expected?5000:1500);
  let last;
  do{
    const state=await read().catch(()=>null);
    const value=state&&!state.moving?state.popup:null;
    if(value&&value===last&&(!expected||value===expected))return value;
    last=value;
    await new Promise(resolve=>setTimeout(resolve,180));
  }while(Date.now()<deadline);
  if(expected)throw Error('回放后的弹窗状态与录制不符，未重复点击');
}
