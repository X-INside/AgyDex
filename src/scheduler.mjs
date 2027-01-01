import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {policyDir} from './effort.mjs';
import {readSettings} from './settings.mjs';
import {tryLock} from './lock.mjs';
import {intersects,resources} from './resources.mjs';

import {database,transaction,alive,transient,event,finish,marker,sweep,releaseLock} from './ledger.mjs';

const pools=new Map();
const hash=z.string().regex(/^[a-f0-9]{64}$/);
const pid=z.number().int().positive().max(0x7fffffff);
const ticket=z.object({
  id:z.string().uuid(),guard:z.string().uuid().optional(),owner:pid,child:pid.optional(),active:z.boolean(),effortLock:z.boolean().optional(),
  pool:hash.optional(),lane:z.number().int().nonnegative().optional(),pin:z.number().int().nonnegative().optional(),
  returnedAt:z.number().int().nonnegative().optional(),
  order:z.number().int().positive(),queuedAt:z.number().int().nonnegative(),
  project:z.string().max(256),targets:z.array(hash).max(96),ancestors:z.array(hash).max(512),
});
const file=(folder,id)=>path.join(folder,id+'.json');
const folderOf=dir=>path.join(dir,'queue');
const queueLimit=64;
const startLease=60000;

function remove(folder,id) {
  try {fs.unlinkSync(file(folder,id));}
  catch(e) {if(e.code!=='ENOENT') throw e;}
}
function legacy(folder,prune,ignored) {
  const rows=[],seen=new Map();
  const live=id=>{
    if(!seen.has(id)) seen.set(id,alive(id));
    return seen.get(id);
  };
  let files;
  try {files=fs.readdirSync(folder);}
  catch(e){if(e.code==='ENOENT') return [];throw e;}
  for(const name of files) {
    if(ignored.has(name.slice(0,-5))||!/^[a-f0-9-]{36}\.json$/.test(name)) continue;
    let row;
    try {
      const target=path.join(folder,name);
      if(fs.statSync(target).size>65536) throw Error();
      row=ticket.parse(JSON.parse(fs.readFileSync(target,'utf8')));
      if(row.id+'.json'!==name) throw Error();
      delete row.guard;
    } catch(error) {
      if(error.code==='ENOENT') continue;
      if(transient(error))throw error;
      throw Error('AgyDex 调度记录异常，已暂停新任务。请检查本机 queue 目录。');
    }
    if(!live(row.owner)&&!live(row.child)) {
      if(prune)try{remove(folder,row.id);}catch{/* A dead owner holds no claim. */}
    } else rows.push(row);
  }
  return rows.sort((a,b)=>a.order-b.order);
}

// Never jump an older conflicting writer. An unrelated job can bypass a
// blocked writer and use a free slot. Reserve eligible slots in FIFO order
// even for a waiter whose owning process hasn't woken up yet.
function plan(rows,limit) {
  const held={targets:new Set(),ancestors:new Set()};
  const taken=new Map(),now=Date.now();
  const address=(row,lane)=>row.pool+':'+lane;
  function claim(row) {
    for(const key of row.targets) held.targets.add(key);
    for(const key of row.ancestors) held.ancestors.add(key);
  }
  let free=limit;
  for(const row of rows) if(row.active) {
    claim(row);
    free--;
    if(row.lane!=null) taken.set(address(row,row.lane),row);
  }
  const decisions=new Map();
  for(const row of rows) {
    if(row.active) continue;
    const conflict=intersects(held,row);
    let reason=conflict?'resource':free<=0?'capacity':null;
    let lane;
    if(row.pool) {
      // Select under the same cross-process lock as the write claims. A
      // queued writer shouldn't grow the pool just because it had to wait.
      lane=row.pin??0;
      const main=taken.get(address(row,0));
      // Preserve affinity for a follow-up already waiting at turn shutdown.
      // A slow CLI tail cannot keep it pinned forever. New parallel requests
      // after the initial grace period can still take another lane.
      const arrival=row.queuedAt-main?.returnedAt;
      const follow=arrival>=0&&arrival<1500;
      const closing=main?.returnedAt && now-main.returnedAt<(follow?5000:1500);
      if(row.pin==null&&!closing) while(taken.has(address(row,lane))) lane++;
      if(lane>=16||taken.has(address(row,lane))) reason??='thread';
      else if(!reason||row.pin!=null) taken.set(address(row,lane),row);
    }
    if(!reason) free--;
    claim(row);
    decisions.set(row.id,{reason,lane});
  }
  return decisions;
}

