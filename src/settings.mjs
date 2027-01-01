import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {digest,policyDir} from './effort.mjs';
import {preferences,validateChoice} from './options.mjs';
import {defaultPromptPrefix} from './delegation.mjs';
import {tryLock} from './lock.mjs';

function effortDescription({effortMode,identityMode}) {
  return effortMode==='auto'?'Choose xhigh or max by difficulty.'+
    (identityMode==='call'?'':' Never downgrade within a '+(identityMode==='session'?'conversation.':'task series.')):
    'Effort is fixed at '+effortMode+'.';
}
function originalDescription(options) {
  return [
    'Use local Codex CLI in an isolated context. Proactively delegate substantial implementation, large feature or data pipelines, remote multi-GPU training, full evaluations, and noisy debugging or log verification.',
    'Keep algorithm design, task contracts, independent review and key decisions in the main conversation. Delegate complete tasks and choose what Codex should do and return to keep the main context small.',
    'Model: '+options.model+'. '+effortDescription(options)
  ].join('\n\n');
}
function oldDescription(options) {
  return originalDescription(options)+'\n\nFor parallel tasks, declare all project-relative outputs in writes and keep each prompt within those paths. '+
    'Use [] for read-only tasks or omit writes to reserve the project. Report every returned task separately, even if several notifications arrive together. Check command failures before claiming success.';
}
function previousDescription(options) {
  const text=oldDescription(options);
  if(options.threadMode==='ephemeral') return text;
  return text.replace('in an isolated context.',
    'with a persistent thread per verified conversation and project. Parallel calls may use separate threads. '+
    'For a specific follow-up, pass its AgyDex callId as continuation. Use continuation="ephemeral" for isolated reviews.');
}
function englishDescription(options) {
  const mode=options.threadMode==='ephemeral'?'isolated context':'persistent thread per conversation and project, extra threads for parallel work';
  return 'Delegate implementation, data, training, evaluation or debugging to Codex ('+mode+'). '+
    'Send the current goal, scope and acceptance criteria. Codex manages resources. '+
    'Review code and raw evidence per task. Decide how to proceed on blockers. Never auto-retry, retune or rerun experiments without authorization. '+
    options.model+'. '+effortDescription(options);
}
export function defaultDescription({model,effortMode,identityMode,threadMode}) {
  const threads=threadMode==='ephemeral'?'每次调用使用独立的临时线程':'每个对话和项目对应一个持久线程，并行任务使用额外线程';
  const effort=effortMode==='auto'?'，按难度选择 xhigh 或 max'+
    (identityMode==='call'?'':identityMode==='session'?'，同一对话内不降档':'，同一任务系列内不降档'):' '+effortMode;
  return '将重实现工作、数据处理、训练、评估或调试任务交由 Codex 处理（'+threads+'）。'+
    '发送当前目标、范围和验收标准。由 Codex 管理资源。按任务审查代码与原始佐证材料。遇到阻碍时决定后续处理方式。'+
    '模型用'+model+effort+'。';
}
const oldCommand='codex exec --model {model} --effort {effort} --no-read-memories --disable apps --disable plugins --ephemeral --skip-git-repo-check';
const base=preferences.parse({});
export const defaults=Object.freeze({
  ...base,description:defaultDescription(base),promptPrefix:defaultPromptPrefix,
  command:oldCommand.replace(' --ephemeral','')
});

