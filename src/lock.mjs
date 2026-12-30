import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

// Publish a non-empty directory atomically. Recovery only unlinks the exact
// owner's marker, so two competing processes can't remove a successor's lock.
function removeOwner(lock,owner) {
  try {fs.unlinkSync(path.join(lock,owner));}
  catch(e) {if(e.code!=='ENOENT') throw e;}
  try {fs.rmdirSync(lock);}
  catch(e) {if(!['ENOENT','ENOTEMPTY','EEXIST'].includes(e.code)) throw e;}
}

function dead(pid) {
  if(!Number.isInteger(pid)||pid<=0||pid>0x7fffffff) return false;
  try {process.kill(pid,0);return false;}
  catch(e) {return e.code==='ESRCH';} // EPERM does not prove that the owner exited.
}

function recover(lock) {
  try {
    const meta=fs.lstatSync(lock,{throwIfNoEntry:false});
    if(!meta) return true;
    if(meta.isFile()) {
      // v0.8.0 wrote a numeric PID for effort locks and an empty settings
      // lock. Allow for a legacy writer still initializing the file.
      if(meta.size>32) return false;
      const pid=fs.readFileSync(lock,'utf8').trim();
      if(pid ? !dead(Number(pid)) : Date.now()-meta.mtimeMs<30000) return false;
      fs.unlinkSync(lock);
      return true;
    }
    if(!meta.isDirectory()) return false;
    const markers=fs.readdirSync(lock);
    if(!markers.length) fs.rmdirSync(lock);
    else {
      const owner=markers[0];
      const m=/^(\d+)-[0-9a-f-]{36}$/.exec(owner);
      if(markers.length!==1||!m||!dead(Number(m[1]))) return false;
      removeOwner(lock,owner);
    }
    return true;
  } catch(e) {
    if(e.code==='ENOENT') return true;
    if(['EISDIR','ENOTDIR','ENOTEMPTY','EPERM','EBUSY','EACCES'].includes(e.code)) return false;
    throw e;
  }
}

export function tryLock(lock) {
  if(!recover(lock)) return null;
  const owner=process.pid+'-'+randomUUID();
  const staging=lock+'.'+owner;
  fs.mkdirSync(staging,{mode:0o700});
  try {
    fs.writeFileSync(path.join(staging,owner),'',{flag:'wx',mode:0o600});
    fs.renameSync(staging,lock);
  } catch(e) {
    removeOwner(staging,owner);
    // The winning process may already have released the lock by the time
    // this process handles the failed rename (especially on Windows).
    if(e.syscall==='rename'&&['EEXIST','ENOTEMPTY','EPERM','EACCES','ENOTDIR','EBUSY'].includes(e.code)) return null;
    throw e;
  }
  return ()=>removeOwner(lock,owner);
}
