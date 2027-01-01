import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { commandArgs, execEnv, system32 } from './cli.mjs';
import { digest, policyDir, reserveEffort, stateFile } from './effort.mjs';
import { meter } from './usage.mjs';
import { setTimeout as pause } from 'node:timers/promises';
import { offMessage } from './projects.mjs';
import { readSettings } from './settings.mjs';
import { tryLock } from './lock.mjs';
import { redact } from './redact.mjs';
import { reserveSlot } from './scheduler.mjs';
import { transient,releaseLock } from './ledger.mjs';
import { applyScope } from './resources.mjs';
import { cliHealth } from './progress.mjs';
import {threadRequest,openThread,threadArgs} from './threads.mjs';
import {formatPrefix,isBlocked} from './delegation.mjs';

const windows = process.platform === 'win32';
const active = new Set();

// Serialize just the effort update across MCP processes. Executions may overlap.
async function choose(params,dir,signal,slot) {
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  if(params.settings.effortMode!=='auto'||params.settings.identityMode==='call') return reserveEffort(params,dir);
  const file=stateFile(params.root,dir,params.settings.identityMode,params.context)+'.lock';
  for(let i=0;;i++) {
    signal?.throwIfAborted();
    const release=tryLock(file);
    if(!release) {
      if(!i) slot.waitingForEffort();
      if(i>=200) throw Error('Reasoning history is locked. Check '+file);
      await pause(25,undefined,{signal});
      continue;
    }
    try {return reserveEffort(params,dir);}
    finally {releaseLock(release);}
  }
}

