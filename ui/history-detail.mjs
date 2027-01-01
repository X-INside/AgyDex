import {taskTabs,copyControl,progressStream} from './task-detail.mjs';
import {queueHint,routeLabel} from './outcome.mjs';
import {clearTimeline,clockTime,replyStatus} from './timeline.mjs';

// One controller per call, independent of the order of rows or sessions.
// Only a click on a text tab can request its payload. Neither restoring an
// open row nor polling a live call is an instruction to fetch private text.
export function historyDetail(detail,template,read,showTrace) {
  const id=detail.dataset.call;
  const inTask=!!detail.closest('.task');
  const body=template.content.firstElementChild.cloneNode(true);
  const get=selector=>body.querySelector(selector);
  const panels=Object.fromEntries([...body.querySelectorAll('[data-pane]')].map(el=>[el.dataset.pane,el]));
  panels.facts.append(detail.querySelector('.callFacts'));
  detail.append(body);
  const copy=get('.detailCopy'),key=get('.shortId');
  key.textContent='#'+id.slice(0,8);
  const feed=get('.detailFeed');
  const stream=progressStream(feed,get('.toLatest'));
  const resetCopy=copyControl(copy,copy.querySelector('span'),()=>panels[detail.dataset.pane]);
  let row,revision=0,expiry,mounted=false,waitingForReply=false;
  const visible=()=>mounted&&!document.hidden&&detail.open&&detail.isConnected&&!detail.closest('.session:not([open])')&&!detail.closest('[hidden]');
  function clearText() {
    revision++;
    waitingForReply=false;
    clearTimeout(expiry);
    resetCopy();
    copy.hidden=true;
    panels.answer.textContent=panels.instruction.textContent='';
  }
  function progress(data) {
    const summary=get('.detailSummary');
    summary.hidden=row.status==='queued';
    if(row.status==='queued') return stream(row,queueHint(row.queueReason));
    const state=replyStatus(row)||row.status;
    const hint={completed:'任务已完成。',failed:'执行失败。',cancelled:'任务已取消。',blocked:'任务受阻。',timeout:'任务已超时。',interrupted:'任务中断。'}[state]||state;
    stream({...row,feed:data?.feed},hint);
    const tokens=row.tokens?row.tokens.input+row.tokens.output:row.total;
    const meta=inTask?[row.lastEventAt?'最近活动 '+clockTime(row.lastEventAt):clockTime(row.start)+' 开始']:[row.model,row.effort?.toUpperCase()];
    summary.textContent=[...meta,routeLabel(row),
      tokens!=null?tokens.toLocaleString('en-US')+' Token':''].filter(Boolean).join(' · ');
  }
  function replyHint() {
    if(row.status==='queued') return '任务正在排队，回传后可点击「结果」查看。';
    if(row.status==='running'&&row.replyAt==null) return '任务仍在执行，回传后可点击「结果」查看。';
    return (row.replyAt!=null?'回复已回传':'任务已结束')+'，点击「结果」查看。';
  }
  async function render(name,clicked) {
    clearText();
    detail.dataset.pane=name;
    const turn=revision;
    const current=()=>turn===revision&&visible();
    const privateTab=name==='answer'||name==='instruction';
    key.hidden=privateTab;
    if(name!=='steps') clearTimeline(panels.steps);
    if(name==='steps') {
      if(row.status==='queued'||row.hasTimeline) await showTrace(detail,row);
      else panels.steps.textContent='此调用没有记录时间线。';
      return;
    }
    if(name==='facts') return;
    if(name==='progress') {
      if(row.status==='queued') return progress();
      // Keep the existing feed and scroll position while the next snapshot loads.
      if(!feed.childElementCount||get('.detailSummary').hidden) progress();
      const data=await read(name,id).catch(()=>null);
      if(current()) progress(data);
      return;
    }
    const target=panels[name];
    target.classList.add('help');
    if(!clicked||!visible()) {
      target.textContent='请再次点击页签查看原文。';
      return;
    }
    if(name==='answer'&&(row.status==='queued'||row.status==='running'&&row.replyAt==null)) {
      waitingForReply=true;
      target.textContent=replyHint();
      return;
    }
    target.textContent='正在读取…';
    try {
      const data=await read(name,id);
      if(!current()) return;
      if(typeof data?.text!=='string'||(data.expires!=null&&data.expires<=Date.now())) {
        target.textContent='未找到可读取的原文。请检查项目权限、记录有效期，或查看原会话。';
        return;
      }
      if(!data.text) {
        target.textContent=name==='answer'?'CLI 返回了空回复。':'此调用的指令为空。';
        return;
      }
      target.classList.remove('help');
      target.textContent=data.text;
      copy.hidden=false;
      if(data.expires!=null) expiry=setTimeout(()=>{
        clearText();
        target.classList.add('help');
        target.textContent='记录已过期。';
      },data.expires-Date.now());
    } catch {
      if(current()) target.textContent='暂时无法读取，请重新点击页签。';
    }
  }
  // The active task and its session history can be expanded simultaneously.
  const select=taskTabs(get('.switch'),panels,render,{prefix:detail.dataset.key+'-'});
  return {
    open(value) {
      row=value;
      if(mounted) return;
      mounted=true;
      select(detail.dataset.pane||'progress');
    },
    update(value) {
      if(row===value) return;
      row=value;
      if(!visible()) return;
      if(waitingForReply) panels.answer.textContent=replyHint();
      if(['progress','steps'].includes(detail.dataset.pane)) select(detail.dataset.pane);
    },
    close() {
      mounted=false;
      clearText();
      clearTimeline(panels.steps);
      feed.replaceChildren();
      if(['answer','instruction'].includes(detail.dataset.pane)) detail.dataset.pane='progress';
    }
  };
}
