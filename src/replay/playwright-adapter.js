import {checkPage} from '../verification.js';
import {pageTools} from '../page-tools.js';
import {scopedTarget} from '../popup.js';
import {assertReady} from '../navigation-guard.js';
import { homeworkChecks } from './homework-checks.js';
import { loadPlaywright } from './playwright-loader.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function createPlaywrightAdapter(options = {}) {
  const { chromium, resolvedFrom, version } = await loadPlaywright();
  const userDataDir = options.userDataDir || './replay-browser-profile';
  const channel = options.channel || 'chrome';
  // TLS bypass is opt-in and intended only for a site whose certificate problem
  // the operator has independently reviewed. Never silently disable TLS checks.
  const ignoreHTTPSErrors = options.ignoreHTTPSErrors === true;
  const context = options.context ?? await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    channel,
    ignoreHTTPSErrors,
    viewport: {width:1440,height:960}, acceptDownloads:false,
    args: ['--start-maximized']
  });
  const page = options.page || context.pages()[0] || await context.newPage();
  const diagnostics = options.diagnostics;
  const log = (type, data) => diagnostics?.event(type, data).catch(() => {});
  const runtime = { channel, ignoreHTTPSErrors, headless:false, args:['--start-maximized'],
    playwrightResolvedFrom:resolvedFrom, playwrightVersion:version, browserVersion:context.browser()?.version(), node:process.version };
  await log('browser.config', runtime);
  // Keep the original business tab; an SSO popup must not replace it.
  const listeners = [];
  const listen = (event, fn) => {
    page.on(event, fn);
    listeners.push([event, fn]);
  };
  attachPageDiagnostics(page, log, listen);
  const dialogs = page.locator('[role="dialog"]:visible, .ant-modal:not(:has([role="dialog"])):visible');
  const flow = options.workflow;
  const loginMarker = async () => /\/(login|signin|auth)(?:\/|$)/i.test(new URL(page.url()).pathname) ||
    !!(await page.locator('input[type=password]:visible,input[autocomplete=one-time-code]:visible,iframe[src*=captcha]:visible').count());
  const loginPage = async () => {
    if (!await loginMarker()) return false;
    // During cross-document navigation an unstyled hidden login modal may have a layout box.
    await page.waitForLoadState('domcontentloaded',{timeout:8000}).catch(()=>{});
    await sleep(450);
    return loginMarker();
  };
  const until = async (fn, message, timeout) => {
    const deadline=Date.now()+timeout;
    do {
      if (page.isClosed()) throw new Error('Browser closed');
      if (await loginPage()) throw new Error('LOGIN_REQUIRED');
      const res = await fn();
      if (res) return res;
      await sleep(180);
    } while (Date.now()<deadline);
    throw new Error(message);
  };
  let checks;
  try { checks = homeworkChecks(flow,page,dialogs,until); }
  catch (error) {
    if (!options.context) await context.close();
    throw error;
  }
  let index, strategy, counts;
  const network=[];
  if (checks) listen('response',async response=>{
    const url=new URL(response.url());
    if (url.origin!==new URL(flow.startUrl).origin || !url.pathname.startsWith('/api/student/homework/')) return;
    const item={index,path:url.pathname,status:response.status(),method:response.request().method()};
    network.push(item);
    if (url.pathname.endsWith('/list') || url.pathname.endsWith('/detail')) {
      const json=await response.json().catch(()=>null);
      if (json?.code != null) item.code=String(json.code).slice(0,12);
      if (Array.isArray(json?.data)) item.count=json.data.length;
    }
    await log('business.response',item);
  });
  const currentUrl = async () => page.url();
  const currentTitle = async () => page.title().catch(() => '');
  const resolve = async (target,timeoutMs=15000) => {
    const {tag,text,selector,placeholder,name} = target;
    const label = target.accessibleName || target.ariaLabel;
    const scope = checks?.scope(index);
    const root = scope?.[0] || page;
    const role = target.role || (tag==='button' ? 'button' : tag==='a' ? 'link' : null);
    const candidates = [];
    const add = (method, locator) => candidates.push([scope ? scope[1]+'+'+method : method,locator.filter({visible:true})]);
    if (!target.popup && (label||text||'').toLowerCase()==='close' && await dialogs.count()) {
      // Hit-testing excludes covered close buttons, even while a closing modal is animating.
      return until(async()=>{
        const buttons=dialogs.locator('button[aria-label="Close"],button.ant-modal-close,button[title="Close"]');
        const hits=await buttons.evaluateAll(nodes=>nodes.map((el,i)=>{
          const b=el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)) ? i : -1;
        }).filter(i=>i>=0));
        counts.closeHits=hits.length;
        if (!hits.length) return;
        strategy='topmost-dialog-close';
        return {locator:buttons.nth(hits.at(-1)),locatedBy:strategy};
      },'No actionable close button in dialog',timeoutMs);
    }
    if (role && (label||text)) add('role+name',root.getByRole(role,{name:label||text,exact:true}));
    if (tag==='button' && text) {
      // Icon alt text can prefix the accessible name, e.g. "eye 查看详情".
      add('button+text',root.locator('button').filter({has:page.getByText(text,{exact:true})}));
    }
    if (label) add('label',root.getByLabel(label,{exact:true}));
    if (placeholder) add('placeholder',root.getByPlaceholder(placeholder,{exact:true}));
    if (name) add('name',root.locator('[name="'+cssString(name)+'"]'));
    if (selector && !scope) {
      let css=page.locator(selector);
      if (role && (label||text)) css=css.and(page.getByRole(role,{name:label||text,exact:true}));
      else if (text) css=css.and(page.getByText(text,{exact:true}));
      add('recorded-selector',css);
    }
    if (scope?.[1]==='assignment' && tag==='div' && selector?.includes('li.ant-list-item')) {
      const tail=selector.split(/li\.ant-list-item:nth-of-type\(\d+\)/)[1];
      if (tail) add('relative-selector',root.locator(':scope '+tail).filter({hasText:text}));
    }
    if (text && !role) {
      const exact=root.getByText(text,{exact:true});
      add('exact-text',!scope && tag && /^[a-z][\w-]*$/i.test(tag) ? exact.and(root.locator(tag)) : exact);
    }
    if (role && !text && !label) add('role',root.getByRole(role));
    return until(async()=>{
      for (const [method,locator] of candidates) {
        const match=await scopedTarget(locator,target.popup);
        counts[method]=match.count;
        if(match.blocked)return;
        if(match.locator){
          strategy=match.popup==='page'?method:'dialog+'+method;
          return {locator:match.locator,locatedBy:strategy};
        }
      }
    },'Target missing or ambiguous: '+(text||label||selector),timeoutMs);
  };

  return {
    runtime, network, loginPage,
    get page() { return page;
    },
    async beginStep(step) {
      assertReady(page);
      await checkPage(page,options.onVerification);
      index=step.index; counts={}; strategy=undefined;
      if (await loginPage()) throw new Error('LOGIN_REQUIRED');
    },
    candidates:()=>counts, lastStrategy:()=>strategy,
    async verify(step,timeout) {
      if(['click','enter'].includes(step.action)) await page.waitForLoadState('domcontentloaded',{timeout});
      await checkPage(page,options.onVerification);
      const result=checks ? await checks.verify(step.index,timeout) : {check:step.action};
      if (await loginPage()) throw new Error('LOGIN_REQUIRED');
      if(diagnostics && (checks || (index===flow?.steps.length && step.action==='assert_visible'))) {
        // Give Chromium a paint after a portal transition before saving the evidence.
        await page.bringToFront();
        await page.evaluate(()=>new Promise(done=>{setTimeout(done,750);requestAnimationFrame(()=>requestAnimationFrame(()=>done()))}));
        result.screenshot=await diagnostics.capture(page,'step-'+String(index).padStart(2,'0'));
      }
      return result;
    },
    async open(url) {
      assertReady(page);
      await log('navigation.started', { url });
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
      } catch (error) {
        const message = error?.message || String(error);
        if (/ERR_CERT_DATE_INVALID|ERR_CERT_AUTHORITY_INVALID|ERR_CERT_COMMON_NAME_INVALID/i.test(message)) {
          throw new Error(
            `TLS certificate validation failed for ${url}. ` +
            `Check the Windows system date/time and the website certificate. ` +
            `If you have independently confirmed this is a trusted test site, rerun with IGNORE_HTTPS_ERRORS=true. ` +
            `Original error: ${message}`
          );
        }
        throw error;
      }
      await checkPage(page,options.onVerification);
      await log('navigation.completed', { url: page.url(), title: await page.title().catch(() => '') });
    },
    async ensureHumanLogin(origin,timeoutMs) {
      const deadline=Date.now()+timeoutMs;
      let required=false, readySince;
      while (Date.now()<deadline) {
        assertReady(page);
        if (page.isClosed()) throw new Error('Browser closed');
        const url=new URL(page.url());
        const waiting=url.origin!==origin || await loginPage().catch(()=>true);
        if (waiting && !required) {
          required=true;
          await log('login.waiting',{origin});
          console.log('等待人工登录：请在 Chrome 中完成登录，回到起始页后自动继续。');
        }
        if (!waiting && (!flow || url.pathname===new URL(flow.startUrl).pathname) &&
            (!checks || await checks.ready())) {
          readySince ??= Date.now();
          if (Date.now()-readySince>=750) return {required, completed:true,readyAt:new Date().toISOString()};
        } else readySince=undefined;
        await sleep(200);
      }
      throw new Error('Manual login or start page readiness timeout');
    },
    async waitForUrl(expectedUrl, timeoutMs) {
      const expected = new URL(expectedUrl);
      await page.waitForURL(url => url.origin === expected.origin && url.pathname === expected.pathname && (!expected.search || url.search===expected.search) && (!expected.hash || url.hash===expected.hash), { timeout: timeoutMs,waitUntil:'domcontentloaded' });
    },
    async click(target, { timeoutMs }) {
      const found = await resolve(target,timeoutMs);
      await log('locator.resolved', { action: 'click', locatedBy: found.locatedBy, target: target.text || target.accessibleName || target.selector || '' });
      await found.locator.scrollIntoViewIfNeeded({ timeout: timeoutMs });
      await found.locator.click({ timeout: timeoutMs });

      return { locatedBy: found.locatedBy, description: target.text || target.accessibleName || target.selector || '' };
    },
    async enter(target,{timeoutMs}){
      const x=await resolve(target,timeoutMs);
      if(!await x.locator.evaluate(pageTools,'enter'))throw Error('当前输入框不支持回车查询');
      await x.locator.press('Enter',{timeout:timeoutMs});
    },
    async fill(target, value, { timeoutMs }) {
      const x = await resolve(target,timeoutMs);
      if (await x.locator.evaluate(e=>['password','hidden','file'].includes(e.type)||e.autocomplete==='one-time-code')) throw new Error('Sensitive input');
      await x.locator.fill(String(value), { timeout: timeoutMs });
      if (await x.locator.inputValue()!==String(value)) throw new Error('Fill mismatch');
    },
    async select(target, value, { timeoutMs }) {
      const x = await resolve(target,timeoutMs);
      await x.locator.selectOption(String(value), { timeout: timeoutMs });
      if(await x.locator.inputValue()!==String(value)) throw new Error("Selection mismatch");
    },
    async setChecked(target, checked, { timeoutMs }) {
      const x = await resolve(target,timeoutMs);
      checked ? await x.locator.check({ timeout: timeoutMs }) : await x.locator.uncheck({ timeout: timeoutMs });
    },
    async assertVisible(target, { timeoutMs }) {
      const x = await resolve(target,timeoutMs);
      await x.locator.waitFor({ state: 'visible', timeout: timeoutMs });
    },
    async assertText(target, expected, { timeoutMs }) {
      const x = await resolve(target,timeoutMs);
      await x.locator.waitFor({ state: 'visible', timeout: timeoutMs });
      await until(async()=>expected && (await x.locator.innerText()).includes(expected),'Expected text not found',timeoutMs);
    },
    async extractText(target, { timeoutMs }) {
      if(target.selectorType==='xpath'&&target.label){
        const {readField}=await import('../field-values.js');
        const values=await readField(page,target,timeoutMs);
        if(options.onField)await options.onField({target,values,step:index,url:page.url()});
        strategy='xpath';
        return {label:target.label,count:values.length};
      }
      const x = await resolve(target,timeoutMs);
      await x.locator.waitFor({ state: 'visible', timeout: timeoutMs });
      return x.locator.innerText();
    },
    currentUrl,
    currentTitle,
    async close(keepOpen=false) {
      for (const [event, fn] of listeners) page.off(event, fn);
      if (!options.context && !keepOpen) await context.close();
    }
  };
}

function attachPageDiagnostics(page, log, listen) {
  listen('console', msg => { if (msg.type() === 'error') log('page.console.error', { text: 'Console error (content omitted)', url: page.url() }); });
  listen('pageerror', error => log('page.runtime.error', { error: error?.stack || error?.message || String(error), url: page.url() }));
  listen('requestfailed', request => log('network.request.failed', { method: request.method(), url: request.url(), failure: request.failure()?.errorText }));
  listen('response', response => { if (response.status() >= 400) log('network.response.error', { status: response.status(), method: response.request().method(), url: response.url() }); });
}

function cssString(value) { return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"'); }
