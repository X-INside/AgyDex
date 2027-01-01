import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {hookResult} from '../src/context.mjs';
import {digest,stateFile} from '../src/effort.mjs';
import {tryLock} from '../src/lock.mjs';
import {readSettings,saveSettings} from '../src/settings.mjs';
import {preflight} from '../scripts/check-upgrade.mjs';
import {execFile,spawn} from 'node:child_process';
import {once} from 'node:events';
import {promisify} from 'node:util';
import {describe} from '../src/releases.mjs';
import {transaction,alive} from '../src/ledger.mjs';
import {saveAlias} from '../src/sessions.mjs';
import {callerName} from '../ui/sessions.mjs';

const plugin=fileURLToPath(new URL('../',import.meta.url));
const worker=new URL('./queue-worker.mjs',import.meta.url).href;
async function until(condition,description,ms=4500) {
  const end=Date.now()+ms;
  while(Date.now()<end) {
    if(await condition())return;
    await sleep(25);
  }
  assert.fail(description);
}
async function setup(t,maxConcurrent=3,installed=false) {
  const home=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'agydex-queue-')));
  const project=path.join(home,'project'),config=path.join(home,'.gemini/config');
  const dir=path.join(config,'agydex'),id=randomUUID(),session=randomUUID();
  const file=name=>path.join(project,name),exists=name=>fs.existsSync(file(name));
  const clients=[];
  let side;
  const install=installed?path.join(config,'plugins','agydex'):plugin;
  if(installed){
    fs.mkdirSync(install,{recursive:true});
    for(const f of ['dist/runtime.json','dist/server.cjs','dist/app.html','dist/entry.cjs','dist/card.html',
      'dist/THIRD-PARTY.txt','skills/delegate-codex/SKILL.md','plugin.json','mcp_config.json','hooks.json']){
      const dest=path.join(install,f);
      fs.mkdirSync(path.dirname(dest),{recursive:true});
      fs.copyFileSync(path.join(plugin,f),dest);
    }
  }
  const env={HOME:home,USERPROFILE:home,CODEX_HOME:path.join(home,'.codex'),PLUGIN_ROOT:install};
  const hostPid=()=>{
    const name=fs.readdirSync(dir).find(s=>s.endsWith('.service.lock'));
    if(!name)return;
    try{
      const pid=Number(fs.readdirSync(path.join(dir,name))[0].split('-')[0]);
      if(alive(pid))return pid;
    }catch{}
  };
  async function startSidecar(extra={}){
    const entry=path.join(install,'sidecars/dispatch/launch.cjs');
    assert.equal(fs.readFileSync(entry,'utf8'),fs.readFileSync(path.join(plugin,'sidecars/dispatch/launch.cjs'),'utf8'));
    side=spawn(process.execPath,[entry],{cwd:path.dirname(entry),env:{...process.env,...env,...extra},windowsHide:true,
      stdio:['ignore','ignore','inherit']});
    await until(hostPid,'sidecar listening',8000);
    return hostPid();
  }
  t.after(async()=>{
    await Promise.allSettled(clients.map(c=>c.close()));
    if(side&&side.exitCode===null&&side.signalCode===null){
      const done=once(side,'exit');side.kill();await done;
      await until(()=>!hostPid(),'sidecar stopped');
    }
    // Detached CLI tails may close just after the early result.
    await until(()=>preflight(dir,()=>false).ready,'remaining tasks drained',12000);
    await fs.promises.rm(home,{recursive:true,force:true,maxRetries:10});
  });
  fs.mkdirSync(project);
  fs.mkdirSync(path.join(config,'projects'),{recursive:true});
  fs.writeFileSync(path.join(config,'projects',id+'.json'),JSON.stringify({id,name:'test',
    projectResources:{resources:[{folderUri:pathToFileURL(project).href}]}}));
  fs.writeFileSync(path.join(config,'agydex.json'),JSON.stringify({codexPath:process.execPath}));
  fs.writeFileSync(file('exec'),'import('+JSON.stringify(worker)+');');
  fs.writeFileSync(file('counter'),'0');
  const limit=n=>saveSettings({...readSettings(dir),maxConcurrent:n},dir);
  limit(maxConcurrent);
  const start=name=>until(()=>exists(name+'.started'),name+' should start');
  const openGate=name=>fs.writeFileSync(file(name+'.open'),'');
  const get=name=>JSON.parse(fs.readFileSync(file(name),'utf8'));
  async function open(inline=true,extra={}) {
    const client=new Client({name:'test-host',version:'1'},{capabilities:inline?
      {extensions:{'io.modelcontextprotocol/ui':{mimeTypes:['text/html;profile=mcp-app']}}}:{}});
    const transport=new StdioClientTransport({command:process.execPath,args:[path.join(install,'dist/entry.cjs')],
      cwd:home,env:{...env,...extra},stderr:'pipe'});
    transport.stderr.resume();
    await client.connect(transport);
    clients.push(client);
    const call=(name,args={},signal)=>client.callTool({name,arguments:args},undefined,{signal,timeout:13000});
    const signed=(mode,args,conversation=session)=>({...args,...hookResult({hookEventName:'PreToolUse',workspacePaths:[project],
      rootConversationId:conversation.root??conversation,conversationId:conversation.child??conversation,
      projectId:id,toolCall:{name:'mcp_agydex_agydex_codex_'+mode,args}},dir).overwrite});
    const stats=async(view,since)=>(await call('agydex_stats',{view,since})).structuredContent;
    const enable=async enabled=>{
      const [p]=(await stats('projects')).projects;
      const r=await call('agydex_switch',{id,revision:p.revision,enabled});
      assert.equal(r.structuredContent.projects[0].enabled,enabled);
    };
    async function launch(spec,writes,conversation=session,continuation) {
      const prompt=JSON.stringify(spec);
      const prepared=inline?await call('codex_card',signed('card',{title:spec.name,prompt},conversation)):null;
      assert.ok(!prepared?.isError,prepared?.content[0]?.text);
      const {card,view}=prepared?.structuredContent||{};
      const args=signed('exec',{...(inline?{card}:{prompt}),effort:'xhigh',...(writes===undefined?{}:{writes}),continuation},conversation);
      const ctrl=new AbortController();
      const result=call('codex_exec',args,ctrl.signal).catch(e=>({isError:true,transport:e.message}));
      return {view,prepared,result,cancel:()=>ctrl.abort()};
    }
    const state=async j=>(await call('codex_card_progress',{view:j.view})).structuredContent;
    async function status(j,s) {
      let last;
      try {await until(async()=>(last=await state(j)).status===s,'expected '+s);}
      catch(e) {
        const result=await Promise.race([j.result,sleep(25,'pending')]);
        assert.fail(e.message+' '+JSON.stringify({last,result,queue:(await stats('activity','')).queue}));
      }
    }
    return {client,call,launch,state,status,stats,enable,signed,pid:transport.pid};
  }
  const a=await open();
  await a.enable(true);
  return {a,open,openGate,start,get,exists,dir,project,session,limit,home,install,startSidecar,hostPid};
}

