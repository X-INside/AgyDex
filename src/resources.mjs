import fs from 'node:fs';
import path from 'node:path';
import {z} from 'zod';
import {digest} from './effort.mjs';
import {key} from './policy.mjs';

export const writesInput=z.array(z.string().min(1).max(1024)).max(32).optional().describe(
  'All files or directories this task may write, relative to the project. Include generated outputs. '+
  'Disjoint writes can run in parallel. Use [] for read-only tasks and explicitly request no edits in the prompt. '+
  'This declaration only schedules tasks. CLI permissions stay unchanged. Omit for exclusive project writes if uncertain.');

const badPath='写入范围必须是项目内的相对文件或目录，不能包含通配符、上级路径或指向项目外的链接。';
function parts(name) {
  const pieces=name.replaceAll('\\','/').split('/');
  if(!name.trim()||name.startsWith('/')||name.startsWith('\\')||/[:*?"<>|\x00-\x1f]/.test(name)||
    pieces.some(p=>p==='..'||(p!=='.'&&/[. ]$/.test(p))||/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(p)))
    throw Error(badPath);
  return pieces.filter(p=>p&&p!=='.');
}

// Only digests cross process boundaries. A target conflicts with itself or
// a descendant, not with a sibling under a common parent.
export function resources(root,writes) {
  writesInput.parse(writes);
  const targets=new Set(),ancestors=new Set();
  const base=fs.realpathSync.native(root);
  const hash=p=>digest('path:'+key(p));
  const add=target=>{
    targets.add(hash(target));
    let dir=path.dirname(target);
    while(dir!==target) {
      const h=hash(dir);
      if(ancestors.has(h)) break;
      ancestors.add(h);
      target=dir;
      dir=path.dirname(dir);
    }
  };
  for(const name of writes??['.']) {
    const segments=parts(name);
    let current=base;
    // Resolve existing prefixes even when the last component doesn't exist.
    for(let i=0;i<segments.length;i++) {
      current=path.join(current,segments[i]);
      if(!fs.lstatSync(current,{throwIfNoEntry:false})) {
        current=path.join(current,...segments.slice(i+1));
        break;
      }
      try {current=fs.realpathSync.native(current);} catch {throw Error(badPath);}
      const rel=path.relative(base,current);
      if(path.isAbsolute(rel)||rel==='..'||rel.startsWith('..'+path.sep)) throw Error(badPath);
    }
    add(path.join(base,...segments));
    add(current);
    const stat=fs.statSync(current,{bigint:true,throwIfNoEntry:false});
    if(stat?.isFile()&&stat.nlink>1n) targets.add(digest('inode:'+stat.dev+':'+stat.ino));
  }
  if(ancestors.size>512) throw Error('写入范围过于复杂，请指定共同目录或省略 writes。');
  return {targets:[...targets].sort(),ancestors:[...ancestors].sort()};
}

export function intersects(a,b) {
  const targets=a.targets instanceof Set?a.targets:new Set(a.targets);
  const ancestors=a.ancestors instanceof Set?a.ancestors:new Set(a.ancestors);
  return b.targets.some(k=>targets.has(k)||ancestors.has(k))||b.ancestors.some(k=>targets.has(k));
}

// Only validate that project-relative write claims cover the command.
// The CLI owns its sandbox policy, even when no writes are declared.
export function applyScope(args,writes) {
  if(writes===undefined) return args;
  if(args.some(s=>/^(?:-C|-o|--(?:cd|add-dir|output-last-message)(?:=|$))/.test(s)))
    throw Error('自定义命令指定了工作目录、写入范围或额外输出文件，请省略 writes 独占运行。');
  return args;
}
