import {clockTime} from './timeline.mjs';

export function actionSummary(block) {
  const parts=[];
  if(block.files) parts.push('已编辑 '+block.files+' 个文件');
  else if(block.edits) parts.push('文件变更 '+block.edits+' 次');
  if(block.editFailed) parts.push('文件修改失败');
  if(block.commands) parts.push('已运行 '+block.commands+' 条命令');
  if(block.failed) parts.push(block.failed+' 条非零退出');
  if(block.unknown) parts.push(block.unknown+' 条退出码未知');
  return parts.join(' · ');
}

// The process check has a separate clock. A successful poll says nothing
// about how recently the model, command or remote service made progress.
export function healthSummary(row,now,format,disconnected=false) {
  const checked=row.health?.checkedAt;
  const stale=checked==null||now-checked>15000;
  const state=disconnected||stale?'unknown':row.health?.state;
  const elapsed=Math.max(0,now-(row.lastEventAt??row.start??now));
  const events=row.timeline!=null||row.lastEventAt!=null;
  const minutes=row.idleMinutes??3;
  const quiet=events&&minutes>0&&elapsed>=minutes*60000;
  const process=disconnected?'连接中断':state==='alive'?'CLI 进程存活':state==='exited'?'CLI 已退出':'进程待确认';
  const freshness=!events?'无事件流':row.lastEventAt==null?'等待首个事件 · '+format(elapsed):
    quiet?format(elapsed)+' 无新事件':elapsed<2000?'刚收到事件':'最近事件 '+format(elapsed)+' 前';
  return {process,freshness,tone:state!=='alive'?'unknown':quiet?'quiet':'live'};
}

function icon(name) {
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg');
  const path=document.createElementNS(ns,'path');
  svg.setAttribute('viewBox','0 0 18 18');
  svg.setAttribute('aria-hidden','true');
  path.setAttribute('d',name==='edit'?'M2 16l.8-3.8L12.6 2.4a1.5 1.5 0 0 1 2.1 0l.9.9a1.5 1.5 0 0 1 0 2.1L5.8 15.2 2 16zm8.9-11.8 3 3':
    'M3.7 2.8h10.6a2 2 0 0 1 2 2v8.4a2 2 0 0 1-2 2H3.7a2 2 0 0 1-2-2V4.8a2 2 0 0 1 2-2ZM5 6.4l2.6 2.5L5 11.4m4.5 0h3.3');
  svg.append(path);
  return svg;
}
function line(kind,text) {
  const p=document.createElement('p');
  p.className=kind;
  p.textContent=text;
  return p;
}
function toolSummary(block) {
  const node=line('actions',actionSummary(block));
  node.prepend(icon(block.edits||block.editFailed?'edit':'command'));
  if(block.failed||block.unknown||block.editFailed) node.classList.add('issue');
  return node;
}
export function showProgress(target,row,hint) {
  const blocks=row.feed?.blocks??[];
  const bottom=target.scrollHeight-target.scrollTop-target.clientHeight<=8;
  const old=target.scrollTop;
  const parts=[];
  if(row.feed?.omitted) parts.push(line('muted','已省略较早的 '+row.feed.omitted+' 条进展'));
  for(const block of blocks) {
    const el=block.kind==='commentary'?line('commentary',block.text):toolSummary(block);
    el.title=clockTime(block.end??block.at);
    parts.push(el);
  }
  if(!blocks.length&&row.commands) parts.push(toolSummary({...row.commandStats,commands:row.commands}));
  if(row.status==='running') {
    const command=row.activity==='command_execution';
    const action=command?'正在运行命令':row.activity==='file_change'?'正在修改文件':
      row.replyAt!=null?'已回传，正在收尾':row.activity==='starting'?'正在启动 Codex':
        row.activity==='finishing'?'正在收尾':!parts.length?(row.timeline?'等待 Codex 发出进展说明':'当前命令未提供进度事件'):'';
    if(action) {
      const current=line('current',action);
      const stage=row.timeline?.stages?.findLast(s=>s.kind===row.activity&&s.end==null);
      if(stage&&(command||row.activity==='file_change')) {
        const time=document.createElement('time');
        time.dataset.since=stage.at;
        current.append(time);
      }
      parts.push(current);
    }
  } else if(!parts.length) parts.push(line('muted',hint));
  // Keep stable paragraphs mounted while the activity or count changes.
  // This preserves text selection and avoids replaying the whole live region.
  let same=0;
  while(same<parts.length&&target.children[same]?.isEqualNode(parts[same])) same++;
  while(target.childElementCount>same) target.lastElementChild.remove();
  target.append(...parts.slice(same));
  target.scrollTop=bottom?target.scrollHeight:old;
}
