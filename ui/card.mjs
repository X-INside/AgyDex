import {appearance} from './appearance.mjs';
import {App} from '@modelcontextprotocol/ext-apps';
import {version} from '../plugin.json';
import {clearTimeline,commandSummary,displayTimeline,replyStatus} from './timeline.mjs';
import {taskStatus,queueHint,queueLabels,routeLabel} from './outcome.mjs';
import {healthSummary} from './progress.mjs';
import {taskTabs,copyControl,progressStream} from './task-detail.mjs';

const app=new App({name:'AgyDex Card',version},{});
const $=id=>document.getElementById(id);
const set=(id,text)=>{if($(id).textContent!==text) $(id).textContent=text;};
const labels={prepared:'等待启动',queued:'排队中',starting:'启动中',running:'执行中',completed:'已完成',
  blocked:'任务受阻',failed:'执行失败',cancelled:'已取消',interrupted:'已中断',expired:'未启动',timeout:'已超时'};
const activities={command_execution:'运行命令',file_change:'修改文件',mcp_tool_call:'调用工具',
  web_search:'搜索网页',starting:'启动中',finishing:'收尾中'};
const active=s=>['prepared','starting','queued','running'].includes(s);
const timed=s=>s==='queued'||s==='running';
const stateLabel=row=>replyStatus(row)||(row.status==='queued'&&queueLabels[row.queueReason])||
  (row.status==='running'&&activities[row.activity])||labels[row.status]||'连接中';
