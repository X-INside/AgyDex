import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {configPath,directory,key,localPluginRoot} from './policy.mjs';
import {digest} from './effort.mjs';
import {userPaths} from './paths.mjs';

const base=path.dirname(configPath);
const fileFor=(dir,id)=>path.join(userPaths(dir).state,'projects',digest(id)+'.json');
const rootsKey=roots=>digest(JSON.stringify(roots.map(key).sort()));
export const offMessage='当前项目未开启 Codex CLI。请在 Antigravity 左栏 → AgyDex → 设置 → 项目权限 中打开该项目。';

// Read only local Antigravity project descriptors. Never accept a path from the settings UI.
export function projects(dir=base) {
  const folder=path.join(dir,'projects');
  let entries;
  try { entries=fs.readdirSync(folder,{withFileTypes:true}); }
  catch(e) { if(e.code==='ENOENT') return []; throw e; }
  const result=[];
  for(const entry of entries) {
    if(!entry.isFile() || !entry.name.endsWith('.json')) continue;
    try {
      const p=JSON.parse(fs.readFileSync(path.join(folder,entry.name),'utf8').replace(/^\uFEFF/,''));
      if(typeof p.id!=='string'|| !p.id || p.id+'.json'!==entry.name || typeof p.name!=='string') continue;
      const resources=p.projectResources?.resources;
      if(!Array.isArray(resources) || !resources.length) continue;
      const roots=resources.map(r=>{
        const url=new URL(r.folderUri||r.gitFolder?.folderUri);
        if(url.protocol!=='file:' || url.host) throw Error();
        return directory(fileURLToPath(url));
      });
      const revision=rootsKey(roots);
      let enabled=false;
      try {
        const s=JSON.parse(fs.readFileSync(fileFor(dir,p.id),'utf8'));
        enabled=s.enabled===true && s.revision===revision;
      } catch { /* Missing or damaged settings never enable a project. */ }
      result.push({id:p.id,name:p.name,roots,revision,enabled});
    } catch { /* Remote, unavailable or unrecognized project. */ }
  }
  return result.sort((a,b)=>a.name.localeCompare(b.name));
}

export function switchProject({id,revision,enabled},dir=base) {
  const p=projects(dir).find(item=>item.id===id && item.revision===revision);
  if(!p || typeof enabled!=='boolean') throw Error('项目已变更，请刷新后重试。');
  const file=fileFor(dir,id);
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  const tmp=file+'.'+randomUUID()+'.tmp';
  fs.writeFileSync(tmp,JSON.stringify({enabled,revision}),{flag:'wx',mode:0o600,flush:true});
  fs.renameSync(tmp,file);
  return projects(dir);
}

export function resolveProject(request,scope,proof,dir=base,plugin=process.env.PLUGIN_ROOT) {
  const root=directory(request || (scope.roots?.length===1 ? scope.roots[0] : undefined));
  const local=localPluginRoot(plugin);
  if(local && key(local)!==key(root)) throw Error('Project does not match this local plugin.');
  if(scope.roots!==null && !scope.roots.some(p=>key(p)===key(root))) throw Error('Project does not match the current Antigravity workspace.');
  if(!proof && scope.roots===null) throw Error('无法确认当前 Antigravity 项目。请在该项目对话内重试并检查插件钩子。');
  const matches=projects(dir).filter(p=>p.roots.some(r=>key(r)===key(root)));
  const exact=matches.filter(p=>proof?.projectId ? p.id===proof.projectId :
    p.revision===(proof?.workspace || (scope.roots && rootsKey(scope.roots))));
  const project=exact.length===1?exact[0]:(!proof?.projectId && matches.length===1?matches[0]:null);
  if(!project) throw Error(matches.length?'多个项目共用当前目录，无法确认项目。':'请先在 Antigravity 的项目中打开此本地文件夹。');
  return {root,id:project.id,revision:project.revision,name:project.name,enabled:project.enabled,source:proof?'antigravity_hook':scope.source};
}
