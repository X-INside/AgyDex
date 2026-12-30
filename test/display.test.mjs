import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {tokenAmount} from '../ui/token-count.mjs';
import {hourVersion,stampVersion} from '../scripts/stamp-version.mjs';

test('usage card formats totals in 亿 while preserving small counts, zero and missing data',()=>{
  assert.equal(tokenAmount(11_439_378),'0.1144');
  assert.equal(tokenAmount(11_349_351),'0.1135');
  assert.equal(tokenAmount(86_419),'0.000864');
  assert.equal(tokenAmount(100_000_000),'1');
  assert.equal(tokenAmount(175_000_000),'1.75');
  assert.equal(tokenAmount(1),'0.00000001');
  assert.equal(tokenAmount(0),'0');
  assert.equal(tokenAmount(null),'—');
  assert.equal(tokenAmount(undefined),'—');
});

test('release versions use the local hour with padded month, day and hour',()=>{
  assert.equal(hourVersion(new Date(2026,11,29,15,0)),'1.0.2026122915');
  assert.equal(hourVersion(new Date(2026,11,29,15,59,59)),'1.0.2026122915');
  assert.equal(hourVersion(new Date(2027,0,2,0,1)),'1.0.2027010200');
});

test('stamping a release updates both manifests and both lockfile roots without changing dependencies',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'agydex-version-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const names=['plugin.json','package.json','package-lock.json'];
  const read=name=>JSON.parse(fs.readFileSync(path.join(root,name),'utf8'));
  for(const name of names) fs.copyFileSync(new URL('../'+name,import.meta.url),path.join(root,name));
  const before=names.map(read);
  for(const now of [new Date(2027,0,2,0),new Date(2027,0,2,0,59),new Date(2027,0,2,1)]) {
    const version=stampVersion(root,now);
    assert.equal(version,hourVersion(now));
    for(const entry of before) entry.version=version;
    before[2].packages[''].version=version;
    assert.deepEqual(names.map(read),before);
  }
});
