// Optional local layout and interaction test. Uses the bundled dashboard and
// a host fixture, never a real account, model, project switch or local settings.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {defaultPromptPrefix} from '../src/delegation.mjs';
import {defaults,defaultDescription} from '../src/settings.mjs';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE?pathToFileURL(process.env.PLAYWRIGHT_MODULE):'playwright');
const html=fs.readFileSync('dist/app.html','utf8');
const output='dist/dashboard-preview';
fs.mkdirSync(output,{recursive:true});

function host({html,initial,previous}) {
  const panel=document.querySelector('iframe');
  const now=Date.now(),minute=60000;
  const ago=d=>{const date=new Date(now);date.setDate(date.getDate()-d);return +date;};
  const session=i=>String(i).padStart(16,'0');
  function row(i,title,project,day,input,output,status='completed',group=i) {
    const start=ago(day)-(i*minute);
    const running=status==='running',bad=status==='warning'||status==='command_failed';
    const succeeded=status==='command_failed'?0:3;
    return {id:'a'+String(i).padStart(7,'0')+'-1111-4111-8111-111111111111',session:session(group),source:'desktop',
      title,project,start,end:running?null:start+41000,status,effort:'max',requested:'max',reason:'verified_session',mode:'exec',
      activity:running?'command_execution':'finishing',model:'gpt-6.3-astra',lastEventAt:start+30000,lane:0,route:'resume',
      plan:running?{done:3,total:5}:undefined,hasTimeline:true,replyAt:running?null:start+38000,
      tokens:input==null?null:{input,output,cached:Math.floor(input*.8),reasoning:0},commandStats:{succeeded,failed:bad?1:0,unknown:0},
      commands:succeeded+(bad?1:0),timeline:{stages:[{kind:'starting',at:start,end:start+4000},
        {kind:'command_execution',at:start+4000,end:running?null:start+36000,code:bad?1:0},
        ...running?[]:[{kind:'finishing',at:start+38000,end:start+41000}]]}};
  }
  const long='ExampleProject'+'LongDirectoryName'.repeat(5);
  let rows=[
    row(1,'AgyDex · Hot Update','AgyDex',0,null,null,'running'),
    row(2,'AgyDex · 验证任务热更新','AgyDex',0,24050,165,'completed',12),
    row(3,'AgyDex · 验证任务热更新','AgyDex',0,24389,470,'completed',12),
    row(4,'支付超时排查','Checkout',0,14560,825,'warning',24),
    row(5,'支付超时排查','Checkout',0,18698,1102,'command_failed',24),
    row(6,'核对模型调用结果与执行时间','AgyDex',1,22553055,129500,'failed'),
    row(7,long,long,2,1403009,13342,'blocked'),
    row(8,'旧记录','AgyDex',3,null,null)
  ];
  rows[7].total=90000;
  rows[1].commandStats={succeeded:2,failed:1,unknown:0};
  const demo=rows[1].start;
  const demoSteps=[
    ['starting',0,4],['command_execution',4,6,0,'对比代码差异','updates.mjs','git diff'],
    ['command_execution',8,14,1,'运行测试','updates.test.mjs','node --test'],
    ['file_change',17,18,null,'修改文件','updates.mjs'],
    ['file_change',20,21,null,'新增文件','rollback.test.mjs'],
    ['command_execution',22,37,0,'运行测试',null,'npm test'],['finishing',38,41]
  ].map(([kind,at,end,code,label,target,tool])=>({kind,at:demo+at*1000,end:demo+end*1000,code,label,target,tool}));
  delete rows[1].timeline;
  rows[6].replyAt=null;
  for(const [i,chars] of [840,1620,465,2380,1280,710].entries()) {
    rows[i].promptStats={chars,prefixChars:i%3?0:156,estimatedTokens:Math.ceil(chars*.62)};
  }
  rows[3].effort='high';
  rows[6].tokens.cached=null;
  const settings={...initial,revision:'0'};
  const config={settings,defaults:{...settings},models:[{model:settings.model,levels:['xhigh','max']}]};
  const projects=['AgyDex','Checkout',long].map((name,i)=>({name,roots:['C:/Projects/'+name],id:i+'',enabled:!i,revision:'test'}));
  let quota={limits:[{left:92,minutes:10080,reset:now+604800000}],updated:now},queue=[];
  let changes,updateResult,broken=false;
  const updateCalls=[],textReads=[];
  window.fixture={
    textReads,hold:false,unavailable:false,
    theme:theme=>panel.contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/host-context-changed',params:{theme}},'*'),
    palette:variables=>panel.contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/host-context-changed',params:{styles:{variables}}},'*'),
    load:value=>{rows=value;},
    analysis:()=>{
      const names=['AgyDex','Research Lab','Web Studio','Notes','Playground','Sandbox'];
      rows=Array.from({length:25},(_,i)=>{
        const p=[0,1,2,0,3,1,0,2,4,1,0,5][i%12];
        const chars=[1480,1830,650,930,3960,1140,710,1280,2380,465,1620,840][i%12];
        const input=14500000-Math.floor(i/4)*1800000-p*500000;
        const r=row(i+1,names[p]+' · '+(i+1),names[p],Math.floor(i/4),input,34000+i*1200);
        r.start-=i%4*3600000;
        r.end=r.start+1220000+15000*i;
        r.promptStats={chars,prefixChars:i%3===2?156:0,estimatedTokens:Math.ceil(chars*.55)};
        r.tokens.cached=Math.round(input*(.92-p*.06));
        return r;
      });
    },
    active:()=>{rows[0].plan.done=4;changes=[rows[0]];},
    returned:()=>{Object.assign(rows[0],{replyAt:now-1000,activity:'finishing'});changes=[rows[0]];},
    finished:()=>{rows[0]=row(1,'AgyDex · Hot Update','AgyDex',0,1200,80);changes=[rows[0]];},
    queue:(reason='resource',project=long)=>{queue=[{id:'12345678-1111-4111-8111-111111111111',project,
      title:'核对安装包',queuedAt:now-23000,queueReason:reason}];},
    paired:(alias='检查会话卡片')=>{
      window.fixture.queue('resource','AgyDex');
      queue.push({id:'98765432-1111-4111-8111-111111111111',project:'AgyDex',title:'原始名称',alias,
        queuedAt:now-14000,queueReason:'capacity'});
      if(!alias) delete queue[1].title;
    },
    promote:()=>{
      const next=row(0,queue[0].title,queue[0].project,0,null,null,'running',9);
      next.id=queue[0].id;
      next.queuedAt=queue[0].queuedAt;
      queue=[];
      rows.unshift(next);
      changes=[next];
    },
    quota:value=>{quota=value;},
    idle:()=>{rows=rows.slice(1);queue=[];},
    updates:value=>{updateResult=value;},updateCalls,projects,settings,
    breakPanel:value=>{broken=value;},connections:0,panelReads:0
  };
  addEventListener('message',({source,data:d})=>{
    if(source!==panel.contentWindow)return;
    const reply=result=>source.postMessage({jsonrpc:'2.0',id:d.id,result},'*');
    if(d.method==='ui/initialize'){
      window.fixture.connections++;
      reply({protocolVersion:d.params.protocolVersion,hostInfo:{name:'test',version:'1'},hostCapabilities:{serverTools:{}},hostContext:{theme:'light'}});
    }
    if(d.method!=='tools/call')return;
    const {name,arguments:a}=d.params;
    let result;
    if(name==='agydex_stats') {
      if(a.view==='dashboard'){
        window.fixture.panelReads++;
        const version=updateResult.current;
        const next=html.replaceAll(/1\.0\.\d{10}/g,version).replace('id="dashboard"','id="dashboard" data-release="'+version+'"')
          .replace('</style>','body{--loaded: "'+version+'"}</style>');
        const dashboardHtml=broken?next.replace(/<script>[\s\S]+<\/script>/,'<script>void 0<\/script>'):next;
        return reply({content:[],structuredContent:{...config,version},_meta:{dashboardHtml,agydexRuntime:{version}}});
      }
      if(a.view==='timeline'){
        const row=rows.find(r=>r.id===a.callId);
        if(row===rows[1]&&!row.timeline) {
          const stages=demoSteps.map(({kind,at,end,code})=>({kind,at,end,code}));
          const callDetail={timeline:{stages:demoSteps},expires:Date.now()+600000};
          return reply({content:[],structuredContent:{timeline:{stages}},_meta:{callDetail}});
        }
        return reply({content:[],structuredContent:{timeline:row?.timeline}});
      }
      if(a.view==='progress'){
        if(window.fixture.noFeed)return reply({content:[],structuredContent:{available:false}});
        const feed={blocks:[{kind:'commentary',at:now-24000,text:'已完成热更新检查，正在核对面板重载后的任务状态。'},
          {kind:'actions',at:now-20000,commands:3,files:2,edits:2}]};
        return reply({content:[],structuredContent:{available:true},_meta:{callDetail:{feed}}});
      }
      if(a.view==='answer'||a.view==='instruction'){
        window.fixture.textReads.push(a);
        const text=(a.view==='answer'?'回复内容':'原始指令')+' '+a.callId.slice(0,8)+' <b>纯文本</b>';
        const deliver=()=>reply({content:[],structuredContent:{available:true},_meta:{callDetail:{text,expires:Date.now()+(window.fixture.ttl??600000)}}});
        if(window.fixture.unavailable)return reply({content:[],structuredContent:{available:false}});
        if(window.fixture.hold){window.fixture.deliver=deliver;return;}
        return deliver();
      }
      if(a.view==='activity'){
        result={stamp:'fresh',queue,changes,removed:[]};
        changes=undefined;
      }else result={history:{rows,stamp:'recent',queue},settings:config,account:quota,projects:{projects},
        policy:{version:'0.180.0-alpha.5.1',login:'logged-in',compatible:true,source:'PATH'}}[a.view];
    }else if(name==='agydex_update'){
      updateCalls.push(a);
      return reply({content:[],structuredContent:updateResult,_meta:{ticket:'test-confirmation'}});
    }else if(name==='agydex_switch'){
      projects.find(p=>p.id===a.id).enabled=a.enabled;
      result={projects};
    }else if(name==='agydex_settings'){
      Object.assign(settings,a);
      result=config;
    }else if(name==='agydex_alias'){
      for(const r of rows)if(r.session===a.session)r.alias=a.alias;
      result={alias:a.alias};
    }else throw Error('unexpected call '+name);
    const cliPath='C:\\Program Files\\Codex\\resources\\codex.exe';
    reply({content:[],structuredContent:result,...(a.view==='policy'?{_meta:{cliPath}}:{})});
  });
  panel.srcdoc=previous||html;
}
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN});
try {
  const page=await browser.newPage({viewport:{width:1024,height:1040}});
  await page.clock.setFixedTime(new Date(2026,11,30,17,32));
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(4500);
  await page.setContent('<style>body{margin:0}iframe{border:0;width:100%;height:100vh}</style><iframe></iframe>');
  const initial={...defaults,effortMode:'max'};
  initial.description=defaultDescription(initial);
  await page.evaluate(host,{html,initial});
  const frame=page.frameLocator('iframe');
  const loc=sel=>frame.locator(sel);
  const click=sel=>loc(sel).first().click();
  const choose=(sel,val)=>loc(sel).selectOption(val);
  const go=async tab=>{
    if(!await loc('[data-tab='+tab+']').isVisible())await click('#preferences');
    await click('[data-tab='+tab+']');
  };
  const setWidth=width=>page.setViewportSize({width,height:2000});
  async function checkRow(selector,open=false) {
    const summary=loc(selector).first();
    await page.mouse.move(0,0);
    if(!open)await summary.hover();
    assert.ok(await summary.evaluate((el,open)=>{
      const row=el.parentElement,style=getComputedStyle(el);
      const outer=row.getBoundingClientRect(),inner=el.getBoundingClientRect();
      const transparent=node=>getComputedStyle(node).backgroundColor==='rgba(0, 0, 0, 0)';
      return row.open===open&&el.matches(':hover')!==open&&
        inner.top-outer.top-row.clientTop===4&&(open||outer.bottom-inner.bottom===4)&&
        style.paddingInline==='12px'&&style.borderRadius==='6px'&&style.boxShadow==='none'&&
        !transparent(el)&&transparent(row)&&(!open||transparent(row.lastElementChild));
    },open),selector+(open?' open':' hover'));
  }
  async function checkSegments(active) {
    const button=loc(active);
    assert.equal(await button.getAttribute('aria-pressed'),'true');
    assert.ok(await loc('#'+await button.getAttribute('aria-controls')).isVisible());
    assert.ok(await button.evaluate(el=>{
      const track=el.parentElement;
      return track.matches('.segmented')&&track.querySelectorAll('[aria-pressed=true]').length===1&&
        getComputedStyle(el,'::after').content==='none'&&
        getComputedStyle(el).backgroundColor!==getComputedStyle(track).backgroundColor&&
        parseFloat(getComputedStyle(track).borderRadius)>0&&track.offsetHeight<40;
    }),active);
    assert.ok(await loc('header nav [aria-pressed=true]').evaluate(el=>getComputedStyle(el,'::after').content!=='none'));
  }
  async function checkUsageView(){
    assert.ok(await loc('#usage').isVisible());
    assert.ok(await loc('#scope .filters').isVisible());
    for(const id of ['historyTabs','records','session','status']){
      assert.equal(await loc('#'+id).isVisible(),false,id+' visible on Usage');
    }
    assert.equal(await loc('#log [data-call]').count(),0);
  }
  async function settingsPreview(label){
    await page.mouse.move(0,0);
    const box=await loc('.preferences').boundingBox();
    await page.screenshot({path:output+'/'+label+'.png',clip:{x:0,y:0,width:1024,height:Math.ceil(box.y+box.height+12)}});
  }
  const shot=async label=>{
    await page.mouse.move(0,0);
    await loc('main').screenshot({path:output+'/'+label+'.png'});
  };
  async function check(label) {
    const issues=await loc('body').evaluate(el=>{
      const errors=[];
      const width=document.documentElement.clientWidth;
      if(el.scrollWidth>width+1)errors.push('page='+el.scrollWidth);
      for(const node of el.querySelectorAll('header,nav,.filters,.picker,.row,.sessionStats,.session>summary,.fold,.sessionCalls,#cliPath,#cliLocation summary,.task,.taskStats,.taskMeta,.callRow,.callBody,.detailBar,.switch,.grid,.numbers>div,.metrics,.projectRow,.editorFoot,.between,.tick,.state,.step,.bar span,#account,.segmented,button')){
        const b=node.getBoundingClientRect();
        if(!b.width)continue;
        if(b.left<-1||b.right>width+1||node.scrollWidth>node.clientWidth+2)errors.push(node.id||node.className||node.tagName);
      }
      return errors;
    });
    if(issues.length)errors.push(label+' '+issues.join(', '));
  }
  await loc('#remaining').filter({hasText:'92%'}).waitFor();
  await loc('#tasks summary').waitFor();
  assert.deepEqual(await loc('header nav button').allTextContents(),['任务','用量','设置']);
  assert.equal(await loc('#usage').isVisible(),false);
  assert.equal(await loc('#log .callRow').count(),7);
  assert.equal(await loc('#more,#back,#recordTitle').count(),0);
  assert.equal(await loc('#historyCount').innerText(),'8 次调用');
  assert.equal(await loc('#historyTabs .segmented #historyCount').count(),0);
  assert.ok(await loc('#session').isVisible()&&await loc('#status').isVisible());
  assert.equal(await loc('#log .state.running').count(),0);
  assert.match(await loc('.taskMeta').innerText(),/AgyDex · gpt-6.3-astra · MAX/);
  await shot('first-load');
  await checkRow('.callRow');
  await click('.callRow');
  const call=loc('#log [data-call]').first();
  const pane=name=>call.locator('[data-pane="'+name+'"]');
  const switchTab=name=>call.locator('button[aria-controls$="-'+name+'"]').click();
  const reads=()=>page.evaluate(()=>window.fixture.textReads.map(a=>a.view));
  await pane('progress').locator('.commentary').waitFor();
  await checkRow('.callRow',true);
  assert.deepEqual(await call.locator('.switch button').allTextContents(),['进展','时间线','结果','Prompt','明细']);
  assert.equal(await pane('facts').isVisible(),false);
  assert.equal(await call.locator('.stepsLog').count(),0);
  await shot('call-progress');
  await setWidth(400);
  await check('progress 400');
  await shot('call-progress-narrow');
  await setWidth(1024);
  await switchTab('steps');
  await pane('steps').locator('.stepsLog').waitFor();
  await shot('call-timeline');
  const steps=pane('steps');
  await setWidth(400);
  await check('timeline 400');
  await page.mouse.move(0,0);
  await call.screenshot({path:output+'/timeline-400.png'});
  await steps.locator('button[data-mode=files]').click();
  assert.equal(await steps.locator('li').count(),2);
  assert.match(await steps.innerText(),/rollback\.test\.mjs/);
  await steps.locator('button[data-mode=nonzero]').click();
  assert.equal(await steps.locator('li').count(),1);
  assert.match(await steps.innerText(),/退出码 1/);
  await steps.locator('button[data-mode=slow]').click();
  assert.match(await steps.locator('li').first().innerText(),/npm test/);
  await setWidth(320);
  await check('timeline 320');
  await setWidth(1024);
  await switchTab('facts');
  assert.equal(await steps.textContent(),'');
  assert.match(await pane('facts').innerText(),/输入 24,050/);
  assert.deepEqual(await reads(),[]);
  await switchTab('instruction');
  await pane('instruction').filter({hasText:'原始指令 a0000002'}).waitFor();
  assert.equal(await pane('instruction').locator('b').count(),0);
  await call.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:text=>{window.clip=text;}}}));
  await call.locator('.detailCopy').click();
  assert.equal(await call.evaluate(()=>window.clip),await pane('instruction').textContent());
  await switchTab('answer');
  await pane('answer').filter({hasText:'回复内容 a0000002'}).waitFor();
  assert.equal(await pane('instruction').textContent(),'');
  await loc('.callRow').nth(1).click();
  await loc('#log [data-call]').nth(1).locator('button[aria-controls$="-instruction"]').click();
  await loc('#log [data-call]').nth(1).locator('pre').filter({hasText:'原始指令 a0000003'}).waitFor();
  assert.match(await pane('answer').innerText(),/回复内容 a0000002/);
  for(const width of [400,355,320]){await setWidth(width);await check('copy '+width);}
  await setWidth(1024);
  await loc('.callRow').nth(1).click();
  await click('.callRow');
  await call.locator('.callBody').waitFor({state:'hidden'});
  await page.evaluate(()=>{window.fixture.noFeed=true;});
  await click('.callRow');
  await pane('progress').waitFor();
  await pane('progress').locator('.actions').filter({hasText:'已运行 3 条命令'}).waitFor();
  assert.equal(await pane('answer').textContent(),'');
  assert.deepEqual(await reads(),['instruction','answer','instruction']);
  await page.evaluate(()=>{window.fixture.noFeed=false;window.fixture.ttl=400;});
  await switchTab('answer');
  await pane('answer').filter({hasText:'回复内容'}).waitFor();
  await pane('answer').filter({hasText:'记录已过期'}).waitFor();
  assert.equal(await call.locator('.detailCopy').isVisible(),false);
  await page.evaluate(()=>{window.fixture.unavailable=true;window.fixture.ttl=undefined;});
  await switchTab('answer');
  await pane('answer').filter({hasText:'未找到'}).waitFor();
  assert.equal(await call.locator('.detailCopy').isVisible(),false);
  await page.evaluate(()=>{window.fixture.unavailable=false;window.fixture.hold=true;});
  await switchTab('instruction');
  await page.waitForFunction(()=>window.fixture.deliver!==undefined);
  await switchTab('steps');
  await page.evaluate(()=>{window.fixture.deliver();window.fixture.hold=false;});
  await pane('steps').waitFor();
  assert.equal(await pane('instruction').textContent(),'');
  await click('.callRow');
  await page.evaluate(()=>window.fixture.palette({'--color-background-primary':'#18161c','--color-text-primary':'#dad4e4','--font-sans':'"Segoe UI"'}));
  await loc('html[data-theme=dark]').waitFor();
  assert.deepEqual(await loc('body').evaluate(b=>[getComputedStyle(b).backgroundColor,getComputedStyle(b).color]),['rgb(24, 22, 28)','rgb(218, 212, 228)']);
  await go('settings');
  await click('#themeLight');
  assert.equal(await loc('body').evaluate(b=>getComputedStyle(b).backgroundColor),'rgb(249, 246, 241)');
  await click('#followTheme');
  await loc('html[data-theme=dark]').waitFor();
  await page.evaluate(()=>window.fixture.theme('light'));
  await loc('html[data-theme=light]').waitFor();
  await go('tasks');
  assert.equal(await loc('body').evaluate(b=>getComputedStyle(b).backgroundColor),'rgb(249, 246, 241)');
  const live=loc('#tasks [data-call]').first();
  const livePane=name=>live.locator('[data-pane="'+name+'"]');
  const liveTab=name=>live.locator('button[aria-controls$="-'+name+'"]');
  const baseline=await reads();
  await checkRow('#tasks summary');
  await click('#tasks summary b');
  await livePane('progress').locator('.commentary').waitFor();
  await checkRow('#tasks summary',true);
  assert.equal(await loc('[data-tab=tasks]').getAttribute('aria-pressed'),'true');
  assert.equal(await loc('#dashboard').getAttribute('data-view'),'tasks');
  assert.equal(await loc('#tasks summary button').count(),0);
  assert.deepEqual(await live.locator('.switch button').allTextContents(),['进展','时间线','结果','Prompt','明细']);
  await shot('live-card');
  await setWidth(400);
  await shot('live-card-narrow');
  await setWidth(320);
  await check('live card 320');
  await liveTab('steps').click();
  await livePane('steps').locator('.stepsLog .live').waitFor();
  await livePane('steps').locator('.stepsLog').focus();
  await page.evaluate(()=>window.fixture.active());
  await loc('.taskStats progress[value="4"]').waitFor();
  assert.ok(await livePane('steps').locator('.stepsLog').evaluate(el=>el===document.activeElement));
  assert.ok(await livePane('steps').isVisible());
  await check('live timeline 320');
  await liveTab('facts').click();
  assert.match(await livePane('facts').innerText(),/命令 3 条/);
  await liveTab('answer').click();
  assert.match(await livePane('answer').innerText(),/仍在执行/);
  assert.deepEqual(await reads(),baseline);
  await liveTab('instruction').click();
  await livePane('instruction').filter({hasText:'原始指令 a0000001'}).waitFor();
  await live.locator('.detailCopy').click();
  assert.equal(await live.evaluate(()=>window.clip),await livePane('instruction').textContent());
  await check('live prompt 320');
  await setWidth(1024);
  await click('#refresh');
  await loc('#refresh:enabled').waitFor();
  await click('#grouped');
  assert.equal(await loc('#historyCount').innerText(),'8 次调用');
  const sameSession=loc('#log .session').filter({hasText:'AgyDex · Hot Update'});
  await sameSession.locator(':scope>summary').click();
  await sameSession.locator('[data-call]>summary').click();
  await sameSession.locator('button[aria-controls$="-steps"]').click();
  await sameSession.locator('.stepsLog').waitFor();
  const ids=await loc('.callBody [id]').evaluateAll(nodes=>nodes.map(n=>n.id));
  assert.equal(ids.length,new Set(ids).size);
  assert.match(await livePane('instruction').innerText(),/原始指令 a0000001/);
  assert.deepEqual(await reads(),[...baseline,'instruction']);
  await click('#chronological');
  await choose('#status','running');
  assert.equal(await loc('#log .callRow .state.running').count(),1);
  assert.equal(await loc('#historyCount').innerText(),'1 次调用');
  await choose('#status','');
  await live.locator('summary').press('Space');
  await live.locator('.callBody').waitFor({state:'hidden'});
  await live.locator('summary').press('Enter');
  await livePane('progress').waitFor();
  assert.equal(await livePane('instruction').textContent(),'');
  await choose('#project','Checkout');
  await choose('#period','30');
  assert.equal(await loc('.callRow').count(),2);
  assert.equal(await live.locator('summary b').innerText(),'AgyDex · Hot Update');
  await live.locator('summary>svg:last-of-type').click();
  await live.locator('.callBody').waitFor({state:'hidden'});
  await live.locator('summary b').click();
  await livePane('progress').waitFor();
  assert.equal(await loc('#project').inputValue(),'Checkout');
  assert.equal(await loc('#period').inputValue(),'30');
  assert.equal(await loc('#session option').count(),2);
  await choose('#session','0000000000000024');
  assert.equal(await loc('#log .callRow').count(),2);
  await choose('#status','completed');
  await go('usage');
  await checkUsageView();
  assert.equal(await loc('#project').inputValue(),'');
  assert.equal(await loc('#period').inputValue(),'7');
  await choose('#project','Checkout');
  await choose('#period','1');
  await click('#refresh');
  await loc('#refresh:enabled').waitFor();
  await checkUsageView();
  assert.equal(await loc('#calls').innerText(),'2 次');
  assert.ok(await loc('#chart').isVisible());
  await go('tasks');
  assert.deepEqual(await loc('.callRow .state').allTextContents(),['已完成','已完成']);
  assert.equal(await loc('#review').count(),0);
  assert.equal(await loc('#session').inputValue(),'0000000000000024');
  assert.equal(await loc('#status').inputValue(),'completed');
  await choose('#session','');
  await click('#grouped');
  assert.equal(await loc('#project').inputValue(),'Checkout');
  assert.equal(await loc('#period').inputValue(),'30');
  await choose('#status','other');
  assert.equal(await loc('#log [data-call]').count(),0);
  await choose('#status','completed');
  assert.equal(await loc('#log [data-call]').count(),2);
  assert.equal(await loc('#log [data-call][open]').count(),0);
  assert.equal(await loc('.session>summary>.fold').first().innerText(),'展开');
  await checkRow('.session>summary');
  await click('.session>summary');
  await checkRow('.session>summary',true);
  assert.equal(await loc('.session>summary>.fold').first().innerText(),'收起');
  assert.equal(await loc('#log [data-call]>summary>.fold').first().innerText(),'详情');
  await checkRow('.sessionCalls summary');
  await click('#log [data-call]>summary');
  await checkRow('.sessionCalls summary',true);
  assert.equal(await loc('#log [data-call]>summary>.fold').first().innerText(),'收起');
  assert.equal(await loc('#log [data-call][open]').count(),1);
  await click('#log [data-call][open] button[aria-controls$="-facts"]');
  assert.match(await loc('#log [data-call][open] .breakdown').innerText(),/主线程 · 续接/);
  assert.match(await loc('#log [data-call][open] .callStats').innerText(),/非零退出 1/);
  await click('#log [data-call][open] button[aria-controls$="-steps"]');
  await loc('#log [data-call][open] .traceFilters').first().waitFor();
  assert.match(await loc('#log [data-call][open] .stepsLog .problem').innerText(),/退出码 1/);
  assert.match(await loc('#log [data-call][open] .stepsLog li:last-child').innerText(),/已完成/);
  await shot('command-details');
  await click('#chronological');
  await choose('#status','');
  assert.equal(await loc('#log [data-call][open]').count(),0);
  assert.equal(await loc('[data-tab=tasks]').getAttribute('aria-pressed'),'true');
  assert.equal(await loc('#period').inputValue(),'30');
  await choose('#project','');
  await choose('#period','7');
  await click('#grouped');
  await loc('.session').first().waitFor();
  const alias=loc('[data-alias]').first();
  const aliasOpacity=()=>alias.evaluate(b=>getComputedStyle(b).opacity);
  await page.mouse.move(0,0);
  assert.equal(await aliasOpacity(),'0');
  const firstSession=loc('.session>summary').first();
  const bounds=await firstSession.boundingBox();
  await firstSession.hover();
  assert.equal(await aliasOpacity(),'1');
  assert.deepEqual(await firstSession.boundingBox(),bounds);
  await alias.click();
  await loc('#aliasDialog').waitFor();
  await click('#aliasCancel');
  await page.mouse.move(0,0);
  await firstSession.press('Tab');
  assert.ok(await alias.evaluate(b=>b===document.activeElement));
  assert.equal(await aliasOpacity(),'1');
  await alias.press('Enter');
  await loc('#aliasDialog').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await loc('.session[open]').count(),0);
  await click('#chronological');
  await go('usage');
  await checkUsageView();
  assert.equal(await loc('#project').inputValue(),'Checkout');
  assert.equal(await loc('#period').inputValue(),'1');
  await choose('#project','');
  await choose('#period','7');
  await click('#usageInfo');
  assert.match(await loc('#usageDetails').innerText(),/1 次仅总数/);
  await click('#usageInfo');
  const beforeAnalysis=await reads();
  assert.equal(await loc('#promptBars button').count(),6);
  assert.equal(await loc('#promptLength').innerText(),'1,216');
  assert.equal(await loc('#bodyShare').innerText(),'95.9%');
  assert.match(await loc('#promptBasis').innerText(),/5 次有输入明细/);
  assert.match(await loc('#cacheCoverage').innerText(),/5 \/ 8 .*80%/);
  await click('#promptBars button');
  assert.equal(await loc('#promptLength').innerText(),'710');
  assert.equal(await loc('#bodyShare').innerText(),'100%');
  await click('#refresh');
  await loc('#refresh:enabled').waitFor();
  assert.equal(await loc('#promptLength').innerText(),'710');
  await click('#promptReset');
  await click('#byModel');
  await checkSegments('#byModel');
  assert.equal(await loc('#usageRows tr').count(),2);
  await click('#byProject');
  await loc('#usageRows button').filter({hasText:'Checkout'}).click();
  assert.equal(await loc('#project').inputValue(),'Checkout');
  assert.equal(await loc('#byModel').getAttribute('aria-pressed'),'true');
  assert.equal(await loc('#promptBars button').count(),2);
  await click('#byProject');
  assert.equal(await loc('#project').inputValue(),'');
  await loc('#bars button').nth(4).click();
  assert.equal(await loc('#calls').innerText(),'1 次');
  assert.ok(await loc('#promptEmpty').isVisible());
  assert.ok(await loc('#cacheContent').isHidden());
  assert.equal(await loc('#usageRows tr').count(),1);
  await choose('#measure','uncached');
  assert.match(await loc('#legend').innerText(),/未提供/);
  await click('#clearBucket');
  assert.equal(await loc('#calls').innerText(),'8 次');
  await choose('#measure','tokens');
  assert.deepEqual(await reads(),beforeAnalysis);
  for(const theme of ['light','dark']){
    await page.evaluate(t=>window.fixture.theme(t),theme);
    await loc('html[data-theme="'+theme+'"]').waitFor();
    for(const tab of ['tasks','usage','by-session','access','settings','policy']){
      await setWidth(1024);
      await go(tab==='by-session'?'tasks':tab);
      if(['access','policy','settings'].includes(tab))await checkSegments('#secondary [data-tab='+tab+']');
      if(tab==='tasks')await click('#chronological');
      if(tab==='usage')await checkUsageView();
      if(tab==='access')await loc('.projectRow').first().waitFor();
      if(tab==='policy'){
        await loc('#login').filter({hasText:'已登录'}).waitFor();
        assert.match(await loc('#cliSource').innerText(),/PATH/);
        if(!await loc('#cliPath').isVisible())await click('#cliLocation summary');
        assert.match(await loc('#cliPath').innerText(),/codex\.exe$/);
        await page.mouse.move(0,0);
        await loc('.environment').screenshot({path:output+'/environment-'+theme+'.png'});
      }
      if(tab==='by-session'){
        await click('#grouped');
        await choose('#project','');
        await choose('#status','blocked');
        assert.equal(await loc('#log [data-call]').count(),1);
        assert.equal(await loc('#log [data-call] .state').first().textContent(),'任务受阻');
        await choose('#status','other');
        assert.equal(await loc('#log [data-call]').count(),1);
        await choose('#status','');
        const session=loc('.session').filter({hasText:'验证任务热更新'});
        const summary=session.locator(':scope>summary');
        await summary.press('Enter');
        await session.locator('.sessionCalls').waitFor();
        await summary.press('Space');
        await session.locator('.sessionCalls').waitFor({state:'hidden'});
        await summary.locator('.fold').click();
        await session.locator('.sessionCalls').waitFor();
        assert.ok(await session.evaluate(el=>{
          const outer=el.getBoundingClientRect(),inside=el.querySelector('.sessionCalls').getBoundingClientRect();
          const next=el.nextElementSibling.querySelector('summary').getBoundingClientRect();
          return inside.left>outer.left&&inside.bottom<outer.bottom&&next.top-outer.bottom>=4;
        }));
        await summary.blur();
        await shot('group-'+theme);
        const start=await loc('.session').first().boundingBox(),end=await loc('.session').nth(2).boundingBox();
        await page.screenshot({path:output+'/sessions-'+theme+'.png',clip:{x:0,y:start.y-8,width:1024,height:end.y+end.height-start.y+16}});
        await session.locator('[data-call]>summary').first().click();
        const opened=session.locator('[data-call][open]');
        await opened.locator('button[aria-controls$="-instruction"]').click();
        await opened.locator('pre').filter({hasText:'原始指令'}).waitFor();
        const before=await reads();
        await summary.click();
        await page.waitForFunction(()=>!document.querySelector('iframe').contentDocument.querySelector('.session [data-call][open] pre[data-pane=instruction]').textContent);
        await summary.click();
        await opened.locator('[data-pane=progress]').waitFor();
        assert.deepEqual(await reads(),before);
        await session.locator('[data-call][open] button[aria-controls$="-steps"]').click();
        await session.locator('.stepsLog').first().waitFor();
        assert.equal(await loc('.session[open]').count(),1);
      }
      const segment={tasks:'#chronological','by-session':'#grouped',usage:'#byProject'}[tab];
      if(segment)await checkSegments(segment);
      await shot(tab+'-'+theme);
      if(tab==='settings')await settingsPreview('preferences-'+theme);
      for(const width of [1024,901,851,801,800,746,740,681,661,660,640,601,600,550,511,480,441,411,400,356,320]){
        await setWidth(width);
        await check([theme,tab,width].join(' '));
        if(width===400)await shot(tab+'-'+theme+'-narrow');
      }
    }
  }
  await go('tasks');
  await click('#chronological');
  await go('policy');
  await check('settings navigation');
  await go('access');
  await click('.projectRow button');
  await loc('#feedback').filter({hasText:'已关闭'}).waitFor();
  assert.equal(await page.evaluate(()=>window.fixture.projects[0].enabled),false);
  await go('settings');
  await click('#themeLight');
  await loc('html[data-theme=light]').waitFor();
  await choose('#idleMinutes','5');
  await loc('#description').fill('自定义工具描述');
  await click('#resetDescription');
  assert.equal(await loc('#description').inputValue(),initial.description);
  assert.equal(await loc('#promptPrefix').inputValue(),defaultPromptPrefix);
  await loc('#promptPrefix').fill('');
  assert.ok(await loc('#prefixMode').isDisabled());
  await loc('#promptPrefix').fill('用户自定义规则');
  assert.match(await loc('#prefixNotice').innerText(),/AGYDEX_BLOCKED/);
  await choose('#prefixMode','always');
  await click('#resetPromptPrefix');
  assert.equal(await loc('#promptPrefix').inputValue(),defaultPromptPrefix);
  assert.equal(await loc('#prefixMode').inputValue(),'thread');
  const custom='用户自定义规则\n'+defaultPromptPrefix;
  await loc('#promptPrefix').fill(custom);
  await choose('#prefixMode','always');
  assert.match(await loc('#prefixNotice').innerText(),/Token/);
  await go('policy');
  await choose('#maxConcurrent','4');
  await go('settings');
  assert.deepEqual(await page.evaluate(()=>window.fixture.updateCalls),[]);
  const current=(await loc('#updateVersion').innerText()).slice(1),latest='1.0.'+(Number(current.slice(4,8))+1)+'010109';
  const simulate=async value=>{
    await page.evaluate(value=>window.fixture.updates(value),value);
    await click('#checkUpdate');
    await loc('#checkUpdate:enabled').waitFor();
  };
  await simulate({current,latest:current});
  assert.match(await loc('#updateTitle').innerText(),/最新正式版/);
  await simulate({current,latest:'1.0.2000010111'});
  assert.match(await loc('#updateTitle').innerText(),/本机版本较新/);
  assert.equal(await loc('#installUpdate').isVisible(),false);
  await simulate({error:'无法连接 GitHub'});
  assert.match(await loc('#updateMessage').innerText(),/无法连接/);
  await simulate({current,latest,size:1300000});
  await loc('#installUpdate').waitFor();
  await check('update narrow');
  await shot('update-narrow');
  await setWidth(1024);
  await shot('update-available');
  await settingsPreview('confirm-update');
  assert.equal(await page.evaluate(()=>window.fixture.updateCalls.some(a=>a.action==='install')),false);
  await page.evaluate(current=>window.fixture.updates({current,installed:true}),latest);
  await click('#installUpdate');
  await loc('#dashboard[data-release="'+latest+'"]').waitFor();
  await loc('#updateMessage').filter({hasText:'已保留未保存'}).waitFor();
  assert.equal(await loc('#settings').isVisible(),true);
  assert.equal(await loc('#save').isEnabled(),true);
  assert.equal(await loc('#promptPrefix').inputValue(),custom);
  assert.equal(await loc('body').evaluate(el=>getComputedStyle(el).getPropertyValue('--loaded').replaceAll('"','').trim()),latest);
  assert.equal(await page.evaluate(()=>window.fixture.connections),1);
  assert.equal(await page.evaluate(()=>window.fixture.panelReads),1);
  assert.equal(await loc('#updateVersion').innerText(),'v'+latest);
  assert.deepEqual(await page.evaluate(()=>window.fixture.updateCalls.at(-1)),{action:'install',ticket:'test-confirmation'});
  await page.setViewportSize({width:400,height:620});
  assert.ok(await loc('#save').evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight));
  await setWidth(320);
  await go('policy');
  assert.equal(await loc('#maxConcurrent').inputValue(),'4');
  assert.equal(await page.evaluate(()=>window.fixture.settings.maxConcurrent),3);
  assert.equal(await loc('#threadMode').inputValue(),'pool');
  await choose('#threadMode','ephemeral');
  assert.match(await loc('#threadHint').innerText(),/独立执行/);
  await choose('#maxConcurrent','5');
  await click('#savePolicy');
  await go('settings');
  assert.equal(await loc('#idleMinutes').inputValue(),'5');
  assert.equal(await loc('#promptPrefix').inputValue(),custom);
  assert.equal(await loc('#prefixMode').inputValue(),'always');
  assert.equal(await page.evaluate(()=>window.fixture.settings.promptPrefix),defaultPromptPrefix);
  await click('#save');
  await loc('#saveNotice').filter({hasText:'已保存'}).waitFor();
  assert.equal(await page.evaluate(()=>window.fixture.settings.maxConcurrent),5);
  assert.equal(await page.evaluate(()=>window.fixture.settings.threadMode),'ephemeral');
  assert.equal(await page.evaluate(()=>window.fixture.settings.promptPrefix),custom);
  assert.equal(await page.evaluate(()=>window.fixture.settings.prefixMode),'always');
  await click('#resetPromptPrefix');
  await click('#discard');
  await loc('#save:disabled').waitFor();
  assert.equal(await loc('#promptPrefix').inputValue(),custom);
  const newer=latest.slice(0,-2)+'10';
  await simulate({current:latest,latest:newer,size:1300000});
  await page.evaluate(current=>{
    window.fixture.breakPanel(true);
    window.fixture.updates({current,installed:true});
  },newer);
  await click('#installUpdate');
  await loc('#retryDashboard').waitFor();
  assert.equal(await loc('#dashboard').getAttribute('data-release'),latest);
  assert.equal(await loc('#promptPrefix').inputValue(),custom);
  await check('retry narrow');
  await page.evaluate(()=>window.fixture.breakPanel(false));
  await click('#retryDashboard');
  await loc('#dashboard[data-release="'+newer+'"]').waitFor();
  assert.equal(await loc('#updateMessage').innerText(),'新版界面已加载。');
  assert.equal(await page.evaluate(()=>window.fixture.connections),1);
  assert.equal(await page.evaluate(()=>window.fixture.panelReads),3);
  assert.equal(await page.evaluate(()=>window.fixture.updateCalls.filter(c=>c.action==='install').length),2);
  await go('tasks');
  await click('#quota');
  await check('account opened');
  await page.keyboard.press('Tab');
  assert(await loc('#refreshQuota').evaluate(button=>button===document.activeElement));
  await shot('quota-narrow');
  await page.keyboard.press('Escape');
  assert.equal(await loc('#account').isVisible(),false);
  const queuedCard=loc('#tasks [data-call^="12345678"]');
  const queueTab=name=>queuedCard.locator('button[aria-controls$="-'+name+'"]');
  const queuePane=name=>queuedCard.locator('[data-pane="'+name+'"]');
  const beforeQueue=await reads();
  await page.evaluate(()=>window.fixture.paired());
  const otherQueued=loc('#tasks [data-call^="98765432"]');
  await otherQueued.locator('summary b').filter({hasText:'检查会话卡片'}).waitFor();
  assert.deepEqual(await loc('.queued summary b').allTextContents(),['核对安装包','检查会话卡片']);
  assert.equal(await loc('.queued .taskMeta').filter({hasText:'AgyDex'}).count(),2);
  await check('same project, different conversations');
  await loc('#quota').blur();
  await setWidth(400);
  await shot('queue-session-names');
  await setWidth(320);
  await page.evaluate(()=>window.fixture.paired('核对安装包'));
  await otherQueued.locator('.taskMeta').filter({hasText:'#98765432'}).waitFor();
  assert.match(await queuedCard.locator('.taskMeta').innerText(),/#12345678/);
  await check('same project, same name');
  await shot('queue-duplicate-names');
  await page.evaluate(()=>window.fixture.paired(''));
  await otherQueued.locator('summary b').filter({hasText:'未识别会话'}).waitFor();
  assert.match(await otherQueued.locator('.taskMeta').innerText(),/#98765432/);
  assert.deepEqual(await reads(),beforeQueue);
  await page.evaluate(()=>window.fixture.queue());
  await otherQueued.waitFor({state:'detached'});
  await check('queue');
  await checkRow('.queued summary');
  await click('.queued summary');
  await queuePane('progress').filter({hasText:'写入范围'}).waitFor();
  await checkRow('.queued summary',true);
  assert.deepEqual(await queuedCard.locator('.switch button').allTextContents(),['进展','时间线','结果','Prompt','明细']);
  assert.equal(await queuedCard.locator('.badge').innerText(),'等待写入');
  assert.equal(await queuedCard.locator('summary time').innerText(),'00:23');
  await check('queue expanded');
  await queueTab('steps').click();
  assert.match(await queuePane('steps').innerText(),/排队中/);
  assert.equal(await queuePane('steps').locator('[data-since]').innerText(),'23 秒');
  await queueTab('facts').click();
  assert.match(await queuePane('facts').innerText(),/核对安装包/);
  assert.match(await queuePane('facts').innerText(),/ExampleProject/);
  assert.match(await queuePane('facts').innerText(),/#12345678/);
  await queueTab('answer').click();
  assert.match(await queuePane('answer').innerText(),/正在排队/);
  assert.deepEqual(await reads(),beforeQueue);
  await queueTab('progress').click();
  for(const [reason,text] of [['thread','线程'],['effort','档位'],['starting','调度'],['capacity','并发名额']]){
    await page.evaluate(key=>window.fixture.queue(key),reason);
    await queuePane('progress').filter({hasText:text}).waitFor();
  }
  await queueTab('instruction').click();
  await queuePane('instruction').filter({hasText:'原始指令 12345678'}).waitFor();
  assert.equal(await queuePane('instruction').locator('b').count(),0);
  await check('queued prompt');
  await queuedCard.locator('summary').press('Space');
  await queuedCard.locator('.callBody').waitFor({state:'hidden'});
  await queuedCard.locator('summary').press('Enter');
  await queuePane('progress').waitFor();
  assert.equal(await queuePane('instruction').textContent(),'');
  assert.deepEqual(await reads(),[...beforeQueue,'instruction']);
  const prior=await reads();
  await live.locator('summary b').click();
  await liveTab('answer').click();
  await page.evaluate(()=>window.fixture.returned());
  await livePane('answer').filter({hasText:'回复已回传'}).waitFor();
  assert.deepEqual(await reads(),prior);
  await liveTab('answer').click();
  await livePane('answer').filter({hasText:'回复内容 a0000001'}).waitFor();
  await page.evaluate(()=>window.fixture.finished());
  await live.locator('.badge').filter({hasText:'已完成'}).waitFor();
  assert.match(await livePane('answer').innerText(),/回复内容 a0000001/);
  assert.deepEqual(await reads(),[...prior,'answer']);
  assert.equal(await live.locator('summary time').innerText(),'00:41');
  assert.equal(await loc('#log .callRow').filter({hasText:'AgyDex · Hot Update'}).count(),0);
  await live.locator('summary').click();
  await loc('#log .callRow').filter({hasText:'AgyDex · Hot Update'}).waitFor();
  assert.equal(await loc('#tasks .task:not(.queued)').count(),0);
  assert.ok(await queuePane('progress').isVisible());
  await page.evaluate(()=>window.fixture.idle());
  await click('#refresh');
  await loc('#active').waitFor({state:'hidden'});
  await go('usage');
  for(const period of ['1','30','0','7']){
    await choose('#period',period);
    await click('#bars button:last-of-type');
    await check('period '+period);
    if(period==='30')await shot('month-narrow');
  }
  await click('#clearBucket');
  const readsBeforePaging=await reads();
  await page.evaluate(()=>{
    window.fixture.analysis();
    window.fixture.settings.followTheme=true;
    window.fixture.palette({'--color-background-primary':'#ffffff','--color-text-primary':'#171b21',
      '--color-text-secondary':'#535a64','--color-border-tertiary':'#e5e7ea','--color-text-info':'#205e97'});
  });
  await click('#refresh');
  await loc('#refresh:enabled').waitFor();
  await setWidth(1136);
  assert.equal(await loc('body').evaluate(b=>getComputedStyle(b).backgroundColor),'rgb(255, 255, 255)');
  assert.equal(await loc('#promptBars button').count(),12);
  assert.equal(await loc('#promptPage').innerText(),'3 / 3');
  assert.equal(await loc('#usageRows tr').count(),5);
  await shot('usage-analysis');
  await click('#moreGroups');
  assert.equal(await loc('#usageRows tr').count(),6);
  await click('#moreGroups');
  await click('#olderPrompts');
  await click('#olderPrompts');
  assert.equal(await loc('#promptBars button').count(),1);
  assert.equal(await loc('#promptPage').innerText(),'1 / 3');
  await click('#newerPrompts');
  await click('#newerPrompts');
  await loc('#promptBars button').nth(7).click();
  assert.equal(await loc('#promptLength').innerText(),'3,960');
  await loc('#promptBars button').nth(7).evaluate(el=>el.blur());
  await shot('usage-one-prompt');
  for(const width of [800,641,640,480,400,355,320]){
    await setWidth(width);
    await check('prompt bars '+width);
    if(width===400){
      await shot('usage-analysis-narrow');
      await click('#byModel');
      await page.mouse.move(0,0);
      await checkSegments('#byModel');
      await loc('#distribution').screenshot({path:output+'/usage-segments.png'});
      await click('#byProject');
    }
  }
  await go('tasks');
  assert.equal(await loc('#log .callRow').count(),15);
  assert.equal(await loc('#historyCount').innerText(),'25 次调用');
  assert.equal(await loc('#page').innerText(),'1 / 2');
  await setWidth(1136);
  await shot('tasks-history');
  await click('#next');
  assert.equal(await loc('#log .callRow').count(),10);
  assert.equal(await loc('#page').innerText(),'2 / 2');
  await click('#grouped');
  assert.equal(await loc('#log .session').count(),15);
  await click('#next');
  assert.equal(await loc('#log .session').count(),10);
  await click('#prev');
  assert.equal(await loc('#log .session').count(),15);
  const second=loc('.session>summary').nth(1);
  await second.hover();
  for(const state of ['hover','expanded']){
    if(state==='expanded'){
      await second.click();
      await page.mouse.move(0,0);
      await second.evaluate(el=>Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished)));
    }
    const third=await loc('.session').nth(2).boundingBox();
    await page.screenshot({path:output+'/sessions-'+state+'.png',clip:{x:0,y:0,width:1136,height:Math.ceil(third.y+third.height)}});
  }
  await second.click();
  await choose('#session','0000000000000025');
  assert.equal(await loc('#log .session[open]').count(),1);
  assert.equal(await loc('#pagination').isVisible(),false);
  await setWidth(320);
  await check('filtered session 320');
  await choose('#project','AgyDex');
  assert.equal(await loc('#session').inputValue(),'');
  await choose('#project','');
  await click('#chronological');
  await setWidth(400);
  await shot('tasks-history-narrow');
  const filters=await loc('#scope').boundingBox();
  await page.screenshot({path:output+'/tasks-segments.png',clip:{x:0,y:0,width:400,height:Math.ceil(filters.y+filters.height+10)}});
  await go('policy');
  await page.mouse.move(0,0);
  const heading=await loc('#policy h2').first().boundingBox();
  await page.screenshot({path:output+'/settings-segments.png',clip:{x:0,y:0,width:400,height:Math.ceil(heading.y+heading.height+14)}});
  await go('usage');
  assert.deepEqual(await reads(),readsBeforePaging);
  await page.evaluate(()=>{window.fixture.quota({limits:[]});window.fixture.load([]);});
  await click('#refresh');
  await loc('#coverage').filter({hasText:'暂无记录'}).waitFor();
  await checkUsageView();
  assert.equal(await loc('#chart').isVisible(),false);
  await go('tasks');
  await loc('.empty').waitFor();
  await click('#quota');
  await loc('#limits').filter({hasText:'暂时无法'}).waitFor();
  await check('empty');
  // Touch users need to see and tap the alias action without a hover first.
  const touch=await browser.newPage({hasTouch:true,viewport:{width:360,height:800}});
  await touch.setContent('<style>body{margin:0}iframe{border:0;width:100%;height:100vh}</style><iframe></iframe>');
  await touch.evaluate(host,{html,initial});
  const mobile=touch.frameLocator('iframe');
  await mobile.locator('#grouped').tap();
  const touchAlias=mobile.locator('[data-alias]').first();
  assert.equal(await touchAlias.evaluate(b=>getComputedStyle(b).opacity),'1');
  await touchAlias.tap();
  await mobile.locator('#aliasDialog').waitFor();
  assert.equal(await mobile.locator('.session[open]').count(),0);
  await touch.close();
  // Exercise the actual previous dashboard's swap code against the new bundle.
  if(process.env.PREVIOUS_DASHBOARD) {
    const previous=fs.readFileSync(process.env.PREVIOUS_DASHBOARD,'utf8');
    await setWidth(1024);
    await page.setContent('<style>body{margin:0}iframe{border:0;width:100%;height:100vh}</style><iframe></iframe>');
    await page.evaluate(host,{html,initial,previous});
    await loc('#remaining').filter({hasText:'92%'}).waitFor();
    if(!await loc('[data-tab=settings]').isVisible())await click('#preferences');
    await click('[data-tab=settings]');
    const oldVersion=(await loc('#updateVersion').innerText()).slice(1);
    assert.ok(oldVersion<current);
    await loc('#promptPrefix').fill(custom);
    await go('policy');
    await choose('#maxConcurrent','4');
    await go('settings');
    await simulate({current:oldVersion,latest:current,size:1400000});
    await page.evaluate(v=>window.fixture.updates({current:v,installed:true}),current);
    await click('#installUpdate');
    await loc('#dashboard[data-release="'+current+'"]').waitFor();
    assert.equal(await loc('#promptPrefix').inputValue(),custom);
    assert.equal(await loc('#preferences').getAttribute('aria-pressed'),'true');
    await go('policy');
    assert.equal(await loc('#maxConcurrent').inputValue(),'4');
    await go('tasks');
    await loc('#tasks summary').waitFor();
    await live.locator('summary b').click();
    await livePane('progress').locator('.commentary').waitFor();
    await click('.callRow');
    await pane('progress').locator('.commentary').waitFor();
    assert.deepEqual(await reads(),[]);
    await switchTab('answer');
    await pane('answer').filter({hasText:'回复内容 a0000002'}).waitFor();
    assert.deepEqual(await reads(),['answer']);
    await go('usage');
    await checkUsageView();
    await go('tasks');
    assert.equal(await loc('#log .callRow').count(),7);
    await live.locator('summary').click();
    await liveTab('steps').click();
    await page.evaluate(()=>window.fixture.queue('resource','AgyDex'));
    await click('.queued summary');
    const queuedName=await queuedCard.locator('summary b').innerText();
    assert.equal(queuedName,'核对安装包');
    await queuePane('progress').filter({hasText:'写入范围'}).waitFor();
    await setWidth(400);
    await shot('queued-card-narrow');
    await setWidth(1024);
    await queueTab('instruction').click();
    await queuePane('instruction').filter({hasText:'原始指令 12345678'}).waitFor();
    await queuedCard.evaluate(el=>{window.beforePromotion=el;});
    await queueTab('instruction').focus();
    await page.evaluate(()=>window.fixture.promote());
    await queuedCard.locator('.badge').filter({hasText:'执行中'}).waitFor();
    assert.equal(await queuedCard.locator('summary b').innerText(),queuedName);
    assert.ok(await queuedCard.evaluate(el=>el===window.beforePromotion));
    assert.ok(await queueTab('instruction').evaluate(el=>el===document.activeElement));
    assert.match(await queuePane('instruction').innerText(),/原始指令 12345678/);
    assert.equal(await loc('#tasks [data-call][open]').count(),2);
    assert.ok(await loc('#tasks [data-call^="a0000001"] .stepsLog').isVisible());
    assert.deepEqual(await reads(),['answer','instruction']);
    await queueTab('steps').click();
    assert.match(await queuePane('steps').innerText(),/排队[\s\S]*23 秒/);
    await queueTab('progress').click();
    await queuePane('progress').locator('.commentary').waitFor();
    await check('concurrent live cards');
    assert.equal(await page.evaluate(()=>window.fixture.connections),1);
    console.log('Panel and both drafts migrated from '+oldVersion+' to '+current);
  }
  assert.deepEqual(errors,[]);
  console.log('All dashboard checks passed.');
} finally {
  await browser.close();
}
