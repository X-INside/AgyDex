import {App,applyDocumentTheme,applyHostStyleVariables} from '@modelcontextprotocol/ext-apps';
import {version} from '../plugin.json';

const app=new App({name:'AgyShuttle',version},{});
const $=id=>document.getElementById(id);
const put=(id,text)=>$(id).textContent=text;
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const number=n=>n==null?'—':n.toLocaleString('en-US',{maximumFractionDigits:6});
const credit=n=>n==null?'—':number(n/1e6);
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
const statuses={completed:'已完成',running:'执行中',failed:'失败',cancelled:'已取消',timeout:'超时',interrupted:'中断'};
const reasons={max_locked:'同一任务已锁定 max',possible_continuation:'可能是先前任务的延续',unverified_context:'缺少可验证的会话信息',independence_unconfirmed:'无法确认是独立任务',confirmed_independent:'已确认独立任务'};
const token=r=>r.total??(r.tokens?r.tokens.input+r.tokens.output:null);
function sum(rows,fn) {
  const values=rows.map(fn).filter(n=>n!=null);
  return values.length?values.reduce((a,b)=>a+b,0):null;
}
let rows=[],days=7,tab='usage',page=0,policy,loaded=false;
put('version','v'+version);
function cutoff() {
  if(!days) return 0;
  const d=new Date();
  return new Date(d.getFullYear(),d.getMonth(),d.getDate()-days+1).getTime();
}
function setTab(next) {
  tab=next;page=0;
  document.querySelectorAll('[data-tab]').forEach(el=>el.setAttribute('aria-pressed',el.dataset.tab===tab));
  $('scope').hidden=$('records').hidden=tab==='policy'||tab==='access'||tab==='settings';
  $('settings').hidden=tab!=='settings';
  if(tab==='settings' && !editing()) loadSettings();
  $('access').hidden=tab!=='access';
  $('accessLink').hidden=tab==='access';
  if(tab==='access') readProjects();
  $('usage').hidden=tab!=='usage';
  $('policy').hidden=tab!=='policy';
  $('more').hidden=tab!=='usage';
  $('status').hidden=tab!=='records';
  put('recordTitle',tab==='usage'?'最近调用':'调用记录');
  if(tab==='policy'&&!policy) readPolicy();
  draw();
}
function quota(data={}) {
  const limits=data.limits||[];
  put('updated',limits.length?'额度更新于 '+date(data.updated).split(' ')[1]:'');
  if(!limits.length) {
    put('limits',data.error==='policy'?'请检查本机插件配置。':data.error==='cli'?'未找到 Codex CLI。':'暂时无法读取额度，请检查 Codex 登录和网络后刷新。');
    return;
  }
  $('limits').innerHTML=limits.map(({left,minutes:m,reset})=>{
    const label=m===10080?'每周':m===1440?'每日':m && m%60===0?m/60+' 小时':m?m+' 分钟':'当前';
    return '<div class="window"><div class="ring"><svg viewBox="0 0 100 100" aria-hidden="true"><g fill="none" stroke-width="8"><circle cx="50" cy="50" r="44" stroke="var(--line)"/><circle cx="50" cy="50" r="44" stroke="var(--'+(left<15?'warn':'green')+')" pathLength="100" stroke-dasharray="'+left+' 100" stroke-linecap="'+(left?'round':'butt')+'"/></g></svg><b>'+number(left)+'%</b></div><div><b>'+label+'额度</b><small>'+(reset?date(reset)+' 重置':'未返回重置时间')+'</small></div></div>';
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
  const data=[...groups].map(([label,rs])=>[label,mode==='calls'?rs.length:!rs.length?0:sum(rs,mode==='tokens'?token:r=>r.micros)]);
  const max=Math.max(1,...data.map(([,v])=>v||0));
  $('bars').replaceChildren(...data.map(([k,n])=>{
    const b=document.createElement('button');
    const desc=k+'   '+(mode==='micros'?credit(n):number(n))+' '+$('measure').selectedOptions[0].text;
    b.setAttribute('aria-label',desc);
    b.onfocus=b.onmouseenter=b.onclick=()=>put('legend',desc);
    b.innerHTML='<span style="height:'+(n?Math.max(3,n/max*100):0)+'%"></span>';
    return b;
  }));
  put('legend',data[0]?.[0]+'   —   '+data.at(-1)?.[0]+'     仅合计有明细的记录，选择柱形查看数值');
}
function draw() {
  const from=cutoff();
  const selected=rows.filter(r=>r.start>=from&&(!$('project').value||r.project===$('project').value));
  const n=selected.length, known=selected.filter(r=>r.micros!==null).length;
  put('credit',credit(sum(selected,r=>r.micros)));
  put('coverage',!loaded?'正在读取本机记录…':!n?'首次调用后显示估算积分':known?'已计入 '+known+' / '+n+' 次调用的积分明细':selected.some(r=>r.creditStatus==='pending')?'积分待同步，可稍后刷新':'Codex 未提供这些调用的积分明细');
  put('calls',loaded?number(n):'—');
  const measured=selected.filter(r=>token(r)!=null).length;
  put('tokens',number(sum(selected,token))+(measured && measured<n?' *':''));
  if(measured && measured<n) $('coverage').append(' · * Token 仅覆盖 '+measured+' 次');
  put('duration',duration(sum(selected,r=>r.end?r.end-r.start:null)));
  plot(selected);
  const filter=tab==='usage'?'':$('status').value;
  const items=selected.filter(r=>!filter||(filter==='other'?!['completed','running'].includes(r.status):r.status===filter));
  const size=tab==='usage'?5:15;
  const pages=Math.ceil(items.length/size);
  page=Math.min(page,Math.max(pages-1,0));
  $('pagination').hidden=pages<=1||tab==='usage';
  $('prev').disabled=!page;
  $('next').disabled=page>=pages-1;
  put('page',(page+1)+' / '+pages+' · '+items.length+' 次');
  if(!items.length) {
    $('log').innerHTML='<div class="empty"><svg viewBox="0 0 24 24"><path d="M3 4v16h18M8 15V9m5 6V5m5 10v-4"/></svg><h3>' +
      (!loaded?'正在读取记录…':rows.length?'没有匹配的记录':'还没有插件调用记录')+'</h3><small>'+
      (!loaded?'':rows.length?'试试切换日期、项目或状态。':'通过 /delegate-codex 发起任务后，明细会出现在这里。<br>从 v0.4.0 开始统计，连接检查不计入用量。')+'</small></div>';
    return;
  }
  const cells=values=>values.map(v=>'<span>'+esc(v)+'</span>').join('');
  $('log').innerHTML='<div class="grid heading">'+cells(['时间','项目','类型 / 档位','状态','Token','Credits',''])+'</div>'+items.slice(page*size,(page+1)*size).map(r=>{
    const t=r.tokens;
    return '<details><summary class="grid">'+cells([date(r.start),r.project,(r.mode==='exec'?'执行':r.mode==='edit'?'修改':'审查')+' · '+r.effort,statuses[r.status],number(token(r)),credit(r.micros),'⌄'])+'</summary><div class="breakdown">'+
      cells(['状态 '+statuses[r.status],'耗时 '+duration(r.end?r.end-r.start:null),'档位 '+r.requested+' → '+r.effort,reasons[r.reason],
        ...(t?['输入 '+number(t.input),'其中缓存 '+number(t.cached),'输出 '+number(t.output),'推理 '+number(t.reasoning)]:['总 Token '+number(token(r))]),
        ...(r.commands==null?[]:['命令 '+r.commands+' 条']),r.micros!=null?credit(r.micros)+' Credits':r.creditStatus==='pending'?'积分待同步':'积分未返回'])+'</div></details>';
  }).join('');
}
async function read(view) {
  const result=await app.callServerTool({name:'codex_bridge_stats',arguments:{view}});
  if(result.isError||!result.structuredContent) throw Error('stats');
  return result.structuredContent;
}
function warning(msg='') {put('warning',msg);$('warning').hidden=!msg;}
async function local() {
  try {
    const data=await read('history');
    const old=$('project').value;
    rows=data.rows;
    loaded=true;
    const names=[...new Set(rows.map(r=>r.project))].sort();
    $('project').replaceChildren(new Option('全部项目',''),...names.map(n=>new Option(n,n)));
    if(names.includes(old)) $('project').value=old;
    warning(data.skipped?'已跳过 '+data.skipped+' 条异常或重复记录，合计可能不完整。':'');
    draw();
  } catch {warning('无法读取本机调用记录，请刷新重试。');}
}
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
let saved,defaults,busy=false;
const editing=()=>busy||!!saved&&(saved.invalid||$('description').value!==saved.description||$('command').value!==saved.command);
function reflect() {
  const dirty=editing()&&!busy;
  $('description').disabled=$('command').disabled=busy||!saved;
  $('resetDescription').disabled=busy||!saved||$('description').value===defaults.description;
  $('resetCommand').disabled=busy||!saved||$('command').value===defaults.command;
  $('discard').disabled=$('save').disabled=!dirty;
  $('saveState').dataset.dirty=String(dirty);
  put('saveState',busy?'同步中…':dirty?'有未保存的更改':saved?'已同步':'');
}
function notice(text,error=false) {
  put('saveNotice',text);
  $('saveNotice').dataset.error=String(error);
}
function fillSettings(data) {
  saved=data.settings;
  defaults=data.defaults;
  $('description').value=saved.description;
  $('command').value=saved.command;
}
async function loadSettings() {
  if(busy) return;
  busy=true;
  reflect();
  try {
    fillSettings(await read('settings'));
    if(saved.invalid) notice('原设置无法解析，已载入默认值。请检查后保存。',true);
    else notice('保存后，新任务将使用这条命令。');
  } catch {notice('读取失败，请刷新重试。',true);}
  finally {busy=false;reflect();}
}
function changed() {
  reflect();
  notice(editing()?'保存后生效。':'');
}
for(const field of ['description','command']) {
  $(field).oninput=changed;
  $('reset'+field[0].toUpperCase()+field.slice(1)).onclick=()=>{
    $(field).value=defaults[field];
    changed();
    $(field).focus();
  };
}
$('discard').onclick=loadSettings;
$('save').onclick=async()=>{
  if(!saved||busy||!editing()) return;
  const description=$('description').value,command=$('command').value;
  if(!description.trim()||!command.trim()) return notice('工具描述和调用命令都需要填写。',true);
  const changedDescription=description!==saved.description;
  busy=true;
  reflect();
  notice('正在保存…');
  try {
    const r=await app.callServerTool({name:'codex_bridge_settings',arguments:{description,command,revision:saved.revision}});
    if(r.isError||!r.structuredContent) throw Error();
    if(r.structuredContent.error) return notice(r.structuredContent.error,true);
    fillSettings(r.structuredContent);
    notice(changedDescription?'已保存并通知 Antigravity 更新描述。若当前对话仍显示旧描述，请新建对话。':'已保存，下一次调用生效。');
  } catch {notice('未确认保存成功。请重试或重新读取设置。',true);}
  finally {busy=false;reflect();}
};
async function readPolicy() {
  put('details','正在检查本机 Codex CLI…');
  policy=await read('policy').catch(()=>({error:true}));
  const p=policy;
  const pairs=[['Codex CLI',p.error?'读取失败':p.version+(p.compatible?'':' · 缺少必需参数')],
    ['登录状态',p.login==='logged-in'?'已登录':p.login==='not-logged-in'?'未登录':'未知'],
    ['固定模型',p.model||'gpt-6.3-astra'],['推理强度','xhigh / max · 同一任务只允许升级'],
    ['会话识别','无法确认独立任务时使用 max'],
    ['任务入口','codex_exec'],['插件版本','v'+version]];
  $('details').innerHTML=pairs.map(([a,b])=>'<div><span>'+a+'</span><span>'+esc(b)+'</span></div>').join('');
}
async function refresh() {
  $('refresh').disabled=true;
  try {
    if(tab==='settings') {
      if(editing()) return notice('请先保存或放弃更改，再刷新。');
      return await loadSettings();
    }
    if(tab==='access') return await readProjects();
    if(tab==='policy') await readPolicy();
    await local();
    quota(await read('account').catch(()=>({})));
    if(rows.some(r=>r.creditStatus==='pending')) await local();
  } finally {$('refresh').disabled=false;}
}
document.querySelectorAll('[data-tab]').forEach(el=>el.onclick=()=>setTab(el.dataset.tab));
document.querySelectorAll('[data-days]').forEach(el=>el.onclick=()=>{
  days=Number(el.dataset.days);page=0;
  document.querySelectorAll('[data-days]').forEach(x=>x.setAttribute('aria-pressed',x===el));
  draw();
});
$('more').onclick=()=>{$('status').value='';setTab('records');};
$('prev').onclick=()=>{page--;draw();};
$('next').onclick=()=>{page++;draw();};
$('status').onchange=$('project').onchange=()=>{page=0;draw();};
$('measure').onchange=draw;
$('refresh').onclick=refresh;
function theme(ctx) {
  if(ctx?.theme) applyDocumentTheme(ctx.theme);
  if(ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
}
app.onhostcontextchanged=theme;
app.ontoolresult=()=>{};
app.connect().then(()=>{theme(app.getHostContext());return refresh();}).catch(()=>warning('无法连接 Antigravity，请重新打开 AgyShuttle。'));
