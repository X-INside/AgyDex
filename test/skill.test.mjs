import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {releases,describe} from '../src/releases.mjs';
import {reserveSlot} from '../src/scheduler.mjs';
import {followSkill,skillBanner} from '../src/skill.mjs';
import {registerSidecar} from '../src/registration.mjs';

const repo=fileURLToPath(new URL('../',import.meta.url));
const rel='skills/delegate-codex/SKILL.md';
const read=f=>fs.readFileSync(f,'utf8');
const stock=read(path.join(repo,rel)),live=read(path.join(repo,'src/delegate-codex/SKILL.md'));
const other=live+'\n这是另一版委派规则。\n';
function fixture(t,initial=live) {
  const home=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'agydex-skill-')));
  t.mock.method(os,'homedir',()=>home);
  const ctrl=new AbortController();
  t.after(()=>{ctrl.abort();fs.rmSync(home,{recursive:true,force:true,maxRetries:5});});
  function install(folder,text) {
    for(const name of [rel,'dist/entry.cjs','plugin.json','mcp_config.json','hooks.json',
      'dist/server.cjs','dist/THIRD-PARTY.txt','dist/app.html','dist/card.html']) {
      const file=path.join(folder,name);
      fs.mkdirSync(path.dirname(file),{recursive:true});
      fs.copyFileSync(path.join(repo,name),file);
    }
    const backend=path.join(folder,'dist/server.cjs');
    const bundled=read(backend);
    assert.ok(bundled.startsWith(skillBanner(live)+'\n'));
    fs.writeFileSync(backend,(text?skillBanner(text)+'\n':'')+bundled.slice(bundled.indexOf('\n')+1));
    fs.writeFileSync(path.join(folder,'dist/runtime.json'),JSON.stringify(describe(folder)));
    return folder;
  }
  const root=install(path.join(home,'.gemini/config/plugins/agydex'),initial);
  const candidate=install(path.join(home,'candidate'),other);
  const file=path.join(root,rel),store=releases(root);
  const watch=(folder=store.base.folder)=>followSkill(root,folder,stock,ctrl.signal);
  const until=async expected=>{
    const end=Date.now()+6500;
    while(read(file)!==expected&&Date.now()<end)await sleep(40);
    assert.equal(read(file),expected);
  };
  return {root,file,candidate,watch,store,until};
}

test('Sidecar registration is limited to the selected global runtime and preserves existing files',async t=>{
  const {root,candidate,store}=fixture(t);
  const files=['launch.cjs','sidecar.json'].map(name=>read(path.join(repo,'sidecars/dispatch',name)));
  const registration=path.join(root,'sidecars/dispatch/sidecar.json');
  registerSidecar(candidate,path.join(candidate,'dist'),files);
  assert.ok(!fs.existsSync(path.join(candidate,'sidecars')));
  const next=await store.change(candidate,async probe=>{
    registerSidecar(root,probe.folder,files);
    assert.ok(!fs.existsSync(registration));
  });
  registerSidecar(root,store.base.folder,files);
  assert.ok(!fs.existsSync(registration));
  registerSidecar(root,next.folder,files);
  assert.equal(read(registration),files[1]);
  assert.equal(read(path.join(path.dirname(registration),'launch.cjs')),files[0]);
  fs.writeFileSync(registration,'custom');
  registerSidecar(root,next.folder,files);
  assert.equal(read(registration),'custom');
});

test('a skill-only update is verified before activation and rolls back with the selected runtime',async t=>{
  const {root,file,candidate,watch,store,until}=fixture(t);
  assert.equal(describe(candidate).abi,describe(root).abi);
  assert.notDeepEqual(describe(candidate).hashes,describe(root).hashes);
  assert.equal(watch(),'updated');
  assert.equal(read(file),live);
  await assert.rejects(store.change(candidate,async spec=>{
    assert.equal(watch(spec.folder),undefined);
    assert.equal(read(file),live);
    throw Error('reject probe');
  }),/reject probe/);
  assert.equal(store.selected().current,store.base.id);
  const updated=await store.change(candidate,async()=>{});
  await until(other);
  assert.equal(watch(updated.folder),'current');
  await store.change(null,async()=>{});
  await until(live);
});

test('upgrading a pre-skill install defers changes until CLI exit, including early replies',async t=>{
  const {root,file,candidate,watch,store,until}=fixture(t,null);
  const slot=await reserveSlot({id:randomUUID(),root,writes:[]},store.state);
  try{
    slot.started(process.pid);
    slot.returned();
    const spec=await store.change(candidate,async()=>{});
    assert.equal(watch(spec.folder),'busy');
    assert.equal(read(file),stock);
  }finally{slot.release();}
  await until(other);
  await store.change(null,async()=>{});
  await until(stock);
});

test('custom skill text and links are left untouched',t=>{
  const {root,file,watch}=fixture(t);
  fs.writeFileSync(file,'我的委派规则');
  assert.equal(watch(),'custom');
  assert.equal(read(file),'我的委派规则');
  const origin=path.join(root,'user-file.md');
  fs.writeFileSync(file,stock);
  fs.linkSync(file,origin);
  assert.equal(watch(),'custom');
  assert.equal(read(origin),stock);
  assert.equal(fs.statSync(file).ino,fs.statSync(origin).ino);
});

test('a skill cannot change its invocation name or inject JavaScript into the bundle',()=>{
  assert.throws(()=>skillBanner(live.replace('name: delegate-codex','name: another')));
  assert.throws(()=>skillBanner(live+'x'.repeat(33000)));
  assert.doesNotMatch(skillBanner(live+'\n*/\nprocess.exit(1)'),/[\r\n]|process\.exit/);
});
