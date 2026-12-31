import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {z} from 'zod';
import {MODEL} from './policy.mjs';

export const LEVELS=Object.freeze(['xhigh','max']);
export const level=z.enum(LEVELS);
export const efforts=['none','minimal','low','medium','high',...LEVELS,'ultra','persistent'];
export const effortValue=z.enum(efforts);
export const modelId=z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/);
export const preferences=z.object({
  model:modelId.default(MODEL),
  effortMode:z.enum(['auto',...efforts]).default('auto'),
  identityMode:z.enum(['session','strict','call']).default('session'),
  threadMode:z.enum(['pool','ephemeral']).default('pool'),
  promptPrefix:z.string().optional(),
  prefixMode:z.enum(['thread','always']).default('thread'),
  maxConcurrent:z.number().int().min(1).max(16).default(3),
  followTheme:z.boolean().default(true),
  theme:z.enum(['light','dark']).default('light'),
  longMinutes:z.union([0,5,10,15,30,60].map(n=>z.literal(n))).default(15),
  idleMinutes:z.union([0,1,3,5,10,15].map(n=>z.literal(n))).default(3),
});

// Read only the displayable model IDs and effort levels from the CLI's local cache.
export function modelOptions(settings,home=process.env.CODEX_HOME||path.join(os.homedir(),'.codex')) {
  const models=new Map();
  try {
    const cache=JSON.parse(fs.readFileSync(path.join(home,'models_cache.json'),'utf8'));
    for(const m of cache.models) {
      if(m?.visibility!=='list'||!modelId.safeParse(m.slug).success||!Array.isArray(m.supported_reasoning_levels)) continue;
      const levels=efforts.filter(e=>m.supported_reasoning_levels.some(l=>l?.effort===e));
      if(levels.length) models.set(m.slug,levels);
    }
  } catch { /* A fresh or offline CLI may not have a catalog yet. */ }
  if(!models.size) {
    for(const id of [MODEL,'gpt-6.2-astra','gpt-6.2-sol']) models.set(id,['low','medium','high',...LEVELS]);
  }
  // Keep the existing selection editable even if the account or cache changes.
  if(!models.has(settings.model)) models.set(settings.model,[...new Set([...LEVELS,settings.effortMode])].filter(e=>e!=='auto'));
  return [...models].map(([model,levels])=>({model,levels}));
}

export function validateChoice(value,previous,models=modelOptions(previous)) {
  if(value.model===previous.model && value.effortMode===previous.effortMode) return;
  const levels=models.find(m=>m.model===value.model)?.levels;
  if(!levels) throw Error('本机模型列表中没有该模型，请重新读取。');
  const required=value.effortMode==='auto'?LEVELS:[value.effortMode];
  if(!required.every(e=>levels.includes(e))) throw Error('该模型不支持所选推理强度，请重新选择。');
}