// Scheduling only sees metadata. The background worker owns the encrypted
// request and must register its CLI before sending anything to stdin.
function snapshot(dir,db,prune=false) {
  const ignored=new Set(),current=[];
  if(db) {
    for(const {marker} of db.prepare('SELECT marker FROM cleanup').all())ignored.add(marker);
    const rows=db.prepare('SELECT id,body,changed FROM jobs WHERE body IS NOT NULL ORDER BY rowid').all();
    for(const {id,body,changed} of rows){
      const row=ticket.parse(JSON.parse(body));
      if(row.id!==id||!row.guard)throw Error('无效的调度记录。');
      ignored.add(id);ignored.add(row.guard);
      // A stalled client can lose a pre-launch grant. started() must
      // commit against that same grant before it can write to stdin.
      const stale=!row.child&&Date.now()-changed>startLease;
      if(!stale&&(alive(row.owner)||alive(row.child)))current.push(row);
      else if(prune)finish(db,row,'interrupted');
    }
  }
  // Older in-flight writers keep priority on update or rollback.
  return [...legacy(folderOf(dir),prune,ignored),...current];
}

function inspect(dir) {
  if(!fs.statSync(database(dir),{throwIfNoEntry:false})?.size)return snapshot(dir);
  return transaction(dir,db=>snapshot(dir,db),true);
}

export function previousStatus(id,dir=policyDir) {
  if(!fs.existsSync(database(dir)))return;
  return transaction(dir,db=>{
    const job=db.prepare('SELECT phase,body FROM jobs WHERE id=?').get(id);
    if(!job)return;
    if(!job.body)return job.phase;
    const row=ticket.parse(JSON.parse(job.body));
    if(!alive(row.owner))return 'interrupted';
  },true);
}
export function queuedTasks(dir=policyDir) {
  const rows=inspect(dir);
  if(!rows.length) return [];
  const decisions=plan(rows,readSettings(dir).maxConcurrent);
  return rows.filter(r=>!r.child).map(({id,project,queuedAt,effortLock})=>({
    id,project,queuedAt,queueReason:effortLock?'effort':decisions.get(id)?.reason??'starting',
  }));
}

export function scheduledIds(dir=policyDir) {
  return inspect(dir).map(row=>row.id);
}

const busy='调度器暂时不可用，未发送任务。';
const duplicate='调度请求编号重复，未重复执行。';
const backoff=n=>Math.min(500,20*2**Math.min(5,n));

function enqueue(dir,row,token) {
  transaction(dir,db=>{
    const existing=db.prepare('SELECT token FROM jobs WHERE id=?').get(row.id);
    if(existing) {
      if(existing.token===token)return;
      throw Error(duplicate);
    }
    if(fs.existsSync(file(folderOf(dir),row.id)))throw Error(duplicate);
    const count=db.prepare("SELECT count(*) AS n FROM jobs WHERE phase='queued'").get().n;
    if(count>=queueLimit) {
      snapshot(dir,db,true);
      if(db.prepare("SELECT count(*) AS n FROM jobs WHERE phase='queued'").get().n>=queueLimit)
        throw Error('等待队列已满，未启动新任务。');
    }
    db.prepare("INSERT INTO jobs VALUES(?,?,?,'queued',NULL,?)")
      .run(row.id,token,JSON.stringify(row),row.queuedAt);
    event(db,row.id,'queued');
  });
}

function writePhase(db,row,phase){
  db.prepare('UPDATE jobs SET body=?,phase=?,reason=NULL,changed=? WHERE id=?')
    .run(JSON.stringify(row),phase,Date.now(),row.id);
  event(db,row.id,phase,row.child);
}

function owned(db,job) {
  const saved=db.prepare('SELECT body,phase FROM jobs WHERE id=? AND token=?').get(job.row.id,job.token);
  if(!saved?.body)throw Error('调度授权已失效，未发送任务。');
  return {row:ticket.parse(JSON.parse(saved.body)),phase:saved.phase};
}

