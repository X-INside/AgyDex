import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {policyDir} from './effort.mjs';
import {uuid} from './quota.mjs';

const count=z.number().int().safe().nonnegative();
const record=z.object({
  project:z.string().max(256), start:count, end:count.nullable(), mode:z.enum(['exec','review','edit']),
  effort:z.enum(['xhigh','max']), requested:z.enum(['xhigh','max']),
  reason:z.enum(['unverified_context','max_locked','possible_continuation','independence_unconfirmed','confirmed_independent']),
  status:z.enum(['running','completed','failed','cancelled','timeout','interrupted']),
  thread:z.string().regex(uuid).nullable(), tokens:z.object({input:count,output:count,cached:count.nullable(),reasoning:count.nullable()}).nullable(),
  commands:count.nullable(),total:count.optional(),pid:count.optional(),
});
function write(file,data) {
  const temp=file+'.'+randomUUID()+'.tmp';
  try {
    fs.writeFileSync(temp,JSON.stringify(data),{flag:'wx',mode:0o600});
    fs.renameSync(temp,file);
  } catch {
    try {fs.unlinkSync(temp);} catch {}
    // Accounting errors must never trigger a retry of a paid task.
    return false;
  }
  return true;
}
function integer(n) { return Number.isSafeInteger(n) && n>=0 ? n : null; }
export function meter(dir,root,mode,selection,start) {
  const folder=path.join(dir,'usage');
  const file=path.join(folder,randomUUID()+'.json');
  const data={project:path.basename(root).slice(0,256),mode,start,pid:process.pid,end:null,commands:0,effort:selection.effort,
    requested:selection.requested_effort,reason:selection.effort_reason,status:'running',
    thread:null,tokens:null};
  try {fs.mkdirSync(folder,{recursive:true,mode:0o700});write(file,data);} catch {}
  return {
    total(n) { if(integer(n)!==null) data.total=n; },
    event(e) {
      if(e?.type==='thread.started' && typeof e.thread_id==='string' && uuid.test(e.thread_id) && !data.thread) {
        data.thread=e.thread_id;
        write(file,data);
      }
      if(e?.type==='turn.completed' && e.usage) {
        const u=e.usage;
        const input=integer(u.input_tokens),output=integer(u.output_tokens);
        // One exec invocation runs one turn. Redelivered terminal events are snapshots.
        if(input!==null && output!==null) data.tokens={input,output,cached:integer(u.cached_input_tokens),
          reasoning:integer(u.reasoning_output_tokens)};
      }
    },
    finish(status,commands) { return write(file,{...data,status,commands,end:Date.now()}); },
  };
}

function load(dir) {
  const folder=path.join(dir,'usage');
  const rows=[];
  let skipped=0;
  try {
    for(const entry of fs.readdirSync(folder,{withFileTypes:true})) {
      if(!entry.isFile() || !entry.name.endsWith('.json') || !uuid.test(entry.name.slice(0,-5))) continue;
      const file=path.join(folder,entry.name);
      try {
        if(fs.statSync(file).size>8192) throw Error();
        const r=record.parse(JSON.parse(fs.readFileSync(file,'utf8')));
        if(r.status==='running') {
          if(r.pid) {
            try { process.kill(r.pid,0); } catch(e) { if(e.code==='ESRCH') r.status='interrupted'; }
          } else if(Date.now()-r.start>31*60_000) r.status='interrupted';
        }
        rows.push({file,...r});
      } catch { skipped++; }
    }
  } catch(e) { if(e.code!=='ENOENT') skipped++; }
  const seen=new Set();
  const unique=rows.sort((a,b)=>b.start-a.start).filter(row=>{
    if(!row.thread) return true;
    if(seen.has(row.thread)) {skipped++;return false;}
    seen.add(row.thread);
    return true;
  });
  return {rows:unique.sort((a,b)=>b.start-a.start),skipped};
}

export function history(dir=policyDir) {
  const {rows,skipped}=load(dir);
  return {skipped,rows:rows.map(({file,thread,pid,...r})=>r)};
}