function stopTree(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (windows) {
    const result = spawnSync(path.join(system32, 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'],
      { windowsHide: true, stdio: 'ignore', timeout: 5000 });
    if (result.status !== 0) child.kill('SIGKILL');
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
  }
}

export function cancelAll() {
  for (const controller of active) controller.abort(Error('Antigravity connection closed.'));
}

function eventError(event,prompt,prefix) {
  const msg=event.error?.message??event.message??event.error;
  if(typeof msg!=='string') return '';
  const first=msg.trim().split(/[\r\n]/,1)[0];
  let cleaned=first;
  for(const value of [prefix,prompt]) {
    const text=value.trim().split(/[\r\n]/,1)[0];
    if(text) cleaned=cleaned.replaceAll(text,'[redacted]');
  }
  return redact(cleaned).replace(/["']?(?:prompt|command|input|output)["']?\s*[:=].*$/i,'[redacted]')
    .replace(/[\x00-\x1f\x7f]/g,' ').slice(0,900);
}

// Only the CLI header can identify a thread. Ignore IDs echoed in prompts or responses.
function diagnostics(usage) {
  let head='',tail='',seen=false;
  const clean=s=>s.replace(/\x1b\[[0-9;]*m/g,'').replaceAll('\r','');
  return {
    read(chunk) {
      if(!seen && head.length<65536) {
        head=(head+chunk).slice(0,65536);
        const block=clean(head).match(/^OpenAI Codex v[^\n]*\n-{4,}\n([\s\S]*?)\n-{4,}\n/m);
        if(block) {
          seen=true;
          const id=block[1].match(/^session id:\s*([a-f0-9-]{36})\s*$/im)?.[1];
          if(id) usage.event({type:'thread.started',thread_id:id});
          head='';
        }
      }
      tail=(tail+chunk).slice(-8192);
    },
    finish() {
      const lines=clean(tail).trimEnd().split('\n');
      if(lines.at(-2)?.trim()==='tokens used' && /^[\d,]+$/.test(lines.at(-1).trim())) {
        usage.total(Number(lines.at(-1).replaceAll(',','')));
      }
      const error=lines.findLast(line=>/^(?:error\b|fatal:|not inside a trusted directory)/i.test(line));
      return error||'';
    }
  };
}

export async function runTask({cli,project,prompt,effort,context,model,signal,live,writes,authorize,continuation,submitted}, dir=policyDir) {
  if(project.enabled!==true) throw Error(offMessage);
  if(signal?.aborted) throw Error('Cancelled before launch.');
  const controller=new AbortController();
  active.add(controller);
  const combined=signal?AbortSignal.any([controller.signal,signal]):controller.signal;
  const id=live?.callId??randomUUID();
  let slot;
  const dispose=(status=combined.aborted?'cancelled':'failed')=>{
    if(!active.delete(controller)) return;
    slot?.release(status);
  };
  try {
    const request=threadRequest({project,context,continuation},dir);
    const reservation=reserveSlot({id,root:project.root,writes,signal:combined,notify:live?.publish,
      pool:request.pool,pin:request.pin},dir);
    slot=reservation instanceof Promise?await reservation:reservation;
    combined.throwIfAborted();
    if(slot.queuedAt) live?.publish?.({status:'starting',queuedAt:slot.queuedAt});
    authorize?.();
    const settings=submitted??readSettings(dir);
    if(settings.invalid) throw Error('调用设置无效，请在 AgyDex → 设置 → 插件设置 中检查并保存。');
    const selection=await choose({root:project.root,task:prompt,effort,context,model,settings},dir,combined,slot);
    combined.throwIfAborted();
    const start=Date.now();
    const launch=(recovered=false)=>{
      slot.validate();
      authorize?.();
      const args=applyScope(commandArgs(cli,selection,settings.command),writes);
      const routing=openThread(recovered?{pool:request.pool,fresh:true}:request,slot.lane,id,settings,args,dir);
      if(recovered) routing.route='recovered';
      combined.throwIfAborted();
      return execute({cli,project,prompt,selection,args,routing,start,context,signal:combined,slot,dispose,authorize,
        recover:()=>launch(true),settings,live:{...live,callId:id,queuedAt:slot.queuedAt}},dir);
    };
    return await launch();
  } catch(error) {
    dispose();
    if(combined.aborted) throw Error('Cancelled by the client or connection closed.');
    throw error;
  }
}

function execute({cli,project,prompt,selection,args,routing,start,recover,context,signal,live,slot,dispose,settings,authorize},dir) {
  // Ask Codex for a JSONL event stream so input and output tokens are reported separately.
  // A custom command that already sets --json or -o keeps the plain stdout behaviour.
  const structured=!args.some(a=>a==='--json'||a==='-o'||a==='--output-last-message'||a.startsWith('--output-last-message='));
  const managed=structured&&routing.route!=='custom'&&!args.some(a=>/^--output-schema(?:=|$)/.test(a));
  const brief=formatPrefix(settings.promptPrefix);
  const briefId=managed&&prompt.trim()?digest(brief):undefined;
  const prefix=briefId&&(settings.prefixMode==='always'||routing.prior?.brief!==briefId)?brief:'';
  // A host may tear down the MCP process immediately after an early reply.
  // Do not leave a still-open last-message file behind in that case.
  if(structured) args.push('--json');
  const json=args.includes('--json');
  return new Promise((resolve,reject)=>{
    const child=spawn(cli.bin,threadArgs(args,routing),{cwd:project.root,env:execEnv(),stdio:['pipe','pipe','pipe'],
      shell:false,windowsHide:true,detached:!windows});
    live?.spawned?.(child.pid,settings.idleMinutes);
    live?.monitor?.(()=>cliHealth(child),settings.idleMinutes);
    const usage=meter(dir,project.root,'exec',selection,start,context?.session,json,context?.caller,context?.hookAt,live,{...routing,brief:briefId});
    const log=diagnostics(usage);
    let answer='',stopped='',failure='',lines='',message='',cause='',turnFailed=false;
    let finalMessage=false,blocked=false,canReply=structured,replied=false,damaged=false,received=false;
    let retry,sent=false;
    const stop=reason=>{
      if(stopped) return;
      clearTimeout(retry);
      stopped=reason;
      stopTree(child);
    };
    const abort=()=>stop('Cancelled by the client.');
    signal?.addEventListener('abort',abort,{once:true});
    const result=answer=>({answer,...selection,callId:live.callId,cliExited:!replied});
    // Only a single successful turn with an explicit final answer can be
    // handed off before exit. Older CLIs and ambiguous streams still
    // require a successful process exit.
    const events=(line,atBoundary=false)=>{
      let e;
      try { e=JSON.parse(line); } catch { if(line.trim()) damaged=true; return; }
      if(e?.type==='turn.started') {
        message='';
        finalMessage=false;
        blocked=false;
      }
      if(e?.type==='turn.failed'||e?.type==='error') {
        if(!turnFailed||e.type==='turn.failed'||!cause) cause=eventError(e,prompt,prefix)||cause;
        turnFailed=true;
        canReply=false;
      }
      if(e?.type==='item.completed' && e.item?.type==='agent_message') {
        if(finalMessage) canReply=false;
        blocked=false;
        message=typeof e.item.text==='string'&&(e.item.phase==null||e.item.phase==='final_answer')?e.item.text:'';
        finalMessage=e.item.phase==='final_answer'&&!!message.trim();
      }
      const completed=e?.type==='turn.completed';
      // A blocker is terminal only after clean CLI exit. Cancellation and failure take precedence.
      if(completed) blocked=managed&&isBlocked(message);
      const handoff=sent&&completed&&!blocked&&canReply&&finalMessage&&atBoundary&&!damaged&&!failure&&!stopped&&!signal?.aborted
        &&child.exitCode===null&&child.signalCode===null;
      if(completed) {canReply=false;turnFailed=false;cause='';}
      usage.event(e,handoff);
      if(handoff) {
        slot.returned();
        replied=true;
        resolve(result(message));
      }
    };
    child.stdout.setEncoding('utf8').on('data',s=>{
      received=true;
      if(!structured) answer+=s;
      if(!json) return;
      lines+=s;
      if(lines.length>8*1024*1024) {damaged=true;lines='';}
      const parts=lines.split('\n');
      lines=parts.pop();
      // Do not race an error or additional output already in the same read.
      parts.forEach((line,i)=>events(line,i===parts.length-1&&!lines.trim()));
    });
    child.stderr.setEncoding('utf8').on('data',s=>log.read(s));
    child.once('error',e=>{failure='Cannot start Codex CLI: '+e.code;});
    child.stdin.on('error',e=>{if(e.code!=='EPIPE') failure='Codex stdin: '+e.code;});
    child.once('close',code=>{
      clearTimeout(retry);
      signal?.removeEventListener('abort',abort);
      if(lines.trim()) events(lines);
      if(structured) answer=message;
      const diagnostic=log.finish();
      // Only recover a proven pre-turn lookup failure. Never replay a
      // started task, an explicit continuation, or a generic CLI error.
      const missing=routing.prior&&diagnostic===
        `Error: thread/${routing.route}: thread/${routing.route} failed: no rollout found for thread id ${routing.prior.thread} (code -32600)`;
      if(sent&&missing&&!routing.pinned&&!received&&!stopped&&!failure&&code===1&&!signal.aborted) {
        try {slot.missingThread();resolve(recover());return;}
        catch(e) {usage.finish('failed');reject(e);return;}
      }
      const detail=missing?'Codex 本地线程已失效，未重新执行。':eventError({message:diagnostic},prompt,prefix);
      if(structured&&damaged&&!finalMessage&&!cause&&!failure&&code===0) failure='Incomplete Codex JSON stream.';
      if(!sent&&!failure&&!stopped)failure='Codex 进程已退出，未发送任务。';
      const ok=!stopped && !failure && !turnFailed && code===0;
      const status=stopped&&signal.aborted?'cancelled':!ok?'failed':blocked?'blocked':'completed';
      usage.finish(status);
      dispose(status);
      // Late errors remain visible in the card and history. The original
      // MCP call has already returned and must never be answered twice.
      if(replied) return;
      if(ok&&blocked) resolve({...result(redact(answer)),blocked:true});
      else if(ok) resolve(result(answer));
      else reject(Error(stopped||failure||cause||detail||(turnFailed?'Codex turn failed.':'codex exec exited with code '+code)));
    });
    // Keep the slot and write claims through close, including after an
    // early reply. Record the child before it receives the prompt.
    // Keep this same child waiting on stdin during a short sharing conflict.
    // Only the registration can retry. Sending the prompt is a one-way step.
    const deadline=Date.now()+3000;
    function register(attempt=0){
      if(signal.aborted)return abort();
      if(stopped||!child.pid||child.exitCode!==null||child.signalCode!==null)return;
      try {
        if(attempt){slot.validate();authorize?.();}
        slot.started(child.pid);
      }
      catch(e){
        if(transient(e)&&Date.now()<deadline){
          retry=setTimeout(()=>register(attempt+1),Math.min(500,20*2**attempt));
          return;
        }
        return stop('Codex 进程登记失败，未发送任务。'+(e.code??''));
      }
      sent=true;
      child.stdin.end(prefix+prompt,'utf8');
      usage.sent(prompt,prefix);
    }
    register();
  });
}