const pad=n=>String(n).padStart(2,'0');
function duration(ms) {
  const s=Math.max(0,Math.floor(ms/1000));
  return (s>=3600?pad(Math.floor(s/3600))+':':'')+pad(Math.floor(s/60)%60)+':'+pad(s%60);
}
let state={},view,resultKey,expanded=false,tab='progress',generation=0,scheduled,clock;
const resetCopy=copyControl($('copy'),$('copied'),()=>$(tab));
const resetReply=copyControl($('copyReply'),$('copyReply'),()=>$('answer'));
let receipt={};
const logTab=()=>tab==='steps'||tab==='progress';
// The conversation controls the frame width. Keep the header on one line
// even in a narrow tool slot and expose any clipped text in the details.
function fit(){
  const title=$('title');
  const clipped=title.scrollWidth>title.clientWidth;
  $('summary').hidden=!expanded||!clipped;
  set('summary',clipped?title.textContent:'');
  $('toggle').title=['AgyDex',title.textContent,$('state').textContent,
    state.model,state.effort,state.plan?$('ratio').textContent:''].filter(Boolean).join(' · ');
  $('facts').hidden=!expanded||!logTab();
  if($('facts').hidden) return;
  const narrow=!$('model').getClientRects().length;
  const n=state.tokens?state.tokens.input+state.tokens.output:state.total;
  const facts=[!$('task').getClientRects().length?$('task').textContent:'',narrow?state.model:'',narrow?state.effort?.toUpperCase():'',
    routeLabel(state),!$('ratio').getClientRects().length&&state.plan?$('ratio').textContent:'',
    state.commands||state.status!=='running'?commandSummary(state):'',
    n!=null?n.toLocaleString('en-US')+' tokens':''].filter(Boolean);
  set('facts',facts.join(' · '));
  $('facts').hidden=!facts.length;
}
const sizing=new ResizeObserver(fit);
sizing.observe($('toggle'));
sizing.observe($('title'));
function tick(){
  if(state.start!=null){
    const end=state.replyAt??state.end??(state.status==='running'?Date.now():state.lastEventAt);
    set('elapsed',end==null?'':duration(end-state.start));
  } else set('elapsed',state.status==='queued'&&state.queuedAt!=null?duration(Date.now()-state.queuedAt):'');
  if(expanded&&logTab()) for(const e of document.querySelectorAll('#'+tab+' [data-since]'))
    e.textContent=duration(Date.now()-Number(e.dataset.since));
  if(expanded&&tab==='progress'&&state.status==='running') {
    const pulse=healthSummary(state,Date.now(),duration,!$('warning').hidden);
    $('health').dataset.tone=pulse.tone;
    set('process',pulse.process);
    set('freshness',pulse.freshness);
    $('health').title='检查本机 CLI 进程是否仍在运行。长命令和远程任务可能长时间没有新事件。';
  }
}
// The reply stays in this card even when the host groups chat updates.
// Share one text node with the Result tab, without changing the selected tab.
function syncDelivery() {
  const focused=expanded&&tab==='answer';
  $('delivery').hidden=!receipt.loaded&&!focused;
  $('replyBar').hidden=focused;
  $('copyReply').hidden=$('answer').dataset.help!=='false';
  if(focused) $('copy').hidden=$('copyReply').hidden;
}
function showAnswer(text,help=true) {
  set('answer',text);
  $('answer').dataset.help=String(help);
  syncDelivery();
}
// Only use the host-provided capability for this mount. The status update
// may arrive just before the server puts the reply in its memory cache.
async function loadAnswer(attempt=0) {
  if(receipt.loading||receipt.loaded) return;
  if(!state.status||active(state.status)&&state.replyAt==null) return showAnswer('任务回传后，回复会显示在这里。');
  if(state.replyAt==null&&['expired','cancelled','interrupted'].includes(state.status)) return showAnswer('任务没有回传回复。');
  const missing='此回复已过期或当前卡片无法读取，请查看原会话中的工具结果。';
  if(!view||!resultKey) return showAnswer(missing);
  const target=receipt;
  clearTimeout(target.retry);
  target.loading=true;
  showAnswer('正在读取本项回复…');
  let error=missing;
  try {
    const response=await app.callServerTool({name:'codex_card_result',arguments:{view,key:resultKey}});
    if(target!==receipt) return;
    const answer=response.structuredContent?.answer;
    if(!response.isError&&typeof answer==='string') {
      target.loaded=true;
      return showAnswer(answer||'CLI 返回了空回复。',!answer);
    }
  } catch {
    if(target!==receipt) return;
    error='暂时无法读取回复，请重新打开结果。';
  } finally {target.loading=false;}
  if(attempt<2) target.retry=setTimeout(()=>loadAnswer(attempt+1),attempt?1200:300);
  else showAnswer(error);
}
const renderProgress=progressStream($('feed'),$('latest'));
function detail(){
  fit();
  syncDelivery();
  if(!expanded||tab!=='steps') clearTimeline($('trace'));
  if(!expanded) return;
  if(tab==='answer') return void loadAnswer();
  if(!logTab()) return;
  const hint=({
    prepared:'已准备好任务，等待主模型发起后台调用。',
    queued:queueHint(state.queueReason),
    starting:'正在检查项目和运行设置。',expired:'任务未启动或记录已不可用。',
    failed:'任务未能启动，错误详情见会话中的工具回复。',
    completed:'任务已完成。',
    blocked:'任务已停止，原因和待决策事项见「结果」。',
    cancelled:'任务已取消。',interrupted:'任务已中断。',
  })[state.status]??'该次调用没有可显示的阶段记录。';
  if(tab==='progress') {
    $('health').hidden=state.status!=='running';
    renderProgress(state,hint);
    tick();
  } else if(state.timeline?.stages?.length||state.status==='queued') {
    void displayTimeline($('trace'),state,labels[state.status],duration,()=>app.callServerTool({
      name:'codex_card_progress',arguments:{view,timeline:true}
    }));
  } else {
    clearTimeline($('trace'));
    set('trace',hint);
  }
}
function render(input) {
  const row={...input,status:taskStatus(input.status)};
  state=row;
  $('card').dataset.state=row.status==='running'&&row.replyAt!=null?'completed':row.status;
  set('state',stateLabel(row));
  set('model',row.model||'Codex CLI');
  $('effort').hidden=!row.effort;
  set('effort',row.effort||'');
  $('plan').hidden=!row.plan;
  if(row.plan) {
    const {done,total}=row.plan;
    set('ratio',done+' / '+total+' 步');
    $('fill').style.width=(done/total*100)+'%';
  }
  clearInterval(clock);
  if(timed(row.status)&&!document.hidden) clock=setInterval(tick,1000);
  // Historical rows have no revision. Skip automatic reads beyond the
  // server's ten-minute retention window when the host replays an old chat.
  const recent=row.revision!=null||Date.now()-(row.replyAt??row.end)<10*60_000;
  if(recent&&!receipt.requested&&resultKey&&(row.replyAt!=null||!active(row.status))) {
    receipt.requested=true;
    void loadAnswer();
  }
  tick();detail();
}
const tabs=taskTabs(document.querySelector('.switch'),{
  progress:$('progress'),steps:$('steps'),answer:$('answer'),instruction:$('instruction')
},next=>{
  tab=next;
  resetCopy();
  $('task').hidden=!logTab();
  $('copy').hidden=logTab()||tab==='answer'&&$('answer').dataset.help!=='false';
  detail();
},{externalAnswer:true});
tabs('progress');
$('toggle').onclick=()=>{
  expanded=!expanded;
  $('toggle').setAttribute('aria-expanded',String(expanded));
  set('action',expanded?'收起详情':'查看详情');
  $('details').hidden=!expanded;
  detail();
};
function warning(text=''){
  set('warning',text);
  $('warning').hidden=!text;
  $('plan').hidden=!!text||!state.plan;
  if(text) set('state','连接异常');
  else set('state',stateLabel(state));
  fit();
}
// A view can disappear and remount without cancelling its background tool.
async function listen(turn) {
  if(!view||document.hidden||turn!==generation) return;
  try {
    const response=await app.callServerTool({name:'codex_card_progress',arguments:{view,since:state.revision,details:true}});
    if(turn!==generation) return;
    const next=response.structuredContent;
    if(response.isError||!next?.status) throw Error();
    warning();
    if(next.revision!==state.revision||next.revision===undefined) render(next);
    else {state.health=next.health;tick();}
    if(active(next.status)) scheduled=setTimeout(()=>listen(turn),next.revision===undefined?1500:100);
  } catch {
    if(turn!==generation) return;
    warning('进度连接暂时中断，正在重新连接。');
    scheduled=setTimeout(()=>listen(turn),3500);
  }
}
function resume(){
  clearTimeout(scheduled);clearInterval(clock);
  if(document.hidden) clearTimeline($('trace'));
  else if(expanded&&tab==='steps') detail();
  const turn=++generation;
  if(document.hidden||!view||state.status&&!active(state.status)) return;
  if(timed(state.status)) clock=setInterval(tick,1000);
  state.revision=undefined;
  tick();
  void listen(turn);
}
document.addEventListener('visibilitychange',resume);
app.ontoolinput=({arguments:args})=>{
  if(!args) return;
  set('title',args.title?.trim()||'Codex 任务');
  set('instruction',args.prompt??'');
  fit();
};
app.ontoolresult=result=>{
  generation++;clearTimeout(scheduled);
  clearTimeout(receipt.retry);
  resetReply();
  receipt={};
  view=resultKey=undefined;
  state={};
  showAnswer('');
  set('replyId','');
  set('task','');
  $('feed').replaceChildren();
  clearTimeline($('trace'));
  tabs('progress');
  if(result.isError||!result.structuredContent?.view) {
    render({status:'failed'});
    warning('无法打开任务，请检查会话中的工具回复。');
    return;
  }
  const data=result.structuredContent;
  view=data.view;
  resultKey=result._meta?.resultKey;
  set('task','#'+(data.callId||data.card).slice(0,8));
  set('replyId',$('task').textContent);
  render({status:'prepared'});
  resume();
};
app.ontoolcancelled=()=>{
  generation++;clearTimeout(scheduled);render({status:'cancelled'});
};
const {theme}=appearance();
theme();
app.onhostcontextchanged=theme;
app.connect().then(()=>theme(app.getHostContext())).catch(()=>warning('卡片连接失败，请重新打开会话。'));
