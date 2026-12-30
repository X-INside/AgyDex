import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// Use the packager's local hour. Rebuilding or testing the same release
// must not silently give it a new version.
export function hourVersion(now) {
  const pad=value=>String(value).padStart(2,'0');
  return '1.0.'+now.getFullYear()+pad(now.getMonth()+1)+pad(now.getDate())+pad(now.getHours());
}

export function stampVersion(root,now=new Date()) {
  const version=hourVersion(now);
  const changes=['plugin.json','package.json','package-lock.json'].map(name=>{
    const file=path.join(root,name);
    const before=fs.readFileSync(file,'utf8');
    const data=JSON.parse(before);
    if(data.name!==(name==='plugin.json'?'codex-bridge':'agydex')) throw Error('Unexpected name in '+name);
    // Only the root package in the lockfile belongs to AgyDex.
    if(name==='package-lock.json') data.packages[''].version=version;
    data.version=version;
    const after=JSON.stringify(data,null,2)+'\n';
    return {file,before,after};
  });
  for(const {file,before,after} of changes) if(before!==after) fs.writeFileSync(file,after);
  return version;
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  console.log('AgyDex v'+stampVersion(fileURLToPath(new URL('../',import.meta.url))));
}
