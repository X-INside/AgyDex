// Read-only preflight for local upgrades. Run immediately before replacing any
// files. Antigravity can stop the whole MCP process tree on a plugin refresh.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {policyDir} from '../src/effort.mjs';
import {scheduledIds} from '../src/scheduler.mjs';

const terminal=new Set(['completed','blocked','command_failed','warning','cancelled','failed','interrupted','timeout']);
function desktopOpen() {
  if(process.platform!=='win32') return false;
  const tasklist=path.join(process.env.SystemRoot,'System32','tasklist.exe');
  const result=execFileSync(tasklist,['/FO','CSV','/NH'],{windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','pipe']});
  if(!/^"[^"]+","\d+"/m.test(result)) throw Error('Unknown process list');
  return /^"(?:Antigravity(?: IDE)?|agy)\.exe",/im.test(result);
}

// Only read status fields from local usage records. No access to host titles,
// no signal to stop a process and no edits to stale records.
export function preflight(dir=policyDir,host=desktopOpen,probe=pid=>process.kill(pid,0)) {
  const folder=path.join(dir,'usage');
  let entries=[],running=0,interrupted=0,unknown=0,hostOpen;
  const active=new Set();
  try {hostOpen=host();} catch {unknown++;}
  try {entries=fs.readdirSync(folder,{withFileTypes:true});}
  catch(e) {if(e.code!=='ENOENT') unknown++;}
  for(const entry of entries) {
    if(!entry.name.endsWith('.json')) continue;
    const file=path.join(folder,entry.name);
    try {
      if(!entry.isFile()||fs.statSync(file).size>16384) {unknown++;continue;}
      const {status,pid}=JSON.parse(fs.readFileSync(file,'utf8'));
      if(terminal.has(status)) continue;
      if(status!=='running'||!Number.isSafeInteger(pid)||pid<1) {unknown++;continue;}
      try {probe(pid);running++;active.add(entry.name.slice(0,-5));}
      catch(e) {if(e.code==='ESRCH') interrupted++;else unknown++;}
    } catch {unknown++;}
  }
  // Include queued, pre-launch and orphaned live CLI tasks. Count a running
  // task only once when the usage snapshot and its ticket are both present.
  try {
    for(const id of scheduledIds(dir)) if(!active.has(id)) running++;
  } catch {unknown++;}
  return {ready:hostOpen===false&&!running&&!unknown,hostOpen,running,interrupted,unknown};
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const check=preflight();
  console.log(JSON.stringify(check));
  if(!check.ready) {
    console.error('暂缓更新。请等委派完成，核实未知状态，保存工作并关闭 Antigravity 和 agy 后重新检查。');
    process.exitCode=1;
  }
}
