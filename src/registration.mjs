import fs from 'node:fs';
import path from 'node:path';
import {userPaths} from './paths.mjs';
import {releases} from './releases.mjs';
import {tryLock} from './lock.mjs';
import {releaseLock} from './ledger.mjs';

// Legacy gateways only copy files from dist. Publish the bundled files
// together on first activation, never on a compatibility probe or in a repo.
export function registerSidecar(root,backend,files){
  if(!root||!backend||!files)return;
  const expected=path.join(path.dirname(userPaths().state),'plugins','agydex');
  if(path.relative(expected,fs.realpathSync.native(root)))return;
  const store=releases(root);
  const current=()=>!path.relative(store.load(store.selected().current).folder,backend);
  if(!current())return;
  const folder=path.join(root,'sidecars'),target=path.join(folder,'dispatch');
  const prior=fs.lstatSync(folder,{throwIfNoEntry:false});
  if(prior&&(!prior.isDirectory()||prior.isSymbolicLink()))return;
  if(fs.lstatSync(target,{throwIfNoEntry:false}))return;
  fs.mkdirSync(store.state,{recursive:true,mode:0o700});
  const release=tryLock(path.join(store.state,'dispatch-install.lock'));
  if(!release)return;
  let stage;
  try {
    if(!current()||fs.lstatSync(target,{throwIfNoEntry:false}))return;
    fs.mkdirSync(folder,{recursive:true,mode:0o700});
    if(path.relative(folder,fs.realpathSync.native(folder)))return;
    stage=fs.mkdtempSync(path.join(root,'.dispatch-'));
    for(const [i,file] of ['launch.cjs','sidecar.json'].entries())
      fs.writeFileSync(path.join(stage,file),files[i],{flag:'wx',mode:0o600,flush:true});
    if(current()){fs.renameSync(stage,target);stage=undefined;}
  } finally {
    releaseLock(release);
    if(stage)fs.rmSync(stage,{recursive:true,force:true});
  }
}
