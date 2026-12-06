import crypto from 'node:crypto';
import fs from 'node:fs';
import { ensureHome, paths, writeFileAtomic } from './paths.js';

/**
 * The pairing token travels inside the QR code. Phones must present it on every
 * request; anyone on the same Wi-Fi without it gets nothing.
 */
function generate(): string {
  return crypto.randomBytes(18).toString('base64url');
}

export function loadToken(): string {
  ensureHome();
  try {
    const data = JSON.parse(fs.readFileSync(paths.auth, 'utf8'));
    if (typeof data.token === 'string' && data.token.length >= 16) return data.token;
  } catch {
    /* create below */
  }
  return resetToken();
}

export function resetToken(): string {
  ensureHome();
  const token = generate();
  writeFileAtomic(paths.auth, JSON.stringify({ token, createdAt: new Date().toISOString() }, null, 2));
  return token;
}

export function tokenMatches(given: string | null | undefined, token: string): boolean {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
