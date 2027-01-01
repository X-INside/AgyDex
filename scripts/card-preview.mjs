// Local UI check. Supply Playwright and a Chrome binary on the test machine.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE?pathToFileURL(process.env.PLAYWRIGHT_MODULE):'playwright');
const root=process.argv[2]||'.';
const html=fs.readFileSync(path.join(root,'dist/card.html'),'utf8');
const output=process.argv[3]||'dist/card-preview';
fs.mkdirSync(output,{recursive:true});
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN});
const errors=[];
try {
  for (const theme of ['light','dark']){
    const page=await browser.newPage({viewport:{width:780,height:1000},deviceScaleFactor:1.5});
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(4000);
    await page.setContent('<style>body{margin:0}main{padding:18px;display:grid;grid-template-columns:minmax(0,1fr);gap:8px}iframe{width:100%;height:150px;border:none}</style><main><iframe></iframe><iframe></iframe></main>');
    await page.evaluate(({theme,html})=>{
      const panels=[...document.querySelectorAll('iframe')];
      document.documentElement.style.colorScheme=theme;
      document.body.style.background=theme==='light'?'#ffffff':'#191818';
      const t=Date.now()-44000;
      const make=(kind,a,b,code)=>({kind,at:t+a*1000,end:b==null?undefined:t+b*1000,code});
      const rows=[
        {status:'running',start:t,activity:'command_execution',plan:{done:2,total:4},commands:2,route:'resume',lane:0,
          lastEventAt:t+32000,feed:{blocks:[
            {kind:'commentary',at:t+5000,text:'我会先核对每项任务的编号，再检查回传顺序，确认结果都回到了各自的卡片。'},
            {kind:'actions',at:t+12000,commands:2},
            {kind:'commentary',at:t+19000,text:'两个任务的结果可以独立读取了。我在补充并发回归测试，检查先结束的任务能否立即回传。'},
            {kind:'actions',at:t+32000,files:2,edits:1},
          ]},
          commandStats:{succeeded:2},timeline:{stages:[make('starting',0,1),make('working',1,10),
            make('command_execution',10,13,0),make('file_change',13,32),make('command_execution',32)]}},
        {status:'warning',start:t,end:t+27000,commands:3,commandStats:{succeeded:2,failed:1},tokens:{input:8379,output:792},route:'new',lane:1,
          feed:{blocks:[
            {kind:'commentary',at:t+1000,text:'我正在调用 Wolfram 工具核对样例。'},
            {kind:'actions',at:t+22000,commands:3},
          ]},
          timeline:{stages:[make('starting',0,1),make('working',1,25),make('finishing',25,27)]}},
      ];
      const inputs=[
        {title:'修复并发任务的回执顺序',prompt:'检查多个 Codex 任务并行运行时的结果归属。保留原生后台调度，补充回归测试，返回修改摘要和验证结果。'},
        {title:'核对会话权限与隔离策略',prompt:'审查项目开关、会话绑定和一次性凭据的处理逻辑。\n重点检查重复提交、跨项目读取和任务取消。给出结论和对应的测试用例。'},
      ];
      const send=(i,method,params)=>panels[i].contentWindow.postMessage({jsonrpc:'2.0',method,params},'*');
      window.reads=[0,0];
      window.remount=(i,withKey=true)=>send(i,'ui/notifications/tool-result',{content:[],structuredContent:{view:String(i).repeat(32),
        callId:(i?'d35caf47':'86434d1f')+'-91d4-4307-bcad-90a16277de0e',card:i?'37acdb1a4985fc93':'f8c6926bcf7ce61d'},
        _meta:withKey?{resultKey:String(i+2).repeat(32)}:{}});
      window.rename=(title=inputs[0].title)=>send(0,'ui/notifications/tool-input',{arguments:{...inputs[0],title}});
      const pending=[];
      const original=structuredClone(rows[0]);
      let revision=1;
      const publish=()=>{revision++;pending[0]?.();delete pending[0];};
      window.quiet=()=>{
        const row=rows[0];
        row.start=t-240000;
        row.lastEventAt=t-175000;
        row.timeline.stages=[{kind:'command_execution',at:row.lastEventAt}];
        delete row.plan;
        row.feed={blocks:[
          {kind:'commentary',at:row.start+3000,text:'第一轮检查已完成。我在运行完整测试，结束后会核对失败项和退出码。'},
          {kind:'actions',at:row.start+25000,commands:2},
        ]};
        publish();
      };
      window.longFeed=()=>{
        const row=rows[0]=structuredClone(original);
        for(let i=0;i<30;i++) row.feed.blocks.push({kind:'commentary',at:t+30000+i,text:'第 '+i+' 项测试通过。'});
        publish();
      };
      window.more=()=>{
        rows[0].feed.blocks.push({kind:'commentary',at:Date.now(),text:'后续进展 <img src="x"> 原文'});
        publish();
      };
      window.restore=()=>{rows[0]=structuredClone(original);publish();};
      window.handoff=()=>{
        const row=rows[0];
        row.replyAt=t+43000;
        row.commandStats={succeeded:1,failed:1};
        row.activity='finishing';
        delete row.plan;
        row.timeline.stages.at(-1).end=row.replyAt;
        row.timeline.stages.at(-1).code=1;
        row.timeline.stages.push(make('finishing',43));
        publish();
      };
      window.block=()=>{
        rows[1].status='blocked';
        window.customAnswer='输入数据缺失，已停止。请确认文件路径。';
        window.remount(1);
      };
      window.finish=()=>{
        const done=rows[0];
        done.status='completed';done.end=Date.now();delete done.plan;
        done.timeline.stages.at(-1).end=done.end;
        publish();
      };
      addEventListener('message',({source,data:d})=>{
        const i=panels.findIndex(f=>f.contentWindow===source);
        if(i<0)return;
        const reply=result=>source.postMessage({jsonrpc:'2.0',id:d.id,result},'*');
        if(d.method==='ui/initialize') reply({protocolVersion:d.params.protocolVersion,hostInfo:{name:'test',version:'1'},
          hostCapabilities:{serverTools:{}},hostContext:{theme}});
        if(d.method==='ui/notifications/initialized'){
          send(i,'ui/notifications/tool-input',{arguments:inputs[i]});
          window.remount(i);
        }
        if(d.method==='ui/notifications/size-changed'&&d.params.height) panels[i].style.height=Math.min(d.params.height,800)+'px';
        if(d.method==='tools/call'){
          if(d.params.arguments.view!==String(i).repeat(32)) throw Error('Incorrect view');
          if(d.params.name==='codex_card_result'){
            if(d.params.arguments.key!==String(i+2).repeat(32)||rows[i].status==='running'&&!rows[i].replyAt)
              throw Error('Unexpected result lookup');
            window.reads[i]++;
            if(window.missOnce){window.missOnce=false;return reply({content:[],isError:true});}
            const answer=window.customAnswer??(i?'任务 B · 资料核对完成，2 项检查通过。':'任务 A · 代码测试通过。\n<code>原文</code>');
            const deliver=()=>reply({content:[],structuredContent:{answer}});
            if(window.hold){window.release=deliver;return;}
            return deliver();
          }
          if(d.params.name==='codex_card_progress'&&d.params.arguments.timeline) {
            const timeline=structuredClone(rows[i].timeline);
            for(const s of timeline.stages) {
              if(s.kind==='file_change') s.target='executor.mjs';
              if(s.kind==='command_execution') Object.assign(s,{label:'运行测试',tool:'npm test'});
            }
            return reply({content:[],_meta:{callDetail:{timeline}}});
          }
          if(d.params.name!=='codex_card_progress'||!d.params.arguments.details) throw Error('Unexpected tool');
          const update=()=>reply({content:[],structuredContent:{...rows[i],revision,health:{state:'alive',checkedAt:Date.now()},
            effort:i?'xhigh':'max',model:'gpt-6.3-astra'}});
          if(d.params.arguments.since===revision&&rows[i].status==='running') pending[i]=update;else update();
        }
      });
      for(const panel of panels) panel.srcdoc=html;
    },{theme,html});
    const el=(index,selector)=>page.frameLocator('iframe').nth(index).locator(selector);
    await el(0,'#ratio').filter({hasText:'2 / 4'}).waitFor();
    await el(1,'#state').filter({hasText:'已完成'}).waitFor();
    await el(1,'#answer').filter({hasText:'任务 B'}).waitFor();
    assert.ok(await el(0,'#delivery').isHidden());
    assert.deepEqual(await page.evaluate(()=>window.reads),[0,1]);
    const logo=async i=>el(i,'.indicator').evaluate(mark=>{
      const star=mark.querySelector('.agy-star');
      const cli=mark.querySelector('.agy-terminal path');
      const cursor=mark.querySelector('.agy-cursor');
      return {fill:getComputedStyle(star).fill,stroke:getComputedStyle(cli).stroke,cursorStroke:getComputedStyle(cursor).stroke,
        animations:[star,cli,cursor].map(part=>getComputedStyle(part).animationName),
        visible:cli.getBoundingClientRect().width>0,cross:mark.querySelector('.cross').getBoundingClientRect().width>0};
    });
    const running=await logo(0),done=await logo(1);
    const still=['none','none','none'];
    assert.ok(running.visible&&!running.cross&&done.visible&&!done.cross);
    assert.deepEqual(running.animations,['breathe','none','cursor-hop']);
    assert.deepEqual(done.animations,still);
    assert.equal(done.fill,theme==='dark'?'rgb(52, 211, 153)':'rgb(0, 132, 84)');
    assert.equal(done.stroke,done.fill);
    assert.equal(done.cursorStroke,done.fill);
    await page.emulateMedia({reducedMotion:'reduce'});
    assert.deepEqual((await logo(0)).animations,still);
    await page.emulateMedia({reducedMotion:'no-preference'});
    const save=async suffix=>{
      await page.waitForTimeout(230);
      await page.locator('main').screenshot({path:path.join(output,theme+'-'+suffix+'.png')});
    };
    // Sample the composited frame: transparent computed styles alone can
    // miss a browser-painted canvas when the embedder uses another scheme.
    const checkTransparent=async index=>{
      const png=await page.locator('iframe').nth(index).screenshot();
      const matches=await page.evaluate(async encoded=>{
        const data=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
        const img=await createImageBitmap(new Blob([data],{type:'image/png'}));
        const canvas=document.createElement('canvas');
        canvas.width=img.width;canvas.height=img.height;
        const ctx=canvas.getContext('2d');
        ctx.drawImage(img,0,0);
        const pixels=ctx.getImageData(0,0,img.width,img.height).data;
        // Both edges from top to bottom must show the host color.
        for(let y=1;y<img.height-1;y+=2)for(const x of [1,img.width-2]){
          const pos=4*(y*img.width+x);
          if(pixels[pos]!==50||pixels[pos+1]!==98||pixels[pos+2]!==126)
            return {x,y,color:[...pixels.slice(pos,pos+4)]};
        }
        return true;
      },png.toString('base64'));
      assert.equal(matches,true,JSON.stringify({theme,index,matches}));
    };
    const verifyHost=async()=>{
      await page.evaluate(()=>document.body.style.background='#32627e');
      // The conversation can override the OS theme. Exercise both OS settings.
      for(const colorScheme of ['light','dark']){
        await page.emulateMedia({colorScheme});
        await page.mouse.move(2,2);
        await checkTransparent(0);
        await el(1,'#toggle').hover();
        await checkTransparent(1);
      }
      await page.mouse.move(2,2);
      await page.emulateMedia({colorScheme:theme});
      await page.evaluate(mode=>{
        document.body.style.background=mode==='light'?'#ffffff':'#191818';
      },theme);
    };
    const widths=[924,744,720,640,540,490,420,390,350,310,300,280,244];
    const resize=async width=>{
      await page.setViewportSize({width:width+36,height:1100});
      // Wait for the host to apply both asynchronous SDK size notifications.
      await page.waitForFunction(w=>[...document.querySelectorAll('iframe')].every(f=>{
        const card=f.contentDocument.querySelector('#card');
        return card.offsetWidth===w&&Math.ceil(card.getBoundingClientRect().height)===f.contentWindow.innerHeight;
      }),width);
    };
    for(const width of widths){
      await resize(width);
      for(const i of [0,1]){
        const dims=await el(i,'#toggle').evaluate(row=>{
          const card=row.parentElement;
          return {width:card.offsetWidth,height:Math.ceil(card.getBoundingClientRect().height),frame:innerHeight,header:row.offsetHeight,
            overflow:row.scrollWidth-row.clientWidth,title:row.querySelector('#title').clientWidth,
            icon:row.querySelector('.indicator').getBoundingClientRect().right,
            last:row.querySelector('.chevron').getBoundingClientRect().right};
        });
        assert.equal(dims.width,width);
        assert.ok(dims.frame===dims.height&&dims.header<=44&&(i?dims.height>44:dims.height===dims.header)&&dims.overflow<=1&&dims.title>100&&
          dims.icon<dims.last&&dims.last<=width,JSON.stringify({width,i,dims}));
      }
      if(width===924)await save('wide');
      if(width===744)await save('collapsed');
      if(width===300)await save('compact');
    }
    await resize(300);
    const motion=await el(0,'.indicator').evaluate(mark=>{
      const star=mark.querySelector('.agy-star'),cursor=mark.querySelector('.agy-cursor');
      const arrow=cursor.previousElementSibling;
      const sample=fraction=>{
        for(const a of mark.getAnimations({subtree:true})) {
          a.pause();
          a.currentTime=a.effect.getTiming().duration*fraction;
        }
        return {star:Number(getComputedStyle(star).opacity),arrow:arrow.getBoundingClientRect().y,
          cursor:cursor.getBoundingClientRect().y,opacity:Number(getComputedStyle(cursor).opacity)};
      };
      const frames=[0,.26,.5].map(sample);
      for(const a of mark.getAnimations({subtree:true})) a.play();
      return frames;
    });
    assert.ok(motion[0].star-motion[2].star>.5);
    assert.ok(motion[0].cursor-motion[1].cursor>2&&motion[2].cursor-motion[1].cursor>2);
    assert.ok(motion.every(m=>m.arrow===motion[0].arrow&&m.opacity===1));
    await page.evaluate(()=>window.rename('核对会话内任务卡片宽度'));
    await el(0,'#title').filter({hasText:'核对会话内任务卡片宽度'}).waitFor();
    const compact=await el(0,'#toggle').evaluate(row=>{
      const box=selector=>row.querySelector(selector).getBoundingClientRect();
      const title=row.querySelector('#title');
      return {height:row.parentElement.offsetHeight,overflow:title.scrollWidth-title.clientWidth,
        before:box('.indicator').right<box('#title').left,after:box('#title').right<box('#ratio').left,
        ratio:box('#ratio').width,track:box('.track').width,fill:box('#fill').width};
    });
    assert.ok(compact.height<=34&&compact.overflow<=1&&compact.before&&compact.after&&
      compact.ratio>20&&compact.track===284&&compact.fill===142,JSON.stringify(compact));
    await verifyHost();
    assert.ok(await el(1,'#state').evaluate(e=>e.offsetWidth>20));
    // Check the visible direction, including the path and its CSS rotation.
    const checkArrow=async expanded=>{
      const direction=await el(0,'.chevron').evaluate(async svg=>{
        await Promise.all(svg.getAnimations().map(a=>a.finished));
        const path=svg.querySelector('path');
        const at=t=>path.getPointAtLength(path.getTotalLength()*t).matrixTransform(path.getScreenCTM());
        const a=at(0),tip=at(.5),b=at(1);
        return [Math.round(tip.x-(a.x+b.x)/2),Math.round(tip.y-(a.y+b.y)/2)];
      });
      assert.deepEqual(direction,expanded?[0,3]:[3,0]);
      assert.equal(await el(0,'#toggle').getAttribute('aria-expanded'),String(expanded));
    };
    await checkArrow(false);
    const longTitle='核对跨项目并发运行的两份任务报告与回执状态'.repeat(4);
    await page.evaluate(t=>window.rename(t),longTitle);
    await el(0,'#toggle').click();
    await el(0,'#summary').filter({hasText:longTitle}).waitFor();
    await checkArrow(true);
    await el(0,'#toggle').click();
    await checkArrow(false);
    await page.evaluate(()=>window.rename());
    await resize(744);
    await el(0,'#toggle').click();
    await el(1,'#toggle').click();
    assert.equal(await el(0,'#showProgress').getAttribute('aria-pressed'),'true');
    assert.match(await el(0,'#feed').innerText(),/已运行 2 条命令/);
    assert.match(await el(0,'#feed').innerText(),/已编辑 2 个文件/);
    assert.match(await el(1,'#feed').innerText(),/正在调用 Wolfram/);
    assert.equal(await el(0,'#process').innerText(),'CLI 进程存活');
    assert.ok(await el(1,'#health').isHidden());
    await save('activity-wide');
    for(const width of widths) {
      await resize(width);
      for(const i of [0,1]) {
        const bounds=await el(i,'#card').evaluate(e=>({
          overflow:Math.max(...[e,...e.querySelectorAll('#toggle,.bar,#details,#progress,#feed,#health,#facts,#delivery,#answer')].map(n=>n.scrollWidth-n.clientWidth)),
          clipped:Math.round(e.getBoundingClientRect().bottom-innerHeight)
        }));
        assert.ok(bounds.overflow<=1&&bounds.clipped<=2,JSON.stringify({theme,i,width,bounds}));
      }
    }
    await resize(300);
    await save('activity');
    const saveOne=suffix=>page.locator('iframe').first().screenshot({path:path.join(output,theme+'-'+suffix+'.png')});
    await saveOne('progress');
    await page.evaluate(()=>window.quiet());
    await el(0,'#freshness').filter({hasText:'无新事件'}).waitFor();
    assert.equal(await el(0,'#health').getAttribute('data-tone'),'quiet');
    assert.equal(await el(0,'#process').innerText(),'CLI 进程存活');
    await page.waitForTimeout(200);
    await saveOne('quiet');
    await page.evaluate(()=>window.longFeed());
    const feed=el(0,'#feed');
    await feed.filter({hasText:'第 29 项测试通过。'}).waitFor();
    assert.ok(await feed.evaluate(e=>e.scrollTop>0&&e.scrollHeight-e.scrollTop-e.clientHeight<=2));
    await feed.evaluate(e=>{e.scrollTop=0;window.firstNote=e.firstElementChild;});
    await el(0,'#latest').waitFor();
    await page.evaluate(()=>window.more());
    await feed.filter({hasText:'后续进展'}).waitFor();
    assert.equal(await el(0,'#feed img').count(),0);
    assert.ok(await feed.evaluate(e=>e.scrollTop===0&&window.firstNote===e.firstElementChild));
    await el(0,'#latest').click();
    await el(0,'#latest').waitFor({state:'hidden'});
    assert.ok(await feed.evaluate(e=>e.scrollHeight-e.scrollTop-e.clientHeight<=2));
    await page.evaluate(()=>window.restore());
    await el(0,'#ratio').filter({hasText:'2 / 4'}).waitFor();
    await el(0,'#showSteps').click();
    await resize(744);
    await el(1,'#showPrompt').click();
    await el(1,'#instruction').filter({hasText:'一次性凭据'}).waitFor();
    assert.match(await el(0,'.stepsLog').innerText(),/运行测试/);
    assert.match(await el(0,'.stepsLog').innerText(),/executor\.mjs/);
    await save('expanded');
    await verifyHost();
    for(const width of widths){
      await resize(width);
      for(const index of [0,1]){
        const bounds=await el(index,'main').evaluate(e=>({
          overflow:Math.max(...[e,...e.querySelectorAll('#toggle,.bar,.right,#details,.stepsLog,#instruction')].map(n=>n.scrollWidth-n.clientWidth)),
          clipped:Math.round(e.getBoundingClientRect().bottom-innerHeight)
        }));
        assert.ok(bounds.overflow<=1&&bounds.clipped<=2,JSON.stringify({theme,index,width,bounds}));
      }
      if(width===300) await save('narrow');
    }
    await resize(300);
    await el(0,'#showResult').click();
    await el(0,'#answer').filter({hasText:'回传后'}).waitFor();
    assert.ok(await el(0,'#copy').isHidden());
    await el(0,'#showSteps').click();
    for(const i of [0,1]) await el(i,'#toggle').click();
    assert.ok(await el(0,'#delivery').isHidden());
    await page.evaluate(()=>window.handoff());
    await el(0,'#state').filter({hasText:'已回传'}).waitFor();
    await el(0,'#answer').filter({hasText:'任务 A'}).waitFor();
    assert.equal(await el(0,'#answer code').count(),0);
    for(const i of [0,1]){
      assert.equal(await el(i,'#toggle').getAttribute('aria-expanded'),'false');
      assert.equal(await el(i,'#replyId').innerText(),i?'#d35caf47':'#86434d1f');
      assert.ok(await el(i,'#answer').isVisible());
      assert.equal(await el(i,'#answer').count(),1);
    }
    assert.ok((await el(1,'#answer').innerText()).startsWith('任务 B'));
    await save('independent-results');
    for(const i of [0,1]){
      await el(i,'#copyReply').evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:text=>{window.copiedText=text;}}}));
      await el(i,'#copyReply').click();
      assert.equal(await el(i,'#answer').evaluate(()=>window.copiedText),await el(i,'#answer').textContent());
      await el(i,'#toggle').click();
      assert.equal(await el(i,i?'#showPrompt':'#showSteps').getAttribute('aria-pressed'),'true');
      await el(i,'#showResult').click();
      assert.ok(await el(i,'#copy').isVisible()&&await el(i,'#replyBar').isHidden());
      await el(i,i?'#showPrompt':'#showSteps').click();
    }
    await el(1,'#copy').click();
    assert.equal(await el(1,'#instruction').evaluate(()=>window.copiedText),await el(1,'#instruction').textContent());
    assert.equal(await el(0,'#elapsed').innerText(),'00:43');
    assert.match(await el(0,'.stepsLog').innerText(),/后台收尾/);
    assert.match(await el(0,'#facts').innerText(),/非零退出 1/);
    assert.match(await el(0,'#facts').innerText(),/主线程 · 续接/);
    assert.deepEqual(await logo(0),done);
    await page.evaluate(()=>window.finish());
    await el(0,'#state').filter({hasText:'已完成'}).waitFor();
    assert.equal(await el(0,'#elapsed').innerText(),'00:43');
    assert.match(await el(0,'.stepsLog').innerText(),/进程共/);
    await save('handoff');
    assert.deepEqual(await logo(0),done);
    for(const status of ['failed','cancelled','interrupted','expired','timeout']){
      await el(0,'#card').evaluate((e,s)=>e.dataset.state=s,status);
      const stopped=await logo(0);
      assert.ok(stopped.cross&&!stopped.visible);
      assert.deepEqual(stopped.animations,still);
    }
    assert.equal(await el(1,'#instruction').isVisible(),true);
    assert.deepEqual(await page.evaluate(()=>window.reads),[1,1]);
    // A transient cache miss, long reply, and stale in-flight reply after reuse.
    await page.evaluate(()=>{window.missOnce=true;window.customAnswer='长回复'+'a'.repeat(4096);window.remount(1);});
    await el(1,'#answer').filter({hasText:'长回复'}).waitFor();
    assert.ok(await el(1,'#answer').evaluate(e=>e.scrollWidth<=e.clientWidth&&e.scrollHeight>e.clientHeight));
    assert.equal(await el(1,'#showProgress').getAttribute('aria-pressed'),'true');
    await el(1,'#copyReply').click();
    assert.equal(await el(1,'#answer').evaluate(()=>window.copiedText),'长回复'+'a'.repeat(4096));
    await page.evaluate(()=>{window.hold=true;window.remount(1);});
    await page.waitForFunction(()=>window.release!==undefined);
    await page.evaluate(()=>window.remount(1,false));
    await el(1,'#state').filter({hasText:'已完成'}).waitFor();
    await page.evaluate(()=>window.release());
    await el(1,'#showResult').click();
    await el(1,'#answer').filter({hasText:'已过期'}).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.reads),[1,4]);
    // Receive a second task while the user is reading the start of a long feed.
    await page.evaluate(()=>{
      window.hold=false;
      window.customAnswer='即时回传';
      window.longFeed();
      window.remount(0);
    });
    await feed.filter({hasText:'第 29 项测试通过。'}).waitFor();
    await feed.evaluate(e=>{e.scrollTop=0;window.firstNote=e.firstElementChild;});
    await el(0,'#latest').waitFor();
    await page.evaluate(()=>window.handoff());
    await el(0,'#answer').filter({hasText:'即时回传'}).waitFor();
    assert.equal(await el(0,'#showProgress').getAttribute('aria-pressed'),'true');
    assert.ok(await feed.evaluate(e=>e.scrollTop===0&&e.firstElementChild===window.firstNote));
    assert.ok(await el(1,'#answer').filter({hasText:'已过期'}).isVisible());
    assert.deepEqual(await page.evaluate(()=>window.reads),[2,4]);
    await page.evaluate(()=>window.block());
    await el(1,'#state').filter({hasText:'任务受阻'}).waitFor();
    await el(1,'#answer').filter({hasText:'请确认文件路径'}).waitFor();
    const blocked=await logo(1);
    assert.notEqual(blocked.fill,done.fill);
    assert.equal(blocked.stroke,blocked.fill);
    assert.deepEqual(blocked.animations,still);
    await page.close();
  }
  assert.deepEqual(errors,[]);
  console.log('Two independent cards, 13 widths × 2 themes × collapsed/expanded, long titles and live updates verified.');
} finally {await browser.close();}
