import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {defaults,defaultDescription,parseCommand,readSettings,saveSettings,settingsFile} from '../src/settings.mjs';
import {digest} from '../src/effort.mjs';
import {runTask} from '../src/run.mjs';
import {modelOptions,validateChoice} from '../src/options.mjs';
import {history} from '../src/usage.mjs';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bridge-settings-'));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const base='codex exec --model {model} --effort {effort}';

test('the Chinese defaults follow the active policy and replace only the exact previous template',()=>{
  const root=fs.mkdtempSync(path.join(dir,'zh-'));
  const old='Delegate implementation, data, training, evaluation or debugging to Codex (persistent thread per conversation and project, extra threads for parallel work). '+
    'Send the current goal, scope and acceptance criteria. Codex manages resources. Review code and raw evidence per task. '+
    'Decide how to proceed on blockers. Never auto-retry, retune or rerun experiments without authorization. gpt-6.3-astra. Effort is fixed at max.';
  const stock={model:'gpt-6.3-astra',effortMode:'max',threadMode:'pool',description:old,command:defaults.command};
  fs.writeFileSync(settingsFile(root),JSON.stringify(stock));
  const updated=readSettings(root);
  assert.equal(updated.description,'将重实现工作、数据处理、训练、评估或调试任务交由 Codex 处理（每个对话和项目对应一个持久线程，并行任务使用额外线程）。发送当前目标、范围和验收标准。由 Codex 管理资源。按任务审查代码与原始佐证材料。遇到阻碍时决定后续处理方式。模型用gpt-6.3-astra max。');
  assert.equal(updated.prefixMode,'thread');
  const changed=saveSettings({...updated,effortMode:'auto',threadMode:'ephemeral'},root);
  assert.match(changed.description,/独立的临时线程.*按难度选择 xhigh 或 max，同一对话内不降档/);
  assert.doesNotMatch(defaultDescription({...changed,identityMode:'call'}),/不降档/);
  fs.writeFileSync(settingsFile(root),JSON.stringify({...stock,description:old+' Custom.',promptPrefix:'',prefixMode:'always'}));
  const custom=readSettings(root);
  assert.equal(custom.description,old+' Custom.');
  assert.equal(custom.promptPrefix,'');
  assert.equal(custom.prefixMode,'always');
});

test('new and pre-policy settings use conversation mode while explicit choices survive upgrades',()=>{
  const root=fs.mkdtempSync(path.join(dir,'default-'));
  assert.equal(readSettings(root).identityMode,'session');
  assert.equal(readSettings(root).maxConcurrent,3);
  const original='Use local Codex CLI in an isolated context. Proactively delegate substantial implementation, large feature or data pipelines, remote multi-GPU training, full evaluations, and noisy debugging or log verification.\n\n'+
    'Keep algorithm design, task contracts, independent review and key decisions in the main conversation. Delegate complete tasks and choose what Codex should do and return to keep the main context small.\n\n'+
    'Model: '+defaults.model+'. Choose xhigh or max by difficulty. Never downgrade within a conversation.';
  fs.writeFileSync(settingsFile(root),JSON.stringify({description:original,command:defaults.command}));
  assert.equal(readSettings(root).description,defaults.description);
  assert.equal(readSettings(root).maxConcurrent,3);
  const description=defaultDescription({...defaults,identityMode:'strict'});
  fs.writeFileSync(settingsFile(root),JSON.stringify({description,command:defaults.command}));
  assert.equal(readSettings(root).description,defaults.description);
  for(const identityMode of ['strict','call']) {
    const custom={identityMode,description:'My instructions',command:defaults.command};
    fs.writeFileSync(settingsFile(root),JSON.stringify(custom));
    const current=readSettings(root);
    const saved=saveSettings({...current,theme:'dark'},root);
    assert.equal(saved.identityMode,identityMode);
    assert.equal(saved.description,custom.description);
  }
});

test('settings support quoted Windows paths and protect the dynamic slots',()=>{
  const image=path.win32.join(dir,'Data Set','pic.png');
  assert.deepEqual(parseCommand(base+' --image "'+image+'" --disable apps').slice(-4),
    ['--image',image,'--disable','apps']);
  for(const command of ['','other exec','codex exec --model gpt-6.3-astra --effort max',
    base+' --model x',base+' --effort=high',base+' -m foo',base+' --effort low',
    base+' | cat',base+' && anything',base+' "broken',base+' -c model_reasoning_effort=low',
    base+' {prompt}',base+' --',base+' --model=other']) assert.throws(()=>parseCommand(command));
});

