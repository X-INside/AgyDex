import fs from 'node:fs';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {registerAppResource,registerAppTool,RESOURCE_MIME_TYPE} from '@modelcontextprotocol/ext-apps/server';
import {z} from 'zod';
import {digest} from './effort.mjs';
import {key} from './policy.mjs';
import {offMessage} from './projects.mjs';
import {cardHistory} from './usage.mjs';
import {queuedTasks,previousStatus} from './scheduler.mjs';
import {prepareCard,restoreCard,savedReply,inspectMail,checkProject,dashboardText} from './mail.mjs';
import {attachPending} from './delivery.mjs';
import {progressLog} from './progress.mjs';
import metadata from '../plugin.json' with {type:'json'};

const uri='ui://'+metadata.name+'/task-v1.html';
const annotations={readOnlyHint:true,destructiveHint:false,openWorldHint:false};
const viewKey=z.string().regex(/^[a-f0-9]{32}$/);
export const ticket=z.string().regex(/^[a-f0-9]{16}$/);
const lifetime=5*60_000;
const terminal=new Set(['completed','blocked','command_failed','warning','failed','cancelled','interrupted','timeout','expired']);
const resultLifetime=10*60_000;
const budget=8*1024*1024;

// The UI gets a read capability. Usage files contain only its one-way ID.
function callId(view) {
  const h=digest('agydex-card:'+view);
  return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20,32)].join('-');
}
export function owner({selected,context,projectId,workspace}) {
  if(!context?.session) throw Error('无法验证卡片所属会话，请检查 AgyDex 的 PreToolUse 钩子。');
  return digest(JSON.stringify([context.session,context.caller,projectId,workspace,key(selected.root)]));
}
function snapshot({status,start,end,replyAt,queuedAt,queueReason,model,effort,route,lane,activity,plan,commands,commandStats,timeline,tokens,total,lastEventAt}) {
  return structuredClone({status,start,end,replyAt,queuedAt,queueReason,model,effort,route,lane,activity,plan,commands,commandStats,timeline,tokens,total,lastEventAt});
}

// The installed server persists encrypted cards. Standalone consumers can
// keep the original in-memory behaviour by omitting the durable flag.
export function createCards(dir,durable=false) {
  const entries=new Map(),pending=new Map();
  // Each mounted card can retrieve its own reply even if the host combines
  // several notifications. Never include reply text in public progress.
  const replies=new Map();
  let held=0;
  function forget(id) {
    const saved=replies.get(id);
    if(!saved) return;
    clearTimeout(saved.timer);
    held-=saved.size;
    replies.delete(id);
  }
  function keep(entry,answer) {
    if(typeof answer!=='string') return;
    const size=Buffer.byteLength(answer);
    if(size>budget) return;
    while(held+size>budget||replies.size>=64) forget(replies.keys().next().value);
    const timer=setTimeout(()=>forget(entry.id),resultLifetime).unref();
    replies.set(entry.id,{answer,key:entry.resultKey,size,timer});
    held+=size;
  }
  function result({view,key}) {
    const saved=replies.get(callId(view));
    if(!saved&&durable){
      const prior=savedReply(callId(view),key);
      if(prior)return {answer:prior.answer};
    }
    if(!saved||saved.key!==key) throw Error('此卡片的回复不可用或已过期。');
    return {answer:saved.answer};
  }
  function update(entry,data) {
    entry.data=data;
    entry.revision++;
    for(const resolve of entry.waiters) resolve();
    if(terminal.has(data.status)) {
      delete entry.health;
      clearTimeout(entry.timer);
      entry.timer=setTimeout(()=>entries.delete(entry.id),lifetime).unref();
    }
  }
  function prepare(scope,prompt) {
    if(!scope.selected.enabled) throw Error(offMessage);
    if(pending.size>=64) throw Error('未启动的任务过多，请先处理已有卡片。');
    const view=randomBytes(16).toString('hex'),card=randomBytes(8).toString('hex');
    const id=callId(view);
    const entry={id,revision:0,data:{status:'prepared'},waiters:new Set(),resultKey:randomBytes(16).toString('hex')};
    const binding=owner(scope);
    if(durable)prepareCard({id,card,binding,prompt,resultKey:entry.resultKey});
    pending.set(card,{binding,prompt,entry});
    entries.set(id,entry);
    entry.timer=setTimeout(()=>{
      pending.delete(card);
      update(entry,{status:'expired'});
    },lifetime).unref();
    return {view,card,callId:id,resultKey:entry.resultKey};
  }
  async function execute(scope,card,signal,run) {
    let job=pending.get(card);
    if(!job&&durable){
      const binding=owner(scope),stored=restoreCard(card,binding);
      if(stored){
        const entry={id:stored.id,revision:0,data:{status:'prepared'},waiters:new Set(),resultKey:stored.resultKey};
        entries.set(entry.id,entry);
        job={binding,prompt:stored.prompt,entry};
      }
    }
    if(!job||job.binding!==owner(scope)) throw Error('卡片已使用、已过期或不属于当前会话。请勿重复执行已启动的任务。');
    const {entry,prompt}=job;
    pending.delete(card);
    clearTimeout(entry.timer);
    update(entry,{status:'starting'});
    entry.project=scope.selected;
    const feed=entry.feed=progressLog();
    const live={callId:entry.id,publish:row=>update(entry,snapshot(row)),observe:feed.event,
      feed:info=>{entry.feed={read:()=>info};},
      monitor:(probe,idleMinutes)=>{entry.health=probe;entry.idleMinutes=idleMinutes;}};
    try {
      if(!scope.selected.enabled) throw Error(offMessage);
      signal?.throwIfAborted();
      const result=await run(prompt,live);
      keep(entry,result?.answer);
      // After an early reply the CLI still owns this card until its close event.
      if(entry.data.replyAt==null&&!terminal.has(entry.data.status)) update(entry,{status:'completed'});
      return result;
    } catch(error) {
      if(!signal?.aborted) keep(entry,error.message);
      if(!terminal.has(entry.data.status)) update(entry,{status:signal?.aborted?'cancelled':'failed'});
      throw error;
    }
  }
  // One bounded subscription per mounted view. A revision closes the gap
  // between receiving an update and subscribing for the next one.
  async function read({view,since,details=false},signal) {
    const id=callId(view),entry=entries.get(id);
    if(!entry) {
      const saved=cardHistory(id,dir);
      let starting=false;
      if(durable&&!saved) {
        const durableRow=inspectMail(id);
        if(durableRow?.phase==='prepared')return {status:'prepared'};
        if(durableRow?.result)return {status:durableRow.result.status};
        starting=durableRow?.phase==='waiting'||durableRow?.phase==='active';
      }
      if(saved) return snapshot(saved);
      const status=previousStatus(id,dir);
      if(status)return {status};
      const waiting=queuedTasks(dir).find(job=>job.id===id);
      return waiting?{status:'queued',queuedAt:waiting.queuedAt,queueReason:waiting.queueReason}:{status:starting?'starting':'expired'};
    }
    if(since===entry.revision&&!terminal.has(entry.data.status)) {
      signal?.throwIfAborted();
      await new Promise(resolve=>{
        const done=()=>{
          clearTimeout(timer);
          signal?.removeEventListener('abort',done);
          entry.waiters.delete(done);
          resolve();
        };
        const timer=setTimeout(done,details?5000:12000);
        signal?.addEventListener('abort',done,{once:true});
        entry.waiters.add(done);
      });
    }
    const revision=entry.revision;
    if(!details) return {...entry.data,revision};
    const health=entry.data.status==='running'?entry.health?.():undefined;
    // A heartbeat does not mutate progress or advance the last CLI event.
    if(since===revision&&!terminal.has(entry.data.status)) return {revision,status:entry.data.status,health};
    return {...entry.data,revision,health,idleMinutes:entry.idleMinutes,feed:entry.feed?.read()};
  }
  // Only the original process can supply the short-lived public feed.
  // Never look up prompts, replies or card capabilities for progress.
  function dashboardProgress(id) {
    const entry=entries.get(id);
    if(!entry?.project||!entry.feed) return;
    try {checkProject(entry.project);} catch {return;}
    return {feed:entry.feed.read()};
  }
  return {prepare,execute,read,result,dashboardProgress};
}

