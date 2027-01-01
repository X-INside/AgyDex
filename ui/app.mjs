import {historyDetail} from './history-detail.mjs';
import {appearance} from './appearance.mjs';
import {App} from '@modelcontextprotocol/ext-apps';
import {version} from '../plugin.json';
import {dashboardTools} from '../src/dashboard-tools.mjs';
import {groupSessions,sessionName,sessionKey,sourceLabel,callerName,callerSource,mergeHistory,activityOnly} from './sessions.mjs';
import {clockTime,commandSummary,reminders,displayTimeline,replyStatus} from './timeline.mjs';
import {trendBuckets} from './trend.mjs';
import {tokenAmount} from './token-count.mjs';
import {token,uncached,summarize} from './usage-analysis.mjs';
import {usageView} from './usage-view.mjs';
import {taskStatus,queueLabels,routeLabel} from './outcome.mjs';
import {replaceDashboard} from './reload.mjs';

const handoff=document.currentScript?.agydex;
if(handoff&&handoff.version!==version) throw Error('Dashboard version mismatch');
const app=handoff?.app??new App({name:'AgyDex',version},{});
const lifetime=handoff?.lifetime??new AbortController();
const {signal}=lifetime;
// An old request can finish after a swap. Keep its writes in its own tree.
const root=document.getElementById('dashboard');
const $=id=>root.querySelector('#'+id);
const put=(id,text)=>$(id).textContent=text;
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const number=n=>n==null?'—':n.toLocaleString('en-US',{maximumFractionDigits:6});
const pad=n=>String(n).padStart(2,'0');
function date(t,time=true) {
  const d=new Date(t);
  return (d.getMonth()+1)+'/'+pad(d.getDate())+(time?' '+pad(d.getHours())+':'+pad(d.getMinutes()):'');
}
function duration(t) {
  if(t==null) return '—';
  const s=Math.max(0,Math.round(t/1000));
  if(!s && t>0) return '<1 秒';
  if(s<60) return s+' 秒';
  if(s<3600) return Math.floor(s/60)+' 分 '+s%60+' 秒';
  return Math.floor(s/3600)+' 时 '+Math.floor(s/60)%60+' 分';
}
const statuses={completed:'已完成',running:'执行中',blocked:'任务受阻',failed:'失败',cancelled:'已取消',timeout:'超时',interrupted:'中断'};
const reasons={max_locked:'已锁定 max',possible_continuation:'可能是先前任务的延续',unverified_context:'缺少可验证的会话信息',independence_unconfirmed:'无法确认是独立任务',confirmed_independent:'已确认独立任务',verified_session:'按主会话识别',fixed_effort:'用户固定档位',per_call:'本次独立选择'};
const activities={starting:'正在启动',working:'执行中',command_execution:'运行命令',file_change:'修改文件',mcp_tool_call:'调用工具',web_search:'搜索网页',finishing:'正在收尾'};
const measures={tokens:token,input:r=>r.tokens?.input??null,output:r=>r.tokens?.output??null,uncached};
function sum(rows,fn) {
  const values=rows.map(fn).filter(n=>n!=null);
  return values.length?values.reduce((a,b)=>a+b,0):null;
}
let rows=[],queue=[],days=7,tab='tasks',page=0,policy,loaded=false;
const periods={tasks:7,usage:7};
const projects={tasks:'',usage:''};
let grouped=false;
const icon=id=>'<svg aria-hidden="true"><use href="#'+id+'"/></svg>';
let expandOnce='';
const ordinals=new Map(),counts=new Map(),liveRows=new Map(),traces=new Map();
function callLabel(r) {
  return r.session?'第 '+ordinals.get(r.id)+' 次调用':'调用 #'+r.id.slice(0,8);
}

let offer,updating=false,activeVersion=version,releaseTag='';
function showVersion(current){
  if(activeVersion!==current&&offer){
    offer=null;
    updateMessage('busy','本机版本已变更','请重新检查更新。');
  }
  activeVersion=current;
  put('policyVersion','v'+current);
  put('updateVersion','v'+current);
}
function updateMessage(state,title,message=''){
  $('updateResult').hidden=false;
  $('updateResult').dataset.state=state;
  put('updateTitle',title);
  put('updateMessage',message);
  $('updateMessage').hidden=!message;
  $('installUpdate').hidden=state!=='available';
  $('retryDashboard').hidden=state!=='retry';
}
async function reloadDashboard(target) {
  $('checkUpdate').disabled=true;
  updateMessage('busy','已更新至 v'+target,'正在加载新版界面…');
  try {
    // A separate call after installation is routed to the newly active runtime.
    // Do not race a save or drop an open alias editor while fetching the bundle.
    let reply,revision;
    do {
      while(busy||$('aliasDialog').open) await new Promise(resolve=>setTimeout(resolve,100));
      revision=saved?.revision;
      reply=await app.callServerTool({name:dashboardTools.stats,arguments:{view:'dashboard'}},{timeout:15000});
    } while(busy||$('aliasDialog').open||saved?.revision!==revision);
    const editor=reply.structuredContent;
    if(reply.isError||editor?.version!==target||!editor.settings||!reply._meta?.dashboardHtml||
      (reply._meta.agydexRuntime&&reply._meta.agydexRuntime.version!==target)) throw Error('Dashboard unavailable');
    const changes={};
    if(saved) for(const key of Object.values(sections).flat()) {
      if(valueOf(key)!==saved[key]) changes[key]=valueOf(key);
    }
    replaceDashboard(reply._meta.dashboardHtml,{app,version:target,tab,editor,changes,revision});
    lifetime.abort();
  } catch {
    $('checkUpdate').disabled=false;
    updateMessage('retry','已更新至 v'+target,'新任务已使用新版。界面加载失败，请重试。');
    $('retryDashboard').onclick=()=>reloadDashboard(target);
  }
}
async function pluginUpdate(install){
  if(updating||install&&!offer)return;
  const args=install?{action:'install',ticket:offer}:{action:'check'};
  updating=true;
  offer=null;
  $('checkUpdate').disabled=true;
  $('releaseUrl').hidden=true;
  updateMessage('busy',install?'正在下载、校验并启动新版…':'正在检查 GitHub 正式版…');
  try{
    const reply=await app.callServerTool({name:dashboardTools.update,arguments:args},{timeout:65000});
    const data=reply.structuredContent;
    if(reply.isError||!data)throw Error();
    if(data.error)return updateMessage('error',install?'未能完成热更新':'检查更新失败',data.error);
    showVersion(data.current);
    if(data.installed||(data.current===data.latest&&data.current>version)){
      policy=null;
      return await reloadDashboard(data.current);
    }
    releaseTag=data.latest;
    if(data.current===data.latest)return updateMessage('done','已是最新正式版');
    if(data.current>data.latest)return updateMessage('done','本机版本较新','GitHub 最新正式版为 v'+data.latest+'，将保留本机版本。');
    offer=reply._meta?.ticket;
    if(!offer)throw Error();
    updateMessage('available','发现新版 v'+data.latest+' · '+(data.size/1048576).toFixed(1)+' MB',
      '确认后下载并校验官方发布包。正在运行和排队的任务将继续使用原版本。');
  }catch{
    updateMessage('error',install?'未能确认更新结果':'无法检查更新','请刷新面板确认本机版本，或在 GitHub 查看发布说明。');
  }finally{
    updating=false;
    $('checkUpdate').disabled=false;
  }
}
showVersion(version);
$('checkUpdate').onclick=()=>pluginUpdate(false);
$('installUpdate').onclick=()=>pluginUpdate(true);
$('releaseLink').onclick=async()=>{
  const url='https://github.com/X-INside/AgyDex/releases/'+(/^1\.0\.\d{10}$/.test(releaseTag)?'tag/v'+releaseTag:'latest');
  try {
    if(!(await app.openLink({url},{timeout:4000})).isError)return;
  }catch{ /* Hosts without external link support can still copy the URL. */ }
  put('releaseUrl',url);
  $('releaseUrl').hidden=false;
};
function cutoff() {
  if(!days) return 0;
  const d=new Date();
  return new Date(d.getFullYear(),d.getMonth(),d.getDate()-days+1).getTime();
}
function setQuota(open) {
  $('quota').setAttribute('aria-expanded',String(open));
  $('account').hidden=!open;
}
$('quota').onclick=()=>setQuota($('account').hidden);
for(const event of ['pointerdown','focusin']) root.addEventListener(event,e=>{
  if(!e.target.closest('#quota,#account')) setQuota(false);
});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&!$('account').hidden) {
    setQuota(false);
    $('quota').focus();
  }
},{signal});

