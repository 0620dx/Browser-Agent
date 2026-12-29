import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import os from 'node:os';
import path from 'node:path';
import {mkdtemp,readFile} from 'node:fs/promises';
import {once} from 'node:events';
import {cleanLog,digest,event,mountMonitor,withTrace} from '../src/monitor.js';
import {configure,analyze,buildPayload} from '../src/deepseek.js';

test('monitor filters nested request, URL, credential and form secrets',()=>{
  const item=cleanLog({url:'https://user:MASK@demo.test/doc?t=MASK#MASK',
    authorization:'MASK',value:'MASK',secret:'MASK',headers:{foo:'MASK'},password:'MASK',
    error:'timeout\ncall log: fill MASK',text:'Bearer MASK',
    messages:[{content:JSON.stringify({apiKey:'MASK',child:{accessToken:'MASK'},goal:'demo'})}],
    usage:{total_tokens:18},link:'https://example.org/token/MASK',secretText:'密码：MASK'});
  assert.ok(!JSON.stringify(item).includes('MASK'));
  assert.equal(item.url,'https://demo.test/doc');
  assert.equal(item.usage.total_tokens,18);
  assert.equal(JSON.parse(item.messages[0].content).goal,'demo');
});
test('request log matches the exact fetch body; preview and model result are distinct',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'agent-monitor-'));
  const app=express();app.use(express.json());mountMonitor(app,root,root);
  const server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.address().port;
  const get=globalThis.fetch;
  let sent,fail=false;
  const fake='only-for-this-unit-test';
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    if(url.endsWith('/models'))return Response.json({data:[{id:'deepseek-flash'}]});
    assert.equal(opts.headers.Authorization,'Bearer '+fake);
    sent=opts.body;
    if(fail)return new Response(null,{status:429});
    return Response.json({model:'deepseek-flash',usage:{total_tokens:12},
      choices:[{finish_reason:'stop',message:{content:'{"summary":"ok"}',reasoning_content:fake}}]});
  });
  await configure({key:fake,model:'deepseek-flash'});
  const input={goal:'看图书',recording:[]};
  const body=buildPayload(input);
  event('model','model.preview','预览',{body});
  assert.equal(sent,undefined);
  await withTrace('case',()=>analyze(input));
  assert.equal(sent,JSON.stringify(body));
  fail=true;
  await assert.rejects(()=>analyze(input),/429/);
  const meta=await (await get(base+'/debug/sessions')).json();
  const rows=await (await get(base+'/debug/log/'+meta.session)).json();
  const req=rows.find(x=>x.type==='model.request');
  assert.equal(req.trace,'case');
  assert.equal(req.detail.sha256,digest(sent));
  assert.equal(req.detail.bytes,Buffer.byteLength(sent));
  assert.equal(req.detail.redacted,false);
  assert.deepEqual(req.detail.body,body);
  const response=rows.find(x=>x.type==='model.response');
  assert.equal(response.detail.parent,req.seq);
  assert.equal(response.detail.usage.total_tokens,12);
  assert.equal(rows.at(-1).detail.http,429);
  assert.equal(rows.at(-1).status,'fail');
  const disk=await readFile(path.join(root,'monitor',meta.session+'.jsonl'),'utf8');
  assert.ok(!disk.includes(fake));
  assert.deepEqual(disk.trim().split('\n').map(JSON.parse),rows);
  assert.equal((await get(base+'/debug/log/unknown')).status,404);
});
