import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import path from 'node:path';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import { readSettings,settingsFile } from './settings.mjs';
import { locate, inspectCLI } from './cli.mjs';
import { readConfig, hostScope, directory } from './policy.mjs';
import { LEVELS, level, describeSeries,policyDir } from './effort.mjs';
import {modelId,effortValue} from './options.mjs';
import { resolveProject,offMessage } from './projects.mjs';
import { consumeProof, runHook } from './context.mjs';
import {background,serveJobs} from './executor.mjs';
import {acknowledge} from './mail.mjs';
import {reclaim,attachPending} from './delivery.mjs';
import { recoverScheduler } from './scheduler.mjs';
import { dashboard } from './dashboard.mjs';
import { registerCards,ticket,owner } from './cards.mjs';
import { writesInput } from './resources.mjs';
import { continuationInput } from './threads.mjs';
import { readReceipts } from './receipts.mjs';
import { followSkill } from './skill.mjs';
import { registerSidecar } from './registration.mjs';
import metadata from '../plugin.json' with {type: 'json'};

const server = new McpServer({ name: metadata.name, version: metadata.version });
const connection=new AbortController();
const service=background(connection.signal);
function disconnect() {
  if(connection.signal.aborted) return;
  connection.abort(Error('Antigravity connection closed.'));
}
// PreToolUse supplies project and bridge_context after tool selection.
const hostFields={project:z.string().optional(),bridge_context:z.string().optional()};
const execFields={model:modelId.optional(),effort:effortValue.optional(),writes:writesInput,continuation:continuationInput,...hostFields};
const execInput=z.object({prompt:z.string(),...execFields}).strict();
const cardInput=z.object({card:ticket,...execFields}).strict();
let inline=false,updateToolRegistration;
function execDescription(settings) {
  return inline?'Use the codex_card ticket once, immediately. Results arrive asynchronously.\n'+settings.description:settings.description;
}
function toolSchema({model,effortMode}) {
  const effort=effortMode==='auto'?level:z.enum([...new Set([effortMode,...LEVELS])]).optional()
    .describe('AgyDex will use the fixed effort '+effortMode+'.');
  const task=inline?{card:ticket.describe('One-use card from codex_card.')}:{prompt:z.string()};
  return z.object({...task,model:z.literal(model).optional(),effort,writes:writesInput,continuation:continuationInput}).passthrough();
}

function response(data) {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], structuredContent: data };
}

async function current(args,mode,local=false) {
  const scope=local?{source:'local-check',roots:[directory(args.project)]}:await hostScope(server.server);
  const root=directory(args.project || (scope.roots?.length===1?scope.roots[0]:undefined));
  const proof=consumeProof(root,mode,args);
  if(args.bridge_context!==undefined && !proof) throw Error('无法验证本次调用所属的 Antigravity 项目，请在该项目内重试。');
  const selected=resolveProject(root,scope,proof);
  function authorize() {
    const next=resolveProject(root,scope,proof);
    if(!next.enabled) throw Error(offMessage);
    if(next.id!==selected.id||next.revision!==selected.revision||next.root!==selected.root)
      throw Error('等待期间项目已变更，未启动任务。');
  }
  return {selected,authorize,context:proof?.context??null,
    projectId:proof?.projectId,workspace:proof?.workspace};
}

async function doctor(args,local=false) {
  const settings=readSettings();
  const auto=settings.effortMode==='auto',perCall=auto&&settings.identityMode==='call';
  const report={plugin:metadata.version,model:settings.model,max_concurrent:settings.maxConcurrent,allowed_efforts:auto?LEVELS:[settings.effortMode],
    minimum_effort:auto?(perCall?'xhigh':'max'):settings.effortMode,identity_mode:settings.identityMode,thread_mode:settings.threadMode,
    downgrade_allowed:perCall,identity_source:'unverified',scope:'unavailable',enabled:false,ready:false};
  try {
    if(settings.invalid) throw Error('请检查 AgyDex 调用设置。');
    const {selected,context}=await current(args,'doctor',local);
    Object.assign(report,{project:selected.root,project_name:selected.name,scope:selected.source,
      enabled:selected.enabled,...describeSeries(selected.root,context,policyDir,settings)});
    if(!report.enabled) report.reason=offMessage;
    else {
      const config=readConfig();
      report.cli=inspectCLI(locate(config));
      report.ready=report.cli.login==='logged-in' && report.cli.missing.length===0;
    }
  } catch(error) {report.reason=error.message;}
  return report;
}

server.registerTool('codex_doctor', {
  title: 'Check AgyDex',
  description: 'Check CLI, login, workspace permissions, host session detection and the minimum reasoning effort. No inference.',
  inputSchema: z.object(hostFields).strict(),
  _meta:{ui:{visibility:['app']}},
  annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },
}, async args => response(await doctor(args)));

