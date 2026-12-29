// Executed in the top-level document only after a user action. No outerHTML,
// input values, URLs or page text are returned. Node details stay in the host UI.
export function inspectElement({xpath,move,index=0},tools){
  const error=message=>({message,count:0,visible:0,index:0});
  if(!xpath?.trim())return error('请拾取元素或输入 XPath');
  if(xpath.length>2048)return error('XPath 过长');
  let snapshot;
  try{snapshot=document.evaluate(xpath,document,null,7,null)}
  catch{return error('XPath 无效 · 请选择元素或文字节点')}
  const count=snapshot.snapshotLength;
  if(!count)return error('匹配 0 项 · 请检查页面、弹窗或路径');
  if(count>200)return error('超过 200 项 · 请缩小 XPath 范围');
  const hits=[];
  for(let i=0;i<count;i++){
    const node=snapshot.snapshotItem(i);
    const el=node.nodeType===3?node.parentElement:node;
    if(el instanceof Element&&!el.closest('script,style,noscript,template,[data-ba-dock]'))hits.push(el);
  }
  if(!hits.length)return error('请指向页面中的元素或文字节点');
  index=((Number(index)||0)%hits.length+hits.length)%hits.length;
  const visible=el=>el.getClientRects().length>0&&!el.closest('[hidden],[inert],[aria-hidden=true]')&&
    getComputedStyle(el).visibility==='visible'&&el.checkVisibility?.({opacityProperty:true})!==false;
  let el=hits[index];
  if(move){
    const next=move==='parent'?el.parentElement:move==='child'?el.firstElementChild:
      move==='prev'?el.previousElementSibling:move==='next'?el.nextElementSibling:null;
    if(!next||next.matches('html,head,script,style,template,noscript,[data-ba-dock]'))return error('这个方向没有可检查的元素');
    el=next;
  }
  const shown=visible(el);
  if(shown){
    if(!['html','body'].includes(el.localName))el.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
    // Highlight without inserting siblings (which could alter nth-child/XPath).
    try{el.animate([{outline:'3px solid #00ad9c',outlineOffset:'2px'},
      {outline:'3px solid #00ad9c',outlineOffset:'2px',offset:0.82},
      {outline:'3px solid transparent',outlineOffset:'2px'}],{duration:2100})}catch{}
  }
  const attr=x=>/^[\w-]{1,45}$/.test(x||'')&&!/token|passw|secret|apikey|csrf|[a-z0-9]{22,}/i.test(x)?x:'';
  const summary=n=>'<'+n.localName+'>'+(attr(n.id)?' #'+n.id:'');
  const ancestry=[],css=[];
  for(let n=el;n;n=n.parentElement){
    if(ancestry.length<6)ancestry.unshift(summary(n));
    if(css.length>0&&css[0][0]==='#')continue;
    if(attr(n.id)&&document.querySelectorAll('#'+CSS.escape(n.id)).length===1){
      css.unshift('#'+CSS.escape(n.id));continue;
    }
    let idx=1;
    for(let s=n.previousElementSibling;s;s=s.previousElementSibling)if(s.localName===n.localName)idx++;
    css.unshift(CSS.escape(n.localName)+':nth-of-type('+idx+')');
  }
  const b=el.getBoundingClientRect();
  const name=attr(el.getAttribute('name')),role=attr(el.getAttribute('role'));
  const classes=[...el.classList].filter(attr).slice(0,4).join(' ');
  const amount=move?1:count,vis=move?Number(shown):hits.filter(visible).length;
  const selector=css.join(' > ');
  let valid=false;
  try{const nodes=document.querySelectorAll(selector);valid=nodes.length===1&&nodes[0]===el}catch{}
  return {count:amount,visible:vis,index:move?0:index,total:move?1:hits.length,
    message:'匹配 '+amount+' 项 · 可见 '+vis+' 项 · 第 '+(move?1:index+1)+' 项'+(shown?'':'（隐藏）'),
    node:summary(el),attrs:['角色 '+(role||'—')+'     名称 '+(name||'—'),
      '尺寸 '+Math.round(b.width)+' × '+Math.round(b.height)+' px     子元素 '+el.childElementCount,
      '类名 '+(classes||'—')].join('\r\n'),
    tree:ancestry.join('  ›  '),css:valid?selector:'',path:tools.path(el)};
}
