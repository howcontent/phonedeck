import fs from 'node:fs';
import { macAccessibilityTrusted } from './actions/mac.js';
import { loadConfig } from './config.js';
import { has, run } from './exec.js';
import { L } from './i18n.js';
import { lanAddresses, localName } from './network.js';
import { paths } from './paths.js';
import * as service from './service.js';
import { c } from './term.js';

type Level = 'ok' | 'warn' | 'fail' | 'info';
interface Check {
  level: Level;
  title: string;
  detail?: string;
  fix?: string;
}

const ICON: Record<Level, string> = { ok: c.green('✓'), warn: c.yellow('⚠'), fail: c.red('✗'), info: c.cyan('ℹ') };

export async function pingServer(port: number): Promise<{ instance: string; version: string } | null> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/ping`, { signal: AbortSignal.timeout(1500) });
    const j = (await r.json()) as { app?: string; instance: string; version: string };
    return j.app === 'phonedeck' ? j : null;
  } catch {
    return null;
  }
}

export async function editorApi<T = unknown>(port: number, route: string, method = 'GET'): Promise<T> {
  const r = await fetch(`http://127.0.0.1:${port}/api/editor/${route}`, {
    method,
    headers: { 'x-phonedeck': 'editor' },
    signal: AbortSignal.timeout(5000),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()) as T;
}

