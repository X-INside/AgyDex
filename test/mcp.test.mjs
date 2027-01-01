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
const mcp = JSON.parse(fs.readFileSync(path.join(plugin,'mcp_config.json'))).mcpServers.agydex;

test('Antigravity runs codex_exec in the background without the default MCP deadline', () => {
  // Zero restores the host default of 180 seconds. A negative value disables it.
  assert.equal(mcp.timeoutSeconds, -1);
  assert.equal(mcp.tools.codex_exec.background, 'always');
});

test('built plugin negotiates stdio, advertises tools and rejects extra flags, wrong projects and disabled calls', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(),'agydex-home-'));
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
    assert.deepEqual(tools.map(t=>t.name).sort(),['agydex_alias','agydex_settings','agydex_stats','agydex_switch','codex_doctor','codex_exec','open_agydex']);
    const meta=tools.find(t=>t.name==='open_agydex')._meta;
    assert.equal(meta['com.google.antigravity/ui'].entrypoints[0].type,'global');
    assert.deepEqual(tools.find(t=>t.name==='agydex_stats')._meta.ui.visibility,['app']);
    const {contents}=await client.readResource({uri:meta.ui.resourceUri});
    assert.equal(meta['com.google.antigravity/ui'].entrypoints[0].title,'AgyDex');
    assert.ok(contents[0].text.includes('<h1>AgyDex</h1>'));
    assert.equal(contents[0].mimeType,'text/html;profile=mcp-app');
    assert.ok(contents[0].text.includes('<h3>账号每周额度</h3>'));
    const panel=await client.callTool({name:'agydex_stats',arguments:{view:'dashboard'}});
    assert.equal(panel.structuredContent.version,metadata.version);
    assert.equal(panel._meta.dashboardHtml,contents[0].text);
    assert.ok(!JSON.stringify(panel.structuredContent).includes('<!doctype html>'));
    assert.ok((await client.callTool({name:'agydex_stats',arguments:{view:'dashboard',url:'https://example.com'}})).isError);
    const open=await client.callTool({name:'open_agydex',arguments:{}});
    assert.equal(metadata.displayName,'AgyDex');
    assert.deepEqual(open.structuredContent,{version:metadata.version});
    const stats=await client.callTool({name:'agydex_stats',arguments:{view:'history'}});
    assert.deepEqual(stats.structuredContent,{rows:[],skipped:0});
    const rename=async(session,alias,previous='')=>client.callTool({name:'agydex_alias',arguments:{session,alias,previous}});
    assert.ok((await rename('../bad','bad')).isError);
    assert.match((await rename('a'.repeat(16),'hello')).structuredContent.error,/找不到/);
    const usage=path.join(home,'.gemini/config/agydex/usage');
    fs.mkdirSync(usage,{recursive:true});
    fs.writeFileSync(path.join(usage,'00000000-1111-2222-3333-444444444444.json'),JSON.stringify({
      session:'a'.repeat(64),project:'sample',start:20,end:30,mode:'exec',effort:'max',requested:'max',
      reason:'max_locked',status:'completed',thread:null,tokens:null,commands:0,
      timeline:{omitted:0,stages:[{kind:'working',at:20,end:30}]}}));
    const read=async(view,since)=>(await client.callTool({name:'agydex_stats',arguments:{view,since}})).structuredContent;
    const snap=await read('history','');
    assert.equal(snap.rows.length,1);
    assert.ok(snap.rows[0].hasTimeline&&!snap.rows[0].timeline);
    const trace=await client.callTool({name:'agydex_stats',arguments:{view:'timeline',callId:snap.rows[0].id}});
    assert.deepEqual(trace.structuredContent.timeline.stages,[{kind:'working',at:20,end:30}]);
    assert.ok((await client.callTool({name:'agydex_stats',arguments:{view:'timeline',callId:'../test'}})).isError);
    const session=snap.rows[0].session;
    assert.equal((await rename(session,'我的会话')).structuredContent.alias,'我的会话');
    const delta=await read('activity',snap.stamp);
    assert.equal(delta.changes[0].alias,'我的会话');
    assert.match((await rename(session,'conflict')).structuredContent.error,/已更改/);
    assert.equal((await rename(session,'','我的会话')).structuredContent.alias,'');
    assert.ok(!(await read('history','')).rows[0].alias);
    assert.deepEqual(tools.filter(t=>t._meta?.ui?.visibility?.[0]!=='app').map(t=>t.name),['codex_exec']);
    const tool=tools.find(t=>t.name==='codex_exec');
    assert.match(tool.description,/由 Codex 管理资源/);
    assert.match(tool.description,/遇到阻碍时决定后续处理方式/);
    assert.ok(tool.description.length<500);
    const fetchSettings=async()=>(await client.callTool({name:'agydex_stats',arguments:{view:'settings'}})).structuredContent;
    const save=async args=>(await client.callTool({name:'agydex_settings',arguments:args})).structuredContent;
    const {settings,defaults,models}=await fetchSettings();
    assert.equal(settings.identityMode,'session');
    assert.equal(defaults.identityMode,'session');
    assert.equal(settings.idleMinutes,3);
    assert.equal(settings.longMinutes,15);
    assert.equal(settings.maxConcurrent,3);
    assert.equal(settings.prefixMode,'thread');
    assert.match(settings.promptPrefix,/客观汇报结果。除非用户明确要求，否则不提供建议。决策留给主会话/);
    assert.match(settings.promptPrefix,/自行安排资源，除非主会话指定。\n遇到小问题自行修复/);
    assert.match(settings.promptPrefix,/\[AGYDEX_BLOCKED\]/);
    assert.equal(settings.promptPrefix,defaults.promptPrefix);
    assert.match((await save({...settings,promptPrefix:'bad\0input'})).error,/空字符/);
    assert.ok((await client.callTool({name:'agydex_settings',arguments:{...settings,prefixMode:'invalid'}})).isError);
    for(const maxConcurrent of [0,1.5,17,'3']) {
      assert.ok((await client.callTool({name:'agydex_settings',arguments:{...settings,maxConcurrent}})).isError);
    }
    assert.ok((await client.callTool({name:'agydex_settings',arguments:{...settings,idleMinutes:-1}})).isError);
    assert.equal(settings.description,tool.description);
    assert.ok(models.some(m=>m.model===settings.model&&m.levels.includes('max')));
    const selected=models.find(m=>m.model!==settings.model);
    const policy=await save({...settings,model:selected.model,effortMode:'high',identityMode:'session',followTheme:false,theme:'dark',longMinutes:30,idleMinutes:0,maxConcurrent:5});
    assert.equal((await fetchSettings()).settings.maxConcurrent,5);
    const updated=(await client.listTools()).tools.find(t=>t.name==='codex_exec');
    assert.equal(updated.inputSchema.properties.model.const,selected.model);
    assert.ok(!updated.inputSchema.required.includes('effort'));
    assert.ok(updated.description.endsWith('模型用'+selected.model+' high。'));
    const check=(await client.callTool({name:'codex_doctor',arguments:{}})).structuredContent;
    assert.equal(check.model,selected.model);
    assert.equal(check.max_concurrent,5);
    assert.deepEqual(check.allowed_efforts,['high']);
    assert.equal(check.minimum_effort,'high');
    const partial=await save({revision:policy.settings.revision,description:'Keep me',command:settings.command});
    assert.equal(partial.settings.model,selected.model);
    assert.equal(partial.settings.theme,'dark');
    assert.equal(partial.settings.followTheme,false);
    assert.equal(partial.settings.idleMinutes,0);
    assert.equal(partial.settings.longMinutes,30);
    const invalidModel=await save({...partial.settings,model:'unknown'});
    assert.match(invalidModel.error,/模型列表/);
    const restored=await save({...defaults,revision:partial.settings.revision});
    assert.equal(restored.settings.model,defaults.model);
    const refreshed=(await client.listTools()).tools.find(t=>t.name==='codex_exec');
    assert.deepEqual(refreshed.inputSchema,tool.inputSchema);
    const promptPrefix='自定义前缀，仅供子任务读取';
    const edited=await save({...restored.settings,description:'任务交给 Codex',command:settings.command+' --color never',promptPrefix,prefixMode:'always'});
    const {revision,description,command}=edited.settings;
    const next=await save({revision,description,command,identityMode:'strict'});
    assert.equal(next.settings.promptPrefix,promptPrefix);
    assert.equal(next.settings.prefixMode,'always');
    assert.ok(!JSON.stringify(await client.listTools()).includes(promptPrefix));
    assert.equal((await client.listTools()).tools.find(t=>t.name==='codex_exec').description,'任务交给 Codex');
    assert.deepEqual((await fetchSettings()).settings,next.settings);
    assert.match((await save(settings)).error,/重新读取/);
    assert.match((await save({...next.settings,command:'codex exec'})).error,/model/);
    assert.deepEqual((await fetchSettings()).settings,next.settings);
    const reset=await save({...defaults,revision:next.settings.revision});
    assert.equal(reset.settings.command,defaults.command);
    assert.equal((await client.listTools()).tools.find(t=>t.name==='codex_exec').description,tool.description);
    assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(),['continuation','effort','model','prompt','writes']);
    assert.equal(settings.threadMode,'pool');
    assert.match(tool.inputSchema.properties.continuation.description,/callId/);
    assert.match(tool.inputSchema.properties.writes.description,/read-only/);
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
    assert.deepEqual(tools.find(t=>t.name==='agydex_switch')._meta.ui.visibility,['app']);
    const list=async()=>(await client.callTool({name:'agydex_stats',arguments:{view:'projects'}})).structuredContent.projects;
    const [project]=await list();
    assert.equal(project.enabled,false);
    const toggle=(enabled,extra={})=>client.callTool({name:'agydex_switch',arguments:{id:project.id,revision:project.revision,enabled,...extra}});
    assert.ok((await toggle(true,{id:'unknown'})).isError);
    assert.ok((await toggle(true,{revision:'0'.repeat(64)})).isError);
    assert.ok((await toggle(true,{root:home})).isError);
    assert.equal((await toggle(true)).structuredContent.projects[0].enabled,true);
    assert.equal((await list())[0].enabled,true);
    assert.equal((await toggle(false)).structuredContent.projects[0].enabled,false);
    assert.equal((await list())[0].enabled,false);
    assert.deepEqual(fs.readdirSync(root),[]);
    // A valid executable can still fail the Codex version probe. Keep its
    // location available to the dashboard without adding it to history.
    const config=path.join(home,'.gemini/config/agydex.json');
    fs.writeFileSync(config,JSON.stringify({codexPath:process.execPath}));
    const environment=await client.callTool({name:'agydex_stats',arguments:{view:'policy'}});
    assert.equal(environment.structuredContent.source,'policy');
    assert.equal(environment.structuredContent.error,'cli');
    assert.equal(environment._meta.cliPath,process.execPath);
    assert.equal(environment.structuredContent.cliPath,undefined);
    const calls=await client.callTool({name:'agydex_stats',arguments:{view:'history'}});
    assert.equal(calls._meta?.cliPath,undefined);
    fs.writeFileSync(config,JSON.stringify({codexPath:path.join(root,'missing.exe')}));
    assert.deepEqual(await read('policy'),{error:'cli',source:'policy'});
  } finally {
    await client.close();
    fs.rmSync(home,{recursive:true,force:true});
  }
});
