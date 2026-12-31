// Dashboard updates use only stable releases from this repository. The app
// gets an opaque confirmation ticket, never a choice of URL, file or command.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {pipeline} from 'node:stream/promises';
import {fromBufferPromise} from 'yauzl';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {releases} from './releases.mjs';

const repo='X-INside/AgyDex';
const latest='https://api.github.com/repos/'+repo+'/releases/latest';
const maxBytes=32*1024*1024;
const cdn=new Set(['release-assets.githubusercontent.com','objects.githubusercontent.com']);
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const payload=['plugin.json','mcp_config.json','hooks.json','skills/delegate-codex/SKILL.md',
  'dist/entry.cjs','dist/runtime.json','dist/server.cjs','dist/THIRD-PARTY.txt','dist/app.html','dist/card.html'];

class UpdateError extends Error {}
function requireValid(ok,message='发布包不完整，请在 GitHub 核对发布文件。'){
  if(!ok)throw new UpdateError(message);
}
async function download(request,url,limit,signal,allowCdn=false) {
  const response=await request(url,{signal,redirect:'manual',credentials:'omit',
    headers:{'User-Agent':'AgyDex',Accept:url===latest?'application/json':'application/octet-stream'}});
  if(response.status!==200||Number(response.headers.get('content-length'))>limit){
    await response.body?.cancel();
    if(allowCdn&&[301,302,303,307,308].includes(response.status)){
      const next=new URL(response.headers.get('location'),url);
      requireValid(next.protocol==='https:'&&cdn.has(next.host)&&!next.username&&!next.password,
        '下载地址不属于 GitHub，已停止更新。');
      return download(request,next.href,limit,signal);
    }
    if([403,429].includes(response.status))throw new UpdateError('GitHub 限制了访问，请稍后重试。');
    if(response.status===404&&url===latest)throw new UpdateError('仓库暂时没有可用的正式版。');
    throw new UpdateError(response.status===200?'发布文件过大。':'GitHub 请求失败（HTTP '+response.status+'），请稍后重试。');
  }
  const chunks=[];
  let total=0;
  for await(const chunk of response.body){
    total+=chunk.length;
    requireValid(total<=limit,'发布文件过大。');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function asset(data,name,limit){
  const items=data.assets?.filter(item=>item.name===name&&item.state==='uploaded');
  const item=items?.[0];
  const url='https://github.com/'+repo+'/releases/download/'+data.tag_name+'/'+name;
  requireValid(items?.length===1&&item.browser_download_url===url&&Number.isSafeInteger(item.size)&&
    item.size>0&&item.size<=limit&&/^sha256:[0-9a-f]{64}$/.test(item.digest));
  return {url,size:item.size,hash:item.digest.slice(7)};
}
async function verifiedAsset(request,file,signal){
  const data=await download(request,file.url,file.size,signal,true);
  requireValid(data.length===file.size&&sha256(data)===file.hash,'发布文件 SHA-256 校验失败，请重新检查更新。');
  return data;
}

export async function unpack(bytes,folder,signal,files=payload,prefix='agydex'){
  const zip=await fromBufferPromise(bytes,{strictFileNames:true,validateEntrySizes:true});
  try {
    requireValid(zip.entryCount<=256);
    const allowed=new Map(files.map(name=>[prefix+'/'+name,name]));
    const seen=new Set();
    let size=0;
    for await(const entry of zip.eachEntry()){
      const file=allowed.get(entry.fileName);
      if(!file)continue;
      size+=entry.uncompressedSize;
      requireValid(!seen.has(file)&&entry.uncompressedSize<=maxBytes&&size<=2*maxBytes);
      seen.add(file);
      const dest=path.join(folder,file);
      fs.mkdirSync(path.dirname(dest),{recursive:true,mode:0o700});
      await pipeline(await zip.openReadStreamPromise(entry),fs.createWriteStream(dest,{flags:'wx',mode:0o600}),{signal});
    }
    requireValid(seen.size===files.length);
  } finally {zip.close();}
}

// Match the installed gateway's startup checks without replacing that
// gateway (changing its bytes would itself require a full reinstall).
export async function probe(root,candidate,signal){
  const client=new Client({name:'agydex-update',version:'1'},{capabilities:{extensions:{
    'io.modelcontextprotocol/ui':{mimeTypes:['text/html;profile=mcp-app']},
  }}});
  const opts={signal,timeout:10000};
  try {
    await client.connect(new StdioClientTransport({command:process.execPath,cwd:root,
      args:[path.join(candidate.folder,'server.cjs')],env:{...process.env,PLUGIN_ROOT:root}}),opts);
    const info=client.getServerVersion();
    const {tools}=await client.listTools({},opts);
    const names=['codex_exec','codex_doctor','open_codex_bridge','codex_bridge_stats','codex_bridge_update',
      'codex_bridge_settings','codex_bridge_switch','codex_bridge_alias','codex_card','codex_card_progress','codex_card_result'];
    requireValid(info?.name==='agydex'&&info.version===candidate.version&&names.every(n=>tools.some(t=>t.name===n)),
      '新版工具不兼容，请在任务结束后完整升级。');
    for(const name of ['dashboard','task-v1']){
      const {contents}=await client.readResource({uri:'ui://agydex/'+name+'.html'},opts);
      requireValid(contents[0]?.text,'新版界面资源不可用，已取消更新。');
    }
  } finally {await client.close();}
}

async function activate(root,store,offer,bytes,signal){
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'agydex-release-'));
  try {
    await unpack(bytes,temp,signal);
    requireValid(JSON.parse(fs.readFileSync(path.join(temp,'plugin.json'),'utf8')).version===offer.version,
      '发布标签与插件版本不一致。');
    signal.throwIfAborted();
    // change verifies the gateway ABI and every runtime hash, then holds
    // the same lock as the local updater through probe and pointer swap.
    return await store.change(temp,async candidate=>{
      requireValid(store.selected().current===offer.base,'本机版本已变更，请重新检查。');
      await probe(root,candidate,signal);
      signal.throwIfAborted();
    });
  } catch(error){
    if(error instanceof UpdateError)throw error;
    if(error.message.includes('不兼容'))throw new UpdateError('新版与本机入口不兼容，请在任务结束后完整升级。');
    if(error.message.includes('in progress'))throw new UpdateError('其他窗口正在更新，请稍后重试。');
    throw error;
  } finally {
    try {fs.rmSync(temp,{recursive:true,force:true});} catch { /* The active pointer is authoritative. */ }
  }
}

