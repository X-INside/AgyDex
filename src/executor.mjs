import path from 'node:path';
import {spawn} from 'node:child_process';
import {setTimeout as pause} from 'node:timers/promises';
import {runTask} from './run.mjs';
import {recoverScheduler} from './scheduler.mjs';
import {alive,transient} from './ledger.mjs';
import {cliHealth,progressLog} from './progress.mjs';
import {locate} from './cli.mjs';
import {readConfig} from './policy.mjs';
import {readSettings} from './settings.mjs';
import {abandon,failStart,cancellations,checkProject,claim,complete,detach,inspectMail,pendingWork,requestCancel,saveTimeline,submit} from './mail.mjs';
import {pollOutbox} from './delivery.mjs';
import {listenForWork,requestWorker} from './service-link.mjs';
import {cardHistory} from './usage.mjs';

// The service never inherits the host's stdin/stdout. IPC only accelerates
// delivery and carries live card events. SQLite owns every accepted call.
async function retry(fn) {
  for(let attempt=0;;attempt++){
    try{return fn();}
    catch(e){
      if(attempt>=7||!transient(e))throw e;
      await pause(Math.min(500,25*2**attempt));
    }
  }
}

export function serveJobs() {
  if(!process.send)throw Error('后台执行服务需要本机 IPC。');
  const active=new Map();
  function emit(msg){
    if(process.connected)try{process.send(msg,()=>{});}catch{}
  }
  async function execute(id) {
    if(active.has(id))return;
    const ctrl=new AbortController();
    active.set(id,ctrl);
    try{
      const task=await retry(()=>claim(id));
      if(!task)return;
      let result;
      if(task.error)result={status:'interrupted',error:task.error,answer:task.error};
      else if(task.cancelled)result={status:'cancelled',error:'任务已取消。',answer:'任务已取消。'};
      else {
        const {project,context,prompt,effort,model,writes,continuation,settings}=task.input;
        const feed=progressLog();
        const live={callId:id,
          timeline:trace=>saveTimeline(id,trace),
          publish:row=>emit({id,row}),
          observe:(event,now,accepted)=>{
            if(!feed.event(event,now,accepted))return false;
            emit({id,feed:feed.read()});
            return true;
          },
          spawned:(pid,idleMinutes)=>emit({id,pid,idleMinutes})
        };
        try{
          const authorize=()=>checkProject(project);
          authorize();
          const r=await runTask({cli:locate(readConfig()),project,context,prompt,effort,model,writes,
            continuation,authorize,signal:ctrl.signal,live,submitted:settings});
          result={...r,status:r.blocked?'blocked':r.cliExited?'completed':'returned'};
        }catch(e){
          result={answer:e.message,error:e.message,status:ctrl.signal.aborted?'cancelled':'failed'};
        }
      }
      // Persist the full reply before signalling the caller. An early reply
      // leaves the actual CLI and its write claims alive until close.
      if(await retry(()=>complete(id,result)))emit({id,ready:true});
    }catch {
      // Never replay an uncertain launch. Release the worker reservation
      // so a healthy peer can reconcile the scheduler fence first.
      try{abandon(id);}catch{}
      emit({id,fault:true});
    }finally{active.delete(id);}
  }
  process.on('message',msg=>{
    if(msg.cancel)active.get(msg.id)?.abort();
    else if(msg.id)void execute(msg.id);
  });
  // A detached worker can outlive a Sidecar upgrade. Cancellations are
  // authoritative even when the original IPC path is no longer available.
  const check=setInterval(()=>{
    if(!active.size)return;
    try{for(const {id} of cancellations())active.get(id)?.abort();}catch{}
  },500);
  check.unref();
  // The IPC disconnect event must not abort a CLI or an admission waiter.
  process.on('disconnect',()=>{});
}

