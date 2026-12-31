import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import {preflight} from '../scripts/check-upgrade.mjs';

function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'agydex-upgrade-'));
  t.after(()=>fs.rmSync(dir,{force:true,recursive:true}));
  fs.mkdirSync(path.join(dir,'usage'));
  return {dir,file:path.join(dir,'usage','record.json')};
}

test('upgrade preflight blocks active hosts and live workers, without changing their records',t=>{
  const {dir,file}=fixture(t);
  assert.equal(preflight(dir,()=>true).ready,false);
  assert.equal(preflight(dir,()=>false).ready,true);
  const record=JSON.stringify({status:'running',pid:process.pid});
  fs.writeFileSync(file,record);
  assert.deepEqual(preflight(dir,()=>false),{ready:false,hostOpen:false,running:1,interrupted:0,unknown:0});
  const gone=()=>{throw Object.assign(Error(),{code:'ESRCH'});};
  assert.deepEqual(preflight(dir,()=>false,gone),{ready:true,hostOpen:false,running:0,interrupted:1,unknown:0});
  assert.equal(fs.readFileSync(file,'utf8'),record);
});

test('upgrade preflight fails closed on probe errors, invalid records and missing PIDs',t=>{
  const {dir,file}=fixture(t);
  const fail=()=>{throw Object.assign(Error(),{code:'EPERM'});};
  assert.equal(preflight(dir,fail).ready,false);
  for(const record of ['{','{"status":"running"}','{"status":"running","pid":123}','{"status":"other"}']) {
    fs.writeFileSync(file,record);
    const check=preflight(dir,()=>false,fail);
    assert.equal(check.ready,false);
    assert.equal(check.unknown,1);
  }
  for(const status of ['completed','blocked']) {
    fs.writeFileSync(file,JSON.stringify({status}));
    assert.equal(preflight(dir,()=>false,fail).ready,true);
  }
});
