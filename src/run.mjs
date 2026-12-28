import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { commandArgs, system32 } from './cli.mjs';
import { policyDir, reserveEffort, stateFile } from './effort.mjs';
import { meter } from './usage.mjs';
import { setTimeout as pause } from 'node:timers/promises';
import { offMessage } from './projects.mjs';
import { readSettings } from './settings.mjs';

const windows = process.platform === 'win32';
const active = new Set();

// Serialize just the effort update across MCP processes. Executions may overlap.
async function choose(params,dir,signal) {
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const file=stateFile(params.root,dir)+'.lock';
  for(let i=0;;i++) {
    signal?.throwIfAborted();
    let fd;
    try { fd=fs.openSync(file,'wx',0o600); }
    catch(error) {
      if(error.code!=='EEXIST') throw error;
      if(i>=200) throw Error('Reasoning history is locked. Check '+file);
      await pause(25,undefined,{signal});
      continue;
    }
    try {
      fs.writeFileSync(fd,String(process.pid));
      return reserveEffort(params,dir);
    } finally { fs.closeSync(fd);fs.unlinkSync(file); }
  }
}

function stopTree(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (windows) {
    const result = spawnSync(path.join(system32, 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'],
      { windowsHide: true, stdio: 'ignore', timeout: 5000 });
    if (result.status !== 0) child.kill('SIGKILL');
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
  }
}

export function cancelAll() {
  for (const stop of active) stop('Antigravity connection closed.');
}

function redact(input) {
  return String(input).replace(/\x1b\[[0-9;]*m/g, '')
    .replace(/(Bearer\s+|(?:api[_-]?key|token|password)\s*[:=]\s*["']?)[^\s"',}]+/ig, '$1[redacted]')
    .replace(/\b(sk-[\w-]{8,}|gh[pousr]_\w+|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/g, '[redacted]');
}

// Only the CLI header can identify a thread. Ignore IDs echoed in prompts or responses.
function diagnostics(usage) {
  let head='',tail='',seen=false;
  const clean=s=>s.replace(/\x1b\[[0-9;]*m/g,'').replaceAll('\r','');
  return {
    read(chunk) {
      if(!seen && head.length<65536) {
        head=(head+chunk).slice(0,65536);
        const block=clean(head).match(/^OpenAI Codex v[^\n]*\n-{4,}\n([\s\S]*?)\n-{4,}\n/m);
        if(block) {
          seen=true;
          const id=block[1].match(/^session id:\s*([a-f0-9-]{36})\s*$/im)?.[1];
          if(id) usage.event({type:'thread.started',thread_id:id});
          head='';
        }
      }
      tail=(tail+chunk).slice(-8192);
    },
    finish() {
      const lines=clean(tail).trimEnd().split('\n');
      if(lines.at(-2)?.trim()==='tokens used' && /^[\d,]+$/.test(lines.at(-1).trim())) {
        usage.total(Number(lines.at(-1).replaceAll(',','')));
      }
      const error=lines.findLast(line=>/^(?:error\b|fatal:|not inside a trusted directory)/i.test(line));
      return redact(error||'').slice(0,900);
    }
  };
}

export async function runTask({cli,project,prompt,effort,context,model,signal}, dir=policyDir) {
  if(project.enabled!==true) throw Error(offMessage);
  if(signal?.aborted) throw Error('Cancelled before launch.');
  const settings=readSettings(dir);
  if(settings.invalid) throw Error('请在 AgyShuttle → 调用设置 中检查并保存设置。');
  const selection=await choose({root:project.root,task:prompt,effort,context,model},dir,signal);
  signal?.throwIfAborted();
  const args=commandArgs(cli,selection,settings.command);
  return new Promise((resolve,reject)=>{
    const child=spawn(cli.bin,args,{cwd:project.root,stdio:['pipe','pipe','pipe'],
      shell:false,windowsHide:true,detached:!windows});
    const usage=meter(dir,project.root,'exec',selection,Date.now());
    const log=diagnostics(usage);
    let answer='',stopped='',failure='';
    const stop=reason=>{
      if(stopped) return;
      stopped=reason;
      stopTree(child);
    };
    const abort=()=>stop('Cancelled by the client.');
    active.add(stop);
    signal?.addEventListener('abort',abort,{once:true});
    child.stdout.setEncoding('utf8').on('data',s=>{answer+=s;});
    child.stderr.setEncoding('utf8').on('data',s=>log.read(s));
    child.once('error',e=>{failure='Cannot start Codex CLI: '+e.code;});
    child.stdin.on('error',e=>{if(e.code!=='EPIPE') failure='Codex stdin: '+e.code;});
    child.once('close',code=>{
      active.delete(stop);
      signal?.removeEventListener('abort',abort);
      const detail=log.finish();
      const ok=!stopped && !failure && code===0;
      usage.finish(stopped?'cancelled':ok?'completed':'failed',null);
      if(ok) resolve({answer,...selection});
      else reject(Error(stopped||failure||detail||'codex exec exited with code '+code));
    });
    child.stdin.end(prompt,'utf8');
    if(signal?.aborted) abort();
  });
}
