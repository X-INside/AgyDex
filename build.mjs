import {build} from 'esbuild';
import path from 'node:path';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';

process.chdir(path.dirname(fileURLToPath(import.meta.url)));
const result = await build({
  entryPoints: ['src/server.mjs'], outfile: 'dist/server.cjs',
  bundle: true, platform: 'node', target: 'node22', format: 'cjs',
  minify: true, legalComments: 'inline', metafile: true,
});
const ui = await build({
  entryPoints:['ui/app.mjs'],platform:'browser',target:'chrome120',format:'iife',
  bundle:true,write:false,minify:true,legalComments:'inline',metafile:true,
});
const read=file=>fs.readFileSync(file,'utf8');
const html=read('ui/index.html').replace('/*css*/',()=>read('ui/style.css'))
  .replace('<!--logo-->',()=>read('assets/logo.svg'))
  .replace('/*app*/',()=>ui.outputFiles[0].text.replace(/<\/script/gi,'<\\/script'));
fs.writeFileSync('dist/app.html',html);
const licenses = new Map();
for (const input of Object.keys({...result.metafile.inputs,...ui.metafile.inputs})) {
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
console.log('Bundled ' + licenses.size + ' packages in dist/server.cjs');
