import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomBytes,randomUUID,createHmac} from 'node:crypto';
import {database,transaction,alive} from './ledger.mjs';
import {digest,policyDir as dir} from './effort.mjs';
import {seal,unseal,vaultKey} from './vault.mjs';
import {resolveProject} from './projects.mjs';
import {key} from './policy.mjs';

const day=86400000;
export const instance=randomUUID();
export const domain=digest(JSON.stringify([key(process.env.PLUGIN_ROOT||dir),key(process.env.CODEX_HOME||path.join(os.homedir(),'.codex'))]));
export const store=(fn,read=false)=>transaction(dir,fn,read,1500);
let initialized=false;
export function ready(create=false) {
  if(initialized)return true;
  if(!create&&!fs.existsSync(database(dir)))return false;
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  store(db=>db.exec(`
    CREATE TABLE IF NOT EXISTS mail(
      id TEXT PRIMARY KEY, domain TEXT NOT NULL, binding TEXT NOT NULL,
      recipient TEXT, card TEXT UNIQUE, viewKey TEXT, receipt TEXT UNIQUE,
      request TEXT, rejoined INTEGER DEFAULT 0,
      input BLOB, result BLOB, phase TEXT NOT NULL, cancel INTEGER DEFAULT 0,
      origin TEXT NOT NULL, client INTEGER, worker INTEGER, delivery TEXT NOT NULL,
      sender INTEGER, changed INTEGER NOT NULL, expires INTEGER
    );
    CREATE INDEX IF NOT EXISTS replay ON mail(domain,binding,request);
    CREATE INDEX IF NOT EXISTS expiry ON mail(expires);
    CREATE INDEX IF NOT EXISTS outgoing ON mail(domain,delivery);
    CREATE TABLE IF NOT EXISTS timelines(
      id TEXT PRIMARY KEY REFERENCES mail(id) ON DELETE CASCADE, body BLOB NOT NULL
    );
  `));
  initialized=true;
  return true;
}

export function checkProject(project){
  const current=resolveProject(project.root,{roots:[project.root]}, {projectId:project.id});
  if(!current.enabled||current.id!==project.id||current.revision!==project.revision||current.root!==project.root)
    throw Error('等待期间项目已变更或未开启，未启动任务。');
}
export function prepareCard({id,card,binding,prompt,resultKey}) {
  ready(true);
  const blob=seal(dir,id+':prepared',{prompt,resultKey});
  store(db=>db.prepare(`INSERT INTO mail(id,domain,binding,card,viewKey,input,phase,origin,client,delivery,changed,expires)
    VALUES(?,?,?,?,?,?,'prepared',?,?,'none',?,?)`).run(id,domain,binding,digest(card),digest(resultKey),blob,instance,process.pid,Date.now(),Date.now()+300000));
}
export function restoreCard(card,binding) {
  if(!ready())return;
  const row=store(db=>db.prepare("SELECT id,input FROM mail WHERE domain=? AND binding=? AND card=? AND phase='prepared' AND expires>?")
    .get(domain,binding,digest(card),Date.now()));
  if(row)return {id:row.id,...unseal(dir,row.id+':prepared',row.input)};
}
export function savedReply(id,viewKey) {
  if(!ready())return;
  const row=store(db=>db.prepare('SELECT result FROM mail WHERE id=? AND domain=? AND viewKey=? AND expires>?')
    .get(id,domain,digest(viewKey),Date.now()));
  if(row?.result)return unseal(dir,id+':result',row.result);
}

// submit() records the verified child caller, or the root for a direct call.
// Older requests can already be waiting when the dashboard is hot-updated.
// Never open the encrypted input or result to label a row.
export function queueRecipients(queue) {
  if(!queue?.length||!fs.existsSync(database(dir))) return new Map();
  try {
    return store(db=>{
      const lookup=db.prepare('SELECT recipient FROM mail WHERE id=? AND domain=?');
      const recipients=new Map();
      for(const {id} of queue) {
        const hash=lookup.get(id,domain)?.recipient;
        if(typeof hash==='string'&&/^[a-f0-9]{64}$/.test(hash)) recipients.set(id,hash);
      }
      return recipients;
    },true);
  } catch {return new Map();} // Older schedulers may have no mail table.
}