let advertised=readSettings();
const {cards,cardTool,reader,answerTool}=registerCards(server,current,hostFields,connection.signal);
const execTool=server.registerTool('codex_exec',{
  title:'Codex CLI',
  description:advertised.description,
  inputSchema:toolSchema(advertised),
  annotations:{readOnlyHint:false,destructiveHint:true,idempotentHint:false,openWorldHint:true},
  _meta:{ui:{visibility:['model']}},
},async(raw,extra)=>{
  const signal=AbortSignal.any([connection.signal,extra.signal]);
  signal.throwIfAborted();
  const args=(inline?cardInput:execInput).parse(raw);
  const scope=await current(args,'exec');
  signal.throwIfAborted();
  const {selected,context}=scope;
  if(!selected.enabled)throw Error(offMessage);
  const binding=context?.session?owner(scope):'';
  const receipt=inline?args.card:args.prompt.match(/^\[AGYDEX_RESULT\] ([a-f0-9]{16})$/)?.[1];
  if(receipt){
    const prior=reclaim(binding,receipt);
    if(prior)return {isError:!!prior.error,content:[{type:'text',text:prior.answer}],
      structuredContent:{callId:prior.id,status:prior.status,recovered:true,cliExited:prior.cliExited??true}};
  }
  if(!inline&&args.prompt.trimStart().startsWith('[AGYDEX_RESULT]'))
    throw Error('回复已领取、已过期或不属于当前会话。');
  let callId;
  const run=(prompt,live={callId:randomUUID()})=>{
    callId=live.callId;
    scope.authorize();
    return service.run({project:selected,prompt,effort:args.effort,model:args.model,context,
      writes:args.writes,continuation:args.continuation,signal:extra.signal,live,binding,card:args.card});
  };
  let result;
  try {result=inline?await cards.execute(scope,args.card,signal,run):await run(args.prompt);}
  catch(error) {
    if(!callId) throw error;
    return {isError:true,content:[{type:'text',text:error.message}],
      structuredContent:{callId:error.callId??callId,status:error.status??(signal.aborted?'cancelled':'failed')}};
  }
  // A resolved call carries Codex's reply. Command diagnostics belong to the
  // detail views, and never turn a successful handoff into an MCP error.
  const {answer,cliExited,blocked}=result;
  callId=result.callId??callId;
  return attachPending({content:[{type:'text',text:answer}],
    structuredContent:{callId,cliExited,status:blocked?'blocked':cliExited?'completed':'returned'}},binding);
});

// Negotiate before the first tools/list. Headless clients keep the original
// one-call schema. A long-running inline tool is only rendered on completion.
server.server.oninitialized=()=>{
  if(typeof AGYDEX_SIDECAR_FILES!=='undefined')try{
    registerSidecar(process.env.PLUGIN_ROOT,__dirname,AGYDEX_SIDECAR_FILES);
  }catch{console.error('AgyDex could not install the Sidecar. Using the local worker.');}
  service.begin();
  if(typeof AGYDEX_INITIAL_SKILL==='string') followSkill(process.env.PLUGIN_ROOT,__dirname,AGYDEX_INITIAL_SKILL,connection.signal);
  inline=!!server.server.getClientCapabilities()?.extensions?.['io.modelcontextprotocol/ui'];
  cardTool.enabled=reader.enabled=answerTool.enabled=updateToolRegistration.enabled=inline;
  execTool.inputSchema=toolSchema(advertised);
  execTool.description=execDescription(advertised);
};

async function main() {
  const [op, dir, ...flags] = process.argv.slice(2);
  if(op==='execute-service')return serveJobs();
  if(op==='sidecar'){
    if(!process.send||!process.env.PLUGIN_ROOT)throw Error('需要通过 AgyDex Sidecar 启动服务。');
    process.once('disconnect',disconnect);
    process.once('SIGTERM',disconnect);
    process.once('SIGINT',disconnect);
    background(connection.signal,true).begin();
    return;
  }
  if (op === 'hook') return runHook();
  if(op==='sync-skill'&&typeof AGYDEX_INITIAL_SKILL==='string') {
    followSkill(path.resolve(__dirname,'..'),null,AGYDEX_INITIAL_SKILL,connection.signal);
    connection.abort();
    return;
  }
  if(op==='receipts') {
    if(flags.length>1||flags.length&&flags[0]!=='--follow') throw Error('Usage: receipts <agy-conversation-uuid> [--follow]');
    for await(const record of readReceipts(dir,{follow:flags.length>0})) console.log(JSON.stringify(record));
    return;
  }
  if (op) {
    if(op!=='doctor') throw Error('请在 Antigravity → AgyDex → 设置 → 项目权限 中设置是否允许调用 Codex CLI。');
    const value=await doctor({project:path.resolve(dir||'.')},true);
    console.log(JSON.stringify(value, null, 2));
    return;
  }
  function updateTool(settings) {
    if(settings.revision===advertised.revision) return;
    const schemaChanged=settings.model!==advertised.model||settings.effortMode!==advertised.effortMode;
    // SDK update({paramsSchema}) rebuilds a stripping object and loses PreToolUse fields.
    if(schemaChanged) execTool.inputSchema=toolSchema(settings);
    const description=execDescription(settings);
    if(schemaChanged||execTool.description!==description) execTool.update({description});
    advertised=settings;
  }
  updateToolRegistration=dashboard(server,updateTool,()=>inline?cards:null);
  // The global sidebar and project sessions may use distinct MCP processes.
  fs.watchFile(settingsFile(),{persistent:false,interval:1000},()=>{
    try {updateTool(readSettings());} catch { /* A busy file will be read on the next call. */ }
  });
  server.server.onclose=disconnect;
  try {recoverScheduler();} catch {console.error('AgyDex will recheck the scheduler on the next request.');}
  process.stdin.once('end', disconnect);
  process.stdin.once('close', disconnect);
  process.on('SIGINT', () => { disconnect(); process.stdin.destroy(); });
  process.on('SIGTERM', () => { disconnect(); process.stdin.destroy(); });
  const transport=new StdioServerTransport();
  const send=transport.send.bind(transport);
  transport.send=async message=>{
    await send(message);
    if(connection.signal.aborted)return;
    const data=message.result?.structuredContent;
    const ids=[...(message.result?._meta?.agydexRecovered??[])];
    if(data?.callId&&data.status)ids.push(data.callId);
    for(const id of ids)acknowledge(id);
  };
  await server.connect(transport);
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
