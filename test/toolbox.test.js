import {test} from 'node:test';
import assert from 'node:assert/strict';
import {intent,allowedDetail,callTool,normalize,render} from '../src/toolbox.js';
import {acceptable} from '../bridge/channels.js';

test('question chooses fixed tools, preserves requested count',()=>{
  assert.deepEqual(intent('程序员有哪些最新的帖子？'),{name:'programmer_latest',limit:5});
  assert.deepEqual(intent('比较前两篇程序员帖子'),{name:'compare_programmer',limit:2});
  assert.deepEqual(intent('全网搜一下最新程序员帖子，10条'),{name:'web_programmer_search',limit:10});
  assert.throws(()=>intent('帖子 https://example.net'));
});
test('cannot publish or ask for arbitrary actions through tool arguments',async()=>{
  await assert.rejects(callTool('programmer_latest',11));
  await assert.rejects(callTool('programmer_latest','1'));
  await assert.rejects(callTool('publish',1));
});
test('allow only a single approved identifier under a matching path and origin',()=>{
  const ok=url=>allowedDetail(url,'https://example.org/news','/article/{id}.html');
  assert.ok(ok('https://example.org/article/a-123.html'));
  for(const s of ['https://example.org.evil.test/article/a.html','https://example.org/article/42/43.html',
    'https://example.org/article/a.html?token=secret','https://example.org/article/delete.html',
    'https://example.org/article/a.html#foo','https://user@example.org/article/a.html'])assert.ok(!ok(s));
});
test('feed deduplicates anchors, rejects non-posts and sorts by publication rather than search dates',()=>{
  const x={url:'https://www.v2ex.com/t/1',title:'one',published:'2025-03-01T00:00:00Z'};
  const y={...x,url:'https://www.v2ex.com/t/2',published:'2025-03-02T00:00:00Z'};
  const items=normalize([x,{...x,url:x.url+'#reply3'},y,{...x,url:'https://example.org/t/3'},{...x,url:'javascript:alert(2)'}],'feed',5);
  assert.deepEqual(items.map(x=>x.url),[y.url,x.url]);
  assert.equal(normalize([x],'search',1)[0].published,undefined);
  const r=render({warnings:[],overlap:null,parts:[{items,label:'V',readAt:new Date().toISOString(),note:'node'}]});
  assert.ok(r.includes(x.url)&&r.includes('北京时间'));
});
test('private text only; repeated messages are ignored',()=>{
  const group=acceptable('feishu','group','u','m','帖子');
  assert.equal(group,false);
  if(!process.env.FEISHU_ALLOWED_USERS){
    assert.equal(acceptable('feishu','p2p','a','m','帖子'),true);
    assert.equal(acceptable('feishu','p2p','b','m','帖子'),false);
  }
  assert.equal(acceptable('wecom','group','id','m','hi'),false);
});
