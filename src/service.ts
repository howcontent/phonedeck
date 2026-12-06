import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from './exec.js';
import { L, lang } from './i18n.js';
import { paths } from './paths.js';

/**
 * "Start PhoneDeck when I log in" – launchd on macOS, the Startup folder on
 * Windows, a systemd user unit on Linux. No admin rights needed anywhere.
 */

const LABEL = 'io.github.phonedeck';

export interface ServicePlan {
  file: string;
  content: string;
  node: string;
  script: string;
}

export interface ServiceStatus {
  installed: boolean;
  loaded?: boolean;
  file: string;
}

/**
 * Prefer a stable symlink (e.g. /opt/homebrew/bin/node) over the versioned
 * Cellar path, so the service survives `brew upgrade node`.
 */
function stableNode(): string {
  const exec = process.execPath;
  if (process.platform === 'win32') return exec;
  try {
    const real = fs.realpathSync(exec);
    for (const candidate of ['/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node']) {
      if (fs.existsSync(candidate) && fs.realpathSync(candidate) === real) return candidate;
    }
  } catch {
    /* fall back to execPath */
  }
  return exec;
}

export function entry() {
  return { node: stableNode(), script: fileURLToPath(new URL('./cli.js', import.meta.url)) };
}

/** npx installs into a cache folder that can disappear – a service must not point there. */
export function isEphemeralInstall(script = entry().script): boolean {
  return /[\\/]_npx[\\/]/.test(script);
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function servicePath(node: string): string {
  const parts = [path.dirname(node), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'];
  return [...new Set(parts)].join(':');
}

function macPlan(): ServicePlan {
  const { node, script } = entry();
  const file = path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
  const env: Record<string, string> = { PATH: servicePath(node), PHONEDECK_LANG: lang };
  if (process.env.PHONEDECK_HOME) env.PHONEDECK_HOME = process.env.PHONEDECK_HOME;
  const content = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(node)}</string>
    <string>${xml(script)}</string>
    <string>start</string>
    <string>--service</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardErrorPath</key><string>${xml(path.join(paths.logs, 'service-error.log'))}</string>
  <key>EnvironmentVariables</key>
  <dict>
${Object.entries(env)
  .map(([k, v]) => `    <key>${k}</key><string>${xml(v)}</string>`)
  .join('\n')}
  </dict>
</dict>
</plist>
`;
  return { file, content, node, script };
}

function windowsPlan(): ServicePlan {
  const { node, script } = entry();
  const startup = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
  const file = path.join(startup, 'PhoneDeck.vbs');
  const q = (s: string) => `""${s.replace(/"/g, '')}""`; // a quoted path inside a VBScript string
  const envLines = [`env("PHONEDECK_LANG") = "${lang}"`];
  if (process.env.PHONEDECK_HOME) envLines.push(`env("PHONEDECK_HOME") = "${process.env.PHONEDECK_HOME.replace(/"/g, '')}"`);
  // Runs node with no console window (window style 0).
  const content = `' PhoneDeck – starts the deck server when you sign in. Delete this file to stop.
Set sh = CreateObject("WScript.Shell")
Set env = sh.Environment("PROCESS")
${envLines.join('\n')}
sh.Run "${q(node)} ${q(script)} start --service", 0, False
`;
  return { file, content, node, script };
}

function linuxPlan(): ServicePlan {
  const { node, script } = entry();
  const file = path.join(os.homedir(), '.config', 'systemd', 'user', 'phonedeck.service');
  const env = [`PATH=${servicePath(node)}`, `PHONEDECK_LANG=${lang}`];
  if (process.env.DISPLAY) env.push(`DISPLAY=${process.env.DISPLAY}`);
  if (process.env.XAUTHORITY) env.push(`XAUTHORITY=${process.env.XAUTHORITY}`);
  if (process.env.PHONEDECK_HOME) env.push(`PHONEDECK_HOME=${process.env.PHONEDECK_HOME}`);
  const content = `[Unit]
Description=PhoneDeck – phone as a Stream Deck
After=graphical-session.target network-online.target

[Service]
ExecStart="${node}" "${script}" start --service
Restart=on-failure
RestartSec=5
${env.map((e) => `Environment="${e}"`).join('\n')}

[Install]
WantedBy=default.target
`;
  return { file, content, node, script };
}

export function plan(): ServicePlan {
  if (process.platform === 'darwin') return macPlan();
  if (process.platform === 'win32') return windowsPlan();
  return linuxPlan();
}

const uid = () => (typeof process.getuid === 'function' ? process.getuid() : 0);

export async function install(): Promise<ServicePlan> {
  const p = plan();
  fs.mkdirSync(path.dirname(p.file), { recursive: true });
  fs.mkdirSync(paths.logs, { recursive: true });
  fs.writeFileSync(p.file, p.content, { mode: 0o644 });

  if (process.platform === 'darwin') {
    await run('launchctl', ['bootout', `gui/${uid()}/${LABEL}`]).catch(() => {});
    try {
      await run('launchctl', ['bootstrap', `gui/${uid()}`, p.file]);
    } catch {
      await run('launchctl', ['load', '-w', p.file]);
    }
  } else if (process.platform === 'win32') {
    spawn('wscript.exe', [p.file], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } else {
    await run('systemctl', ['--user', 'daemon-reload']);
    await run('systemctl', ['--user', 'enable', '--now', 'phonedeck.service']);
  }
  return p;
}

export async function uninstall(): Promise<{ file: string; removed: boolean }> {
  const p = plan();
  if (process.platform === 'darwin') {
    await run('launchctl', ['bootout', `gui/${uid()}/${LABEL}`]).catch(() => run('launchctl', ['unload', '-w', p.file]).catch(() => {}));
  } else if (process.platform === 'linux') {
    await run('systemctl', ['--user', 'disable', '--now', 'phonedeck.service']).catch(() => {});
  }
  const existed = fs.existsSync(p.file);
  if (existed) fs.rmSync(p.file);
  if (process.platform === 'linux') await run('systemctl', ['--user', 'daemon-reload']).catch(() => {});
  return { file: p.file, removed: existed };
}

export async function status(): Promise<ServiceStatus> {
  const p = plan();
  const installed = fs.existsSync(p.file);
  let loaded: boolean | undefined;
  if (installed && process.platform === 'darwin') {
    loaded = await run('launchctl', ['print', `gui/${uid()}/${LABEL}`])
      .then(() => true)
      .catch(() => false);
  } else if (installed && process.platform === 'linux') {
    loaded = await run('systemctl', ['--user', 'is-active', 'phonedeck.service'])
      .then(() => true)
      .catch(() => false);
  }
  return { installed, loaded, file: p.file };
}

export const serviceLabel = () =>
  process.platform === 'darwin'
    ? L('로그인 항목(launchd)', 'login item (launchd)')
    : process.platform === 'win32'
      ? L('시작 프로그램 폴더', 'Startup folder')
      : L('systemd 사용자 서비스', 'systemd user service');
