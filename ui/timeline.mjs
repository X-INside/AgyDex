const phaseNames={starting:'启动 Codex',working:'执行任务',command_execution:'运行命令',file_change:'修改文件',
  mcp_tool_call:'调用工具',web_search:'搜索网页',finishing:'收尾'};
const pad=n=>String(n).padStart(2,'0');
export function replyStatus(row) {
  if(row.replyAt==null) return;
  if(row.status==='running') return '已回传';
  if(row.status==='failed') return '收尾异常';
  if(row.status==='cancelled'||row.status==='interrupted') return '收尾中断';
}
export function clockTime(ms) {
  const t=new Date(ms);
  return [t.getHours(),t.getMinutes(),t.getSeconds()].map(pad).join(':');
}
export function commandSummary(row) {
  if(row.commands==null) return '';
  const counts=row.commandStats;
  const total='命令 '+row.commands+' 条';
  if(!counts||!row.commands) return total;
  const parts=[];
  if(counts.succeeded) parts.push('成功 '+counts.succeeded);
  if(counts.failed) parts.push('非零退出 '+counts.failed);
  if(counts.unknown) parts.push('退出码未知 '+counts.unknown);
  return [total,...parts].join(' · ');
}

export function reminders(row,settings,now) {
  if(row.status!=='running') return [];
  const notes=[];
  const {longMinutes=15,idleMinutes=3}=settings??{};
  if(longMinutes&&now-row.start>=longMinutes*60000) notes.push('已运行至少 '+longMinutes+' 分钟');
  if(idleMinutes&&row.hasTimeline&&now-(row.lastEventAt??row.start)>=idleMinutes*60000) {
    notes.push('连续 '+idleMinutes+' 分钟没有新事件，任务可能仍在执行');
  }
  return notes;
}

function node(tag,text,cls) {
  const el=document.createElement(tag);
  if(cls) el.className=cls;
  if(text!=null) el.textContent=text;
  return el;
}
export function displayTimeline(target,row,trace,status,duration) {
  const prev=target.querySelector('.stepsLog');
  const follow=!prev||prev.scrollTop+prev.clientHeight>=prev.scrollHeight-4;
  const scroll=prev?.scrollTop??0;
  // Keep the focusable scroller mounted while a live task advances.
  const list=prev||node('ol',null,'stepsLog');
  if(prev) list.replaceChildren();
  function add(at,name,elapsed,kind) {
    const item=node('li',null,kind);
    item.append(node('time',at==null?'—':clockTime(at)),node('span',name),elapsed);
    list.append(item);
  }
  const queued=row.status==='queued',running=row.status==='running';
  if(queued) {
    const wait=node('small',duration(Date.now()-row.queuedAt));
    wait.dataset.since=row.queuedAt;
    add(row.queuedAt,'排队中',wait,'live');
  } else if(row.queuedAt!=null) add(row.queuedAt,'排队',node('small',duration(row.start-row.queuedAt)),'');
  for(const [i,s] of trace.stages.entries()) {
    if(i===1&&trace.omitted) add(null,'已省略中间 '+trace.omitted+' 个阶段',node('small',''),'omitted');
    const active=running&&s.end==null;
    let title=phaseNames[s.kind];
    if(s.kind==='finishing'&&row.replyAt!=null) {
      add(row.replyAt,'已回传',node('small','用时 '+duration(row.replyAt-row.start)),'done');
      title='后台收尾';
    }
    if(s.kind==='command_execution'&&!active) {
      title+=s.code==null?' · 退出码未知':' · 退出码 '+s.code;
    }
    const span=s.end-s.at;
    const elapsed=node('small',s.endOnly||s.end==null&&!active?'时长未知':active?duration(Date.now()-s.at):
      span<1000?span+' 毫秒':duration(span));
    if(active) elapsed.dataset.since=s.at;
    add(s.at,title,elapsed,active?'live':s.kind==='command_execution'&&s.code!==0?'problem':'');
  }
  if(!running&&!queued) add(row.end,replyStatus(row)||status,node('small',row.end?
    (row.replyAt==null?'共 ':'进程共 ')+duration(row.end-row.start):'结束时间未知'),row.status==='completed'?'done':'problem');
  if(!prev) {
    const summary=node('div',null,'between');
    summary.append(node('h3','任务时间线'),node('small','按 CLI 事件计时，阶段可能重叠'));
    target.replaceChildren(summary,list);
  }
  list.scrollTop=running&&follow?list.scrollHeight:scroll;
}
