import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';

// One scheduler per user directory. A short IMMEDIATE transaction is the
// fence for election, grants, child registration, retirement and takeover.
// Never wait for a CLI, sleep or notify a client inside the transaction.
const schema=`
  CREATE TABLE jobs (
    id TEXT PRIMARY KEY, token TEXT NOT NULL, body TEXT,
    phase TEXT NOT NULL, reason TEXT, changed INTEGER NOT NULL
  );
  CREATE INDEX live ON jobs(phase);
  CREATE TABLE events (
    seq INTEGER PRIMARY KEY, id TEXT NOT NULL, phase TEXT NOT NULL,
    at INTEGER NOT NULL, actor INTEGER NOT NULL, child INTEGER
  );
  CREATE TABLE dispatcher (singleton INTEGER PRIMARY KEY CHECK(singleton=1), pid INTEGER, until_ms INTEGER);
  CREATE TABLE cleanup (marker TEXT PRIMARY KEY);
  PRAGMA user_version=1;
`;
export const database=dir=>path.join(dir,'scheduler.sqlite');
export function transaction(dir,fn,read=false,timeout=80) {
  const db=new DatabaseSync(database(dir));
  try {
    db.exec(`PRAGMA busy_timeout=${timeout}; PRAGMA trusted_schema=OFF;`);
    db.exec(read?'BEGIN':'BEGIN IMMEDIATE');
    const version=db.prepare('PRAGMA user_version').get().user_version;
    if(!version&&!read) db.exec(schema);
    else if(version!==1) throw Error('调度数据库版本不兼容。');
    const result=fn(db);
    db.exec('COMMIT');
    return result;
  } finally {
    // Closing an uncommitted connection rolls the transaction back.
    db.close();
  }
}
export function transient(error) {
  return ['EPERM','EACCES','EBUSY','EMFILE','ENFILE','EAGAIN'].includes(error.code)||
    (error.code==='ERR_SQLITE_ERROR'&&[5,6,10,14].includes(error.errcode&255));
}
// tryLock releases only its own random marker. A busy rmdir after removing
// that marker is harmless: the next acquisition recovers an empty directory.
// A blocked unlink must be retried even when no jobs are currently queued.
export function releaseLock(unlock,attempt=0) {
  try {unlock();}
  catch(e) {
    if(e.syscall==='rmdir')return;
    if(attempt===5)console.error('AgyDex is retrying lock cleanup.');
    setTimeout(()=>releaseLock(unlock,attempt+1),Math.min(2000,40*2**Math.min(attempt,6))).unref();
  }
}
export function alive(pid){
  if(!pid)return false;
  try {process.kill(pid,0);return true;}
  catch(e){return e.code!=='ESRCH';}
}
export function event(db,id,phase,child){
  db.prepare('INSERT INTO events(id,phase,at,actor,child) VALUES(?,?,?,?,?)')
    .run(id,phase,Date.now(),process.pid,child??null);
}
export function finish(db,row,phase) {
  db.prepare('UPDATE jobs SET body=NULL,phase=?,reason=NULL,changed=? WHERE id=?')
    .run(phase,Date.now(),row.id);
  event(db,row.id,phase,row.child);
  for(const id of [row.guard,row.id])db.prepare('INSERT OR IGNORE INTO cleanup VALUES(?)').run(id);
}

// Compatibility files for the installed gateway and older runtimes. Each
// marker is published only once. A child marker supersedes the temporary
// grant without overwriting a file that Windows readers may still hold.
export function marker(dir,row,guard=false) {
  const id=guard?row.guard:row.id;
  const name=path.join(dir,'queue',id+'.json');
  const {guard:unused,...data}=row;
  const value=JSON.stringify({...data,id});
  if(fs.existsSync(name)) {
    if(fs.readFileSync(name,'utf8')===value)return;
    throw Error('调度占位冲突，未发送任务。');
  }
  const tmp=name+'.'+process.pid+'.tmp';
  try {
    fs.writeFileSync(tmp,value,{mode:0o600});
    fs.renameSync(tmp,name);
  } finally {try{fs.unlinkSync(tmp);}catch{}}
}
export function sweep(dir,db) {
  let pending=false;
  for(const {marker} of db.prepare('SELECT marker FROM cleanup').all()){
    if(!/^[a-f0-9-]{36}$/.test(marker))throw Error('无效的调度记录。');
    try {fs.unlinkSync(path.join(dir,'queue',marker+'.json'));}
    catch(e){if(e.code!=='ENOENT'){pending=true;continue;}}
    db.prepare('DELETE FROM cleanup WHERE marker=?').run(marker);
  }
  return pending;
}
