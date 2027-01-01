import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {digest} from '../src/effort.mjs';
import {runTask} from '../src/run.mjs';
import {meter,history} from '../src/usage.mjs';
import {defaultDescription,defaults,readSettings,saveSettings,settingsFile} from '../src/settings.mjs';
import {routeLabel} from '../ui/outcome.mjs';

function setup(t) {
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'agydex-threads-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:5}));
  const dir=path.join(root,'policy');
  fs.mkdirSync(dir);
  const project={id:randomUUID(),root,enabled:true},context={session:digest('one')};
  const cli={bin:process.execPath,prefix:[fileURLToPath(new URL('./fixture.mjs',import.meta.url))]};
  const run=async(extra={})=>{
    const result=await runTask({project,context,cli,prompt:'test private prompt',effort:'max',...extra},dir);
    const raw=JSON.parse(fs.readFileSync(path.join(dir,'usage',result.callId+'.json')));
    return {...raw,...JSON.parse(result.answer)};
  };
  return {dir,project,context,run};
}

test('only verified conversation + project can reuse a thread, fresh replaces it and isolated calls leave it intact',async t=>{
  const {dir,run,context,project}=setup(t);
  const first=await run();
  assert.equal(first.route,'new');
  assert.equal(first.promptStats.chars,'test private prompt'.length);
  for(const extra of [{continuation:'ephemeral'},{context:null}]) {
    const isolated=await run(extra);
    if(!extra.continuation) assert.equal(isolated.promptStats,undefined);
    assert.equal(isolated.route,'ephemeral');
    assert.ok(isolated.args.includes('--ephemeral')&&!isolated.args.includes('resume'));
    await assert.rejects(run({continuation:isolated.callId}),/callId/);
  }
  for(const extra of [{context:{session:digest('two')}},{project:{...project,id:'other'}}]) {
    const separate=await run(extra);
    assert.equal(separate.route,'new');
    await assert.rejects(run({...extra,continuation:first.callId}),/callId/);
  }
  await assert.rejects(run({continuation:first.thread}),/callId/);
  await assert.rejects(run({continuation:'../../test'}));
  const child=await run({context:{...context,caller:digest('subtask')}});
  assert.equal(child.promptStats,undefined);
  assert.equal(child.thread,first.thread);
  assert.equal(routeLabel(child),'主线程 · 续接');
  await assert.rejects(run({continuation:'fresh',prompt:'error'}));
  assert.equal((await run()).thread,first.thread);
  const reset=await run({continuation:'fresh'});
  assert.notEqual(reset.thread,first.thread);
  await assert.rejects(run({continuation:first.callId}),/callId/);
  assert.equal((await run()).thread,reset.thread);
  for(const name of fs.readdirSync(path.join(dir,'threads'))) {
    const raw=fs.readFileSync(path.join(dir,'threads',name),'utf8');
    assert.ok(!raw.includes(project.root)&&!raw.includes(context.session));
    assert.doesNotMatch(raw,/private prompt|answer/);
  }
});

test('UTF-8 task text stays literal and each reused thread gets the current brief once',async t=>{
  const {run,dir}=setup(t);
  const prompt=' \t数值 ∑αᵢ ≤ 1 🧪\r\n'+String.raw`$\frac{\partial L}{\partial \theta}$ & "中文" | $env:PATH`.repeat(2800)+'\n\n';
  const first=await run({prompt});
  assert.equal(first.prompt,prompt);
  assert.equal(first.promptStats.chars,[...prompt].length);
  assert.equal(first.promptStats.prefixChars,[...defaults.promptPrefix.trimEnd()].length+2);
  assert.equal(first.briefed,true);
  const next=await run({prompt});
  assert.deepEqual(next.promptStats,{...first.promptStats,prefixChars:0});
  assert.equal(next.thread,first.thread);
  assert.equal(next.prompt,prompt);
  assert.equal(next.briefed,false);
  const file=path.join(dir,'threads',first.pool+'-0.json');
  const saved=JSON.parse(fs.readFileSync(file,'utf8'));
  assert.equal(saved.brief.length,64);
  saved.brief=digest('previous default prefix');
  fs.writeFileSync(file,JSON.stringify(saved));
  const revised=await run({prompt:'用户明确要求提供建议。'});
  assert.equal(revised.thread,first.thread);
  assert.equal(revised.briefed,true);
  assert.equal(revised.prompt,'用户明确要求提供建议。');
  assert.equal((await run()).briefed,false);
  delete saved.brief;
  fs.writeFileSync(file,JSON.stringify(saved));
  const upgraded=await run();
  assert.equal(upgraded.thread,first.thread);
  assert.equal(upgraded.briefed,true);
  assert.equal((await run()).briefed,false);
  for(const continuation of ['ephemeral','fresh']) assert.equal((await run({continuation})).briefed,true);
});

