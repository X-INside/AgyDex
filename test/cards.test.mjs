import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {database} from '../src/ledger.mjs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {createCards} from '../src/cards.mjs';
import {hookResult,consumeProof} from '../src/context.mjs';
import {digest} from '../src/effort.mjs';
import {replyStatus} from '../ui/timeline.mjs';

const plugin=fileURLToPath(new URL('../',import.meta.url));
const fixture=fileURLToPath(new URL('./fixture.mjs',import.meta.url));
const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'agydex-cards-')));
test.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:3}));
const scope={selected:{enabled:true,root},projectId:randomUUID(),workspace:digest('root'),
  context:{session:digest('session')}};

test('cards are one-use and require the same verified project, caller and root session',async()=>{
  const cards=createCards(root);
  assert.throws(()=>cards.prepare({...scope,context:null},'hello'),/验证/);
  const {card,view}=cards.prepare(scope,'secret');
  const run=(prompt)=>prompt;
  for(const other of [{projectId:randomUUID()},{workspace:digest('other')},{context:{session:digest('second')}},
    {context:{...scope.context,caller:digest('other')}},{selected:{...scope.selected,root:plugin}}])
    await assert.rejects(cards.execute({...scope,...other},card,null,run),/卡片/);
  assert.equal((await cards.read({view})).status,'prepared');
  assert.equal(await cards.execute(scope,card,null,run),'secret');
  await assert.rejects(cards.execute(scope,card,null,run),/已使用/);
  assert.equal((await cards.read({view})).status,'completed');
  const next=cards.prepare(scope,'other');
  await assert.rejects(cards.execute({...scope,selected:{root,enabled:false}},next.card,null,run),/项目权限/);
  assert.equal((await cards.read(next)).status,'failed');
});

test('reply capabilities are isolated per card, bounded, and never recreated from usage data',async()=>{
  const cards=createCards(root);
  let first,last;
  for(let i=0;i<65;i++) {
    const info=cards.prepare(scope,'private prompt '+i);
    first??=info;
    await cards.execute(scope,info.card,null,async()=>({answer:'answer '+i}));
    last=info;
  }
  assert.throws(()=>cards.result({view:first.view,key:first.resultKey}),/过期/);
  assert.throws(()=>cards.result({view:last.view,key:first.resultKey}),/过期/);
  const query={view:last.view,key:last.resultKey};
  assert.deepEqual(cards.result(query),{answer:'answer 64'});
  assert.throws(()=>createCards(root).result(query),/过期/);
  const huge=cards.prepare(scope,'huge');
  const answer='a'.repeat(8*1024*1024+1);
  assert.equal((await cards.execute(scope,huge.card,null,async()=>({answer}))).answer.length,answer.length);
  assert.throws(()=>cards.result({view:huge.view,key:huge.resultKey}),/过期/);
  assert.deepEqual(cards.result(query),{answer:'answer 64'});
});

test('hook binds the exact task ticket and prompt without storing either',()=>{
  const id=randomUUID();
  for(const [mode,args] of [['card',{title:'事务',prompt:'private prompt'}],['exec',{card:'abcd1234ffff4567',effort:'max',writes:['private.mjs']}]]){
    const event={hookEventName:'PreToolUse',rootConversationId:id,conversationId:id,workspacePaths:[root],
      toolCall:{name:'mcp_agydex_agydex_codex_'+mode,args}};
    const bound=()=>({...args,...hookResult(event,root).overwrite});
    const a=bound();
    assert.doesNotMatch(fs.readFileSync(path.join(root,'pending',a.bridge_context+'.json'),'utf8'),/private|abcd1234/);
    assert.equal(consumeProof(root,mode,{...a,card:'bad'},root),null);
    if(mode==='exec') for(const writes of [undefined,[],['elsewhere']])
      assert.equal(consumeProof(root,mode,{...bound(),writes},root),null);
    assert.equal(consumeProof(root,mode,bound(),root).context.session,digest(id));
  }
});

