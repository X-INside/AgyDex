import fs from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {z} from 'zod';
import {configPath, key} from './policy.mjs';
import {level,effortValue,preferences} from './options.mjs';
export {level,LEVELS} from './options.mjs';
const base=preferences.parse({});
const seriesId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/);
export const policyDir = path.join(path.dirname(configPath), 'codex-bridge-state');
export function digest(value) { return createHash('sha256').update(value).digest('hex'); }
export function stateFile(root, dir = policyDir, mode='strict',context) {
  // One conversation can work in multiple roots. Its lock and state must follow it.
  if(mode==='session') return path.join(dir,'session-'+digest(context?.session||'unverified')+'.json');
  return path.join(dir,digest(key(root))+'.json');
}

const history = z.object({
  version: z.union([z.literal(1),z.literal(2)]),
  active: seriesId,
  series: z.array(z.object({
    id: seriesId, effort: level, tasks: z.array(z.string().regex(/^[0-9a-f]{64}$/)),
    declaration: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  }).strict()),
}).strict();

function load(file) {
  try {
    const state = history.parse(JSON.parse(fs.readFileSync(file,'utf8')));
    const ids = new Set(state.series.map(s => s.id));
    if (ids.size !== state.series.length || !ids.has(state.active)) throw new Error();
    if (state.version === 1) {
      // Legacy caller-picked IDs provide no evidence of an independent goal.
      state.series.forEach((s,i) => { s.id='legacy-'+i; s.effort='max'; delete s.declaration; });
      state.version = 2;
      state.active = state.series.at(-1).id;
    }
    return state;
  } catch (error) {
    if (error.code === 'ENOENT') return {version:2, active:null, series:[]};
    throw new Error('Cannot validate reasoning history. Refusing to reset the effort floor. Check ' + file);
  }
}

function resolve(state, context, fingerprint, mode) {
  const id = context?.session || 'unverified';
  const prior = state.series.find(s => s.id === id);
  if(mode==='session') {
    const locked=prior?.effort==='max';
    return {id,prior,reason:!context?'unverified_context':locked?'max_locked':'verified_session',
      floor:!context||locked?'max':'xhigh'};
  }
  const other = state.series.find(s => s.id !== id && (
    (fingerprint && s.tasks.includes(fingerprint)) ||
    (context?.declaration && context.declaration === s.declaration)));
  let reason;
  if (!context) reason = 'unverified_context';
  else if (prior?.effort === 'max') reason = 'max_locked';
  else if (other) reason = 'possible_continuation';
  else if (!context.declaration || (prior && context.declaration !== prior.declaration))
    reason = 'independence_unconfirmed';
  else reason = 'confirmed_independent';
  return {id, prior, reason, floor:reason === 'confirmed_independent' ? 'xhigh' : 'max'};
}

function override(settings) {
  if(settings.effortMode!=='auto') return {reason:'fixed_effort',floor:settings.effortMode};
  if(settings.identityMode==='call') return {reason:'per_call',floor:'xhigh'};
}

export function describeSeries(root, context, dir = policyDir, settings=base) {
  const mode=settings.identityMode;
  const {prior,reason,floor} = override(settings)??resolve(load(stateFile(root,dir,mode,context)),context,null,mode);
  return {identity_source:context ? 'antigravity_hook' : 'unverified', minimum_effort:floor,
    previous_effort:prior?.effort || null, effort_reason:reason};
}

// Called under the project lock. Persist before spawn, even if the worker later fails.
export function reserveEffort({root, task, effort, context, model,settings=base}, dir = policyDir) {
  if (model !== undefined && model !== settings.model) throw new Error('Only ' + settings.model + ' is allowed.');
  if(settings.effortMode==='auto') level.parse(effort);
  else if(effort!==undefined) effortValue.parse(effort);
  const selection=(effective,reason)=>({model:settings.model,requested_effort:effort??effective,
    effort:effective,effort_reason:reason,identity_source:context?'antigravity_hook':'unverified'});
  const forced=override(settings);
  if(forced) return selection(settings.effortMode==='auto'?effort:forced.floor,forced.reason);
  const mode=settings.identityMode;
  const file = stateFile(root,dir,mode,context);
  const state = load(file);
  const fingerprint = mode==='strict'?digest(task.normalize('NFKC').trim().replace(/\s+/gu,' ')):null;
  const {id,prior,reason,floor} = resolve(state,context,fingerprint,mode);
  const effective = floor === 'max' ? 'max' : effort;
  // An unattributable continuation might belong to any earlier project task.
  if (mode==='strict' && (!context || (!prior && floor === 'max'))) {
    for (const s of state.series) s.effort = 'max';
  }
  const entry = prior || {id,tasks:[],declaration:mode==='strict'?context?.declaration:undefined};
  if (fingerprint && !entry.tasks.includes(fingerprint)) entry.tasks.push(fingerprint);
  entry.effort = effective;
  state.active = id;
  state.series = state.series.filter(s => s.id !== id);
  state.series.push(entry);
  const temp = file + '.' + randomUUID() + '.tmp';
  fs.writeFileSync(temp,JSON.stringify(state),{flag:'wx',mode:0o600,flush:true});
  fs.renameSync(temp,file);
  return selection(effective,reason);
}
