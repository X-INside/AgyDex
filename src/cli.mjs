import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { modelId,effortValue } from './options.mjs';
import { defaults,renderCommand } from './settings.mjs';
import { execFileSync } from 'node:child_process';

const windows = process.platform === 'win32';
const windowsRoot = process.env.SystemRoot || process.env.WINDIR;
if (windows && (!windowsRoot || !path.isAbsolute(windowsRoot))) {
  throw new Error('Cannot locate Windows. Check SystemRoot or WINDIR.');
}
export const system32 = windows ? path.join(windowsRoot, 'System32') : '';

// A standalone exec has no registration with its parent desktop core's
// provisioning service. Preserve the CLI's own sandbox settings and auth.
export function execEnv(parent=process.env,platform=process.platform) {
  if(platform!=='win32') return parent;
  return Object.fromEntries(Object.entries(parent).filter(
    ([name])=>name.toUpperCase()!=='CODEX_WINDOWS_REGISTERED_CORE'));
}

export function childEnv(parent = process.env) {
  const env = {};
  const safe = /^(systemroot|windir|comspec|path|pathext|homedrive|homepath|home|userprofile|username|appdata|localappdata|temp|tmp|tmpdir|programdata|programfiles(\(x86\))?|programw6432|commonprogramfiles|allusersprofile|public|os|processor_architecture|lang|language|lc_[a-z_]+|shell|term|tz|xdg_(config|data|runtime|state|cache)_home|dbus_session_bus_address|codex_home|https?_proxy|all_proxy|no_proxy|ssl_cert_file|ssl_cert_dir|node_extra_ca_certs)$/i;
  for (const [name, value] of Object.entries(parent)) if (safe.test(name)) env[name] = value;
  env.NO_COLOR = '1';
  return env;
}

function executable(file) {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch { return false; }
}

function desktopCLI() {
  if (!windows) return null;
  try {
    const ps = path.join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    // The PowerShell script is fixed and receives no model-controlled input.
    const query = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; (Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation";
    const base = execFileSync(ps, ['-NoProfile','-NonInteractive','-Command',query], {
      cwd: system32, windowsHide: true, encoding: 'utf8', timeout: 9000,
      env: childEnv(), stdio: ['ignore','pipe','ignore'],
    }).trim();
    if (path.isAbsolute(base)) {
      const bin = path.join(base, 'app', 'resources', 'codex.exe');
      if (executable(bin)) return bin;
    }
  } catch { /* AppX may not be available under a restricted account. */ }
  return null;
}

let lastDesktop;
export function locate(config) {
  if (config.codexPath) {
    const bin = config.codexPath;
    if (!path.isAbsolute(bin) || (windows && !/\.exe$/i.test(bin)) || !executable(bin)) {
      throw new Error('codexPath must be an absolute path to the native Codex executable.');
    }
    return { bin, prefix: [], source: 'policy' };
  }
  const dirs = (process.env.PATH || '').split(path.delimiter)
    .map(s => s.replace(/^"|"$/g, '')).filter(s => path.isAbsolute(s));
  for (const dir of dirs) {
    const bin = path.join(dir, windows ? 'codex.exe' : 'codex');
    if (executable(bin)) return { bin, prefix: [], source: 'PATH' };
  }
  if (!lastDesktop || !executable(lastDesktop)) lastDesktop = desktopCLI();
  if (lastDesktop) return { bin: lastDesktop, prefix: [], source: 'Windows AppX' };
  if (windows) {
    for (const dir of dirs) {
      const script = path.join(dir, 'node_modules','@openai','codex','bin','codex.js');
      if (fs.existsSync(script)) return { bin: process.execPath, prefix: [script], source: 'npm' };
    }
  }
  throw new Error('Codex CLI not found. Install it or set codexPath in the local policy.');
}

export function inspectCLI(cli) {
  function probe(args) {
    const opts = { env: childEnv(), cwd: os.homedir(), encoding: 'utf8',
      timeout: 12000, windowsHide: true, stdio: ['ignore','pipe','pipe'] };
    try { return execFileSync(cli.bin, [...cli.prefix,...args], opts).trim(); }
    catch (error) { return String(error.stdout || '') + '\n' + String(error.stderr || ''); }
  }
  const version = probe(['--version']).match(/codex-cli\s+([\w.+-]+)/i)?.[1];
  if (!version) throw new Error('Cannot verify the local Codex CLI version.');
  const help = probe(['exec','--help']);
  const required = ['--model','--effort','--no-read-memories','--disable','--ephemeral','--skip-git-repo-check'];
  const missing = required.filter(x => !help.includes(x));
  // Codex normally writes the auth status to stderr even on success.
  let status = 'unknown';
  try {
    execFileSync(cli.bin, [...cli.prefix, 'login', 'status'], {
      env: childEnv(), cwd: os.homedir(), timeout: 12000, windowsHide: true,
      stdio: ['ignore','pipe','pipe'],
    });
    status = 'logged-in';
  } catch (e) {
    if (/not logged in/i.test(String(e.stdout) + String(e.stderr))) status = 'not-logged-in';
  }
  return { source: cli.source, executable: cli.prefix[0] || cli.bin, version, login: status, missing };
}

export function commandArgs(cli, selection,command=defaults.command) {
  return [...cli.prefix,...renderCommand(command,effortValue.parse(selection.effort),modelId.parse(selection.model))];
}
