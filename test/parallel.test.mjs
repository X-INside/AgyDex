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
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {describe} from '../src/releases.mjs';
import {transaction} from '../src/ledger.mjs';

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
async function setup(t,maxConcurrent=3) {
  const home=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'agydex-queue-')));
  const project=path.join(home,'project'),config=path.join(home,'.gemini/config');
  const dir=path.join(config,'agydex'),id=randomUUID(),session=randomUUID();
  const file=name=>path.join(project,name),exists=name=>fs.existsSync(file(name));
  const clients=[];
  t.after(async()=>{
    await Promise.allSettled(clients.map(c=>c.close()));
    fs.rmSync(home,{recursive:true,force:true,maxRetries:5});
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
  async function open(inline=true) {
    const client=new Client({name:'test-host',version:'1'},{capabilities:inline?
      {extensions:{'io.modelcontextprotocol/ui':{mimeTypes:['text/html;profile=mcp-app']}}}:{}});
    const transport=new StdioClientTransport({command:process.execPath,args:[path.join(plugin,'dist/entry.cjs')],
      cwd:home,env:{HOME:home,USERPROFILE:home,CODEX_HOME:path.join(home,'.codex'),PLUGIN_ROOT:plugin},stderr:'pipe'});
    transport.stderr.resume();
    await client.connect(transport);
    clients.push(client);
    const call=(name,args={},signal)=>client.callTool({name,arguments:args},undefined,{signal,timeout:13000});
    const signed=(mode,args,conversation=session)=>({...args,...hookResult({hookEventName:'PreToolUse',workspacePaths:[project],
      rootConversationId:conversation,conversationId:conversation,projectId:id,toolCall:{name:'mcp_agydex_agydex_codex_'+mode,args}},dir).overwrite});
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
    return {client,call,launch,state,status,stats,enable,signed};
  }
  const a=await open();
  await a.enable(true);
  return {a,open,openGate,start,get,exists,dir,project,session,limit,home};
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
  const follow=await a.launch({name:'follow'},[]);
  await a.status(follow,'queued');
  assert.equal((await a.state(follow)).queueReason,'thread');
  const independent=await b.launch({name:'unrelated'},[],randomUUID());
  assert.equal((await independent.result).content[0].text,'answer unrelated');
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

test('EOF cancels the effort-lock waiter before launch, even when a different call is active',async t=>{
  const {a,open,project,dir,session,exists,start}=await setup(t);
  const observer=await open();
  const other=await a.launch({name:'witness',gate:'never'},['other.txt'],randomUUID());
  await start('witness');
  const release=tryLock(stateFile(project,dir,'session',{session:digest(session)})+'.lock');
  assert.ok(release);
  try {
    const blocked=await a.launch({name:'late'},['result.txt']);
    await a.status(blocked,'queued');
    assert.equal((await a.state(blocked)).queueReason,'effort');
    const close=a.client.close();
    await observer.status(other,'cancelled');
    release();
    await Promise.all([close,other.result,blocked.result]);
    assert.equal(exists('late.started'),false);
    assert.equal((await observer.stats('history')).rows.length,1);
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
  limit(2);
  await start('two');
  const never=await a.launch({name:'never'},['c']);
  await a.status(never,'queued');
  await b.enable(false);
  openGate('go');
  const results=await Promise.all([one.result,two.result,never.result]);
  assert.ok(!results[0].isError&&!results[1].isError);
  assert.ok(results[2].isError);
  assert.ok(!exists('cancelled.started')&&!exists('never.started'));
  await until(async()=>(await a.stats('history')).rows.every(r=>r.end),'CLI exits');
  assert.equal((await b.stats('history')).rows.length,2);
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

test('EOF drops a whole waiting connection without cancelling the owner on another connection',async t=>{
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
  await until(()=>queued(0),'queue should be empty');
  assert.equal((await a.state(first)).status,'running');
  assert.equal(preflight(dir,()=>false).running,1);
  openGate('done');
  await first.result;
  await a.status(first,'completed');
  await until(()=>preflight(dir,()=>false).ready,'ticket released');
  assert.equal(exists('capacity.started')||exists('other.started'),false);
  assert.equal((await a.stats('history')).rows.length,1);
});

const rounds=Number(process.env.AGYDEX_STRESS_ROUNDS??1);
assert.ok(Number.isInteger(rounds)&&rounds>0&&rounds<=1000);
for(let round=1;round<=rounds;round++)test('three MCP processes share three slots under burst load, never double-book a file or drop a result #'+round,async t=>{
  const {a,open,openGate,start,exists,dir,get}=await setup(t);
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

test('killing the elected MCP leaves other connections running and fences the interrupted queue entry',async t=>{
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
  assert.equal((await lost.result).isError,true);
  await follower.status(lost,'interrupted');
  await until(()=>elected()!==pid,'a different dispatcher takes over');
  await a.status(owner,'running');
  assert.ok(!exists('lost.started')&&!exists('survivor.started'));
  openGate('hold');
  assert.equal((await owner.result).content[0].text,'answer original');
  assert.equal((await last.result).content[0].text,'answer survivor');
  await follower.status(last,'completed');
  assert.equal(get('counter'),2);
  assert.equal(get('original.started').thread,get('survivor.started').thread);
  assert.equal(exists('lost.started'),false);
  await until(()=>preflight(dir,()=>false).ready,'no scheduling claims remain after takeover');
});
