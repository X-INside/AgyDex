import fs from 'node:fs';
import path from 'node:path';
import {registerAppResource,registerAppTool,RESOURCE_MIME_TYPE} from '@modelcontextprotocol/ext-apps/server';
import {z} from 'zod';
import {history} from './usage.mjs';
import {queryQuota} from './quota.mjs';
import {readConfig,MODEL} from './policy.mjs';
import {locate,inspectCLI} from './cli.mjs';
import {projects,switchProject} from './projects.mjs';
import {defaults,readSettings,saveSettings} from './settings.mjs';
import metadata from '../plugin.json' with {type:'json'};

const uri='ui://codex-bridge/dashboard.html';
const result=structuredContent=>({content:[{type:'text',text:'AgyDex'}],structuredContent});
const annotations={readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false};
export function dashboard(server,updateDescription) {
  const resource={mimeType:RESOURCE_MIME_TYPE,_meta:{ui:{prefersBorder:false}}};
  registerAppResource(server,'AgyDex',uri,resource,async()=>{
    const dir=typeof __dirname==='string'?__dirname:path.resolve('dist');
    return {contents:[{...resource,uri,text:fs.readFileSync(path.join(dir,'app.html'),'utf8')}]};
  });
  registerAppTool(server,'open_codex_bridge',{
    title:'AgyDex',description:'Open the AgyDex usage dashboard and policy view. No model call.',
    inputSchema:{},annotations,
    _meta:{ui:{resourceUri:uri,visibility:['app']},'com.google.antigravity/ui':{entrypoints:[
      {type:'global',title:'AgyDex'},
      {type:'aux_pane',title:'AgyDex',hideFloatingComposer:true},
    ]}},
  },async()=>result({version:metadata.version}));
  let pending;
  registerAppTool(server,'codex_bridge_settings',{
    title:'保存调用设置',description:'Save the dashboard editor values.',
    inputSchema:z.object({description:z.string(),command:z.string(),revision:z.string()}).strict(),
    _meta:{ui:{visibility:['app']}},
    annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false},
  },async args=>{
    try {
      const settings=saveSettings(args);
      updateDescription(settings);
      return result({settings,defaults});
    } catch(e) {
      return result({error:e.code?'无法保存调用设置，请检查文件权限或稍后重试。':e.message});
    }
  });
  registerAppTool(server,'codex_bridge_switch',{
    title:'设置项目的 Codex CLI 开关',
    description:'Dashboard project switch. Only for direct user interaction in the app.',
    inputSchema:z.object({id:z.string().min(1).max(256),revision:z.string().regex(/^[0-9a-f]{64}$/),enabled:z.boolean()}).strict(),
    _meta:{ui:{visibility:['app']}},
    annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true,openWorldHint:false},
  },async args=>result({projects:switchProject(args)}));
  registerAppTool(server,'codex_bridge_stats',{
    title:'AgyDex usage',description:'Read-only data for the AgyDex dashboard.',
    inputSchema:z.object({view:z.enum(['history','account','policy','projects','settings'])}).strict(),
    _meta:{ui:{visibility:['app']}},annotations:{...annotations,openWorldHint:true},
  },async({view})=>{
    if(view==='history') return result(history());
    if(view==='projects') return result({projects:projects()});
    if(view==='settings') return result({settings:readSettings(),defaults});
    let config,cli;
    try {config=readConfig();cli=locate(config);}
    catch {return result({error:config?'cli':'policy'});}
    if(view==='policy') {
      try {
        const {version,login,missing}=inspectCLI(cli);
        return result({version,login,compatible:!missing.length,model:MODEL});
      } catch {return result({error:'cli'});}
    }
    pending??=queryQuota(cli).then(({limits})=>({limits,updated:Date.now()})).finally(()=>{pending=null;});
    return result(await pending);
  });
}
