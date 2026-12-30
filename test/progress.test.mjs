import test from 'node:test';
import assert from 'node:assert/strict';
import {progressLog,cliHealth} from '../src/progress.mjs';
import {createCards} from '../src/cards.mjs';
import {actionSummary,healthSummary} from '../ui/progress.mjs';
import {randomUUID} from 'node:crypto';
import {meter} from '../src/usage.mjs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const item=(type,fields={})=>({type:'item.completed',item:{type,...fields}});
const update=(text,id=randomUUID())=>item('agent_message',{id,phase:'commentary',text});
const command=(id,exit_code)=>item('command_execution',{id,exit_code,command:'private command',aggregated_output:'private stdout'});
test('separate child status, elapsed silence, connection loss and checks that have expired',()=>{
  const now=245000;
  const row={start:0,lastEventAt:65000,timeline:{stages:[]},health:{state:'alive',checkedAt:now-2000}};
  const summary=(t,disconnected)=>healthSummary(row,t,String,disconnected);
  assert.deepEqual(summary(now),{process:'CLI 进程存活',freshness:'180000 无新事件',tone:'quiet'});
  assert.equal(summary(now-1).tone,'live');
  assert.equal(summary(now+16000).process,'进程待确认');
  assert.equal(summary(now,true).process,'连接中断');
  delete row.lastEventAt;
  assert.equal(summary(now).freshness,'等待首个事件 · 245000');
  assert.equal(summary(now).tone,'quiet');
  row.idleMinutes=0;
  assert.equal(summary(now).tone,'live');
  row.idleMinutes=5;
  assert.equal(summary(now).tone,'live');
  row.idleMinutes=1;
  assert.equal(summary(now).tone,'quiet');
  delete row.timeline;
  assert.deepEqual(summary(now),{process:'CLI 进程存活',freshness:'无事件流',tone:'live'});
  row.health.state='exited';
  assert.equal(summary(now).process,'CLI 已退出');
  assert.equal(actionSummary({files:2,commands:3,failed:1,unknown:1}),'已编辑 2 个文件 · 已运行 3 条命令 · 1 条非零退出 · 1 条退出码未知');
});

test('publish only explicit public commentary and group completed actions without exposing payloads',()=>{
  const log=progressLog();
  const msg=update('我正在调用 Wolfram 工具核对计算。 token=private-token');
  const events=[item('reasoning',{text:'private',summary:'private'}),item('agent_message',{phase:'analysis',text:'private'}),
    item('agent_message',{phase:'final_answer',text:'private'}),item('agent_message',{text:'private'}),
    {type:'item.updated',item:msg.item},msg,msg,command('a',0),command('b',1),command('c',null),
    item('file_change',{changes:[{path:'private.txt'},{path:'private.txt'},{path:'second.txt'}]}),
    item('file_change',{changes:[{path:'second.txt'}]}),
    item('mcp_tool_call',{server:'wolfram',tool:'private',progress:'private log',result:{content:[{text:'private'}]}}),
    {type:'item.updated',item:{type:'mcp_tool_call',phase:'commentary',text:'private tool status'}},
    {type:'mcp_tool_call_progress',text:'private'},item('web_search',{query:'private'}),
    update('测试完成。'),command('d',0)];
  events.forEach((e,i)=>log.event(e,i,true));
  const {blocks}=log.read();
  assert.deepEqual(blocks.map(b=>b.kind),['commentary','actions','commentary','actions']);
  assert.equal(blocks[0].text,'我正在调用 Wolfram 工具核对计算。 token=[redacted]');
  assert.equal(blocks[1].commands,3);
  assert.equal(blocks[1].failed,1);
  assert.equal(blocks[1].unknown,1);
  assert.equal(blocks[1].files,2);
  assert.ok(!('tools' in blocks[1])&&!('searches' in blocks[1]));
  assert.equal(blocks[3].commands,1);
  assert.doesNotMatch(JSON.stringify(blocks),/private|second\.txt|agent_message|reasoning/);
});

test('bound long sessions, retain recent activity, and split groups after long silent intervals',()=>{
  const log=progressLog();
  for(let i=0;i<100;i++) log.event(update(i+' '+ '测'.repeat(2800)),i);
  const {blocks,omitted}=log.read();
  assert.ok(omitted>0&&blocks.length+omitted===100);
  assert.ok(blocks.reduce((sum,b)=>sum+b.text.length,0)<=24000);
  assert.ok(blocks.at(-1).text.startsWith('99 ')&&blocks.at(-1).text.endsWith('…'));
  log.event(command('1',0),200,true);log.event(command('2',0),301000,true);
  assert.equal(log.read().blocks.at(-1).commands,1);
  const small=progressLog();
  for(let i=0;i<120;i++) small.event(update('ok'),i);
  assert.equal(small.read().blocks.length,64);
  assert.equal(small.read().omitted,56);
});

test('only the live child can produce a positive health check',()=>{
  assert.equal(cliHealth({pid:process.pid}).state,'alive');
  assert.equal(cliHealth({pid:process.pid,exitCode:0}).state,'exited');
  assert.equal(cliHealth({pid:1,signalCode:'SIGTERM'}).state,'exited');
  assert.equal(cliHealth({}).state,'unknown');
  for(const [code,state] of [['ESRCH','exited'],['EPERM','unknown']])
    assert.equal(cliHealth({pid:1},()=>{throw Object.assign(Error(),{code});}).state,state);
});

test('commentary wakes the correct card before exit and never enters history, another view or the final answer',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'agydex-view-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:4}));
  const scope={selected:{root,enabled:true},context:{session:randomUUID()}};
  const cards=createCards(root),a=cards.prepare(scope,'private prompt'),b=cards.prepare(scope,'other prompt');
  const gate=Promise.withResolvers();
  let job;
  const result=cards.execute(scope,a.card,null,async(_,live)=>{
    live.monitor(()=>cliHealth({pid:process.pid}));
    job=meter(root,root,'exec',{effort:'max',requested_effort:'max',effort_reason:'unverified_context'},
      Date.now(),undefined,true,undefined,undefined,live);
    await gate.promise;
    job.finish('completed');
    return {answer:'final only'};
  });
  const read=since=>cards.read({view:a.view,details:true,since});
  const first=await read();
  const waiting=read(first.revision);
  job.event(update('测试进展'));
  const next=await waiting;
  assert.ok(next.revision>first.revision);
  assert.equal(next.feed.blocks[0].text,'测试进展');
  assert.equal(next.health.state,'alive');
  assert.ok(!JSON.stringify(next.health).includes('pid'));
  for(const state of [await cards.read({view:a.view}),await cards.read({view:b.view,details:true}),
    await createCards(root).read({view:a.view,details:true})]) assert.ok(!state.feed);
  job.event(command('a',0));job.event(command('a',0));
  assert.equal((await read()).feed.blocks[1].commands,1);
  gate.resolve();
  assert.equal((await result).answer,'final only');
  const last=await read();
  assert.equal(last.status,'completed');
  assert.ok(!last.health);
  assert.doesNotMatch(JSON.stringify(last),/private|final only/);
  assert.doesNotMatch(fs.readFileSync(path.join(root,'usage',a.callId+'.json'),'utf8'),/测试进展|private|final only|checkedAt/);
});
