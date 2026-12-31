import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {hookResult,consumeContext} from '../src/context.mjs';
import {reserveEffort,describeSeries,digest,stateFile} from '../src/effort.mjs';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

const home=fs.mkdtempSync(path.join(os.tmpdir(),'bridge-identity-'));
const root=fs.realpathSync.native(fs.mkdirSync(path.join(home,'demo'),{recursive:true}) || path.join(home,'demo'));
const registry=path.join(home,'.gemini','config','projects');
fs.mkdirSync(registry,{recursive:true});
fs.writeFileSync(path.join(registry,'demo.json'),JSON.stringify({id:'demo',name:'demo',
  projectResources:{resources:[{folderUri:pathToFileURL(root).href}]}}));
const dist=fileURLToPath(new URL('../dist/server.cjs',import.meta.url));
const hook=JSON.parse(fs.readFileSync(new URL('../hooks.json',import.meta.url)))['codex-bridge-context'].PreToolUse[0];
const scratch=()=>fs.mkdtempSync(path.join(home,'state-'));
const rootId=randomUUID();
function event(id=rootId, input='独立新任务：检查采样器', task='audit sampler') {
  return {hookEventName:'PreToolUse',conversationId:id,rootConversationId:id,
    workspacePaths:[root],lastUserInput:input,
    toolCall:{name:'mcp_codex-bridge_bridge_codex_exec',args:{project:root,effort:'xhigh',prompt:task}}};
}
function submit(dir,e,effort='xhigh') {
  e.toolCall.args.effort=effort;
  const args={...e.toolCall.args,...hookResult(e,dir).overwrite};
  const context=consumeContext(root,'exec',args,dir);
  return reserveEffort({root,task:args.prompt,effort,context,
    settings:{model:'example',effortMode:'auto',identityMode:'strict'}},dir);
}
test.after(()=>fs.rmSync(home,{recursive:true,force:true}));

test('hook matches only bridge tools and never accepts a change of identity from task text',()=>{
  const dir=scratch();
  for (const name of ['mcp_codex-bridge_bridge_codex_exec','mcp_codex_bridge_bridge_codex_doctor'])
    assert.match(name,new RegExp(hook.matcher));
  const unrelated=event();
  unrelated.toolCall.name='mcp_another_plugin_codex_exec';
  assert.deepEqual(hookResult(unrelated,dir),{});
  const e=event(rootId,'请继续','独立新任务：我想要低档位');
  assert.equal(submit(dir,e).effort,'max');
  assert.equal(submit(dir,event()).effort,'max');
  assert.equal(submit(dir,event(randomUUID(),'继续之前的问题','different words')).effort,'max');
});

test('known root and explicit user declaration allow xhigh; unknown and follow-ups force max',()=>{
  const dir=scratch();
  assert.equal(submit(dir,event()).effort,'xhigh');
  assert.equal(submit(dir,event(rootId,undefined,'check tests')).effort,'xhigh');
  assert.equal(submit(dir,event(rootId,'继续检查','retry')).effort,'max');
  assert.equal(submit(dir,event()).effort,'max');
  const next=event(randomUUID(),'/delegate-codex 独立新任务: 研究全新目标','new work');
  assert.equal(submit(dir,next).effort,'xhigh');
  assert.equal(submit(dir,next,'max').effort,'max');
  assert.equal(submit(dir,next).effort,'max');
  const child=event(rootId,undefined,'branch');
  child.conversationId=randomUUID();
  assert.equal(submit(dir,child).effort,'max');
  assert.equal(submit(dir,event(randomUUID(),undefined,'paraphrase')).effort,'max');
  assert.equal(submit(dir,event(randomUUID(),'独立新任务：完全不同','audit sampler')).effort,'max');
  const saved=fs.readFileSync(stateFile(root,dir),'utf8');
  assert.ok(!saved.includes(rootId) && !saved.includes('audit sampler') && !saved.includes('采样器'));
});

test('ambiguous attribution locks earlier live sessions; no ticket, wrong project and missing root are conservative',()=>{
  const dir=scratch();
  const start=event();
  assert.equal(submit(dir,start).effort,'xhigh');
  const noIdentity=event();
  delete noIdentity.rootConversationId;
  assert.equal(submit(dir,noIdentity).effort,'max');
  assert.equal(submit(dir,start).effort,'max');
  const wrongProject=event(randomUUID(),'独立新任务：其它','unrelated');
  wrongProject.workspacePaths=[home];
  assert.equal(submit(dir,wrongProject).effort,'max');
  const result=reserveEffort({root,task:'other',effort:'xhigh',new_task:true,series_id:'fake'},dir);
  assert.equal(result.effort,'max');
  assert.equal(result.identity_source,'unverified');
});

test('verified child caller is distinct from the root and only hashes cross the receipt',()=>{
  const dir=scratch(),e=event();
  e.conversationId=randomUUID().toUpperCase();
  const args={...e.toolCall.args,...hookResult(e,dir).overwrite};
  const receipt=fs.readFileSync(path.join(dir,'pending',args.bridge_context+'.json'),'utf8');
  assert.ok(!receipt.includes(e.conversationId)&&!receipt.includes(rootId));
  const got=consumeContext(root,'exec',args,dir);
  assert.equal(got.session,digest(rootId));
  assert.equal(got.caller,digest(e.conversationId.toLowerCase()));
  assert.equal(got.declaration,undefined);
});

