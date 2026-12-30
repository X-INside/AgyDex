import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

export const configPath = path.join(os.homedir(), '.gemini', 'config', 'codex-bridge.json');
export const MODEL = 'gpt-6.3-astra';
const schema = z.object({
  // Legacy lists are accepted for compatibility, never as a grant.
  read:z.array(z.string()).optional(), write:z.array(z.string()).optional(),
  codexPath: z.string().min(1).optional(),
  model: z.literal(MODEL).optional(),
  timeoutSeconds: z.number().optional(), // Ignored since 0.6.
}).strict();

export function readConfig(file = configPath) {
  try {
    const value = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    return schema.parse(JSON.parse(value));
  } catch (e) {
    if (e.code === 'ENOENT') return schema.parse({});
    throw new Error('Invalid AgyDex policy. Check ' + file);
  }
}

export function key(p) {
  const value = path.resolve(p);
  return process.platform === 'win32' ? value.toLowerCase() : value;
}

export function directory(p) {
  if (!p || !path.isAbsolute(p) || /[\x00-\x1f]/.test(p) ||
      (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(p))) {
    throw new Error('An absolute local project path is required.');
  }
  let real;
  try {
    real = fs.realpathSync.native(p);
    if (!fs.statSync(real).isDirectory()) throw new Error();
  } catch {
    throw new Error('The project directory does not exist or cannot be opened.');
  }
  const home = fs.realpathSync.native(os.homedir());
  if (real === path.parse(real).root || key(real) === key(home) ||
      (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(real))) {
    throw new Error('Choose a local project, not a volume, network share or home directory.');
  }
  return real;
}

export function localPluginRoot(plugin) {
  if (!plugin) return null;
  const folder = path.resolve(plugin, '..');
  if (path.basename(folder) !== 'plugins' || !['.agents','_agents'].includes(path.basename(path.dirname(folder)))) return null;
  return directory(path.resolve(folder, '../..'));
}

// A host-supplied workspace always narrows the scope, even for a configured project.
export async function hostScope(server, plugin = process.env.PLUGIN_ROOT) {
  const local = localPluginRoot(plugin);
  if (server.getClientCapabilities()?.roots) {
    const { roots } = await server.listRoots({}, { timeout: 5000 });
    const workspaces = [];
    for (const root of roots) {
      try {
        const dir = directory(fileURLToPath(root.uri));
        if (!local || key(dir) === key(local)) workspaces.push(dir);
      } catch { /* Non-file and unavailable roots are never usable. */ }
    }
    return { source: 'mcp', roots: workspaces };
  }
  if (local) return { source: 'workspace-plugin', roots: [local] };
  return { source:'unavailable', roots:null };
}