test('shared thread pool grows on actual overlap, reuses idle lanes and waits for a pinned call across servers',async t=>{
  const {a,open,openGate,exists,get,start,session,dir}=await setup(t);
  const b=await open(false);
  const first=await a.launch({name:'main',gate:'busy'},[]);
  await start('main');
  const second=await b.launch({name:'other'},[]);
  const ref=(await second.result).structuredContent.callId;
  const record=name=>get(name+'.started');
  const main=record('main').thread,other=record('other').thread;
  assert.ok(!record('main').argv.includes('--sandbox')&&!record('other').argv.includes('--sandbox'));
  assert.notEqual(main,other);
  await until(()=>!fs.existsSync(path.join(dir,'queue',ref+'.json')),'parallel CLI must exit');
  const third=await a.launch({name:'again',gate:'busy2'},['result.txt']);
  await start('again');
  assert.equal(record('again').thread,other);
  assert.equal((await a.state(third)).lane,1);
  assert.equal((await a.state(third)).route,'resume');
  const pinned=await a.launch({name:'pinned'},[],session,ref);
  await a.status(pinned,'queued');
  assert.equal((await a.state(pinned)).queueReason,'thread');
  const stranger=await b.launch({name:'stranger'},[],randomUUID(),ref);
  assert.ok((await stranger.result).isError);
  assert.ok(!exists('stranger.started'));
  const isolated=await b.launch({name:'isolated'},[],session,'ephemeral');
  assert.equal((await isolated.result).content[0].text,'answer isolated');
  assert.ok(record('isolated').argv.includes('--ephemeral'));
  openGate('busy');
  await first.result;
  await a.status(first,'completed');
  assert.ok(!exists('pinned.started'));
  const back=await b.launch({name:'back'},['another.txt']);
  assert.equal((await back.result).content[0].text,'answer back');
  assert.equal(record('back').thread,main);
  openGate('busy2');
  await third.result;
  assert.equal((await pinned.result).content[0].text,'answer pinned');
  assert.equal(record('pinned').thread,other);
  await a.status(pinned,'completed');
  const history=await a.stats('history');
  assert.equal(history.rows.length,6);
  assert.equal(fs.readdirSync(path.join(dir,'threads')).length,2);
  for(const raw of [JSON.stringify(history),JSON.stringify(await a.state(pinned))]) {
    assert.ok(!raw.includes(main)&&!raw.includes(other));
    assert.doesNotMatch(raw,/"pool"|"origin"/);
  }
});

test('a rapid follow-up during CLI shutdown waits for the original thread without blocking unrelated work',async t=>{
  const {a,open,openGate,exists,get}=await setup(t);
  const b=await open(false);
  const early=await a.launch({name:'early',tail:'exit'},[]);
  assert.equal((await early.result).structuredContent.cliExited,false);
  const returned=Date.now();
  const follow=await a.launch({name:'follow'},[]);
  await a.status(follow,'queued');
  assert.equal((await a.state(follow)).queueReason,'thread');
  const independent=await b.launch({name:'unrelated'},[],randomUUID());
  assert.equal((await independent.result).content[0].text,'answer unrelated');
  await sleep(Math.max(0,1800-(Date.now()-returned)));
  assert.equal((await a.state(follow)).queueReason,'thread');
  assert.equal(exists('follow.started'),false);
  openGate('exit');
  assert.equal((await follow.result).content[0].text,'answer follow');
  assert.equal(get('follow.started').thread,get('early.started').thread);
});

