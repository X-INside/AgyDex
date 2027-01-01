import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {meter,createHistoryReader,history,cardHistory} from '../src/usage.mjs';
import {track} from '../src/activity.mjs';
import {actionDetail} from '../src/action-detail.mjs';
import {commandSummary,reminders,replyStatus,selectTrace} from '../ui/timeline.mjs';
import {checkResponse} from '../scripts/check-response.mjs';

const selection={effort:'max',requested_effort:'xhigh',effort_reason:'unverified_context'};
function scratch(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'agydex-activity-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}
const item=(verb,id,exit_code,type='command_execution')=>({type:'item.'+verb,item:{
  type,id,exit_code,command:'private command',aggregated_output:'private output',text:'private words'}});

test('action labels expose only fixed operations and bounded file names',()=>{
  const detail=command=>actionDetail({type:'command_execution',command});
  assert.deepEqual(detail('"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command "git -C E:\\private diff -- src/task.mjs"'),
    {label:'对比代码差异',target:'task.mjs',tool:'git diff'});
  assert.equal(detail('/bin/bash -lc \'python3 -m pytest ./tests/test_cli.py -q\'').target,'test_cli.py');
  assert.equal(detail('Get-Content -LiteralPath "C:\\private\\中文 文件.txt" | Select-Object -First 10').target,'中文 文件.txt');
  assert.equal(detail('npm.cmd run build -- --token secret').tool,'npm run build');
  assert.equal(detail('private command'),undefined);
  for(const command of ['python -c "print(private.txt)"','rg private.txt','git status; echo private',
    'node --token private','node --token=/tmp/private.txt','curl https://example.org/private.txt']) {
    assert.doesNotMatch(JSON.stringify(detail(command)),/private/);
  }
  assert.equal(actionDetail({type:'web_search',query:'private'}),undefined);
  assert.deepEqual(actionDetail({type:'mcp_tool_call',tool:'lookup',arguments:{key:'private'},status:'failed'}),
    {label:'调用工具',failed:true,target:'lookup'});
  const changes=['C:\\private\\test.py','/private/方法.tex','/private/<script>','/private/secret.js'].map(path=>({kind:'add',path}));
  assert.deepEqual(actionDetail({type:'file_change',changes}),{label:'新增文件',target:'test.py、方法.tex 等 4 个文件',failed:false});
});

test('detailed timelines survive short-log truncation without exposing text in usage or matching stale updates',()=>{
  const data={start:100,commands:0},log=track(data,true);
  const cmd={id:'x',type:'command_execution',command:'node --test tests/one.mjs --token sensitive'};
  log.event({type:'item.started',item:cmd},105);
  const active=log.detail();
  log.event({type:'item.completed',item:{id:cmd.id,type:cmd.type,exit_code:2}},106);
  assert.equal(selectTrace(data.timeline,active),data.timeline);
  for(let i=0;i<75;i++) log.event(item('completed',i,0),110+i);
  assert.ok(data.timeline.omitted>0);
  const trace=log.detail();
  assert.equal(selectTrace(data.timeline,trace),trace);
  assert.equal(trace.omitted,0);
  assert.equal(trace.stages[1].target,'one.mjs');
  assert.equal(trace.stages[1].code,2);
  assert.doesNotMatch(JSON.stringify(trace),/sensitive|tests\/|private/);
  assert.doesNotMatch(JSON.stringify(data),/one\.mjs|运行测试/);
  for(let i=75;i<650;i++) log.event(item('completed',i,0),110+i);
  const latest=log.detail();
  assert.equal(latest.stages.length,512);
  assert.equal(latest.stages[0].kind,'starting');
  assert.equal(latest.stages.length+latest.omitted,data.timeline.stages.length+data.timeline.omitted);
  assert.equal(selectTrace(data.timeline,latest),latest);
});

test('timeline preserves overlapping commands and file edits without logging payloads',()=>{
  const data={start:100,commands:0};
  const log=track(data);
  log.event({type:'turn.started'},110);
  log.event(item('started','a'),120);
  log.event(item('updated','a'),121);
  log.event(item('started','b'),130);
  log.event(item('completed','a',1),150);
  log.event(item('completed','a',1),151);
  log.event(item('completed','b',0),155);
  log.event(item('started','c',undefined,'file_change'),170);
  log.event(item('completed','c',undefined,'file_change'),180);
  log.event({type:'turn.completed'},190);
  log.close(200);
  assert.deepEqual(data.timeline.stages.map(s=>[s.kind,s.at,s.end]),[
    ['starting',100,110],['working',110,120],['command_execution',120,150],['command_execution',130,155],
    ['working',155,170],['file_change',170,180],['working',180,190],['finishing',190,200]]);
  assert.equal(data.commands,2);
  assert.deepEqual(data.commandStats,{succeeded:1,failed:1,unknown:0});
  assert.doesNotMatch(JSON.stringify(data),/private/);
});

test('completed timelines load on demand, retain totals across truncation and include missing exit codes',t=>{
  const dir=scratch(t);
  const job=meter(dir,'example','exec',selection,Date.now());
  const read=createHistoryReader(dir);
  for(let n=0;n<70;n++) {
    job.event(item('started',n));
    job.event(item('completed',n,0));
    job.event(item('completed',n,0));
  }
  job.event(item('completed','failure',-1));
  job.event(item('completed','unknown'));
  const live=read().rows[0];
  assert.ok(live.lastEventAt>=live.start);
  assert.ok(live.timeline.omitted>0);
  job.finish('completed');
  const row=read().rows[0];
  assert.equal(row.timeline,undefined);
  assert.equal(row.hasTimeline,true);
  assert.equal(row.commands,72);
  assert.equal(row.status,'completed');
  assert.deepEqual(row.commandStats,{succeeded:70,failed:1,unknown:1});
  assert.equal(commandSummary(row),'命令 72 条 · 成功 70 · 非零退出 1 · 退出码未知 1');
  const {timeline}=read({callId:row.id});
  assert.equal(timeline.stages.length,48);
  assert.equal(timeline.stages[0].kind,'starting');
  assert.ok(timeline.stages.some(s=>s.endOnly&&s.code===-1));
  assert.ok(timeline.stages.some(s=>s.endOnly&&s.code===null));
  assert.equal(read({callId:'unavailable'}).timeline,null);
  assert.doesNotMatch(fs.readFileSync(path.join(dir,'usage',row.id+'.json'),'utf8'),/private/);
});

test('command diagnostics do not override handoff or completion, including on historical cards',t=>{
  const dir=scratch(t);
  const start=Date.now();
  for(const [i,[codes,legacy]] of [
    [[-1],'command_failed'],[[7,0],'warning'],[[null],'warning'],
    [['open'],'warning'],[[0],'completed'],[[],'completed'],
  ].entries()) {
    const job=meter(dir,'example','exec',selection,start+i);
    for(const [id,code] of codes.entries()) {
      job.event(item('started',id));
      if(code!=='open') job.event(item('completed',id,code));
    }
    job.event({type:'turn.completed'},true);
    const live=history(dir).rows[0];
    assert.equal(live.status,'running');
    assert.equal(replyStatus(live),'已回传');
    job.finish('completed');
    const row=history(dir).rows[0];
    assert.equal(row.status,'completed');
    assert.equal(row.commands,codes.length);
    if(codes.length) assert.deepEqual(row.commandStats,{
      succeeded:codes.filter(c=>c===0).length,
      failed:codes.filter(c=>Number.isInteger(c)&&c!==0).length,
      unknown:codes.filter(c=>!Number.isInteger(c)).length
    });
    const file=path.join(dir,'usage',row.id+'.json');
    const saved=JSON.parse(fs.readFileSync(file));
    assert.equal(saved.status,'completed');
    const old=JSON.stringify({...saved,status:legacy});
    fs.writeFileSync(file,old);
    for(const restored of [history(dir).rows[0],cardHistory(row.id,dir)]) {
      assert.equal(restored.status,'completed');
      assert.deepEqual(restored.commandStats,row.commandStats);
    }
    assert.equal(fs.readFileSync(file,'utf8'),old);
  }
});

test('abnormal CLI exits retain their own status independently of child commands',t=>{
  const dir=scratch(t);
  for(const status of ['failed','cancelled','timeout','interrupted']) {
    const job=meter(dir,'example','exec',selection,Date.now());
    job.event(item('completed','child',1));
    job.finish(status);
    const row=history(dir).rows.find(r=>r.status===status);
    assert.equal(row?.commandStats.failed,1);
    assert.equal(cardHistory(row.id,dir).status,status);
  }
});

test('reminders distinguish elapsed and quiet time, honor settings and stop on completion',()=>{
  const row={start:0,hasTimeline:true,status:'running'};
  assert.equal(reminders(row,{},179999).length,0);
  assert.equal(reminders(row,{},180000).length,1);
  assert.equal(reminders(row,{},900000).length,2);
  row.lastEventAt=899999;
  assert.equal(reminders(row,{},900000).length,1);
  assert.equal(reminders(row,{longMinutes:0,idleMinutes:0},9900000).length,0);
  assert.equal(reminders({...row,status:'cancelled'},{},9900000).length,0);
  assert.equal(reminders({...row,hasTimeline:false},{longMinutes:0},9900000).length,0);
});

test('cancelled open command has no invented exit code, plain output has no event timeline',t=>{
  const dir=scratch(t);
  const job=meter(dir,'sample','exec',selection,3);
  job.event(item('started','a'));
  job.finish('cancelled');
  const plain=meter(dir,'sample','exec',selection,1,undefined,false);
  plain.finish('completed');
  const [stop,raw]=history(dir).rows;
  const trace=createHistoryReader(dir)({callId:stop.id}).timeline;
  assert.equal(trace.stages.at(-1).end,stop.end);
  assert.equal(trace.stages.at(-1).code,undefined);
  assert.equal(stop.commands,0);
  assert.equal(raw.hasTimeline,undefined);
  assert.equal(raw.commands,null);
});

test('smoke checks distinguish transport-independent content and exact output',()=>{
  assert.deepEqual(checkResponse(' 3404\r\n','3404'),{matched:true,formatExact:true});
  assert.deepEqual(checkResponse('waiting\n3404','3404'),{matched:true,formatExact:false});
  for(const text of ['not 3404','-3404','4\n3404','3404.0','not found']) {
    assert.equal(checkResponse(text,'3404').matched,false);
  }
});