test('editable prefixes reach stdin once per thread, on edits, or on every call without changing lanes',async t=>{
  const {run,dir}=setup(t);
  const edit=values=>saveSettings({revision:readSettings(dir).revision,...values},dir);
  const prompt='  任务 ∑α\r\n保留格式\n';
  const first=await run({prompt});
  const rule='先看实际负载。\n{model} "$env:PATH" | & 🧪';
  edit({promptPrefix:rule.replace('\n','\r\n')+'\r\n'});
  const changed=await run({prompt,continuation:first.callId});
  assert.equal(changed.thread,first.thread);
  assert.equal(changed.prompt,rule+'\n\n'+prompt);
  assert.equal(changed.promptStats.prefixChars,[...rule+'\n\n'].length);
  assert.deepEqual(history(dir).rows.find(r=>r.id===changed.callId).promptStats,changed.promptStats);
  assert.ok(!changed.args.join(' ').includes('实际负载'));
  assert.equal((await run({prompt})).prompt,prompt);
  for(const continuation of ['ephemeral','fresh']) {
    assert.equal((await run({prompt,continuation})).prompt,rule+'\n\n'+prompt);
  }
  edit({prefixMode:'always'});
  for(let i=0;i<2;i++) assert.equal((await run({prompt})).prompt,rule+'\n\n'+prompt);
  edit({promptPrefix:''});
  assert.equal(readSettings(dir).promptPrefix,'');
  assert.equal((await run({prompt})).prompt,prompt);
  edit({promptPrefix:rule,prefixMode:'thread'});
  assert.equal((await run({prompt})).prompt,rule+'\n\n'+prompt);
  assert.equal((await run({prompt})).prompt,prompt);
  edit({promptPrefix:defaults.promptPrefix});
  assert.ok(!Object.hasOwn(JSON.parse(fs.readFileSync(settingsFile(dir))),'promptPrefix'));
  const restored=await run({prompt});
  assert.equal(restored.route,'resume');
  assert.equal(restored.briefed,true);
  for(const folder of ['threads','usage']) for(const name of fs.readdirSync(path.join(dir,folder))) {
    assert.doesNotMatch(fs.readFileSync(path.join(dir,folder,name),'utf8'),/实际负载|保留格式/);
  }
});

test('custom output schemas preserve raw stdin and do not mark the thread as briefed',async t=>{
  const {run,dir}=setup(t);
  saveSettings({...readSettings(dir),command:defaults.command+' --output-schema result.json',promptPrefix:'custom',prefixMode:'always'},dir);
  const custom=await run();
  assert.equal(custom.briefed,false);
  assert.equal(custom.promptStats.prefixChars,0);
  assert.equal(custom.prompt,'test private prompt');
  saveSettings({...readSettings(dir),command:defaults.command,prefixMode:'thread'},dir);
  const normal=await run();
  assert.equal(normal.thread,custom.thread);
  assert.equal(normal.prompt,'custom\n\ntest private prompt');
  assert.equal((await run()).prompt,'test private prompt');
});

test('changing write declarations never changes the sandbox or forks the thread',async t=>{
  const {run}=setup(t);
  const first=await run({writes:[]});
  assert.ok(!first.args.includes('--sandbox'));
  for(const writes of [['new.txt'],[],undefined,[],[]]) {
    const next=await run({writes});
    assert.deepEqual(next.args.slice(-3),['resume',first.thread,'-']);
    assert.ok(!next.args.includes('--sandbox')&&!next.args.includes('read-only'));
    assert.equal(next.thread,first.thread);
  }
  assert.equal((await run({continuation:first.callId})).thread,first.thread);
});

