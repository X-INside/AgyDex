import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {policyDir} from './effort.mjs';
import {readSettings} from './settings.mjs';
import {tryLock} from './lock.mjs';
import {intersects,resources} from './resources.mjs';

// One short admission lock per state directory. Each job owns only its
// ticket, so releasing a running or cancelled job never waits for this lock.
const pools=new Map();
const hash=z.string().regex(/^[a-f0-9]{64}$/);
const pid=z.number().int().positive().max(0x7fffffff);
const ticket=z.object({
  id:z.string().uuid(),owner:pid,child:pid.optional(),active:z.boolean(),effortLock:z.boolean().optional(),
  pool:hash.optional(),lane:z.number().int().nonnegative().optional(),pin:z.number().int().nonnegative().optional(),
  returnedAt:z.number().int().nonnegative().optional(),
  order:z.number().int().positive(),queuedAt:z.number().int().nonnegative(),
  project:z.string().max(256),targets:z.array(hash).max(96),ancestors:z.array(hash).max(512),
});
const file=(folder,id)=>path.join(folder,id+'.json');
const folderOf=dir=>path.join(dir,'queue');
const queueLimit=64;

function alive(id) {
  if(!id) return false;
  try {process.kill(id,0);return true;}
  catch(e){return e.code!=='ESRCH';}
}
function remove(folder,id) {
  try {fs.unlinkSync(file(folder,id));}
  catch(e) {if(e.code!=='ENOENT') throw e;}
}
function publish(folder,row) {
  const target=file(folder,row.id),temp=target+'.'+randomUUID()+'.tmp';
  try {
    fs.writeFileSync(temp,JSON.stringify(row),{flag:'wx',mode:0o600});
    fs.renameSync(temp,target);
  } finally {
    try {fs.unlinkSync(temp);} catch {}
  }
}
function load(folder,prune) {
  const rows=[],seen=new Map();
  const live=id=>{
    if(!seen.has(id)) seen.set(id,alive(id));
    return seen.get(id);
  };
  let files;
  try {files=fs.readdirSync(folder);}
  catch(e){if(e.code==='ENOENT') return [];throw e;}
  for(const name of files) {
    if(!/^[a-f0-9-]{36}\.json$/.test(name)) continue;
    let row;
    try {
      const target=path.join(folder,name);
      if(fs.statSync(target).size>65536) throw Error();
      row=ticket.parse(JSON.parse(fs.readFileSync(target,'utf8')));
      if(row.id+'.json'!==name) throw Error();
    } catch(error) {
      if(error.code==='ENOENT') continue;
      throw Error('AgyDex 调度记录异常，已暂停新任务。请检查本机 queue 目录。');
    }
    if(!live(row.owner)&&!live(row.child)) {
      if(prune) remove(folder,row.id);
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
      // A follow-up can arrive during CLI shutdown after turn.completed.
      // Give the main thread a short grace period, never stall real parallel work.
      const closing=main?.returnedAt && now-main.returnedAt<1500;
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

export function queuedTasks(dir=policyDir) {
  const rows=load(folderOf(dir),false);
  if(!rows.length) return [];
  const decisions=plan(rows,readSettings(dir).maxConcurrent);
  return rows.filter(r=>!r.child).map(({id,project,queuedAt,effortLock})=>({
    id,project,queuedAt,queueReason:effortLock?'effort':decisions.get(id)?.reason??'starting',
  }));
}

export function scheduledIds(dir=policyDir) {
  return load(folderOf(dir),false).map(row=>row.id);
}

function createPool(dir) {
  const folder=folderOf(dir),pending=new Map();
  fs.mkdirSync(folder,{recursive:true,mode:0o700});
  let timer;
  function wake(ms=0) {
    clearTimeout(timer);
    if(!pending.size) {
      if(pools.get(dir)===pool) pools.delete(dir);
      return;
    }
    timer=setTimeout(drain,ms);
  }
  function detach(job) {
    pending.delete(job.row.id);
    job.signal?.removeEventListener('abort',job.abort);
  }
  function release(job) {
    if(!job.saved) return;
    try {
      remove(folder,job.row.id);
      job.saved=false;
    } catch {
      // A brief Windows sharing violation must not retry a CLI invocation.
      if(++job.retries<=10) setTimeout(()=>release(job),100);
      else console.error('AgyDex could not release a scheduling ticket.');
    }
    pools.get(dir)?.wake();
  }
  function fail(job,error) {
    detach(job);
    release(job);
    job.reject(error);
  }
  function drain() {
    let unlock;
    try {
      unlock=tryLock(path.join(dir,'queue.lock'));
      if(!unlock) {
        for(const job of pending.values()) {
          if(!job.saved&&Date.now()-job.row.queuedAt>10000) fail(job,Error('无法登记调度请求，请检查 queue.lock。'));
        }
        return;
      }
      const settings=readSettings(dir);
      if(settings.invalid) throw Error('调用设置无效，请在 AgyDex → 插件设置 中检查并保存。');
      const rows=load(folder,true);
      const ids=new Set(rows.map(r=>r.id));
      let waiting=rows.filter(r=>!r.active).length;
      for(const job of pending.values()) {
        const {row}=job;
        if(job.saved) {
          if(!ids.has(row.id)) fail(job,Error('任务已离开调度队列，未启动。'));
          continue;
        }
        if(waiting>=queueLimit||ids.has(row.id)) {
          fail(job,Error('等待队列已满或请求重复，未启动新任务。'));
          continue;
        }
        row.order=(rows.at(-1)?.order??0)+1;
        publish(folder,row);
        job.saved=true;
        ids.add(row.id);
        rows.push(row);
        waiting++;
      }
      const decisions=plan(rows,settings.maxConcurrent);
      for(const job of pending.values()) {
        const {row}=job;
        const {reason,lane}=decisions.get(row.id)??{};
        if(reason) {
          if(job.reason!==reason) job.notify?.({status:'queued',queuedAt:row.queuedAt,queueReason:reason});
          job.reason=reason;
          continue;
        }
        if(reason!==null) {fail(job,Error('调度状态已变更，未启动。'));continue;}
        row.active=true;
        row.lane=lane;
        publish(folder,row);
        detach(job);
        const slot={
          lane,
          queuedAt:job.reason?row.queuedAt:undefined,
          waitingForEffort() {
            slot.queuedAt=row.queuedAt;
            publish(folder,{...row,effortLock:true});
            job.notify?.({status:'queued',queueReason:'effort',queuedAt:row.queuedAt});
          },
          validate() {
            const keys=resources(job.root,job.writes);
            if(JSON.stringify(keys.targets)!==JSON.stringify(row.targets)||
              JSON.stringify(keys.ancestors)!==JSON.stringify(row.ancestors))
              throw Error('等待期间写入路径已变更，未启动任务。');
          },
          started(child) {
            if(child) {
              row.child=child;
              publish(folder,row);
            }
          },
          returned() {
            if(row.lane!==0) return;
            try {publish(folder,{...row,returnedAt:Date.now()});} catch { /* Keep original ticket. */ }
          },
          release:()=>release(job),
        };
        job.resolve(slot);
      }
    } catch(e) {
      for(const job of pending.values()) fail(job,e);
    } finally {
      try {unlock?.();} finally {wake(unlock?160:25);}
    }
  }
  function submit({root,writes,signal,notify},row) {
    if(pending.has(row.id)) throw Error('调度请求编号重复。');
    const {promise,resolve,reject}=Promise.withResolvers();
    let immediate;
    const job={row,resolve(slot){immediate=slot;resolve(slot);},reject,signal,root,writes,notify,retries:0};
    job.abort=()=>{fail(job,signal.reason);wake();};
    signal?.addEventListener('abort',job.abort,{once:true});
    pending.set(row.id,job);
    // Preserve the pre-queue effort reservation on an uncontended call.
    // Batch new arrivals while older requests are still waiting.
    if(pending.size===1) drain();
    else wake();
    return immediate??promise;
  }
  const pool={submit,wake};
  return pool;
}

export function reserveSlot(params,dir=policyDir) {
  const {signal,root,writes,id}=params;
  signal?.throwIfAborted();
  if(!z.string().uuid().safeParse(id).success) throw Error('调度请求编号无效。');
  const row={id,owner:process.pid,active:false,queuedAt:Date.now(),project:path.basename(root).slice(0,256),
    pool:params.pool,pin:params.pin,
    ...resources(root,writes)};
  let pool=pools.get(dir);
  if(!pool) {
    pool=createPool(dir);
    pools.set(dir,pool);
  }
  return pool.submit(params,row);
}
