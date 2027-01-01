import fs from 'node:fs';
import path from 'node:path';
import {registerAppResource,registerAppTool,RESOURCE_MIME_TYPE} from '@modelcontextprotocol/ext-apps/server';
import {z} from 'zod';
import {createHistoryReader} from './usage.mjs';
import {dashboardText,queueRecipients} from './mail.mjs';
import {queuedTasks} from './scheduler.mjs';
import {aliasInput,saveAlias} from './sessions.mjs';
import {queryQuota} from './quota.mjs';
import {readConfig} from './policy.mjs';
import {locate,inspectCLI} from './cli.mjs';
import {projects,switchProject} from './projects.mjs';
import {defaults,defaultDescription,readSettings,saveSettings} from './settings.mjs';
import {preferences,modelOptions} from './options.mjs';
import {githubUpdates} from './updates.mjs';
import {dashboardTools} from './dashboard-tools.mjs';
import metadata from '../plugin.json' with {type:'json'};

const uri='ui://'+metadata.name+'/dashboard.html';
const result=structuredContent=>({content:[{type:'text',text:'AgyDex'}],structuredContent});
const annotations={readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false};
function editor(settings) {
  return {settings,defaults:{...defaults,description:defaultDescription(settings)},models:modelOptions(settings)};
}
export function dashboard(server,updateTool,cardClient) {
  const usage=createHistoryReader();
  const resource={mimeType:RESOURCE_MIME_TYPE,_meta:{ui:{prefersBorder:false}}};
  // Capture the verified runtime's own UI. Some embedded hosts only expose
  // tools/call, so the existing panel can also request it through app-only metadata.
  const dir=typeof __dirname==='string'?__dirname:path.resolve('dist');
  const html=fs.readFileSync(path.join(dir,'app.html'),'utf8');
  registerAppResource(server,'AgyDex',uri,resource,async()=>({contents:[{...resource,uri,text:html}]}));
  registerAppTool(server,dashboardTools.open,{
    title:'AgyDex',description:'Open the AgyDex usage dashboard and policy view. No model call.',
    inputSchema:{},annotations,
    _meta:{ui:{resourceUri:uri,visibility:['app']},'com.google.antigravity/ui':{entrypoints:[
      {type:'global',title:'AgyDex'},
      {type:'aux_pane',title:'AgyDex',hideFloatingComposer:true},
    ]}},
  },async()=>result({version:metadata.version}));
  let pending;
  registerAppTool(server,dashboardTools.settings,{
    title:'保存调用设置',description:'Save the dashboard editor values.',
    inputSchema:preferences.partial().extend({description:z.string(),command:z.string(),revision:z.string()}).strict(),
    _meta:{ui:{visibility:['app']}},
    annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false},
  },async args=>{
    try {
      const settings=saveSettings(args);
      updateTool(settings);
      return result(editor(settings));
    } catch(e) {
      return result({error:e.code?'无法保存调用设置，请检查文件权限或稍后重试。':e.message});
    }
  });
  registerAppTool(server,dashboardTools.switch,{
    title:'设置项目的 Codex CLI 开关',
    description:'Dashboard project switch. Only for direct user interaction in the app.',
    inputSchema:z.object({id:z.string().min(1).max(256),revision:z.string().regex(/^[0-9a-f]{64}$/),enabled:z.boolean()}).strict(),
    _meta:{ui:{visibility:['app']}},
    annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true,openWorldHint:false},
  },async args=>result({projects:switchProject(args)}));
  registerAppTool(server,dashboardTools.alias,{
    title:'本机会话别名',description:'Edit a local display name in AgyDex. An empty name restores the original.',
    inputSchema:aliasInput,_meta:{ui:{visibility:['app']}},
    annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false},
  },async args=>{
    try {
      if(!usage().rows.some(r=>r.session===args.session)) return result({error:'找不到该会话，请刷新记录。'});
      return result({alias:saveAlias(args)});
    } catch(e) {return result({error:e.code?'保存别名失败，请稍后重试。':e.message});}
  });
  registerAppTool(server,dashboardTools.stats,{
    title:'AgyDex usage',description:'Read-only data for the AgyDex dashboard.',
    inputSchema:z.object({view:z.enum(['history','activity','timeline','progress','answer','instruction','account','policy','projects','settings','dashboard']),since:z.string().optional(),callId:z.string().uuid().optional()}).strict(),
    _meta:{ui:{visibility:['app']}},annotations:{...annotations,openWorldHint:true},
  },async({view,since,callId})=>{
    if(view==='dashboard') return {...result({version:metadata.version,...editor(readSettings())}),_meta:{dashboardHtml:html}};
    if(['progress','answer','instruction'].includes(view)) {
      // Private payloads are app-only metadata, never part of the model-visible
      // tool result, history list, usage snapshots or activity polling.
      const cards=cardClient?.();
      if(!cards||!callId) return result({available:false});
      try {
        const data=view==='progress'?cards.dashboardProgress(callId):dashboardText(callId,view);
        if(data) return {...result({available:true}),_meta:{callDetail:data}};
      } catch { /* Expired, damaged and unavailable records do not reveal content. */ }
      return result({available:false});
    }
    if(view==='timeline') {
      const summary=result(callId?usage({callId}):{timeline:null});
      if(callId&&summary.structuredContent.timeline) {
        try {
          const data=dashboardText(callId,'timeline');
          if(data) return {...summary,_meta:{callDetail:data}};
        } catch { /* Legacy and unavailable details fall back to timing only. */ }
      }
      return summary;
    }
    if(view==='history'||view==='activity') {
      // The worker publishes usage before leaving the queue. Read in the
      // opposite order so a task starting mid-poll can overlap, never vanish.
      const activity=view==='activity';
      const queue=activity||since!==undefined?queuedTasks():undefined;
      const snapshot=usage({since,activity,force:!activity&&!since,queue,recipients:queueRecipients(queue)});
      if(!queue) return result({rows:snapshot.rows,skipped:snapshot.skipped});
      return result(snapshot);
    }
    if(view==='projects') return result({projects:projects()});
    if(view==='settings') return result(editor(readSettings()));
    let config,cli;
    try {config=readConfig();cli=locate(config);}
    catch {return result({error:config?'cli':'policy',...(view==='policy'&&config?.codexPath?{source:'policy'}:{})});}
    if(view==='policy') {
      // The resolved path is for the local dashboard only.
      const environment=info=>({...result({...info,source:cli.source}),_meta:{cliPath:cli.prefix[0]||cli.bin}});
      try {
        const {version,login,missing}=inspectCLI(cli);
        return environment({version,login,compatible:!missing.length,model:readSettings().model});
      } catch {return environment({error:'cli'});}
    }
    pending??=queryQuota(cli).then(({limits})=>({limits,updated:Date.now()})).finally(()=>{pending=null;});
    return result(await pending);
  });
  const update=githubUpdates(process.env.PLUGIN_ROOT);
  return registerAppTool(server,dashboardTools.update,{
    title:'AgyDex 插件更新',description:'Check the official GitHub release or confirm a checked update in the dashboard.',
    inputSchema:z.object({action:z.enum(['check','install']),ticket:z.string().uuid().optional()}).strict(),
    _meta:{ui:{visibility:['app']}},
    annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:true},
  },async(args,{signal})=>{
    const {ticket,...status}=await update(args,signal);
    return {...result(status),...(ticket?{_meta:{ticket}}:{})};
  });
}
