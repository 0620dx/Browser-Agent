// Runs in a dedicated Chromium isolated world, never the site's JS context.
export function dockView(channel){
  if(window.top!==window||!/^https?:$/.test(location.protocol))return;
  const send=(op,params={})=>globalThis[channel](JSON.stringify({op,...params}));
  const mount=()=>{
    if(!document.documentElement||document.querySelector('[data-ba-dock]'))return;
    const host=document.createElement('ba-recorder');
    host.setAttribute('data-ba-dock','');
    const root=host.attachShadow({mode:'closed'});
    const css=new CSSStyleSheet();
    css.replaceSync([
      ':host{all:initial!important;display:block!important;position:fixed!important;z-index:2147483647!important;top:68px!important;right:16px!important;width:max-content!important;max-width:calc(100vw - 32px)!important;color-scheme:dark!important}',
      ':host([data-left]){right:auto!important;left:16px!important}#switchSide{padding:2px 6px}#approval{padding:7px 0;color:#ffd29b}',
      '*{box-sizing:border-box} [hidden]{display:none!important}',
      'section{font:13px/1.55 "Microsoft YaHei",system-ui,sans-serif;color:#e6efff;background:#111d30;border:1px solid #3b506e;border-radius:14px;padding:12px;width:min(308px,calc(100vw - 32px));box-shadow:0 10px 34px #05132638;max-height:calc(100vh - 86px);overflow:auto}',
      'header,.row{display:flex;align-items:center;gap:7px} header{margin-bottom:8px}strong{font-size:14px}small{color:#a5b9d4;font-size:12px}header b{color:#63e4ce;font-weight:500;margin-left:auto}',
      'button,input,textarea{font:inherit;padding:7px 10px;border:1px solid #3a506b;border-radius:8px;color:inherit;background:#1b2c46;min-width:0}button{cursor:pointer;font-weight:600;white-space:nowrap}button:hover{filter:brightness(1.18)}button:focus-visible,input:focus,textarea:focus{outline:2px solid #67e5d0}button:disabled{opacity:.55;cursor:default}',
      'input,textarea{background:#091424;width:100%;margin:4px 0 8px;display:block}textarea{font-family:Consolas,monospace;resize:vertical;min-height:60px}#fold{padding:0 7px;font-size:16px}#mini{background:#12233c;box-shadow:0 4px 18px #0002;color:#7ff5e1}',
      '#save,#start,#play{background:#5de2c7;color:#072b29;border-color:#5de2c7}#stop{background:#492a37;color:#ffb7bd;border-color:#754257}.row button{flex:1}',
      '#note,#sample,#out{overflow-wrap:anywhere;white-space:pre-wrap;font-size:12px;max-height:132px;overflow:auto;color:#bfd0e8;margin:7px 0 0}#note:empty,#sample:empty,#out:empty{display:none}#note.error{color:#ffafb2}#out,#sample{background:#081321;padding:8px;border-radius:8px}#editor{border-top:1px solid #304562;margin-top:10px;padding-top:8px}label{display:block;color:#bfd0e8}'
    ].join('\n'));
    root.adoptedStyleSheets=[css];
    const make=(tag,id,text,parent)=>{
      const e=document.createElement(tag);
      if(id)e.id=id;
      if(text)e.textContent=text;
      parent.append(e);return e;
    };
    const button=(id,title,parent,fn)=>{
      const b=make('button',id,title,parent);
      b.type='button';
      b.onclick=e=>{if(e.isTrusted)fn()};
      return b;
    };
    let state={},waiting=false;
    const mini=button('mini','● 录制',root,()=>fold(false));
    const box=make('section','box','',root);
    const head=make('header','','',box);
    make('strong','','Browser Agent',head);
    const badge=make('b','badge','已就绪',head);
    button('switchSide','↔',head,()=>host.toggleAttribute('data-left')).title='将工具栏移到另一侧';
    button('fold','−',head,()=>fold(true)).title='收起工具栏';
    function fold(v){box.hidden=v;mini.hidden=!v}
    fold(false);
    const name=make('input','name','',box);
    name.placeholder='流程名称（可选）';name.maxLength=80;name.autocomplete='off';
    const shotLabel=make('label','shotsLabel','',box);
    shotLabel.style.cssText='display:flex;gap:6px;align-items:center;margin:3px 0 10px;font-size:12px;cursor:pointer';
    const shots=make('input','shots','',shotLabel);
    shots.type='checkbox';shots.style.cssText='width:15px;height:15px;margin:0;accent-color:#52d7c0';
    shotLabel.append('点击前后截图（可选，较慢）');
    const controls=make('div','','',box);controls.className='row';
    const start=button('start','开始录制',controls,()=>action('start',{name:name.value.trim(),screenshots:shots.checked}));
    const restore=button('restore','上次录制',controls,()=>action('restore'));
    const back=button('back','后退',controls,()=>action('back'));
    const add=button('add','＋ 取值',controls,()=>{editor.hidden=!editor.hidden;if(!editor.hidden)label.focus()});
    const stop=button('stop','停止并保存',controls,()=>action('stop'));
    // Playwright dismisses unattended native confirm() dialogs. Keep the
    // confirmation explicit, local to this dock, and tied to this workflow.
    let pendingId;
    const play=button('play','新标签页回放',controls,()=>{
      pendingId=state.id;
      approval.hidden=false;
      question.textContent='确认回放「'+state.latest+'」共 '+state.total+' 步？将真实点击，可能产生业务修改。';
    });
    const approval=make('div','approval','',box);approval.hidden=true;
    const question=make('div','question','',approval);
    const choice=make('div','','',approval);choice.className='row';
    button('cancelPlay','取消',choice,()=>{pendingId=null;approval.hidden=true});
    button('confirmPlay','确认回放',choice,()=>{
      approval.hidden=true;
      if(pendingId&&pendingId===state.id&&!state.busy&&!state.recording)action('play',{id:pendingId});
      pendingId=null;
    });
    const editor=make('div','editor','',box);
    editor.hidden=true;
    const label=make('input','label','',make('label','','标签名',editor));
    label.maxLength=60;label.placeholder='例如：作业标题';label.autocomplete='off';
    const xpath=make('textarea','xpath','',make('label','','XPath · 当前页面',editor));
    xpath.placeholder='粘贴 XPath，例如 //main//h2';xpath.maxLength=2048;xpath.spellcheck=false;
    const tools=make('div','','',editor);tools.className='row';
    const data=()=>({label:label.value.trim(),selector:xpath.value.trim()});
    button('preview','预览',tools,()=>action('preview',data()));
    button('save','保存为步骤',tools,()=>action('save',data()));
    const sample=make('div','sample','',editor);
    xpath.oninput=()=>{sample.textContent=''};
    const note=make('div','note','',box);note.setAttribute('role','status');
    const out=make('div','out','',box);
    const set=(el,value)=>{if(el.textContent!==value)el.textContent=value};
    function action(op,args){
      if(waiting)return;
      waiting=true;
      set(note,op==='play'?'正在回放…':'处理中…');
      disable();send(op,args);
    }
    function disable(){
      for(const b of box.querySelectorAll('button'))if(!['fold','switchSide'].includes(b.id))b.disabled=waiting||!!state.busy;
    }
    globalThis.updateRecorder=(s,reply)=>{
      const wasPlaying=state.playing;
      const changed=!!state.recording!==!!s.recording;
      state=s;
      if(reply)waiting=false;
      const rec=s.recording;
      badge.style.color=rec?'#ffadb7':'#63e4ce';
      shotLabel.hidden=rec||s.playing;
      const status=s.verification?'等待人工验证':s.login?'等待登录':s.playing?'回放 '+s.step+'/'+s.total:rec?'● 录制 '+s.count+' 步':s.id?'已保存 '+s.total+' 步':'已就绪';
      set(badge,status);set(mini,'◉ '+(s.popupHint||status));
      restore.hidden=rec||s.playing||!!s.id;
      start.hidden=rec||s.playing;name.hidden=rec||s.playing||!!s.id;
      set(start,s.id?'重新录制':'开始录制');
      back.hidden=stop.hidden=add.hidden=!rec;
      play.hidden=rec||!s.id||s.playing;
      if(play.hidden||pendingId!==s.id){approval.hidden=true;pendingId=null}
      if(!rec)editor.hidden=true;
      if(changed){label.value=xpath.value='';sample.textContent=''}
      if(reply?.suggestion)xpath.value=reply.suggestion;
      if(reply?.op==='preview')set(sample,reply.preview||'');
      if(reply?.op==='save'&&!reply.error){
        editor.hidden=true;label.value=xpath.value='';sample.textContent='';
      }
      if(reply||!waiting||s.login||s.verification){
        set(note,reply?.error||s.popupHint||s.message||(rec?'按正常流程操作，需要保存文字时点「＋ 取值」。':s.id?s.latest:'请先完成登录，再开始录制。'));
        note.className=reply?.error||s.failed?'error':'';
      }
      set(out,s.results||'');
      disable();
      if(s.playing&&!s.login&&!s.verification)fold(true);
      if(s.verification||s.login||wasPlaying&&!s.playing)fold(false);
      if(reply?.op==='play')fold(false);
    };
    for(const type of ['click','mousedown','pointerdown','keydown','keyup','input','change','submit'])
      root.addEventListener(type,e=>e.stopPropagation());
    // showModal() makes nodes outside its top layer inert, even at max z-index.
    // Move the same shadow host (including draft XPath) and restore it on close.
    function position(){
      const open=[...document.querySelectorAll('dialog[open]:modal')];
      const dialog=open.find(d=>d.contains(document.activeElement)&&!open.some(n=>n!==d&&d.contains(n)&&n.contains(document.activeElement)))||open.at(-1);
      const parent=dialog||document.documentElement;
      if(parent&&host.parentElement!==parent)parent.append(host);
    }
    position();
    const watcher=new MutationObserver(changes=>{
      if(!host.isConnected||changes.some(m=>m.type==='attributes'||[...m.addedNodes].some(n=>n.nodeType===1&&(n.matches('dialog[open]')||n.querySelector('dialog[open]')))))position();
    });
    watcher.observe(document.documentElement,{subtree:true,attributes:true,attributeFilter:['open'],childList:true});
    send('ready');
  };
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});
  else mount();
}