// Exactly one active planner assigns all workers' slots. SQLite serializes
// takeover too. An expired lease never revokes a grant or replays a job.
function dispatch(dir,db,local) {
  const now=Date.now();
  const leader=db.prepare('SELECT * FROM dispatcher').get();
  if(leader&&leader.pid!==process.pid&&leader.until_ms>now&&leader.until_ms<=now+1000&&alive(leader.pid))return;
  const unlock=tryLock(path.join(dir,'queue.lock'));
  if(!unlock)throw Object.assign(Error(busy),{code:'EBUSY'});
  try {
    const settings=readSettings(dir);
    if(settings.invalid)throw Error('调用设置无效，请在 AgyDex → 设置 → 插件设置 中检查并保存。');
    const rows=snapshot(dir,db,true);
    const decisions=plan(rows,settings.maxConcurrent);
    let keep=false;
    for(const row of rows) {
      if(!row.guard||row.active)continue;
      const {reason,lane}=decisions.get(row.id);
      if(reason) {
        db.prepare('UPDATE jobs SET reason=? WHERE id=? AND reason IS NOT ?').run(reason,row.id,reason);
        if(local.has(row.id))keep=true;
        continue;
      }
      const granted={...row,active:true,lane};
      try {marker(dir,granted,true);}
      catch(e) {
        // Isolate a failed grant. Keep its FIFO position on sharing violations.
        if(!transient(e)||now-row.queuedAt>10000)finish(db,row,'failed');
        continue;
      }
      writePhase(db,granted,'granted');
    }
    if(keep)db.prepare('INSERT OR REPLACE INTO dispatcher VALUES(1,?,?)').run(process.pid,now+450);
    else if(leader)db.exec('DELETE FROM dispatcher');
  } finally {releaseLock(unlock);}
}
// File deletion is never a condition for releasing a SQLite slot. Retire
// first, then clean up, so a crash cannot prematurely expose a live writer.
const cleaners=new Map();
function clean(dir,attempt=0) {
  if(cleaners.has(dir)){
    clearTimeout(cleaners.get(dir));
    cleaners.delete(dir);
  }
  try {if(!transaction(dir,db=>sweep(dir,db)))return;}
  catch { /* Another transaction or an open Windows handle. */ }
  const timer=setTimeout(()=>{cleaners.delete(dir);clean(dir,attempt+1);},Math.min(5000,100*2**Math.min(attempt,6)));
  cleaners.set(dir,timer.unref());
}

// Recover after a killed MCP process even before the first new submission.
// Never reclaim a writer only because its owner or its lease disappeared.
export function recoverScheduler(dir=policyDir) {
  if(!fs.existsSync(database(dir)))return;
  transaction(dir,db=>snapshot(dir,db,true));
  clean(dir);
}

function retire(dir,job,phase,attempt=0){
  try {
    transaction(dir,db=>{
      const saved=db.prepare('SELECT body FROM jobs WHERE id=? AND token=?').get(job.row.id,job.token);
      if(saved?.body)finish(db,ticket.parse(JSON.parse(saved.body)),phase);
    });
  } catch {
    if(attempt===5)console.error('AgyDex is retrying scheduling cleanup.');
    const timer=setTimeout(()=>retire(dir,job,phase,attempt+1),backoff(attempt));
    if(attempt>=5)timer.unref();
    return;
  }
  clean(dir);
  pools.get(dir)?.wake();
}

function makeSlot(dir,job,row) {
  let released=false;
  const slot={
    lane:row.lane,
    queuedAt:job.reason?row.queuedAt:undefined,
    waitingForEffort() {
      slot.queuedAt=row.queuedAt;
      transaction(dir,db=>{
        const {row,phase}=owned(db,job);
        if(phase==='granted')writePhase(db,{...row,effortLock:true},'effort');
      });
      job.notify?.({status:'queued',queueReason:'effort',queuedAt:row.queuedAt});
    },
    validate() {
      const keys=resources(job.root,job.writes);
      if(JSON.stringify(keys.targets)!==JSON.stringify(row.targets)||
        JSON.stringify(keys.ancestors)!==JSON.stringify(row.ancestors))
        throw Error('等待期间写入路径已变更，未启动任务。');
    },
    started(child) {
      if(!child||released)throw Error(busy);
      transaction(dir,db=>{
        const {row,phase}=owned(db,job);
        if(!['granted','effort'].includes(phase))throw Error(duplicate);
        row.child=child;
        delete row.effortLock;
        marker(dir,row);
        writePhase(db,row,'running');
        db.prepare('INSERT OR IGNORE INTO cleanup VALUES(?)').run(row.guard);
      });
      clean(dir);
    },
    // A lookup failure before turn start is the only safe second CLI.
    missingThread() {
      transaction(dir,db=>{
        const {row,phase}=owned(db,job);
        if(phase!=='running')throw Error(duplicate);
        delete row.child;
        marker(dir,row,true);
        db.prepare('DELETE FROM cleanup WHERE marker=?').run(row.guard);
        remove(folderOf(dir),row.id);
        writePhase(db,row,'granted');
      });
    },
    returned() {
      try {
        transaction(dir,db=>{
          const {row,phase}=owned(db,job);
          if(phase==='running')writePhase(db,{...row,returnedAt:Date.now()},'returned');
        });
      } catch { /* The running claim is retained until CLI close. */ }
    },
    release(phase='completed') {
      if(released)return;
      released=true;
      retire(dir,job,phase);
    }
  };
  return slot;
}

