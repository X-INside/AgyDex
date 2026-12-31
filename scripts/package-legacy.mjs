// The two published updaters verify the exact 3017 launcher, hooks, skill and
// manifest before starting a candidate. Keep that contract in a separate ZIP.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';
import {unpack} from '../src/updates.mjs';

const [install,...files]=process.argv.slice(2);
const archive=fs.readFileSync(install);
process.chdir(fileURLToPath(new URL('../',import.meta.url)));
const hash=b=>createHash('sha256').update(b).digest('hex');
const previous='v1.0.2026123111';
const pinned='1ca61765aac399c1dabc57b20240e1519cff33cd8f1f71ec5a47d5521c241b08';
const cache=path.resolve('release',previous,'AgyDex.zip');
const read=p=>fs.readFileSync(p);
const load=p=>JSON.parse(read(p));
let source;
if(fs.existsSync(cache)&&hash(read(cache))===pinned)source=read(cache);
else {
  const url='https://github.com/X-INside/AgyDex/releases/download/'+previous+'/AgyDex.zip';
  const res=await fetch(url,{signal:AbortSignal.timeout(60000)});
  if(!res.ok)throw Error('Cannot fetch the pinned launcher. Place '+url+' in '+cache);
  source=Buffer.from(await res.arrayBuffer());
}
if(hash(source)!==pinned)throw Error('Legacy template checksum mismatch');
const dir=path.resolve('dist/legacy');
fs.rmSync(dir,{recursive:true,force:true});
await unpack(source,dir,undefined,['plugin.json','mcp_config.json','hooks.json','skills/delegate-codex/SKILL.md',
  'dist/entry.cjs','dist/runtime.json','assets/logo.svg','scripts/hot-update.ps1','LICENSE'],'codex-bridge');
const dest=name=>path.join(dir,name);
const metadata=load(dest('plugin.json'));
metadata.version=load('plugin.json').version;
fs.writeFileSync(dest('plugin.json'),JSON.stringify(metadata,null,2)+'\n');
const spec=load(dest('dist/runtime.json'));
const bundled=['server.cjs','app.html','card.html','THIRD-PARTY.txt'];
for(const file of bundled.slice(1))fs.copyFileSync('dist/'+file,dest('dist/'+file));
await build({
  entryPoints:['scripts/migration-entry.mjs'],outfile:dest('dist/server.cjs'),
  bundle:true,platform:'node',target:'node22',format:'cjs',minify:true,legalComments:'inline',
  define:{INSTALL_BYTES:JSON.stringify(archive.toString('base64')),INSTALL_FILES:JSON.stringify(files),
    INSTALL_HASH:JSON.stringify(hash(archive))},
  plugins:[{name:'legacy-mcp-identity',setup(api){
    api.onLoad({filter:/[/\\]plugin\.json$/},()=>({loader:'json',contents:JSON.stringify(metadata)}));
  }}],
});
spec.version=metadata.version;
spec.hashes=bundled.map(file=>hash(read(dest('dist/'+file))));
fs.writeFileSync(dest('dist/runtime.json'),JSON.stringify(spec)+'\n');
