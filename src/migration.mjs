import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {tryLock} from './lock.mjs';
import {scheduledIds} from './scheduler.mjs';
import {releases,describe} from './releases.mjs';
import {unpack,probe} from './updates.mjs';
import {key} from './policy.mjs';

const oldId='codex-bridge',newId='agydex';
const read=file=>fs.readFileSync(file,'utf8');
const exists=file=>!!fs.lstatSync(file,{throwIfNoEntry:false});
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function check(value,message){if(!value)throw Error(message);}
function realDirectory(dir){
  check(fs.lstatSync(dir).isDirectory()&&key(fs.realpathSync.native(dir))===key(dir),'目录存在链接，已停止迁移。');
}
function write(file,text,expected){
  const temp=file+'.'+randomUUID()+'.tmp';
  try {
    fs.writeFileSync(temp,text,{flag:'wx',mode:0o600,flush:true});
    if(expected!==undefined)check(read(file)===expected,'宿主配置已变更，请重新打开插件。');
    fs.renameSync(temp,file);
  } finally {fs.rmSync(temp,{force:true});}
}

// Only the standard per-user installation can self-migrate. Project plugins,
// test probes in other directories and caller-controlled paths are excluded.
export function layout(home=os.homedir()){
  const config=path.join(home,'.gemini','config');
  const plugins=path.join(config,'plugins');
  const state=path.join(config,'codex-bridge-state');
  return {config,plugins,state,old:path.join(plugins,oldId),target:path.join(plugins,newId),
    backups:path.join(config,'plugin-backups'),status:path.join(state,'agydex-migration.json')};
}

// Patch only the plugin key. Keep unrelated host settings byte-for-byte,
// including large numbers, formatting and any explicit disabled state.
export function migrateConfig(raw,reverse=false){
  const from=reverse?newId:oldId,to=reverse?oldId:newId;
  const parse=s=>JSON.parse(s.replace(/^\uFEFF/,''));
  const doc=parse(raw);
  if(!doc.plugins)return raw;
  check(!Object.hasOwn(doc.plugins,to),'目标插件已有独立配置，已保留原配置。');
  if(!Object.hasOwn(doc.plugins,from))return raw;
  const pattern=new RegExp('"'+from+'"(?=\\s*:)','g');
  const matches=[...raw.matchAll(pattern)];
  check(matches.length===1,'无法唯一识别插件配置，已停止迁移。');
  const after=raw.replace(pattern,'"'+to+'"');
  const expected=Object.fromEntries(Object.entries(doc.plugins).map(([k,v])=>[k===from?to:k,v]));
  check(JSON.stringify(parse(after).plugins)===JSON.stringify(expected),'插件配置核对失败。');
  return after;
}

function hostChange(d,reverse){
  const file=path.join(d.config,'config.json');
  if(!exists(file))return ()=>{};
  check(fs.lstatSync(file).isFile(),'宿主配置不是普通文件。');
  const before=read(file),after=migrateConfig(before,reverse);
  return ()=>{if(before!==after)write(file,after,before);};
}

function idle(d){
  const unlock=tryLock(path.join(d.state,'queue.lock'));
  if(!unlock)return null;
  try {
    if(!scheduledIds(d.state).length)return unlock;
  } catch(error){unlock();throw error;}
  unlock();
  return null;
}

const busy=error=>['EBUSY','EPERM','EACCES'].includes(error.code);
function directoryId(dir){
  const stat=fs.lstatSync(dir,{bigint:true});
  check(stat.isDirectory(),'插件路径不是目录。');
  return [stat.dev,stat.ino,stat.birthtimeNs].join('-');
}

