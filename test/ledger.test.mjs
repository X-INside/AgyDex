import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {spawn,execFileSync} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';
import {reserveSlot,scheduledIds,queuedTasks,recoverScheduler,previousStatus} from '../src/scheduler.mjs';
import {transaction} from '../src/ledger.mjs';
import {runTask} from '../src/run.mjs';
import {saveSettings,readSettings} from '../src/settings.mjs';
import {createCards} from '../src/cards.mjs';

const scheduler=new URL('../src/scheduler.mjs',import.meta.url).href;
const cli={bin:process.execPath,prefix:[fileURLToPath(new URL('./queue-worker.mjs',import.meta.url))]};
const code=(event='EPERM')=>Object.assign(Error('temporary contention'),{code:event});
async function until(condition) {
  const end=Date.now()+6000;
  while(!condition()) {
    assert.ok(Date.now()<end,'timed out waiting for scheduler');
    await sleep(25);
  }
}
function setup(t) {
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'agydex-ledger-')));
  const dir=path.join(root,'state'),queue=path.join(dir,'queue');
  const read=file=>JSON.parse(fs.readFileSync(path.join(root,file),'utf8'));
  const events=id=>transaction(dir,db=>db.prepare('SELECT phase,actor,child FROM events WHERE id=? ORDER BY seq').all(id),true);
  const project={root,enabled:true};
  const run=(id,name,extra={})=>runTask({cli,project,effort:'xhigh',writes:['counter'],
    prompt:JSON.stringify({name,increment:true}),live:{callId:id},...extra},dir);
  const reserve=(id=randomUUID(),writes=['counter'])=>reserveSlot({root,writes,id},dir);
  fs.writeFileSync(path.join(root,'counter'),'0');
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:6}));
  return {root,dir,queue,read,events,run,reserve};
}

test('PID registration retries without respawning, re-sending or accepting a duplicate ID',async t=>{
  const {dir,queue,events,read,run}=setup(t),id=randomUUID();
  const original=fs.renameSync,pids=[];
  t.mock.method(fs,'renameSync',(from,to)=>{
    if(to===path.join(queue,id+'.json')) {
      pids.push(JSON.parse(fs.readFileSync(from)).child);
      if(pids.length<=3)throw code(['EPERM','EACCES','EBUSY'][pids.length-1]);
    }
    return original(from,to);
  });
  const first=run(id,'once');
  await until(()=>pids.length>0);
  await assert.rejects(run(id,'twice'),/重复/);
  assert.equal((await first).answer,'answer once');
  await until(()=>!scheduledIds(dir).length);
  await assert.rejects(run(id,'again'),/重复/);
  assert.equal(pids.length,4);
  assert.equal(new Set(pids).size,1);
  assert.equal(read('once.started').pid,pids[0]);
  assert.equal(read('counter'),1);
  assert.deepEqual(events(id).map(e=>e.phase).filter(s=>s!=='returned'),['queued','granted','running','completed']);
  assert.equal(previousStatus(id,dir),'completed');
  assert.deepEqual(fs.readdirSync(queue),[]);
});

test('a hard registration failure reaches the card and history once, the next writer runs',async t=>{
  const {root,dir,queue,events,read,run}=setup(t);
  const cards=createCards(dir),scope={selected:{root,enabled:true},context:{session:'session'}};
  const {callId:id,card,view,resultKey}=cards.prepare(scope,'secret');
  const rename=fs.renameSync;
  t.mock.method(fs,'renameSync',(from,to)=>{
    if(to===path.join(queue,id+'.json'))throw code('ENOSPC');
    return rename(from,to);
  });
  const first=cards.execute(scope,card,new AbortController().signal,(_,live)=>run(id,'failed',{live}));
  const second=run(randomUUID(),'after');
  await assert.rejects(first,/未发送任务.*ENOSPC/);
  assert.equal((await cards.read({view})).status,'failed');
  assert.match(cards.result({view,key:resultKey}).answer,/未发送任务/);
  assert.equal(read('state/usage/'+id+'.json').status,'failed');
  assert.equal(fs.existsSync(path.join(root,'failed.started')),false);
  assert.deepEqual(events(id).map(e=>e.phase),['queued','granted','failed']);
  assert.equal((await second).answer,'answer after');
  await until(()=>!scheduledIds(dir).length);
  assert.equal(read('counter'),1);
});

