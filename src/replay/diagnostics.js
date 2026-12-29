import { renderReport } from './report.js';
import fs from 'node:fs/promises';
import path from 'node:path';

export async function createDiagnostics(root = './logs') {
  await fs.mkdir(root, { recursive: true });
  const id = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = path.resolve(root, `replay-${id}`);
  await fs.mkdir(dir, { recursive: true });
  const textPath = path.join(dir, 'replay.log');
  const eventsPath = path.join(dir, 'events.jsonl');
  const errorPath = path.join(dir, 'errors.jsonl');
  await fs.writeFile(errorPath, '');
  const redact = value => {
    let s = String(value ?? '').replace(/Bearer\s+\S+/gi,'Bearer [REDACTED]').replace(/(cookie|set-cookie)\s*:\s*[^\\\r\n]*/gi,'$1: [REDACTED]');
    s = s.replace(/(authorization|cookie|set-cookie|token|access_token|refresh_token|password|secret)(\s*[=:]\s*)([^\s,;]+)/ig, '$1$2[REDACTED]');
    s = s.replace(/([?&](?:token|access_token|refresh_token|code|password|secret)=)[^&#]*/ig, '$1[REDACTED]');
    return s
      .replace(/(https?:\/\/[^?#\s"']+)[?#][^\s"']*/gi,'$1')
      .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g,'[REDACTED]');
  };
  const write = async (file, line) => fs.appendFile(file, `${JSON.stringify(line)}\n`, 'utf8');
  return {
    dir,
    async event(type, data = {}) {
      const entry = { at: new Date().toISOString(), type, ...sanitize(data, redact) };
      await write(eventsPath, entry);
      await fs.appendFile(textPath, `[${entry.at}] ${type} ${redact(JSON.stringify(entry))}\n`, 'utf8');
      if (/error|failed|crash/i.test(type)) await write(errorPath, entry);
      return entry;
    },
    async error(type, error, data = {}) {
      return this.event(type, { ...data, error: error?.stack || error?.message || String(error) });
    },
    async saveReport(report) {
      await fs.writeFile(path.join(dir,'index.html'), renderReport(sanitize(report,redact)), 'utf8');
      await fs.writeFile(path.join(dir, 'report.json'), JSON.stringify(sanitize(report,redact), null, 2), 'utf8');
    },
    async capture(page, prefix) {
      const name=prefix+'.png';
      const mask=[page.locator('header, input, textarea, [contenteditable], [autocomplete], [data-sensitive], iframe, canvas')];
      if (/\/(login|signin|auth)/i.test(new URL(page.url()).pathname)) mask.push(page.locator('form, img, svg'));
      await page.screenshot({path:path.join(dir,name),animations:'disabled',mask,maskColor:'#27364b',timeout:8000});
      return name;
    },
    async saveFailureArtifacts(page, stepIndex) {
      if (!page || page.isClosed()) return;
      const prefix = 'failure-step-'+String(stepIndex ?? 'startup').padStart(2,'0');
      await this.capture(page,prefix).catch(e=>this.error('screenshot.failed',e));
      const snapshot=await page.evaluate(()=>{
        const root=document.documentElement.cloneNode(true);
        root.querySelectorAll('script,style,link,meta,iframe,textarea,svg,template,noscript,[contenteditable]').forEach(el=>el.remove());
        for (const el of [root,...root.querySelectorAll('*')]) {
          for(const a of [...el.attributes]) if(!['class','role','type','aria-label','placeholder'].includes(a.name)) el.removeAttribute(a.name);
        }
        const walker=document.createTreeWalker(root,NodeFilter.SHOW_COMMENT);
        const comments=[];while(walker.nextNode()) comments.push(walker.currentNode);
        comments.forEach(c=>c.remove());
        const elements=[...root.querySelectorAll('a,button,[role],select,input')].slice(0,250)
          .map(el=>({tag:el.tagName,role:el.getAttribute('role'),text:el.textContent.trim().slice(0,80)}));
        return {html:root.outerHTML,elements};
      }).catch(()=>null);
      if(snapshot) {
        await fs.writeFile(path.join(dir,prefix+'.html'),'<meta charset="utf-8">'+redact(snapshot.html));
        await fs.writeFile(path.join(dir,prefix+'.dom.json'),JSON.stringify(sanitize(snapshot.elements,redact),null,2));
      }
    }
  };
}

function sanitize(value, redact) {
  if (Array.isArray(value)) return value.map(v => sanitize(v, redact));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      if (/authorization|cookie|password|token|secret|signkey|csrf|otp/i.test(key)) out[key] = '[REDACTED]';
      else out[key] = sanitize(val, redact);
    }
    return out;
  }
  return typeof value === 'string' ? redact(value) : value;
}

