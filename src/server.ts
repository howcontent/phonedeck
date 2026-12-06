import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { describeAction, executeAction, executor } from './actions/index.js';
import { macAccessibilityTrusted } from './actions/mac.js';
import type { ActionError } from './actions/types.js';
import { resetToken, tokenMatches } from './auth.js';
import { type Action, type DeckConfig, findButton, normalizeConfig, saveConfig } from './config.js';
import { assets } from './generated/assets.js';
import { L } from './i18n.js';
import { friendlyName, lanAddresses, localName, phoneUrl } from './network.js';
import { paths } from './paths.js';
import { renderIcon } from './png.js';
import { svgQR } from './qr.js';
import { VERSION } from './version.js';
import YAML from 'yaml';

type ToggleKind = 'mic' | 'outputMute';

interface ClientInfo {
  id: string;
  ip: string;
  device: string;
  standalone: boolean;
  connectedAt: number;
  alive: boolean;
}

export interface PressResult {
  ok: boolean;
  error?: string;
  hint?: string;
  output?: string;
  goto?: string;
}

export interface ServerOptions {
  port: number;
  dryRun: boolean;
  log: (line: string) => void;
}

const ICON_SIZES = new Set([180, 192, 512]);
const MAX_BODY = 1024 * 1024;

function toggleKind(a: Action | null): ToggleKind | undefined {
  if (!a) return undefined;
  if (a.type === 'mic') return 'mic';
  if (a.type === 'volume' && a.op === 'mute') return 'outputMute';
  return undefined;
}

function deviceName(ua: string): string {
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  const android = ua.match(/Android [\d.]+; ([^;)]+)/);
  if (android) return `Android (${android[1].replace(/ Build.*$/, '').trim()})`;
  if (/Android/.test(ua)) return 'Android';
  if (/Macintosh/.test(ua)) return /Mobile/.test(ua) ? 'iPad' : 'Mac';
  if (/Windows/.test(ua)) return 'Windows';
  return 'Browser';
}

const cleanIp = (ip = '') => ip.replace(/^::ffff:/, '');

export class DeckServer {
  config: DeckConfig;
  token: string;
  readonly instance = crypto.randomBytes(6).toString('hex');
  private readonly opts: ServerOptions;
  private readonly server: http.Server;
  private readonly wss: WebSocketServer;
  private readonly clients = new Map<WebSocket, ClientInfo>();
  private states: Partial<Record<ToggleKind, boolean>> = {};
  private stateTimer?: NodeJS.Timeout;
  private pingTimer?: NodeJS.Timeout;
  private watcher?: fs.FSWatcher;
  private reloadTimer?: NodeJS.Timeout;
  private pollingStates = false;