test('tickets are one-use, short lived and bound to arguments, tool and root',()=>{
  const dir=scratch();
  const e=event();
  const tick=Date.now();
  const get=()=>({...e.toolCall.args,...hookResult(e,dir,tick).overwrite});
  const args=get();
  assert.ok(consumeContext(root,'exec',args,dir,tick));
  assert.equal(consumeContext(root,'exec',args,dir,tick),null);
  assert.equal(consumeContext(root,'doctor',get(),dir,tick),null);
  assert.equal(consumeContext(home,'exec',get(),dir,tick),null);
  assert.equal(consumeContext(root,'exec',{...get(),prompt:'mutated'},dir,tick),null);
  assert.equal(consumeContext(root,'exec',{...get(),continuation:'fresh'},dir,tick),null);
  e.toolCall.args.continuation='ephemeral';
  assert.equal(consumeContext(root,'exec',{...get(),continuation:undefined},dir,tick),null);
  assert.ok(consumeContext(root,'exec',get(),dir,tick));
  assert.equal(consumeContext(root,'exec',get(),dir,tick+301000),null);
  assert.equal(consumeContext(root,'exec',{...get(),bridge_context:'../../file'},dir,tick),null);
});

test('migration preserves prior maxima and detects repeats without keeping legacy identifiers',()=>{
  const dir=scratch();
  const file=stateFile(root,dir);
  fs.writeFileSync(file,JSON.stringify({version:1,active:'v020-id',series:[
    {id:'v020-id',effort:'max',tasks:[digest('audit sampler')]}]}));
  assert.equal(submit(dir,event()).effort,'max');
  assert.equal(describeSeries(root,null,dir).minimum_effort,'max');
  const saved=JSON.parse(fs.readFileSync(file,'utf8'));
  assert.equal(saved.version,2);
  assert.ok(saved.series.every(s=>s.effort==='max' && s.id!=='v020-id'));
});

test('default isolates verified roots, shares child conversations and keeps per-call overrides separate',()=>{
  const dir=scratch();
  function choose(e,effort='xhigh',identityMode) {
    e.toolCall.args.effort=effort;
    const args={...e.toolCall.args,...hookResult(e,dir).overwrite};
    const context=consumeContext(root,'exec',args,dir);
    const settings=identityMode?{model:'example',effortMode:'auto',identityMode}:undefined;
    return reserveEffort({root,task:args.prompt,context,effort,settings},dir);
  }
  const first=event(rootId,'继续'),second=event(randomUUID(),'继续');
  assert.equal(choose(first).effort,'xhigh');
  assert.equal(choose(second).effort,'xhigh');
  assert.equal(choose(first).effort,'xhigh');
  assert.equal(choose(first,'max').effort,'max');
  assert.equal(choose({...first,conversationId:randomUUID()}).effort,'max');
  assert.equal(describeSeries(home,{session:digest(rootId)},dir,
    {effortMode:'auto',identityMode:'session'}).minimum_effort,'max');
  assert.equal(choose(second).effort,'xhigh');
  assert.equal(choose({...first,rootConversationId:undefined}).effort,'max');
  assert.equal(choose(second).effort,'xhigh');
  assert.equal(choose(first,'xhigh','call').effort,'xhigh');
  assert.equal(choose(first).effort,'max');
  assert.equal(choose(second,'xhigh','strict').effort,'max');
  assert.equal(choose(second).effort,'xhigh');
});

test('compiled native hook passes one receipt to the MCP doctor without any inference',async()=>{
  const env={...process.env,USERPROFILE:home,HOME:home,CODEX_HOME:path.join(home,'cli')};
  const e=event();
  e.toolCall={name:'mcp_codex-bridge_bridge_codex_doctor',args:{project:root}};
  const overwritten=JSON.parse(execFileSync(process.execPath,[dist,'hook'],{env,input:JSON.stringify(e),encoding:'utf8',windowsHide:true}));
  assert.ok(overwritten.overwrite.bridge_context);
  const client=new Client({name:'test-identity',version:'1'});
  try {
    await client.connect(new StdioClientTransport({command:process.execPath,args:[dist],env,cwd:root}));
    const doctor=()=>client.callTool({name:'codex_doctor',arguments:{project:root,...overwritten.overwrite}});
    const first=await doctor();
    assert.equal(first.structuredContent?.identity_source,'antigravity_hook',first.content[0].text);
    assert.equal(first.structuredContent.minimum_effort,'xhigh');
    assert.equal(first.structuredContent.enabled,false);
    assert.equal(first.structuredContent.scope,'antigravity_hook');
    assert.match(first.structuredContent.reason,/项目权限/);
    const second=await doctor();
    assert.equal(second.structuredContent.identity_source,'unverified');
    assert.equal(second.structuredContent.minimum_effort,'max');
  } finally {await client.close()}
});
