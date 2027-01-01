import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {trendBuckets} from '../ui/trend.mjs';
import {tokenAmount} from '../ui/token-count.mjs';
import {hourVersion,stampVersion} from '../scripts/stamp-version.mjs';

test('usage values choose units after summing and distinguish zero from missing',()=>{
  for(const [n,value,unit] of [
    [116_140_000,'1.1614','亿'],[100_000_000,'1','亿'],[11_439_378,'1,143.94','万'],
    [433_000,'43.3','万'],[86_419,'8.64','万'],[10_000,'1','万'],[9999,'9,999',''],
    [1,'1',''],[0,'0',''],[null,'—',''],[undefined,'—','']
  ]) assert.deepEqual(tokenAmount(n),{value,unit});
});

test('trend separates absent token events, empty days, true zero and partial counts',()=>{
  const now=new Date(2027,0,2,16);
  const rows=[{start:+now,total:0},{start:+now,total:null},{start:+new Date(2027,0,1),total:null}];
  const buckets=trendBuckets(rows,7,r=>r.total,now);
  assert.equal(buckets.length,7);
  assert.deepEqual(buckets.slice(-3).map(b=>[b.key,b.value,b.missing]),[
    ['2026/12/31',0,0],['2027/01/01',null,1],['2027/01/02',0,1]
  ]);
  assert.equal(trendBuckets(rows,7,()=>1,now).at(-1).value,2);
  assert.deepEqual(trendBuckets([],7,()=>1,now),[]);
});

test('today uses local four-hour buckets and long histories roll over years',()=>{
  const now=new Date(2027,0,2,13,59),at=(day,h)=>({start:+new Date(2027,0,day,h)});
  assert.deepEqual(trendBuckets([at(2,12),at(2,5),at(2,4)],1,()=>1,now).map(b=>b.value),[0,2,0,1]);
  const data=trendBuckets([at(1,3),{start:+new Date(2026,10,30)}],0,()=>1,now);
  assert.deepEqual(data.map(b=>b.key),['2026/11','2026/12','2027/01']);
  assert.deepEqual(data.map(b=>b.value),[1,0,1]);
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
  // Use a fixed reservation independent of the version in the checkout.
  const reserved='1.0.2027010200';
  fs.writeFileSync(path.join(root,'plugin.json'),JSON.stringify({...before[0],version:reserved}));
  assert.equal(stampVersion(root,new Date(2027,0,1,23,50)),reserved);
  for(const now of [new Date(2027,0,2,0),new Date(2027,0,2,0,59),new Date(2027,0,2,1)]) {
    const version=stampVersion(root,now);
    assert.equal(version,hourVersion(now));
    for(const entry of before) entry.version=version;
    before[2].packages[''].version=version;
    assert.deepEqual(names.map(read),before);
  }
});