test('hot update pins cards, replies and write locks across versions and rollback',async t=>{
  const {a,home,open,dir,start,openGate,exists,get}=await setup(t);
  const other=await open(false);
  const candidate=path.join(home,'candidate');
  const current=describe(plugin).version;
  const next='1.0.2099010101';
  for(const rel of ['plugin.json','mcp_config.json','hooks.json','skills/delegate-codex/SKILL.md',
    'dist/entry.cjs','dist/server.cjs','dist/THIRD-PARTY.txt','dist/card.html','dist/app.html']){
    const file=path.join(candidate,rel);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    const content=fs.readFileSync(path.join(plugin,rel),'utf8');
    fs.writeFileSync(file,content.replaceAll(current,next));
  }
  const manifest=path.join(candidate,'dist/runtime.json');
  const seal=()=>fs.writeFileSync(manifest,JSON.stringify(describe(candidate)));
  const admin=async(...args)=>JSON.parse((await promisify(execFile)(process.execPath,
    [path.join(plugin,'dist/entry.cjs'),...args],{cwd:home,windowsHide:true,
      env:{...process.env,HOME:home,USERPROFILE:home}})).stdout);
  const active=async client=>(await client.call('open_agydex')).structuredContent.version;
  const usage=job=>JSON.parse(fs.readFileSync(path.join(dir,'usage',job.prepared.structuredContent.callId+'.json')));
  const answer=async job=>(await a.call('codex_card_result',{view:job.view,key:job.prepared._meta.resultKey})).structuredContent.answer;
  assert.equal(await active(other),current);
  seal();
  const cli=path.join(candidate,'dist/server.cjs');
  const valid=fs.readFileSync(cli);
  fs.writeFileSync(cli,'process.exit(1)');
  await assert.rejects(admin('update',candidate)); // damaged archive
  seal();
  await assert.rejects(admin('update',candidate)); // failed probe
  assert.equal((await admin('status')).active.version,current);
  fs.writeFileSync(cli,valid);
  seal();
  const slow=await a.launch({name:'slow',gate:'finish',tail:'exit',increment:true},['counter']);
  await start('slow');
  const prepared=await a.call('codex_card',a.signed('card',{title:'跨版本',prompt:'{"name":"prepared"}'}));
  assert.equal((await admin('update',candidate)).active.version,next);
  assert.equal(await active(other),next);
  assert.equal(await active(a),next);
  const panel=await a.call('agydex_stats',{view:'dashboard'});
  assert.equal(panel.structuredContent.version,next);
  assert.equal(panel._meta.agydexRuntime.version,next);
  assert.equal(panel._meta.dashboardHtml,fs.readFileSync(path.join(candidate,'dist/app.html'),'utf8'));
  const crossed=await a.call('codex_exec',a.signed('exec',{card:prepared.structuredContent.card,effort:'xhigh',writes:[]}));
  assert.equal(crossed.content[0].text,'answer prepared');
  assert.equal(usage({prepared}).runtime,current);
  const waiting=await a.launch({name:'waiting',increment:true},['counter']);
  await a.status(waiting,'queued');
  const fast=await a.launch({name:'fast'},[]);
  assert.equal((await fast.result).content[0].text,'answer fast');
  assert.equal(usage(fast).runtime,next);
  assert.equal(usage(slow).runtime,current);
  assert.notEqual(usage(fast).pid,usage(slow).pid);
  await a.status(slow,'running');
  assert.equal((await admin('rollback')).active.version,current);
  assert.equal(await active(a),current);
  assert.equal(await answer(fast),'answer fast');
  openGate('finish');
  assert.equal((await slow.result).structuredContent.cliExited,false);
  assert.equal(await answer(slow),'answer slow');
  assert.equal(exists('waiting.started'),false);
  openGate('exit');
  assert.equal((await waiting.result).content[0].text,'answer waiting');
  assert.equal(usage(waiting).runtime,next);
  assert.equal(get('waiting.started').value,1);
  assert.equal(get('counter'),2);
});

test('a quiet CLI stays observable without repeating text or forwarding tool data to the card',async t=>{
  const {a,start,openGate,dir}=await setup(t);
  const job=await a.launch({name:'observed',progress:true,codes:[0],gate:'hold'},['file']);
  const read=async since=>(await a.call('codex_card_progress',{view:job.view,details:true,since})).structuredContent;
  await start('observed');
  let row;
  try {
    await until(async()=>(row=await read()).activity==='command_execution','wait for CLI command');
    assert.equal(row.status,'running');
    assert.equal(row.health.state,'alive');
    assert.equal(row.idleMinutes,3);
    assert.deepEqual(row.feed.blocks.map(b=>b.text),['我正在调用 Wolfram 工具核对计算。']);
    assert.doesNotMatch(JSON.stringify(row),/private|arguments|private-output|pid/);
    assert.ok(!(await a.state(job)).feed);
    const beat=await read(row.revision);
    assert.equal(beat.revision,row.revision);
    assert.equal(beat.health.state,'alive');
    assert.ok(beat.health.checkedAt>row.health.checkedAt);
    assert.ok(!beat.feed&&!beat.lastEventAt);
    assert.equal((await read()).lastEventAt,row.lastEventAt);
  } finally {openGate('hold');}
  assert.equal((await job.result).content[0].text,'answer observed');
  await a.status(job,'completed');
  const finished=await read();
  assert.ok(!finished.health);
  assert.equal(finished.feed.blocks[1].commands,1);
  assert.doesNotMatch(JSON.stringify(finished),/private|answer observed/);
  const history=path.join(dir,'usage',job.prepared.structuredContent.callId+'.json');
  assert.doesNotMatch(fs.readFileSync(history,'utf8'),/Wolfram|private|answer observed|checkedAt/i);
});

test('EOF preserves the effort-lock waiter and an active call',async t=>{
  const {a,open,project,dir,session,exists,start,openGate}=await setup(t);
  const observer=await open();
  const other=await a.launch({name:'witness',gate:'witness'},['other.txt'],randomUUID());
  await start('witness');
  const release=tryLock(stateFile(project,dir,'session',{session:digest(session)})+'.lock');
  assert.ok(release);
  try {
    const blocked=await a.launch({name:'late'},['result.txt']);
    await a.status(blocked,'queued');
    assert.equal((await a.state(blocked)).queueReason,'effort');
    await a.client.close();
    await observer.status(other,'running');
    assert.equal(exists('late.started'),false);
    release();
    openGate('witness');
    await Promise.all([other.result,blocked.result]);
    await observer.status(other,'completed');
    await observer.status(blocked,'completed');
    assert.equal((await observer.stats('history')).rows.length,2);
  } finally { release(); }
});

test('independent MCP processes serialize unknown and same-file writers through actual CLI exit',async t=>{
  const {a,open,start,openGate,exists,get}=await setup(t);
  const b=await open();
  const first=await a.launch({name:'first',gate:'go',tail:'shutdown',increment:true},['counter']);
  await start('first');
  const second=await b.launch({name:'second',increment:true},['./counter']);
  await b.status(second,'queued');
  assert.equal((await b.state(second)).queueReason,'resource');
  const independent=await b.launch({name:'other'},['another.txt']);
  assert.equal((await independent.result).content[0].text,'answer other');
  const legacy=await a.launch({name:'legacy',increment:true});
  await a.status(legacy,'queued');
  openGate('go');
  assert.equal((await first.result).content[0].text,'answer first');
  assert.equal((await first.result).structuredContent.status,'returned');
  assert.equal((await first.result).structuredContent.cliExited,false);
  assert.equal(exists('second.started'),false);
  assert.equal(exists('legacy.started'),false);
  openGate('shutdown');
  await Promise.all([second.result,legacy.result]);
  assert.equal(get('second.started').value,1);
  assert.equal(get('legacy.started').value,2);
  assert.equal(get('first.started').thread,get('second.started').thread);
  assert.equal(get('first.started').thread,get('legacy.started').thread);
  assert.notEqual(get('first.started').thread,get('other.started').thread);
  assert.equal(get('counter'),3);
});

