import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {policyDir,digest} from './effort.mjs';
import {effortValue,modelId} from './options.mjs';
import {indexVersion,sessionInfo} from './sessions.mjs';
import {uuid} from './quota.mjs';
import {activity,commandCounts,timeline,track} from './activity.mjs';
import {taskStatus} from '../ui/outcome.mjs';
import metadata from '../plugin.json' with {type:'json'};

const count=z.number().int().safe().nonnegative();
const sessionHash=z.string().regex(/^[0-9a-f]{64}$/);
const record=z.object({
  runtime:z.string().optional(),
  callId:z.string().regex(uuid).optional(),
  project:z.string().max(256), start:count, end:count.nullable(), mode:z.enum(['exec','review','edit']),
  effort:effortValue,requested:effortValue,model:modelId.optional(),
  session:sessionHash.optional(),caller:sessionHash.optional(),
  lane:count.optional(),route:z.enum(['new','resume','fork','ephemeral','custom','recovered']).optional(),
  activity:activity.optional(),lastEventAt:count.optional(),hookAt:count.optional(),replyAt:count.optional(),queuedAt:count.optional(),
  commandStats:commandCounts.optional(),timeline:timeline.optional(),
  plan:z.object({done:count,total:count.positive()}).refine(p=>p.done<=p.total).optional(),
  reason:z.enum(['unverified_context','max_locked','possible_continuation','independence_unconfirmed','confirmed_independent',
    'verified_session','fixed_effort','per_call']),
  status:z.enum(['running','completed','blocked','command_failed','warning','failed','cancelled','timeout','interrupted']),
  thread:z.string().regex(uuid).nullable(), tokens:z.object({input:count,output:count,cached:count.nullable(),reasoning:count.nullable()}).nullable(),
  promptStats:z.object({chars:count,prefixChars:count,estimatedTokens:count}).optional(),
  commands:count.nullable(),total:count.optional(),pid:count.optional(),
});