test('custom user command is used at runtime, independent of description and prompt, and resettable',async()=>{
  const initial=readSettings(dir);
  const custom=saveSettings({...initial,command:base+' --color never',description:'Custom instruction'},dir);
  const run=effort=>runTask({cli:{bin:process.execPath,prefix:[fileURLToPath(new URL('./fixture.mjs',import.meta.url))]},
    project:{enabled:true,root:dir},prompt:'literal {effort} & "hello" --fake-flag',effort,
    context:{declaration:digest('new'),session:digest('one')}},dir);
  const first=JSON.parse((await run('max')).answer);
  assert.deepEqual(first.args,['exec','--model','gpt-6.3-astra','--effort','max','--color','never','--json']);
  assert.equal(first.prompt,'literal {effort} & "hello" --fake-flag');
  assert.equal(JSON.stringify(first).includes(custom.description),false);
  saveSettings({...defaults,revision:custom.revision},dir);
  const actual=JSON.parse((await run('xhigh')).answer);
  assert.equal(actual.args[4],'max');
  assert.ok(!actual.args.includes('--ephemeral'));
  fs.writeFileSync(settingsFile(dir),'malformed');
  await assert.rejects(run('max'),/调用设置/);
  const bad=readSettings(dir);
  assert.equal(bad.invalid,true);
  assert.equal(saveSettings({...defaults,revision:bad.revision},dir).command,defaults.command);
});

test('custom commands preserve explicit output flags and stdout',async()=>{
  const root=fs.mkdtempSync(path.join(dir,'explicit-'));
  const cli={bin:process.execPath,prefix:[fileURLToPath(new URL('./fixture.mjs',import.meta.url))]};
  for(const flags of [['--json'],['-o','reply.txt'],['--output-last-message=reply.txt']]) {
    saveSettings({...readSettings(root),command:base+' '+flags.join(' ')},root);
    const {answer}=await runTask({cli,project:{enabled:true,root},prompt:'explicit',effort:'max'},root);
    let payload=answer;
    if(flags[0]==='--json') {
      const events=answer.trim().split('\n').map(s=>JSON.parse(s));
      assert.equal(events.at(-1).type,'turn.completed');
      payload=events.find(e=>e.type==='item.completed').item.text;
    }
    assert.equal(JSON.parse(payload).briefed,false);
    assert.deepEqual(JSON.parse(payload).args,['exec','--model','gpt-6.3-astra','--effort','max',...flags,'--ephemeral']);
  }
});

test('catalog filters hidden, unsafe and unsupported choices without exposing model instructions',()=>{
  const cache=fs.mkdtempSync(path.join(dir,'catalog-'));
  const model={slug:'example',visibility:'list',base_instructions:'secret',
    supported_reasoning_levels:[{effort:'high'},{effort:'unknown'}]};
  fs.writeFileSync(path.join(cache,'models_cache.json'),JSON.stringify({models:[model,
    {...model,visibility:'hide',slug:'hidden'},{...model,slug:'--option'},{...model,slug:'invalid arg'}]}));
  const list=modelOptions(defaults,cache);
  assert.deepEqual(list[0],{model:'example',levels:['high']});
  assert.equal(list.length,2);
  const chosen={...defaults,model:'example'};
  assert.throws(()=>validateChoice(chosen,defaults,list),/推理强度/);
  validateChoice({...chosen,effortMode:'high'},defaults,list);
});

test('legacy settings migrate and fixed choices reach the CLI without editing task text or custom descriptions',async t=>{
  const root=fs.mkdtempSync(path.join(dir,'fixed-'));
  const before=process.env.CODEX_HOME;
  process.env.CODEX_HOME=root;
  t.after(()=>{if(before===undefined) delete process.env.CODEX_HOME;else process.env.CODEX_HOME=before;});
  fs.writeFileSync(settingsFile(root),JSON.stringify({description:'custom',command:defaults.command}));
  const legacy=readSettings(root);
  assert.equal(legacy.effortMode,'auto');
  assert.equal(legacy.identityMode,'session');
  assert.equal(legacy.followTheme,true);
  const model=modelOptions(legacy).find(m=>m.model!==legacy.model&&m.levels.includes('high'))?.model;
  assert.ok(model);
  const saved=saveSettings({...legacy,model,effortMode:'high',theme:'dark',followTheme:false},root);
  assert.equal(saved.description,'custom');
  const prompt='do this exactly\n{model} & --effort max';
  const run=opts=>runTask({cli:{bin:process.execPath,prefix:[fileURLToPath(new URL('./fixture.mjs',import.meta.url))]},
    project:{enabled:true,root},prompt,context:{session:digest('chat')},...opts},root);
  for(const args of [{effort:'max'},{}]) {
    const result=JSON.parse((await run(args)).answer);
    assert.deepEqual(result.args.slice(0,5),['exec','--model',model,'--effort','high']);
    assert.equal(result.prompt,prompt);
  }
  assert.ok(history(root).rows.every(row=>row.model===model&&row.reason==='fixed_effort'&&row.effort==='high'));
  await assert.rejects(run({model:legacy.model}),/Only/);
});
