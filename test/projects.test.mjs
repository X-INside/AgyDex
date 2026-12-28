import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {projects,switchProject,resolveProject} from '../src/projects.mjs';
import {runTask} from '../src/run.mjs';
import {consumeProof,hookResult} from '../src/context.mjs';
const home=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'project-switch-')));
const registry=path.join(home,'projects');
fs.mkdirSync(registry);
const state=path.join(home,'state');
const root=path.join(home,'plain project'),other=path.join(home,'other');
for(const p of [root,other]) fs.mkdirSync(p);
const first=randomUUID(),second=randomUUID();
function descriptor(id,root,git=false) {
  const folder={folderUri:pathToFileURL(root).href};
  fs.writeFileSync(path.join(registry,id+'.json'),JSON.stringify({id,name:path.basename(root),
    projectResources:{resources:[git?{gitFolder:folder}:folder]}}));
}
descriptor(first,root);
descriptor(second,other,true);
const cli={bin:process.execPath,prefix:[fileURLToPath(new URL('./fixture.mjs',import.meta.url))]};
const get=id=>projects(home).find(p=>p.id===id);
const select=(dir,proof,roots=null)=>resolveProject(dir,{roots,source:'mcp'},proof,home,'');
function proofFor(dir,mode,projectId,known=true) {
  const args={project:dir,prompt:'check',effort:'xhigh'};
  const event={hookEventName:'PreToolUse',workspacePaths:[dir],projectId,
    toolCall:{name:'mcp_codex-bridge_bridge_codex_'+mode,args},lastUserInput:'独立新任务：确认'};
  if(known) event.conversationId=event.rootConversationId=randomUUID();
  return consumeProof(dir,mode,{...args,...hookResult(event,state).overwrite},state);
}
test.after(()=>fs.rmSync(home,{recursive:true,force:true}));

test('one project switch gates exec even without .git or MCP roots',async()=>{
  assert.equal(projects(home).length,2);
  assert.equal(get(first).enabled,false);
  assert.equal(get(second).enabled,false);
  switchProject({...get(first),enabled:true},home);
  assert.ok(select(root,null,[root]).enabled);
  assert.equal(select(other,proofFor(other,'exec',second)).enabled,false);
  assert.throws(()=>select(root,null),/无法确认/);
  assert.throws(()=>select(root,proofFor(root,'exec',first),[other]),/does not match/);
  {
    const mode='exec';
    const proof=proofFor(root,mode,first);
    const project=select(root,proof);
    const run=await runTask({project,cli,context:proof.context,prompt:'check',effort:'xhigh'},state);
    assert.ok(!JSON.parse(run.answer).args.includes('--sandbox'));
  }
  const uncertain=proofFor(root,'exec',first,false);
  assert.equal(uncertain.context,null);
  const run=await runTask({project:select(root,uncertain),cli,context:uncertain.context,prompt:'check',effort:'xhigh'},state);
  assert.equal(run.effort,'max');
  const pending=proofFor(root,'exec',first);
  switchProject({...get(first),enabled:false},home);
  assert.equal(select(root,pending).enabled,false);
});
test('a stale UI cannot enable a replacement folder and duplicate roots require project identity',()=>{
  const record=get(first);
  switchProject({...record,enabled:true},home);
  descriptor(first,other);
  assert.equal(get(first).enabled,false);
  assert.throws(()=>switchProject({...record,enabled:true},home),/已变更/);
  assert.throws(()=>select(other,null,[other]),/多个项目/);
  assert.equal(select(other,proofFor(other,'exec',second)).enabled,false);
  assert.throws(()=>select(other,proofFor(other,'exec',randomUUID())),/无法确认/);
});
