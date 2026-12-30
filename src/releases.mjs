// The host loads the fixed entry once. Only a local operator (never an MCP
// argument) may stage trusted code and change the per-installation pointer.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {tryLock} from './lock.mjs';

const hash=data=>createHash('sha256').update(data).digest('hex');
const read=file=>fs.readFileSync(file,'utf8');
const fileHash=file=>hash(fs.readFileSync(file));
const version=/^1\.0\.\d{10}$/;
const key=/^[a-f0-9]{64}$/;
const files=['server.cjs','app.html','card.html','THIRD-PARTY.txt'];
const fixed=['dist/entry.cjs','hooks.json','mcp_config.json','skills/delegate-codex/SKILL.md'];
const manifest='runtime.json';

// Bump this protocol number for incompatible hooks, card capabilities,
// tool contracts, usage or scheduler state. Those require an idle upgrade.
export function describe(root) {
  const {version:release,...plugin}=JSON.parse(read(path.join(root,'plugin.json')));
  if(plugin.name!=='codex-bridge'||!version.test(release)) throw Error('Invalid AgyDex package');
  const abi=hash(JSON.stringify([1,plugin,...fixed.map(name=>fileHash(path.join(root,name)))]));
  const hashes=files.map(name=>fileHash(path.join(root,'dist',name)));
  return {version:release,abi,hashes};
}

function verify(folder,abi,id) {
  const raw=read(path.join(folder,manifest));
  const spec=JSON.parse(raw);
  if(!version.test(spec.version)||spec.abi!==abi||hash(raw)!==id||
     JSON.stringify(spec.hashes)!==JSON.stringify(files.map(name=>fileHash(path.join(folder,name)))))
    throw Error('AgyDex runtime is incompatible or damaged');
  return {id,folder,version:spec.version};
}

export function releases(root) {
  root=fs.realpathSync.native(root);
  const bundled=path.join(root,'dist');
  const raw=read(path.join(bundled,manifest)),abi=JSON.parse(raw).abi;
  const base=verify(bundled,abi,hash(raw));
  const scope=process.platform==='win32'?root.toLowerCase():root;
  const state=path.join(os.homedir(),'.gemini','config','codex-bridge-state');
  // Keep paths below Windows' legacy child-process limit even with a deep
  // user profile. Verify the full manifest digest when loading each runtime.
  const folder=path.join(state,'runtimes',hash(JSON.stringify([scope,base.id])).slice(0,32));
  const pointer=path.join(folder,'active.json');
  function selected() {
    let data;
    try {data=JSON.parse(read(pointer));}
    catch(e){if(e.code==='ENOENT')return {current:base.id};throw e;}
    if(!key.test(data.current)||!key.test(data.previous))throw Error('Invalid runtime pointer');
    return data;
  }
  function load(id) {
    if(!key.test(id))throw Error('Invalid runtime ID');
    return id===base.id?base:verify(path.join(folder,id),abi,id);
  }
  async function change(source,probe) {
    fs.mkdirSync(folder,{recursive:true,mode:0o700});
    const unlock=tryLock(path.join(folder,'update.lock'));
    if(!unlock)throw Error('Another AgyDex update is in progress');
    try {
      const current=selected();
      let id=current.previous;
      if(source) {
        const pkg=describe(source);
        const from=path.join(source,'dist');
        const data=read(path.join(from,manifest));
        if(pkg.abi!==abi||JSON.stringify(pkg)!==JSON.stringify(JSON.parse(data)))
          throw Error('入口、钩子或运行文件不兼容，请在任务结束后完整升级。');
        id=hash(data);
        if(id!==base.id&&!fs.existsSync(path.join(folder,id))){
          const stage=fs.mkdtempSync(path.join(folder,'.install-'));
          try {
            for(const file of [...files,manifest])fs.copyFileSync(path.join(from,file),path.join(stage,file));
            verify(stage,abi,id);
            fs.renameSync(stage,path.join(folder,id));
          } finally {
            if(fs.existsSync(stage))fs.rmSync(stage,{recursive:true,force:true});
          }
        }
      }
      if(!id)throw Error('No previous AgyDex runtime');
      const candidate=load(id);
      if(current.current!==id) {
        await probe(candidate);
        const temp=pointer+'.'+randomUUID();
        try {
          fs.writeFileSync(temp,JSON.stringify({current:id,previous:current.current}),{flag:'wx',mode:0o600});
          fs.renameSync(temp,pointer);
        } finally {fs.rmSync(temp,{force:true});}
      }
      return candidate;
    } finally {unlock();}
  }
  return {base,selected,load,change,state};
}
