import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {applyScope,resources,intersects} from '../src/resources.mjs';
import {reserveSlot,queuedTasks,scheduledIds} from '../src/scheduler.mjs';
import {preflight} from '../scripts/check-upgrade.mjs';
import {setTimeout as pause} from 'node:timers/promises';
import {readSettings,saveSettings} from '../src/settings.mjs';

function fixture(t) {
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'agydex-resources-')));
  const project=path.join(root,'project'),dir=path.join(root,'state');
  fs.mkdirSync(project);
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:5}));
  return {root,project,dir};
}
test('claims isolate sibling files, include whole subtrees and protect undeclared project writes',t=>{
  const {project}=fixture(t);
  const f=writes=>resources(project,writes);
  const child=f(['src/component/index.mjs','out/data.json']);
  assert.ok(intersects(f(),child)&&intersects(child,f()));
  assert.ok(intersects(child,f(['./src/component/'])));
  assert.ok(intersects(f(['out']),child));
  assert.ok(intersects(child,f(['.\\src//component/index.mjs'])));
  assert.ok(!intersects(f(['src/component/other.mjs','src2','out2']),child));
  assert.ok(!intersects(f(),f([])));
  assert.ok(intersects(f(['src/component']),resources(path.join(project),['src/component/.'])));
  fs.mkdirSync(path.join(project,'src'));
  assert.ok(intersects(resources(path.join(project,'src')),child));
  if(process.platform==='win32') assert.ok(intersects(f(['SRC/Component']),child));
  assert.doesNotMatch(JSON.stringify(child),/component|index|data/);
});

test('claims reject traversal, absolute, device, ADS and invalid targets before admission',t=>{
  const {project,dir}=fixture(t);
  for(const target of ['',' ','.\\..\\a','a/../file','../x','\\\\host\\share','/path','c:relative','C:/work',
    'file:alt','a/NUL.txt','f*/b','bad.','x\\.. ','x?','a\0b','long'.repeat(257)]) {
    assert.throws(()=>reserveSlot({id:randomUUID(),root:project,writes:[target]},dir));
  }
  assert.throws(()=>resources(project,Array(33).fill('a')));
  assert.throws(()=>resources(project,'test'));
  assert.deepEqual(scheduledIds(dir),[]);
});

test('an existing hard link to a file shares its claim',t=>{
  const {project}=fixture(t);
  const file=name=>path.join(project,name);
  fs.writeFileSync(file('a'),'');
  try {fs.linkSync(file('a'),file('b'));} catch(e) {
    if(!['EPERM','EACCES'].includes(e.code)) throw e;
    return t.skip('Hard links are disabled on this host');
  }
  assert.ok(intersects(resources(project,['a']),resources(project,['b'])));
});

test('links are resolved for future descendants, escaping paths and retargeting are refused',async t=>{
  const {project,root,dir}=fixture(t);
  const inside=path.join(project,'lib'),alias=path.join(project,'alias');
  fs.mkdirSync(inside);
  const link=dst=>fs.symlinkSync(dst,alias,process.platform==='win32'?'junction':'dir');
  try {link(inside);} catch(e) {
    if(!['EPERM','EACCES'].includes(e.code)) throw e;
    return t.skip('Link creation is disabled on this host');
  }
  const scope=['alias/new/file.txt'];
  assert.ok(intersects(resources(project,scope),resources(project,['lib'])));
  const ticket=await reserveSlot({id:randomUUID(),root:project,writes:scope},dir);
  try {
    ticket.validate();
    fs.unlinkSync(alias);
    link(root);
    assert.throws(()=>ticket.validate(),/相对/);
    assert.throws(()=>resources(project,scope),/相对/);
  } finally {ticket.release();}
});

test('read-only claims restrict the CLI and cannot override conflicting command options',()=>{
  const args=['exec','--model','model'];
  assert.deepEqual(applyScope(args,[]),[...args,'--sandbox','read-only']);
  for(const flags of [['-s','read-only'],['--sandbox','read-only'],['--sandbox=read-only']])
    assert.deepEqual(applyScope([...args,...flags],[]),[...args,...flags]);
  for(const flags of [['-s','workspace-write'],['-sworkspace-write'],['--sandbox=workspace-write'],
    ['--sandbox','read-only','-s','read-only'],['--full-auto'],['--approve-for-me'],
    ['--dangerously-bypass-approvals-and-sandbox'],['-c','sandbox_mode=workspace-write'],['--config=default_permissions=danger']])
    assert.throws(()=>applyScope([...args,...flags],[]),/只读/);
  for(const flag of ['--cd=other','-C','--add-dir','-o','--output-last-message=/tmp/out']) {
    assert.throws(()=>applyScope([...args,flag],['lib']),/独占/);
    assert.throws(()=>applyScope([...args,flag],[]),/独占/);
    assert.deepEqual(applyScope([...args,flag]),[...args,flag]);
  }
  assert.deepEqual(applyScope(args,['lib']),args);
});