test('card observation can disconnect without cancelling the task or leaking its answer',async()=>{
  const cards=createCards(root),controller=new AbortController();
  const {view,card}=cards.prepare(scope,'test');
  const read=()=>cards.read({view});
  const since=(await read()).revision;
  const disconnected=cards.read({view,since},controller.signal);
  controller.abort();
  assert.equal((await disconnected).status,'prepared');
  const subscriber=cards.read({view,since});
  const gate=Promise.withResolvers();
  const result=cards.execute(scope,card,null,async()=>gate.promise);
  assert.equal((await subscriber).status,'starting');
  gate.resolve('private final reply');
  assert.equal(await result,'private final reply');
  assert.doesNotMatch(JSON.stringify(await read()),/private/);
});

test('built desktop MCP creates two distinct views, streams progress and returns CLI text on original calls',
  {timeout:18000},async t=>{
    const home=path.join(root,'home'),dir=path.join(home,'.gemini','config');
    const project=path.join(home,'project'),id=randomUUID(),conversation=randomUUID();
    const policy=path.join(dir,'agydex');
    fs.mkdirSync(project,{recursive:true});
    fs.mkdirSync(path.join(dir,'projects'),{recursive:true});
    fs.writeFileSync(path.join(dir,'projects',id+'.json'),JSON.stringify({id,name:'demo',
      projectResources:{resources:[{folderUri:pathToFileURL(project).href}]}}));
    // Use node as the CLI, so "exec" is the fixture entry point. No API calls.
    fs.writeFileSync(path.join(dir,'agydex.json'),JSON.stringify({codexPath:process.execPath}));
    fs.writeFileSync(path.join(project,'exec'),'import('+JSON.stringify(pathToFileURL(fixture).href)+');');
    const env={HOME:home,USERPROFILE:home,CODEX_HOME:path.join(home,'.codex'),PLUGIN_ROOT:plugin};
    const open=async()=>{
      const client=new Client({name:'desktop-test',version:'1'},
        {capabilities:{extensions:{'io.modelcontextprotocol/ui':{mimeTypes:['text/html;profile=mcp-app']}}}});
      await client.connect(new StdioClientTransport({command:process.execPath,
        args:[path.join(plugin,'dist/entry.cjs')],env,cwd:home}));
      t.after(()=>client.close());
      return client;
    };
    const client=await open();
    const call=(name,args,options)=>client.callTool({name,arguments:args},undefined,options);
    const {tools}=await client.listTools();
    const meta=name=>tools.find(t=>t.name===name);
    const panel=['agydex_alias','agydex_settings','agydex_stats','agydex_switch','agydex_update','open_agydex'];
    assert.deepEqual(tools.map(t=>t.name).sort(),[...panel,'codex_card','codex_card_progress',
      'codex_card_result','codex_doctor','codex_exec'].sort());
    for(const name of panel)assert.deepEqual(meta(name)._meta.ui.visibility,['app']);
    assert.ok(meta('codex_exec').inputSchema.required.includes('card'));
    assert.ok(!meta('codex_exec')._meta.ui.resourceUri);
    assert.deepEqual(meta('codex_card_progress')._meta.ui.visibility,['app']);
    assert.deepEqual(meta('codex_card_result')._meta.ui.visibility,['app']);
    assert.ok((await call('agydex_update',{action:'check',url:'https://example.com/'})).isError);
    const stale=await call('agydex_update',{action:'install',ticket:randomUUID()});
    assert.match(stale.structuredContent.error,/重新检查/);
    assert.deepEqual(meta('codex_card')._meta.ui.visibility,['model']);
    const uri=meta('codex_card')._meta.ui.resourceUri;
    const html=(await client.readResource({uri})).contents[0].text;
    assert.match(html,/codex_card_progress/);
    assert.doesNotMatch(html,/agydex_settings/);
    const [p]=(await call('agydex_stats',{view:'projects'})).structuredContent.projects;
    assert.equal((await call('agydex_switch',{id,revision:p.revision,enabled:true})).structuredContent.projects[0].enabled,true);
    const signed=(mode,args)=>{
      const event={hookEventName:'PreToolUse',rootConversationId:conversation,conversationId:conversation,projectId:id,
        workspacePaths:[project],toolCall:{name:'mcp_agydex_agydex_codex_'+mode,args}};
      return {...args,...hookResult(event,policy).overwrite};
    };
    const prepare=async prompt=>{
      const r=await call('codex_card',signed('card',{title:'对比回执',prompt}));
      assert.ok(!r.isError,r.content[0]?.text);
      assert.ok(!JSON.stringify(r).includes(prompt));
      return {...r.structuredContent,resultKey:r._meta.resultKey};
    };
    const progress=async({view},since)=>(await call('codex_card_progress',{view,since})).structuredContent;
    const launch=({card},signal)=>call('codex_exec',signed('exec',{card,effort:'max',writes:[]}),{signal});
    const prompt='  unchanged\n<script>alert("unsafe")</script>\n'+'测'.repeat(4200);
    const a=await prepare('wait'),b=await prepare(prompt);
    assert.notEqual(a.view,b.view);
    const c=new AbortController();
    const reopened=await open();
    const first=launch(a,c.signal).catch(e=>({isError:true,error:e}));
    try{
      let state=await progress(a);
      while(['prepared','starting','running'].includes(state.status)&&state.activity!=='command_execution')
        state=await progress(a,state.revision);
      assert.equal(state.activity,'command_execution',JSON.stringify(state));
      assert.deepEqual(state.plan,{done:1,total:2});
      assert.doesNotMatch(JSON.stringify(state),/private|caller|session|thread|prompt|pid|root/);
      assert.equal((await progress(b)).status,'prepared');
      const second=await launch(b);
      assert.ok(!second.isError,second.content[0]?.text);
      assert.equal(JSON.parse(second.content[0].text).prompt,prompt);
      assert.equal((await progress(b)).status,'completed');
      assert.equal((await progress(a)).status,'running');
      assert.equal((await launch(b)).isError,true);
      const after=(await reopened.callTool({name:'codex_card_progress',arguments:{view:b.view}})).structuredContent;
      assert.equal(after.status,'completed');
      assert.ok(after.timeline.stages.length>0);
      const detail=async(view,callId=b.callId,connection=reopened)=>{
        const response=await connection.callTool({name:'agydex_stats',arguments:{view,callId}});
        assert.ok(!response.isError,JSON.stringify(response.content));
        assert.doesNotMatch(JSON.stringify([response.content,response.structuredContent]),/unsafe|private prompt|resultKey|unique_script/);
        return response._meta?.callDetail;
      };
      const trace=await detail('timeline',a.callId);
      assert.equal(trace.timeline.stages.at(-1).target,'unique_script.py');
      assert.doesNotMatch(JSON.stringify(trace),/private|token/);
      const cardTrace=async()=>reopened.callTool({name:'codex_card_progress',arguments:{view:a.view,timeline:true}});
      assert.deepEqual((await cardTrace())._meta.callDetail,trace);
      assert.doesNotMatch(fs.readFileSync(path.join(policy,'usage',a.callId+'.json'),'utf8'),/unique_script/);
      assert.ok(!fs.readFileSync(database(policy)).includes('unique_script'));
      assert.equal((await detail('timeline')).timeline.stages.at(-1).kind,'finishing');
      const instruction=await detail('instruction');
      assert.equal(instruction?.text,prompt);
      assert.ok(instruction.expires>Date.now());
      assert.deepEqual(Object.keys(instruction).sort(),['expires','text']);
      assert.equal((await detail('answer')).text,second.content[0].text);
      assert.equal(await detail('answer',a.callId),undefined);
      assert.equal((await detail('instruction',a.callId)).text,'wait');
      assert.equal(await detail('instruction',randomUUID()),undefined);
      assert.equal(await detail('progress'),undefined);
      const live=await detail('progress',b.callId,client);
      assert.ok(Array.isArray(live.feed.blocks));
      assert.doesNotMatch(JSON.stringify(live),/unsafe|resultKey|private prompt|instruction|answer/);
      assert.doesNotMatch(JSON.stringify(await call('agydex_stats',{view:'history'})),/unsafe|resultKey|private prompt/);
      const toggle=enabled=>call('agydex_switch',{id,revision:p.revision,enabled});
      await toggle(false);
      assert.equal(await detail('timeline',a.callId),undefined);
      assert.equal((await cardTrace())._meta?.callDetail,undefined);
      assert.equal(await detail('instruction'),undefined);
      assert.equal(await detail('answer'),undefined);
      assert.equal(await detail('progress',b.callId,client),undefined);
      await toggle(true);
      assert.equal((await detail('instruction')).text,prompt);
      const db=new DatabaseSync(database(policy));
      try {
        db.exec('PRAGMA busy_timeout=2500');
        db.prepare('UPDATE mail SET expires=? WHERE id=?').run(Date.now()-1000,b.callId);
        assert.equal(await detail('timeline'),undefined);
        assert.equal(await detail('answer'),undefined);
        assert.equal(await detail('instruction'),undefined);
      } finally {db.close();}
      assert.equal((await call('codex_card_progress',{view:'../bad'})).isError,true);
      assert.equal(fs.readdirSync(path.join(policy,'usage')).filter(n=>n.endsWith('.json')).length,2);
    }finally{c.abort();await first;}
    let last=await progress(a);
    if(last.status==='running') last=await progress(a,last.revision);
    assert.equal(last.status,'cancelled');

    // Block CLI shutdown on a test-owned gate. Both MCP calls must return
    // independently of that gate, and each card must stay live until close.
    for(const prompt of ['early-reply','late-exit']) {
      const job=await prepare(prompt);
      const response=await launch(job);
      assert.ok(!response.isError,response.content[0]?.text);
      const answer=JSON.parse(response.content[0].text);
      const state=await progress(job);
      try {
        assert.equal(answer.prompt,prompt);
        assert.equal(answer.text,'完成 🧪\n第二行');
        assert.ok(answer.args.includes('--json')&&!answer.args.includes('-o'));
        assert.equal(state.status,'running');
        assert.equal(replyStatus(state),'已回传');
        assert.equal(state.activity,'finishing');
        assert.equal(state.replyAt,state.timeline.stages.at(-1).at);
        assert.equal(state.tokens.output,11);
        assert.doesNotMatch(JSON.stringify(state),/private|第二行|early-reply|late-exit/);
        assert.ok((await launch(job)).isError);
      } finally {fs.writeFileSync(path.join(project,prompt+'.release'),'');}
      const done=await progress(job,state.revision);
      assert.equal(done.status,prompt==='early-reply'?'completed':'failed');
      assert.equal(replyStatus(done),prompt==='early-reply'?undefined:'收尾异常');
      assert.equal(done.replyAt,state.replyAt);
      assert.ok(done.end>=done.replyAt);
      const persisted=(await reopened.callTool({name:'codex_card_progress',arguments:{view:job.view}})).structuredContent;
      assert.equal(persisted.replyAt,done.replyAt);
      assert.equal(persisted.status,done.status);
    }

    const job=await prepare('blocked');
    const report=await launch(job);
    assert.ok(!report.isError);
    assert.equal(report.structuredContent.status,'blocked');
    assert.equal(report.structuredContent.cliExited,true);
    assert.match(report.content[0].text,/输入文件缺失/);
    assert.doesNotMatch(report.content[0].text,/hidden-value/);
    const reply=await call('codex_card_result',{view:job.view,key:job.resultKey});
    assert.equal(reply.structuredContent.answer,report.content[0].text);
    assert.equal((await progress(job)).status,'blocked');
    const archived=await reopened.callTool({name:'codex_card_progress',arguments:{view:job.view}});
    assert.equal(archived.structuredContent.status,'blocked');
    assert.doesNotMatch(JSON.stringify(archived),/输入文件缺失|hidden-value/);
    assert.equal(archived.structuredContent.tokens.output,8);
  });
