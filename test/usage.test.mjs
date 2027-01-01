import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {meter,history,createHistoryReader} from '../src/usage.mjs';
import {saveAlias} from '../src/sessions.mjs';
import {windows,queryQuota} from '../src/quota.mjs';
import {runTask} from '../src/run.mjs';
import {digest} from '../src/effort.mjs';
import {activityOnly,mergeHistory,groupSessions,sessionName,callerName,callerSource} from '../ui/sessions.mjs';
import {setTimeout as pause} from 'node:timers/promises';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bridge-usage-'));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const selection={effort:'max',requested_effort:'xhigh',effort_reason:'unverified_context'};
const thread=randomUUID();

test('only Codex windows count',()=>{
  const primary={usedPercent:14,windowDurationMins:300,resetsAt:100};
  assert.deepEqual(windows({rateLimitsByLimitId:{codex:{primary,secondary:{usedPercent:105}}}}),
    [{left:86,reset:100000,minutes:300},{left:0,reset:null,minutes:null}]);
  assert.deepEqual(windows({rateLimits:{primary,limitId:'other'}}),[]);
});
test('token accounting: no double count, no paths or thread IDs in the client',()=>{
  const m=meter(dir,path.join(dir,'demo'),'review',selection,Date.now());
  m.event({type:'thread.started',thread_id:thread});
  const event={type:'turn.completed',usage:{input_tokens:100,cached_input_tokens:74,output_tokens:22,reasoning_output_tokens:20}};
  m.event(event);m.event(event);
  assert.equal(history(dir).rows[0].status,'running');
  m.finish('completed',1);
  const h=history(dir);
  assert.deepEqual(h.rows[0].tokens,{input:100,output:22,cached:74,reasoning:20});
  assert.equal(h.rows[0].project,'demo');
  assert.ok(!('micros' in h.rows[0]) && !('creditStatus' in h.rows[0]));
  for(const secret of [thread,path.basename(dir)]) assert.ok(!JSON.stringify(h).includes(secret));
  const folder=path.join(dir,'usage');
  fs.copyFileSync(path.join(folder,fs.readdirSync(folder)[0]),path.join(folder,randomUUID()+'.json'));
  fs.writeFileSync(path.join(folder,randomUUID()+'.json'),'{');
  assert.equal(history(dir).rows.length,1);
  assert.equal(history(dir).skipped,2);
});
test('a transient file lock retries only the final usage snapshot without sending another reply',async t=>{
  const state=fs.mkdtempSync(path.join(dir,'locked-'));
  const published=[];
  const job=meter(state,'demo','exec',selection,Date.now(),undefined,true,undefined,undefined,
    {publish:row=>published.push(row.status)});
  const rename=fs.renameSync;
  let attempts=0;
  t.mock.method(fs,'renameSync',(from,to)=>{
    if(path.dirname(to)===path.join(state,'usage')&&++attempts===1)
      throw Object.assign(Error('sharing violation'),{code:'EPERM'});
    return rename(from,to);
  });
  job.finish('completed');
  assert.equal(history(state).rows[0].status,'running');
  const until=Date.now()+2000;
  while(attempts<2&&Date.now()<until) await pause(10);
  assert.equal(attempts,2);
  assert.equal(history(state).rows[0].status,'completed');
  assert.deepEqual(published,['running','completed']);
  assert.equal(fs.readdirSync(path.join(state,'usage')).length,1);
});
test('records written before credits were removed still load',()=>{
  const old=fs.mkdtempSync(path.join(dir,'legacy-'));
  fs.mkdirSync(path.join(old,'usage'));
  fs.writeFileSync(path.join(old,'usage',randomUUID()+'.json'),JSON.stringify({project:'old',start:1,end:2,mode:'exec',
    effort:'max',requested:'max',reason:'unverified_context',status:'completed',thread:null,tokens:null,micros:5,
    checked:0,attempts:2,commands:null,total:77}));
  const [row]=history(old).rows;
  assert.equal(row.total,77);
  assert.ok(!('micros' in row));
});
test('two exec calls can resume one Codex thread, a copied file is still counted once',()=>{
  const dir2=fs.mkdtempSync(path.join(dir,'resume-'));
  for(const input_tokens of [100,200]) {
    const job=meter(dir2,'demo','exec',selection,123,digest('one'));
    job.event({type:'thread.started',thread_id:thread});
    job.event({type:'turn.completed',usage:{input_tokens,output_tokens:20}});
    job.finish('completed');
  }
  const folder=path.join(dir2,'usage');
  const names=fs.readdirSync(folder);
  fs.copyFileSync(path.join(folder,names[0]),path.join(folder,randomUUID()+'.json'));
  const h=history(dir2);
  assert.equal(h.skipped,1);
  assert.equal(h.rows.length,2);
  assert.equal(h.rows.reduce((n,r)=>n+r.tokens.input+r.tokens.output,0),340);
  assert.deepEqual(new Set(h.rows.map(r=>r.id+'.json')),new Set(names));
  for(const name of fs.readdirSync(folder)) {
    const file=path.join(folder,name);
    const data=JSON.parse(fs.readFileSync(file));
    delete data.callId;
    fs.writeFileSync(file,JSON.stringify(data));
  }
  assert.equal(history(dir2).rows.length,2,'legacy duplicate snapshots');
});
test('usage groups by verified conversation across calls, never by project or unverified ID',()=>{
  const dir2=fs.mkdtempSync(path.join(dir,'sessions-'));
  const one=digest(randomUUID()),two=digest(randomUUID());
  for(const [i,id] of [one,two,one,undefined,undefined].entries()) {
    const m=meter(dir2,'same','exec',selection,100-i,id);
    m.event({type:'thread.started',thread_id:randomUUID()});
    m.finish('completed');
  }
  const {rows}=history(dir2);
  const groups=groupSessions(rows);
  assert.deepEqual(groups.map(group=>group.length),[2,1,1,1]);
  assert.equal(groups[0][0].session,one.slice(0,16));
  assert.equal(sessionName(groups[0][0]),'未命名会话');
  assert.equal(sessionName(groups[3][0]),'未识别会话');
  assert.ok(!JSON.stringify(rows).includes(one));
});
test('live updates, removals and aliases merge into history, a lagging window gets a fresh snapshot',async()=>{
  const root=fs.mkdtempSync(path.join(dir,'delta-'));
  const session=digest(randomUUID()),read=createHistoryReader(root);
  meter(root,'demo','exec',selection,1,session).finish('completed');
  const first=read();
  let {stamp,rows}=first;
  const poll=()=>{
    const change=read({since:stamp,activity:true});
    assert.ok(change.changes);
    const live=activityOnly(rows,change);
    stamp=change.stamp;
    rows=mergeHistory(rows,change);
    assert.deepEqual(rows,history(root).rows);
    return {change,live};
  };
  assert.deepEqual(read({since:stamp,activity:true}),{stamp});
  await pause(15);
  const task=meter(root,'demo','exec',selection,2,session);
  const added=poll();
  assert.equal(added.live,false);
  assert.equal(added.change.changes.length,1);
  assert.equal(rows[0].status,'running');
  assert.deepEqual(read({since:first.stamp,activity:true}),added.change);
  task.sent('ABCD中文🧪','前缀\n\n');
  assert.equal(poll().live,false);
  assert.deepEqual(rows[0].promptStats,{chars:7,prefixChars:4,estimatedTokens:4});
  assert.doesNotMatch(JSON.stringify(rows),/ABCD|前缀|🧪/);
  task.event({type:'item.completed',item:{id:'1',type:'command_execution'}});
  assert.equal(poll().live,true);
  assert.equal(rows[0].commands,1);
  assert.deepEqual(read({since:first.stamp,activity:true}).rows,rows);
  task.finish('completed');
  assert.equal(poll().live,false);
  assert.equal(rows[0].status,'completed');
  assert.equal(rows[0].commandStats.unknown,1);
  saveAlias({session:rows[0].session,alias:'别名',previous:''},root);
  assert.equal(poll().change.changes.length,2);
  assert.equal(sessionName(rows[0]),'别名');
  await pause(15);
  const removed=rows[1].id;
  fs.unlinkSync(path.join(root,'usage',removed+'.json'));
  assert.deepEqual(poll().change.removed,[removed]);
  assert.equal(rows.length,1);
});
test('host titles win across both indices, only attested conversations are shown',t=>{
  let sqlite;
  try {sqlite=process.getBuiltinModule('node:sqlite');} catch {}
  if(!sqlite) return t.skip('No built-in SQLite');
  const base=fs.mkdtempSync(path.join(dir,'with-index-'));
  const dir2=path.join(base,'config','agydex');
  fs.mkdirSync(path.join(base,'antigravity'));
  const id=randomUUID();
  const db=new sqlite.DatabaseSync(path.join(base,'antigravity','conversation_summaries.db'));
  db.exec('CREATE TABLE conversation_summaries (conversation_id text primary key, title text, preview text)');
  const q=db.prepare('INSERT INTO conversation_summaries VALUES (?,?,?)');
  q.run(id,'已核对的主会话','private preview');
  q.run(randomUUID(),'private title','private preview');
  db.close();
  meter(dir2,'demo','exec',selection,100,digest(id)).finish('completed');
  const h=history(dir2);
  assert.equal(h.rows[0].title,'已核对的主会话');
  assert.ok(!JSON.stringify(h).includes(id));
  assert.doesNotMatch(JSON.stringify(h),/private/);
  const file=path.join(dir2,'usage',h.rows[0].id+'.json');
  assert.doesNotMatch(fs.readFileSync(file,'utf8'),/已核对的主会话|private/);
  fs.mkdirSync(path.join(base,'antigravity-cli'));
  const cli=new sqlite.DatabaseSync(path.join(base,'antigravity-cli','conversation_summaries.db'));
  cli.exec('CREATE TABLE conversation_summaries (conversation_id text primary key, title text, preview text)');
  const add=cli.prepare('INSERT INTO conversation_summaries VALUES (?,?,?)');
  const other=randomUUID(),empty=randomUUID();
  try {
    add.run(id,'','private body');
    add.run(other.toUpperCase(),' CLI 名称 ','private body');
    add.run(empty,null,'');
  } finally {cli.close();}
  for(const [n,s] of [other,empty].entries()) meter(dir2,'demo','exec',selection,101+n,digest(s)).finish('completed');
  const data=history(dir2).rows;
  assert.ok(data.every(r=>r.source==='cli'));
  assert.deepEqual(data.map(sessionName),['未命名会话','CLI 名称','已核对的主会话']);
  assert.doesNotMatch(JSON.stringify(data),/private/);
});
test('mirrored desktop and CLI chats use their originating app and its current title',t=>{
  const sqlite=process.getBuiltinModule?.('node:sqlite');
  if(!sqlite) return t.skip('No built-in SQLite');
  const base=fs.mkdtempSync(path.join(dir,'mirror-'));
  const state=path.join(base,'config','agydex');
  const desktop=randomUUID(),cli=randomUUID();
  for(const app of ['antigravity-cli','antigravity']) {
    fs.mkdirSync(path.join(base,app));
    const db=new sqlite.DatabaseSync(path.join(base,app,'conversation_summaries.db'));
    try {
      db.exec('CREATE TABLE conversation_summaries (conversation_id text primary key,title text,app_data_dir text)');
      const add=db.prepare('INSERT INTO conversation_summaries VALUES (?,?,?)');
      add.run(desktop,app==='antigravity'?'桌面会话':'stale',path.join(base,'antigravity'));
      add.run(cli,app==='antigravity-cli'?'终端会话':'stale',path.join(base,'antigravity-cli'));
    } finally {db.close();}
  }
  meter(state,'demo','exec',selection,1,digest(cli)).finish('completed');
  meter(state,'demo','exec',selection,2,digest(desktop)).finish('completed');
  const {rows}=history(state);
  assert.deepEqual(rows.map(callerSource),['Antigravity 桌面端','Antigravity CLI']);
  assert.deepEqual(rows.map(callerName),['桌面会话','终端会话']);
  assert.ok(!JSON.stringify(rows).includes(base));
});
test('live and recent calls use Antigravity names, independent of the Codex thread and root grouping',async t=>{
  const sqlite=process.getBuiltinModule?.('node:sqlite');
  if(!sqlite) return t.skip('No built-in SQLite');
  const base=fs.mkdtempSync(path.join(dir,'caller-'));
  const state=path.join(base,'config','agydex');
  const folder=path.join(base,'antigravity');
  fs.mkdirSync(folder);
  const db=new sqlite.DatabaseSync(path.join(folder,'conversation_summaries.db'));
  t.after(()=>db.close());
  db.exec('CREATE TABLE conversation_summaries (conversation_id text primary key,title text,preview text,source text)');
  const add=db.prepare('INSERT INTO conversation_summaries VALUES (?,?,?,?)');
  const root=randomUUID(),child=randomUUID(),codex=randomUUID();
  const prefix='联调任务 🌟'.padEnd(60,'甲');
  add.run(root,'',prefix+'乙 hidden body','CORTEX_TRAJECTORY_SOURCE_CLI');
  add.run(child,'检查构建结果','hidden preview','');
  add.run(codex,'wrong thread','hidden preview','');
  const a=meter(state,'demo','exec',selection,1,digest(root));
  a.event({type:'thread.started',thread_id:codex});
  a.finish('completed');
  const b=meter(state,'demo','exec',selection,2,digest(root),true,digest(child));
  b.event({type:'thread.started',thread_id:codex});
  const read=createHistoryReader(state);
  const first=read();
  assert.equal(groupSessions(first.rows).length,1);
  assert.equal(callerName(first.rows[0]),'检查构建结果');
  assert.equal(callerSource(first.rows[1]),'Antigravity CLI');
  assert.equal(callerName(first.rows[1]),prefix+'…');
  assert.equal(sessionName(first.rows[0]),prefix+'…');
  assert.doesNotMatch(JSON.stringify(first),/hidden|wrong thread/);
  assert.ok(!JSON.stringify(first).includes(digest(child)));
  await pause(20);
  db.prepare("UPDATE conversation_summaries SET title='发布核对' WHERE conversation_id=?").run(child);
  const changed=read({since:first.stamp,activity:true});
  assert.equal(changed.changes.length,1);
  assert.equal(activityOnly(first.rows,changed),false);
  assert.equal(callerName(changed.changes[0]),'发布核对');
  b.finish('completed');
  assert.equal(callerName(read().rows[0]),'发布核对');
  const raw=fs.readFileSync(path.join(state,'usage',first.rows[0].id+'.json'),'utf8');
  assert.doesNotMatch(raw,/发布核对|联调任务|检查构建结果|hidden/);
  assert.ok(!raw.includes(child)&&!raw.includes(root));
  db.prepare("UPDATE conversation_summaries SET preview='检查 token=secret-value' WHERE conversation_id=?").run(root);
  assert.equal(sessionName(history(state).rows[0]),'检查 token=[redacted]');
  saveAlias({session:first.rows[1].session,alias:'本地别名',previous:''},state);
  const named=history(state).rows;
  assert.equal(callerName(named[0]),'发布核对');
  assert.equal(callerName(named[1]),'本地别名');
  assert.equal(named[1].displayName,undefined);
});
test('live progress follows structured steps and command events without recording text or inventing totals',()=>{
  const dir2=fs.mkdtempSync(path.join(dir,'active-'));
  const m=meter(dir2,'demo','exec',selection,Date.now(),digest('a'));
  const row=()=>history(dir2).rows[0];
  assert.equal(row().plan,undefined);
  const cmd={id:'c',type:'command_execution',command:'secret command'};
  m.event({type:'item.started',item:cmd});
  assert.equal(row().activity,'command_execution');
  m.event({type:'item.updated',item:{type:'todo_list',items:[{completed:true,text:'secret task'},{completed:false}]}});
  assert.deepEqual(row().plan,{done:1,total:2});
  m.event({type:'item.updated',item:{type:'todo_list',items:[{completed:true},{completed:true},{completed:false}]}});
  assert.deepEqual(row().plan,{done:2,total:3});
  for(let i=0;i<2;i++) m.event({type:'item.completed',item:cmd});
  assert.equal(row().commands,1);
  assert.equal(row().activity,'working');
  assert.doesNotMatch(fs.readFileSync(path.join(dir2,'usage',row().id+'.json'),'utf8'),/secret/);
  m.event({type:'item.updated',item:{type:'todo_list',items:[{text:'no status'}]}});
  assert.equal(row().plan,undefined);
  m.event({type:'item.updated',item:{type:'plan',plan:[{status:'in_progress'}]}});
  assert.deepEqual(row().plan,{done:0,total:1});
  m.finish('cancelled');
  assert.equal(row().status,'cancelled');
  assert.equal(row().plan,undefined);
  assert.equal(row().activity,undefined);
});
test('failed runs, token coverage and absence of prompt or answer',async()=>{
  const root=path.join(dir,'sample');fs.mkdirSync(root);
  const out=path.join(dir,'history');
  const run=task=>runTask({cli:{bin:process.execPath,prefix:[fileURLToPath(new URL('./fixture.mjs',import.meta.url))]},
    project:{root,enabled:true},prompt:task,effort:'max'},out);
  const ok=await run('private input');
  assert.match(ok.answer,/private input/);
  await assert.rejects(run('error'));
  const {rows}=history(out);
  assert.equal(rows[0].status,'failed');
  assert.equal(rows[0].tokens,null);
  assert.deepEqual(rows[1].tokens,{input:100,output:22,cached:74,reasoning:20});
  assert.equal(rows[1].mode,'exec');
  for(const f of fs.readdirSync(path.join(out,'usage'))) assert.doesNotMatch(fs.readFileSync(path.join(out,'usage',f),'utf8'),/private input|earlier|internal-log|token=|internal-reasoning/);
});
test('a separate dashboard reader sees progress before the CLI closes and cancellation removes it',async()=>{
  const out=fs.mkdtempSync(path.join(dir,'read-while-running-'));
  const controller=new AbortController();
  const task=runTask({cli:{bin:process.execPath,prefix:[fileURLToPath(new URL('./fixture.mjs',import.meta.url))]},
    project:{root:out,enabled:true},prompt:'wait',effort:'max',signal:controller.signal,
    context:{session:digest('session')}},out);
  const cancelled=assert.rejects(task,/Cancelled/);
  try {
    for(let i=0;i<100&&history(out).rows[0]?.activity!=='command_execution';i++) await pause(30);
    const [active]=history(out).rows;
    assert.equal(active.status,'running');
    assert.equal(active.activity,'command_execution');
    assert.deepEqual(active.plan,{done:1,total:2});
    assert.equal(active.session,digest('session').slice(0,16));
    assert.doesNotMatch(JSON.stringify(active),/private|wait/);
  } finally {
    controller.abort();
    await cancelled;
  }
  assert.equal(history(out).rows[0].status,'cancelled');
  assert.equal(history(out).rows[0].plan,undefined);
});
test('only the rate limit RPC is sent over stdio',async()=>{
  const script=path.join(dir,'quota.mjs');
  fs.writeFileSync(script,[
    "import {createInterface} from 'node:readline';",
    "for await (const line of createInterface({input:process.stdin})) {",
    "const {id,method}=JSON.parse(line);",
    "if(method==='initialized')continue;",
    "if(!['initialize','account/rateLimits/read'].includes(method))process.exit(1);",
    "console.log(JSON.stringify({id,result:{rateLimits:{primary:{usedPercent:20,windowDurationMins:10080}}}}));",
    "}"
  ].join('\n'));
  const result=await queryQuota({bin:process.execPath,prefix:[script]});
  assert.equal(result.limits[0].left,80);
  assert.equal(result.limits[0].minutes,10080);
});