export function registerCards(server,current,hostFields,connection) {
  const cards=createCards(undefined,true);
  const resource={mimeType:RESOURCE_MIME_TYPE,_meta:{ui:{prefersBorder:false}}};
  registerAppResource(server,'AgyDex · 任务进度',uri,resource,async()=>{
    const folder=typeof __dirname==='string'?__dirname:path.resolve('dist');
    return {contents:[{uri,...resource,text:fs.readFileSync(path.join(folder,'card.html'),'utf8')}]};
  });
  const input={title:z.string().min(1).max(96).describe('Short task title in the user’s language.'),
    prompt:z.string().min(1).describe('Current goal, scope and acceptance criteria. For long tasks request brief public progress updates.')};
  const cardTool=registerAppTool(server,'codex_card',{
    title:'AgyDex · Codex 任务',
    description:'Prepare a task, then immediately launch it once via codex_exec with the returned card.',
    annotations:{...annotations,idempotentHint:false},inputSchema:z.object(input).passthrough(),
    _meta:{ui:{resourceUri:uri,visibility:['model']}},
  },async raw=>{
    const args=z.object({...input,...hostFields}).strict().parse(raw);
    const scope=await current(args,'card');
    const {view,card,callId,resultKey}=cards.prepare(scope,args.prompt);
    return attachPending({content:[{type:'text',text:'Call codex_exec now with card="'+card+'". Save callId="'+callId+'" for later follow-ups.'}],
      structuredContent:{card,view,callId},_meta:{resultKey}},owner(scope));
  });
  const reader=registerAppTool(server,'codex_card_progress',{
    title:'读取当前任务进度',description:'View-only task events.',annotations:{...annotations,idempotentHint:true},
    inputSchema:{view:viewKey,since:z.number().int().nonnegative().optional(),details:z.boolean().optional(),timeline:z.boolean().optional()},
    _meta:{ui:{visibility:['app']}},
  },async(args,{signal})=>{
    if(args.timeline) {
      try {
        const data=dashboardText(callId(args.view),'timeline');
        if(data) return {content:[],_meta:{callDetail:data}};
      } catch { /* The card still has its public timing data. */ }
      return {content:[]};
    }
    return {content:[],structuredContent:await cards.read(args,AbortSignal.any([connection,signal]))};
  });
  const answerTool=registerAppTool(server,'codex_card_result',{
    title:'查看本项回复',description:'Read the reply for this mounted card only.',annotations:{...annotations,idempotentHint:true},
    inputSchema:{view:viewKey,key:viewKey},_meta:{ui:{visibility:['app']}},
  },async args=>({content:[],structuredContent:cards.result(args)}));
  return {cards,cardTool,reader,answerTool};
}
