import {spawn} from 'node:child_process';
import os from 'node:os';
import {childEnv} from './cli.mjs';
import metadata from '../plugin.json' with {type:'json'};

export const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
export function windows(result) {
  const limit = result?.rateLimitsByLimitId?.codex ?? result?.rateLimits;
  if (limit?.limitId && limit.limitId !== 'codex') return [];
  return [limit?.primary,limit?.secondary].filter(v=>Number.isFinite(v?.usedPercent) && v.usedPercent>=0)
    .map(v=>({left:Math.max(0,100-v.usedPercent),
      minutes:Number.isSafeInteger(v.windowDurationMins)?v.windowDurationMins:null,
      reset:Number.isSafeInteger(v.resetsAt)?v.resetsAt*1000:null}));
}
export function credits(threadId,result) {
  const t=result?.threadUsage;
  const n=t?.estimatedUsageCreditsMicros;
  return t?.threadId===threadId && Number.isSafeInteger(n) && n>=0 ? n : null;
}

// Fixed, read-only RPC vocabulary. No thread or turn is ever created by the UI.
export function queryQuota(cli,ids=[],timeout=14000) {
  const threads=[...new Set(ids.filter(x=>typeof x==='string' && uuid.test(x)))].slice(0,8);
  return new Promise(resolve=>{
    const out={limits:[],usage:new Map()};
    const child=spawn(cli.bin,[...cli.prefix,'app-server','--stdio','--disable','apps','--disable','plugins'],{
      env:childEnv(),cwd:os.homedir(),windowsHide:true,stdio:['pipe','pipe','ignore'],shell:false});
    let done=false, buffer='';
    const pending=new Set([1]);
    const timer=setTimeout(finish,timeout);
    function finish() {
      if(done) return;
      done=true;
      clearTimeout(timer);
      child.stdin.end();
      if(child.pid && child.exitCode===null) {
        const kill=setTimeout(()=>child.kill(),1200);
        kill.unref();
        child.once('close',()=>clearTimeout(kill));
      }
      resolve(out);
    }
    function send(method,params,id) {
      if(done) return;
      if(id) pending.add(id);
      child.stdin.write(JSON.stringify({id,method,params})+'\n');
    }
    function receive({id,result,error,method}) {
      if(method || done || !pending.delete(id)) return;
      if(id===1) {
        if(error || !result) return finish();
        send('initialized',{});
        send('account/rateLimits/read',{},2);
        threads.forEach((threadId,i)=>send('account/usage/read',{threadId},3+i));
      } else if(id===2) out.limits=windows(result);
      else {
        const thread=threads[id-3];
        out.usage.set(thread,credits(thread,result));
      }
      if(!pending.size) finish();
    }
    child.on('error',finish).on('close',finish);
    child.stdin.on('error',finish);
    child.stdout.setEncoding('utf8').on('error',finish).on('data',s=>{
      buffer+=s;
      if(buffer.length>4*1024*1024) return finish();
      const lines=buffer.split('\n');
      buffer=lines.pop();
      for(const line of lines) {
        try { receive(JSON.parse(line)); } catch { /* Ignore non-protocol output. */ }
      }
    });
    send('initialize',{clientInfo:{name:'codex_bridge',version:metadata.version},capabilities:{experimentalApi:true}},1);
  });
}
