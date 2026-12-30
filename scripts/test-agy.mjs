// Opt-in integration check. Uses the installed plugin and real model quota.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {digest} from '../src/effort.mjs';
import {mergeHistory} from '../ui/sessions.mjs';
import {checkResponse} from './check-response.mjs';

const [project,model,...extra]=process.argv.slice(2);
const mode=extra.includes('--suite'),strict=extra.includes('--strict');
if(!project||project.startsWith('-')||!model||model.startsWith('-')||extra.some(x=>!['--suite','--strict'].includes(x))) {
  console.error('Usage: node scripts/test-agy.mjs <enabled-project> <agy-model> [--suite] [--strict]');
  process.exit(2);
}
const home=path.join(os.homedir(),'.gemini');
const root=path.join(home,'config/plugins/codex-bridge');
const binary=path.join(home,'bin',process.platform==='win32'?'agy.exe':'agy');
const client=new Client({name:'agydex-smoke-test',version:'1'});
async function stats(view,params={}) {
  const reply=await client.callTool({name:'codex_bridge_stats',arguments:{view,...params}});
  if(reply.isError||!reply.structuredContent) throw Error('Cannot read installed AgyDex '+view);
  return reply.structuredContent;
}
const print=data=>console.log(JSON.stringify(data));
const sessionKey=id=>digest(id.toLowerCase()).slice(0,16);

async function test(label,effort,a,b,resume) {
  let {rows,stamp}=await stats('history',{since:''});
  const before=new Set(rows.map(r=>r.id)),activities=new Map(),tools=new Set();
  const prompt='请只调用一次 AgyDex 的 codex_exec，effort 传 '+effort+'，prompt 原样传「禁止使用工具、读写文件或联网。只输出 '+
    a+' 乘以 '+b+' 的十进制结果。」等待真实返回，成功仅回复工具返回的数字。禁止自行计算、调用其他工具或重试，失败说明错误。';
  const args=['--no-server','--project',project,'--model',model,'--output-format','stream-json','--print-timeout','115s',
    '--settings',JSON.stringify({permissions:{allow:['mcp(codex-bridge_bridge/codex_exec)']}}),
    ...(resume?['--conversation',resume]:[]),'--print',prompt];
  const child=spawn(fs.existsSync(binary)?binary:'agy',args,{windowsHide:true,stdio:['ignore','pipe','inherit']});
  const end=once(child,'close');
  let result,conversation,polls=0,deltas=0;
  createInterface({input:child.stdout}).on('line',line=>{
    let e;
    try {e=JSON.parse(line);} catch {return;}
    const step=e.step_update?.step??e.step_update;
    if(step?.tool_name?.endsWith('codex_exec')) tools.add(step.state);
    if(e.init) conversation=e.conversation_id;
    if(e.result) result=e.result;
  });
  // Read through another installed MCP process, just like an open dashboard.
  async function sample(full=false) {
    const data=await stats(full?'history':'activity',{since:full?'':stamp});
    polls++;
    stamp=data.stamp;
    if(!data.rows&&!data.changes) return;
    if(data.changes) deltas++;
    rows=mergeHistory(rows,data);
    for(const r of data.changes??data.rows) {
      if(before.has(r.id)) continue;
      if(!activities.has(r.id)) activities.set(r.id,new Set());
      activities.get(r.id).add(r.activity||r.status);
    }
  }
  while(child.exitCode===null&&child.signalCode===null) {
    if(await Promise.race([end,wait(450)])) break;
    await sample();
  }
  const [code]=await end;
  await sample(true);
  conversation=result?.conversation_id??conversation;
  const key=conversation&&sessionKey(conversation);
  const calls=rows.filter(r=>key&&r.session===key&&!before.has(r.id));
  const r=calls[0];
  const expected=String(a*b);
  const {matched,formatExact}=checkResponse(result?.response,expected);
  const delegated=code===0&&result?.status==='SUCCESS'&&tools.has('DONE')&&calls.length===1&&
    r.status==='completed'&&r.requested===effort&&(!resume||conversation===resume)&&
    (!mode||r.effort===effort&&r.reason==='verified_session');
  const ok=delegated&&matched&&(!strict||formatExact);
  print({label,ok,delegated,strict,formatExact,exit:code,status:result?.status,toolStates:[...tools],expected,matched,calls:calls.length,
    session:key?.slice(0,8),source:r?.source,titleAvailable:!!r?.title,requested:r?.requested,actual:r?.effort,reason:r?.reason,
    model:r?.model,record:r?.status,elapsedMs:r?.end?r.end-r.start:null,tokens:r?.tokens,activities:[...activities.get(r?.id)??[]],polls,deltas});
  if(!delegated) throw Error('Check the tool permission, session and AgyDex record. No automatic retry.');
  if(!matched) throw Error('No unambiguous standalone answer. No automatic retry.');
  if(!ok) throw Error('Strict output mismatch. No automatic retry.');
  return conversation;
}

try {
  await client.connect(new StdioClientTransport({command:process.execPath,args:[path.join(root,'dist/server.cjs')],env:{PLUGIN_ROOT:root}}));
  const {settings:{model:codex,identityMode,effortMode,invalid}}=await stats('settings');
  print({plugin:client.getServerVersion(),project,model,codex,identityMode,effortMode});
  if(invalid||mode&&(identityMode!=='session'||effortMode!=='auto')) throw Error('The suite requires auto effort and conversation mode.');
  const first=await test('A','xhigh',148,23);
  if(mode) {
    const other=await test('B','max',114,39);
    if(other===first) throw Error('Expected an independent conversation.');
    await test('A-resumed','xhigh',206,31,first);
  }
} finally {await client.close();}
