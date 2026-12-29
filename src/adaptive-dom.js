// Serialized into the main document. All selectors and URLs come from DOM
// observations or an explicit user recording, never from generated code.
export function inspectDOM({mode,fields,choice,example}){
  const visible=n=>n?.getClientRects().length&&!n.closest('[hidden],[inert],[aria-hidden=true],[data-ba-dock]')&&
    getComputedStyle(n).visibility==='visible'&&n.checkVisibility?.({opacityProperty:true})!==false;
  const cls=n=>[...(n?.classList||[])].filter(x=>/^[a-zA-Z][a-zA-Z_-]{1,30}$/.test(x)).slice(0,2);
  const label=n=>n?.localName+(cls(n).length?'.'+cls(n).join('.'):'');
  const ancestor=n=>{
    const a=[];
    for(let k=n;k&&k!==document.body&&a.length<10;k=k.parentElement)a.unshift(label(k));
    return a.join(' > ');
  };
  if(mode==='fields'){
    const lookup=x=>{
      try{
        const hit=document.evaluate(x,document,null,XPathResult.ORDERED_NODE_SNAPSHOT_TYPE,null);
        return Array.from({length:Math.min(hit.snapshotLength,40)},(_,i)=>hit.snapshotItem(i)).filter(n=>n.nodeType===1&&visible(n));
      }catch{return []}
    };
    return fields.map(f=>{
      const candidates=[...f.paths];
      const nodes=lookup(f.paths[0]);
      const add=x=>{if(!candidates.includes(x)&&candidates.length<12)candidates.push(x)};
      const tag=n=>/^[a-z][a-z0-9]*$/.test(n.localName)?n.localName:'*';
      const stable=n=>cls(n)[0]?'//*[contains(concat(" ",normalize-space(@class)," ")," '+cls(n)[0]+' ")]':'';
      if(!f.frozen&&nodes.length===1){
        const node=nodes[0],p=node.parentElement;
        if(/^h[1-6]$/.test(node.localName)){
          if(stable(p))add(stable(p)+'/'+tag(node));
          add('//'+tag(node));
        }
        if(cls(node)[0])add(stable(node));
        const meaningful=[...node.children].filter(k=>visible(k)&&cls(k)[0]&&k.innerText?.trim());
        if(meaningful.length===1&&meaningful[0].innerText.trim()===node.innerText.trim())
          add(stable(meaningful[0]));
        if(stable(p)&&cls(node)[0])add(stable(p)+stable(node));
      }
      const paths=[],stats=[];
      for(const x of candidates){
        const matches=lookup(x);
        if(!f.frozen&&x!==f.paths[0]&&(!matches.length||!nodes.length||
          !matches.every(k=>nodes.some(n=>k===n||n.contains(k)))))continue;
        paths.push(x);
        stats.push({id:'S'+paths.length,path:x,count:matches.length,examples:matches.slice(0,4).map(n=>({
          node:label(n),parent:label(n.parentElement),length:n.innerText?.trim().length||0,
          children:[...n.children].slice(0,4).map(label),related:n.closest('section,article,main,div')?.localName
        }))});
      }
      return {paths,stats};
    });
  }
  if(mode==='scroll'){
    const before=scrollY;
    window.scrollBy(0,Math.max(300,Math.round(innerHeight*.88)));
    return {moved:before!==scrollY};
  }
  const pools=new Map();
  for(const a of [...document.querySelectorAll('a[href]')].slice(0,2400)){
    if(!(a instanceof HTMLAnchorElement)||a.origin!==location.origin||!/^https?:$/.test(a.protocol)||
       a.username||a.password||a.hasAttribute('download')||a.hasAttribute('onclick')||
       a.closest('form,[contenteditable]')||a.querySelector('input,textarea')||!visible(a))continue;
    const u=new URL(a.href);
    if(/^#(?:reply|comment|post|fragment|section)?[-_]?\d*$/i.test(u.hash))u.hash='';
    const d=new URL(example);
    const sameDetail=!u.search&&/^\d+$/.test(u.pathname.split('/').at(-1))&&
      u.pathname.split('/').slice(0,-1).join('/')===d.pathname.split('/').slice(0,-1).join('/');
    const text=a.innerText.replace(/\s+/g,' ').trim();
    if(!text||text.length>300||u.href.length>512||u.href===location.href||
       /logout|signout|delete|remove|unsubscribe|purchase|checkout|token|password|session|secret|signature|支付|付款|删除|注销|退出|退订|购买|下单|审批|提交/i.test(u.href+' '+(sameDetail&&text.length>12?'':text)))continue;
    if([...u.searchParams].some(([k,v])=>!/^(?:id|p|item|product|article|post|topic|detail|sku|page|v|book)(?:id|_id)?$/i.test(k)||!/^[\w.-]{1,72}$/.test(v)))continue;
    const shape=ancestor(a);
    const key=shape+'|'+u.pathname.split('/').filter(Boolean).length+'|'+[...u.searchParams.keys()].sort().join(',');
    if(!pools.has(key))pools.set(key,{key,shape,items:[],seen:new Set()});
    const pool=pools.get(key);
    if(mode==='click'&&key===choice.key&&u.href===choice.url){
      pool.items.push(a);continue;
    }
    if(mode==='click'||pool.seen.has(u.href)||pool.items.length>=150)continue;
    pool.seen.add(u.href);
    pool.items.push({url:u.href,text});
  }
  if(mode==='click'){
    const matches=pools.get(choice.key)?.items||[];
    if(matches.length!==1)return {state:matches.length?'ambiguous':'missing'};
    const a=matches[0];
    if(a.target&&a.target!=='_self')return {state:'separate'};
    a.scrollIntoView({block:'center'});
    // A wrapped inline link may have empty space at the centre of its union rect.
    const hit=[...a.getClientRects()].some(b=>{
      const left=Math.max(0,b.left),right=Math.min(innerWidth,b.right);
      const top=Math.max(0,b.top),bottom=Math.min(innerHeight,b.bottom);
      return left<right&&top<bottom&&a.contains(document.elementFromPoint((left+right)/2,(top+bottom)/2));
    });
    if(!hit)return {state:'blocked'};
    a.click();return {state:'clicked'};
  }
  const result=[];
  for(const {key,shape,items} of pools.values()){
    if(items.length<2&&!items.some(v=>v.url===example))continue;
    const u=new URL(items[0].url),d=new URL(example);
    const paths=items.map(v=>new URL(v.url).pathname.split('/'));
    const structure=paths[0].map((k,i)=>paths.every(p=>p[i]===k)&&/^[a-zA-Z_-]{1,25}$/.test(k)?k:k?'{}':'').join('/');
    result.push({key,shape,items,structure,exampleHit:items.some(v=>v.url===example),
      routeMatch:u.pathname.split('/').length===d.pathname.split('/').length&&
        u.pathname.split('/').slice(0,-1).join('/')===d.pathname.split('/').slice(0,-1).join('/')});
  }
  return result.sort((a,b)=>Number(b.exampleHit)-Number(a.exampleHit)||Number(b.routeMatch)-Number(a.routeMatch)||b.items.length-a.items.length).slice(0,12);
}
