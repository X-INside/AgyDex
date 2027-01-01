import {distribution,mainCall,promptSummary} from './usage-analysis.mjs';
import {tokenAmount} from './token-count.mjs';
import {sessionName} from './sessions.mjs';

const pageSize=12;
const amount=n=>{
  const {value,unit}=tokenAmount(n);
  return unit?value+' '+unit:value;
};
const share=(n,d)=>n==null||!d?'—':n>0&&n/d<0.001?'<0.1%':+(100*n/d).toFixed(1)+'%';
const width=(n,d)=>n&&d?n/d*100+'%':'0%';

// Work only with numeric snapshots from history. No card text requests.
export function usageView({$,put,number,esc,date,icon,selectProject}) {
  let scope,project='',records=[],summary,byModel=false,expanded=false;
  let prompts=[],selectedId='',page=0;

  function promptDetails() {
    const current=prompts.find(r=>r.id===selectedId);
    const stats=promptSummary(current?[current]:prompts);
    if(!stats) return;
    const {mean,median,max,chars,prefixChars,input,estimated,paired}=stats;
    put('promptCaption',current?date(current.start)+' · '+sessionName(current):'平均每次正文长度');
    put('promptLength',number(mean));
    put('promptRange',current?'正文约 '+number(current.promptStats.estimatedTokens)+' Token · '+
      (prefixChars?'已附加前缀':'本次未附加前缀'):'中位数 '+number(median)+' · 最长 '+number(max)+' 字符');
    put('bodyShare',share(chars,chars+prefixChars));
    $('bodyMeter').style.width=width(chars,chars+prefixChars);
    put('bodyCount',number(chars)+' 字符');
    put('prefixCount',number(prefixChars)+' 字符');
    put('promptBasis',paired?'正文约 '+number(estimated)+' Token / 总输入 '+number(input)+' Token'+
      (current?'':' · '+paired+' 次有输入明细'):'暂无可对比的 CLI 输入明细');
    put('inputShare',paired?'≈ '+Number((estimated/input*100).toPrecision(3))+'%':'—');
    $('promptReset').hidden=!current;
    for(const b of $('promptBars').children) b.setAttribute('aria-pressed',String(b.dataset.id===selectedId));
  }

  function promptChart() {
    const bars=$('promptBars');
    const pages=Math.ceil(prompts.length/pageSize);
    $('promptPages').hidden=pages<=1;
    $('olderPrompts').disabled=page>=pages-1;
    $('newerPrompts').disabled=page===0;
    put('promptPage',(pages-page)+' / '+pages);
    // History is newest first. Plot each page from left to right, oldest first.
    const visible=prompts.slice(page*pageSize,(page+1)*pageSize).reverse();
    const peak=Math.max(...visible.map(r=>r.promptStats.chars));
    const day=r=>new Date(r.start).toDateString();
    const singleDay=day(visible[0])===day(visible.at(-1));
    const focused=document.activeElement?.dataset.id;
    bars.replaceChildren(...visible.map((r,index)=>{
      const b=document.createElement('button');
      const {chars,prefixChars}=r.promptStats;
      const label=date(r.start)+' · '+r.project+' · '+sessionName(r)+' · 正文 '+number(chars)+' 字符 · 前缀 '+number(prefixChars)+' 字符';
      b.title=label;
      b.setAttribute('aria-label',label);
      b.dataset.id=r.id;
      b.classList.toggle('peak',chars===peak);
      const newDay=!index||day(visible[index-1])!==day(r);
      const tick=!singleDay&&newDay?date(r.start,false):date(r.start).split(' ')[1];
      const value=chars<10000?chars:chars<1e8?+(chars/10000).toFixed(1)+'万':+(chars/1e8).toFixed(1)+'亿';
      b.innerHTML='<span class="well"><span class="bar" style="height:'+width(chars,peak)+'"><span>'+value+
        '</span></span></span><span class="tick">'+tick+'</span>';
      b.onclick=()=>{selectedId=selectedId===r.id?'':r.id;promptDetails();};
      return b;
    }));
    promptDetails();
    if(focused) [...bars.children].find(b=>b.dataset.id===focused)?.focus({preventScroll:true});
  }
  $('promptReset').onclick=()=>{selectedId='';promptDetails();};
  function changePage(step) {
    selectedId='';
    page+=step;
    promptChart();
  }
  $('olderPrompts').onclick=()=>changePage(1);
  $('newerPrompts').onclick=()=>changePage(-1);

  function drawPrompts() {
    const main=records.filter(mainCall);
    prompts=main.filter(r=>r.promptStats);
    put('promptCoverage',main.length?prompts.length+' / '+main.length+' 次已记录':'');
    $('promptContent').hidden=!prompts.length;
    $('promptEmpty').hidden=!!prompts.length;
    if(!prompts.length) {
      put('promptEmpty',main.length?'当前范围没有已记录的长度。新调用发送时开始统计，旧记录不读取原文。':'当前范围内没有可识别的主会话调用。');
      $('promptBars').replaceChildren();
      selectedId='';
      page=0;
      return;
    }
    const idx=prompts.findIndex(r=>r.id===selectedId);
    if(idx<0) selectedId='';
    page=idx>=0?Math.floor(idx/pageSize):Math.min(page,Math.ceil(prompts.length/pageSize)-1);
    promptChart();
  }

  function drawGroups() {
    const groups=distribution(records,byModel);
    $('byProject').setAttribute('aria-pressed',String(!byModel));
    $('byModel').setAttribute('aria-pressed',String(byModel));
    $('byProject').title=project?'返回全部项目':'按项目查看用量';
    put('groupLabel',byModel?'模型与档位':'项目');
    $('distributionEmpty').hidden=!!groups.length;
    $('usageTable').hidden=!groups.length;
    $('moreGroups').hidden=groups.length<=5;
    $('moreGroups').setAttribute('aria-expanded',String(expanded));
    put('moreGroups',expanded?'收起':'查看全部 '+groups.length+' 项');
    $('usageRows').replaceChildren(...(expanded?groups:groups.slice(0,5)).map(g=>{
      const row=document.createElement('tr');
      const avg=g.total==null?null:Math.round(g.total/g.measured);
      const name=byModel?'<span class="usageName">'+esc(g.name)+' <small>'+esc(g.effort?.toUpperCase()??'—')+'</small></span>':
        '<button class="usageName">'+icon('folder')+'<span>'+esc(g.name)+'</span></button>';
      row.innerHTML='<td>'+name+'</td><td><div class="usageRatio"><div class="usageTrack"><div style="width:'+
        width(g.total,summary.total)+'"></div></div>'+esc(share(g.total,summary.total))+'</div></td>'+
        '<td title="'+number(g.total)+' Token"><b>'+amount(g.total)+'</b></td>'+
        '<td title="'+g.measured+' 次有用量">'+number(g.calls)+'</td><td>'+amount(avg)+'</td>'+
        '<td title="'+g.cache.count+' 次有缓存明细">'+esc(share(g.cache.cached,g.cache.input))+'</td>';
      if(!byModel) {
        const button=row.querySelector('button');
        button.title=g.name+' · 查看模型与档位';
        button.onclick=()=>selectProject(g.name);
      }
      return row;
    }));
  }
  $('byProject').onclick=()=>{
    if(project) return selectProject('');
    byModel=false;expanded=false;drawGroups();
  };
  $('byModel').onclick=()=>{byModel=true;expanded=false;drawGroups();};
  $('moreGroups').onclick=()=>{expanded=!expanded;drawGroups();};

  function drawCache({count,cached,input}) {
    $('cacheContent').hidden=!count;
    put('cacheCoverage',count?count+' / '+records.length+' 次有明细 · 已缓存占比 '+share(cached,input):'暂无缓存明细');
    $('cacheMeter').style.width=width(cached,input);
    for(const [id,n] of [['cacheHit',cached],['cacheMiss',input-cached]]) {
      put(id,amount(n)+' Token');
      $(id).title=number(n)+' Token';
    }
  }

  return (rows,totals,filter)=>{
    const next=JSON.stringify(filter);
    if(scope!==next) {
      if(project!==filter.project) byModel=!!filter.project;
      project=filter.project;
      scope=next;
      selectedId='';
      page=0;
      expanded=false;
    }
    records=rows;
    summary=totals;
    drawPrompts();
    drawGroups();
    drawCache(totals.cache);
  };
}
