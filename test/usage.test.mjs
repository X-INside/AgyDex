import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {meter,history} from '../src/usage.mjs';
import {windows,queryQuota} from '../src/quota.mjs';
import {runTask} from '../src/run.mjs';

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
