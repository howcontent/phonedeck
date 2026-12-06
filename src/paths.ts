import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Where PhoneDeck keeps its config, token and logs. Override with PHONEDECK_HOME. */
export function homeDir(): string {
  return process.env.PHONEDECK_HOME || path.join(os.homedir(), '.phonedeck');
}

export const paths = {
  get home() {
    return homeDir();
  },
  get config() {
    return path.join(homeDir(), 'config.yaml');
  },
  get auth() {
    return path.join(homeDir(), 'auth.json');
  },
  get state() {
    return path.join(homeDir(), 'state.json');
  },
  get logs() {
    return path.join(homeDir(), 'logs');
  },
  /** Pictures uploaded for keys. */
  get images() {
    return path.join(homeDir(), 'images');
  },
};

export function ensureHome(): void {
  fs.mkdirSync(homeDir(), { recursive: true, mode: 0o700 });
}

/** Write a file atomically (tmp file + rename) so watchers never see half a file. */
export function writeFileAtomic(file: string, data: string, mode = 0o600): void {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data, { mode });
  fs.renameSync(tmp, file);
}

/** Small persistent key/value store for runtime state (e.g. last mic level). */
export function readState(): Record<string, unknown> {
  try {
    return JSON.parse(fs.readFileSync(paths.state, 'utf8'));
  } catch {
    return {};
  }
}

export function writeState(patch: Record<string, unknown>): void {
  try {
    ensureHome();
    writeFileAtomic(paths.state, JSON.stringify({ ...readState(), ...patch }, null, 2));
  } catch {
    /* non-fatal */
  }
}
