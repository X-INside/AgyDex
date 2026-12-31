import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import {layout,migrateConfig,switchFolders,legacyInstall} from '../src/migration.mjs';

function setup(t){
  const home=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'agydex-move-')));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const d=layout(home);
  const tmp=path.join(d.backups,'stage'),backup=path.join(d.backups,'previous');
  for(const dir of [d.old,tmp,d.state])fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(d.old,'custom.txt'),'local changes');
  fs.writeFileSync(path.join(tmp,'plugin.json'),'new');
  const config=path.join(d.config,'config.json');
  const original='{"plugins":{"codex-bridge":{"enabled":false}},"sidecars":{}}';
  fs.writeFileSync(config,original);
  return {d,config,original,backup,tmp,move:()=>switchFolders(d,d.old,backup,d.target,tmp)};
}

test('migration keeps the enabled flag and unrelated host data lossless in both directions',()=>{
  for(const enabled of [true,false]){
    const raw='\uFEFF{ "plugins": {"other": {}, "codex-bridge" : {"enabled":'+enabled+',"custom":[1,2]}},"n":9999999999999999999999 }\r\n';
    const next=migrateConfig(raw);
    assert.equal(next,raw.replace('"codex-bridge"','"agydex"'));
    assert.equal(migrateConfig(next,true),raw);
  }
  assert.equal(migrateConfig('{"plugins":{}}'),'{"plugins":{}}');
  assert.throws(()=>migrateConfig('{"plugins":{"codex-bridge":{},"agydex":{}}}'));
  assert.throws(()=>migrateConfig('{"plugins":{"codex-bridge":{}},"codex-bridge":0}'));
});

test('the standard plugin path is required, and a destination collision never overwrites a user directory',t=>{
  const {d,tmp,move,config,original}=setup(t);
  assert.equal(legacyInstall(d.old,tmp),undefined);
  fs.mkdirSync(d.target);
  fs.writeFileSync(path.join(d.target,'keep'),'untouched');
  assert.throws(move,/已存在/);
  assert.equal(fs.readFileSync(path.join(d.target,'keep'),'utf8'),'untouched');
  assert.equal(fs.readFileSync(config,'utf8'),original);
  assert(fs.existsSync(d.old));
});

test('concurrent host settings edits are kept and both folder moves are undone',t=>{
  const {d,tmp,backup,move,config,original}=setup(t);
  const rename=fs.renameSync;
  t.mock.method(fs,'renameSync',(from,to)=>{
    rename(from,to);
    if(from===tmp)fs.writeFileSync(config,original+'\n');
  });
  assert.throws(move,/配置已变更/);
  assert.equal(fs.readFileSync(config,'utf8'),original+'\n');
  assert.equal(fs.readFileSync(path.join(d.old,'custom.txt'),'utf8'),'local changes');
  assert(!fs.existsSync(backup)&&!fs.existsSync(d.target)&&fs.existsSync(tmp));
});

test('an interrupted rename restores the original plugin without registering the new ID',t=>{
  const {d,tmp,move,config,original}=setup(t);
  const rename=fs.renameSync;
  t.mock.method(fs,'renameSync',(from,to)=>{
    if(from===tmp)throw Error('directory busy');
    rename(from,to);
  });
  assert.throws(move,/busy/);
  assert.deepEqual(fs.readdirSync(d.plugins),['codex-bridge']);
  assert.equal(fs.readFileSync(config,'utf8'),original);
});

test('a locked working directory leaves only an empty shell and a complete backup',t=>{
  const {d,backup,move,config}=setup(t);
  fs.writeFileSync(path.join(d.old,'plugin.json'),'old');
  fs.mkdirSync(path.join(d.old,'dist'));
  const rename=fs.renameSync;
  t.mock.method(fs,'renameSync',(from,to)=>{
    if(from===d.old)throw Object.assign(Error('cwd'),{code:'EBUSY'});
    rename(from,to);
  });
  assert(move());
  assert.deepEqual(fs.readdirSync(d.old),[]);
  assert.deepEqual(fs.readdirSync(backup).sort(),['custom.txt','dist','plugin.json']);
  assert.equal(fs.readFileSync(path.join(backup,'custom.txt'),'utf8'),'local changes');
  assert.equal(JSON.parse(fs.readFileSync(config)).plugins.agydex.enabled,false);
});

test('a locked child restores every previously moved item, including the manifest',t=>{
  const {d,backup,move,config,original}=setup(t);
  fs.writeFileSync(path.join(d.old,'plugin.json'),'old');
  const rename=fs.renameSync;
  t.mock.method(fs,'renameSync',(from,to)=>{
    if(from===d.old||from===path.join(d.old,'custom.txt'))throw Object.assign(Error('locked'),{code:'EPERM'});
    rename(from,to);
  });
  assert.throws(move,/locked/);
  assert.equal(fs.readFileSync(path.join(d.old,'plugin.json'),'utf8'),'old');
  assert.equal(fs.readFileSync(config,'utf8'),original);
  assert(!fs.existsSync(backup)&&!fs.existsSync(d.target));
});
