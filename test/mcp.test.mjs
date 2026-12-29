import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL, fileURLToPath} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {ListRootsRequestSchema} from '@modelcontextprotocol/sdk/types.js';

const plugin = fileURLToPath(new URL('../', import.meta.url));
const metadata = JSON.parse(fs.readFileSync(path.join(plugin,'plugin.json'),'utf8'));
const mcp = JSON.parse(fs.readFileSync(path.join(plugin,'mcp_config.json'))).mcpServers.bridge;

test('Antigravity runs codex_exec in the background without the default MCP deadline', () => {
  // Zero restores the host default of 180 seconds. A negative value disables it.
  assert.equal(mcp.timeoutSeconds, -1);
  assert.equal(mcp.tools.codex_exec.background, 'always');
});

test('built plugin negotiates stdio, advertises tools and rejects extra flags, wrong projects and disabled calls', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(),'codex-bridge-home-'));
  const root = path.join(home,'project with spaces');
  fs.mkdirSync(root);
  const registry=path.join(home,'.gemini','config','projects');
  fs.mkdirSync(registry,{recursive:true});
  fs.writeFileSync(path.join(registry,'demo.json'),JSON.stringify({id:'demo',name:'demo',
    projectResources:{resources:[{folderUri:pathToFileURL(root).href}]}}));
  const client = new Client({name:'bridge-test',version:'1.0'},{capabilities:{roots:{listChanged:true}}});
  client.setRequestHandler(ListRootsRequestSchema, async () => ({roots:[{uri:pathToFileURL(root).href}]}));
  const transport = new StdioClientTransport({
    command:process.execPath, args:mcp.args.map(v=>v.replace('$'+'{PLUGIN_ROOT}',plugin)),
    cwd: home,
    env:{USERPROFILE:home,HOME:home,CODEX_HOME:path.join(home,'.codex'),PLUGIN_ROOT:plugin},
  });
  try {
    await client.connect(transport);
    const {tools} = await client.listTools();
    assert.deepEqual(tools.map(t=>t.name).sort(),['codex_bridge_settings','codex_bridge_stats','codex_bridge_switch','codex_doctor','codex_exec','open_codex_bridge']);
    const meta=tools.find(t=>t.name==='open_codex_bridge')._meta;
    assert.equal(meta['com.google.antigravity/ui'].entrypoints[0].type,'global');
    assert.deepEqual(tools.find(t=>t.name==='codex_bridge_stats')._meta.ui.visibility,['app']);
    const {contents}=await client.readResource({uri:meta.ui.resourceUri});
    assert.equal(meta['com.google.antigravity/ui'].entrypoints[0].title,'AgyDex');
    assert.ok(contents[0].text.includes('<h1>AgyDex</h1>'));
    assert.equal(contents[0].mimeType,'text/html;profile=mcp-app');
    assert.ok(contents[0].text.includes('<h3>账号每周额度</h3>'));
    const open=await client.callTool({name:'open_codex_bridge',arguments:{}});
    assert.equal(metadata.displayName,'AgyDex');
    assert.deepEqual(open.structuredContent,{version:metadata.version});
    const stats=await client.callTool({name:'codex_bridge_stats',arguments:{view:'history'}});
    assert.deepEqual(stats.structuredContent,{rows:[],skipped:0});
    assert.deepEqual(tools.filter(t=>t._meta?.ui?.visibility?.[0]!=='app').map(t=>t.name),['codex_exec']);
    const tool=tools.find(t=>t.name==='codex_exec');
    assert.match(tool.description,/remote multi-GPU training/);
    const fetchSettings=async()=>(await client.callTool({name:'codex_bridge_stats',arguments:{view:'settings'}})).structuredContent;
    const save=async args=>(await client.callTool({name:'codex_bridge_settings',arguments:args})).structuredContent;
    const {settings,defaults}=await fetchSettings();
    assert.equal(settings.description,tool.description);
    const next=await save({...settings,description:'任务交给 Codex',command:settings.command+' --color never'});
    assert.equal((await client.listTools()).tools.find(t=>t.name==='codex_exec').description,'任务交给 Codex');
    assert.deepEqual((await fetchSettings()).settings,next.settings);
    assert.match((await save(settings)).error,/重新读取/);
    assert.match((await save({...next.settings,command:'codex exec'})).error,/model/);
    assert.deepEqual((await fetchSettings()).settings,next.settings);
    const reset=await save({...defaults,revision:next.settings.revision});
    assert.equal(reset.settings.command,defaults.command);
    assert.equal((await client.listTools()).tools.find(t=>t.name==='codex_exec').description,tool.description);
    assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(),['effort','model','prompt']);
    assert.deepEqual(tool.inputSchema.properties.effort.enum,['xhigh','max']);
    const run=args=>client.callTool({name:'codex_exec',arguments:{effort:'xhigh',...args}});
    for (const args of [{model:'gpt-6.2-sol'},{effort:'ultra'},{effort:'high'},{effort:'low'},{effort:undefined},{effort:'persistent'},{new_prompt:true},{series_id:'other'},{rootConversationId:'123'}]) {
      const invalid = await run({prompt:'test',...args});
      assert.equal(invalid.isError,true);
      assert.doesNotMatch(invalid.content[0].text,/项目权限/);
    }
    for (const args of [{prompt:'test',project:root,sandbox:'anything'},{prompt:'test',project:home}]) {
      const result = await run(args);
      assert.equal(result.isError,true);
    }
    const denied = await run({prompt:'test'});
    assert.equal(denied.isError,true);
    assert.match(denied.content[0].text,/项目权限/);
    assert.deepEqual(tools.find(t=>t.name==='codex_bridge_switch')._meta.ui.visibility,['app']);
    const list=async()=>(await client.callTool({name:'codex_bridge_stats',arguments:{view:'projects'}})).structuredContent.projects;
    const [project]=await list();
    assert.equal(project.enabled,false);
    const toggle=(enabled,extra={})=>client.callTool({name:'codex_bridge_switch',arguments:{id:project.id,revision:project.revision,enabled,...extra}});
    assert.ok((await toggle(true,{id:'unknown'})).isError);
    assert.ok((await toggle(true,{revision:'0'.repeat(64)})).isError);
    assert.ok((await toggle(true,{root:home})).isError);
    assert.equal((await toggle(true)).structuredContent.projects[0].enabled,true);
    assert.equal((await list())[0].enabled,true);
    assert.equal((await toggle(false)).structuredContent.projects[0].enabled,false);
    assert.equal((await list())[0].enabled,false);
    assert.deepEqual(fs.readdirSync(root),[]);
  } finally {
    await client.close();
    fs.rmSync(home,{recursive:true,force:true});
  }
});
