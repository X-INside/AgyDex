import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {runTask as execute} from '../src/run.mjs';
import {describeSeries,stateFile,digest} from '../src/effort.mjs';

import {hostScope, readConfig, directory} from '../src/policy.mjs';

const fixture = fileURLToPath(new URL('./fixture.mjs',import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-bridge 样例 '));
const root = fs.realpathSync.native(dir);
const context={session:digest('sample-session'),declaration:digest('sample-goal')};
const params = {cli:{bin:process.execPath, prefix:[fixture]}, project:{root,enabled:true}, prompt:'hello',effort:'xhigh',context};
const runTask = args => execute(args,path.join(root,'history'));
test.after(() => fs.rmSync(dir,{recursive:true,force:true}));

test('exact CLI flags and literal long stdin and stdout',async()=>{
  const prompt=' \t\r\n任务 文本 & " %var% --model other\n'+'界'.repeat(30000)+'\n\n';
  const result=await runTask({...params,prompt});
  const payload=JSON.parse(result.answer);
  assert.equal(payload.prompt,prompt);
  assert.equal(payload.cwd,root);
  assert.deepEqual(payload.args.slice(0,-3),['exec','--model','gpt-6.3-astra','--effort','xhigh',
    '--no-read-memories','--disable','apps','--disable','plugins','--ephemeral','--skip-git-repo-check']);
  assert.deepEqual(payload.args.slice(-3,-1),['--json','-o']);
  assert.equal(fs.existsSync(payload.args.at(-1)),false,'temporary reply file must be removed');
  assert.ok(!result.answer.includes('internal-log'));
});

test('fixed model, valid effort required and no fallback to a weaker value', async () => {
  for(const effort of [undefined,'','high','low','medium','ultra','persistent','xhigh --model other']) {
    await assert.rejects(runTask({...params,effort}), /xhigh/);
  }
  await assert.rejects(runTask({...params,model:'gpt-6.2-astra'}),/Only gpt-6.3-astra/);
  const file=path.join(root,'weaker.json');
  fs.writeFileSync(file,'{"model":"gpt-6.2-sol"}');
  assert.throws(()=>readConfig(file),/Invalid AgyDex policy/);
});

test('execution and retry share a floor, including failed and cancelled turns', async () => {
  const dir=path.join(root,'one-series');
  const run=opts=>execute({...params,...opts},dir);
  const first = await run({});
  assert.equal(first.identity_source,'antigravity_hook');
  assert.equal(first.effort,'xhigh');
  await assert.rejects(run({prompt:'error',effort:'max'}),/failed/);
  const retry=await run({prompt:'fix it',project:{root,enabled:true},effort:'xhigh'});
  assert.equal(retry.effort,'max');
  assert.equal(retry.requested_effort,'xhigh');
  assert.equal(retry.model,'gpt-6.3-astra');
  const args=JSON.parse(retry.answer).args;
  assert.equal(args[args.indexOf('--effort')+1],'max');
  assert.equal(args[args.indexOf('--model')+1],retry.model);
  assert.equal(describeSeries(root,context,dir).minimum_effort,'max');
  assert.ok(!fs.readFileSync(stateFile(root,dir),'utf8').includes('fix it'));
  const second = {session:digest('second'),declaration:digest('second goal')};
  const independent=await run({prompt:'different work',context:second});
  assert.equal(independent.effort,'xhigh');
  const resume=await run({prompt:'retest'});
  assert.equal(resume.effort,'max');
  const aborted=new AbortController();
  const waiting=run({prompt:'wait',context:second,effort:'max',signal:aborted.signal});
  aborted.abort();
  await assert.rejects(waiting,/Cancelled|aborted/);
  assert.equal((await run({context:second,prompt:'continue',effort:'xhigh'})).effort,'max');
  assert.equal(describeSeries(root,context,dir).minimum_effort,'max');
});

test('unreadable state cannot reset the selected tier and denied calls never change it', async () => {
  const dir=path.join(root,'damaged');
  await execute(params,dir);
  await assert.rejects(execute({...params,project:{root,enabled:false},effort:'max'},dir),/未开启/);
  assert.equal(describeSeries(root,context,dir).minimum_effort,'xhigh');
  fs.writeFileSync(stateFile(root,dir),'{bad');
  await assert.rejects(execute(params,dir),/Refusing to reset/);
});

test('fresh Node processes read the same project history; other projects are independent', () => {
  const dir=path.join(root,'persistent');
  const script="import {runTask} from '"+new URL('../src/run.mjs',import.meta.url).href+
    "';console.log(JSON.stringify(await runTask(JSON.parse(process.argv[1]),process.argv[2])))";
  function fresh(options) {
    return JSON.parse(execFileSync(process.execPath,['--input-type=module','-e',script,
      JSON.stringify({...params,...options}),dir],{encoding:'utf8',windowsHide:true}));
  }
  assert.equal(fresh({effort:'max'}).effort,'max');
  const restarted=fresh({effort:'xhigh',prompt:'follow-up after restart'});
  assert.equal(restarted.effort,'max');
  assert.equal(JSON.parse(restarted.answer).args.includes('max'),true);
  const other=path.join(root,'another-project');
  fs.mkdirSync(other);
  assert.equal(fresh({project:{root:other,enabled:true}}).effort,'xhigh');
});

test('disabled projects cannot start even a simple prompt', async()=>{
  await assert.rejects(runTask({...params,project:{root,enabled:false}}),/未开启/);
});

test('failure exposes no prompt or credentials, empty stdout is allowed',async()=>{
  await assert.rejects(runTask({...params,prompt:'error'}),e=>/redacted/.test(e.message)&&!e.message.includes('123456789'));
  assert.equal((await runTask({...params,prompt:'empty'})).answer,'');
});

test('overlapping tasks share the floor, cancellation stops only one process',async()=>{
  const controller=new AbortController();
  const active=runTask({...params,effort:'max',prompt:'wait',signal:controller.signal});
  try {
    const other=await runTask({...params,prompt:'another'});
    assert.equal(other.effort,'max');
  } finally {controller.abort();}
  await assert.rejects(active,/Cancelled/);
});

test('unusable host roots cannot silently widen scope', async () => {
  const host = {getClientCapabilities:()=>({roots:{}}),listRoots:async()=>({roots:[{uri:'https://invalid.test/'}]})};
  const scope=await hostScope(host,'',root);
  assert.deepEqual(scope.roots,[]);
  assert.throws(()=>directory('..'),/absolute/);
  assert.throws(()=>directory(os.homedir()),/home/);
  const scoped=await hostScope({getClientCapabilities:()=>({})},path.join(root,'.agents','plugins','codex-bridge'),root);
  assert.deepEqual(scoped.roots,[root]);
});

test('project directories resolve junctions before matching', t => {
  const a=path.join(root,'bound');
  const b=path.join(root,'elsewhere');
  fs.mkdirSync(b);
  try { fs.symlinkSync(b,a,process.platform==='win32'?'junction':'dir'); }
  catch { t.skip('OS does not allow creation of links'); return; }
  assert.equal(directory(a),directory(b));
});
