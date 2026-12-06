import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import type { MediaKey, VolumeOp } from '../config.js';
import { L } from '../i18n.js';
import type { Combo } from '../keys.js';
import { ActionError, type Executor, type LiveStates } from './types.js';

/** Windows virtual-key codes. */
const VK: Record<string, number> = {
  enter: 0x0d, tab: 0x09, space: 0x20, escape: 0x1b, backspace: 0x08, delete: 0x2e, insert: 0x2d,
  up: 0x26, down: 0x28, left: 0x25, right: 0x27, home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22,
  '-': 0xbd, '=': 0xbb, ',': 0xbc, '.': 0xbe, '/': 0xbf, '\\': 0xdc, ';': 0xba, "'": 0xde, '`': 0xc0,
  '[': 0xdb, ']': 0xdd,
};
for (let i = 0; i < 26; i++) VK[String.fromCharCode(97 + i)] = 0x41 + i;
for (let i = 0; i < 10; i++) VK[String(i)] = 0x30 + i;
for (let i = 1; i <= 20; i++) VK[`f${i}`] = 0x6f + i;

const MOD_VK: Record<string, number> = { ctrl: 0x11, alt: 0x12, shift: 0x10, win: 0x5b, cmd: 0x11 };
const MEDIA_VK: Record<MediaKey, number> = { playpause: 0xb3, next: 0xb0, prev: 0xb1 };
const VOLUME_VK: Record<VolumeOp, number> = { mute: 0xad, down: 0xae, up: 0xaf };

// Compiled once per PowerShell session.
const CSHARP = `
using System;
using System.Runtime.InteropServices;
using System.Threading;
public static class PDK {
  [DllImport("user32.dll")] static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  const uint KEYUP = 0x0002;
  const uint EXT = 0x0001;
  static bool IsExt(byte v) {
    return (v >= 0x21 && v <= 0x28) || v == 0x2D || v == 0x2E || v == 0x5B || v == 0x5C || (v >= 0xA6 && v <= 0xB7);
  }
  public static void Combo(int[] vks) {
    foreach (int v in vks) { byte b = (byte)v; keybd_event(b, 0, IsExt(b) ? EXT : 0, UIntPtr.Zero); Thread.Sleep(10); }
    for (int i = vks.Length - 1; i >= 0; i--) { byte b = (byte)vks[i]; keybd_event(b, 0, (IsExt(b) ? EXT : 0) | KEYUP, UIntPtr.Zero); Thread.Sleep(10); }
  }
}`;

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');

const INIT = [
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
  "function PD64($s) { [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($s)) }",
  `Add-Type -TypeDefinition (PD64 '${b64(CSHARP)}')`,
].join('; ');

/**
 * One long-lived PowerShell process, so a button press doesn't pay the
 * ~1s PowerShell start-up + C# compile cost every time.
 */
class PowerShellHost {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private buf = '';
  private queue: Promise<unknown> = Promise.resolve();
  private pending: { resolve: (s: string) => void; reject: (e: Error) => void } | null = null;