  constructor(config: DeckConfig, token: string, opts: ServerOptions) {
    this.config = config;
    this.token = token;
    this.opts = opts;
    this.server = http.createServer((req, res) => {
      this.handle(req, res).catch((e) => {
        this.opts.log(`✗ ${req.method} ${req.url}: ${(e as Error).message}`);
        if (!res.headersSent) this.json(res, 500, { ok: false, error: 'internal error' });
      });
    });
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
    this.server.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url ?? '/', 'http://x');
      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        if (!tokenMatches(url.searchParams.get('k'), this.token)) {
          ws.close(4001, 'invalid token');
          return;
        }
        this.onClient(ws, req);
      });
    });
  }

  get port() {
    return this.opts.port;
  }

  // ───────────────────────────── lifecycle

  async listen(): Promise<void> {
    const tryListen = (host: string) =>
      new Promise<void>((resolve, reject) => {
        const onError = (e: Error) => {
          this.server.off('listening', onListening);
          reject(e);
        };
        const onListening = () => {
          this.server.off('error', onError);
          resolve();
        };
        this.server.once('error', onError);
        this.server.once('listening', onListening);
        this.server.listen({ port: this.opts.port, host, ipv6Only: false });
      });
    try {
      await tryListen('::'); // dual-stack: IPv4 + IPv6 (localhost may resolve to ::1)
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === 'EADDRINUSE') throw e;
      await tryListen('0.0.0.0');
    }
    this.watchConfig();
    this.pingTimer = setInterval(() => this.heartbeat(), 20_000);
  }

  close(): Promise<void> {
    clearInterval(this.pingTimer);
    clearInterval(this.stateTimer);
    this.watcher?.close();
    for (const ws of this.clients.keys()) ws.terminate();
    return new Promise((resolve) => this.server.close(() => resolve()));
  }

  private heartbeat() {
    for (const [ws, info] of this.clients) {
      if (!info.alive) {
        ws.terminate();
        continue;
      }
      info.alive = false;
      ws.ping();
    }
  }

  // ───────────────────────────── config

  private watchConfig() {
    try {
      this.watcher = fs.watch(paths.home, (_evt, file) => {
        if (file !== 'config.yaml') return;
        clearTimeout(this.reloadTimer);
        this.reloadTimer = setTimeout(() => this.reloadFromDisk(), 200);
      });
    } catch {
      /* watching is a convenience */
    }
  }

  private reloadFromDisk() {
    let raw: unknown;
    try {
      raw = YAML.parse(fs.readFileSync(paths.config, 'utf8'));
    } catch (e) {
      this.opts.log(L(`⚠ 설정 파일을 읽지 못했어요: ${(e as Error).message}`, `⚠ Could not read config: ${(e as Error).message}`));
      return;
    }
    const { config, errors } = normalizeConfig(raw);
    if (JSON.stringify(config) === JSON.stringify(normalizeConfig(this.config).config)) return;
    errors.forEach((e) => this.opts.log(`⚠ ${e}`));
    this.setConfig(config);
    this.opts.log(L('↻ 설정 파일이 바뀌어서 폰에 반영했어요', '↻ Config changed – pushed to phones'));
  }

  setConfig(config: DeckConfig) {
    this.config = config;
    this.broadcast({ t: 'deck', deck: this.deckPayload(), states: this.states });
    this.ensureStatePolling();
  }

  // ───────────────────────────── phone payloads

  private deckPayload() {
    return {
      columns: this.config.columns,
      landscapeColumns: this.config.landscapeColumns,
      pages: this.config.pages.map((p) => ({
        id: p.id,
        name: p.name,
        // Only what the phone needs to draw. Commands never leave the computer.
        buttons: p.buttons.map((b) =>
          b
            ? {
                id: b.id,
                label: b.label,
                icon: b.icon,
                color: b.color,
                kind: b.action?.type ?? null,
                toggle: toggleKind(b.action),
                page: b.action?.type === 'page' ? b.action.page : undefined,
              }
            : null,
        ),
      })),
      server: {
        name: friendlyName(),
        platform: process.platform,
        localName: localName(),
        port: this.opts.port,
        instance: this.instance,
        version: VERSION,
      },
    };
  }

  private hasToggles(): boolean {
    return this.config.pages.some((p) => p.buttons.some((b) => b && toggleKind(b.action)));
  }

  private ensureStatePolling() {
    const want = this.clients.size > 0 && this.hasToggles();
    if (want && !this.stateTimer) {
      this.refreshStates();
      this.stateTimer = setInterval(() => this.refreshStates(), 3000);
    } else if (!want && this.stateTimer) {
      clearInterval(this.stateTimer);
      this.stateTimer = undefined;
    }
  }

  private async refreshStates() {
    if (this.pollingStates) return;
    this.pollingStates = true;
    try {
      const s = await executor.readStates();
      const next: Partial<Record<ToggleKind, boolean>> = {};
      if (s.micMuted !== undefined) next.mic = s.micMuted;
      if (s.outputMuted !== undefined) next.outputMute = s.outputMuted;
      if (JSON.stringify(next) !== JSON.stringify(this.states)) {
        this.states = next;
        this.broadcast({ t: 'states', states: this.states });
      }
    } catch {
      /* state is best effort */
    } finally {
      this.pollingStates = false;
    }
  }

  // ───────────────────────────── pressing buttons

  async press(id: string, source: 'phone' | 'http' | 'editor'): Promise<PressResult> {
    const found = findButton(this.config, id);
    if (!found) return { ok: false, error: L('버튼을 찾을 수 없어요', 'Button not found') };
    const { button } = found;
    const name = `${button.icon ? button.icon + ' ' : ''}${button.label || button.id}`;
    const started = Date.now();
    const remote = source !== 'phone';
    try {
      const r = await executeAction(button.action, {
        dryRun: this.opts.dryRun,
        log: this.opts.log,
        goto: remote ? (page) => this.broadcast({ t: 'goto', page }) : undefined,
      });
      if (r.state) {
        this.states[r.state.kind] = r.state.on;
        this.broadcast({ t: 'states', states: this.states });
      }
      if (remote && r.goto && button.action?.type === 'page') this.broadcast({ t: 'goto', page: r.goto });
      const via = source === 'phone' ? '' : source === 'http' ? ' [http]' : L(' [편집기]', ' [editor]');
      this.opts.log(`▶ ${name}${via} · ${describeAction(button.action)} · ${Date.now() - started}ms`);
      return { ok: true, goto: r.goto, output: r.output || undefined };
    } catch (e) {
      const err = e as ActionError;
      this.opts.log(`✗ ${name} · ${describeAction(button.action)} · ${err.message}${err.hint ? `\n   → ${err.hint}` : ''}`);
      return { ok: false, error: err.message, hint: err.hint };
    }
  }

  // ───────────────────────────── websocket

  private onClient(ws: WebSocket, req: http.IncomingMessage) {
    const info: ClientInfo = {
      id: crypto.randomBytes(4).toString('hex'),
      ip: cleanIp(req.socket.remoteAddress),
      device: deviceName(String(req.headers['user-agent'] ?? '')),
      standalone: false,
      connectedAt: Date.now(),
      alive: true,
    };
    this.clients.set(ws, info);
    this.opts.log(L(`📱 연결됨: ${info.device} (${info.ip})`, `📱 Connected: ${info.device} (${info.ip})`));
    this.send(ws, { t: 'deck', deck: this.deckPayload(), states: this.states });
    this.ensureStatePolling();

    ws.on('pong', () => (info.alive = true));
    ws.on('message', async (data) => {
      info.alive = true;
      let msg: { t?: string; id?: unknown; rid?: unknown; standalone?: unknown };
      try {
        msg = JSON.parse(String(data));
      } catch {
        return;
      }
      if (msg.t === 'hello') {
        info.standalone = msg.standalone === true;
      } else if (msg.t === 'press' && typeof msg.id === 'string' && msg.id.length <= 64) {
        const result = await this.press(msg.id, 'phone');
        this.send(ws, { t: 'result', rid: msg.rid, id: msg.id, ...result });
      } else if (msg.t === 'ping') {
        this.send(ws, { t: 'pong' });
      }
    });
    ws.on('close', () => {
      this.clients.delete(ws);
      this.opts.log(L(`📴 연결 끊김: ${info.device} (${info.ip})`, `📴 Disconnected: ${info.device} (${info.ip})`));
      this.ensureStatePolling();
    });
    ws.on('error', () => {});
  }

  private send(ws: WebSocket, msg: unknown) {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }

  private broadcast(msg: unknown) {
    const data = JSON.stringify(msg);
    for (const ws of this.clients.keys()) if (ws.readyState === WebSocket.OPEN) ws.send(data);
  }

  clientList() {
    return [...this.clients.values()].map(({ id, ip, device, standalone, connectedAt }) => ({
      id,
      ip,
      device,
      standalone,
      connectedAt,
    }));
  }

  // ───────────────────────────── http helpers

  private json(res: http.ServerResponse, status: number, body: unknown) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  }

  private readBody(req: http.IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => {
        size += c.length;
        if (size > MAX_BODY) {
          reject(new Error('body too large'));
          req.destroy();
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }

  /** The editor can change commands, so it is only reachable from this computer. */
  private isLocal(req: http.IncomingMessage): boolean {
    const ra = req.socket.remoteAddress ?? '';
    const loopback = ra === '127.0.0.1' || ra === '::1' || ra === '::ffff:127.0.0.1';
    const host = String(req.headers.host ?? '').toLowerCase();
    const hostname = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0];
    // Host check blocks DNS-rebinding pages from talking to the editor API.
    return loopback && ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
  }

  private tokenFrom(req: http.IncomingMessage, url: URL): string | null {
    const auth = String(req.headers.authorization ?? '');
    if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
    return url.searchParams.get('k');
  }

  private serveAsset(res: http.ServerResponse, name: string, transform?: (s: string) => string): boolean {
    const a = assets[name];
    if (!a) return false;
    const body = a.encoding === 'base64' ? Buffer.from(a.data, 'base64') : transform ? transform(a.data) : a.data;
    res.writeHead(200, { 'Content-Type': a.type, 'Cache-Control': 'no-cache' });
    res.end(body);
    return true;
  }

  phoneUrls(): { kind: 'ip' | 'local'; host: string; iface: string; url: string }[] {
    const urls: { kind: 'ip' | 'local'; host: string; iface: string; url: string }[] = lanAddresses()
      .slice(0, 4)
      .map((a) => ({ kind: 'ip', host: a.address, iface: a.iface, url: phoneUrl(a.address, this.port, this.token) }));
    const ln = localName();
    if (ln) urls.push({ kind: 'local', host: ln, iface: 'mDNS', url: phoneUrl(ln, this.port, this.token) });
    return urls;
  }

  // ───────────────────────────── routes

  private async handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://x');
    const p = url.pathname;
    const method = req.method ?? 'GET';
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');

    // Public: lets the phone check whether "<name>.local" reaches this same server.
    if (p === '/api/ping') {
      res.setHeader('Access-Control-Allow-Origin', '*');
      return this.json(res, 200, { app: 'phonedeck', instance: this.instance, version: VERSION });
    }

    if (method === 'GET' && (p === '/' || p === '/index.html')) {
      const k = url.searchParams.get('k');
      const manifest = tokenMatches(k, this.token) ? `/manifest.webmanifest?k=${encodeURIComponent(this.token)}` : '/manifest.webmanifest';
      this.serveAsset(res, 'index.html', (html) => html.replace('{{MANIFEST}}', manifest));
      return;
    }

    if (method === 'GET' && p === '/manifest.webmanifest') {
      const k = url.searchParams.get('k');
      const start = tokenMatches(k, this.token) ? `/?k=${encodeURIComponent(this.token)}` : '/';
      res.writeHead(200, { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'no-cache' });
      res.end(
        JSON.stringify({
          name: 'PhoneDeck',
          short_name: 'PhoneDeck',
          start_url: start,
          scope: '/',
          display: 'standalone',
          orientation: 'any',
          background_color: '#0b0d12',
          theme_color: '#0b0d12',
          icons: [
            { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
            { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        }),
      );
      return;
    }

    const icon = p.match(/^\/icon-(\d+)\.png$/);
    if (method === 'GET' && icon && ICON_SIZES.has(Number(icon[1]))) {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
      res.end(renderIcon(Number(icon[1])));
      return;
    }
    if (method === 'GET' && (p === '/apple-touch-icon.png' || p === '/apple-touch-icon-precomposed.png' || p === '/favicon.ico')) {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
      res.end(renderIcon(p === '/favicon.ico' ? 192 : 180));
      return;
    }

    // ── editor (this computer only)
    if (p === '/edit' || p === '/edit/') {
      if (!this.isLocal(req)) return this.json(res, 403, { ok: false, error: L('편집기는 이 컴퓨터에서만 열 수 있어요', 'The editor is only available on this computer') });
      this.serveAsset(res, 'edit.html');
      return;
    }
    if (p.startsWith('/api/editor/')) {
      if (!this.isLocal(req) || req.headers['x-phonedeck'] !== 'editor') return this.json(res, 403, { ok: false, error: 'forbidden' });
      return this.handleEditor(req, res, method, p.slice('/api/editor/'.length));
    }

    // ── phone API (token required)
    if (p === '/api/deck') {
      if (!tokenMatches(this.tokenFrom(req, url), this.token)) return this.json(res, 401, { ok: false, error: 'invalid token' });
      return this.json(res, 200, { deck: this.deckPayload(), states: this.states });
    }

    const press = p.match(/^\/api\/press\/([A-Za-z0-9_-]{1,64})$/);
    if (press) {
      if (method !== 'POST') return this.json(res, 405, { ok: false, error: 'use POST' });
      if (!tokenMatches(this.tokenFrom(req, url), this.token)) return this.json(res, 401, { ok: false, error: 'invalid token' });
      const result = await this.press(press[1], 'http');
      return this.json(res, result.ok ? 200 : 400, result);
    }

    if (method === 'GET') {
      const name = p.replace(/^\/+/, '');
      if (name && !name.endsWith('.html') && this.serveAsset(res, name)) return;
    }

    this.json(res, 404, { ok: false, error: 'not found' });
  }

  private async handleEditor(req: http.IncomingMessage, res: http.ServerResponse, method: string, route: string) {
    if (method === 'GET' && route === 'state') {
      const urls = this.phoneUrls();
      const primary = urls.find((u) => u.kind === 'ip') ?? urls[0];
      return this.json(res, 200, {
        config: this.config,
        token: this.token,
        urls,
        primaryUrl: primary?.url ?? null,
        qrSvg: primary ? await svgQR(primary.url) : null,
        clients: this.clientList(),
        platform: process.platform,
        version: VERSION,
        dryRun: this.opts.dryRun,
        configPath: paths.config,
        port: this.port,
        name: friendlyName(),
      });
    }
    if (method === 'GET' && route === 'clients') {
      return this.json(res, 200, { clients: this.clientList() });
    }
    if (method === 'PUT' && route === 'config') {
      let raw: unknown;
      try {
        raw = JSON.parse(await this.readBody(req));
      } catch {
        return this.json(res, 400, { ok: false, errors: ['invalid JSON'] });
      }
      const { config, errors } = normalizeConfig(raw);
      if (errors.length) return this.json(res, 400, { ok: false, errors });
      // A changed port is saved but only takes effect after a restart.
      saveConfig(config);
      this.setConfig(config);
      return this.json(res, 200, { ok: true, config });
    }
    const test = route.match(/^press\/([A-Za-z0-9_-]{1,64})$/);
    if (method === 'POST' && test) {
      return this.json(res, 200, await this.press(test[1], 'editor'));
    }
    if (method === 'POST' && route === 'token/reset') {
      this.token = resetToken();
      for (const ws of this.clients.keys()) ws.close(4001, 'token reset');
      this.opts.log(L('🔑 연결 키를 새로 만들었어요. 폰에서 QR을 다시 스캔하세요.', '🔑 New pairing key. Scan the QR code again on your phone.'));
      return this.json(res, 200, { ok: true });
    }
    if (method === 'GET' && route === 'shortcuts') {
      try {
        return this.json(res, 200, { shortcuts: await executor.listShortcuts() });
      } catch (e) {
        return this.json(res, 200, { shortcuts: [], error: (e as Error).message });
      }
    }
    if (method === 'GET' && route === 'apps') {
      return this.json(res, 200, { apps: await executor.listApps() });
    }
    // Permission check from inside the server process (matters when it runs as a background service).
    if (method === 'GET' && route === 'access') {
      const accessibility = process.platform === 'darwin' ? await macAccessibilityTrusted() : null;
      return this.json(res, 200, { accessibility, pid: process.pid, node: process.execPath });
    }
    if (method === 'POST' && route === 'shutdown') {
      this.json(res, 200, { ok: true });
      this.opts.log(L('■ 종료 요청을 받아서 끝낼게요', '■ Shutdown requested'));
      setTimeout(() => this.close().then(() => process.exit(0)), 150);
      return;
    }
    return this.json(res, 404, { ok: false, error: 'not found' });
  }
}
