import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as tick} from 'node:timers/promises';
import {EdgeSessions} from '../../apps/host/dist/browser/edge.js';

function controlled(){
  const processes=[];
  const sessions=new EdgeSessions(async()=>{
    const end=Promise.withResolvers();
    const process={
      exit:end.resolve,calls:0,live:false,isConnected:()=>true,contexts:()=>process.live?[{}]:[],
      close(){process.calls++;return end.promise},
      open(){process.live=true;return {async close(){process.live=false}}}
    };
    processes.push(process);return process;
  });
  return {processes,sessions};
}

test('no result until the context closes, no process reuse for runs and no host shutdown before exit',async()=>{
  const {sessions}=controlled();
  const first=await sessions.acquire(),gate=Promise.withResolvers();
  let released=false,closed=false;
  const release=sessions.release(first,{close:()=>gate.promise},true).then(ok=>{released=true;return ok});
  await tick();assert.equal(released,false);assert.equal(first.calls,0);
  gate.resolve();
  assert.equal(await release,true);
  assert.equal(first.calls,1);
  const next=await sessions.acquire();
  assert.notEqual(first,next);
  await sessions.release(next,next.open(),false);
  const closing=sessions.close().then(()=>{closed=true});
  next.exit();await tick();assert.equal(closed,false);
  first.exit();await closing;assert.equal(closed,true);
});

test('only previews for an identical project and snapshot may reuse an empty process',async()=>{
  const {sessions}=controlled();
  const a=await sessions.acquire('project:v1');
  await sessions.release(a,a.open(),true);
  assert.equal(a.live,false);
  assert.equal(await sessions.acquire('project:v1'),a);
  await sessions.release(a,a.open(),true);
  const b=await sessions.acquire('project:v2');
  assert.notEqual(b,a);assert.equal(a.calls,1);
  await sessions.release(b,b.open(),true);
  const formal=await sessions.acquire();
  assert.notEqual(formal,b);assert.equal(b.calls,1);
  await sessions.release(formal,formal.open(),true);
  assert.equal(formal.calls,1);
  a.exit();b.exit();formal.exit();await sessions.close();
});

test('a slow process exit cannot accumulate unlimited background browsers',async()=>{
  const {processes,sessions}=controlled();
  for(let i=0;i<3;i++){
    const browser=await sessions.acquire();
    await sessions.release(browser,browser.open(),false);
  }
  const admission=sessions.acquire();
  await tick();assert.equal(processes.length,3);
  processes[1].exit();
  const fourth=await admission;
  assert.equal(processes.length,4);
  await sessions.release(fourth,fourth.open(),false);
  processes.forEach(p=>p.exit());
  await sessions.close();
});

test('an unclosed page forces synchronous teardown, no preview reuse or normal completion',async()=>{
  for(const failure of ['throw','leftover']){
    const {sessions}=controlled(),b=await sessions.acquire('preview');
    b.open();let completed=false;
    const result=sessions.release(b,{async close(){if(failure==='throw')throw Error()}},true).then(ok=>{completed=true;return ok});
    await tick();
    assert.equal(completed,false);assert.equal(b.calls,1);
    b.exit();assert.equal(await result,false);
    const replacement=await sessions.acquire('preview');
    assert.notEqual(replacement,b);
    await sessions.release(replacement,replacement.open(),true);
    replacement.exit();await sessions.close();
  }
});
