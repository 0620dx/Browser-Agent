import test from 'node:test';
import assert from 'node:assert/strict';
import {detector,scriptDetector} from '../src/navigation-guard.js';

const origin='https://demo.example';
const cycle=(track,at,path='/dashboard',error='/error-page')=>{
  track.navigate(origin+path+'?id=123');
  track.navigate(origin+path+'#settings');
  track.navigate(origin+error+'?request=456');
  track.navigate(origin+error);
  return track.document(origin+error,at);
};
test('three error documents after the same internal route; query and fragment ignored',()=>{
  const tracker=detector();
  assert.equal(cycle(tracker,0),undefined);
  assert.equal(cycle(tracker,6000),undefined);
  assert.deepEqual(cycle(tracker,9000),{from:origin+'/dashboard',url:origin+'/error-page',count:3,windowMs:9000});
});
test('route churn, manual reloads and successful business pages never count as errors',()=>{
  const tracker=detector();
  for(let i=0;i<50;i++){
    tracker.navigate(origin+'/dashboard');
    tracker.navigate(origin+'/error-page');
    tracker.navigate(origin+'/dashboard');
    assert.equal(tracker.document(origin+'/dashboard',i),undefined);
    assert.equal(tracker.document(origin+'/dashboard',i+1),undefined);
  }
  for(let i=0;i<5;i++){
    tracker.navigate('https://other.example/login');
    tracker.navigate(origin+'/error-page');
    assert.equal(tracker.document(origin+'/error-page',100+i),undefined);
  }
});
test('time window, successful intervening documents and distinct error paths reset the count',()=>{
  const tracker=detector();
  for(const at of [0,15001,30001,60002])assert.equal(cycle(tracker,at),undefined);
  assert.equal(cycle(tracker,60003,'/login','/403'),undefined);
  assert.equal(cycle(tracker,60004,'/login'),undefined);
  tracker.navigate(origin+'/home');
  assert.equal(tracker.document(origin+'/home',60005),undefined);
  assert.equal(cycle(tracker,60006,'/login'),undefined);
  assert.equal(cycle(tracker,60007,'/login','/403'),undefined);
});

test('source changes from login to dashboard still count toward one error path',()=>{
  const t=detector();
  const paths=['/login','/dashboard','/dashboard'];
  const results=paths.map((path,i)=>cycle(t,i*1100,path));
  assert.deepEqual(results.map(x=>x?.count),[undefined,undefined,3]);
});
test('a confirmed script loop needs two committed error pages and a history return',()=>{
  const t=scriptDetector(), target=origin+'/error-page';
  t.commit(origin+'/login',0);
  const redirect=at=>{
    t.intent(target+'?redacted','scriptInitiated');
    return t.commit(target,at);
  };
  assert.equal(redirect(100),undefined);
  t.within(origin+'/dashboard','historyApi');
  assert.equal(redirect(1200)?.count,2);
});
test('no fast pause after successful document, non-script navigation or long delay',()=>{
  for(const mode of ['link','success','delay','no-return']){
    const t=scriptDetector(), target=origin+'/error-page';
    t.commit(origin+'/login',0);
    t.intent(target,'scriptInitiated');t.commit(target,10);
    if(mode!=='no-return')t.within(origin+'/dashboard','historyApi');
    if(mode==='success')t.commit(origin+'/dashboard',15);
    t.intent(target,mode==='link'?'anchorClick':'scriptInitiated');
    assert.equal(t.commit(target,mode==='delay'?40000:1000),undefined);
  }
});
