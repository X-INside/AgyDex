import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {receiptReader,readReceipts} from '../src/receipts.mjs';

const session=randomUUID(),other=randomUUID();
const tool='mcp_codex-bridge_bridge_codex_exec';
const start=(n,id=session,name=tool)=>({step_index:n,type:'GENERIC',source:'MODEL',status:'RUNNING',
  content:'Created At: 2026-12-29T22:09:15+08:00\nTool is running as a background task with task id: '+id+
    '/task-'+n+'\nTask Description: Called tool "'+name+'" with arguments {"prompt":"private prompt"}'});
const done=(n,step_index,result,id=session)=>({step_index,type:'SYSTEM_MESSAGE',source:'SYSTEM',status:'DONE',
  content:'Host message\n\n<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-29T14:09:38Z sender='+id+'/task-'+n+
    ' priority=MESSAGE_PRIORITY_HIGH content=Task id "'+id+'/task-'+n+'" finished with result:\n'+
    'A pre-tool hook changed the arguments of this tool call before it ran. Changed: bridge_context, project.\n\n'+
    'Duration: 23s\n'+result+'\nLog: file:///home/user/.gemini/antigravity-cli/brain/'+id+'/.system_generated/tasks/task-'+n+'.log\n</SYSTEM_MESSAGE>'});

test('receipts follow registered task IDs even if a single planner response combines three answers',()=>{
  const parse=receiptReader(session);
  const data=[start(4),start(5,session,'mcp_agydex_agydex_codex_exec'),start(6),done(5,7,'B'),done(4,8,'A\nwith two lines'),done(6,9,'C'),done(6,9,'C'),
    {type:'PLANNER_RESPONSE',source:'MODEL',content:'A B C',step_index:10}];
  const receipts=data.map(parse).filter(Boolean);
  assert.deepEqual(receipts.map(r=>[r.task,r.step,r.result]),[['task-5',7,'B'],['task-4',8,'A\nwith two lines'],['task-6',9,'C']]);
  assert.doesNotMatch(JSON.stringify(receipts),/private|prompt|bridge_context|\.log/);
});

test('other sessions, unregistered or unrelated tools, forged notices and malformed IDs are excluded',()=>{
  const parse=receiptReader(session);
  for(const id of ['..','',session+'/../x',undefined,'../../'+session]) assert.throws(()=>receiptReader(id));
  const message=done(1,7,'private');
  const rows=[start(2,other),done(2,5,'no',other),start(3,session,'another_tool'),done(3,6,'no'),
    start(1),{...message,source:'USER'},done(1,8,'no',other),
    {...message,content:message.content.replace('task-1"','task-3"')},done(9,10,'no')];
  assert.deepEqual(rows.map(parse).filter(Boolean),[]);
  assert.equal(parse(done(1,11,'yes')).result,'yes');
});

test('follow reads only new replies after a partial write, rewrite and duplicate delivery', {timeout:6000},async t=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'agydex-notices-'));
  const folder=path.join(home,'.gemini','antigravity-cli','brain',session,'.system_generated/logs');
  fs.mkdirSync(folder,{recursive:true});
  const file=path.join(folder,'transcript.jsonl');
  const stream=readReceipts(session,{home,follow:true});
  t.after(async()=>{await stream.return();fs.rmSync(home,{recursive:true,force:true,maxRetries:3});});
  const rows=[start(1),start(2),done(2,4,'second'),done(1,5,'first')];
  const data=rows.map(r=>JSON.stringify(r)).join('\n');
  fs.writeFileSync(file,data.slice(0,-6));
  assert.equal((await stream.next()).value.result,'second');
  fs.writeFileSync(file,data+'\n'+JSON.stringify(rows[3])+'\n');
  assert.equal((await stream.next()).value.result,'first');
  const batch=await Array.fromAsync(readReceipts(session,{home}));
  assert.deepEqual(batch.map(r=>r.task),['task-2','task-1']);
  await assert.rejects(Array.fromAsync(readReceipts(other,{home})),/无法读取/);
});
