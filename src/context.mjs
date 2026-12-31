import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {directory,key,MODEL} from './policy.mjs';
import {digest,policyDir} from './effort.mjs';

const ttl = 5 * 60 * 1000;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const hashed = z.string().regex(/^[a-f0-9]{64}$/);
const receipt = z.object({session:hashed.optional(), caller:hashed.optional(), declaration:hashed.optional(), binding:hashed,
  routing:hashed.optional(),workspace:hashed,projectId:z.string().max(256).optional(),created:z.number().int()}).strict();

const routing=args=>digest(JSON.stringify([args.continuation]));

function binding(root, mode, args) {
  // Keep the original omitted-model sentinel compatible with a running pre-upgrade server.
  const fields=[key(root), mode, args.prompt, args.effort, args.model || MODEL];
  if(mode==='card'||args.card!==undefined) fields.push(args.card,args.title);
  if(args.writes!==undefined) fields.push({writes:args.writes});
  return digest(JSON.stringify(fields));
}

function sweep(folder, now) {
  for (const name of fs.readdirSync(folder)) {
    if (!/^[a-f0-9-]{36}\.json$/.test(name)) continue;
    try {
      const file = path.join(folder,name);
      if (fs.statSync(file).mtimeMs < now - ttl) fs.unlinkSync(file);
    } catch { /* A different process may have consumed the receipt. */ }
  }
}

// Native PreToolUse supplies the identifiers. Never infer a session from the
// MCP connection, a model argument, an environment variable or the newest log.
export function hookResult(event, dir = policyDir, now = Date.now()) {
  if (event?.hookEventName !== 'PreToolUse') return {};
  const call = event.toolCall;
  const match = /^mcp_+(?:agydex_+(?:agydex_+)?|codex[-_]bridge_+bridge_+)codex_(exec|doctor|card)$/.exec(call?.name || '');
  if (!match) return {};
  const empty = {overwrite:{bridge_context:''}};
  try {
    const args = call.args;
    const id = event.rootConversationId;
    if (!Array.isArray(event.workspacePaths)) return empty;
    const known=uuid.test(id) && uuid.test(event.conversationId);
    const roots = event.workspacePaths.map(directory);
    const root = directory(args.project?.trim() || roots[0]);
    if (!roots.some(p => key(p) === key(root))) return empty;

    // Only the actual top-level user's explicit declaration counts, never the
    // delegated task text. An unfamiliar conversation alone is insufficient.
    const text = typeof event.lastUserInput === 'string' ? event.lastUserInput.normalize('NFKC').trim() : '';
    const goal = /^(?:\/delegate-codex\s+)?独立新任务\s*:\s*(\S[\s\S]*)$/u.exec(text)?.[1];
    const child=known && event.conversationId.toLowerCase() !== id.toLowerCase();
    const declaration = known && goal && !child
      ? digest(goal.replace(/\s+/gu,' ')) : undefined;
    const folder = path.join(dir,'pending');
    fs.mkdirSync(folder,{recursive:true,mode:0o700});
    sweep(folder,now);
    const token = randomUUID();
    // A child can delegate directly. Its parent still owns effort and grouping.
    const entry = {created:now,session:known?digest(id.toLowerCase()):undefined,declaration,
      caller:child?digest(event.conversationId.toLowerCase()):undefined,
      workspace:digest(JSON.stringify(roots.map(key).sort())),
      projectId:uuid.test(event.projectId)?event.projectId:undefined,
      routing:match[1]==='exec'?routing(args):undefined,
      binding:binding(root,match[1],args)};
    fs.writeFileSync(path.join(folder,token+'.json'),JSON.stringify(entry),{flag:'wx',mode:0o600});
    return {overwrite:{bridge_context:token,...(args.project?{}:{project:root})}};
  } catch { return empty; }
}

// A missing, expired, replayed, misdirected or altered receipt cannot attest identity.
export function consumeProof(root,mode,args,dir = policyDir,now = Date.now()) {
  const token = args.bridge_context;
  if (typeof token !== 'string' || !uuid.test(token)) return null;
  const file = path.join(dir,'pending',token+'.json');
  const taken = file+'.'+randomUUID();
  try { fs.renameSync(file,taken); } catch { return null; }
  try {
    const entry = receipt.parse(JSON.parse(fs.readFileSync(taken,'utf8')));
    if (entry.created > now || now-entry.created > ttl || entry.binding !== binding(root,mode,args)) return null;
    // Hot updates keep the installed PreToolUse hook. Older receipts still
    // attest the project, conversation, prompt and writes. A routing hint
    // can only select an invocation within that attested scope.
    if(entry.routing!==undefined&&entry.routing!==routing(args)) return null;
    return {workspace:entry.workspace,projectId:entry.projectId,
      context:entry.session?{session:entry.session,caller:entry.caller,declaration:entry.declaration,hookAt:entry.created}:null};
  } catch { return null; }
  finally { try { fs.unlinkSync(taken); } catch { /* Already spent. */ } }
}

export function consumeContext(...args) {return consumeProof(...args)?.context??null;}

export function runHook() {
  try {
    const data = fs.readFileSync(0,'utf8').replace(/^\uFEFF/,'');
    console.log(JSON.stringify(hookResult(JSON.parse(data))));
  } catch { console.log('{}'); }
}