test('global capacity, queue cancellation, live changes to limits and revocation',async t=>{
  const {a,open,start,openGate,exists,limit}=await setup(t,1);
  const b=await open();
  const one=await a.launch({name:'one',gate:'go'},['a']);
  await start('one');
  const cancelled=await b.launch({name:'cancelled'},['b']);
  await b.status(cancelled,'queued');
  assert.equal((await b.state(cancelled)).queueReason,'capacity');
  cancelled.cancel();
  await b.status(cancelled,'cancelled');
  const two=await b.launch({name:'two',gate:'go'},['b']);
  await b.status(two,'queued');
  const {queue}=await a.stats('activity','');
  assert.equal(queue.length,1);
  const callId=two.prepared.structuredContent.callId;
  assert.equal(queue[0].id,callId);
  assert.equal(queue[0].queueReason,'capacity');
  assert.deepEqual(Object.keys(queue[0]).sort(),['id','project','queueReason','queuedAt']);
  const prompt=async id=>a.call('agydex_stats',{view:'instruction',callId:id});
  const waiting=await prompt(callId);
  assert.deepEqual(JSON.parse(waiting._meta.callDetail.text),{name:'two',gate:'go'});
  assert.doesNotMatch(JSON.stringify([waiting.content,waiting.structuredContent]),/two|gate/);
  assert.ok(!exists('two.started'));
  limit(2);
  await start('two');
  const running=await a.stats('history','');
  assert.ok(running.rows.some(r=>r.id===callId&&r.status==='running'));
  assert.ok(!running.queue.some(r=>r.id===callId));
  assert.equal((await prompt(callId))._meta.callDetail.text,waiting._meta.callDetail.text);
  const never=await a.launch({name:'never'},['c']);
  await a.status(never,'queued');
  await b.enable(false);
  assert.equal((await prompt(never.prepared.structuredContent.callId))._meta?.callDetail,undefined);
  openGate('go');
  const results=await Promise.all([one.result,two.result,never.result]);
  assert.ok(!results[0].isError&&!results[1].isError);
  assert.ok(results[2].isError);
  assert.ok(!exists('cancelled.started')&&!exists('never.started'));
  await until(async()=>(await a.stats('history')).rows.every(r=>r.end),'CLI exits');
  assert.equal((await b.stats('history')).rows.length,2);
});

test('same-project queue resolves the actual caller across clients without exposing requests or counting waiting calls',async t=>{
  const {a,open,dir,session,start,openGate,limit}=await setup(t,1);
  const other=await open(),child=randomUUID(),direct=randomUUID();
  const folder=path.resolve(dir,'../../antigravity');
  fs.mkdirSync(folder,{recursive:true});
  const {DatabaseSync}=process.getBuiltinModule('node:sqlite');
  const db=new DatabaseSync(path.join(folder,'conversation_summaries.db'));
  try {
    db.exec('CREATE TABLE conversation_summaries (conversation_id text primary key,title text,preview text)');
    const add=db.prepare('INSERT INTO conversation_summaries VALUES (?,?,?)');
    add.run(session,'运行中的主会话','hidden');
    add.run(child,'检查任务卡片','hidden');
    add.run(direct,'验证热更新','hidden');
    const leader=await a.launch({name:'leader',gate:'release'},[]);
    await start('leader');
    const initial=await a.stats('history','');
    const first=await other.launch({name:'private-first',gate:'release'},[],{root:session,child});
    await other.status(first,'queued');
    const second=await other.launch({name:'private-second',gate:'release'},[],direct);
    await other.status(second,'queued');
    const activity=await a.stats('activity',initial.stamp);
    const queue=activity.queue;
    assert.equal(queue.length,2);
    assert.equal(queue[0].project,queue[1].project);
    assert.deepEqual(queue.map(callerName),['检查任务卡片','验证热更新']);
    assert.equal((await a.stats('history')).rows.length,1);
    for(const id of [child,direct,session]) {
      assert.ok(!JSON.stringify(queue).includes(id));
      assert.ok(!JSON.stringify(queue).includes(digest(id)));
    }
    assert.doesNotMatch(JSON.stringify(queue),/private-|hidden|prompt|recipient/);
    saveAlias({session:digest(direct).slice(0,16),previous:'',alias:'新版验收'},dir);
    const renamed=await a.stats('activity',activity.stamp);
    assert.deepEqual(renamed.queue.map(callerName),['检查任务卡片','新版验收']);
    limit(3);
    await Promise.all([start('private-first'),start('private-second')]);
    const running=await a.stats('history','');
    assert.equal(running.queue.length,0);
    for(const job of renamed.queue) assert.equal(callerName(running.rows.find(r=>r.id===job.id)),callerName(job));
    openGate('release');
    for(const job of [leader,first,second]) assert.ok(!(await job.result).isError);
  } finally {
    openGate('release');
    db.close();
  }
});

