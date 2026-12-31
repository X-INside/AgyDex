import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {digest} from './effort.mjs';
import {key} from './policy.mjs';
import {uuid} from './quota.mjs';

const id=z.string().regex(uuid);
export const continuationInput=z.string().refine(v=>v==='fresh'||v==='ephemeral'||uuid.test(v),'Expected an AgyDex callId, fresh or ephemeral.').optional().describe(
  'Omit to reuse the main Codex thread or an available parallel thread. To follow a particular task, '+
  'pass its AgyDex callId in this conversation and project. Use fresh to start over or ephemeral for a one-off isolated task.');
const lane=z.number().int().nonnegative().max(15);
const count=z.number().int().safe().nonnegative();
const saved=z.object({
  thread:id,origin:id,readOnly:z.boolean(),
  totals:z.object({input:count,output:count,cached:count.nullable(),reasoning:count.nullable()}).nullable(),
});
const unavailable='找不到本会话和项目中可续接的任务。请使用有效的 AgyDex callId。';

// Only host-verified identities can select a pool. A caller can reference
// a previous AgyDex invocation, never supply a CLI thread or a path.
export function threadRequest({project,context,continuation},dir) {
  continuationInput.parse(continuation);
  const pinned=continuation&&uuid.test(continuation);
  if(!context?.session||continuation==='ephemeral') {
    if(pinned) throw Error(unavailable);
    return {};
  }
  const home=process.env.CODEX_HOME||path.join(os.homedir(),'.codex');
  const pool=digest(JSON.stringify([project.id,project.revision,key(project.root),context.session,key(home)]));
  if(!pinned) return {pool,fresh:continuation==='fresh'};
  try {
    const row=JSON.parse(fs.readFileSync(path.join(dir,'usage',continuation+'.json'),'utf8'));
    if(row.callId!==continuation||row.pool!==pool||row.session!==context.session) throw Error();
    return {pool,pin:lane.parse(row.lane),origin:id.parse(row.origin)};
  } catch {throw Error(unavailable);}
}

// Each file has exactly one writer, the active queue ticket for that lane.
// Keep the prior mapping intact if a fresh CLI never completes its first turn.
export function openThread(request,index,callId,settings,args,dir) {
  const {pool,origin,fresh}=request;
  const temporary=!pool||settings.threadMode==='ephemeral'||args.includes('--ephemeral');
  if(temporary) {
    if(origin) throw Error(unavailable);
    if(!args.includes('--ephemeral')) args.push('--ephemeral');
    return {route:'ephemeral'};
  }
  if(args.some(v=>/^(?:resume$|fork$|review$|--last$|--cloud$|-C|-o|--(?:remote|cd|output-last-message)(?:=|$))/.test(v))) {
    if(origin) throw Error(unavailable);
    return {route:'custom'};
  }
  const folder=path.join(dir,'threads');
  fs.mkdirSync(folder,{recursive:true,mode:0o700});
  const file=path.join(folder,pool+'-'+lane.parse(index)+'.json');
  let prior;
  if(!fresh) {
    try {prior=saved.parse(JSON.parse(fs.readFileSync(file,'utf8')));}
    catch(e) {
      if(e.code!=='ENOENT') throw Error('Codex 线程记录损坏，使用 continuation="fresh" 重建。');
    }
  }
  if(origin&&prior?.origin!==origin) throw Error(unavailable);
  // Only explicit CLI flags can set this marker now. Legacy threads may
  // still have the old injected read-only sandbox saved by Codex.
  const readOnly=args.includes('--sandbox=read-only')||args.includes('-sread-only')||
    args.some((v,i)=>(v==='-s'||v==='--sandbox')&&args[i+1]==='read-only');
  const fork=prior?.readOnly&&!args.some(s=>/^(?:-s|--sandbox(?:=|$))/.test(s));
  const route=prior?(fork?'fork':'resume'):'new';
  const state={route,pool,lane:index,origin:prior?.origin??callId};
  return {
    ...state,prior,pinned:!!origin,
    commit(thread,totals) {
      if(!uuid.test(thread)||(route==='resume'&&prior.thread!==thread)) return;
      const temp=file+'.'+randomUUID()+'.tmp';
      try {
        fs.writeFileSync(temp,JSON.stringify({origin:state.origin,thread,readOnly,totals}),{flag:'wx',mode:0o600,flush:true});
        fs.renameSync(temp,file);
      } finally {try {fs.unlinkSync(temp);} catch {}}
    }
  };
}

export function threadArgs(args,thread) {
  if(!thread.prior) return args;
  // Common exec options (including --sandbox) precede the subcommand.
  // --[no-]read-memories is only valid on fresh prompts. Never use --last.
  return [...args.filter(v=>v!=='--no-read-memories'&&v!=='--read-memories'),thread.route,thread.prior.thread,'-'];
}