function write(file,data,attempt=0) {
  const temp=file+'.'+randomUUID()+'.tmp';
  try {
    fs.writeFileSync(temp,JSON.stringify(data),{flag:'wx',mode:0o600});
    fs.renameSync(temp,file);
  } catch(error) {
    try {fs.unlinkSync(temp);} catch {}
    // A concurrent reader can briefly prevent replacement on Windows. Retry
    // only the final snapshot, never a progress event, reply or CLI task.
    if(data.end!==null&&attempt<4&&['EBUSY','EPERM','EACCES'].includes(error.code))
      setTimeout(()=>write(file,data,attempt+1),25*2**attempt);
    return false;
  }
  return true;
}
function integer(n) { return Number.isSafeInteger(n) && n>=0 ? n : null; }
// Count Unicode code points in the actual stdin parts, including whitespace.
// The CLI reports input for the whole turn, not the task text in isolation.
function promptCounts(body,prefix) {
  let chars=0,prefixChars=0,ascii=0;
  for(const ch of body) {
    chars++;
    if(ch.charCodeAt(0)<128) ascii++;
  }
  for(const _ of prefix) prefixChars++;
  return {chars,prefixChars,estimatedTokens:chars-ascii+Math.ceil(ascii/4)};
}
// Local exec resume and fork report lifetime usage including prior turns.
// Subtract the last committed snapshot once, even if the CLI repeats events.
function turnTokens(totals,prior) {
  if(!prior) return totals;
  const base=prior.totals;
  if(!base) return null;
  if(totals.input<base.input||totals.output<base.output) return totals;
  const diff=k=>totals[k]==null||base[k]==null?null:integer(totals[k]-base[k]);
  return {input:diff('input'),output:diff('output'),cached:diff('cached'),reasoning:diff('reasoning')};
}
function planCounts(item) {
  const steps=item.items??item.plan;
  if(!Array.isArray(steps)||!steps.length) return;
  let done=0;
  for(const step of steps) {
    if(typeof step?.completed==='boolean') done+=Number(step.completed);
    else if(['completed','pending','in_progress'].includes(step?.status)) done+=Number(step.status==='completed');
    else return;
  }
  return {done,total:steps.length};
}
export function meter(dir,root,mode,selection,start,session,json=true,caller,hookAt,live,routing) {
  const folder=path.join(dir,'usage');
  const callId=live?.callId??randomUUID();
  const file=path.join(folder,callId+'.json');
  const data={callId,runtime:metadata.version,project:path.basename(root).slice(0,256),mode,start,pid:process.pid,end:null,commands:json?0:null,effort:selection.effort,
    model:selection.model,session,caller,hookAt,queuedAt:live?.queuedAt,activity:json?'starting':'working',
    requested:selection.requested_effort,reason:selection.effort_reason,status:'running',
    pool:routing?.pool,lane:routing?.lane,origin:routing?.origin,route:routing?.route,thread:null,tokens:null};
  const tracker=json?track(data,!!live?.timeline):null;
  let lastWrite=start,totals=null;
  function publish(row,stagesChanged=false) {
    // A busy ledger or a missing key must not interfere with the reply.
    if(stagesChanged&&tracker&&live?.timeline) {
      try {live.timeline(tracker.detail());} catch {}
    }
    const saved=write(file,row);
    // A disconnected view must never affect the CLI or its final reply.
    try { live?.publish?.(row); } catch {}
    return saved;
  }
  try {fs.mkdirSync(folder,{recursive:true,mode:0o700});} catch {}
  publish(data);
  return {
    sent(body,prefix) {
      if(!session||caller&&caller!==session) return;
      data.promptStats=promptCounts(body,prefix);
      publish(data);
    },
    total(n) { if(integer(n)!==null) data.total=n; },
    event(e,handoff=false) {
      if(typeof e?.type!=='string') return;
      const now=Math.max(Date.now(),data.lastEventAt??start);
      const stagesChanged=tracker?.event(e,now);
      let changed=stagesChanged;
      // The inline feed lives only in the originating card process. Never
      // add text or health probes to the persisted accounting snapshot.
      if(tracker&&live?.observe) {
        try {if(live.observe(e,now,changed)) changed=true;} catch {}
      }
      if(tracker) data.lastEventAt=now;
      if(handoff) {
        data.replyAt=now;
        delete data.plan;
        changed=true;
      }
      if(e.type==='thread.started' && typeof e.thread_id==='string' && uuid.test(e.thread_id) && !data.thread) {
        data.thread=e.thread_id;
        changed=true;
      } else if(e.type==='turn.completed') {
        const u=e.usage??{};
        const input=integer(u.input_tokens),output=integer(u.output_tokens);
        // One exec invocation runs one turn. Redelivered terminal events are snapshots.
        if(input!==null && output!==null) {
          totals={input,output,cached:integer(u.cached_input_tokens),reasoning:integer(u.reasoning_output_tokens)};
          data.tokens=turnTokens(totals,routing?.prior);
        }
        // Checkpoint before the early reply. An immediate host exit must
        // not lose the baseline. The ticket still prevents concurrent use.
        if(data.thread&&routing?.commit) {
          try {routing.commit(data.thread,totals,routing.brief);}
          catch {console.error('AgyDex could not save the Codex thread mapping.');}
        }
        changed=true;
      } else if(['item.started','item.updated','item.completed'].includes(e.type)&&['todo_list','plan'].includes(e.item?.type)) {
        const plan=planCounts(e.item);
        if(data.plan?.done!==plan?.done || data.plan?.total!==plan?.total) {
          data.plan=plan;
          changed=true;
        }
      }
      // Heartbeats from streaming items should not rewrite the file for every chunk.
      if(!changed&&now-lastWrite<1000) return;
      lastWrite=now;
      publish(data,stagesChanged);
    },
    finish(status,commands=data.commands) {
      const end=Math.max(Date.now(),data.lastEventAt??start);
      tracker?.close(end,status==='completed');
      if(commands!==data.commands) delete data.commandStats;
      delete data.activity;
      delete data.plan;
      return publish({...data,status,commands,end},true);
    },
  };
}

export function cardHistory(id,dir=policyDir) {
  if(!uuid.test(id)) return null;
  const saved=readRow(path.join(dir,'usage',id+'.json'),id);
  if(!saved||saved.row.id!==id) return null;
  return {...saved.row,timeline:saved.timeline};
}

function readRow(file,id) {
  try {
    if(fs.statSync(file).size>16384) return null;
    const r=record.parse(JSON.parse(fs.readFileSync(file,'utf8')));
    r.status=taskStatus(r.status);
    if(r.status==='running') {
      if(r.pid) {
        try {process.kill(r.pid,0);} catch(e) {if(e.code==='ESRCH') r.status='interrupted';}
      } else if(Date.now()-r.start>31*60_000) r.status='interrupted';
    }
    // Before v0.9 only identical snapshots of a known thread count as copies.
    // A resumed thread can span many independent calls.
    const key=r.callId||(r.thread?digest(JSON.stringify(r)):id);
    const {pid,thread,session,caller,callId,timeline,...visible}=r;
    // Only live rows carry stages through the polling channel. Read historical
    // timelines on demand when the user opens an individual call.
    if(timeline) {
      visible.hasTimeline=true;
      if(r.status==='running') visible.timeline=timeline;
    }
    return {key,session,caller:session&&caller!==session?caller:undefined,timeline,row:{id:callId||id,...visible}};
  } catch {return null;}
}