test('abort during registration fences delayed retries and never sends a task',async t=>{
  const {root,dir,queue,events,run}=setup(t),id=randomUUID();
  const abort=new AbortController(),rename=fs.renameSync;
  let attempts=0;
  t.mock.method(fs,'renameSync',(from,to)=>{
    if(to===path.join(queue,id+'.json')){attempts++;throw code();}
    return rename(from,to);
  });
  const result=run(id,'cancelled',{signal:abort.signal});
  await until(()=>attempts>0);
  abort.abort();
  await assert.rejects(result,/ancelled/);
  await sleep(200);
  assert.equal(events(id).at(-1).phase,'cancelled');
  assert.equal(fs.existsSync(path.join(root,'cancelled.started')),false);
  assert.deepEqual(scheduledIds(dir),[]);
  assert.deepEqual(fs.readdirSync(queue),[]);
});

test('blocked file deletion and queue.lock rmdir cannot strand live slots or crash the server',async t=>{
  const {dir,queue,reserve}=setup(t);
  const firstId=randomUUID(),file=path.join(queue,firstId+'.json');
  const unlink=fs.unlinkSync,rmdir=fs.rmdirSync;
  let busy=true,hits=0;
  t.mock.method(fs,'unlinkSync',f=>{
    if(busy&&f===file){hits++;throw code('EBUSY');}
    return unlink(f);
  });
  t.mock.method(fs,'rmdirSync',(f,...rest)=>{
    if(f===path.join(dir,'queue.lock')&&!hits){hits++;throw code();}
    return rmdir(f,...rest);
  });
  const first=await reserve(firstId);
  first.started(process.pid);
  const following=reserve();
  first.release();
  const second=await following;
  await sleep(1650);
  assert.ok(hits>=5&&fs.existsSync(file));
  assert.equal(scheduledIds(dir).length,1);
  busy=false;
  second.release();
  await until(()=>!fs.existsSync(file));
  assert.deepEqual(scheduledIds(dir),[]);
});

test('one broken grant does not reject another independent waiter',async t=>{
  const {dir,queue,reserve}=setup(t);
  const gate=await reserve(randomUUID(),['a','b']);
  const failed=reserve(randomUUID(),['a']),ok=reserve(randomUUID(),['b']);
  const rename=fs.renameSync;
  let blocked=false;
  t.mock.method(fs,'renameSync',(from,to)=>{
    if(!blocked&&path.dirname(to)===queue){blocked=true;throw code('ENOSPC');}
    return rename(from,to);
  });
  gate.release();
  await assert.rejects(failed,/未发送/);
  (await ok).release();
  assert.ok(blocked);
  assert.deepEqual(scheduledIds(dir),[]);
});

// Real independent scheduler owners. The child exits on purpose without
// disposing its reservations, exactly as a killed runtime would.
function abandon(dir,root,id,child=0) {
  const script=[
    'import {reserveSlot} from '+JSON.stringify(scheduler)+';',
    'const [dir,root,id,child]=process.argv.slice(1);',
    'const slot=await reserveSlot({id,root,writes:["counter"]},dir);',
    'if(+child)slot.started(+child);',
    'process.exit(0);',
  ].join('\n');
  execFileSync(process.execPath,['--input-type=module','-e',script,dir,root,id,String(child)],{windowsHide:true,stdio:'pipe'});
}