test('each answer remains separate and command failures stay in card details',async t=>{
  const {a,start,openGate,dir}=await setup(t);
  const jobs=await Promise.all([[0],[-1],[1,0]].map((codes,i)=>a.launch({name:'private'+i,codes,gate:'go'},['private'+i])));
  await Promise.all(jobs.map((_,i)=>start('private'+i)));
  openGate('go');
  const responses=await Promise.all(jobs.map(j=>j.result));
  assert.equal(new Set(responses.map(r=>r.structuredContent.callId)).size,3);
  for(const [i,j] of jobs.entries()) {
    await a.status(j,'completed');
    const response=responses[i];
    assert.deepEqual(response.content,[{type:'text',text:'answer private'+i}]);
    assert.ok(!response.isError);
    assert.equal(response.structuredContent.callId,j.prepared.structuredContent.callId);
    assert.equal(response.structuredContent.status,response.structuredContent.cliExited?'completed':'returned');
    assert.equal(response.structuredContent.commandStats,undefined);
    const state=await a.state(j);
    assert.deepEqual(state.commandStats,{succeeded:i===1?0:1,failed:i?1:0,unknown:0});
    assert.doesNotMatch(JSON.stringify(state),/answer|private/);
    const result=await a.call('codex_card_result',{view:j.view,key:j.prepared._meta.resultKey});
    assert.equal(result.structuredContent.answer,'answer private'+i);
    const other=await a.call('codex_card_result',{view:j.view,key:jobs[(i+1)%jobs.length].prepared._meta.resultKey});
    assert.ok(other.isError);
  }
  for(const file of fs.readdirSync(path.join(dir,'usage'))) {
    assert.doesNotMatch(fs.readFileSync(path.join(dir,'usage',file),'utf8'),/private|answer|resultKey/);
  }
});

test('EOF keeps queued headless requests under write and capacity constraints',async t=>{
  const {a,open,start,openGate,dir,exists}=await setup(t,1);
  const b=await open(false);
  const first=await a.launch({name:'owner',gate:'done'},['a']);
  await start('owner');
  const waiters=await Promise.all([b.launch({name:'other'},['a']),b.launch({name:'capacity'},['b'])]);
  const queued=async n=>(await a.stats('activity','')).queue.length===n;
  await until(()=>queued(2),'two listeners');
  assert.equal(preflight(dir,()=>false).running,3);
  await b.client.close();
  await Promise.all(waiters.map(job=>job.result));
  assert.ok(await queued(2));
  assert.equal((await a.state(first)).status,'running');
  assert.equal(preflight(dir,()=>false).running,3);
  openGate('done');
  await first.result;
  await a.status(first,'completed');
  await until(()=>preflight(dir,()=>false).ready,'ticket released');
  assert.ok(exists('capacity.started')&&exists('other.started'));
  assert.equal((await a.stats('history')).rows.length,3);
});


// Each test uses a separate HOME, real entry/server/service processes and a
// deterministic CLI. The fake host records notifications, never real chats.
const mailRow=(dir,id)=>transaction(dir,db=>db.prepare('SELECT * FROM mail WHERE id=?').get(id),true);
const startedCount=(dir,id)=>transaction(dir,db=>db.prepare("SELECT count(*) AS n FROM events WHERE id=? AND phase='running'").get(id).n,true);
function agentFixture(home,session,fail=false,cwd=home){
  fs.mkdirSync(path.join(home,'.gemini','antigravity','brain',session),{recursive:true});
  const events=path.join(cwd,'notifications.jsonl');
  fs.writeFileSync(path.join(cwd,'agentapi'),`
    const fs=require('node:fs');
    const [command,target,body]=process.argv.slice(2);
    if(command==='get-conversation-metadata'){
      const metadata={rootConversationId:target};
      if(process.env.TEST_WRONG_PROJECT){
        metadata.projectId='wrong-project';
        fs.writeFileSync('checked','1');
      }
      console.log(JSON.stringify({response:{conversationMetadata:{metadata}}}));
    }
    else if(command==='send-message'){
      fs.appendFileSync('notifications.jsonl',JSON.stringify({target,body})+'\\n');
      if(${fail})process.exit(1);
      console.log(JSON.stringify({response:{sendMessage:{recipientId:target,content:body}}}));
    }else process.exit(2);`);
  return {env:{ANTIGRAVITY_AGENTAPI_EXE:process.execPath,ANTIGRAVITY_LS_ADDRESS:'offline-fixture'},
    sent:()=>fs.existsSync(events)?fs.readFileSync(events,'utf8').trim().split('\n').map(s=>JSON.parse(s)):[]};
}

test('reconnect after gateway kill keeps CLI and write ownership, notifies once and redeems only in the verified conversation',async t=>{
  const {a,open,openGate,start,get,dir,home,session}=await setup(t);
  const fixture=agentFixture(home,session);
  const job=await a.launch({name:'offline',gate:'release',increment:true,secret:'保密-π-1234'},['counter']);
  const {callId:id,view}=job.prepared.structuredContent;
  await start('offline');
  assert.ok(a.pid>0&&a.pid!==process.pid);
  process.kill(a.pid,'SIGKILL');
  await job.result;
  const [b,c]=await Promise.all([open(true,fixture.env),open(true,fixture.env)]);
  await b.call('agydex_stats',{view:'projects'});
  await c.call('agydex_stats',{view:'projects'});
  await b.status(job,'running');
  assert.equal(fixture.sent().length,0);
  openGate('release');
  await b.status(job,'completed');
  await until(()=>mailRow(dir,id).delivery==='notified','agent notified',11000);
  assert.equal(get('counter'),1);
  assert.equal(startedCount(dir,id),1);
  const notices=fixture.sent();
  assert.equal(notices.length,1);
  assert.equal(notices[0].target,session);
  assert.doesNotMatch(notices[0].body,/保密|answer offline/);
  const args=JSON.parse(notices[0].body.match(/\{.+\}/u)[0]);
  const receive=(client,scope)=>client.call('codex_exec',client.signed('exec',args,scope));
  assert.equal((await receive(b,randomUUID())).isError,true);
  const replies=await Promise.all([receive(b),receive(c)]);
  const valid=replies.filter(r=>!r.isError);
  assert.equal(valid.length,1);
  assert.equal(valid[0].content[0].text,'answer offline');
  assert.equal(valid[0].structuredContent.callId,id);
  assert.equal(valid[0].structuredContent.recovered,true);
  await until(()=>mailRow(dir,id).delivery==='delivered','one handoff');
  assert.equal((await receive(b)).isError,true);
  const read=key=>c.call('codex_card_result',{view,key});
  assert.equal((await read('0'.repeat(32))).isError,true);
  assert.equal((await read(job.prepared._meta.resultKey)).structuredContent.answer,'answer offline');
  assert.equal(startedCount(dir,id),1);
  const raw=fs.readFileSync(path.join(dir,'scheduler.sqlite'));
  for(const s of ['保密-π-1234','answer offline'])assert.equal(raw.includes(s),false);
  assert.equal(fixture.sent().length,1);
});