  private start() {
    const p = spawn('powershell.exe', ['-NoLogo', '-NoExit', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', '-'], {
      windowsHide: true,
    });
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (d: string) => this.onData(d));
    p.stderr.on('data', () => {});
    p.on('error', (e) => this.fail(e));
    p.on('exit', () => this.fail(new Error('PowerShell exited')));
    p.stdin.write(INIT + '\n');
    this.proc = p;
  }

  private fail(e: Error) {
    this.proc = null;
    const pending = this.pending;
    this.pending = null;
    pending?.reject(e);
  }

  private onData(d: string) {
    this.buf += d;
    let idx: number;
    while ((idx = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, idx).replace(/\r$/, '');
      this.buf = this.buf.slice(idx + 1);
      if (!this.pending) continue;
      const p = this.pending;
      if (line.startsWith('__PD_OK__')) {
        this.pending = null;
        p.resolve(line.slice(9));
      } else if (line.startsWith('__PD_ERR__')) {
        this.pending = null;
        p.reject(new ActionError(line.slice(10)));
      }
    }
  }

  exec(script: string, timeoutMs = 15_000): Promise<string> {
    const job = () =>
      new Promise<string>((resolve, reject) => {
        if (!this.proc) this.start();
        const timer = setTimeout(() => {
          this.pending = null;
          this.proc?.kill();
          this.proc = null;
          reject(new ActionError('PowerShell timeout'));
        }, timeoutMs);
        this.pending = {
          resolve: (s) => {
            clearTimeout(timer);
            resolve(s);
          },
          reject: (e) => {
            clearTimeout(timer);
            reject(e);
          },
        };
        // The whole script travels base64-encoded: no quoting or code-page issues.
        this.proc!.stdin.write(
          `try { $__r = & ([ScriptBlock]::Create((PD64 '${b64(script)}'))); [Console]::Out.WriteLine('__PD_OK__' + (@($__r) -join ' ')) } catch { [Console]::Out.WriteLine('__PD_ERR__' + $_.Exception.Message) }\n`,
        );
      });
    const p = this.queue.then(job, job);
    this.queue = p.catch(() => {});
    return p;
  }
}

const ps = new PowerShellHost();
const lit = (s: string) => `(PD64 '${b64(s)}')`;
const combo = (vks: number[]) => `[PDK]::Combo(@(${vks.map((v) => '0x' + v.toString(16)).join(',')}))`;

export const windowsExecutor: Executor = {
  async hotkey(c: Combo) {
    const key = VK[c.key];
    if (key === undefined) throw new ActionError(L(`지원하지 않는 키: ${c.key}`, `Unsupported key: ${c.key}`));
    const mods = [...new Set(c.mods.map((m) => MOD_VK[m]))];
    await ps.exec(combo([...mods, key]));
  },

  async text(text: string) {
    await ps.exec(`$t = ${lit(text)}
$old = $null
try { $old = Get-Clipboard -Raw -ErrorAction Stop } catch {}
Set-Clipboard -Value $t
Start-Sleep -Milliseconds 60
${combo([0x11, 0x56])}
Start-Sleep -Milliseconds 300
if ($null -ne $old) { Set-Clipboard -Value $old }`);
  },

  async app(name: string) {
    if (!name.trim()) throw new ActionError(L('앱 이름이 비어 있어요', 'App name is empty'));
    await ps.exec(`Start-Process -FilePath ${lit(name)}`);
  },

  async url(url: string) {
    await ps.exec(`Start-Process -FilePath ${lit(url)}`);
  },

  async media(key: MediaKey) {
    await ps.exec(combo([MEDIA_VK[key]]));
  },

  async volume(op: VolumeOp) {
    await ps.exec(combo([VOLUME_VK[op]]));
    return undefined; // Windows doesn't expose mute state without COM interop.
  },

  async volumeStep(delta: number) {
    // Each volume key press moves Windows' volume by 2 points; the level itself isn't readable without COM.
    const presses = Math.min(50, Math.max(1, Math.round(Math.abs(delta) / 2)));
    const vk = delta > 0 ? VOLUME_VK.up : VOLUME_VK.down;
    await ps.exec(Array.from({ length: presses }, () => combo([vk])).join('; '));
    return undefined;
  },

  async mic(): Promise<boolean> {
    throw new ActionError(L('마이크 토글은 아직 Windows를 지원하지 않아요', 'Mic toggle is not supported on Windows yet'));
  },

  async shortcut(): Promise<void> {
    throw new ActionError(L('단축어 동작은 macOS 전용이에요', 'Shortcuts actions are macOS only'));
  },

  async readStates(): Promise<LiveStates> {
    return {};
  },

  async listShortcuts() {
    return [];
  },

  async listApps() {
    return ['notepad', 'calc', 'explorer', 'mspaint', 'cmd', 'powershell', 'msedge', 'chrome', 'code', 'spotify'];
  },
};
