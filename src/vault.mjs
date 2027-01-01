import fs from 'node:fs';
import path from 'node:path';
import {randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {transaction} from './ledger.mjs';
import {system32} from './cli.mjs';

// Only the small master key goes through DPAPI. Prompts and replies never
// appear in process arguments, environment variables, or SQLite plaintext.
const keys=new Map();
function protect(input,open=false) {
  if(process.platform!=='win32')return input;
  const operation=open?'Unprotect':'Protect';
  const script='Add-Type -AssemblyName System.Security; $ErrorActionPreference="Stop";'+
    '$b=[Convert]::FromBase64String([Console]::In.ReadToEnd());'+
    '$v=[Security.Cryptography.ProtectedData]::'+operation+'($b,$null,"CurrentUser");'+
    '[Console]::Write([Convert]::ToBase64String($v))';
  const text=execFileSync(path.join(system32,'WindowsPowerShell/v1.0/powershell.exe'),
    ['-NonInteractive','-NoProfile','-Command',script],
    {input:input.toString('base64'),encoding:'utf8',windowsHide:true,timeout:8000,stdio:'pipe'});
  return Buffer.from(text,'base64');
}
export function vaultKey(dir) {
  if(keys.has(dir))return keys.get(dir);
  const file=path.join(dir,'executor.key');
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  let key;
  if(!fs.existsSync(file)){
    const candidate=randomBytes(32),sealed=protect(candidate);
    transaction(dir,db=>{
      if(fs.existsSync(file))return;
      if(db.prepare("SELECT 1 FROM sqlite_master WHERE name='mail'").get()&&db.prepare('SELECT 1 FROM mail LIMIT 1').get())
        throw Error('AgyDex 加密密钥缺失。');
      fs.writeFileSync(file,sealed,{flag:'wx',mode:0o600,flush:true});
      key=candidate;
    },false,1500);
  }
  key??=protect(fs.readFileSync(file),true);
  if(key.length!==32)throw Error('AgyDex 加密密钥不可用。');
  keys.set(dir,key);
  return key;
}
export function seal(dir,label,value) {
  const nonce=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',vaultKey(dir),nonce);
  cipher.setAAD(Buffer.from(label));
  const data=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);
  return Buffer.concat([nonce,cipher.getAuthTag(),data]);
}
export function unseal(dir,label,blob) {
  const data=Buffer.from(blob);
  const decipher=createDecipheriv('aes-256-gcm',vaultKey(dir),data.subarray(0,12));
  decipher.setAuthTag(data.subarray(12,28));
  decipher.setAAD(Buffer.from(label));
  return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)),decipher.final()]).toString('utf8'));
}
