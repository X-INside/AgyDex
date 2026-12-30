import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {runTask} from '../src/run.mjs';
import {execEnv} from '../src/cli.mjs';

test('only the Windows registration marker is dropped, case-insensitively',()=>{
  const keep={Path:'test',CODEX_HOME:'home',CODEX_PERMISSION_PROFILE:'profile',
    CODEX_WINDOWS_SANDBOX_PACKAGE_FAMILY:'family',HTTPS_PROXY:'proxy',CUSTOM_PROVIDER_KEY:'test'};
  const env=Object.freeze({...keep,Codex_Windows_Registered_Core:'1'});
  assert.deepEqual(execEnv(env,'win32'),keep);
  assert.deepEqual(execEnv(env,'linux'),env);
  assert.deepEqual(execEnv(keep,'win32'),keep);
});

test('standalone Windows CLI does not reuse the desktop core marker', async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'agydex-env-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const marker='CODEX_WINDOWS_REGISTERED_CORE';
  const previous=process.env[marker];
  t.after(()=>{
    if(previous===undefined) delete process.env[marker];
    else process.env[marker]=previous;
  });
  process.env[marker]='1';
  const probe=[
    "process.stdin.resume();",
    "const text=JSON.stringify({core:process.env.CODEX_WINDOWS_REGISTERED_CORE??null,hasPath:!!process.env.PATH});",
    "console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text}}));",
    "console.log(JSON.stringify({type:'turn.completed'}));",
  ].join('\n');
  const run=()=>runTask({cli:{bin:process.execPath,prefix:['-e',probe,'--']},
    project:{root,enabled:true},prompt:'probe',effort:'xhigh',writes:[]},path.join(root,'state'));
  const results=await Promise.all([run(),run()]);
  assert.equal(process.env[marker],'1');
  for(const {answer} of results)
    assert.deepEqual(JSON.parse(answer),{core:process.platform==='win32'?null:'1',hasPath:true});
});