// Windows locks a process's working directory. The legacy gateways inherit
// it from the host. Retire the manifest and move the contents on the same
// volume, keeping a reversible list until the new registration commits.
function retire(source,backup,allowBusy){
  try {
    fs.renameSync(source,backup);
    return {undo:()=>fs.renameSync(backup,source)};
  } catch(error){if(!allowBusy||!busy(error))throw error;}
  const retired=directoryId(source);
  const files=fs.readdirSync(source);
  check(files.includes('plugin.json'),'旧插件清单缺失。');
  const steps=[];
  const undo=()=>{for(const restore of steps.reverse())restore();};
  function transfer(from,to){
    try {
      fs.renameSync(from,to);
      steps.push(()=>{
        check(!exists(from),'旧插件目录内容已变更，原文件保留在备份中。');
        fs.renameSync(to,from);
      });
    } catch(error){
      // A watch on skills/delegate-codex can prevent renaming skills itself.
      // Only descend into real directories, never links or junctions.
      if(!busy(error)||!fs.lstatSync(from).isDirectory())throw error;
      realDirectory(from);
      fs.mkdirSync(to,{mode:0o700});
      steps.push(()=>fs.rmdirSync(to));
      for(const child of fs.readdirSync(from))transfer(path.join(from,child),path.join(to,child));
      fs.rmdirSync(from);
      steps.push(()=>fs.mkdirSync(from,{mode:0o700}));
    }
  };
  fs.mkdirSync(backup,{mode:0o700});
  steps.push(()=>fs.rmdirSync(backup));
  try {
    for(const name of ['plugin.json',...files.filter(f=>f!=='plugin.json')]){
      transfer(path.join(source,name),path.join(backup,name));
    }
    check(!fs.readdirSync(source).length,'旧插件目录内容已变更。');
    return {retired,undo};
  } catch(error){undo();throw error;}
}

// Never recurse or remove a replacement directory. A gateway may hold the
// empty shell until Antigravity refreshes it or the user exits the host.
function removeEmpty(d,retired){
  try {
    if(!retired||!exists(d.old)||directoryId(d.old)!==retired)return true;
    fs.rmdirSync(d.old);
    return true;
  } catch(error){return !busy(error);}
}
export function cleanupLegacy(root){
  try {
    const d=layout();
    if(!root||key(root)!==key(d.target)||!exists(d.status)||!exists(d.old))return;
    const record=JSON.parse(read(d.status));
    if(record.status==='complete'&&record.retired){
      realDirectory(d.plugins);
      removeEmpty(d,record.retired);
    }
  } catch { /* Cleanup is optional and must never block startup. */ }
}

// The final check and all moves are synchronous under the queue admission lock.
export function switchFolders(d,source,backup,destination,stage,reverse=false){
  realDirectory(d.plugins);
  realDirectory(source);
  realDirectory(stage);
  check(!exists(destination)&&!exists(backup),'目标目录已存在，未覆盖任何插件。');
  const commit=hostChange(d,reverse);
  const saved=retire(source,backup,!reverse&&source===d.old);
  try {
    fs.renameSync(stage,destination);
    try {commit();}
    catch(error){fs.renameSync(destination,stage);throw error;}
  } catch(error){saved.undo();throw error;}
  return saved.retired;
}

export function legacyInstall(root,folder){
  const d=layout();
  if(!root||key(root)!==key(d.old)||!exists(d.old))return;
  realDirectory(d.old);
  const store=releases(root);
  const id=sha(fs.readFileSync(path.join(folder,'runtime.json')));
  const spec=store.load(id);
  check(key(spec.folder)===key(folder)&&JSON.parse(read(path.join(root,'plugin.json'))).name===oldId,
    '旧版插件来源不匹配。');
  check(!exists(d.target),'已有 agydex 目录，未覆盖现有安装。');
  hostChange(d,false);
  return {d,store,id,spec};
}

export function migrationStatus(version){
  try {
    const record=JSON.parse(read(layout().status));
    if(record.version===version&&['complete','failed','waiting','blocked'].includes(record.status))return record.status;
  } catch { /* First launch, before the migration worker has staged the ZIP. */ }
  return 'waiting';
}