test('reconnect restores prepared cards, then automatically attaches an offline reply to the original scope only',async t=>{
  const {a,open,openGate,start,get,dir,session}=await setup(t);
  const prompt=JSON.stringify({name:'handoff',increment:true,gate:'reconnect'});
  const prepared=await a.call('codex_card',a.signed('card',{title:'handoff',prompt}));
  const {card,callId:id}=prepared.structuredContent;
  await a.client.close();
  const b=await open();
  const exec=()=>b.call('codex_exec',b.signed('exec',{card,effort:'xhigh'})).catch(()=>null);
  const result=exec();
  await start('handoff');
  assert.ok((await exec()).isError);
  await b.client.close();
  await result;
  openGate('reconnect');
  await until(()=>mailRow(dir,id).result,'reply committed with zero MCP clients');
  assert.equal(get('counter'),1);
  const c=await open();
  const prepare=scope=>c.call('codex_card',c.signed('card',{title:'next',prompt:'new task'},scope));
  assert.equal((await prepare(randomUUID())).content.length,1);
  const attached=await prepare(session);
  assert.equal(attached.content.length,2);
  assert.ok(attached.content[1].text.includes(id));
  assert.match(attached.content[1].text,/answer handoff/);
  assert.equal((await prepare(session)).content.length,1);
  assert.equal(startedCount(dir,id),1);
  assert.equal(mailRow(dir,id).delivery,'delivered');
});

test('reconnect after service crash past launch reports an interruption without replaying a possible write',async t=>{
  const {a,dir,start,openGate,get}=await setup(t);
  const job=await a.launch({name:'uncertain',gate:'crashed',increment:true},['counter']);
  await start('uncertain');
  const id=job.prepared.structuredContent.callId;
  const worker=mailRow(dir,id).worker;
  assert.ok(worker>0&&worker!==process.pid&&worker!==a.pid);
  process.kill(worker,'SIGKILL');
  openGate('crashed');
  const report=await job.result;
  assert.equal(report.isError,true);
  assert.match(report.content[0].text,/未自动重跑/);
  assert.equal(mailRow(dir,id).phase,'interrupted');
  assert.equal(startedCount(dir,id),1);
  assert.ok(get('counter')<=1);
});


test('reconnect to the same pending headless call joins its live worker and preserves the original callId',async t=>{
  const {open,openGate,start,get,dir}=await setup(t);
  const original=await open(false);
  const spec={name:'headless',gate:'headless',increment:true};
  const job=await original.launch(spec,['counter']);
  await start('headless');
  const id=transaction(dir,db=>db.prepare('SELECT id FROM mail WHERE card IS NULL').get().id,true);
  await original.client.close();
  await job.result;
  const next=await open(false);
  const again=await next.launch(spec,['counter']);
  await until(()=>mailRow(dir,id).rejoined===1,'headless retry should reattach');
  const duplicate=await next.launch(spec,['counter']);
  assert.equal((await duplicate.result).isError,true);
  openGate('headless');
  const reply=await again.result;
  assert.equal(reply.content[0].text,'answer headless');
  assert.equal(reply.structuredContent.callId,id);
  assert.equal(reply.content.length,1);
  assert.equal(get('counter'),1);
  assert.equal(startedCount(dir,id),1);
  assert.equal(transaction(dir,db=>db.prepare('SELECT COUNT(*) AS n FROM mail').get().n,true),1);
});

test('reconnect treats a lost notification acknowledgement as ambiguous and never sends twice',async t=>{
  const {open,openGate,start,dir,home,session}=await setup(t);
  const original=await open(false);
  const fixture=agentFixture(home,session,true);
  const job=await original.launch({name:'noack',gate:'noack'},[]);
  await start('noack');
  const id=transaction(dir,db=>db.prepare('SELECT id FROM mail WHERE card IS NULL').get().id,true);
  await original.client.close();
  await job.result;
  openGate('noack');
  await until(()=>mailRow(dir,id).result,'saved despite disconnect');
  const first=await open(false,fixture.env);
  await first.call('agydex_stats',{view:'projects'});
  await until(()=>mailRow(dir,id).delivery==='uncertain','unknown notification outcome',10000);
  await first.client.close();
  const second=await open(false,fixture.env);
  await second.call('agydex_stats',{view:'projects'});
  const args=JSON.parse(fixture.sent()[0].body.match(/\{.+\}/u)[0]);
  const redeem=()=>second.call('codex_exec',second.signed('exec',args));
  assert.equal((await redeem()).content[0].text,'answer noack');
  assert.equal((await redeem()).isError,true);
  assert.equal(fixture.sent().length,1);
  assert.equal(startedCount(dir,id),1);
  assert.equal(mailRow(dir,id).delivery,'delivered');
});


test('reconnect isolates child callers, enforces revocation and purges expired payloads',async t=>{
  const {a,dir,open,openGate,start,project,session}=await setup(t);
  const child=randomUUID();
  const signed=(mode,args)=>({...args,...hookResult({hookEventName:'PreToolUse',workspacePaths:[project],
    rootConversationId:session,conversationId:child,projectId:fs.readdirSync(path.resolve(dir,'../projects'))[0].slice(0,-5),
    toolCall:{name:'mcp_agydex_agydex_codex_'+mode,args}},dir).overwrite});
  const spec={name:'child',gate:'child'};
  const make=()=>signed('card',{title:'child',prompt:JSON.stringify(spec)});
  const prepared=await a.call('codex_card',make());
  const {view,card,callId:id}=prepared.structuredContent;
  const result=a.call('codex_exec',signed('exec',{card,effort:'xhigh'})).catch(()=>null);
  await start('child');
  await a.client.close();
  await result;
  openGate('child');
  await until(()=>mailRow(dir,id).result,'offline child reply');
  const b=await open();
  const parent=await b.call('codex_card',b.signed('card',{title:'parent',prompt:'different'}));
  assert.equal(parent.content.length,1);
  await b.enable(false);
  assert.equal((await b.call('codex_card',make())).isError,true);
  await b.enable(true);
  const childReply=await b.call('codex_card',make());
  assert.match(childReply.content[1].text,/answer child/);
  assert.equal(startedCount(dir,id),1);
  transaction(dir,db=>db.prepare('UPDATE mail SET expires=0 WHERE id=?').run(id));
  const read=await b.call('codex_card_result',{view,key:prepared._meta.resultKey});
  assert.equal(read.isError,true);
  await until(()=>!mailRow(dir,id),'expired task cleared');
});