function setTab(next,readEditor=true) {
  setQuota(false);
  if(tab!==next) closeDetails();
  tab=next;page=0;
  const home=tab==='tasks';
  const admin=!(tab in periods);
  if(!admin) {
    setDays(periods[tab]);
    $('project').value=projects[tab];
  }
  root.querySelectorAll('[data-tab]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.tab===tab)));
  $('preferences').setAttribute('aria-pressed',String(admin));
  $('secondary').hidden=!admin;
  for(const id of ['access','policy','settings','usage']) $(id).hidden=tab!==id;
  $('scope').hidden=admin;
  $('clearBucket').hidden=true;
  for(const id of ['records','historyTabs','sessionPicker','statusPicker']) $(id).hidden=!home;
  if(!home) {
    $('log').replaceChildren();
    $('tasks').replaceChildren();
  }
  $('active').hidden=!home||!$('tasks').childElementCount;
  root.dataset.view=tab;
  if(readEditor&&(tab==='settings'||tab==='policy')&&!editing()) loadSettings();
  if(tab==='access') readProjects();
  if(tab==='policy'&&!policy) readPolicy();
  if(!admin) local(loaded);
  else clearTimeout(poll);
  window.scrollTo(0,0);
  draw();
}

function quota(data={}) {
  const all=data.limits||[];
  const weekly=all.filter(l=>l.minutes===10080);
  const limits=weekly.length?weekly:all;
  const left=limits[0]?.left;
  const label=weekly.length?'账号周额度':'账号额度';
  $('account').querySelector('h3').textContent=weekly.length?'账号每周额度':'账号额度';
  put('quotaLabel',label+(left==null?'':'剩余'));
  $('quotaLabel').classList.toggle('weekly',!!weekly.length);
  put('remaining',left==null?'—':number(left)+'%');
  $('quota').setAttribute('aria-label',left==null?'账号额度暂不可用，查看详情':label+'剩余 '+number(left)+'%，查看详情');
  $('quota').style.setProperty('--left',(left??0)+'%');
  $('quota').classList.toggle('low',left<15);
  put('updated',limits.length&&data.updated?' · '+date(data.updated).split(' ')[1]+' 更新':'');
  if(!limits.length) {
    put('limits',data.error==='policy'?'请检查本机插件配置。':data.error==='cli'?'未找到 Codex CLI。':'暂时无法读取额度，请检查 Codex 登录和网络后刷新。');
    return;
  }
  $('limits').innerHTML=limits.map(({left,minutes:m,reset})=>{
    const label=m===10080?'每周':m===1440?'每日':m && m%60===0?m/60+' 小时':m?m+' 分钟':'当前';
    return '<div class="window'+(left<15?' low':'')+'"><div class="between"><span>'+label+'已用 '+number(100-left)+'%</span><b>剩余 '+number(left)+'%</b></div>'+
      '<progress aria-label="'+label+'剩余额度" max="100" value="'+left+'"></progress>'+
      (reset?date(reset)+' 重置':'未返回重置时间')+'</div>';
  }).join('');
}
async function refreshQuota() {
  if($('refreshQuota').disabled) return;
  $('refreshQuota').disabled=true;
  try {quota(await read('account').catch(()=>({})));} finally {$('refreshQuota').disabled=false;}
}

let bucket='';
$('clearBucket').onclick=()=>{bucket='';draw();};
function plot(records) {
  $('chart').hidden=!records.length;
  if(!records.length) {
    bucket='';
    $('clearBucket').hidden=true;
    return records;
  }
  const mode=$('measure').value;
  const data=trendBuckets(records,days,mode==='calls'?()=>1:measures[mode]);
  const max=Math.max(1,...data.map(d=>d.value||0));
  const scale=mode==='calls'?1:max>=1e8?1e8:max>=1e4?1e4:1;
  const unit=scale===1?'':scale===1e8?'亿':'万';
  const label=$('measure').selectedOptions[0].text;
  const caption=days===1?'每 4 小时':days===0&&data[0].key.length===7?'每月趋势':'每日趋势';
  const legend=caption+(unit?'（'+unit+'）':'');
  const bars=$('bars');
  const selected=data.find(d=>d.key===bucket);
  if(!selected) bucket='';
  $('clearBucket').hidden=!selected;
  if(selected) {
    put('clearBucket',bucket+' ×');
    $('clearBucket').setAttribute('aria-label','清除时段筛选 '+bucket);
  }
  const focus=bars.contains(document.activeElement)?document.activeElement.dataset.key:null;
  const dense=data.length>7;
  bars.classList.toggle('dense',dense);
  put('legend',legend);
  bars.replaceChildren(...data.map(({key,tick,value:n,missing})=>{
    const b=document.createElement('button');
    const text=key+' · '+number(n)+(missing?'（'+missing+' 次未提供）':'');
    const desc=label+' · '+text;
    b.setAttribute('aria-label',desc);
    b.dataset.key=key;
    b.title=desc;
    b.setAttribute('aria-pressed',String(key===bucket));
    b.dataset.text=text;
    if(key===bucket) put('legend',text);
    b.onfocus=b.onmouseenter=()=>put('legend',text);
    b.onblur=b.onmouseleave=()=>put('legend',bars.querySelector('[aria-pressed=true]')?.dataset.text||legend);
    b.onclick=()=>{
      bucket=bucket===key?'':key;
      draw();
    };
    const value=n==null?'—':!n?'':n/scale<0.01?'&lt;0.01':String(Number((n/scale).toFixed(n/scale<100?2:0)));
    b.innerHTML='<span class="well"><span class="bar" style="height:'+(n?Math.max(3,n/max*96):0)+'%"><span>'+value+'</span></span></span>'+
      (dense?'':'<span class="tick">'+tick+'</span>');
    return b;
  }));
  if(dense) {
    const axis=document.createElement('div');
    axis.className='axis';
    for(let i=0;i<=4;i++) {
      const index=Math.round(i*(data.length-1)/4);
      const label=document.createElement('span');
      label.textContent=data[index].tick;
      label.style.left=(index+.5)/data.length*100+'%';
      axis.append(label);
    }
    bars.append(axis);
  }
  if(focus) [...bars.children].find(b=>b.dataset.key===focus)?.focus({preventScroll:true});
  return selected?.rows??records;
}

function elapsed(ms) {
  if(ms==null) return '—';
  const s=Math.max(0,Math.floor(ms/1000));
  return (s>=3600?Math.floor(s/3600)+':':'')+pad(Math.floor(s/60)%60)+':'+pad(s%60);
}
function clocks() {
  const now=Date.now();
  for(const el of root.querySelectorAll('[data-since]')) {
    const ms=now-Number(el.dataset.since);
    el.textContent=el.hasAttribute('data-compact')?elapsed(ms):duration(ms);
  }
  for(const el of root.querySelectorAll('[data-alert]')) {
    const row=liveRows.get(el.dataset.alert);
    const text=row?reminders(row,saved,now).join(' · '):'';
    if(el.textContent!==text) el.textContent=text;
    el.hidden=!text;
  }
}
function alertLine(r) {
  return '<p hidden class="reminder" role="status" data-alert="'+r.id+'"></p>';
}
function activityTime(r) {
  if(!r.hasTimeline) return '';
  return r.lastEventAt?'最近活动 '+clockTime(r.lastEventAt):'等待首个事件';
}
function taskHeader(r,duplicateName) {
  const queued=r.status==='queued',running=r.status==='running';
  const start=queued?r.queuedAt:r.start;
  const name=callerName(r);
  const state=queued?queueLabels[r.queueReason]||'排队中':replyStatus(r)||statuses[r.status];
  const time=queued||running?'<time data-since="'+start+'" data-compact></time>':
    '<time>'+elapsed(r.end==null?null:r.end-start)+'</time>';
  const identify=duplicateName||!(r.alias||r.title||r.displayName);
  const meta=queued?[r.project,clockTime(start)+' 加入队列',identify?'#'+r.id.slice(0,8):'']:
    [r.project,r.model,r.effort?.toUpperCase(),counts.get(r.session)>1?callLabel(r):''];
  const plan=running&&r.plan?'<progress aria-label="计划步骤" value="'+r.plan.done+'" max="'+r.plan.total+'"></progress>'+
    '<span>'+r.plan.done+' / '+r.plan.total+'</span>':'';
  const activity=activities[r.activity]||'执行中';
  const stage=running&&activity!==state?icon('terminal')+'<span>'+esc(activity)+'</span>':'';
  return icon(queued?'waiting':'brand')+'<b>'+esc(name)+'</b>'+
    '<span class="badge">'+esc(state)+'</span>'+time+icon('down')+
    '<span class="taskMeta">'+esc(meta.filter(Boolean).join(' · '))+'</span>'+
    (stage||plan?'<span class="taskStats">'+stage+plan+'</span>':'');
}
function drawTasks() {
  // Keep the mounted card through polling and queue changes. An open task
  // that finishes stays readable until the user collapses it or leaves Tasks.
  const list=$('tasks');
  const existing=new Map([...list.children].map(el=>[el.dataset.id,el]));
  const visible=rows.filter(r=>r.status==='running'||existing.get(r.id)?.querySelector('[data-call][open]'));
  const shown=new Set(visible.map(r=>r.id));
  const items=[...visible,...queue.filter(r=>!shown.has(r.id))];
  const names=new Set(),duplicates=new Set();
  for(const r of items) {
    const name=callerName(r);
    if(names.has(name)) duplicates.add(name);
    names.add(name);
  }
  $('active').hidden=!items.length;
  const next=items.map(r=>{
    let task=existing.get(r.id);
    if(!task) {
      task=document.createElement('div');
      task.className='task';
      task.dataset.id=r.id;
      task.innerHTML='<details><summary></summary><div class="callFacts"></div></details>'+alertLine(r);
      const detail=task.firstElementChild;
      detail.dataset.call=r.id;
      detail.dataset.key='task-'+r.id;
    } else existing.delete(r.id);
    const detail=task.firstElementChild;
    task.classList.toggle('queued',r.status==='queued');
    task.dataset.status=r.status;
    detail.querySelector('summary').innerHTML=taskHeader(r,duplicates.has(callerName(r)));
    task.querySelector('.callFacts').innerHTML=callFacts(r,true);
    controllers.get(detail)?.update(r);
    return task;
  });
  for(const task of existing.values()) {
    closeDetails(task);
    task.remove();
  }
  next.forEach((task,i)=>{
    const before=list.children[i]??null;
    if(before===task) return;
    // Promotion can move a focused Prompt above other tasks.
    if(task.isConnected&&list.moveBefore) list.moveBefore(task,before);
    else {
      const focused=task.contains(document.activeElement)?document.activeElement:null;
      list.insertBefore(task,before);
      focused?.focus({preventScroll:true});
    }
  });
  clocks();
  return shown;
}
function draw() {
  if(!(tab in periods)) return;
  const from=cutoff();
  const project=$('project').value;
  const session=tab==='tasks'?$('session').value:'';
  const selected=rows.filter(r=>r.start>=from&&(!project||r.project===project)&&
    (!session||(session==='unknown'?!r.session:sessionKey(r)===session)));
  if(tab==='usage') return drawTotals(selected);
  drawLog(selected,drawTasks());
  clocks();
}
function putTokenAmount(id,count) {
  const el=$(id);
  const {value,unit}=tokenAmount(count);
  el.textContent=id==='tokens'||!unit?value:value+' '+unit;
  if(id==='tokens') put('unit',(unit?unit+' ':'')+'Token');
  el.title=count==null?'':number(count)+' Token';
}
const drawAnalysis=usageView({$,put,number,esc,date,icon,selectProject:value=>{
  $('project').value=projects.usage=value;
  draw();
}});
function drawTotals(records) {
  const selected=plot(records);
  const stats=summarize(selected);
  const {calls:n,measured,split,total,input,output,elapsed}=stats;
  putTokenAmount('tokens',total);
  put('coverage',!loaded?'正在读取…':!n?'暂无记录':measured+' / '+n+' 次有用量');
  put('usageDetails','总计 '+number(total)+' Token　输入 '+number(input)+'（含缓存）　输出 '+number(output)+
    '\n'+split+' 次有明细 · '+(measured-split)+' 次仅总数 · '+(n-measured)+' 次未返回用量');
  put('calls',loaded?number(n)+' 次':'—');
  putTokenAmount('input',input);
  putTokenAmount('output',output);
  put('duration',duration(elapsed));
  drawAnalysis(selected,stats,{project:$('project').value,days,bucket});
}
const cells=values=>values.map(v=>'<span>'+esc(v)+'</span>').join('');
function diagnostics(r,inTask=false) {
  const issue=r.commandStats?.failed||r.commandStats?.unknown;
  return '<div class="callStats'+(issue?' nonzero':'')+'">'+cells([
    commandSummary(r),r.queuedAt!=null?'排队 '+duration(r.start-r.queuedAt):'',activityTime(r)].filter(Boolean))+'</div>'+
    (r.status==='running'&&!inTask?alertLine(r):'');
}
// Summarize only observed milestones. Older runs may have no reply timestamp
// and truncated traces do not necessarily contain the first execution event.
function milestones(row,trace) {
  const first=!trace.omitted&&trace.stages.find(stage=>!stage.endOnly&&!['starting','finishing'].includes(stage.kind));
  const items=[['任务启动',row.start,'']];
  if(first) items.push(['Codex 执行',first.at,'']);
  if(row.replyAt!=null) items.push(['回复已回传',row.replyAt,'']);
  if(row.end!=null) items.push([replyStatus(row)||'进程结束',row.end,replyStatus(row)?'warn':'']);
  if(items.length<2) return '';
  return '<ol class="milestones">'+items.map(([label,at,cls])=>
    '<li class="'+cls+'"><span>'+label+'</span><time>'+clockTime(at)+'</time></li>').join('')+'</ol>';
}
async function showTrace(detail,r) {
  if(!detail.open) return;
  const target=detail.querySelector('.timeline');
  if(!target) return;
  const id=detail.dataset.call;
  const queued=r.status==='queued';
  try {
    let trace=queued?{stages:[]}:r.timeline;
    if(!trace) {
      if(!traces.has(id)) {
        if(traces.size>=60) traces.delete(traces.keys().next().value);
        traces.set(id,read('timeline',{callId:id}).then(d=>d.timeline));
      }
      trace=await traces.get(id);
    }
    if(!trace) throw Error('missing');
    if(!target.isConnected||!detail.open||target.hidden) return;
    const steps=target.querySelector('.events');
    if(!steps) target.innerHTML='<div class="path"></div><div class="events"></div>';
    target.querySelector('.path').innerHTML=queued?'':milestones(r,trace);
    displayTimeline(target.querySelector('.events'),r,trace,statuses[r.status],duration);
    target.querySelector('.stepsLog').tabIndex=0;
  } catch {
    traces.delete(id);
    target.textContent='未能加载时间线，重新展开可重试。';
  }
}
const controllers=new WeakMap();
async function readDetail(view,callId) {
  const reply=await app.callServerTool({name:dashboardTools.stats,arguments:{view,callId}});
  if(reply.isError) throw Error('detail');
  return reply._meta?.callDetail;
}
function openDetail(el) {
  const id=el.dataset.call;
  const row=liveRows.get(id)??queue.find(r=>r.id===id)??rows.find(r=>r.id===id);
  if(!row||!watchHistory()||el.closest('.session:not([open]),[hidden]')) return;
  if(!controllers.has(el)) controllers.set(el,historyDetail(el,$('callDetail'),readDetail,showTrace));
  controllers.get(el).open(row);
}
function closeDetails(container=root) {
  for(const el of container.querySelectorAll('[data-call][open]')) controllers.get(el)?.close();
}
root.addEventListener('toggle',event=>{
  const el=event.target;
  if(!el.isConnected) return;
  if(el.classList.contains('session')) {
    if(!el.open) closeDetails(el);
    else for(const call of el.querySelectorAll('[data-call][open]')) openDetail(call);
    return;
  }
  if(!el.dataset.call) return;
  if(el.open) openDetail(el);
  else {
    controllers.get(el)?.close();
    if(el.closest('.task:not(.queued)')&&!liveRows.has(el.dataset.call)) draw();
  }
},true);
// Native details owns the state. Keep the action and chevron together when
// polling restores an expanded session or the user toggles it by keyboard.
function disclosure(label) {
  return '<span class="fold"><span class="whenClosed">'+label+'</span><span class="whenOpen">收起</span>'+icon('down')+'</span>';
}
function callKind(r) {
  return (r.mode==='exec'?'执行':r.mode==='edit'?'修改':'审查')+' · '+r.effort;
}
function callFacts(r,inTask=false) {
  if(r.status==='queued') return '<div class="breakdown">'+
    cells([callerSource(r)+' · '+callerName(r),r.project,'#'+r.id.slice(0,8),queueLabels[r.queueReason]||'排队中',clockTime(r.queuedAt)+' 加入队列'])+
    '<span>已等待 <time data-since="'+r.queuedAt+'">'+duration(Date.now()-r.queuedAt)+'</time></span></div>';
  const t=r.tokens;
  return '<div class="breakdown">'+cells([
    callerSource(r)+' · '+callerName(r),...(r.caller?['主会话「'+sessionName(r)+'」']:[]),
    '#'+r.id.slice(0,8),r.project,callKind(r),...(r.model?[r.model]:[]),replyStatus(r)||statuses[r.status],
    ...(inTask?[callLabel(r),clockTime(r.start)+' 开始']:[]),
    '档位 '+r.requested+' → '+r.effort,reasons[r.reason],...(r.route?[routeLabel(r)]:[]),
    ...(t?['输入 '+number(t.input),'其中缓存 '+number(t.cached),'输出 '+number(t.output),'推理 '+number(t.reasoning)]:['总 Token '+number(token(r))])])+
    '<span>耗时 '+(r.status==='running'?'<time data-since="'+r.start+'">'+duration(Date.now()-r.start)+'</time>':duration(r.end?r.end-r.start:null))+'</span>'+
    '</div><div class="diagnostics">'+diagnostics(r,inTask)+'</div>';
}
function table(items,compact) {
  const heading=compact?'':'<div class="grid heading">'+cells(['时间','项目','类型 / 档位','状态','输入 Token','输出 Token',''])+'</div>';
  return heading+items.map(r=>{
    const state=r.status;
    const status=replyStatus(r)||statuses[state];
    const t=r.tokens;
    const name=esc(callerName(r));
    const ordinal=counts.get(r.session)>1?'<small class="order">第 '+ordinals.get(r.id)+' 次</small>':'';
    const caller=compact?'<span class="caller"><b title="'+name.replaceAll('"','&quot;')+'">'+name+'</b>'+ordinal+'</span>':cells([r.project]);
    const mark=state==='completed'?icon('check'):state==='running'?'':icon('alert');
    const result='<span class="state '+state+'">'+mark+status+'</span>';
    const summary=compact?
      '<summary class="callRow"><span class="subject">'+caller+'<small>'+esc(r.project)+' · '+date(r.start)+'</small></span>'+
      result+'<time>'+elapsed(r.end?r.end-r.start:null)+'</time>':
      '<summary class="grid"><span>'+date(r.start)+ordinal+'</span>'+caller+cells([callKind(r)])+result+cells([number(t?.input),number(t?.output)]);
    return '<details data-call="'+r.id+'" data-key="call-'+r.id+'">'+summary+
      disclosure('详情')+'</summary><div class="callFacts">'+callFacts(r)+'</div></details>';
  }).join('');
}
function sessionBlock(group) {
  const first=group[0],running=group.filter(r=>r.status==='running').length;
  const projects=[...new Set(group.map(r=>r.project))].join('、');
  const secondary=first.session?[sourceLabel(first),first.session.slice(0,8)]:[];
  const label=[projects,...secondary,first.session?'首次调用 '+date(firstStarts.get(first.session)):date(first.start)+' · #'+first.id.slice(0,6)].filter(Boolean).join(' · ');
  const edit=first.session?'<button class="link" data-alias="'+first.session+'">'+(first.alias?'修改别名':'设置别名')+'</button>':'';
  return '<details class="session" data-key="group-'+sessionKey(first)+'"><summary><div><div class="sessionName"><h3>'+esc(sessionName(first))+
    '</h3>'+edit+'</div><small>'+esc(label)+'</small></div><div class="sessionStats">'+(running?'<span class="tag good">'+running+' 执行中</span>':'')+
    '<span>'+group.length+' 次调用</span><small>'+number(sum(group,token))+' Token</small></div>'+disclosure('展开')+'</summary>'+
    '<div class="sessionCalls">'+table(group,false)+'</div></details>';
}
function drawLog(selected,shown) {
  // Carry expanded rows through live updates, but not into another view.
  const layout=grouped?'grouped':'chronological';
  const preserve=$('log').dataset.layout===layout;
  $('log').dataset.layout=layout;
  $('chronological').setAttribute('aria-pressed',String(!grouped));
  $('grouped').setAttribute('aria-pressed',String(grouped));
  const filter=$('status').value;
  const matches=selected.filter(({status})=>!filter||
    (filter==='other'?!['completed','running','blocked'].includes(status):status===filter));
  // The live area spans all projects. Keep the complete conversation or
  // explicit status filter, but don't duplicate live cards in the default list.
  const calls=grouped||filter?matches:matches.filter(r=>!shown.has(r.id));
  const items=grouped?groupSessions(calls):calls;
  put('historyCount',loaded?number(matches.length)+' 次调用':'');
  $('historyCount').title=matches.length>calls.length?'其中 '+(matches.length-calls.length)+' 次已在上方显示':'';
  const size=15;
  const pages=Math.ceil(items.length/size);
  page=Math.min(page,Math.max(pages-1,0));
  $('pagination').hidden=pages<=1;
  $('prev').disabled=!page;
  $('next').disabled=page>=pages-1;
  put('page',(page+1)+' / '+pages+(grouped?' · '+items.length+' 个会话':''));
  $('log').hidden=!items.length&&matches.length>0;
  closeDetails($('log'));
  if(!items.length) {
    expandOnce='';
    $('log').innerHTML='<div class="empty"><svg viewBox="0 0 24 24"><path d="M3 4v16h18M8 15V9m5 6V5m5 10v-4"/></svg><h3>' +
      (!loaded?'正在读取记录…':rows.length?'没有匹配的记录':'还没有插件调用记录')+'</h3><small>'+
      (!loaded?'':rows.length?'试试切换日期或筛选条件。':'通过 /delegate-codex 发起任务后，明细会出现在这里。<br>连接检查不计入用量。')+'</small></div>';
    return;
  }
  const open=new Map(preserve?[...$('log').querySelectorAll('details[open]')].map(el=>[el.dataset.key,el]):[]);
  const slice=items.slice(page*size,(page+1)*size);
  const html=grouped?slice.map(sessionBlock).join(''):table(slice,true);
  $('log').innerHTML=html;
  for(const detail of $('log').querySelectorAll('details')) {
    const key=detail.dataset.key;
    if(detail.dataset.call) detail.dataset.pane=open.get(key)?.dataset.pane||'progress';
    if(open.has(key)||key==='group-'+expandOnce) detail.open=true;
  }
  expandOnce='';
}
async function read(view,extra={}) {
  const result=await app.callServerTool({name:dashboardTools.stats,arguments:{view,...extra}});
  if(result.isError||!result.structuredContent) throw Error('stats');
  const runtime=result._meta?.agydexRuntime;
  if(runtime?.version) {
    showVersion(runtime.version);
    $('policyVersion').title=runtime.previous?.length?'仍在服务旧任务或保留回复的版本：'+runtime.previous.join('、'):'当前运行版本';
  }
  if(view==='policy') return {...result.structuredContent,cliPath:result._meta?.cliPath};
  return result.structuredContent;
}
function warning(msg='') {put('warning',msg);$('warning').hidden=!msg;}
let poll,stamp='',request=0;
const firstStarts=new Map();
function watchHistory() {
  return !signal.aborted&&!document.hidden&&(tab in periods);
}
function sessionOptions() {
  const select=$('session'),previous=select.value;
  const scoped=projects.tasks?rows.filter(r=>r.project===projects.tasks):rows;
  const options=groupSessions(scoped).map(g=>g[0]).filter(r=>r.session).map(r=>
    new Option(sessionName(r)+' · '+r.project+' · '+r.session.slice(0,8),r.session));
  if(scoped.some(r=>!r.session)) options.push(new Option('未识别会话（含旧记录）','unknown'));
  select.replaceChildren(new Option('全部会话',''),...options);
  if(options.some(o=>o.value===previous)) select.value=previous;
  select.title=select.selectedOptions[0].text;
}
async function local(auto=false) {
  clearTimeout(poll);
  const seq=++request;
  try {
    const data=await read(auto&&stamp?'activity':'history',{since:auto?stamp:''});
    if(seq!==request) return;
    stamp=data.stamp;
    const incoming=(data.queue??[]).map(item=>({...item,status:'queued'}));
    const changedQueue=JSON.stringify(queue)!==JSON.stringify(incoming);
    if(changedQueue) queue=incoming;
    if(!data.rows&&!data.changes) {
      if(changedQueue&&tab==='tasks') drawTasks();
      return;
    }
    for(const row of data.rows??data.changes) row.status=taskStatus(row.status);
    const old=$('project').value;
    warning(data.skipped?'已跳过 '+data.skipped+' 条异常或重复记录，合计可能不完整。':'');
    const live=activityOnly(rows,data)&&data.changes.every(r=>replyStatus(r)===replyStatus(liveRows.get(r.id)));
    rows=mergeHistory(rows,data);
    liveRows.clear();
    for(const r of rows) if(r.status==='running') liveRows.set(r.id,r);
    if(live) {
      if(tab!=='tasks') return;
      drawTasks();
      for(const r of data.changes) {
        const detail=$('log').querySelector('[data-call="'+r.id+'"]');
        if(!detail) continue;
        detail.querySelector('.diagnostics').innerHTML=diagnostics(r);
        controllers.get(detail)?.update(r);
      }
      clocks();
      return;
    }
    loaded=true;
    if(data.rows) traces.clear();
    firstStarts.clear();
    counts.clear();ordinals.clear();
    for(let i=rows.length-1;i>=0;i--) {
      const r=rows[i];
      if(!r.session) continue;
      if(!firstStarts.has(r.session)) firstStarts.set(r.session,r.start);
      const n=(counts.get(r.session)||0)+1;
      counts.set(r.session,n);
      ordinals.set(r.id,n);
    }
    const names=[...new Set(rows.map(r=>r.project))].sort();
    $('project').replaceChildren(new Option('全部项目',''),...names.map(n=>new Option(n,n)));
    if(names.includes(old)) $('project').value=old;
    for(const view of Object.keys(projects)) if(!names.includes(projects[view])) projects[view]='';
    sessionOptions();
    draw();
  } catch {if(seq===request) {stamp='';warning('无法读取本机调用记录，正在重试。');}}
  finally {
    if(seq===request&&watchHistory()) poll=setTimeout(()=>local(true),1000);
  }
}
document.addEventListener('visibilitychange',()=>{
  if(watchHistory()) {
    for(const el of root.querySelectorAll('[data-call][open]')) openDetail(el);
    local(loaded);
  } else {
    clearTimeout(poll);
    closeDetails();
  }
},{signal});
const clockTimer=setInterval(()=>{if(watchHistory()) clocks();},1000);
signal.addEventListener('abort',()=>{closeDetails();clearTimeout(poll);clearInterval(clockTimer);request++;projectRequest++;});
let renaming;
$('log').onclick=event=>{
  const button=event.target.closest('[data-alias]');
  if(!button) return;
  event.preventDefault();
  renaming=rows.find(r=>r.session===button.dataset.alias);
  if(!renaming) return;
  put('aliasSource',[renaming.title||renaming.displayName,sourceLabel(renaming),renaming.session.slice(0,8)].filter(Boolean).join(' · '));
  $('aliasName').value=renaming.alias||'';
  put('aliasError','');
  $('aliasDialog').showModal();
  $('aliasName').select();
};
$('aliasCancel').onclick=()=>$('aliasDialog').close();
$('aliasDialog').oncancel=event=>{if($('aliasSave').disabled) event.preventDefault();};
$('aliasForm').onsubmit=async event=>{
  event.preventDefault();
  if(!renaming||$('aliasSave').disabled) return;
  const {session,alias:previous=''}=renaming;
  const alias=$('aliasName').value.trim();
  if(alias===previous) return $('aliasDialog').close();
  $('aliasSave').disabled=$('aliasCancel').disabled=$('aliasName').disabled=true;
  try {
    const r=await app.callServerTool({name:dashboardTools.alias,arguments:{session,alias,previous}});
    if(r.structuredContent?.error) return put('aliasError',r.structuredContent.error);
    if(r.isError||r.structuredContent?.alias!==alias) throw Error();
    $('aliasDialog').close();
    await local(true);
  } catch {put('aliasError','保存失败，请刷新后重试。');}
  finally {$('aliasSave').disabled=$('aliasCancel').disabled=$('aliasName').disabled=false;}
};
let projectRequest=0;
function feedback(msg,error=false) {
  put('feedback',msg);
  $('feedback').dataset.error=String(error);
}
function displayProjects(list) {
  put('enabledCount',list.filter(p=>p.enabled).length+' / '+list.length+' 已开启');
  $('projectList').replaceChildren(...list.map(p=>{
    const row=document.createElement('div');
    row.className='projectRow';
    row.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path stroke-linejoin="round" d="M2 6q0-2 2-2h5l3 3h8q2 0 2 2v9q0 2-2 2H4q-2 0-2-2zM2 10h20"/></svg><div><h3></h3><small></small></div><button role="switch"></button>';
    row.querySelector('h3').textContent=p.name;
    row.querySelector('small').textContent=p.roots.join('\n');
    const b=row.querySelector('button');
    b.setAttribute('aria-checked',String(p.enabled));
    b.setAttribute('aria-label',p.name+' 允许调用 Codex CLI');
    b.textContent=p.enabled?'已开启':'已关闭';
    b.onclick=async()=>{
      const seq=++projectRequest;
      $('projectList').querySelectorAll('button').forEach(btn=>btn.disabled=true);
      feedback('正在保存…');
      try {
        const r=await app.callServerTool({name:dashboardTools.switch,arguments:{id:p.id,revision:p.revision,enabled:!p.enabled}});
        if(seq!==projectRequest) return;
        const updated=r.structuredContent?.projects;
        if(r.isError || !updated?.some(q=>q.id===p.id && q.enabled!==p.enabled)) throw Error();
        displayProjects(updated);
        feedback(p.name+(p.enabled?' 已关闭，新任务将被拦截。':' 已开启，可在该项目中调用 Codex CLI。'));
        $('projectList').querySelectorAll('button')[updated.findIndex(q=>q.id===p.id)]?.focus();
      } catch {
        if(seq===projectRequest) await readProjects('未确认保存成功，已重新读取项目设置。');
      }
    };
    return row;
  }));
  if(!list.length) $('projectList').innerHTML='<div class="empty">请在 Antigravity 中打开本地项目，然后刷新。</div>';
}
async function readProjects(error='') {
  const seq=++projectRequest;
  feedback('正在读取 Antigravity 项目…');
  put('projectList','');
  put('enabledCount','');
  try {
    const data=await read('projects');
    if(seq!==projectRequest) return;
    displayProjects(data.projects);
    feedback(error||'开关自动保存，仅对该项目生效。',!!error);
  } catch {if(seq===projectRequest) feedback('无法读取本地项目，请刷新重试。',true);}
}
let saved,defaults,models,busy=false;
const sections={settings:['description','promptPrefix','prefixMode','command','followTheme','theme','idleMinutes','longMinutes'],policy:['model','effortMode','identityMode','threadMode','maxConcurrent']};
$('maxConcurrent').replaceChildren(...Array.from({length:16},(_,i)=>new Option((i+1)+' 项'+(i===2?'（默认）':''),i+1)));
const valueOf=id=>{
  if(id==='followTheme')return $(id).checked;
  if(id==='theme')return $('followTheme').checked?saved.theme:$('themeDark').checked?'dark':'light';
  return id.endsWith('Minutes')||id==='maxConcurrent'?Number($(id).value):$(id).value;
};
const dirty=section=>!!saved&&(saved.invalid||sections[section].some(id=>valueOf(id)!==saved[id]));
const editing=()=>busy||dirty('policy')||dirty('settings');
const effortLabel=mode=>mode==='auto'?'xhigh / max':mode;
const identityHints={
  strict:'仅明确声明独立任务并通过检查时可用 xhigh。无法确认独立性时，可能将同一项目的其他会话也锁定为 max。',
  session:'同一主会话升至 max 后不降档。新会话可重新选择，无法识别时用 max。',
  call:'每次按请求使用 xhigh 或 max，不沿用上次的档位。'
};
function reflect() {
  for(const fields of Object.values(sections)) for(const id of fields) {
    if(id==='theme')$('themeLight').disabled=$('themeDark').disabled=busy||!saved;
    else $(id).disabled=busy||!saved;
  }
  $('resetDescription').disabled=busy||!saved||$('description').value===defaults.description;
  const prefix=$('promptPrefix').value,frequency=$('prefixMode').value;
  $('resetPromptPrefix').disabled=busy||!saved||(prefix===defaults.promptPrefix&&frequency===defaults.prefixMode);
  $('prefixMode').disabled=busy||!saved||!prefix.trim();
  const rawInput=/(?:^|\s)(?:--json|-o|--output-last-message|--output-schema)(?:=|\s|$)/.test($('command').value);
  const missingMarker=!prefix.includes('[AGYDEX_BLOCKED]');
  $('prefixNotice').dataset.warning=String(!!prefix.trim()&&(rawInput||missingMarker));
  put('prefixNotice',!prefix.trim()?'已关闭前缀。已有线程仍保留历史消息。':
    rawInput?'当前命令使用自定义输出，任务正文将原样发送，不附加前缀。':
    missingMarker?'前缀未包含 [AGYDEX_BLOCKED]，Codex 可能不会主动标记任务受阻。':
    frequency==='always'?'每次都会发送完整前缀，增加输入 Token。':'保存后，已有线程在下次委派时收到修改后的前缀，之后不再重复。');
  $('resetCommand').disabled=busy||!saved||$('command').value===defaults.command;
  $('discard').disabled=$('save').disabled=busy||!dirty('settings');
  $('discardPolicy').disabled=$('savePolicy').disabled=busy||!dirty('policy');
  $('saveNotice').dataset.dirty=String(dirty('settings'));
  const mode=$('effortMode').value;
  put('policyHint',mode==='auto'?identityHints[$('identityMode').value]:mode?
    '已固定为 '+mode+'。档位识别仅在自动档生效，不影响调用记录分组。':'');
  put('threadHint',$('threadMode').value==='ephemeral'?'每次独立执行，保留已有线程供以后恢复。':
    $('command').value.includes('--ephemeral')?'调用命令包含 --ephemeral，移除后才能复用。':
    '同一项目和主会话优先续接主线程，并行时按需扩展。Codex CLI 会在本机保存会话内容。无法识别来源时使用临时会话。');
  applyTheme();
}
function notice(section,text,error=false) {
  const target=section==='policy'?'policyNotice':'saveNotice';
  put(target,text||(section==='settings'?'已同步':''));
  $(target).dataset.error=String(error);
}
function effortOptions(current) {
  const levels=models.find(m=>m.model===$('model').value).levels;
  const values=levels.includes('xhigh')&&levels.includes('max')?['auto',...levels]:[...levels];
  if($('model').value===saved.model&&!values.includes(saved.effortMode)) values.push(saved.effortMode);
  $('effortMode').replaceChildren(...values.map(e=>new Option(e==='auto'?'自动 · xhigh / max':'固定 · '+e,e)));
  $('effortMode').value=values.includes(current)?current:values[0];
}
function fillSettings(data,section) {
  // Saving one page must not apply or discard edits on the other page.
  const keepPolicy=section==='settings'&&dirty('policy');
  const keepEditor=section==='policy'&&dirty('settings');
  const descriptionEdited=saved&&$('description').value!==saved.description;
  saved=data.settings;
  defaults=data.defaults;
  models=data.models;
  if(!keepEditor||!descriptionEdited) $('description').value=saved.description;
  if(!keepEditor) {
    $('promptPrefix').value=saved.promptPrefix;
    $('prefixMode').value=saved.prefixMode;
    $('command').value=saved.command;
    $(saved.followTheme?'followTheme':saved.theme==='dark'?'themeDark':'themeLight').checked=true;
    $('idleMinutes').value=saved.idleMinutes;
    $('longMinutes').value=saved.longMinutes;
  }
  if(!keepPolicy) {
    $('model').replaceChildren(...models.map(m=>new Option(m.model,m.model)));
    $('model').value=saved.model;
    $('identityMode').value=saved.identityMode;
    $('threadMode').value=saved.threadMode??'pool';
    $('maxConcurrent').value=saved.maxConcurrent??3;
    effortOptions(saved.effortMode);
  }
  put('modelHint',saved.model);
  put('effortHint',effortLabel(saved.effortMode));
  put('currentModel',saved.model);
  put('currentEffort',effortLabel(saved.effortMode));
}
async function loadSettings(section) {
  if(busy) return;
  busy=true;
  reflect();
  try {
    const data=await read('settings');
    if(section&&data.settings.revision!==saved?.revision) {
      const other=section==='policy'?'settings':'policy';
      if(dirty(other)) {
        fillSettings({settings:saved,defaults,models},section);
        return notice(section,'已放弃本页更改。请处理另一页的更改后再刷新。',true);
      }
    }
    fillSettings(data,section);
    for(const page of section?[section]:Object.keys(sections)) {
      if(saved.invalid) notice(page,'原设置无法解析，已载入默认值。请检查后保存。',true);
      else notice(page,page==='policy'?'保存后应用于新任务。':'');
    }
  } catch {for(const page of Object.keys(sections)) notice(page,'读取失败，请刷新重试。',true);}
  finally {busy=false;reflect();}
}
function changed(section) {
  reflect();
  notice(section,dirty(section)?'有未保存的更改。':'');
}
for(const field of ['description','promptPrefix','command']) {
  $(field).oninput=()=>changed('settings');
  $('reset'+field[0].toUpperCase()+field.slice(1)).onclick=()=>{
    $(field).value=defaults[field];
    if(field==='promptPrefix') $('prefixMode').value=defaults.prefixMode;
    changed('settings');
    $(field).focus();
  };
}
for(const id of ['prefixMode','followTheme','themeDark','themeLight','idleMinutes','longMinutes']) $(id).onchange=()=>changed('settings');
$('model').onchange=()=>{effortOptions($('effortMode').value);changed('policy');};
$('effortMode').onchange=$('identityMode').onchange=$('threadMode').onchange=$('maxConcurrent').onchange=()=>changed('policy');
$('discard').onclick=()=>loadSettings('settings');
$('discardPolicy').onclick=()=>loadSettings('policy');
$('save').onclick=()=>save('settings');
$('savePolicy').onclick=()=>save('policy');
async function save(section) {
  if(!saved||busy||!dirty(section)) return;
  const {revision,description,command}=saved;
  const args={revision,description,command};
  for(const key of sections[section]) args[key]=valueOf(key);
  if(!args.description.trim()||!args.command.trim()) return notice(section,'工具描述和调用命令都需要填写。',true);
  busy=true;
  reflect();
  notice(section,'正在保存…');
  try {
    const r=await app.callServerTool({name:dashboardTools.settings,arguments:args});
    if(r.isError||!r.structuredContent) throw Error();
    if(r.structuredContent.error) return notice(section,r.structuredContent.error,true);
    fillSettings(r.structuredContent,section);
    notice(section,section==='policy'?'已保存，新任务生效。'+(saved.description===defaults.description?'':'请核对自定义工具描述。'):
      saved.description!==description?'已保存并通知 Antigravity 更新描述。若当前对话仍显示旧描述，请新建对话。':'设置已保存。');
  } catch {notice(section,'未确认保存成功。请重试或重新读取设置。',true);}
  finally {busy=false;reflect();}
}
async function readPolicy() {
  put('cliVersion','正在检查…');
  put('cliSource','正在查找…');
  put('cliPath','正在查找…');
  policy=await read('policy').catch(()=>({error:true}));
  put('cliVersion',policy.error?'读取失败':policy.version+(policy.compatible?'':' · 缺少必需参数'));
  const sources={PATH:'自动查找 · PATH','Windows AppX':'自动查找 · Codex 桌面端',npm:'自动查找 · npm',policy:'手动指定 · codexPath'};
  put('cliSource',sources[policy.source]??(policy.error==='policy'?'配置读取失败':policy.error?'未找到':'来源未知'));
  put('cliPath',policy.cliPath||(policy.error==='policy'?'请检查本机配置文件。':policy.source==='policy'?
    '指定路径无效，请检查 codexPath。':policy.error?'未找到可用的 Codex CLI。':'当前服务未提供路径。'));
  put('login',policy.login==='logged-in'?'已登录':policy.login==='not-logged-in'?'未登录':'未知');
}
async function refresh() {
  $('refresh').disabled=true;
  try {
    if(tab==='settings'||tab==='policy') {
      if(editing()) return notice(tab,'请先保存或放弃更改，再刷新。');
      return await Promise.all([loadSettings(),tab==='policy'&&readPolicy()]);
    }
    if(tab==='access') return await readProjects();
    await Promise.all([local(),!editing()&&loadSettings(),refreshQuota()]);
  } finally {$('refresh').disabled=false;}
}
root.querySelectorAll('[data-tab]').forEach(el=>el.onclick=()=>setTab(el.dataset.tab));
$('preferences').onclick=()=>setTab('settings');
function setDays(n) {
  days=n;page=0;
  periods[tab]=n;
  $('period').value=String(days);
}
$('period').onchange=()=>{
  if(tab==='usage') bucket='';
  setDays(Number($('period').value));draw();
};
$('refreshQuota').onclick=refreshQuota;
$('usageInfo').onclick=()=>{
  $('usageDetails').hidden=!$('usageDetails').hidden;
  $('usageInfo').setAttribute('aria-expanded',String(!$('usageDetails').hidden));
};
function groupHistory(next) {
  if(grouped===next) return;
  grouped=next;
  page=0;
  expandOnce=grouped?$('session').value:'';
  draw();
}
$('chronological').onclick=()=>groupHistory(false);
$('grouped').onclick=()=>groupHistory(true);
function changePage(step) {
  page+=step;
  draw();
  if($('scope').getBoundingClientRect().top<root.querySelector('header').offsetHeight)
    $('scope').scrollIntoView({block:'start'});
}
$('prev').onclick=()=>changePage(-1);
$('next').onclick=()=>changePage(1);
$('project').onchange=()=>{
  projects[tab]=$('project').value;
  if(tab==='tasks') {
    $('session').value='';
    sessionOptions();
  }
  page=0;
  draw();
};
$('status').onchange=()=>{page=0;draw();};
$('session').onchange=()=>{
  page=0;
  $('session').title=$('session').selectedOptions[0].text;
  expandOnce=grouped?$('session').value:'';
  draw();
};
$('measure').onchange=draw;
$('refresh').onclick=refresh;

const {theme,apply:applyTheme}=appearance(()=>$('followTheme').checked?null:valueOf('theme'),signal);
if(handoff) {
  const {editor,changes,revision}=handoff;
  // Restore only edited values. Keep the draft's original revision so a
  // concurrent edit in another window still triggers the normal conflict check.
  fillSettings({...editor,settings:{...editor.settings,...changes}});
  saved=Object.keys(changes).length?{...editor.settings,revision}:editor.settings;
  theme(app.getHostContext());
  reflect();
  for(const section of Object.keys(sections)) changed(section);
  setTab(handoff.tab==='records'?'tasks':handoff.tab,false);
  updateMessage('done','已更新至 v'+version,editing()?'已保留未保存的更改。':'新版界面已加载。');
  app.onhostcontextchanged=theme;
  handoff.ready=true;
  refreshQuota();
} else {
  applyTheme();
  app.onhostcontextchanged=theme;
  app.ontoolresult=()=>{};
  app.connect().then(()=>{theme(app.getHostContext());return refresh();}).catch(()=>warning('无法连接 Antigravity，请重新打开 AgyDex。'));
}