function modified(file) {
  try {return fs.statSync(file).mtimeMs;} catch {return 0;}
}
const newest=(a,b)=>b.start-a.start||a.id.localeCompare(b.id);
const sameName=(a,b)=>a?.alias===b?.alias&&a?.title===b?.title&&a?.source===b?.source&&a?.displayName===b?.displayName;

// A reader belongs to one dashboard MCP process. Terminal records are immutable.
// The first read loads history. Subsequent polls only parse new or live records,
// and send changed rows, not the entire log. A stale client gets a fresh snapshot.
export function createHistoryReader(dir=policyDir) {
  const folder=path.join(dir,'usage'),aliasFile=path.join(dir,'session-names.json');
  let files=new Map(),rows=new Map(),info=new Map(),skipped=0;
  let stamp='',previous='',delta,mtime,aliasTime,indexTime,nextScan=0,nextTitles=0;
  function refresh(force,recipients) {
    const now=Date.now(),time=modified(folder),namesTime=modified(aliasFile);
    const scan=force||time!==mtime||now>=nextScan;
    const version=indexVersion(dir);
    let titles=force||aliasTime!==namesTime||version!==indexTime||now>=nextTitles;
    const updated=new Map();
    let changed=force,errors=0;
    if(scan) {
      let entries=[];
      try {entries=fs.readdirSync(folder,{withFileTypes:true});}
      catch(e) {if(e.code!=='ENOENT') throw e;}
      for(const entry of entries) {
        const id=entry.name.slice(0,-5);
        if(!entry.isFile()||!entry.name.endsWith('.json')||!uuid.test(id)) continue;
        const cached=!force&&files.get(id);
        if(!cached) changed=true;
        updated.set(id,cached||null);
      }
      changed||=updated.size!==files.size;
      files=updated;
      mtime=time;
      nextScan=now+15000;
    }
    for(const [id,cached] of files) {
      if(cached&&cached.row.status!=='running') continue;
      const value=readRow(path.join(folder,id+'.json'),id);
      if(!cached||!value||JSON.stringify(cached)!==JSON.stringify(value)) {
        files.set(id,value);
        changed=true;
      }
    }
    // A new queued caller may not yet have a usage file. Resolve it using
    // the same alias and title cache, without adding a call to the totals.
    const sessions=new Set(recipients?.values());
    if(!changed&&!titles&&[...sessions].every(id=>info.has(id))) return;
    const unique=new Map();
    for(const [id,value] of files) {
      if(!value) {errors++;continue;}
      const existing=unique.get(value.key);
      if(existing) {
        errors++;
        // Prefer the original file if an old copy was made during execution.
        if(id!==value.key) continue;
      }
      unique.set(value.key,value);
      if(value.session) sessions.add(value.session);
      if(value.caller) sessions.add(value.caller);
    }
    if(titles||[...sessions].some(id=>!info.has(id))) {
      info=sessionInfo(sessions,dir);
      indexTime=version;
      aliasTime=namesTime;
      nextTitles=now+30000;
      titles=true;
    }
    const next=new Map(),changes=[];
    for(const {row,session,caller,timeline} of unique.values()) {
      const old=rows.get(row.id);
      const meta=info.get(session);
      const child=info.get(caller);
      if(old&&old.raw===row&&(!titles||sameName(old.data,meta)&&sameName(old.data.caller,child))) {
        next.set(row.id,old);
        continue;
      }
      const data=session?{...row,session:session.slice(0,16),...meta}:row;
      if(caller) data.caller={session:caller.slice(0,16),...child};
      next.set(row.id,{raw:row,data,timeline});
      changes.push(data);
    }
    const removed=[...rows.keys()].filter(id=>!next.has(id));
    if(stamp&&!changes.length&&!removed.length&&errors===skipped) return;
    skipped=errors;
    rows=next;
    previous=stamp;
    stamp=randomUUID();
    delta={changes,removed,skipped,stamp};
  }
  return ({since,activity=false,force=false,callId,queue,recipients}={})=>{
    refresh(force,recipients);
    if(callId) return {timeline:rows.get(callId)?.timeline??null};
    const snapshot=since===stamp?{stamp}:activity&&since&&since===previous?delta:
      {stamp,skipped,rows:[...rows.values()].map(r=>r.data).sort(newest)};
    if(!queue) return snapshot;
    return {...snapshot,queue:queue.map(row=>({...row,...info.get(recipients?.get(row.id))}))};
  };
}

export function history(dir=policyDir) {
  const {rows,skipped}=createHistoryReader(dir)();
  return {rows,skipped};
}
