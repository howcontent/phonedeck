import { execFileSync } from 'node:child_process';
import os from 'node:os';

export interface LanAddress {
  address: string;
  iface: string;
  score: number;
}

function isPrivate(ip: string): boolean {
  if (ip.startsWith('10.') || ip.startsWith('192.168.')) return true;
  const m = ip.match(/^172\.(\d+)\./);
  return !!m && Number(m[1]) >= 16 && Number(m[1]) <= 31;
}

function score(iface: string, ip: string): number {
  const name = iface.toLowerCase();
  let s = 0;
  if (isPrivate(ip)) s += 50;
  if (/^(en0|en1|wlan|wlp|wi-?fi|eth|enp|ethernet|무선|이더넷)/.test(name)) s += 30;
  if (/(utun|tun|tap|bridge|vmnet|vbox|docker|veth|br-|virbr|zt|tailscale|awdl|llw|hyper-v|vethernet|loopback)/.test(name)) s -= 60;
  if (ip.startsWith('100.')) s -= 20; // CGNAT / Tailscale
  return s;
}

/** IPv4 addresses a phone on the same network could reach, best first. */
export function lanAddresses(): LanAddress[] {
  const out: LanAddress[] = [];
  const ifaces = os.networkInterfaces();
  for (const [iface, list] of Object.entries(ifaces)) {
    for (const info of list ?? []) {
      if (info.internal || info.family !== 'IPv4') continue;
      if (info.address.startsWith('169.254.')) continue;
      out.push({ address: info.address, iface, score: score(iface, info.address) });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

export function primaryAddress(): string | null {
  return lanAddresses()[0]?.address ?? null;
}

let cachedLocalName: string | null | undefined;

/**
 * The Bonjour/mDNS name of this computer, e.g. "my-macbook.local".
 * iPhones resolve it, so a home-screen icon keeps working when the IP changes.
 */
export function localName(): string | null {
  if (cachedLocalName !== undefined) return cachedLocalName;
  let name = '';
  if (process.platform === 'darwin') {
    try {
      name = execFileSync('scutil', ['--get', 'LocalHostName'], { encoding: 'utf8', timeout: 1500 }).trim();
    } catch {
      /* fall through */
    }
  }
  if (!name) name = os.hostname().split('.')[0];
  cachedLocalName = /^[A-Za-z0-9-]{1,63}$/.test(name) ? `${name}.local` : null;
  return cachedLocalName;
}

export function friendlyName(): string {
  if (process.platform === 'darwin') {
    try {
      const n = execFileSync('scutil', ['--get', 'ComputerName'], { encoding: 'utf8', timeout: 1500 }).trim();
      if (n) return n;
    } catch {
      /* ignore */
    }
  }
  return os.hostname().split('.')[0];
}

export function phoneUrl(host: string, port: number, token: string): string {
  return `http://${host}:${port}/?k=${encodeURIComponent(token)}`;
}
