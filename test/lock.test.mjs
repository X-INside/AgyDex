import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {tryLock} from '../src/lock.mjs';
import {settingsFile,readSettings,saveSettings} from '../src/settings.mjs';
import {stateFile,digest} from '../src/effort.mjs';
import {runTask} from '../src/run.mjs';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'agydex-lock-'));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const context={session:digest('root')};
const effort=stateFile(dir,dir,'session',context)+'.lock';
const settings=settingsFile(dir)+'.lock';
const exec=()=>runTask({cli:{bin:process.execPath,prefix:[fileURLToPath(new URL('./fixture.mjs',import.meta.url))]},
  project:{root:dir,enabled:true},prompt:'hi',effort:'xhigh',context},dir);

test('active owner cannot be displaced or release its successor',()=>{
  const release=tryLock(settings);
  assert.equal(tryLock(settings),null);
  assert.throws(()=>saveSettings(readSettings(dir),dir),/正在保存/);
  release();
  const next=tryLock(settings);
  release();
  assert.equal(tryLock(settings),null);
  next();
});

test('a process exiting without releasing locks does not strand settings or effort',async()=>{
  const source="import {tryLock} from '"+new URL('../src/lock.mjs',import.meta.url).href+
    "'; for(const name of process.argv.slice(1)) if(!tryLock(name)) process.exit(1);";
  execFileSync(process.execPath,['--input-type=module','-e',source,settings,effort],{windowsHide:true});
  assert.ok(fs.existsSync(settings)&&fs.existsSync(effort));
  const saved=saveSettings({...readSettings(dir),theme:'dark'},dir);
  assert.equal(saved.theme,'dark');
  assert.equal((await exec()).effort,'xhigh');
  assert.ok(!fs.existsSync(settings)&&!fs.existsSync(effort));
});

test('v0.8.0 dead PID and abandoned empty locks recover, recent empty and live PID locks stay',async()=>{
  fs.writeFileSync(settings,'');
  assert.equal(tryLock(settings),null);
  fs.utimesSync(settings,new Date(0),new Date(0));
  assert.equal(saveSettings(readSettings(dir),dir).theme,'dark');
  fs.writeFileSync(effort,String(process.pid));
  fs.utimesSync(effort,new Date(0),new Date(0));
  assert.equal(tryLock(effort),null);
  const dead=execFileSync(process.execPath,['-e','process.stdout.write(String(process.pid))'],{windowsHide:true});
  fs.writeFileSync(effort,dead);
  assert.equal((await exec()).effort,'xhigh');
});
