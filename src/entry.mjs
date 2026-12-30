// Keep the host's stdio transport alive for the full conversation. Each
// compatible runtime owns its pending cards, in-flight requests and replies.
import fs from 'node:fs';
import path from 'node:path';
import {Server} from '@modelcontextprotocol/sdk/server/index.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {
  ListToolsRequestSchema,CallToolRequestSchema,ListRootsRequestSchema,
  ListResourcesRequestSchema,ReadResourceRequestSchema,ListResourceTemplatesRequestSchema,
  ToolListChangedNotificationSchema,ResourceListChangedNotificationSchema,
} from '@modelcontextprotocol/sdk/types.js';
import {releases} from './releases.mjs';

const root=path.resolve(__dirname,'..');
const repo=releases(root);
const ui='io.modelcontextprotocol/ui';
const minute=60000;
const timeouts={timeout:15000};

async function connect(spec,host,onChanged) {
  const caps=host?.getClientCapabilities();
  const extensions=host?caps?.extensions:{[ui]:{mimeTypes:['text/html;profile=mcp-app']}};
  const client=new Client({name:'agydex-entry',version:'1'},{
    capabilities:{extensions,roots:caps?.roots},
  });
  if(caps?.roots)client.setRequestHandler(ListRootsRequestSchema,(_,extra)=>
    host.listRoots({},{signal:extra.signal,timeout:5000}));
  const transport=new StdioClientTransport({
    command:process.execPath,args:[path.join(spec.folder,'server.cjs')],
    env:{...process.env,PLUGIN_ROOT:root},stderr:'inherit',
  });
  const backend={...spec,client,users:0,tails:new Set(),closed:false};
  client.onclose=()=>{backend.closed=true;};
  client.setNotificationHandler(ToolListChangedNotificationSchema,()=>onChanged?.(backend,'tools'));
  client.setNotificationHandler(ResourceListChangedNotificationSchema,()=>onChanged?.(backend,'resources'));
  try {
    await client.connect(transport,timeouts);
    const info=client.getServerVersion();
    if(info?.name!=='codex-bridge'||info.version!==spec.version)throw Error('Runtime version mismatch');
    const {tools}=await client.listTools({},timeouts);
    const required=['codex_exec','codex_doctor','open_codex_bridge','codex_bridge_stats',
      'codex_bridge_settings','codex_bridge_alias','codex_bridge_switch'];
    if(extensions?.[ui])required.push('codex_card','codex_card_progress','codex_card_result');
    if(!required.every(name=>tools.some(t=>t.name===name)))throw Error('Incompatible AgyDex tools');
    return backend;
  } catch(error){await client.close();throw error;}
}

async function probe(spec) {
  const {client}=await connect(spec);
  try {
    for(const file of ['task-v1','dashboard']){
      const {contents}=await client.readResource({uri:'ui://codex-bridge/'+file+'.html'},timeouts);
      if(!contents[0]?.text)throw Error('Missing AgyDex resource');
    }
  } finally {await client.close();}
}