export async function runDoctor(port: number): Promise<number> {
  const checks: Check[] = [];
  const add = (level: Level, title: string, detail?: string, fix?: string) => checks.push({ level, title, detail, fix });

  // Node
  const major = Number(process.versions.node.split('.')[0]);
  if (major >= 18) add('ok', `Node.js ${process.versions.node}`);
  else add('fail', `Node.js ${process.versions.node}`, L('Node 18 이상이 필요해요', 'Node 18+ is required'), 'https://nodejs.org');

  // Config
  try {
    const { config, errors } = loadConfig();
    const count = config.pages.reduce((n, p) => n + p.buttons.filter(Boolean).length, 0);
    if (errors.length) add('warn', L('설정 파일에 문제가 있어요', 'Config has problems'), errors.slice(0, 5).join('\n'), paths.config);
    else add('ok', L(`설정 파일: 페이지 ${config.pages.length}개, 버튼 ${count}개`, `Config: ${config.pages.length} pages, ${count} keys`), paths.config);
  } catch (e) {
    add('fail', L('설정 파일을 읽을 수 없어요', 'Cannot read config'), (e as Error).message, paths.config);
  }

  // Network
  const addrs = lanAddresses();
  if (!addrs.length) {
    add('fail', L('네트워크 주소가 없어요', 'No network address'), L('Wi-Fi나 유선 네트워크에 연결돼 있지 않아요.', 'Not connected to Wi-Fi or Ethernet.'));
  } else {
    add('ok', L(`네트워크: ${addrs[0].address} (${addrs[0].iface})`, `Network: ${addrs[0].address} (${addrs[0].iface})`), addrs.length > 1 ? addrs.slice(1, 4).map((a) => `${a.address} (${a.iface})`).join(', ') : undefined);
    const ln = localName();
    if (ln) add('info', L(`고정 주소: ${ln}`, `Stable name: ${ln}`), L('아이폰은 IP가 바뀌어도 이 이름으로 연결돼요.', 'iPhones keep connecting via this name when the IP changes.'));
  }

  // Server
  const ping = await pingServer(port);
  if (ping) add('ok', L(`서버 실행 중 (포트 ${port})`, `Server running (port ${port})`));
  else add('warn', L(`서버가 꺼져 있어요 (포트 ${port})`, `Server is not running (port ${port})`), undefined, L('phonedeck 을 실행하세요', 'Run: phonedeck'));

  // Platform specifics
  if (process.platform === 'darwin') {
    let trusted: boolean | null = null;
    let who = L('이 터미널 앱', 'this terminal app');
    if (ping) {
      try {
        const a = await editorApi<{ accessibility: boolean | null; node: string }>(port, 'access');
        trusted = a.accessibility;
        const st = await service.status();
        if (st.installed) who = `node (${a.node})`;
      } catch {
        trusted = await macAccessibilityTrusted();
      }
    } else {
      trusted = await macAccessibilityTrusted();
    }
    if (trusted) add('ok', L('손쉬운 사용 권한 있음 (단축키·미디어 키 가능)', 'Accessibility granted (hotkeys & media keys work)'));
    else
      add(
        'fail',
        L('손쉬운 사용 권한이 없어요 – 단축키·글자 입력·미디어 키가 동작하지 않아요', 'No Accessibility permission – hotkeys, typing and media keys will fail'),
        L(`허용할 대상: ${who}`, `Allow: ${who}`),
        L(
          '시스템 설정 → 개인정보 보호 및 보안 → 손쉬운 사용 → 목록에서 켜기 (없으면 + 로 추가)\n  바로 열기: open "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"',
          'System Settings → Privacy & Security → Accessibility → turn it on (use + if missing)\n  Open it: open "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"',
        ),
      );

    try {
      const fw = (await run('/usr/libexec/ApplicationFirewall/socketfilterfw', ['--getglobalstate'])).stdout;
      if (/disabled|State = 0/i.test(fw)) add('ok', L('방화벽: 꺼짐 (접속 문제 없음)', 'Firewall: off (no blocking)'));
      else {
        const blockAll = (await run('/usr/libexec/ApplicationFirewall/socketfilterfw', ['--getblockall'])).stdout;
        const app = (await run('/usr/libexec/ApplicationFirewall/socketfilterfw', ['--getappblocked', process.execPath]).catch(() => ({ stdout: '' }))).stdout;
        if (/enabled|ON/i.test(blockAll) && !/DISABLED|off/i.test(blockAll)) {
          add('fail', L('방화벽이 모든 수신 연결을 막고 있어요', 'Firewall blocks all incoming connections'), undefined, L('시스템 설정 → 네트워크 → 방화벽 → 옵션에서 "모든 수신 연결 차단"을 끄세요', 'System Settings → Network → Firewall → Options: turn off "Block all incoming connections"'));
        } else if (/is blocked/i.test(app)) {
          add('fail', L('방화벽이 node를 막고 있어요', 'Firewall is blocking node'), process.execPath, L('시스템 설정 → 네트워크 → 방화벽 → 옵션에서 node를 "수신 연결 허용"으로 바꾸세요', 'System Settings → Network → Firewall → Options: set node to "Allow incoming connections"'));
        } else {
          add('ok', L('방화벽: 켜짐, node 허용됨', 'Firewall: on, node allowed'), L('처음 실행 때 "수신 연결 허용" 창이 뜨면 허용을 누르세요.', 'If asked to accept incoming connections, click Allow.'));
        }
      }
    } catch {
      /* firewall tool unavailable */
    }
  }

  if (process.platform === 'win32') {
    try {
      const out = (
        await run('powershell.exe', ['-NoProfile', '-Command', "Get-NetConnectionProfile | ForEach-Object { $_.Name + '|' + $_.NetworkCategory }"], { timeout: 10_000 })
      ).stdout.trim();
      const lines = out.split(/\r?\n/).filter(Boolean);
      const pub = lines.filter((l) => /\|Public$/i.test(l));
      if (pub.length) {
        add(
          'fail',
          L(`'공용' 네트워크예요: ${pub.map((l) => l.split('|')[0]).join(', ')}`, `Network is set to Public: ${pub.map((l) => l.split('|')[0]).join(', ')}`),
          L('공용 네트워크에서는 Windows 방화벽이 폰의 접속을 막아요.', 'Windows Firewall blocks the phone on Public networks.'),
          L('설정 → 네트워크 및 인터넷 → Wi-Fi → (연결된 네트워크) 속성 → 네트워크 프로필 유형: 개인', 'Settings → Network & internet → Wi-Fi → (your network) properties → Network profile type: Private'),
        );
      } else if (lines.length) add('ok', L('네트워크 프로필: 개인', 'Network profile: Private'));
    } catch {
      add('info', L('네트워크 프로필을 확인하지 못했어요', 'Could not read the network profile'));
    }
    add('info', L('처음 실행 때 Windows 방화벽 창이 뜨면 "개인 네트워크"를 허용하세요.', 'If Windows Firewall asks, allow access on Private networks.'));
  }

  if (process.platform === 'linux') {
    if (process.env.XDG_SESSION_TYPE === 'wayland') add('warn', L('Wayland 세션이에요', 'Wayland session'), L('xdotool 단축키가 일부 앱에서 동작하지 않을 수 있어요.', 'xdotool hotkeys may not reach every app.'));
    for (const [cmd, why] of [
      ['xdotool', L('단축키·글자 입력', 'hotkeys & typing')],
      ['pactl', L('볼륨·마이크', 'volume & mic')],
      ['playerctl', L('미디어 키 (없으면 xdotool 사용)', 'media keys (falls back to xdotool)')],
    ] as const) {
      if (await has(cmd)) add('ok', `${cmd} – ${why}`);
      else add(cmd === 'playerctl' ? 'info' : 'warn', L(`${cmd} 없음 – ${why}`, `${cmd} missing – ${why}`), undefined, `sudo apt install ${cmd === 'pactl' ? 'pulseaudio-utils' : cmd}`);
    }
  }

  // Service
  const st = await service.status();
  if (st.installed) add('ok', L(`자동 실행 켜짐 (${service.serviceLabel()})`, `Starts at login (${service.serviceLabel()})`), st.file);
  else add('info', L('자동 실행 꺼짐', 'Not starting at login'), undefined, 'phonedeck service install');
  if (service.isEphemeralInstall()) add('warn', L('npx로 실행 중이에요', 'Running via npx'), L('자동 실행을 쓰려면 설치가 필요해요.', 'Install it to use start-at-login.'), 'npm install -g phonedeck');

  // Print
  console.log('');
  console.log(c.bold(L('  PhoneDeck 점검', '  PhoneDeck doctor')));
  console.log('');
  for (const ch of checks) {
    console.log(`  ${ICON[ch.level]} ${ch.title}`);
    if (ch.detail) for (const line of ch.detail.split('\n')) console.log(c.dim(`      ${line}`));
    if (ch.fix) ch.fix.split('\n').forEach((line, i) => console.log(i === 0 ? `      ${c.cyan('→')} ${line}` : `        ${line.trim()}`));
  }
  const fails = checks.filter((x) => x.level === 'fail').length;
  const warns = checks.filter((x) => x.level === 'warn').length;
  console.log('');
  if (!fails && !warns) console.log(c.green(L('  모두 정상이에요 🎉', '  All good 🎉')));
  else console.log(L(`  문제 ${fails}개, 확인 필요 ${warns}개`, `  ${fails} problem(s), ${warns} warning(s)`));
  console.log('');
  return fails ? 1 : 0;
}

export function logFile(): string {
  fs.mkdirSync(paths.logs, { recursive: true });
  return `${paths.logs}/phonedeck.log`;
}
