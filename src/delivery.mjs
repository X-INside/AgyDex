import path from 'node:path';
import fs from 'node:fs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {DatabaseSync} from 'node:sqlite';
import {policyDir as dir,digest} from './effort.mjs';
import {alive} from './ledger.mjs';
import {uuid} from './quota.mjs';
import {unseal,vaultKey} from './vault.mjs';
import {store,ready,domain,instance,checkProject,decodeResult} from './mail.mjs';

const exec=promisify(execFile);
// Even installed pre-update hooks bind the actual caller via its full hash.
// Only match that hash against original host identifiers, never a title,
// a recent conversation, a user-supplied ID, or the root of a child call.
export function recipient(hash,base=path.resolve(dir,'../..')) {
  if(!hash)return;
  const match=id=>typeof id==='string'&&uuid.test(id)&&digest(id.toLowerCase())===hash;
  for(const app of ['antigravity','antigravity-cli']){
    const root=path.join(base,app),file=path.join(root,'conversation_summaries.db');
    if(fs.existsSync(file)){
      let db;
      try{
        db=new DatabaseSync(file,{readOnly:true});
        for(const {conversation_id:id} of db.prepare('SELECT conversation_id FROM conversation_summaries').all())
          if(match(id))return id;
      }catch{}finally{db?.close();}
    }
    try{
      const id=fs.readdirSync(path.join(root,'brain')).find(match);
      if(id)return id;
    }catch{}
  }
}

async function agent(command,...args) {
  const exe=process.env.ANTIGRAVITY_AGENTAPI_EXE||(process.platform==='win32'?
    path.resolve(dir,'../../../AppData/Local/Programs/antigravity/resources/bin/language_server.exe'):null);
  if(!exe||!path.isAbsolute(exe)||!process.env.ANTIGRAVITY_LS_ADDRESS)throw Error('host unavailable');
  const {stdout}=await exec(exe,['agentapi',command,...args],{windowsHide:true,timeout:6500,maxBuffer:256*1024});
  if(!stdout.trim())return {};
  try{return JSON.parse(stdout);}catch{return {text:stdout};}
}
const notice=(id,receipt,inline)=>
  'AgyDex 断线任务 '+id+' 已有结果。请立即调用一次 codex_exec 领取，参数为 '+
  JSON.stringify(inline?{card:receipt,effort:'xhigh'}:{prompt:'[AGYDEX_RESULT] '+receipt,effort:'xhigh'})+
  '。只读取原结果，不启动新任务。无需先建卡片，请勿重新委派。';

// Claim before sending. A crash or timeout after the handoff is ambiguous.
// Keep it retrievable but never blindly send a second notification.
let nextCheck=0;
export async function pollOutbox(send=agent){
  if(send===agent&&!process.env.ANTIGRAVITY_LS_ADDRESS)return;
  if(!ready()||Date.now()<nextCheck)return;
  nextCheck=Date.now()+5000;
  const pending=store(db=>db.prepare(`SELECT id,recipient,receipt,card,input FROM mail WHERE domain=? AND
    delivery='pending' AND result IS NOT NULL AND recipient IS NOT NULL AND expires>? ORDER BY changed LIMIT 32`).all(domain,Date.now()),true);
  for(const row of pending){
    try{
      const target=recipient(row.recipient);
      if(!target)continue;
      const input=unseal(dir,row.id+':input',row.input);
      checkProject(input.project);
      const meta=await send('get-conversation-metadata',target);
      if(!meta||meta.error||meta.conversation_id&&meta.conversation_id!==target)continue;
      const info=meta.response?.conversationMetadata?.metadata;
      if(!info&&meta.conversation_id!==target)continue;
      if(info?.rootConversationId&&digest(info.rootConversationId.toLowerCase())!==input.context.session)continue;
      if(info?.projectId&&info.projectId!==input.project.id)continue;
      checkProject(input.project);
      const claimed=store(db=>db.prepare("UPDATE mail SET delivery='sending',sender=? WHERE id=? AND delivery='pending' AND expires>?")
        .run(process.pid,row.id,Date.now()).changes);
      if(!claimed)continue;
      let state='uncertain';
      try {
        const sent=await send('send-message',target,notice(row.id,row.receipt,!!row.card));
        const actual=sent?.response?.sendMessage?.recipientId;
        if(sent?.error)state='pending';
        else if(!actual||actual===target)state='notified';
      } catch(e) {if(['ENOENT','EACCES','EAGAIN'].includes(e.code))state='pending';}
      store(db=>db.prepare("UPDATE mail SET delivery=?,sender=? WHERE id=? AND delivery='sending' AND sender=?")
        .run(state,state==='pending'?null:process.pid,row.id,process.pid));
    }catch{ /* An offline host or a disabled project cannot consume the reply. */ }
  }
}

export function reclaim(binding,receipt) {
  if(!binding||!ready())return;
  vaultKey(dir);
  return store(db=>{
    const row=db.prepare(`SELECT id,result,delivery,sender FROM mail WHERE domain=? AND binding=? AND recipient IS NOT NULL
      AND result IS NOT NULL AND delivery IN ('pending','notified','uncertain','sending') AND expires>?
      AND (? IS NULL OR receipt=?) ORDER BY changed LIMIT 1`).get(domain,binding,Date.now(),receipt??null,receipt??null);
    if(!row||!receipt&&row.delivery==='sending'&&alive(row.sender))return;
    const value=decodeResult(row);
    db.prepare("UPDATE mail SET delivery='connected',client=?,origin=? WHERE id=?").run(process.pid,instance,row.id);
    return {id:row.id,...value};
  });
}

// A verified call is also a return channel on hosts without Agent API.
export function attachPending(response,binding) {
  const ids=[];
  let size=0;
  try{
    while(ids.length<8&&size<512*1024){
      const prior=reclaim(binding);
      if(!prior)break;
      ids.push(prior.id);
      size+=Buffer.byteLength(prior.answer);
      response.content.push({type:'text',text:'AgyDex 断线补发 · '+prior.id+' · '+prior.status+'\n'+prior.answer});
    }
  }catch{/* A temporary read failure must not replace a current tool result. */}
  if(ids.length)response._meta={...response._meta,agydexRecovered:ids};
  return response;
}
