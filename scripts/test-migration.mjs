// Run after packaging. Exercises the unchanged v3111 dashboard and gateway
// inside a private home, with two overlapping jobs and a local mock CLI.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {unpack} from '../src/updates.mjs';
import {layout} from '../src/migration.mjs';
import {scheduledIds} from '../src/scheduler.mjs';
import metadata from '../plugin.json' with {type:'json'};

const home=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'agydex-upgrade-')));
const d=layout(home);
const project=path.join(home,'demo'),session=randomUUID();
const old='1.0.2026123111',version=metadata.version;
const sha=b=>createHash('sha256').update(b).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const put=(file,value)=>{
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,JSON.stringify(value));
};
const env={...process.env,USERPROFILE:home,HOME:home,CODEX_HOME:path.join(home,'.codex')};
const clients=[],watchers=[];
async function open(root){
  const client=new Client({name:'migration-test',version:'1'},{capabilities:{extensions:{
    'io.modelcontextprotocol/ui':{mimeTypes:['text/html;profile=mcp-app']},
  }}});
  clients.push(client);
  await client.connect(new StdioClientTransport({command:process.execPath,args:[path.join(root,'dist/entry.cjs')],
    cwd:root,env:{...env,PLUGIN_ROOT:root}}));
  const call=async(name,args={})=>{
    const result=await client.callTool({name,arguments:args},undefined,{timeout:65000});
    assert(!result.isError,result.content?.[0]?.text);
    return result;
  };
  const stats=async view=>(await call('codex_bridge_stats',{view})).structuredContent;
  const run=async(name,gate)=>{
    const prefix=root===d.old?'codex-bridge_bridge':'agydex_agydex';
    const sign=(mode,args)=>{
      const input=JSON.stringify({hookEventName:'PreToolUse',conversationId:session,rootConversationId:session,
        workspacePaths:[project],toolCall:{name:'mcp_'+prefix+'_codex_'+mode,args}});
      const proof=JSON.parse(execFileSync(process.execPath,[path.join(root,'dist/server.cjs'),'hook'],
        {input,env,cwd:home,windowsHide:true}));
      assert(proof.overwrite?.bridge_context);
      return {...args,...proof.overwrite};
    };
    const card=await call('codex_card',sign('card',{title:name,prompt:JSON.stringify({name,gate})}));
    const result=await call('codex_exec',sign('exec',{card:card.structuredContent.card,effort:'xhigh',writes:['output']}));
    assert.equal(result.content[0].text,'answer '+name);
  };
  return {client,call,stats,run};
}
async function waitFor(test){
  for(let i=0;i<250;i++){if(test())return;await sleep(100);}
  throw Error('Timeout. Status '+(fs.existsSync(d.status)?JSON.stringify(read(d.status)):'unavailable'));
}
function snapshot(){
  const items=['settings.json','session-names.json'];
  for(const sub of ['projects','threads','usage'])for(const name of fs.readdirSync(path.join(d.state,sub)))items.push(sub+'/'+name);
  return Object.fromEntries(items.map(file=>[file,sha(fs.readFileSync(path.join(d.state,file)))]));
}

