import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {crc32,deflateRawSync} from 'node:zlib';
import {describe,releases} from '../src/releases.mjs';
import {githubUpdates} from '../src/updates.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const current=describe(root).version,next='1.0.2099123109';
const hash=data=>createHash('sha256').update(data).digest('hex');
const url='https://api.github.com/repos/X-INside/AgyDex/releases/latest';

// A test that packages today's checkout twice cannot detect a change to
// the gateway, hooks or host skill since the last public distribution.
test('the package can hot-update the published v1.0.2026123115 Windows gateway',{skip:process.platform!=='win32'},()=>{
  const published='220ad50809a8f5a8cfd9c2b47832ff2092cf521e25ad80c4e521bd7cafbebb05';
  const manifest=JSON.parse(fs.readFileSync(path.join(root,'dist/runtime.json'),'utf8'));
  assert.equal(describe(root).abi,published,'Fixed plugin files changed. Verify an upgrade from the last public ZIP before releasing.');
  assert.deepEqual(manifest,describe(root),'Rebuild the runtime before packaging.');
});

// A minimal deflated archive for portable tests without PowerShell or a
// dependency on a previously packaged release.
function archive(files){
  const data=[],index=[];
  let offset=0;
  for(const [file,bytes] of files){
    const name=Buffer.from(file),compressed=deflateRawSync(bytes);
    const header=Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20,4);
    header.writeUInt16LE(8,8);
    header.writeUInt32LE(crc32(bytes),14);
    header.writeUInt32LE(compressed.length,18);
    header.writeUInt32LE(bytes.length,22);
    header.writeUInt16LE(name.length,26);
    const central=Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    header.copy(central,6,4);
    central.writeUInt32LE(offset,42);
    index.push(central,name);
    data.push(header,name,compressed);
    offset+=header.length+name.length+compressed.length;
  }
  const end=Buffer.alloc(22),directory=Buffer.concat(index);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(files.length,8);
  end.writeUInt16LE(files.length,10);
  end.writeUInt32LE(directory.length,12);
  end.writeUInt32LE(offset,16);
  return Buffer.concat([...data,directory,end]);
}

function fixture(t){
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'agydex-github-'));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  t.mock.method(os,'homedir',()=>home);
  let clock=0;
  const store=releases(root);
  const data={tag_name:'v'+next,prerelease:false,draft:false,assets:[]};
  const calls=[],assets=new Map();
  function publish(bytes,checksum=hash(bytes)){
    data.assets=[];
    for(const [name,body] of [['AgyDex-Install.zip',bytes],['AgyDex-Install.zip.sha256',Buffer.from(checksum+'  AgyDex-Install.zip\r\n')]]){
      const link='https://github.com/X-INside/AgyDex/releases/download/v'+next+'/'+name;
      assets.set(link,body);
      data.assets.push({name,state:'uploaded',size:body.length,browser_download_url:link,digest:'sha256:'+hash(body)});
    }
  }
  const request=async(input,opts)=>{
    assert.equal(opts.redirect,'manual');
    calls.push(input);
    if(input===url)return Response.json(data);
    const item=assets.get(input);
    if(item instanceof Response)return item;
    if(!item)throw Error('Unexpected URL');
    return new Response(item);
  };
  const update=githubUpdates(root,{request,now:()=>clock});
  return {data,calls,assets,home,store,publish,expire:()=>{clock+=600001;},
    check:()=>update({action:'check'}),install:ticket=>update({action:'install',ticket})};
}

function build(home,change=()=>{}){
  const files=['plugin.json','hooks.json','mcp_config.json','skills/delegate-codex/SKILL.md','dist/entry.cjs',
    'dist/app.html','dist/card.html','dist/server.cjs','dist/THIRD-PARTY.txt'];
  for(const name of files){
    const file=path.join(home,name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,fs.readFileSync(path.join(root,name),'utf8').replaceAll(current,next));
  }
  change(home);
  fs.writeFileSync(path.join(home,'dist/runtime.json'),JSON.stringify(describe(home)));
  return [...files,'dist/runtime.json'].map(name=>['agydex/'+name,fs.readFileSync(path.join(home,name))]);
}

test('GitHub check cannot switch versions, follow arbitrary URLs, select previews or downgrade',async t=>{
  const {data,check,calls,publish,store}=fixture(t);
  for(const version of [current,'1.0.2001010100']){
    data.tag_name='v'+version;
    assert.deepEqual(await check(),{current,latest:version});
  }
  data.tag_name='v'+next;
  assert.ok((await check()).error);
  publish(Buffer.from('data'));
  data.prerelease=true;
  assert.ok((await check()).error);
  data.prerelease=false;
  data.assets[0].browser_download_url='https://example.com/AgyDex-Install.zip';
  assert.ok((await check()).error);
  assert.deepEqual([...new Set(calls)],[url]);
  assert.equal(store.selected().current,store.base.id);
});