async function serve() {
  const host=new Server({name:'codex-bridge',version:repo.base.version},
    {capabilities:{tools:{listChanged:true},resources:{listChanged:true}}});
  const backends=new Map(),cards=new Map(),views=new Map();
  let active,stopping=false,transition=Promise.resolve();
  function notify(g,type) {
    if(g!==active||stopping)return;
    const sent=type==='tools'?host.sendToolListChanged():host.sendResourceListChanged();
    return sent.catch(()=>{});
  }
  async function refresh() {
    if(stopping)throw Error('AgyDex disconnected');
    const {current}=repo.selected();
    if(active?.id===current&&!active.closed)return active;
    let g=backends.get(current);
    if(!g||g.closed){
      g=await connect(repo.load(current),host,notify);
      if(stopping){await g.client.close();throw Error('AgyDex disconnected');}
      backends.set(current,g);
    }
    const changed=!!active;
    active=g;
    if(changed){notify(g,'tools');notify(g,'resources');}
    return g;
  }
  // Serialize only admission, never the delegated task. Concurrent cards
  // keep their original owner even across a second update or rollback.
  function current(){
    transition=transition.then(refresh,refresh);
    return transition;
  }
  function collect(){
    const now=Date.now();
    const pinned=new Set();
    for(const map of [cards,views])for(const [token,binding] of map) {
      if(binding.until<=now&&!binding.running)map.delete(token);
      else pinned.add(binding.g);
    }
    for(const [id,g] of backends){
      // A reply at turn.completed is earlier than actual process exit.
      for(const job of g.tails)if(!fs.existsSync(path.join(repo.state,'queue',job+'.json')))g.tails.delete(job);
      if(g===active||g.users||g.tails.size||pinned.has(g))continue;
      backends.delete(id);
      g.client.close().catch(()=>{});
    }
  }
  const timer=setInterval(collect,15000).unref();
  async function forward(request,extra) {
    const {name,arguments:args}=request.params;
    const exec=name==='codex_exec',view=name==='codex_card_progress'||name==='codex_card_result';
    const binding=exec?cards.get(args?.card):view?views.get(args?.view):undefined;
    const g=binding?.g??await current();
    extra.signal.throwIfAborted();
    if(stopping||g.closed)throw Error('原任务连接已关闭，请核对结果，勿重复执行。');
    g.users++;
    if(exec&&binding)binding.running++;
    try {
      const result=await g.client.callTool(request.params,undefined,{signal:extra.signal,timeout:2147483647});
      const data=result.structuredContent;
      if(name==='codex_card'&&!result.isError){
        const owner={g,running:0,until:Date.now()+5*minute};
        cards.set(data.card,owner);
        views.set(data.view,owner);
      }
      if(exec&&data?.callId){
        if(binding){
          cards.delete(args.card);
          binding.until=Date.now()+10*minute;
        }
        if(data.cliExited===false&&/^[0-9a-f-]{36}$/.test(data.callId))g.tails.add(data.callId);
      }
      if(name==='codex_bridge_stats'){
        result._meta={...result._meta,agydexRuntime:{version:g.version,
          previous:[...backends.values()].filter(b=>b!==g&&!b.closed).map(b=>b.version)}};
      }
      return result;
    } finally {
      g.users--;
      if(exec&&binding)binding.running--;
    }
  }
  host.setRequestHandler(CallToolRequestSchema,forward);
  for(const [schema,method] of [[ListToolsRequestSchema,'listTools'],[ListResourcesRequestSchema,'listResources'],
    [ReadResourceRequestSchema,'readResource'],[ListResourceTemplatesRequestSchema,'listResourceTemplates']]){
    host.setRequestHandler(schema,async({params},{signal})=>{
      const g=await current();
      g.users++;
      try {return await g.client[method](params??{},{signal,...timeouts});}
      finally {g.users--;}
    });
  }
  function shutdown(){
    if(stopping)return;
    stopping=true;
    clearInterval(timer);
    for(const g of backends.values())g.client.close().catch(()=>{});
    process.stdin.destroy();
  }
  host.onclose=shutdown;
  process.stdin.once('close',shutdown);
  process.stdin.once('end',shutdown);
  process.on('SIGINT',shutdown);
  process.on('SIGTERM',shutdown);
  await host.connect(new StdioServerTransport());
}

async function main(){
  const [op,folder,...rest]=process.argv.slice(2);
  if(!op)return serve();
  if(rest.length||!['update','status','rollback'].includes(op)||(op==='update')!==!!folder)
    throw Error('Usage: entry.cjs status | update <trusted unpacked plugin> | rollback');
  if(op!=='status')await repo.change(folder&&path.resolve(folder),probe);
  const {current,previous}=repo.selected();
  const show=id=>{const g=repo.load(id);return {version:g.version,id};};
  console.log(JSON.stringify({active:show(current),previous:previous&&show(previous),entry:repo.base.version}));
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