export function githubUpdates(root,{request=fetch,now=Date.now}={}){
  let pending,busy=false;
  return async function update({action,ticket},cancel){
    if(busy)return {error:'正在检查或安装更新，请稍候。'};
    busy=true;
    const timeout=AbortSignal.timeout(action==='check'?15000:50000);
    const signal=cancel?AbortSignal.any([timeout,cancel]):timeout;
    let failure='无法读取本机版本，请检查插件安装。';
    try {
      requireValid(root&&path.isAbsolute(root),'请通过 Antigravity 中的 AgyDex 入口更新。');
      const store=releases(root);
      const base=store.selected().current;
      const current=store.load(base).version;
      const offer=pending;
      pending=undefined;
      failure='无法连接 GitHub，请检查网络后重试。';
      if(action==='check'){
        const body=await download(request,latest,1024*1024,signal);
        failure='GitHub 发布信息格式异常，请稍后重试。';
        const data=JSON.parse(body);
        requireValid(data.draft===false&&data.prerelease===false&&/^v1\.0\.\d{10}$/.test(data.tag_name),
          '未找到兼容的正式版，请查看 GitHub 发布页。');
        const version=data.tag_name.slice(1);
        // Versions have a fixed-width, zero-padded YYYYMMDDHH suffix.
        if(version<=current)return {current,latest:version};
        const zip=asset(data,'AgyDex-Install.zip',maxBytes);
        const checksum=asset(data,'AgyDex-Install.zip.sha256',512);
        pending={base,version,zip,checksum,ticket:randomUUID(),expires:now()+10*60000};
        return {current,latest:version,size:zip.size,ticket:pending.ticket};
      }
      requireValid(action==='install'&&offer&&ticket===offer.ticket&&now()<offer.expires&&
        offer.base===base&&offer.version>current,'本次确认已失效，请重新检查更新。');
      const checksum=await verifiedAsset(request,offer.checksum,signal);
      requireValid(checksum.toString().trim()===offer.zip.hash+'  AgyDex-Install.zip','发布包与 SHA-256 校验文件不一致。');
      const bytes=await verifiedAsset(request,offer.zip,signal);
      failure='安装或启动验证失败，请检查安装权限和发布包。';
      const installed=await activate(root,store,offer,bytes,signal);
      return {current:installed.version,installed:true};
    } catch(error){
      return {error:signal.aborted?'请求超时或已取消，请重新检查更新。':error instanceof UpdateError?error.message:failure};
    } finally {busy=false;}
  };
}
