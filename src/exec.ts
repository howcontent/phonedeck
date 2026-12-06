import { execFile, spawn } from 'node:child_process';
import os from 'node:os';

export interface ExecResult {
  stdout: string;
  stderr: string;
}

export interface ExecOptions {
  timeout?: number;
  input?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}

export class ExecError extends Error {
  stdout = '';
  stderr = '';
  exitCode: number | string | null = null;
}

/** Run a program without a shell and collect its output. */
export function run(cmd: string, args: string[], opts: ExecOptions = {}): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      cmd,
      args,
      {
        timeout: opts.timeout ?? 15_000,
        maxBuffer: 4 * 1024 * 1024,
        cwd: opts.cwd,
        env: opts.env,
        windowsHide: true,
        encoding: 'utf8',
      },
      (err, stdout, stderr) => {
        if (err) {
          const e = new ExecError((stderr || err.message || '').toString().trim() || err.message);
          e.stdout = (stdout ?? '').toString();
          e.stderr = (stderr ?? '').toString();
          e.exitCode = (err as NodeJS.ErrnoException & { code?: number | string }).code ?? null;
          reject(e);
          return;
        }
        resolve({ stdout: stdout.toString(), stderr: stderr.toString() });
      },
    );
    if (opts.input !== undefined) child.stdin?.end(opts.input);
  });
}

/** True if `cmd` is on PATH. */
export async function has(cmd: string): Promise<boolean> {
  try {
    await run(process.platform === 'win32' ? 'where' : 'which', [cmd], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

/** Run a user-defined shell command (only ever from the computer-side config). */
export async function runShell(command: string, wait: boolean, timeout = 60_000): Promise<string> {
  const isWin = process.platform === 'win32';
  const shell = isWin ? process.env.ComSpec || 'cmd.exe' : process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/sh');
  // Same quoting Node uses for `shell: true` on Windows: cmd /d /s /c "<command>"
  const args = isWin ? ['/d', '/s', '/c', `"${command}"`] : ['-lc', command];
  const cwd = os.homedir();

  if (!wait) {
    const child = spawn(shell, args, { cwd, detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: isWin });
    child.unref();
    return '';
  }

  return new Promise((resolve, reject) => {
    const child = spawn(shell, args, { cwd, windowsHide: true, windowsVerbatimArguments: isWin });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`timeout after ${Math.round(timeout / 1000)}s`));
    }, timeout);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out.trim());
      else reject(new Error((err || out).trim() || `exit code ${code}`));
    });
  });
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Open a URL in the computer's default browser. */
export function openInBrowser(url: string): void {
  const p = process.platform;
  const [cmd, args] =
    p === 'darwin' ? ['open', [url]] : p === 'win32' ? ['cmd.exe', ['/c', 'start', '""', url]] : ['xdg-open', [url]];
  try {
    spawn(cmd as string, args as string[], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } catch {
    /* ignore */
  }
}
