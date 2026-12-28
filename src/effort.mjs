import fs from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {z} from 'zod';
import {configPath, key, MODEL} from './policy.mjs';
export const LEVELS = Object.freeze(['xhigh','max']);
export const level = z.enum(LEVELS);
const seriesId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/);
export const policyDir = path.join(path.dirname(configPath), 'codex-bridge-state');
export function digest(value) { return createHash('sha256').update(value).digest('hex'); }
export function stateFile(root, dir = policyDir) { return path.join(dir, digest(key(root)) + '.json'); }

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

function resolve(state, context, fingerprint) {
  const id = context?.session || 'unverified';
  const prior = state.series.find(s => s.id === id);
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

export function describeSeries(root, context, dir = policyDir) {
  const state = load(stateFile(root,dir));
  const {prior,reason,floor} = resolve(state,context);
  return {identity_source:context ? 'antigravity_hook' : 'unverified', minimum_effort:floor,
    previous_effort:prior?.effort || null, effort_reason:reason};
}

// Called under the project lock. Persist before spawn, even if the worker later fails.
export function reserveEffort({root, task, effort, context, model}, dir = policyDir) {
  if (model !== undefined && model !== MODEL) throw new Error('Only ' + MODEL + ' is allowed.');
  level.parse(effort);
  const file = stateFile(root,dir);
  const state = load(file);
  const fingerprint = digest(task.normalize('NFKC').trim().replace(/\s+/gu,' '));
  const {id,prior,reason,floor} = resolve(state,context,fingerprint);
  const effective = floor === 'max' ? 'max' : effort;
  // An unattributable continuation might belong to any earlier project task.
  if (!context || (!prior && floor === 'max')) {
    for (const s of state.series) s.effort = 'max';
  }
  const entry = prior || {id,tasks:[],declaration:context?.declaration};
  if (!entry.tasks.includes(fingerprint)) entry.tasks.push(fingerprint);
  entry.effort = effective;
  state.active = id;
  state.series = state.series.filter(s => s.id !== id);
  state.series.push(entry);
  const temp = file + '.' + randomUUID() + '.tmp';
  fs.writeFileSync(temp,JSON.stringify(state),{flag:'wx',mode:0o600,flush:true});
  fs.renameSync(temp,file);
  return {model:MODEL,requested_effort:effort,effort:effective,effort_reason:reason,
    identity_source:context ? 'antigravity_hook' : 'unverified'};
}