export function background(connection,host=false) {
  const clients=new Map(),launching=new Map();
  let service,hub,checkingHost=false,closed=false;
  function forget(id){
    clients.get(id)?.remote?.close();
    clients.delete(id);
  }
  function settle(id,result) {
    const job=clients.get(id);
    if(!job||job.sent)return;
    job.sent=true;
    job.remove();
    if(result.error)job.reject(Object.assign(Error(result.error),{callId:id,status:result.status}));
    else job.resolve({...result,callId:id});
    if(result.cliExited!==false||job.exited)forget(id);
  }
  function receive(message) {
    if(hub){hub.forward(message);return;}
    const {id,row,feed,pid,idleMinutes,ready,fault}=message;
    const job=clients.get(id);
    if(!job)return;
    if(row){
      job.live.publish?.(row);
      if(row.end!=null)job.exited=true;
      if(job.sent&&job.exited)forget(id);
    }
    if(feed)job.live.feed?.(feed);
    if(pid)job.live.monitor?.(()=>cliHealth({pid,exitCode:null,signalCode:null}),idleMinutes);
    if(ready||fault)void poll();
  }
  function start(id) {
    const now=Date.now(),prior=launching.get(id);
    if(closed||prior?.until>now)return;
    if(prior&&now-prior.since>30000&&failStart(id)){
      launching.delete(id);
      return;
    }
    launching.set(id,{since:prior?.since??now,until:now+2000});
    // Try the selected desktop Sidecar once. Older/CLI hosts fall back
    // immediately on ENOENT. A lost response cannot authorize a second CLI.
    const job=clients.get(id);
    if(!host&&job&&!prior){
      try{
        job.remote=requestWorker(id,receive,()=>{
          if(closed||clients.get(id)!==job)return;
          job.remote=undefined;
          try{
            const row=inspectMail(id);
            if(row&&!row.result&&!alive(row.worker))local(id);
            else job.offline=true;
          }catch{/* The next poll retries admission. */}
        });
        return;
      }catch{ /* Unsupported host or local socket path. */ }
    }
    local(id);
  }
  function cancelWorker(id){
    if(service?.connected)try{service.send({id,cancel:true},()=>{});}catch{}
  }
  function local(id){
    if(closed)return;
    if(!service?.connected) {
      // Do not pass the Sidecar's Agent API credentials to delegated code.
      const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.toUpperCase().startsWith('ANTIGRAVITY_')));
      const child=spawn(process.execPath,[__filename,'execute-service'],{
        env,detached:true,windowsHide:true,cwd:path.dirname(process.execPath),
        stdio:['ignore','ignore','ignore','ipc']
      });
      service=child;
      child.on('message',receive);
      const exited=()=>{
        if(service!==child)return;
        service=undefined;
        // Back off even when the service cannot be started.
        if(!closed)void poll();
      };
      child.on('exit',exited);
      child.on('error',exited);
      child.unref();
    }
    service.send({id},()=>{});
  }
  function poll(){
    if(closed)return;
    try{
      for(const [id,job] of clients){
        if(job.offline){
          const saved=cardHistory(id);
          if(saved){
            job.live.publish?.(saved);
            if(saved.end!=null||saved.status==='interrupted')job.exited=true;
          }
        }
        if(job.sent){
          if(job.exited||!alive(job.worker))forget(id);
          continue;
        }
        const row=inspectMail(id);
        if(!row)continue;
        if(row.result){
          job.worker=row.worker;
          settle(id,row.result);
        }
      }
      const pending=pendingWork();
      const waiting=new Set(pending.map(row=>row.id));
      for(const id of launching.keys())if(!waiting.has(id))launching.delete(id);
      if(pending.some(row=>row.phase==='active'))recoverScheduler();
      for(const {id} of pending)start(id);
      if(!checkingHost){
        checkingHost=true;
        void pollOutbox().catch(()=>{}).finally(()=>{checkingHost=false;});
      }
    }catch { /* Busy/closed connections and pending deliveries retry on the next tick. */ }
  }
  let timer;
  function begin(){
    if(timer||closed)return;
    if(host)hub=listenForWork(start,cancelWorker);
    timer=setInterval(poll,800);
    if(!host)timer.unref();
    void poll();
  }
  connection.addEventListener('abort',()=>{
    closed=true;
    clearInterval(timer);
    hub?.close();
    try{detach();}catch{}
    for(const job of clients.values()){
      job.remove();
      job.remote?.close();
      if(!job.sent)job.reject(Error('MCP 连接已断开，后台任务保留。'));
    }
    clients.clear();
    if(service?.connected)try{service.disconnect();}catch{}
  },{once:true});
  function run({live,signal,binding,card,...input}){
    const settings=readSettings();
    if(settings.invalid)throw Error('调用设置无效。');
    const id=submit(live.callId,{...input,settings},binding,card);
    const attached=id!==live.callId;
    return new Promise((resolve,reject)=>{
      // The SDK also aborts outstanding handlers on EOF. Allow that close
      // event to settle before treating a request abort as explicit cancel.
      const cancel=()=>setTimeout(()=>{
        if(closed||connection.aborted||process.stdin.readableEnded)return;
        try{requestCancel(id);}catch{}
        clients.get(id)?.remote?.cancel();
        cancelWorker(id);
      },150);
      const remove=()=>signal.removeEventListener('abort',cancel);
      clients.set(id,{live,resolve,reject,remove});
      signal.addEventListener('abort',cancel,{once:true});
      if(signal.aborted)cancel();
      if(attached)void poll();
      else start(id);
    });
  }
  return {run,begin};
}