// Explicit dashboard reads never claim a delivery or change retention. The
// authenticated input is the authority for project identity, not the display
// name in usage history. Only read the result blob for the Result tab.
export function dashboardText(id,field) {
  if(!['instruction','answer','timeline'].includes(field)||!ready()) return;
  const row=store(db=>db.prepare(`SELECT input,expires,CASE WHEN ? THEN result END AS reply,
    CASE WHEN ? THEN (SELECT body FROM timelines WHERE id=mail.id) END AS trace
    FROM mail WHERE id=? AND domain=? AND phase!='prepared'
    AND (expires>? OR (phase IN ('active','waiting') AND expires IS NULL))`)
    .get(Number(field==='answer'),Number(field==='timeline'),id,domain,Date.now()),true);
  if(!row?.input||field==='timeline'&&!row.trace) return;
  const {project,prompt}=unseal(dir,id+':input',row.input);
  if(!project?.enabled) return;
  try {checkProject(project);} catch {return;}
  if(field==='timeline') {
    if(row.expires!=null&&row.expires<=Date.now()) return;
    return {timeline:unseal(dir,id+':timeline',row.trace),expires:row.expires};
  }
  if(field==='answer'&&!row.reply) return;
  const text=field==='instruction'?prompt:unseal(dir,id+':result',row.reply).answer;
  if(typeof text!=='string'||(row.expires!=null&&row.expires<=Date.now())) return;
  return {text,expires:row.expires};
}

export function saveTimeline(id,trace) {
  const blob=seal(dir,id+':timeline',trace);
  // Best effort only. Do not wait behind the scheduler for a UI snapshot.
  transaction(dir,db=>db.prepare(`INSERT OR REPLACE INTO timelines(id,body)
    SELECT id,? FROM mail WHERE id=? AND domain=? AND worker=?`)
    .run(blob,id,domain,process.pid),false,25);
}

// Headless calls have no card ID. Only an unacknowledged, disconnected
// request from the same verified caller can be reattached by exact input.
// Identical concurrent requests on live connections remain independent.
function signature({prompt,effort,model,writes,continuation}){
  return createHmac('sha256',vaultKey(dir)).update(JSON.stringify([prompt,effort,model,writes,continuation])).digest('hex');
}
export function submit(id,input,binding,card) {
  ready(true);
  const blob=seal(dir,id+':input',input);
  const recipient=input.context?.caller||input.context?.session||null;
  const receipt=randomBytes(8).toString('hex');
  const request=!card&&binding?signature(input):null;
  return store(db=>{
    if(card){
      const saved=db.prepare(`UPDATE mail SET input=?,recipient=?,phase='waiting',client=?,origin=?,expires=NULL,
        receipt=?,delivery='connected',changed=? WHERE id=? AND domain=? AND card=? AND binding=? AND phase='prepared' AND expires>?`)
        .run(blob,recipient,process.pid,instance,receipt,Date.now(),id,domain,digest(card),binding,Date.now());
      if(!saved.changes)throw Error('卡片已使用或已过期，未重复执行。');
    }else{
      if(request){
        const rows=db.prepare(`SELECT id,delivery,client,rejoined FROM mail WHERE domain=? AND binding=? AND request=?
          AND delivery NOT IN ('delivered','cancelled') AND (expires IS NULL OR expires>?) ORDER BY changed`)
          .all(domain,binding,request,Date.now());
        for(const row of rows){
          if(row.delivery==='connected'&&alive(row.client)){
            if(row.rejoined)throw Error('原任务正在回传，未重复执行。');
            continue;
          }
          db.prepare("UPDATE mail SET delivery='connected',client=?,origin=?,rejoined=1 WHERE id=?")
            .run(process.pid,instance,row.id);
          return row.id;
        }
      }
      db.prepare(`INSERT INTO mail(id,domain,binding,recipient,input,phase,client,origin,receipt,delivery,changed,request)
        VALUES(?,?,?,?,?,'waiting',?,?,?,'connected',?,?)`)
        .run(id,domain,binding,recipient,blob,process.pid,instance,receipt,Date.now(),request);
    }
    return id;
  });
}
export function cancellations(){
  return store(db=>db.prepare("SELECT id FROM mail WHERE worker=? AND phase='active' AND cancel=1").all(process.pid),true);
}
export function requestCancel(id){
  store(db=>db.prepare("UPDATE mail SET cancel=1,delivery='cancelled' WHERE id=? AND origin=? AND result IS NULL").run(id,instance));
}
export function detach(){
  if(initialized)store(db=>db.prepare("UPDATE mail SET client=NULL,delivery=CASE WHEN sender IS NULL THEN 'pending' ELSE 'uncertain' END WHERE origin=? AND delivery='connected'").run(instance));
}
export function acknowledge(id,attempt=0) {
  if(!initialized)return;
  try{
    store(db=>db.prepare("UPDATE mail SET delivery='delivered' WHERE id=? AND origin=? AND delivery='connected' AND result IS NOT NULL").run(id,instance));
  }catch{
    if(attempt<5)setTimeout(()=>acknowledge(id,attempt+1),100*(attempt+1)).unref();
  }
}