function createPool(dir) {
  const pending=new Map();
  fs.mkdirSync(folderOf(dir),{recursive:true,mode:0o700});
  let timer;
  function wake(ms=0) {
    clearTimeout(timer);
    if(!pending.size) {
      if(pools.get(dir)===pool)pools.delete(dir);
      return;
    }
    timer=setTimeout(drain,ms);
  }
  function detach(job) {
    pending.delete(job.row.id);
    job.signal?.removeEventListener('abort',job.abort);
  }
  function fail(job,error) {
    detach(job);
    if(job.saved)retire(dir,job,job.signal?.aborted?'cancelled':'failed');
    job.reject(error);
  }
  function drain() {
    let delay=90;
    try {
      for(const job of pending.values())if(!job.saved){
        try {enqueue(dir,job.row,job.token);job.saved=true;}
        catch(e) {
          if(transient(e)&&Date.now()-job.row.queuedAt<10000){delay=25;continue;}
          fail(job,e);
        }
      }
      if(!pending.size)return;
      const {rows,dirty}=transaction(dir,db=>{
        // Only waiting clients renew. Neither a lease nor a lack of
        // progress messages can expire a running CLI's write claims.
        const now=Date.now();
        const renew=db.prepare("UPDATE jobs SET changed=? WHERE id=? AND token=? AND phase='queued' AND changed<?");
        for(const job of pending.values())if(job.saved)renew.run(now,job.row.id,job.token,now-5000);
        dispatch(dir,db,pending);
        const read=db.prepare('SELECT body,phase,reason FROM jobs WHERE id=? AND token=?');
        const rows=[...pending.values()].filter(j=>j.saved).map(j=>[j,read.get(j.row.id,j.token)]);
        return {rows,dirty:!!db.prepare('SELECT 1 FROM cleanup LIMIT 1').get()};
      });
      if(dirty)clean(dir);
      for(const [job,record] of rows) {
        if(!pending.has(job.row.id))continue;
        job.errorAt=undefined;
        if(!record?.body){fail(job,Error(busy));continue;}
        if(record.phase==='granted'){
          detach(job);
          job.resolve(makeSlot(dir,job,ticket.parse(JSON.parse(record.body))));
        }else{
          const reason=record.reason;
          if(!reason&&Date.now()-job.row.queuedAt>10000){fail(job,Error(busy));continue;}
          if(reason&&job.reason!==reason) {
            job.reason=reason;
            try{job.notify?.({status:'queued',queuedAt:job.row.queuedAt,queueReason:reason});}catch{}
          }
        }
      }
    } catch(e) {
      for(const job of pending.values()){
        job.errorAt??=Date.now();
        if(!transient(e)||Date.now()-job.errorAt>10000)fail(job,e);
      }
    } finally {wake(delay);}
  }
  function submit({root,writes,signal,notify},row) {
    if(pending.has(row.id))throw Error(duplicate);
    const {promise,resolve,reject}=Promise.withResolvers();
    let immediate;
    const job={row,token:randomUUID(),resolve(slot){immediate=slot;resolve(slot);},reject,signal,root,writes,notify};
    job.abort=()=>{fail(job,signal.reason);wake();};
    signal?.addEventListener('abort',job.abort,{once:true});
    pending.set(row.id,job);
    drain();
    return immediate??promise;
  }
  const pool={submit,wake};
  return pool;
}

export function reserveSlot(params,dir=policyDir) {
  const {signal,root,writes,id}=params;
  signal?.throwIfAborted();
  if(!z.string().uuid().safeParse(id).success) throw Error('调度请求编号无效。');
  const row={id,guard:randomUUID(),order:Date.now(),owner:process.pid,active:false,queuedAt:Date.now(),project:path.basename(root).slice(0,256),
    pool:params.pool,pin:params.pin,
    ...resources(root,writes)};
  let pool=pools.get(dir);
  if(!pool) {
    pool=createPool(dir);
    pools.set(dir,pool);
  }
  return pool.submit(params,row);
}
