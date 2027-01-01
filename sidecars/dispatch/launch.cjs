// Stable bootstrap. The selected runtime owns execution and delivery.
// A rollback to a runtime without Sidecar support leaves this watcher idle.
'use strict';
const path=require('node:path');
const fs=require('node:fs');
const os=require('node:os');
const {spawn,execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const hash=b=>createHash('sha256').update(b).digest('hex');
const root=fs.realpathSync(path.resolve(__dirname,'../..'));
const base=hash(fs.readFileSync(path.join(root,'dist/runtime.json')));
const scope=process.platform==='win32'?root.toLowerCase():root;
const folder=path.join(os.homedir(),'.gemini/config/agydex/runtimes',hash(JSON.stringify([scope,base])).slice(0,32));
const pointer=path.join(folder,'active.json');
const env={...process.env,PLUGIN_ROOT:root};
let id,child,stopped=false;
function retire(){
  if(child?.connected)try{child.disconnect();}catch{}
  child=undefined;
}
function refresh(){
  if(stopped)return;
  try {
    const current=fs.existsSync(pointer)?JSON.parse(fs.readFileSync(pointer)).current:base;
    if(current===id)return;
    // The installed entry verifies the ABI, runtime manifest and hashes.
    const status=JSON.parse(execFileSync(process.execPath,[path.join(root,'dist/entry.cjs'),'status'],
      {cwd:root,env,stdio:'pipe',timeout:12000,windowsHide:true}));
    if(status.active.id!==current||!/^[a-f0-9]{64}$/.test(current))return;
    const dist=current===base?path.join(root,'dist'):path.join(folder,current);
    const file=path.join(dist,'server.cjs');
    const manifest=fs.readFileSync(path.join(dist,'runtime.json'));
    const script=fs.readFileSync(file);
    if(hash(manifest)!==current||hash(script)!==JSON.parse(manifest).hashes[0])return;
    retire();
    id=current;
    if(script.subarray(0,65536).toString('utf8').split('\n',2)[1]!=='// AgyDex Sidecar v1')return;
    const proc=child=spawn(process.execPath,[file,'sidecar'],{
      env,cwd:root,windowsHide:true,stdio:['ignore','ignore','inherit','ipc']
    });
    function restart(){
      if(child===proc){child=undefined;id=undefined;}
    }
    proc.on('error',restart);
    proc.on('exit',restart);
  }catch{
    console.error('AgyDex could not verify the selected service. Retrying.');
  }
}
const timer=setInterval(refresh,1500);
function stop(){stopped=true;clearInterval(timer);retire();}
process.once('SIGTERM',stop);
process.once('SIGINT',stop);
refresh();