const interrupted='后台执行进程异常退出，无法确认原任务结果。请核对产物，未自动重跑。';
export function claim(id) {
  ready();
  vaultKey(dir);
  const row=store(db=>{
    const item=db.prepare("SELECT * FROM mail WHERE domain=? AND id=? AND phase IN ('waiting','active')").get(domain,id);
    if(!item||alive(item.worker))return;
    const task=db.prepare('SELECT phase,body FROM jobs WHERE id=?').get(id);
    if(task) {
      // A committed PID means stdin may already have been sent. No replay
      // even if the process died between that commit and the first event.
      const launched=db.prepare("SELECT 1 FROM events WHERE id=? AND phase='running'").get(id);
      const prior=task.body&&JSON.parse(task.body);
      if(prior&&alive(prior.owner))return;
      if(launched||task.phase!=='interrupted')item.uncertain=true;
      else db.prepare("DELETE FROM jobs WHERE id=? AND phase='interrupted' AND body IS NULL").run(id);
    }
    db.prepare("UPDATE mail SET worker=?,phase='active',changed=? WHERE id=?").run(process.pid,Date.now(),id);
    return item;
  });
  if(!row)return;
  if(row.uncertain)return {error:interrupted};
  if(row.cancel)return {cancelled:true};
  try {return {input:unseal(dir,id+':input',row.input)};}
  catch {return {error:'任务正文无法验证，未执行。'};}
}

export function complete(id,result) {
  const output=seal(dir,id+':result',result);
  const now=Date.now();
  return store(db=>db.prepare(`UPDATE mail SET phase=?,result=?,changed=?,expires=?,
    delivery=CASE WHEN cancel=1 THEN 'cancelled' ELSE delivery END
    WHERE id=? AND worker=? AND phase='active' AND result IS NULL`)
    .run(result.status,output,now,now+7*day,id,process.pid).changes);
}
// If spawning or initializing the worker repeatedly fails, a waiting
// request can be failed atomically. A worker that already claimed it wins.
export function failStart(id){
  const error='后台执行服务未能启动，未向 Codex CLI 发送任务。';
  const result=seal(dir,id+':result',{status:'failed',answer:error,error});
  const now=Date.now();
  return store(db=>db.prepare(`UPDATE mail SET phase='failed',result=?,changed=?,expires=?
    WHERE id=? AND domain=? AND phase='waiting' AND worker IS NULL AND result IS NULL`)
    .run(result,now,now+7*day,id,domain).changes);
}
export function abandon(id) {
  store(db=>db.prepare("UPDATE mail SET worker=NULL WHERE id=? AND worker=? AND phase='active'").run(id,process.pid));
}
// A damaged record must not stall polling or consume another job's reply.
export function decodeResult(row){
  try{return unseal(dir,row.id+':result',row.result);}
  catch{
    const error='保存的回复无法验证，请核对任务产物。未重新执行。';
    return {answer:error,error,status:'interrupted'};
  }
}
export function inspectMail(id) {
  if(!ready())return;
  const row=store(db=>db.prepare('SELECT id,phase,worker,origin,result,cancel FROM mail WHERE id=? AND domain=?').get(id,domain),true);
  if(!row)return;
  return {...row,result:row.result?decodeResult(row):undefined};
}
export function pendingWork(){
  if(!ready())return [];
  const now=Date.now();
  const {list,expired}=store(db=>({
    list:db.prepare("SELECT id,worker,client,origin,delivery,phase FROM mail WHERE domain=? AND (phase IN ('waiting','active') OR delivery='connected')").all(domain),
    expired:db.prepare('SELECT 1 FROM mail WHERE expires<? LIMIT 1').get(now)
  }),true);
  const dead=list.filter(row=>row.delivery==='connected'&&!alive(row.client));
  if(expired||dead.length)store(db=>{
    if(expired)db.prepare('DELETE FROM mail WHERE expires<?').run(now);
    for(const row of dead)db.prepare("UPDATE mail SET delivery=CASE WHEN sender IS NULL THEN 'pending' ELSE 'uncertain' END,client=NULL WHERE id=? AND origin=? AND delivery='connected'").run(row.id,row.origin);
  });
  return list.filter(r=>['waiting','active'].includes(r.phase)&&!alive(r.worker)&&(!alive(r.client)||r.origin===instance));
}
