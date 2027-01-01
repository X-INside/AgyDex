import {redact} from './redact.mjs';

// Operation labels are fixed strings. Never display a shell fragment, search
// term, inline program, URL, environment value, tool argument or output.
const operations={
  'git status':'检查 Git 状态','git diff':'对比代码差异','git log':'查看提交历史',
  'git show':'查看提交','git add':'暂存变更','git commit':'提交变更','git push':'推送提交',
  'git pull':'拉取更新','git fetch':'获取远端更新','git branch':'查看或管理分支',
  'git ls-files':'列出跟踪文件',git:'运行 Git',
  'npm test':'运行测试','npm run test':'运行测试','npm run build':'构建项目',
  'npm run lint':'检查代码规范','npm install':'安装依赖','npm ci':'安装依赖',
  'npm run package':'打包项目','node --test':'运行测试','python -m pytest':'运行测试',
  'python -m unittest':'运行测试',pytest:'运行测试','cargo test':'运行测试',
  'cargo build':'构建项目','go test':'运行测试','dotnet test':'运行测试',
  'dotnet build':'构建项目','rg --files':'查找文件',rg:'搜索代码',grep:'搜索文本',
  'select-string':'搜索文本',find:'查找文件','get-childitem':'列出文件',ls:'列出文件',
  'get-content':'读取文件',cat:'读取文件',head:'查看文件开头',tail:'查看文件末尾',
  'set-content':'写入文件','add-content':'追加内容','copy-item':'复制文件',
  'move-item':'移动文件','remove-item':'删除文件','test-path':'检查路径',
  'get-process':'查看进程','nvidia-smi':'查看 GPU 状态',ssh:'远程执行',scp:'传输文件',
  latexmk:'编译 LaTeX',pdflatex:'编译 LaTeX',xelatex:'编译 LaTeX',bibtex:'编译参考文献',
  python:'运行 Python',node:'运行 Node.js',npm:'运行 npm',bash:'运行 Bash',pwsh:'运行 PowerShell',
  powershell:'运行 PowerShell',curl:'发送网络请求','invoke-webrequest':'发送网络请求',
};
function fileName(value) {
  if(typeof value!=='string'||value.length>4096||value.includes('://')) return;
  const name=value.split(/[\\/]/).at(-1);
  if(!name||name.length>96||!/^[-\p{L}\p{M}\p{N}_. ()[\]@+]+$/u.test(name)||/^\.+$/.test(name)) return;
  return redact(name);
}
function commandDetail(value) {
  if(typeof value!=='string') return;
  // Strip the CLI's PowerShell / sh wrapper. Only classify the first
  // invocation, even when the script contains multiple shell statements.
  const source=value.slice(0,4096).trim().replace(
    /^(?:"[^"]*?[/\\]|'[^']*?[/\\]|[^\s"']*[/\\]|["'])?(?:powershell|pwsh|bash|sh|zsh|cmd)(?:\.exe)?["']?\s+(?:-(?:noprofile|noninteractive|nologo)\s+)*(?:-command|-l?c|\/c)\s+["']?/i,''
  ).replace(/^(?:&\s+)?\s*/,'');
  const tokens=source.match(/"[^"]*"|'[^']*'|[^\s;|&]+|[;|&]/g);
  if(!tokens?.length) return;
  const unquote=s=>s.replace(/^["']|["']$/g,'');
  const program=unquote(tokens.shift()).split(/[/\\]/).at(-1).toLowerCase().replace(/\.(exe|cmd)$/,'')
    .replace(/^(py|python3(?:\.\d+)?)$/,'python');
  if(program==='git'&&tokens[0]==='-C') tokens.splice(0,2);
  const names=[program,...tokens.slice(0,2).map(t=>t.toLowerCase())];
  while(names.length&&!Object.hasOwn(operations,names.join(' '))) names.pop();
  if(!names.length) return;
  const action=names.join(' ');
  const result={label:operations[action],tool:action};
  // Only recognize a filename in a known positional slot. Do not scan
  // arbitrary arguments for paths (e.g. Python -c or a grep expression).
  const arg=tokens.slice(names.length-1);
  if(['-literalpath','-path','--'].includes(arg[0]?.toLowerCase())) arg.shift();
  if(/^(python|node|node --test|python -m pytest|pytest|cat|head|tail|get-content|set-content|latexmk|pdflatex|xelatex|git diff|git add)$/.test(action)) {
    const candidate=unquote(arg[0]||'');
    const file=!/^[-$]|[=?]/.test(candidate)&&fileName(candidate);
    if(file&&!file.startsWith('-')&&/\.[\p{L}\p{N}]{1,12}$/u.test(file)) result.target=file;
  }
  return result;
}

export function actionDetail(item) {
  if(item.type==='command_execution') return commandDetail(item.command);
  const failed=item.status==='failed';
  if(item.type==='mcp_tool_call') {
    const tool=typeof item.tool==='string'&&/^[\w.-]{1,80}$/.test(item.tool)?redact(item.tool):undefined;
    return {label:'调用工具',target:tool,failed};
  }
  if(item.type!=='file_change') return;
  const changes=Array.isArray(item.changes)?item.changes:[];
  const first=changes[0]?.kind;
  const kind=changes.length<=512&&changes.every(c=>c?.kind===first)?first:null;
  const label=kind==='add'?'新增文件':kind==='delete'?'删除文件':'修改文件';
  const names=changes.slice(0,3).map(c=>fileName(c?.path)).filter(Boolean);
  let target=names.join('、');
  if(changes.length>names.length) target+=(target?' 等 ':'')+changes.length+' 个文件';
  return {label,target,failed};
}