test('a dead dispatcher yields its lease and its queued call is interrupted, never replayed',async t=>{
  const {dir,root,reserve,events}=setup(t),id=randomUUID();
  saveSettings({...readSettings(dir),maxConcurrent:1},dir);
  const gate=await reserve();
  gate.started(process.pid);
  const script=[
    'import {reserveSlot} from '+JSON.stringify(scheduler)+';',
    'const [dir,root,id]=process.argv.slice(1);',
    'await reserveSlot({id,root,writes:["counter"]},dir);',
    'throw Error("unexpected admission");',
  ].join('\n');
  const peer=spawn(process.execPath,['--input-type=module','-e',script,dir,root,id],{windowsHide:true,stdio:'ignore'});
  const exit=once(peer,'exit');
  t.after(()=>{if(peer.exitCode===null&&!peer.killed)peer.kill();});
  await until(()=>transaction(dir,db=>db.prepare('SELECT pid FROM dispatcher').get()?.pid===peer.pid,true));
  const follower=reserve();
  assert.equal(queuedTasks(dir).length,2);
  peer.kill('SIGKILL');
  await exit;
  gate.release();
  const next=await follower;
  assert.deepEqual(events(id).map(e=>e.phase),['queued','interrupted']);
  assert.equal(previousStatus(id,dir),'interrupted');
  await assert.rejects(reserve(id),/重复/);
  next.release();
  assert.deepEqual(scheduledIds(dir),[]);
});

test('lost owner does not free an orphaned live CLI, restart recovers both sides of registration',async t=>{
  const {root,dir,queue,reserve,events}=setup(t);
  const pre=randomUUID(),running=randomUUID();
  abandon(dir,root,pre);
  recoverScheduler(dir);
  assert.equal(previousStatus(pre,dir),'interrupted');
  assert.deepEqual(fs.readdirSync(queue),[]);
  const survivor=spawn(process.execPath,['-e','setTimeout(()=>{},15000)'],{windowsHide:true,stdio:'ignore'});
  const exit=once(survivor,'exit');
  t.after(()=>{if(survivor.exitCode===null&&!survivor.killed)survivor.kill();});
  abandon(dir,root,running,survivor.pid);
  recoverScheduler(dir);
  assert.deepEqual(scheduledIds(dir),[running]);
  let admitted=false;
  const next=Promise.resolve(reserve()).then(slot=>{admitted=true;return slot;});
  await sleep(300);
  assert.equal(admitted,false);
  assert.equal(queuedTasks(dir)[0].queueReason,'resource');
  survivor.kill('SIGKILL');
  await exit;
  (await next).release();
  assert.deepEqual(events(running).map(e=>e.phase),['queued','granted','running','interrupted']);
  await assert.rejects(reserve(running),/重复/);
  assert.deepEqual(scheduledIds(dir),[]);
  assert.deepEqual(fs.readdirSync(queue),[]);
});

test('a stalled grant is fenced before delivery, a running writer cannot expire by timeout',async t=>{
  const {dir,reserve}=setup(t);
  const stale=randomUUID(),active=randomUUID();
  const abandoned=await reserve(stale);
  const age=id=>transaction(dir,db=>db.prepare('UPDATE jobs SET changed=0 WHERE id=?').run(id));
  age(stale);
  const live=await reserve(active);
  assert.throws(()=>abandoned.started(process.pid),/失效/);
  live.started(process.pid);
  age(active);
  recoverScheduler(dir);
  assert.deepEqual(scheduledIds(dir),[active]);
  assert.equal(previousStatus(stale,dir),'interrupted');
  abandoned.release();
  live.release();
});

test('SQLite rolls back a process death inside a transaction and preserves earlier events',async t=>{
  const {dir,reserve,events}=setup(t),id=randomUUID();
  const first=await reserve(id);
  const script=[
    'import {DatabaseSync} from "node:sqlite";',
    'const db=new DatabaseSync(process.argv[1]);',
    'db.exec("BEGIN IMMEDIATE; DELETE FROM jobs; DELETE FROM events");',
    'process.exit(0);'
  ].join('\n');
  execFileSync(process.execPath,['--input-type=module','-e',script,path.join(dir,'scheduler.sqlite')],{windowsHide:true,stdio:'pipe'});
  recoverScheduler(dir);
  assert.deepEqual(scheduledIds(dir),[id]);
  assert.deepEqual(events(id).map(e=>e.phase),['queued','granted']);
  first.release();
  assert.deepEqual(scheduledIds(dir),[]);
});