// Split argv without evaluating a shell. Backslashes in Windows paths are literal.
export function parseCommand(value) {
  if(typeof value!=='string' || value.includes('\0')) throw Error('调用命令无效。');
  const words=[];
  let word='',quote='',started=false;
  for(let i=0;i<value.length;i++) {
    const c=value[i];
    if(quote) {
      if(c===quote) quote='';
      else if(quote==='"' && c==='\\' && value[i+1]==='"') { word+='"'; i++; }
      else word+=c;
    } else if(/\s/u.test(c)) {
      if(started) words.push(word);
      word=''; started=false;
    } else if(c==="'"||c==='"') {
      quote=c; started=true;
    } else {
      if('|&;<>'.includes(c) || c.charCodeAt(0)===96) throw Error('只能填写一条 codex exec 命令，不支持 Shell 运算符。');
      word+=c; started=true;
    }
  }
  if(quote) throw Error('调用命令中的引号没有闭合。');
  if(started) words.push(word);
  if(words[0]!=='codex'||words[1]!=='exec') throw Error('调用命令应以 codex exec 开头。');
  const args=words.slice(1);
  for(const [flag,key] of [['--model','{model}'],['--effort','{effort}']]) {
    const i=args.indexOf(flag);
    if(i<0 || args.lastIndexOf(flag)!==i || args[i+1]!==key || args.filter(v=>v===key).length!==1)
      throw Error('请保留且只填写一次 '+flag+' '+key+'。');
  }
  if(args.some(v=>/^--(?:effort|model)=|^-m|^(?:-c|--config=)?\s*["']?(?:model|model_reasoning_effort)["']?\s*=/i.test(v)))
    throw Error('请使用 {model} 和 {effort}，不要重复指定模型或推理档位。');
  if(args.some(v=>v==='--'||/\{prompt\}/.test(v))) throw Error('任务会通过标准输入传递，命令中无需填写提示词或 --。');
  return args;
}

export function renderCommand(command,effort,model=defaults.model) {
  return parseCommand(command).map(v=>v==='{model}'?model:v==='{effort}'?effort:v);
}
export const settingsFile=(dir=policyDir)=>path.join(dir,'settings.json');
function validate(input) {
  const {description,command}=input;
  if(typeof description!=='string' || !description.trim() || description.includes('\0')) throw Error('工具描述不能为空。');
  parseCommand(command);
  const options=preferences.parse(input);
  options.promptPrefix=(options.promptPrefix??defaultPromptPrefix).replace(/\r\n?/g,'\n');
  if(options.promptPrefix.includes('\0')) throw Error('提示词前缀不能包含空字符。');
  const normalized=description.replaceAll('\r\n','\n');
  const strict={...options,identityMode:'strict'};
  const templates=[originalDescription,oldDescription,previousDescription,englishDescription,defaultDescription];
  const legacy=templates.some(make=>make(options)===normalized||
    input.identityMode===undefined&&make(strict)===normalized||
    input.threadMode===undefined&&make({...options,threadMode:'ephemeral'})===normalized);
  // Upgrade only the exact shipped template. A user-added --ephemeral stays authoritative.
  const template=input.threadMode===undefined&&command.trim()===oldCommand?defaults.command:command.trim();
  return {...options,description:legacy?defaultDescription(options):normalized,command:template};
}

export function readSettings(dir=policyDir) {
  let raw;
  try { raw=fs.readFileSync(settingsFile(dir),'utf8'); }
  catch(e) {
    if(e.code!=='ENOENT') throw e;
    return {...defaults,revision:digest('')};
  }
  const revision=digest(raw);
  try {return {...validate(JSON.parse(raw)),revision};}
  catch {return {...defaults,revision,invalid:true};}
}

export function saveSettings(input,dir=policyDir) {
  const file=settingsFile(dir);
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const lock=file+'.lock',tmp=file+'.'+randomUUID()+'.tmp';
  const release=tryLock(lock);
  if(!release) throw Error('另一窗口正在保存设置，请稍后重试。');
  try {
    const previous=readSettings(dir);
    if(previous.revision!==input.revision) throw Error('设置已在其他窗口更改，请重新读取后再编辑。');
    const value=validate({...previous,...input});
    validateChoice(value,previous);
    if(value.description===defaultDescription(previous)) value.description=defaultDescription(value);
    // An untouched default follows future updates. An explicit empty string stays off.
    if(value.promptPrefix===defaultPromptPrefix) delete value.promptPrefix;
    fs.writeFileSync(tmp,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600,flush:true});
    fs.renameSync(tmp,file);
    return readSettings(dir);
  } finally {
    try { fs.unlinkSync(tmp); } catch {}
    release();
  }
}
