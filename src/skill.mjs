import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {digest} from './effort.mjs';
import {tryLock} from './lock.mjs';
import {releases} from './releases.mjs';
import {scheduledIds} from './scheduler.mjs';
import {releaseLock} from './ledger.mjs';
import {userPaths} from './paths.mjs';

// Public launchers copy and hash server.cjs, but skip all other new files.
// Keep the skill as data so any running backend can also restore a rollback
// target without importing or executing the other version's code.
const marker='// AgyDex SKILL.md ';
const maxBytes=32*1024;
export function skillBanner(text) {
  if(typeof text!=='string'||Buffer.byteLength(text)>maxBytes||text.includes('\0')||
    !/^---\r?\nname: delegate-codex\r?\ndescription: [^\r\n]+\r?\n---\r?\n\s*\S/.test(text))
    throw Error('Invalid delegate-codex skill');
  return marker+Buffer.from(text).toString('base64');
}

function skillOf(spec,initial) {
  // The launcher caches the bundled runtime. Recheck the actual bytes we
  // are about to read, including after a rollback to that cached version.
  const manifest=fs.readFileSync(path.join(spec.folder,'runtime.json'));
  const bytes=fs.readFileSync(path.join(spec.folder,'server.cjs'));
  if(digest(manifest)!==spec.id||digest(bytes)!==JSON.parse(manifest).hashes[0])
    throw Error('Damaged skill runtime');
  const server=bytes.subarray(0,2*maxBytes).toString('utf8');
  if(!server.startsWith(marker)) return initial;
  const line=server.slice(0,server.indexOf('\n')).trimEnd();
  const skill=Buffer.from(line.slice(marker.length),'base64').toString('utf8');
  if(skillBanner(skill)!==line) throw Error('Damaged delegate-codex skill');
  return skill;
}

function replace(file,content) {
  const tmp=file+'.'+randomUUID()+'.tmp';
  try {
    fs.writeFileSync(tmp,content,{flag:'wx',mode:0o600,flush:true});
    fs.renameSync(tmp,file);
  } finally {try{fs.unlinkSync(tmp);}catch{}}
}

// Only manage the stock location in the installed plugin. In particular,
// never rewrite a development checkout, a link target or a user's own skill.
function readInstalled(root) {
  let file=root;
  for(const name of ['skills','delegate-codex','SKILL.md']) {
    file=path.join(file,name);
    const stat=fs.lstatSync(file);
    if(stat.isSymbolicLink()||(name==='SKILL.md'?
      !stat.isFile()||stat.nlink!==1||stat.size>maxBytes:!stat.isDirectory())) return;
  }
  return {file,text:fs.readFileSync(file,'utf8')};
}

function reconcile(root,store,folder,initial) {
  const selected=store.selected();
  const target=skillOf(store.load(selected.current),initial);
  const installed=readInstalled(root);
  if(!installed)return 'custom';
  if(installed.text===target)return 'current';
  const unlock=tryLock(path.join(folder,'update.lock'));
  if(!unlock)return 'busy';
  try {
    if(store.selected().current!==selected.current)return 'busy';
    const receipt=path.join(folder,'skill.sha256');
    const last=fs.existsSync(receipt)?fs.readFileSync(receipt,'utf8'):'';
    const current=digest(installed.text);
    if(installed.text!==initial&&current!==last&&
      (!selected.previous||installed.text!==skillOf(store.load(selected.previous),initial)))return 'custom';
    const release=tryLock(path.join(store.state,'queue.lock'));
    if(!release)return 'busy';
    try {
      if(scheduledIds(store.state).length)return 'busy';
      if(readInstalled(root)?.text!==installed.text)return 'custom';
      replace(installed.file,target);
      replace(receipt,digest(target));
      return 'updated';
    } finally {releaseLock(release);}
  } finally {releaseLock(unlock);}
}

// Only a selected backend may start tracking the pointer. Update probes run
// before selection. An old backend kept alive by a card follows the same
// pointer as the new one, even on rollback to a pre-skill release.
export function followSkill(root,backend,initial,signal) {
  if(!root||signal.aborted)return;
  let timer,store,folder;
  const warn=()=>console.error('AgyDex could not sync SKILL.md. Check the plugin directory.');
  try {
    const expected=path.join(path.dirname(userPaths().state),'plugins','agydex');
    root=fs.realpathSync(root);
    if(path.relative(expected,root)!=='')return;
    store=releases(root);
    if(backend&&path.relative(store.load(store.selected().current).folder,backend)!=='')return;
    // Match the fixed gateway's per-installation runtime directory.
    const scope=process.platform==='win32'?root.toLowerCase():root;
    folder=path.join(store.state,'runtimes',digest(JSON.stringify([scope,store.base.id])).slice(0,32));
    fs.mkdirSync(folder,{recursive:true,mode:0o700});
  } catch {warn();return;}
  const pointer=path.join(folder,'active.json');
  function sync() {
    clearTimeout(timer);
    if(signal.aborted)return;
    try {
      // A long task can keep the old version active for hours. Only check
      // queue tickets while waiting, without re-reading both bundles.
      const result=timer&&scheduledIds(store.state).length?'busy':reconcile(root,store,folder,initial);
      timer=undefined;
      if(result==='busy')timer=setTimeout(sync,3000).unref();
      return result;
    } catch {warn();}
  }
  if(backend)fs.watchFile(pointer,{persistent:false,interval:1500},sync);
  signal.addEventListener('abort',()=>{clearTimeout(timer);if(backend)fs.unwatchFile(pointer,sync);},{once:true});
  return sync();
}
