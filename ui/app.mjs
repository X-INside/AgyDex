import {App,applyDocumentTheme,applyHostStyleVariables} from '@modelcontextprotocol/ext-apps';
import {version} from '../plugin.json';
import {groupSessions,sessionName,sessionKey,sourceLabel,callerName,callerSource,mergeHistory,activityOnly} from './sessions.mjs';
import {clockTime,commandSummary,reminders,displayTimeline,replyStatus} from './timeline.mjs';
import {tokenAmount} from './token-count.mjs';
import {commandLabels,commandOutcome,queueLabels} from './outcome.mjs';

const app=new App({name:'AgyDex',version},{});
const $=id=>document.getElementById(id);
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
const statuses={...commandLabels,completed:'已完成',running:'执行中',failed:'失败',cancelled:'已取消',timeout:'超时',interrupted:'中断'};
const reasons={max_locked:'已锁定 max',possible_continuation:'可能是先前任务的延续',unverified_context:'缺少可验证的会话信息',independence_unconfirmed:'无法确认是独立任务',confirmed_independent:'已确认独立任务',verified_session:'按主会话识别',fixed_effort:'用户固定档位',per_call:'本次独立选择'};
const activities={starting:'正在启动',working:'执行中',command_execution:'运行命令',file_change:'修改文件',mcp_tool_call:'调用工具',web_search:'搜索网页',finishing:'正在收尾'};
const token=r=>r.tokens?r.tokens.input+r.tokens.output:r.total??null;
const measures={tokens:token,input:r=>r.tokens?.input??null,output:r=>r.tokens?.output??null};
function sum(rows,fn) {
  const values=rows.map(fn).filter(n=>n!=null);
  return values.length?values.reduce((a,b)=>a+b,0):null;
}
let rows=[],queue=[],days=7,tab='usage',page=0,policy,loaded=false;
const periods={usage:7,records:7};
let expandOnce='',focusCall='',highlight='';
const ordinals=new Map(),counts=new Map(),liveRows=new Map(),traces=new Map();
function callLabel(r) {
  return r.session?'第 '+ordinals.get(r.id)+' 次调用':'调用 #'+r.id.slice(0,8);
}
put('version','v'+version);
put('policyVersion','v'+version);
function cutoff() {
  if(!days) return 0;
  const d=new Date();
  return new Date(d.getFullYear(),d.getMonth(),d.getDate()-days+1).getTime();
}
function setTab(next) {
  if(next!=='records') highlight='';
  tab=next;page=0;
  if(tab in periods) setDays(periods[tab]);
  document.querySelectorAll('[data-tab]').forEach(el=>el.setAttribute('aria-pressed',el.dataset.tab===tab));
  $('scope').hidden=$('records').hidden=tab==='policy'||tab==='access'||tab==='settings';
  $('settings').hidden=tab!=='settings';
  if((tab==='settings'||tab==='policy')&&!editing()) loadSettings();
  $('access').hidden=tab!=='access';
  $('accessLink').hidden=tab==='access';
  if(tab==='access') readProjects();
  $('usage').hidden=tab!=='usage';
  $('active').hidden=tab!=='usage';
  $('session').hidden=tab!=='records';
  $('project').hidden=tab!=='usage';
  put('scopeTitle',tab==='records'?'按会话查看':'插件用量');
  $('policy').hidden=tab!=='policy';
  $('more').hidden=tab!=='usage';
  $('status').hidden=tab!=='records';
  put('recordTitle',tab==='usage'?'最近调用':'调用记录');
  if(tab==='policy'&&!policy) readPolicy();
  if(tab==='usage'||tab==='records') local(loaded);
  else clearTimeout(poll);
  draw();
}
function quota(data={}) {
  const all=data.limits||[];
  const weekly=all.filter(l=>l.minutes===10080);
  const limits=weekly.length?weekly:all;
  put('updated',limits.length?'额度更新于 '+date(data.updated).split(' ')[1]:'');
  if(!limits.length) {
    put('limits',data.error==='policy'?'请检查本机插件配置。':data.error==='cli'?'未找到 Codex CLI。':'暂时无法读取额度，请检查 Codex 登录和网络后刷新。');
    return;
  }
  $('limits').innerHTML=limits.map(({left,minutes:m,reset})=>{
    const label=m===10080?'每周':m===1440?'每日':m && m%60===0?m/60+' 小时':m?m+' 分钟':'当前';
    return '<div class="window"><div class="ring"><svg viewBox="0 0 100 100" aria-hidden="true"><g fill="none" stroke-width="8"><circle cx="50" cy="50" r="44" stroke="var(--line)"/><circle cx="50" cy="50" r="44" stroke="var(--'+(left<15?'warn':'green')+')" pathLength="100" stroke-dasharray="'+left+' 100" stroke-linecap="'+(left?'round':'butt')+'"/></g></svg><b>'+number(left)+'%</b></div><div><b>'+label+'额度</b><small>'+(reset?'已用 '+number(100-left)+'% · '+date(reset)+' 重置':'未返回重置时间')+'</small></div></div>';
  }).join('');
}
function plot(records) {
  $('chart').hidden=!records.length||days===1;
  if($('chart').hidden) return;
  const mode=$('measure').value;
  const groups=new Map();
  const now=new Date();
  const first=new Date(days?cutoff():records.at(-1).start);
  const months=(now-first)>31*86400000;
  const key=d=>d.getFullYear()+'/'+pad(d.getMonth()+1)+(months?'':'/'+pad(d.getDate()));
  if(months) first.setDate(1);
  for(let d=first;d<=now && groups.size<120;months?d.setMonth(d.getMonth()+1):d.setDate(d.getDate()+1)) groups.set(key(d),[]);
  for(const r of records) groups.get(key(new Date(r.start)))?.push(r);
  const data=[...groups].map(([label,rs])=>[label,mode==='calls'?rs.length:!rs.length?0:sum(rs,measures[mode])]);
  const max=Math.max(1,...data.map(([,v])=>v||0));
  $('bars').replaceChildren(...data.map(([k,n])=>{
    const b=document.createElement('button');
    const desc=k+'   '+number(n)+' '+$('measure').selectedOptions[0].text;
    b.setAttribute('aria-label',desc);
    b.onfocus=b.onmouseenter=b.onclick=()=>put('legend',desc);
    b.innerHTML='<span style="height:'+(n?Math.max(3,n/max*100):0)+'%"></span>';
    return b;
  }));
  put('legend',data[0]?.[0]+'   —   '+data.at(-1)?.[0]+'     仅合计有明细的记录，选择柱形查看数值');
}
function clocks() {
  const now=Date.now();
  for(const el of document.querySelectorAll('[data-since]')) el.textContent=duration(now-Number(el.dataset.since));
  for(const el of document.querySelectorAll('[data-alert]')) {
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
function drawTasks() {
  const running=rows.filter(r=>r.status==='running');
  put('activeCount',loaded?running.length+' 执行中'+(queue.length?' · '+queue.length+' 排队':''):'');
  if(!running.length&&!queue.length) return put('tasks',loaded?'暂无进行中的任务':'正在读取任务…');
  $('tasks').replaceChildren(...running.map(r=>{
    const row=document.createElement('div');
    row.className='task';
    const info=[r.session?'#'+r.id.slice(0,8):'',callerSource(r),r.caller?'主会话「'+sessionName(r)+'」':'',r.project,r.model,r.effort,clockTime(r.start)+' 开始',activityTime(r)].filter(Boolean);
    if(r.replyAt&&commandOutcome(r.commandStats)!=='completed') row.classList.add('attention');
    if(r.commands) info.push(commandSummary(r));
    row.innerHTML='<div class="between"><button class="link"></button><span class="row"><i></i>'+
      (replyStatus(r)||activities[r.activity]||'执行中')+' · <time data-since="'+r.start+'"></time></span></div><small>'+
      '<b class="ordinal">'+esc(callLabel(r))+'</b>'+esc(info.join(' · '))+'</small>'+alertLine(r);
    const button=row.querySelector('button');
    button.textContent=callerName(r);
    button.setAttribute('aria-label',callerName(r)+'，'+callLabel(r)+'，查看任务时间线');
    button.title='查看 Antigravity 主会话「'+sessionName(r)+'」的调用记录';
    button.onclick=()=>{
      const key=sessionKey(r);
      if(!r.session) addCallOption(r);
      $('session').value=key;
      $('status').value='';
      periods.records=0;
      expandOnce=key;
      focusCall='call-'+r.id;
      setTab('records');
    };
    if(r.plan) {
      const {done,total}=r.plan;
      row.insertAdjacentHTML('beforeend','<div class="row steps"><progress aria-label="计划步骤" value="'+done+'" max="'+total+'"></progress><small>计划步骤 '+done+' / '+total+'</small></div>');
    }
    return row;
  }),...queue.map(r=>{
    const row=document.createElement('div');
    row.className='task queued';
    row.innerHTML='<div class="between"><strong></strong><span class="row">'+
      (queueLabels[r.queueReason]||'排队中')+' · <time data-since="'+r.queuedAt+'"></time></span></div>'+
      '<small>#'+esc(r.id.slice(0,8))+' · '+clockTime(r.queuedAt)+' 加入队列</small>';
    row.querySelector('strong').textContent=r.project;
    return row;
  }));
  clocks();
}
function draw() {
  if(tab!=='usage'&&tab!=='records') return;
  const from=cutoff();
  const overview=tab==='usage';
  const value=$(overview?'project':'session').value;
  const selected=rows.filter(r=>r.start>=from&&(!value||(overview?r.project===value:
    value==='unknown'?!r.session:sessionKey(r)===value)));
  if(overview) {
    drawTasks();
    drawTotals(selected);
  }
  drawLog(selected,overview);
  clocks();
}
function putTokenAmount(id,count) {
  const el=$(id);
  el.textContent=tokenAmount(count)+(id!=='tokens'&&count!=null?' 亿':'');
  el.title=count==null?'':number(count)+' Token';
}
function drawTotals(selected) {
  const n=selected.length;
  const measured=selected.filter(r=>token(r)!=null).length;
  const split=selected.filter(r=>r.tokens).length;
  putTokenAmount('tokens',sum(selected,token));
  put('coverage',!loaded?'正在读取本机记录…':!n?'首次调用后显示 Token 用量':!measured?'Codex 未提供这些调用的 Token 用量':
    '输入 / 输出已计入 '+split+' / '+n+' 次调用'+(measured>split?'，另有 '+(measured-split)+' 次仅有总数':''));
  put('calls',loaded?number(n):'—');
  putTokenAmount('input',sum(selected,measures.input));
  putTokenAmount('output',sum(selected,measures.output));
  put('duration',duration(sum(selected,r=>r.end?r.end-r.start:null)));
  plot(selected);
}
const cells=values=>values.map(v=>'<span>'+esc(v)+'</span>').join('');
function diagnostics(r) {
  return '<div class="callStats'+(commandOutcome(r.commandStats)!=='completed'?' nonzero':'')+'">'+cells([
    commandSummary(r),r.queuedAt!=null?'排队 '+duration(r.start-r.queuedAt):'',activityTime(r)].filter(Boolean))+'</div>'+
    (r.status==='running'?alertLine(r):'');
}
async function showTrace(detail) {
  if(!detail.open) return;
  const target=detail.querySelector('.timeline');
  if(!target) return;
  const id=detail.dataset.call;
  const r=liveRows.get(id)??rows.find(row=>row.id===id);
  if(!r?.hasTimeline) return;
  try {
    let trace=r.timeline;
    if(!trace) {
      if(!traces.has(id)) {
        if(traces.size>=60) traces.delete(traces.keys().next().value);
        traces.set(id,read('timeline',{callId:id}).then(d=>d.timeline));
      }
      trace=await traces.get(id);
    }
    if(!trace) throw Error('missing');
    if(target.isConnected) displayTimeline(target,r,trace,statuses[r.status],duration);
  } catch {
    traces.delete(id);
    target.textContent='未能加载时间线，重新展开可重试。';
  }
}
$('log').addEventListener('toggle',event=>{
  const el=event.target;
  if(!el.dataset.call) return;
  if(el.open) showTrace(el);
  else if(el.dataset.key===highlight&&el.isConnected) {highlight='';el.classList.remove('target');}
},true);
function table(items,overview) {
  return '<div class="grid heading">'+cells(['时间',overview?'Antigravity 调用会话':'项目','类型 / 档位','状态','输入 Token','输出 Token',''])+'</div>'+items.map(r=>{
    const status=replyStatus(r)||statuses[r.status];
    const t=r.tokens;
    const name=esc(callerName(r));
    const caller=overview?'<span class="caller" title="'+name.replaceAll('"','&quot;')+'">'+name+'</span>':cells([r.project]);
    const ordinal=counts.get(r.session)>1?'<small class="order">'+callLabel(r)+'</small>':'';
    return '<details data-call="'+r.id+'" data-key="call-'+r.id+'"><summary class="grid"><span>'+date(r.start)+ordinal+'</span>'+caller+
      cells([(r.mode==='exec'?'执行':r.mode==='edit'?'修改':'审查')+' · '+r.effort])+
      '<span class="state '+r.status+'">'+status+'</span>'+cells([number(t?.input),number(t?.output),'⌄'])+'</summary><div class="breakdown">'+
      cells([callerSource(r)+' · '+callerName(r),...(r.caller?['主会话「'+sessionName(r)+'」']:[]),
        '#'+r.id.slice(0,8),r.project,...(r.model?[r.model]:[]),status,
        '档位 '+r.requested+' → '+r.effort,reasons[r.reason],
        ...(t?['输入 '+number(t.input),'其中缓存 '+number(t.cached),'输出 '+number(t.output),'推理 '+number(t.reasoning)]:['总 Token '+number(token(r))])])+
        '<span>耗时 '+(r.status==='running'?'<time data-since="'+r.start+'">'+duration(Date.now()-r.start)+'</time>':duration(r.end?r.end-r.start:null))+'</span>'+
        '</div><div class="diagnostics">'+diagnostics(r)+'</div>'+
        (r.hasTimeline?'<section class="timeline">正在读取时间线…</section>':'')+'</details>';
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
    '<span>'+group.length+' 次调用</span><small>'+number(sum(group,token))+' Token</small></div><span>⌄</span></summary>'+
    table(group,false)+'</details>';
}
function drawLog(selected,overview) {
  $('log').classList.toggle('recent',overview);
  const filter=overview?'':$('status').value;
  const calls=selected.filter(r=>!filter||(filter==='other'?!['completed','running','warning','command_failed'].includes(r.status):r.status===filter));
  const items=overview?calls:groupSessions(calls);
  const size=overview?5:15;
  const pages=Math.ceil(items.length/size);
  page=Math.min(page,Math.max(pages-1,0));
  $('pagination').hidden=pages<=1||tab==='usage';
  $('prev').disabled=!page;
  $('next').disabled=page>=pages-1;
  put('page',(page+1)+' / '+pages+' · '+calls.length+' 次调用');
  if(!items.length) {
    $('log').innerHTML='<div class="empty"><svg viewBox="0 0 24 24"><path d="M3 4v16h18M8 15V9m5 6V5m5 10v-4"/></svg><h3>' +
      (!loaded?'正在读取记录…':rows.length?'没有匹配的记录':'还没有插件调用记录')+'</h3><small>'+
      (!loaded?'':rows.length?'试试切换日期或筛选条件。':'通过 /delegate-codex 发起任务后，明细会出现在这里。<br>连接检查不计入用量。')+'</small></div>';
    return;
  }
  const open=new Set(focusCall?[]:[...$('log').querySelectorAll('details[open]')].map(el=>el.dataset.key));
  if(focusCall) highlight=focusCall;
  const slice=items.slice(page*size,(page+1)*size);
  const html=overview?table(slice,true):slice.map(sessionBlock).join('');
  $('log').innerHTML=html;
  for(const detail of $('log').querySelectorAll('details')) {
    const key=detail.dataset.key;
    if(open.has(key)||key==='group-'+expandOnce||key===focusCall) detail.open=true;
    if(key===highlight&&detail.open) detail.classList.add('target');
    if(key===focusCall) requestAnimationFrame(()=>{
      if(!detail.isConnected||!detail.open) return;
      const summary=detail.querySelector('summary');
      summary.focus({preventScroll:true});
      summary.scrollIntoView({block:'center',behavior:'instant'});
    });
  }
  expandOnce=focusCall='';
}
async function read(view,extra={}) {
  const result=await app.callServerTool({name:'codex_bridge_stats',arguments:{view,...extra}});
  if(result.isError||!result.structuredContent) throw Error('stats');
  const runtime=result._meta?.agydexRuntime;
  if(runtime?.version) {
    for(const id of ['version','policyVersion']){
      put(id,'v'+runtime.version);
      $(id).title=runtime.previous.length?'仍在服务旧任务或保留回复的版本：'+runtime.previous.join('、'):'当前运行版本';
    }
  }
  return result.structuredContent;
}
function warning(msg='') {put('warning',msg);$('warning').hidden=!msg;}
let poll,stamp='',request=0;
const firstStarts=new Map();
function addCallOption(r) {
  const key=sessionKey(r);
  if(![...$('session').options].some(o=>o.value===key)) $('session').add(new Option('未识别 · #'+r.id.slice(0,6),key));
}
function watchHistory() {
  return !document.hidden&&(tab==='usage'||tab==='records');
}
async function local(auto=false) {
  clearTimeout(poll);
  const seq=++request;
  try {
    const data=await read(auto&&stamp?'activity':'history',{since:auto?stamp:''});
    if(seq!==request) return;
    stamp=data.stamp;
    const changedQueue=JSON.stringify(queue)!==JSON.stringify(data.queue??[]);
    queue=(data.queue??[]).filter(item=>!liveRows.has(item.id));
    if(!data.rows&&!data.changes) {
      if(changedQueue&&tab==='usage') drawTasks();
      return;
    }
    const old=$('project').value,session=$('session').value;
    warning(data.skipped?'已跳过 '+data.skipped+' 条异常或重复记录，合计可能不完整。':'');
    const live=activityOnly(rows,data);
    rows=mergeHistory(rows,data);
    liveRows.clear();
    for(const r of rows) if(r.status==='running') liveRows.set(r.id,r);
    if(live) {
      if(tab==='usage') drawTasks();
      for(const r of data.changes) {
        const detail=$('log').querySelector('[data-call="'+r.id+'"]');
        if(!detail) continue;
        detail.querySelector('.diagnostics').innerHTML=diagnostics(r);
        showTrace(detail);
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
    const options=groupSessions(rows).map(g=>g[0]).filter(r=>r.session).map(r=>
      new Option(sessionName(r)+' · '+r.project+' · '+r.session.slice(0,8),r.session));
    if(rows.some(r=>!r.session)) options.push(new Option('未识别会话（含旧记录）','unknown'));
    $('session').replaceChildren(new Option('全部会话',''),...options);
    const target=session.startsWith('call-')&&rows.find(r=>sessionKey(r)===session);
    if(target) addCallOption(target);
    if(target||options.some(o=>o.value===session)) $('session').value=session;
    draw();
  } catch {if(seq===request) {stamp='';warning('无法读取本机调用记录，正在重试。');}}
  finally {
    if(seq===request&&watchHistory()) poll=setTimeout(()=>local(true),1000);
  }
}
document.addEventListener('visibilitychange',()=>{if(watchHistory()) local(loaded);else clearTimeout(poll);});
setInterval(()=>{if(watchHistory()) clocks();},1000);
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
    const r=await app.callServerTool({name:'codex_bridge_alias',arguments:{session,alias,previous}});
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
        const r=await app.callServerTool({name:'codex_bridge_switch',arguments:{id:p.id,revision:p.revision,enabled:!p.enabled}});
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
$('accessLink').onclick=()=>setTab('access');
let saved,defaults,models,busy=false;
const sections={settings:['description','command','followTheme','theme','idleMinutes','longMinutes'],policy:['model','effortMode','identityMode','maxConcurrent']};
$('maxConcurrent').replaceChildren(...Array.from({length:16},(_,i)=>new Option((i+1)+' 项'+(i===2?'（默认）':''),i+1)));
const valueOf=id=>id==='followTheme'?$(id).checked:id.endsWith('Minutes')||id==='maxConcurrent'?Number($(id).value):$(id).value;
const dirty=section=>!!saved&&(saved.invalid||sections[section].some(id=>valueOf(id)!==saved[id]));
const editing=()=>busy||dirty('policy')||dirty('settings');
const effortLabel=mode=>mode==='auto'?'xhigh / max':mode;
const identityHints={
  strict:'仅明确声明独立任务并通过检查时可用 xhigh。无法确认独立性时，可能将同一项目的其他会话也锁定为 max。',
  session:'同一主会话升至 max 后不降档。新会话可重新选择，无法识别时用 max。',
  call:'每次按请求使用 xhigh 或 max，不沿用上次的档位。'
};
function reflect() {
  for(const fields of Object.values(sections)) for(const id of fields) $(id).disabled=busy||!saved;
  $('resetDescription').disabled=busy||!saved||$('description').value===defaults.description;
  $('resetCommand').disabled=busy||!saved||$('command').value===defaults.command;
  $('discard').disabled=$('save').disabled=busy||!dirty('settings');
  $('discardPolicy').disabled=$('savePolicy').disabled=busy||!dirty('policy');
  $('saveState').dataset.dirty=String(dirty('settings'));
  put('saveState',busy?'同步中…':dirty('settings')?'有未保存的更改':saved?'已同步':'');
  $('manualTheme').hidden=$('followTheme').checked;
  const mode=$('effortMode').value;
  put('policyHint',mode==='auto'?identityHints[$('identityMode').value]:mode?
    '已固定为 '+mode+'。会话识别选项仅在自动档生效，不影响调用记录分组。':'');
  applyTheme();
}
function notice(section,text,error=false) {
  const target=section==='policy'?'policyNotice':'saveNotice';
  put(target,text);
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
    $('command').value=saved.command;
    $('followTheme').checked=saved.followTheme;
    $('theme').value=saved.theme;
    $('idleMinutes').value=saved.idleMinutes;
    $('longMinutes').value=saved.longMinutes;
  }
  if(!keepPolicy) {
    $('model').replaceChildren(...models.map(m=>new Option(m.model,m.model)));
    $('model').value=saved.model;
    $('identityMode').value=saved.identityMode;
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
      else notice(page,page==='policy'?'保存后应用于新任务。':'保存后，新任务将使用这条命令。');
    }
  } catch {for(const page of Object.keys(sections)) notice(page,'读取失败，请刷新重试。',true);}
  finally {busy=false;reflect();}
}
function changed(section) {
  reflect();
  notice(section,dirty(section)?'有未保存的更改。':'');
}
for(const field of ['description','command']) {
  $(field).oninput=()=>changed('settings');
  $('reset'+field[0].toUpperCase()+field.slice(1)).onclick=()=>{
    $(field).value=defaults[field];
    changed('settings');
    $(field).focus();
  };
}
$('followTheme').onchange=()=>{
  if(!$('followTheme').checked) $('theme').value=document.documentElement.dataset.theme||'light';
  changed('settings');
};
$('theme').onchange=$('idleMinutes').onchange=$('longMinutes').onchange=()=>changed('settings');
$('model').onchange=()=>{effortOptions($('effortMode').value);changed('policy');};
$('effortMode').onchange=$('identityMode').onchange=$('maxConcurrent').onchange=()=>changed('policy');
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
    const r=await app.callServerTool({name:'codex_bridge_settings',arguments:args});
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
  policy=await read('policy').catch(()=>({error:true}));
  put('cliVersion',policy.error?'读取失败':policy.version+(policy.compatible?'':' · 缺少必需参数'));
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
    await Promise.all([local(),!editing()&&loadSettings()]);
    if(tab==='usage') quota(await read('account').catch(()=>({})));
  } finally {$('refresh').disabled=false;}
}
document.querySelectorAll('[data-tab]').forEach(el=>el.onclick=()=>setTab(el.dataset.tab));
function setDays(n) {
  days=n;page=0;
  periods[tab]=n;
  document.querySelectorAll('[data-days]').forEach(x=>x.setAttribute('aria-pressed',Number(x.dataset.days)===days));
}
document.querySelectorAll('[data-days]').forEach(el=>el.onclick=()=>{setDays(Number(el.dataset.days));draw();});
$('more').onclick=()=>{$('status').value=$('session').value='';setTab('records');};
$('prev').onclick=()=>{page--;draw();};
$('next').onclick=()=>{page++;draw();};
$('status').onchange=$('project').onchange=()=>{page=0;draw();};
$('session').onchange=()=>{page=0;expandOnce=$('session').value;draw();};
$('measure').onchange=draw;
$('refresh').onclick=refresh;

const systemTheme=matchMedia('(prefers-color-scheme: dark)');
let hostTheme;
function applyTheme() {
  const auto=hostTheme||(systemTheme.matches?'dark':'light');
  applyDocumentTheme($('followTheme').checked?auto:$('theme').value);
}
function theme(ctx) {
  const variables=ctx?.styles?.variables;
  if(variables) applyHostStyleVariables(variables);
  if(ctx?.theme) hostTheme=ctx.theme;
  else if(variables?.['--color-background-primary']) {
    // Some hosts publish palette changes without a theme field.
    const c=document.createElement('canvas').getContext('2d');
    c.fillStyle='transparent';
    c.fillStyle=variables['--color-background-primary'];
    c.fillRect(0,0,1,1);
    const [r,g,b,a]=c.getImageData(0,0,1,1).data;
    if(a) hostTheme=.2126*r+.7152*g+.0722*b<128?'dark':'light';
  }
  applyTheme();
}
systemTheme.addEventListener('change',applyTheme);
applyTheme();
app.onhostcontextchanged=theme;
app.ontoolresult=()=>{};
app.connect().then(()=>{theme(app.getHostContext());return refresh();}).catch(()=>warning('无法连接 Antigravity，请重新打开 AgyDex。'));