try {
  const template=fs.readFileSync('release/v'+old+'/AgyDex.zip');
  assert.equal(sha(template),'1ca61765aac399c1dabc57b20240e1519cff33cd8f1f71ec5a47d5521c241b08');
  await unpack(template,d.old,undefined,['plugin.json','hooks.json','mcp_config.json','assets/logo.svg',
    'skills/delegate-codex/SKILL.md','scripts/hot-update.ps1','dist/entry.cjs','dist/runtime.json',
    'dist/server.cjs','dist/app.html','dist/card.html','dist/THIRD-PARTY.txt','LICENSE'],'codex-bridge');
  const config=path.join(d.config,'config.json');
  put(config,{plugins:{'codex-bridge':{enabled:true},other:{enabled:false}},userSettings:{test:'keep'}});
  fs.mkdirSync(project);
  for(const id of ['demo','disabled']){
    const dir=id==='demo'?project:home+'/disabled';
    if(id!=='demo')fs.mkdirSync(dir);
    put(path.join(d.config,'projects',id+'.json'),{id,name:id,projectResources:{resources:[{folderUri:pathToFileURL(dir).href}]}});
  }
  put(path.join(d.config,'codex-bridge.json'),{codexPath:process.execPath});
  const fixture=fs.readFileSync(new URL('../test/queue-worker.mjs',import.meta.url),'utf8').replace('Date.now()+10000','Date.now()+90000');
  fs.writeFileSync(path.join(project,'worker.mjs'),fixture);
  fs.writeFileSync(path.join(project,'exec'),"import('./worker.mjs')");
  if(!process.argv.includes('--live')){
    // Replace only the test child's GitHub transport. Both installers, the
    // published launcher and all runtime checks still run unmodified.
    const stub=path.join(home,'releases.mjs');
    fs.writeFileSync(stub,`
      import fs from 'node:fs';
      import {createHash} from 'node:crypto';
      const v=${JSON.stringify(version)},files=new Map(),assets=[];
      for(const name of ['AgyDex.zip','AgyDex.zip.sha256']){
        const b=fs.readFileSync(${JSON.stringify(path.resolve('release/v'+version)+'/')}+name);
        const link='https://github.com/X-INside/AgyDex/releases/download/v'+v+'/'+name;
        assets.push({name,size:b.length,digest:'sha256:'+createHash('sha256').update(b).digest('hex'),browser_download_url:link,state:'uploaded'});
        files.set(link,b);
      }
      globalThis.fetch=async url=>{
        if(url==='https://api.github.com/repos/X-INside/AgyDex/releases/latest')return Response.json({draft:false,prerelease:false,tag_name:'v'+v,assets});
        if(!files.has(url))throw Error('Unexpected request');
        return new Response(files.get(url));
      };
    `);
    env.NODE_OPTIONS='--import='+pathToFileURL(stub).href;
  }
  // Windows hosts watch nested plugin folders and use the plugin as cwd.
  for(const name of ['','dist','skills','skills/delegate-codex','scripts']){
    watchers.push(fs.watch(path.join(d.old,name),()=>{}));
  }
  const first=await open(d.old);
  const settings=(await first.stats('settings')).settings;
  const saved=await first.call('codex_bridge_settings',{...settings,description:'test custom settings',theme:'dark',followTheme:false,maxConcurrent:7});
  assert.equal(saved.structuredContent.settings.maxConcurrent,7);
  const p=(await first.stats('projects')).projects.find(p=>p.id==='demo');
  await first.call('codex_bridge_switch',{id:p.id,revision:p.revision,enabled:true});
  const permissions=await first.stats('projects');
  assert.deepEqual(permissions.projects.map(p=>p.enabled).sort(),[false,true]);
  const check=await first.call('codex_bridge_update',{action:'check'});
  assert.equal(check.structuredContent.latest,version,check.structuredContent.error);
  const one=first.run('one','release');
  await waitFor(()=>fs.existsSync(path.join(project,'one.started')));
  const two=first.run('two','finish');
  await waitFor(()=>scheduledIds(d.state).length===2);
  const update=await first.call('codex_bridge_update',{action:'install',ticket:check._meta.ticket});
  assert.equal(update.structuredContent.installed,true,update.structuredContent.error);
  await waitFor(()=>fs.existsSync(d.status)&&read(d.status).status==='waiting');
  assert(!fs.existsSync(d.target));
  assert(!fs.existsSync(path.join(project,'two.started')));
  fs.writeFileSync(path.join(project,'release.open'),'');
  await one;
  await waitFor(()=>fs.existsSync(path.join(project,'two.started')));
  assert(!fs.existsSync(d.target));
  fs.writeFileSync(path.join(project,'finish.open'),'');
  await two;
  await waitFor(()=>scheduledIds(d.state).length===0);
  const history=await first.stats('history');
  assert.equal(history.rows.length,2);
  await first.call('codex_bridge_alias',{session:history.rows[0].session,alias:'retained',previous:''});
  const before=snapshot();
  await waitFor(()=>read(d.status).status==='complete');
  assert.deepEqual(snapshot(),before);
  if(fs.existsSync(d.old))assert.deepEqual(fs.readdirSync(d.old),[]);
  for(const w of watchers)w.close();
  await first.client.close();
  await waitFor(()=>!fs.existsSync(d.old));
  assert.deepEqual(fs.readdirSync(d.plugins),['agydex']);
  assert.deepEqual(read(config),{plugins:{agydex:{enabled:true},other:{enabled:false}},userSettings:{test:'keep'}});
  assert.deepEqual(Object.keys(read(path.join(d.target,'mcp_config.json')).mcpServers),['agydex']);
  assert.equal(read(path.join(d.target,'plugin.json')).name,'agydex');
  const second=await open(d.target);
  assert.equal(second.client.getServerVersion().name,'agydex');
  assert.equal((await second.stats('settings')).settings.description,'test custom settings');
  assert.equal((await second.stats('settings')).settings.maxConcurrent,7);
  assert.deepEqual(await second.stats('projects'),permissions);
  assert.equal((await second.stats('history')).rows[0].alias,'retained');
  const ui=await second.client.readResource({uri:'ui://agydex/dashboard.html'});
  assert(ui.contents[0].text.includes('checkUpdate'));
  await second.run('third');
  assert.equal(read(path.join(project,'third.started')).thread,read(path.join(project,'one.started')).thread);
  await Promise.all(clients.map(c=>c.close()));
  execFileSync(process.execPath,[path.join(d.target,'dist/server.cjs'),'restore-legacy'],{env,cwd:home,windowsHide:true});
  assert.deepEqual(fs.readdirSync(d.plugins),['codex-bridge']);
  assert.equal(read(config).plugins['codex-bridge'].enabled,true);
  const recovered=await open(d.old);
  assert.equal((await recovered.call('open_codex_bridge')).structuredContent.version,old);
  assert.equal((await recovered.stats('history')).rows.length,3);
  console.log('Verified legacy dashboard → agydex → rollback, active and queued replies, CLI thread reuse, settings, aliases, history and both permission states.');
} finally {
  for(const w of watchers)w.close();
  await Promise.allSettled(clients.map(c=>c.close()));
  fs.rmSync(home,{recursive:true,force:true,maxRetries:5});
}
