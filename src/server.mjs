import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import path from 'node:path';
import fs from 'node:fs';
import { readSettings,settingsFile } from './settings.mjs';
import { locate, inspectCLI } from './cli.mjs';
import { readConfig, hostScope, directory, MODEL } from './policy.mjs';
import { LEVELS, level, describeSeries } from './effort.mjs';
import { resolveProject,offMessage } from './projects.mjs';
import { consumeProof, runHook } from './context.mjs';
import { cancelAll, runTask } from './run.mjs';
import { dashboard } from './dashboard.mjs';
import metadata from '../plugin.json' with {type: 'json'};

const server = new McpServer({ name: metadata.name, version: metadata.version });
// PreToolUse supplies project and bridge_context after tool selection.
const hostFields={project:z.string().optional(),bridge_context:z.string().optional()};
const fields={prompt:z.string(),model:z.literal(MODEL).optional(),effort:level};
const execInput=z.object({...fields,...hostFields}).strict();

function response(data) {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], structuredContent: data };
}

async function current(args,mode,local=false) {
  const scope=local?{source:'local-check',roots:[directory(args.project)]}:await hostScope(server.server);
  const root=directory(args.project || (scope.roots?.length===1?scope.roots[0]:undefined));
  const proof=consumeProof(root,mode,args);
  if(args.bridge_context!==undefined && !proof) throw Error('无法验证本次调用所属的 Antigravity 项目，请在该项目内重试。');
  return {selected:resolveProject(root,scope,proof), context:proof?.context??null};
}

async function doctor(args,local=false) {
  const report={plugin:metadata.version,model:MODEL,allowed_efforts:LEVELS,minimum_effort:'max',
    downgrade_allowed:false,identity_source:'unverified',scope:'unavailable',enabled:false,ready:false};
  try {
    const {selected,context}=await current(args,'doctor',local);
    Object.assign(report,{project:selected.root,project_name:selected.name,scope:selected.source,
      enabled:selected.enabled,...describeSeries(selected.root,context)});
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
  title: 'Check AgyShuttle',
  description: 'Check CLI, login, workspace permissions, host session detection and the minimum reasoning effort. No inference.',
  inputSchema: z.object(hostFields).strict(),
  _meta:{ui:{visibility:['app']}},
  annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },
}, async args => response(await doctor(args)));

const execTool=server.registerTool('codex_exec',{
  title:'Codex CLI',
  description:'Codex CLI',
  inputSchema:z.object(fields).passthrough(),
  annotations:{readOnlyHint:false,destructiveHint:true,idempotentHint:false,openWorldHint:true},
  _meta:{ui:{visibility:['model']}},
},async(raw,extra)=>{
  const args=execInput.parse(raw);
  const {selected,context}=await current(args,'exec');
  if(!selected.enabled) throw Error(offMessage);
  const {prompt,effort,model}=args;
  const {answer}=await runTask({cli:locate(readConfig()),project:selected,prompt,effort,model,context,signal:extra.signal});
  return {content:[{type:'text',text:answer}]};
});

async function main() {
  const [op, dir] = process.argv.slice(2);
  if (op === 'hook') return runHook();
  if (op) {
    if(op!=='doctor') throw Error('请在 Antigravity → AgyShuttle → 项目权限 中设置是否允许调用 Codex CLI。');
    const value=await doctor({project:path.resolve(dir||'.')},true);
    console.log(JSON.stringify(value, null, 2));
    return;
  }
  function updateDescription(settings) {
    if(execTool.description!==settings.description) execTool.update({description:settings.description});
  }
  updateDescription(readSettings());
  dashboard(server,updateDescription);
  // The global sidebar and project sessions may use distinct MCP processes.
  fs.watchFile(settingsFile(),{persistent:false,interval:1000},()=>{
    try {updateDescription(readSettings());} catch { /* A busy file will be read on the next call. */ }
  });
  process.stdin.once('end', cancelAll);
  process.stdin.once('close', cancelAll);
  process.on('SIGINT', () => { cancelAll(); process.stdin.destroy(); });
  process.on('SIGTERM', () => { cancelAll(); process.stdin.destroy(); });
  await server.connect(new StdioServerTransport());
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
