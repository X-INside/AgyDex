import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {defaults,parseCommand,readSettings,saveSettings,settingsFile} from '../src/settings.mjs';
import {digest} from '../src/effort.mjs';
import {runTask} from '../src/run.mjs';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bridge-settings-'));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const base='codex exec --model {model} --effort {effort}';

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
  assert.deepEqual(first.args.slice(0,-3),['exec','--model','gpt-6.3-astra','--effort','max','--color','never']);
  assert.equal(first.prompt,'literal {effort} & "hello" --fake-flag');
  assert.equal(JSON.stringify(first).includes(custom.description),false);
  saveSettings({...defaults,revision:custom.revision},dir);
  const actual=JSON.parse((await run('xhigh')).answer);
  assert.equal(actual.args[4],'max');
  assert.ok(actual.args.includes('--ephemeral'));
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
    assert.deepEqual(JSON.parse(payload).args,['exec','--model','gpt-6.3-astra','--effort','max',...flags]);
  }
});
