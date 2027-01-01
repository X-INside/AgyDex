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

const loads=new WeakMap();
export function clearTimeline(target) {
  clearTimeout(loads.get(target)?.timer);
  loads.delete(target);
  target.replaceChildren();
}

// A detailed snapshot can be older than the timing record after a busy
// database write. Never paint a stale running command over a finished one.
export function selectTrace(base,detail) {
  if(!detail?.stages?.length) return base;
  if(!base) return detail;
  const count=t=>t.stages.length+(t.omitted||0);
  if(count(base)!==count(detail)) return base;
  const offset=detail.stages.length-base.stages.length;
  for(const [i,s] of base.stages.entries()) {
    const other=detail.stages[i?offset+i:0];
    if(!other||s.at!==other.at||s.kind!==other.kind||s.end!==other.end||s.code!==other.code) return base;
  }
  return detail;
}

// Request filenames only while this tab is open. The next refresh, closing
// the card and expiration all invalidate pending reads.
export async function displayTimeline(target,row,status,duration,load) {
  const prior=loads.get(target);
  const request={timer:prior?.timer};
  loads.set(target,request);
  if(row.status==='queued') return paint(target,row,{stages:[]},status,duration);
  if(!target.childElementCount) target.textContent='正在读取时间线…';
  let reply;
  try {reply=await load();} catch { /* The live card has timing data of its own. */ }
  if(loads.get(target)!==request||!target.isConnected||target.closest('[hidden]')) return;
  clearTimeout(request.timer);
  const base=reply?.structuredContent?.timeline??row.timeline;
  const detail=reply?._meta?.callDetail;
  const remaining=detail?.expires==null?Infinity:detail.expires-Date.now();
  const trace=selectTrace(base,remaining>0?detail?.timeline:null);
  if(!trace) {
    target.textContent='未能加载时间线，重新展开可重试。';
    return;
  }
  paint(target,row,trace,status,duration);
  if(trace!==base&&Number.isFinite(remaining)) request.timer=setTimeout(()=>{
    if(base) paint(target,row,base,status,duration);
    else clearTimeline(target);
  },remaining);
}

const isCommand=s=>s.kind==='command_execution';
const isEdit=s=>s.kind==='file_change';
const nonzero=s=>isCommand(s)&&s.code!=null&&s.code!==0;
const isAction=s=>isCommand(s)||isEdit(s)||s.kind==='mcp_tool_call'||s.kind==='web_search';
function paint(target,row,trace,status,duration) {
  const {stages,omitted}=trace;
  const running=row.status==='running',queued=row.status==='queued';
  const active=s=>running&&s.end==null;
  const measured=s=>!s.endOnly&&(s.end!=null||active(s));
  const elapsed=s=>(s.end??Date.now())-s.at;
  let list=target.querySelector('.stepsLog'),bar=target.querySelector('.traceFilters');
  if(!list) {
    bar=node('div',null,'traceFilters');
    bar.setAttribute('role','group');
    bar.setAttribute('aria-label','筛选时间线');
    list=node('ol',null,'stepsLog');
    list.tabIndex=0;
    target.replaceChildren(bar,node('div',null,'traceNote'),list);
  }
  const note=target.querySelector('.traceNote');
  note.hidden=!omitted;
  if(omitted) note.textContent=[commandSummary(row),'已省略 '+omitted+' 个阶段，以下仅统计保留的记录'].filter(Boolean).join(' · ');
  const commands=stages.filter(isCommand),edits=stages.filter(isEdit),issues=commands.filter(nonzero);
  const timed=stages.filter(s=>isAction(s)&&measured(s));
  const modes=[
    ['all','全部',stages],
    ['commands','命令 '+commands.length,commands],
    ['files','文件变更 '+edits.length,edits],
    ['nonzero','非零退出 '+issues.length,issues],
    ['slow','耗时 ↓',timed.sort((a,b)=>elapsed(b)-elapsed(a))],
  ];
  bar.hidden=!stages.some(isAction);
  function add(at,name,time,cls,stage) {
    const item=node('li',null,cls);
    const info=node('div',null,'stepInfo');
    info.append(node('b',name));
    if(stage) {
      const detail=stage.target||stage.tool;
      if(detail) info.append(node('code',detail));
      const exit=isCommand(stage)&&!active(stage)?(stage.code==null?'退出码未知':'退出码 '+stage.code):'';
      if(stage.failed) info.append(node('em','失败'));
      else if(exit&&stage.code!==0) info.append(node('em',exit));
      item.title=[stage.tool,stage.target,exit].filter(Boolean).join(' · ');
      if(stage.code===0) info.append(node('span',exit,'stepSuccess'));
      if(isEdit(stage)) item.classList.add('edit');
    }
    item.append(node('time',at==null?'—':clockTime(at)),info,time);
    list.append(item);
  }
  function render(selected,clicked=false) {
    const [key,,steps]=modes.find(([id,,items])=>id===selected&&items.length)??modes[0];
    const all=key==='all';
    const follow=running&&all&&list.scrollTop+list.clientHeight>=list.scrollHeight-4;
    const scroll=list.scrollTop;
    list.dataset.mode=key;
    for(const button of bar.children) button.setAttribute('aria-pressed',String(button.dataset.mode===key));
    list.replaceChildren();
    if(queued) {
      const wait=node('small',duration(Date.now()-row.queuedAt));
      wait.dataset.since=row.queuedAt;
      add(row.queuedAt,'排队中',wait,'live');
    } else if(all&&row.queuedAt!=null) add(row.queuedAt,'排队',node('small',duration(row.start-row.queuedAt)));
    for(const s of steps) {
      // An idle interval is not another operation. Keep the current state.
      if(s.kind==='working'&&!active(s)&&!bar.hidden) continue;
      let name=s.label||phaseNames[s.kind];
      if(s.kind==='finishing'&&row.replyAt!=null) {
        add(row.replyAt,'已回传',node('small','用时 '+duration(row.replyAt-row.start)),'done');
        name='后台收尾';
      }
      const span=elapsed(s);
      const time=node('small',!measured(s)?'时长未知':!active(s)&&span<1000?span+' 毫秒':duration(span));
      if(active(s)) time.dataset.since=s.at;
      const issue=s.failed||isCommand(s)&&s.code!==0;
      add(s.at,name,time,active(s)?'live':issue?'problem':'',s);
    }
    if(all&&!running&&!queued) add(row.end,replyStatus(row)||status,node('small',row.end?
      (row.replyAt==null?'共 ':'进程共 ')+duration(row.end-row.start):'结束时间未知'),row.status==='completed'?'done':'problem');
    list.scrollTop=clicked?(running&&all?list.scrollHeight:0):follow?list.scrollHeight:scroll;
  }
  for(const [key,label,items] of modes) {
    let button=bar.querySelector('[data-mode="'+key+'"]');
    if(!button) {
      button=node('button');
      button.type='button';
      button.dataset.mode=key;
      bar.append(button);
    }
    button.textContent=label;
    button.hidden=!items.length;
    if(key==='slow') button.title='按耗时从长到短排列，仅含有计时的操作';
    button.onclick=()=>render(key,true);
  }
  render(list.dataset.mode);
}