export async function migrate(install,bytes,files,hash){
  const {d,store,id,spec}=install;
  const state=d.state;
  fs.mkdirSync(state,{recursive:true,mode:0o700});
  realDirectory(state);
  const unlock=tryLock(path.join(state,'agydex-migration.lock'));
  if(!unlock)return;
  const token=randomUUID();
  const parent=path.join(d.backups,'agydex-'+token);
  const stage=path.join(parent,'pending'),backup=path.join(parent,oldId);
  const report=(status,other={})=>write(d.status,JSON.stringify({status,version:spec.version,token,...other})+'\n');
  try {
    // An updater probes the candidate before publishing its pointer. A probe
    // alone, a failed update or a rollback must never move the installation.
    for(let i=0;store.selected().current!==id;i++){
      if(i>=120)return;
      await sleep(250);
    }
    await sleep(2500);
    if(store.selected().current!==id)return;
    check(sha(bytes)===hash,'迁移包摘要不符。');
    fs.mkdirSync(d.backups,{recursive:true,mode:0o700});
    realDirectory(d.backups);
    fs.mkdirSync(parent,{mode:0o700});
    fs.mkdirSync(stage,{mode:0o700});
    await unpack(bytes,stage,AbortSignal.timeout(30000),files);
    const next=releases(stage).base;
    check(next.version===spec.version&&JSON.stringify(describe(stage))===JSON.stringify(JSON.parse(read(path.join(stage,'dist/runtime.json')))),
      '迁移包版本或文件不匹配。');
    await probe(stage,next,AbortSignal.timeout(30000));
    report('waiting');
    let quiet=0,blocked=false,retired;
    // The original gateway may still be running with the old directory as cwd.
    for(;;){
      await sleep(blocked?5000:1000);
      if(!exists(d.old)||exists(d.target)){report('cancelled');return;}
      const selected=store.selected();
      if(selected.current!==id){report('cancelled');return;}
      const release=idle(d);
      if(!release){quiet=0;continue;}
      let endUpdate;
      try {
        if(++quiet<3)continue;
        if(id!==store.base.id){
          endUpdate=tryLock(path.join(path.dirname(spec.folder),'update.lock'));
          if(!endUpdate||store.selected().current!==id)continue;
        }
        const previous=selected.previous||null;
        if(previous)store.load(previous);
        write(path.join(parent,'migration.json'),JSON.stringify({previous,id,base:store.base.id,next:next.id}));
        try {retired=switchFolders(d,d.old,backup,d.target,stage);}
        catch(error){
          // Windows may still have an open directory handle during a refresh.
          if(busy(error)&&exists(d.old)&&!exists(backup)&&!exists(d.target)){
            if(!blocked)report('blocked',{reason:error.code,item:path.basename(error.path||d.old)});
            blocked=true;
            if(quiet<180||error.code==='EBUSY')continue;
          }
          throw error;
        }
        report('complete',{retired});
        if(!retired)return;
        break;
      } finally {endUpdate?.();release();}
    }
    for(let i=0;i<15&&!removeEmpty(d,retired);i++)await sleep(1000);
  } catch(error){
    report('failed',{reason:error.code||error.message});
    throw error;
  } finally {
    unlock();
    if(exists(stage))fs.rmSync(stage,{recursive:true,force:true});
  }
}

// Explicit local recovery only. Restore the exact preserved launcher and
// reselect its pre-migration backend, so it cannot immediately migrate again.
export function restoreLegacy(folder){
  const d=layout();
  check(key(folder)===key(path.join(d.target,'dist')),'请从已安装的 agydex 目录恢复。');
  const record=JSON.parse(read(d.status));
  check(record.status==='complete'&&/^[\da-f-]{36}$/.test(record.token),'没有可恢复的旧版。');
  const parent=path.join(d.backups,'agydex-'+record.token);
  const backup=path.join(parent,oldId);
  realDirectory(parent);
  realDirectory(backup);
  const {id,base,previous,next}=JSON.parse(read(path.join(parent,'migration.json')));
  check(previous&&releases(d.target).base.id===next&&releases(backup).base.id===base,'备份或安装版本不匹配。');
  const release=idle(d);
  check(release,'请等待正在执行和排队的任务结束。');
  try {
    removeEmpty(d,record.retired);
    const saved=path.join(parent,newId);
    switchFolders(d,d.target,saved,d.old,backup,true);
    try {
      const old=releases(d.old);
      check(old.selected().current===id&&old.selected().previous===previous,'旧版运行记录已变更。');
      old.load(previous);
      const pointer=path.join(path.dirname(old.load(id).folder),'active.json');
      write(pointer,JSON.stringify({current:previous,previous:id}),read(pointer));
    } catch(error){switchFolders(d,d.old,backup,d.target,saved);throw error;}
    write(d.status,JSON.stringify({...record,status:'restored'}));
  } finally {release();}
}