test('prune dead owners, reserve an orphaned live CLI, fail closed on corruption',async t=>{
  const {dir,project}=fixture(t);
  const req=()=>({root:project,id:randomUUID()});
  const old=req(),slot=await reserveSlot(old,dir);
  const file=path.join(dir,'queue',old.id+'.json');
  const dead=2147483646;
  const row=JSON.parse(fs.readFileSync(file,'utf8'));
  fs.writeFileSync(file,JSON.stringify({...row,owner:dead,child:process.pid}));
  const cancel=new AbortController();
  const next=reserveSlot({...req(),signal:cancel.signal},dir);
  assert.equal(queuedTasks(dir)[0].queueReason,'resource');
  assert.equal(preflight(dir,()=>false).running,2);
  cancel.abort();
  await assert.rejects(next,/aborted/);
  fs.writeFileSync(file,JSON.stringify({...row,owner:dead,child:dead}));
  const fresh=await reserveSlot(req(),dir);
  assert.ok(!fs.existsSync(file));
  fresh.release();
  slot.release();
  fs.writeFileSync(file,'{}');
  assert.equal(preflight(dir,()=>false).unknown,1);
  await assert.rejects(reserveSlot(req(),dir),/调度记录异常/);
});

test('a waiting directory writer prevents starvation while siblings still run',async t=>{
  const {project,dir}=fixture(t);
  const jobs=[];
  const take=writes=>reserveSlot({root:project,writes,id:randomUUID()},dir);
  const first=await take(['lib/a.mjs']);
  first.started(process.pid);
  const older=Promise.resolve(take(['lib'])).then(slot=>{jobs.push('directory');return slot;});
  const younger=Promise.resolve(take(['lib/b.mjs'])).then(slot=>{jobs.push('file');return slot;});
  const outside=await take(['tests/lib.test.mjs']);
  outside.started(process.pid);
  assert.deepEqual(jobs,[]);
  assert.deepEqual(queuedTasks(dir).map(row=>row.queueReason),['resource','resource']);
  first.release();
  const directory=await older;
  assert.deepEqual(jobs,['directory']);
  directory.release();
  const file=await younger;
  assert.deepEqual(jobs,['directory','file']);
  outside.release();file.release();
  assert.deepEqual(scheduledIds(dir),[]);
});

test('lowering a live limit does not cancel workers or let another task start too early',async t=>{
  const {project,dir}=fixture(t);
  const take=()=>reserveSlot({root:project,writes:[],id:randomUUID()},dir);
  const current=await Promise.all([take(),take(),take()]);
  for(const running of current) running.started(process.pid);
  saveSettings({...readSettings(dir),maxConcurrent:1},dir);
  let granted=false;
  const next=Promise.resolve(take()).then(slot=>{granted=true;return slot;});
  assert.equal(scheduledIds(dir).length,4);
  current[0].release();
  current[1].release();
  await pause(60);
  assert.equal(queuedTasks(dir).filter(r=>r.queueReason==='capacity').length,1);
  assert.equal(granted,false);
  current[2].release();
  (await next).release();
  assert.deepEqual(scheduledIds(dir),[]);
});

test('the 65th waiter is refused and cancelling the others removes every waiting ticket',async t=>{
  const {project,dir}=fixture(t);
  const take=signal=>reserveSlot({root:project,signal,id:randomUUID()},dir);
  const first=await take();
  first.started(process.pid);
  const requests=Array.from({length:64},()=>new AbortController());
  const settling=Promise.allSettled(requests.map(ctrl=>take(ctrl.signal)));
  try {
    await assert.rejects(take(),/已满/);
    assert.equal(queuedTasks(dir).length,64);
    assert.equal(scheduledIds(dir).length,65);
  } finally {
    for(const ctrl of requests) ctrl.abort();
    first.release();
  }
  assert.ok((await settling).every(item=>item.status==='rejected'&&item.reason.name==='AbortError'));
  assert.deepEqual(scheduledIds(dir),[]);
  assert.equal(preflight(dir,()=>false).ready,true);
});