test('reconnect skips damaged ciphertext without replay or starvation of another result',async t=>{
  const {a,dir,open,start,openGate}=await setup(t);
  const first=await a.launch({name:'damaged',gate:'all'},[]);
  const second=await a.launch({name:'valid',gate:'all'},[]);
  const ids=[first,second].map(j=>j.prepared.structuredContent.callId);
  await Promise.all([start('damaged'),start('valid')]);
  await a.client.close();
  await Promise.all([first.result,second.result]);
  openGate('all');
  await until(()=>ids.every(id=>mailRow(dir,id).result),'offline pair committed');
  transaction(dir,db=>db.prepare('UPDATE mail SET result=zeroblob(32),changed=0 WHERE id=?').run(ids[0]));
  const b=await open();
  const next=await b.call('codex_card',b.signed('card',{title:'read',prompt:'new'}));
  assert.equal(next.content.length,3);
  assert.match(next.content[1].text,/无法验证/);
  assert.match(next.content[2].text,/answer valid/);
  for(const id of ids)assert.equal(startedCount(dir,id),1);
});

test('Sidecar handles concurrent gateways, queued writes, live cards and proactive offline delivery with no MCP process',async t=>{
  const {a,open,start,startSidecar,home,dir,openGate,get,install,session}=await setup(t,3,true);
  const fixture=agentFixture(home,session,false,install);
  const pid=await startSidecar(fixture.env);
  const b=await open();
  const one=await a.launch({name:'writer1',gate:'hold1',increment:true,progress:true},['counter']);
  await start('writer1');
  const id1=one.prepared.structuredContent.callId;
  const two=await b.launch({name:'writer2',increment:true},['counter']);
  await b.status(two,'queued');
  const id2=two.prepared.structuredContent.callId;
  const worker=mailRow(dir,id1).worker;
  assert.equal(mailRow(dir,id2).worker,worker,'one shared worker for independent MCP backends');
  assert.equal((await b.state(two)).queueReason,'resource');
  const progress=await a.call('codex_card_progress',{view:one.view,details:true});
  assert.match(JSON.stringify(progress.structuredContent.feed),/Wolfram/);
  const parallel=await b.launch({name:'parallel'},[]);
  assert.equal((await parallel.result).content[0].text,'answer parallel');
  assert.equal(mailRow(dir,parallel.prepared.structuredContent.callId).worker,worker);
  await Promise.all([a.client.close(),b.client.close()]);
  await Promise.all([one.result,two.result]);
  openGate('hold1');
  await until(()=>[id1,id2].every(id=>mailRow(dir,id).delivery==='notified'),'autonomous notification',12500);
  assert.equal(get('counter'),2);
  assert.equal(get('writer1.started').thread,get('writer2.started').thread);
  assert.equal(fixture.sent().length,2);
  for(const id of [id1,id2]){
    assert.equal(startedCount(dir,id),1);
    assert.equal(mailRow(dir,id).sender,pid);
  }
  const c=await open();
  for(const notice of fixture.sent()){
    assert.equal(notice.target,session);
    const args=JSON.parse(notice.body.match(/\{.+\}/u)[0]);
    const redeem=()=>c.call('codex_exec',c.signed('exec',args));
    const reply=await redeem();
    assert.ok(!reply.isError);
    assert.ok(notice.body.includes(reply.structuredContent.callId));
    assert.equal((await redeem()).isError,true);
  }
  assert.equal(fixture.sent().length,2);
});

test('Sidecar refuses a host project mismatch and leaves the result for verified fallback',async t=>{
  const {a,open,start,startSidecar,openGate,dir,home,install,session}=await setup(t,3,true);
  const fixture=agentFixture(home,session,false,install);
  const job=await a.launch({name:'mismatch',gate:'done'},[]);
  await start('mismatch');
  await a.client.close();
  await job.result;
  openGate('done');
  const id=job.prepared.structuredContent.callId;
  await until(()=>mailRow(dir,id).result,'offline result');
  await startSidecar({...fixture.env,TEST_WRONG_PROJECT:'1'});
  await until(()=>fs.existsSync(path.join(install,'checked')),'host metadata checked');
  await sleep(300);
  assert.equal(fixture.sent().length,0);
  const b=await open();
  const response=await b.call('codex_card',b.signed('card',{title:'next',prompt:'new'}));
  assert.match(response.content[1].text,/answer mismatch/);
  assert.equal(startedCount(dir,id),1);
});

test('Sidecar supervisor restarts after a crash while the worker completes exactly once',async t=>{
  const {a,start,startSidecar,hostPid,openGate,get,dir,home,install,session}=await setup(t,3,true);
  const fixture=agentFixture(home,session,false,install);
  const pid=await startSidecar(fixture.env);
  const job=await a.launch({name:'recovered',increment:true,gate:'resume'},['counter']);
  await start('recovered');
  const id=job.prepared.structuredContent.callId;
  await a.client.close();
  await job.result;
  assert.ok(pid>0&&pid!==process.pid);
  process.kill(pid,'SIGKILL');
  await until(()=>hostPid()&&hostPid()!==pid,'supervisor recovery',9000);
  openGate('resume');
  await until(()=>mailRow(dir,id).delivery==='notified','delivery after recovery',11500);
  assert.equal(mailRow(dir,id).sender,hostPid());
  assert.equal(get('counter'),1);
  assert.equal(fixture.sent().length,1);
  assert.equal(startedCount(dir,id),1);
});

