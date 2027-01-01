export const sourceLabel=r=>r?.source==='cli'?'Antigravity CLI':r?.source==='desktop'?'Antigravity 桌面端':'Antigravity';
const name=r=>r?.alias||r?.title||r?.displayName;
export const sessionName=r=>name(r)||(r.session?'未命名会话':'未识别会话');
// Group by the root, but identify the Antigravity conversation that called the tool.
export const callerName=r=>r.caller?name(r.caller)||sessionName(r)+' · 子会话':sessionName(r);
export const callerSource=r=>sourceLabel(r.caller?.source?r.caller:r);
export const sessionKey=r=>r.session||'call-'+r.id;

// Input is newest first. A missing root ID is not evidence of a shared session.
export function groupSessions(records) {
  const groups=new Map();
  for(const r of records) {
    const key=sessionKey(r);
    if(!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(r);
  }
  return [...groups.values()];
}

export function mergeHistory(rows,delta) {
  if(delta.rows) return delta.rows;
  const remove=new Set(delta.removed);
  const updates=new Map(delta.changes.map(row=>[row.id,row]));
  const result=[];
  for(const row of rows) {
    if(remove.has(row.id)) continue;
    result.push(updates.get(row.id)??row);
    updates.delete(row.id);
  }
  if(updates.size) return result.concat([...updates.values()]).sort((a,b)=>b.start-a.start||a.id.localeCompare(b.id));
  return result;
}

// Only these fields affect live task cards without changing filters or totals.
export function activityOnly(rows,delta) {
  if(!delta.changes?.length||delta.removed.length) return false;
  const live=new Map(rows.filter(r=>r.status==='running').map(r=>[r.id,r]));
  return delta.changes.every(r=>{
    const old=live.get(r.id);
    return old&&r.status==='running'&&r.start===old.start&&r.session===old.session&&
      sessionName(r)===sessionName(old)&&callerName(r)===callerName(old)&&callerSource(r)===callerSource(old)&&
      r.title===old.title&&r.alias===old.alias&&r.source===old.source&&
      !old.tokens&&!r.tokens&&old.total===r.total&&
      JSON.stringify(old.promptStats)===JSON.stringify(r.promptStats);
  });
}
