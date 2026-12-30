import path from 'node:path';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {digest,policyDir} from './effort.mjs';
import {tryLock} from './lock.mjs';
import {redact} from './redact.mjs';

const shortId=z.string().regex(/^[a-f0-9]{16}$/);
const name=z.string().trim().max(60).regex(/^[^\x00-\x1f\x7f]*$/u);
export const aliasInput=z.object({session:shortId,alias:name,previous:name}).strict();
const fileFor=dir=>path.join(dir,'session-names.json');
function aliases(dir) {
  try {
    return z.record(shortId,name).parse(JSON.parse(fs.readFileSync(fileFor(dir),'utf8')));
  } catch(e) {
    if(e.code==='ENOENT') return {};
    throw Error('本机会话别名文件无法读取，请检查 session-names.json。');
  }
}

export function saveAlias(input,dir=policyDir) {
  const {session,alias,previous}=aliasInput.parse(input);
  const file=fileFor(dir),tmp=file+'.'+randomUUID()+'.tmp';
  const release=tryLock(file+'.lock');
  if(!release) throw Error('正在保存其他别名，请稍后重试。');
  try {
    const all=aliases(dir);
    if((all[session]||'')!==previous) throw Error('会话别名已更改，请刷新后重试。');
    if(alias) all[session]=alias;
    else delete all[session];
    fs.writeFileSync(tmp,JSON.stringify(all),{flag:'wx',mode:0o600,flush:true});
    fs.renameSync(tmp,file);
    return alias;
  } finally {
    try {fs.unlinkSync(tmp);} catch {}
    release();
  }
}

const indices=dir=>['antigravity-cli','antigravity'].map(folder=>
  path.resolve(dir,'../..',folder,'conversation_summaries.db'));

// Host titles can arrive or change while a delegated task is running.
export function indexVersion(dir) {
  return indices(dir).flatMap(file=>[file,file+'-wal']).map(file=>{
    try {return fs.statSync(file).mtimeMs;} catch {return 0;}
  }).join('/');
}

function label(value,limit) {
  if(typeof value!=='string') return;
  const safe=redact(value).replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/gu,' ');
  if(!safe.trim()) return;
  const chars=Array.from(safe);
  return chars.length>limit?chars.slice(0,limit-1).join('').trim()+'…':safe.trim();
}

// Match only hashes received through the Antigravity hook. Codex's thread ID
// is unrelated. Look for actual titles in both indices before using a fallback.
export function sessionInfo(sessions,dir) {
  const info=new Map(),opened=[],pending=[];
  if(!sessions.size) return info;
  let names;
  try {names=aliases(dir);} catch {names={};} // A damaged alias must not hide usage.
  for(const hash of sessions) {
    const alias=names[hash.slice(0,16)];
    info.set(hash,alias?{alias}:{});
  }
  try {
    for(const [i,file] of indices(dir).entries()) {
      if(!fs.existsSync(file)) continue;
      try {
        const {DatabaseSync}=process.getBuiltinModule('node:sqlite');
        const db=new DatabaseSync(file,{readOnly:true});
        opened.push(db);
        const cols=new Set(db.prepare('PRAGMA table_info(conversation_summaries)').all().map(c=>c.name));
        const index=i===0?'cli':'desktop';
        const lookup=db.prepare('SELECT substr(title,1,121) AS title'+(cols.has('source')?',source':'')+
          (cols.has('app_data_dir')?',app_data_dir':'')+
          ' FROM conversation_summaries WHERE conversation_id=?');
        const fallback=cols.has('preview')&&db.prepare('SELECT substr(preview,1,61) AS name FROM conversation_summaries WHERE conversation_id=?');
        for(const {conversation_id:id} of db.prepare('SELECT conversation_id FROM conversation_summaries').all()) {
          if(typeof id!=='string') continue;
          const meta=info.get(digest(id.toLowerCase()));
          if(!meta) continue;
          const row=lookup.get(id);
          if(!row) continue;
          // Both databases contain mirrored entries. The index location alone
          // doesn't identify the app that owns the conversation.
          const origin=path.win32.basename(row.app_data_dir||'').toLowerCase();
          if(row.source==='CORTEX_TRAJECTORY_SOURCE_CLI'||origin==='antigravity-cli') meta.source='cli';
          else if(origin==='antigravity') meta.source='desktop';
          else meta.source??=index;
          const title=label(row.title,120);
          if(title&&(!meta.title||meta.source===index)) meta.title=title;
          else if(fallback&&!meta.alias&&!meta.title) pending.push({meta,fallback,id,index});
        }
      } catch { /* Missing SQLite or a different host schema. Try the other index. */ }
    }
    // agy conversations list shows at most 60 characters for untitled chats.
    // This bounded, display-only label never enters a receipt or usage file.
    pending.sort((a,b)=>Number(b.index===b.meta.source)-Number(a.index===a.meta.source));
    for(const {meta,fallback,id} of pending) {
      if(meta.title||meta.displayName) continue;
      try {meta.displayName=label(fallback.get(id)?.name,60);} catch {}
    }
  } finally {
    for(const db of opened) try {db.close();} catch {}
  }
  return info;
}