test('installation requires a fresh single-use confirmation and matching release, zip and checksum digests',async t=>{
  const {check,install,publish,expire,calls,assets,store,data}=fixture(t);
  publish(Buffer.from('bad'));
  const initial=await check();
  assert.ok(initial.ticket);
  expire();
  assert.match((await install(initial.ticket)).error,/失效/);
  assert.match((await install(randomUUID())).error,/失效/);
  assert.deepEqual(calls,[url]);
  publish(Buffer.from('bad'),'0'.repeat(64));
  const {ticket}=await check();
  assert.match((await install(ticket)).error,/不一致/);
  assert.match((await install(ticket)).error,/失效/);
  publish(Buffer.from('bad'));
  const checked=await check();
  publish(Buffer.from('new'));
  assert.match((await install(checked.ticket)).error,/校验失败/);
  const target=data.assets[0].browser_download_url;
  assets.set(target,Response.redirect('https://example.com/other'));
  assert.match((await install((await check()).ticket)).error,/下载地址/);
  assert.equal(calls.includes('https://example.com/other'),false);
  assert.equal(store.selected().current,store.base.id);
});

test('invalid archives, mismatched versions, incompatible hooks and a broken startup leave the pointer intact',async t=>{
  const {check,install,publish,home,store}=fixture(t);
  const files=build(home);
  const invalid=[files.slice(1),[...files,files[0]],[...files,['../outside',Buffer.from('no')]],
    build(home,dir=>fs.copyFileSync(path.join(root,'plugin.json'),path.join(dir,'plugin.json'))),
    build(home,dir=>fs.appendFileSync(path.join(dir,'hooks.json'),' ')),
    build(home,dir=>fs.writeFileSync(path.join(dir,'dist/server.cjs'),'process.exit(1)'))];
  for(const sample of invalid){
    publish(archive(sample));
    assert.ok((await install((await check()).ticket)).error);
    assert.deepEqual(store.selected(),{current:store.base.id});
  }
});

test('a verified update probes the new MCP backend before switching and retains the rollback target',async t=>{
  const {check,install,publish,home,store,assets,data,calls}=fixture(t);
  const bytes=archive(build(home));
  publish(bytes);
  const cdn='https://release-assets.githubusercontent.com/test';
  assets.set(cdn,bytes);
  assets.set(data.assets[0].browser_download_url,Response.redirect(cdn));
  const offer=await check();
  assert.equal(offer.latest,next);
  assert.deepEqual(calls,[url]);
  assert.deepEqual(await install(offer.ticket),{current:next,installed:true});
  assert.equal(store.state,path.join(home,'.gemini','config','agydex'));
  assert.deepEqual(fs.readdirSync(path.join(home,'.gemini','config')),['agydex']);
  assert(fs.existsSync(path.join(store.state,'runtimes')));
  assert.equal(store.load(store.selected().current).version,next);
  assert.equal(store.selected().previous,store.base.id);
  assert.match((await install(offer.ticket)).error,/失效/);
  assert.deepEqual(await check(),{current:next,latest:next});
  await store.change(undefined,async()=>{});
  assert.equal(store.selected().current,store.base.id);
});

test('Windows packages one ZIP and checksum for both update paths',{skip:process.platform!=='win32'},async t=>{
  const {home,publish,check,install,store}=fixture(t);
  const source=path.join(home,'source');
  build(source);
  for(const file of ['assets','sidecars','README.md','README.en.md','LICENSE','scripts/package.ps1','scripts/hot-update.ps1']){
    fs.cpSync(path.join(root,file),path.join(source,file),{recursive:true});
  }
  fs.writeFileSync(path.join(source,'package.json'),JSON.stringify({name:'agydex',version:next}));
  const ps=(script,...args)=>execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-File',script,...args],
    {cwd:home,windowsHide:true,encoding:'utf8',env:{...process.env,HOME:home,USERPROFILE:home}});
  ps(path.join(source,'scripts/package.ps1'));
  const output=path.join(source,'release','v'+next);
  const name='AgyDex-Install.zip',file=path.join(output,name);
  assert.deepEqual(fs.readdirSync(output).sort(),[name,name+'.sha256']);
  const bytes=fs.readFileSync(file);
  assert.equal(fs.readFileSync(file+'.sha256','utf8').trim(),hash(bytes)+'  '+name);
  publish(bytes);
  const offer=await check();
  assert.deepEqual(await install(offer.ticket),{current:next,installed:true});
  const installed=store.selected().current;
  const update=(...args)=>JSON.parse(ps(path.join(root,'scripts/hot-update.ps1'),...args));
  assert.equal(update('-Rollback').active.version,current);
  const wrong=path.join(home,'wrong.sha256');
  fs.writeFileSync(wrong,'0'.repeat(64)+'  '+name);
  assert.throws(()=>update('-Zip',file,'-Checksum',wrong),/checksum mismatch/);
  assert.equal(store.selected().current,store.base.id);
  assert.equal(update('-Zip',file).active.id,installed);
  assert.equal(update('-Status').previous.version,current);
});
