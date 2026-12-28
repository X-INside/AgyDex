import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {meter,history,syncQuota} from '../src/usage.mjs';
import {credits,windows,queryQuota} from '../src/quota.mjs';
import {runTask} from '../src/run.mjs';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bridge-usage-'));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const selection={effort:'max',requested_effort:'xhigh',effort_reason:'unverified_context'};
const thread=randomUUID();

test('only exact, nonnegative thread estimates and Codex windows count',()=>{
  const t={threadId:thread,estimatedUsageCreditsMicros:812345};
  assert.equal(credits(thread,{threadUsage:t}),812345);
  assert.equal(credits(randomUUID(),{threadUsage:t}),null);
  assert.equal(credits(thread,{summary:t}),null);
  assert.equal(credits(thread,{threadUsage:{...t,estimatedUsageCreditsMicros:-1}}),null);
  const primary={usedPercent:14,windowDurationMins:300,resetsAt:100};
  assert.deepEqual(windows({rateLimitsByLimitId:{codex:{primary,secondary:{usedPercent:105}}}}),
    [{left:86,reset:100000,minutes:300},{left:0,reset:null,minutes:null}]);
  assert.deepEqual(windows({rateLimits:{primary,limitId:'other'}}),[]);
});
test('thread accounting: no double count, no paths or thread IDs in the client, no duplicate sync',async()=>{
  const m=meter(dir,path.join(dir,'demo'),'review',selection,Date.now());
  m.event({type:'thread.started',thread_id:thread});
  const event={type:'turn.completed',usage:{input_tokens:100,cached_input_tokens:74,output_tokens:22,reasoning_output_tokens:20}};
  m.event(event);m.event(event);
  assert.equal(history(dir).rows[0].status,'running');
  m.finish('completed',1);
  const sync=async(_,ids)=>{
    assert.deepEqual(ids,[thread]);
    return {limits:[],usage:new Map([[thread,124333]])};
  };
  await syncQuota({},dir,sync);
  const h=history(dir);
  assert.deepEqual(h.rows[0].tokens,{input:100,output:22,cached:74,reasoning:20});
  assert.equal(h.rows[0].micros,124333);
  assert.equal(h.rows[0].project,'demo');
  for(const secret of [thread,path.basename(dir)]) assert.ok(!JSON.stringify(h).includes(secret));
  await syncQuota({},dir,async(_,ids)=>{assert.deepEqual(ids,[]);return {limits:[],usage:new Map()};});
  const folder=path.join(dir,'usage');
  fs.copyFileSync(path.join(folder,fs.readdirSync(folder)[0]),path.join(folder,randomUUID()+'.json'));
  fs.writeFileSync(path.join(folder,randomUUID()+'.json'),'{');
  assert.equal(history(dir).rows.length,1);
  assert.equal(history(dir).skipped,2);
});
test('failed runs, token coverage and absence of prompt or answer',async()=>{
  const root=path.join(dir,'sample');fs.mkdirSync(root);
  const out=path.join(dir,'history');
  const run=task=>runTask({cli:{bin:process.execPath,prefix:[fileURLToPath(new URL('./fixture.mjs',import.meta.url))]},
    project:{root,enabled:true},prompt:task,effort:'max'},out);
  await run('private input');
  await assert.rejects(run('error'));
  const {rows}=history(out);
  assert.equal(rows[0].status,'failed');
  assert.equal(rows[0].micros,null);
  assert.equal(rows[0].tokens,null);
  assert.equal(rows[1].total,12345);
  assert.equal(rows[1].creditStatus,'pending');
  assert.equal(rows[1].mode,'exec');
  for(const f of fs.readdirSync(path.join(out,'usage'))) assert.doesNotMatch(fs.readFileSync(path.join(out,'usage',f),'utf8'),/private input|earlier|internal-log|token=|internal-reasoning/);
});
test('only allowed RPC methods, thread IDs and units over stdio',async()=>{
  const script=path.join(dir,'quota.mjs');
  fs.writeFileSync(script,[
    "import {createInterface} from 'node:readline';",
    "for await (const line of createInterface({input:process.stdin})) {",
    "const {id,method,params}=JSON.parse(line);",
    "if(method==='initialized')continue;",
    "if(!['initialize','account/rateLimits/read','account/usage/read'].includes(method))process.exit(1);",
    "console.log(JSON.stringify({id,result:{rateLimits:{primary:{usedPercent:20}},threadUsage:{threadId:params.threadId,estimatedUsageCreditsMicros:0}}}));",
    "}"
  ].join('\n'));
  const result=await queryQuota({bin:process.execPath,prefix:[script]},[thread,thread,'bad']);
  assert.equal(result.limits[0].left,80);
  assert.deepEqual([...result.usage],[[thread,0]]);
});