const rounds=Number(process.env.AGYDEX_STRESS_ROUNDS??1);
assert.ok(Number.isInteger(rounds)&&rounds>0&&rounds<=1000);
for(let round=1;round<=rounds;round++)test('three MCP processes share three slots under burst load, never double-book a file or drop a result #'+round,async t=>{
  const supervised=process.env.AGYDEX_STRESS_SIDECAR==='1';
  const {a,open,openGate,start,exists,dir,get,startSidecar}=await setup(t,3,supervised);
  if(supervised)await startSidecar();
  const clients=[a,...await Promise.all([open(false),open(false)])];
  const batch=async(i,gate)=>clients[i%3].launch({name:'job'+i,increment:i%4===0,gate},
    [i%4===0?'counter':'file-'+i],randomUUID());
  const initial=await Promise.all([0,1,2].map(i=>batch(i,'all')));
  await Promise.all([0,1,2].map(i=>start('job'+i)));
  const rest=await Promise.all(Array.from({length:13},(_,i)=>batch(i+3)));
  const all=[...initial,...rest];
  try {
    await until(async()=>(await a.stats('activity','')).queue.length===rest.length,'13 tasks waiting');
    for(let i=3;i<all.length;i++) assert.equal(exists('job'+i+'.started'),false);
    for(const file of fs.readdirSync(path.join(dir,'queue')).filter(f=>f.endsWith('.json'))) {
      const raw=fs.readFileSync(path.join(dir,'queue',file),'utf8');
      assert.doesNotMatch(raw,/file-|counter|job\d|gate|prompt|session/);
    }
  } catch(e) {
    const ended=await Promise.all(all.map(j=>Promise.race([j.result,sleep(1,null)])));
    assert.fail(e.message+' '+JSON.stringify(ended));
  } finally { openGate('all'); }
  const responses=await Promise.all(all.map(j=>j.result));
  for(const [i,r] of responses.entries()) assert.equal(r.content?.[0].text,'answer job'+i,JSON.stringify(r));
  assert.equal(new Set(responses.map(r=>r.structuredContent.callId)).size,all.length);
  if(supervised)assert.equal(new Set(responses.map(r=>mailRow(dir,r.structuredContent.callId).worker)).size,1);
  try {await until(()=>preflight(dir,()=>false).ready,'all tickets released');}
  catch(e) {
    const queue=fs.readdirSync(path.join(dir,'queue'));
    const pending=fs.readdirSync(path.join(dir,'usage')).filter(f=>f.endsWith('.json'))
      .map(f=>JSON.parse(fs.readFileSync(path.join(dir,'usage',f),'utf8'))).filter(row=>row.status!=='completed');
    assert.fail(e.message+' '+JSON.stringify({preflight:preflight(dir,()=>false),queue,pending}));
  }
  const {rows}=await a.stats('history');
  assert.equal(rows.length,all.length);
  await until(()=>transaction(dir,db=>db.prepare("SELECT count(*) AS n FROM jobs WHERE phase='completed'").get().n,true)===all.length,'all terminal events recorded');
  const events=transaction(dir,db=>db.prepare('SELECT id,phase FROM events ORDER BY seq').all(),true);
  for(const {structuredContent:{callId}} of responses){
    const chain=events.filter(e=>e.id===callId).map(e=>e.phase);
    assert.deepEqual(chain.filter(s=>s!=='returned'),['queued','granted','running','completed']);
    assert.ok(chain.filter(s=>s==='returned').length<=1);
  }
  assert.deepEqual(fs.readdirSync(path.join(dir,'queue')),[]);
  assert.equal(get('counter'),4);
  const edges=rows.flatMap(r=>[[r.start,1],[r.end,-1]]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  let running=0,peak=0;
  for(const [,change] of edges) peak=Math.max(peak,running+=change);
  assert.equal(peak,3);
  assert.ok(rows.every(r=>r.status==='completed'));
});

test('killing the elected service recovers its never-started waiter exactly once',async t=>{
  const {a,open,dir,start,openGate,exists,get}=await setup(t,1);
  const leader=await open(),follower=await open();
  // Identify the dedicated backend started for this isolated client.
  const probe=await leader.launch({name:'probe'},[],randomUUID());
  assert.equal((await probe.result).content[0].text,'answer probe');
  await leader.status(probe,'completed');
  const usage=path.join(dir,'usage',probe.prepared.structuredContent.callId+'.json');
  const pid=JSON.parse(fs.readFileSync(usage,'utf8')).pid;
  const owner=await a.launch({name:'original',increment:true,gate:'hold'},['counter']);
  await start('original');
  const lost=await leader.launch({name:'lost',increment:true},['counter']);
  await leader.status(lost,'queued');
  const last=await follower.launch({name:'survivor',increment:true},['counter']);
  await follower.status(last,'queued');
  const elected=()=>transaction(dir,db=>db.prepare('SELECT pid FROM dispatcher').get()?.pid,true);
  assert.ok(Number.isSafeInteger(pid)&&pid>0&&pid!==process.pid);
  assert.equal(elected(),pid);
  process.kill(pid,'SIGKILL');
  const lostId=lost.prepared.structuredContent.callId;
  await until(()=>elected()!==pid,'a different dispatcher takes over');
  await a.status(owner,'running');
  assert.ok(!exists('lost.started')&&!exists('survivor.started'));
  openGate('hold');
  assert.equal((await owner.result).content[0].text,'answer original');
  assert.equal((await last.result).content[0].text,'answer survivor');
  await follower.status(last,'completed');
  assert.equal((await lost.result).content[0].text,'answer lost');
  assert.equal(get('counter'),3);
  assert.equal(get('original.started').thread,get('survivor.started').thread);
  assert.equal(transaction(dir,db=>db.prepare("SELECT count(*) AS n FROM events WHERE id=? AND phase='running'").get(lostId).n,true),1);
  await until(()=>preflight(dir,()=>false).ready,'no scheduling claims remain after takeover');
});
