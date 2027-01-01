import {build} from 'esbuild';
import path from 'node:path';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {describe} from './src/releases.mjs';
import {skillBanner} from './src/skill.mjs';

process.chdir(path.dirname(fileURLToPath(import.meta.url)));
const result = await build({
  entryPoints: ['src/server.mjs'], outfile: 'dist/server.cjs',
  bundle: true, platform: 'node', target: 'node22', format: 'cjs',
  banner: {js:skillBanner(fs.readFileSync('src/delegate-codex/SKILL.md','utf8'))+'\n// AgyDex Sidecar v1'},
  define: {
    AGYDEX_SIDECAR_FILES:JSON.stringify(['launch.cjs','sidecar.json'].map(file=>fs.readFileSync('sidecars/dispatch/'+file,'utf8'))),
    AGYDEX_INITIAL_SKILL:JSON.stringify(fs.readFileSync('skills/delegate-codex/SKILL.md','utf8'))},
  minify: true, legalComments: 'inline', metafile: true,
});
const gateway = await build({
  entryPoints:['src/entry.mjs'],outfile:'dist/entry.cjs',bundle:true,platform:'node',
  target:'node22',format:'cjs',minify:true,legalComments:'inline',metafile:true,
});
const ui = await build({
  entryPoints:['ui/app.mjs','ui/card.mjs'],outdir:'dist',platform:'browser',target:'chrome120',format:'iife',
  bundle:true,write:false,minify:true,legalComments:'inline',metafile:true,
});
const read=file=>fs.readFileSync(file,'utf8');
for(const [name,template,css] of [['app','index','style'],['card','card','card']]){
  const script=ui.outputFiles.find(f=>path.basename(f.path)===name+'.js');
  const html=read('ui/'+template+'.html').replace('/*css*/',()=>read('ui/'+css+'.css')+'\n'+read('ui/task-detail.css'))
    .replace('<!--logo-->',()=>read('assets/logo.svg'))
    .replace('/*app*/',()=>script.text.replace(/<\/script/gi,'<\\/script'));
  fs.writeFileSync('dist/'+name+'.html',html);
}
const licenses = new Map();
for (const input of Object.keys({...result.metafile.inputs,...gateway.metafile.inputs,...ui.metafile.inputs})) {
  if (!input.includes('node_modules/')) continue;
  const [, name] = input.match(/.*node_modules\/((?:@[^/]+\/)?[^/]+)/);
  let dir = input.split('node_modules/' + name + '/')[0] + 'node_modules/' + name;
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const key = pkg.name + ' ' + pkg.version + ' (' + pkg.license + ')';
  if (licenses.has(key)) continue;
  const files = fs.readdirSync(dir).filter(f => /^(licen[cs]e|copying|notice)([.-].*)?$/i.test(f));
  if (!files.length) throw new Error('No license for ' + key);
  licenses.set(key, files.map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n'));
}
fs.writeFileSync('dist/THIRD-PARTY.txt', [...licenses].sort().map(([k,v]) => k + '\n\n' + v).join('\n\n'));
fs.writeFileSync('dist/runtime.json',JSON.stringify(describe(process.cwd()))+'\n');
console.log('Bundled '+licenses.size+' packages for AgyDex');
