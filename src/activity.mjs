import {z} from 'zod';
import {actionDetail} from './action-detail.mjs';

const tools=['command_execution','file_change','mcp_tool_call','web_search'];
export const activity=z.enum(['starting','working',...tools,'finishing']);
const count=z.number().int().safe().nonnegative();
const limit=48,detailLimit=512;
export const commandCounts=z.object({succeeded:count,failed:count,unknown:count});
export const timeline=z.object({
  omitted:count,
  stages:z.array(z.object({
    kind:activity,at:count,end:count.optional(),endOnly:z.boolean().optional(),
    code:z.number().int().safe().nullable().optional(),
  })).max(limit),
});

// Durations are measured from observed CLI events. Overlapping tool calls
// keep separate intervals. Never copy item text, command arguments or output.
export function track(data,detailed=false) {
  const live=new Map(),completed=new Set();
  const log=data.timeline={stages:[],omitted:0};
  // The usage record stays small and anonymous. Only the local encrypted
  // timeline can carry operation names and a longer window of events.
  const recent=[],details=new WeakMap();
  let omitted=0;
  const stats=data.commandStats={succeeded:0,failed:0,unknown:0};
  function add(kind,at) {
    const stage={kind,at};
    // Preserve launch, the most recent stages and counts for the entire run.
    if(log.stages.length===limit) {
      log.stages.splice(1,1);
      log.omitted++;
    }
    log.stages.push(stage);
    if(detailed) {
      if(recent.length===detailLimit) {recent.splice(1,1);omitted++;}
      recent.push(stage);
    }
    return stage;
  }
  function describe(stage,item) {
    if(!detailed) return;
    const detail=actionDetail(item);
    if(detail) {
      const prior=details.get(stage);
      if(prior?.target&&!detail.target) {
        detail.target=prior.target;
        detail.label=prior.label;
      }
      details.set(stage,detail);
    }
  }
  let phase=add('starting',data.start);
  function stopPhase(now) {
    if(phase) phase.end=now;
    phase=null;
  }
  function switchPhase(kind,now) {
    if(phase?.kind===kind) return false;
    stopPhase(now);
    phase=add(kind,now);
    data.activity=kind;
    return true;
  }
  function close(now,completed=false) {
    stopPhase(now);
    for(const stage of live.values()) {
      stage.end=now;
      if(completed&&stage.kind==='command_execution') {
        stage.code=null;
        data.commands++;
        stats.unknown++;
      }
    }
    live.clear();
  }
  function event(e,now) {
    if(e.type==='thread.started'||e.type==='turn.started') return !live.size&&switchPhase('working',now);
    if(e.type==='turn.completed'||e.type==='turn.failed') {
      if(phase?.kind==='finishing') return false;
      close(now,e.type==='turn.completed');
      return switchPhase('finishing',now);
    }
    const item=e.item;
    if(!item||!tools.includes(item.type)||!['item.started','item.updated','item.completed'].includes(e.type)) return false;
    const id=item.id==null?null:String(item.id);
    const key=item.type+':'+(id??'');
    if(id!==null&&completed.has(key)) return false;
    const stage=live.get(key);
    if(e.type!=='item.completed') {
      if(stage) return false;
      stopPhase(now);
      const opened=add(item.type,now);
      describe(opened,item);
      live.set(key,opened);
      data.activity=item.type;
      return true;
    }
    if(id!==null) completed.add(key);
    live.delete(key);
    const finished=stage??add(item.type,now);
    describe(finished,item);
    if(!stage) finished.endOnly=true;
    finished.end=now;
    if(item.type==='command_execution') {
      const code=Number.isSafeInteger(item.exit_code)?item.exit_code:null;
      finished.code=code;
      stats[code===null?'unknown':code===0?'succeeded':'failed']++;
      data.commands++;
    }
    if(live.size) data.activity=[...live.values()].at(-1).kind;
    else switchPhase('working',now);
    return true;
  }
  return {event,close,detail:()=>({omitted,stages:recent.map(s=>({...s,...details.get(s)}))})};
}