test('explicit sandbox choices remain identical on fresh and resumed CLI calls',async t=>{
  const {run,dir}=setup(t);
  for(const policy of ['read-only','workspace-write']) {
    saveSettings({...readSettings(dir),command:defaults.command+' --sandbox '+policy},dir);
    const first=await run({writes:[],continuation:'fresh'});
    const second=await run({writes:['file']});
    for(const row of [first,second]){
      assert.equal(row.args.filter(arg=>arg==='--sandbox').length,1);
      assert.equal(row.args[row.args.indexOf('--sandbox')+1],policy);
    }
    assert.equal(first.thread,second.thread);
  }
});

test('legacy auto-read-only mappings inherit history once and then resume normally',async t=>{
  const {run,dir}=setup(t);
  const first=await run();
  const file=path.join(dir,'threads',first.pool+'-0.json');
  const old=JSON.parse(fs.readFileSync(file));
  fs.writeFileSync(file,JSON.stringify({...old,readOnly:true}));
  const restored=await run({writes:[]});
  assert.deepEqual(restored.args.slice(-3),['fork',first.thread,'-']);
  assert.ok(!restored.args.includes('--sandbox'));
  assert.equal((await run({continuation:first.callId})).thread,restored.thread);
});

test('an exact pre-turn missing rollout can recover once, explicit requests and started tasks never replay',async t=>{
  const {dir,run}=setup(t);
  const first=await run();
  await assert.rejects(run({prompt:'missing-thread',continuation:first.callId}),/no rollout|失效/);
  await assert.rejects(run({prompt:'missing-after-start'}),/no rollout|失效/);
  await assert.rejects(run({prompt:'error'}),/failed/);
  assert.equal((await run()).thread,first.thread);
  const recovered=await run({prompt:'missing-thread'});
  assert.equal(recovered.route,'recovered');
  assert.notEqual(recovered.thread,first.thread);
  assert.equal((await run()).thread,recovered.thread);
  assert.equal(history(dir).rows.length,7);
});

test('upgrade migrates only the stock template, preserves custom instructions and can pause and restore the pool',async t=>{
  const {dir,run}=setup(t);
  const old=defaults.command.replace(' --skip-git',' --ephemeral --skip-git');
  fs.writeFileSync(settingsFile(dir),JSON.stringify({command:old,effortMode:'max',maxConcurrent:9,
    description:defaultDescription({...defaults,effortMode:'max',threadMode:'ephemeral'})}));
  const migrated=readSettings(dir);
  assert.equal(migrated.command,defaults.command);
  assert.equal(migrated.threadMode,'pool');
  assert.equal(migrated.maxConcurrent,9);
  assert.match(migrated.description,/持久线程/);
  const first=await run();
  const paused=saveSettings({...migrated,threadMode:'ephemeral'},dir);
  assert.equal((await run()).route,'ephemeral');
  await assert.rejects(run({continuation:first.callId}),/callId/);
  saveSettings({...paused,threadMode:'pool'},dir);
  assert.equal((await run()).thread,first.thread);
  fs.writeFileSync(settingsFile(dir),JSON.stringify({command:old+' --color never',description:'mine'}));
  assert.equal(readSettings(dir).description,'mine');
  assert.equal((await run()).route,'ephemeral');
});

test('cumulative CLI usage is debited once per invocation, including fork and duplicate snapshots',t=>{
  const {dir,project,context}=setup(t);
  const selection={model:'model',effort:'max',requested_effort:'max',effort_reason:'fixed_effort'};
  let prior;
  for(const [i,route] of ['new','resume','fork','resume'].entries()) {
    const routing={route,prior,commit(thread,totals){prior={thread,totals};}};
    const job=meter(dir,project.root,'exec',selection,Date.now(),context.session,true,undefined,undefined,undefined,routing);
    job.event({type:'thread.started',thread_id:route==='resume'?prior.thread:randomUUID()});
    const event={type:'turn.completed',usage:{input_tokens:(i+1)*100,output_tokens:(i+1)*20,
      cached_input_tokens:(i+1)*75,reasoning_output_tokens:(i+1)*5}};
    job.event(event,true);
    job.event(event);
    job.finish('completed');
  }
  const {rows}=history(dir);
  assert.equal(rows.length,4);
  for(const row of rows) assert.deepEqual(row.tokens,{input:100,output:20,cached:75,reasoning:5});
});
