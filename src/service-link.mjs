import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import {createInterface} from 'node:readline';
import {policyDir,digest} from './effort.mjs';
import {domain,instance,inspectMail} from './mail.mjs';
import {seal,unseal} from './vault.mjs';
import {uuid} from './quota.mjs';
import {tryLock} from './lock.mjs';
import {releaseLock} from './ledger.mjs';

// One local endpoint per installation, account and verified runtime. Only
// call IDs and public progress cross it. The sealed request and answer
// remain in SQLite even if either end of the pipe disappears.
function endpoint(){
  const version=digest(fs.readFileSync(path.join(__dirname,'runtime.json')));
  const name='agydex-'+digest(domain+version).slice(0,32);
  return process.platform==='win32'?'\\\\.\\pipe\\'+name:path.join(policyDir,name+'.sock');
}
function channel(socket,role,handle){
  const out=role==='host'?'progress':'request';
  const incoming=role==='host'?'request':'progress';
  socket.on('error',()=>socket.destroy());
  const lines=createInterface({input:socket,crlfDelay:Infinity});
  lines.on('error',()=>socket.destroy());
  lines.on('line',line=>{
    try{
      if(line.length>1024*1024)throw Error();
      const data=unseal(policyDir,domain+incoming,Buffer.from(line,'base64'));
      if(!uuid.test(data.id))throw Error();
      handle(data);
    }catch{socket.destroy();}
  });
  return message=>{
    if(socket.destroyed)return;
    try{
      if(socket.writableLength>2048*1024)throw Error();
      socket.write(seal(policyDir,domain+out,message).toString('base64')+'\n');
    }catch{socket.destroy();}
  };
}

export function requestWorker(id,receive,lost){
  const socket=net.createConnection(endpoint());
  const send=channel(socket,'client',data=>{
    if(data.id!==id)return socket.destroy();
    receive(data);
  });
  socket.once('close',lost);
  socket.once('connect',()=>send({id,origin:instance}));
  return {close:()=>socket.destroy(),cancel:()=>send({id,origin:instance,cancel:true})};
}

export function listenForWork(start,cancel){
  const address=endpoint(),clients=new Map(),sockets=new Set();
  fs.mkdirSync(policyDir,{recursive:true,mode:0o700});
  const release=tryLock(path.join(policyDir,digest(address).slice(0,24)+'.service.lock'));
  if(!release)throw Error('后台服务已在运行。');
  if(process.platform!=='win32'&&fs.lstatSync(address,{throwIfNoEntry:false})?.isSocket())fs.unlinkSync(address);
  const server=net.createServer(socket=>{
    sockets.add(socket);
    let key;
    socket.setTimeout(5000,()=>socket.destroy());
    const send=channel(socket,'host',({id,origin,cancel:stop})=>{
      const row=inspectMail(id);
      if(!row||row.origin!==origin||row.result)return socket.destroy();
      if(key){
        if(key===id&&stop&&row.cancel)cancel(id);
        return;
      }
      if(stop||clients.has(id))return socket.destroy();
      key=id;
      socket.setTimeout(0);
      clients.set(id,send);
      start(id);
    });
    socket.once('close',()=>{
      if(clients.get(key)===send)clients.delete(key);
      sockets.delete(socket);
    });
  });
  server.once('close',()=>releaseLock(release));
  server.listen(address);
  return {
    forward:msg=>clients.get(msg.id)?.(msg),
    close(){
      server.close();
      for(const socket of sockets)socket.destroy();
    }
  };
}
