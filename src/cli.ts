#!/usr/bin/env node
import fs from 'node:fs';
import { run } from './exec.js';
import { loadToken, resetToken } from './auth.js';
import { DEFAULT_PORT, loadConfig } from './config.js';
import { editorApi, logFile, pingServer, runDoctor } from './doctor.js';
import { openInBrowser } from './exec.js';
import { L } from './i18n.js';
import { friendlyName, localName, phoneUrl, primaryAddress } from './network.js';
import { terminalQR } from './qr.js';
import { DeckServer } from './server.js';
import * as service from './service.js';
import { c } from './term.js';
import { VERSION } from './version.js';

// ───────────────────────────── args
interface Flags {
  port?: number;
  dryRun: boolean;
  noOpen: boolean;
  service: boolean;
  force: boolean;
  help: boolean;
  version: boolean;
}

function parseArgs(argv: string[]): { cmd: string[]; flags: Flags } {
  const flags: Flags = { dryRun: false, noOpen: false, service: false, force: false, help: false, version: false };
  const cmd: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--port' || a === '-p') flags.port = Number(argv[++i]);
    else if (a.startsWith('--port=')) flags.port = Number(a.slice(7));
    else if (a === '--dry-run') flags.dryRun = true;
    else if (a === '--no-open') flags.noOpen = true;
    else if (a === '--service') flags.service = true;
    else if (a === '--force') flags.force = true;
    else if (a === '-h' || a === '--help') flags.help = true;
    else if (a === '-v' || a === '--version') flags.version = true;
    else if (a.startsWith('-')) die(L(`알 수 없는 옵션: ${a}`, `Unknown option: ${a}`));
    else cmd.push(a);
  }
  if (flags.port !== undefined && !(Number.isInteger(flags.port) && flags.port > 0 && flags.port < 65536)) {
    die(L('--port 값이 올바르지 않아요', 'Invalid --port value'));
  }
  return { cmd, flags };
}

function die(msg: string): never {
  console.error(c.red(`✗ ${msg}`));
  process.exit(1);
}

function configPort(flags: Flags): number {
  if (flags.port) return flags.port;
  try {
    return loadConfig().config.port;
  } catch {
    return DEFAULT_PORT;
  }
}

const HELP = () =>
  L(
    `
  ${c.bold('PhoneDeck')} – 지금 쓰는 폰을 컴퓨터용 스트림 덱으로

  ${c.bold('사용법')}
    phonedeck                 서버 실행 + 폰 연결용 QR 표시
    phonedeck qr              QR 코드 다시 보기
    phonedeck edit            컴퓨터 브라우저에서 버튼 편집
    phonedeck doctor          권한·방화벽·네트워크 점검
    phonedeck service install 컴퓨터 켤 때 자동 실행 (uninstall / status)
    phonedeck token reset     연결 키 새로 만들기 (연결된 폰 모두 끊김)
    phonedeck stop            실행 중인 서버 끄기

  ${c.bold('옵션')}
    --port <번호>   포트 (기본 7777)
    --dry-run       버튼을 눌러도 실제로 실행하지 않고 기록만 남기기
    --no-open       처음 실행할 때 편집기를 자동으로 열지 않기
`,
    `
  ${c.bold('PhoneDeck')} – turn the phone you already have into a Stream Deck

  ${c.bold('Usage')}
    phonedeck                 start the server and show the pairing QR code
    phonedeck qr              show the QR code again
    phonedeck edit            edit your keys in the computer's browser
    phonedeck doctor          check permissions, firewall and network
    phonedeck service install start at login (uninstall / status)
    phonedeck token reset     new pairing key (disconnects all phones)
    phonedeck stop            stop the running server

  ${c.bold('Options')}
    --port <n>      port (default 7777)
    --dry-run       log key presses without running them
    --no-open       don't open the editor on first run
`,
  );

// ───────────────────────────── output
const stamp = () => new Date().toTimeString().slice(0, 8);

function makeLogger(serviceMode: boolean): (line: string) => void {
  if (!serviceMode) return (line) => console.log(`${c.dim(stamp())} ${line}`);
  const file = logFile();
  try {
    if (fs.statSync(file).size > 2 * 1024 * 1024) fs.renameSync(file, `${file}.1`);
  } catch {
    /* no log yet */
  }
  return (line) => fs.appendFileSync(file, `${new Date().toISOString()} ${line}\n`);
}

async function printQR(url: string) {
  const qr = await terminalQR(url);
  console.log(
    qr
      .split('\n')
      .map((l) => `    ${l}`)
      .join('\n'),
  );
}

async function printBanner(server: DeckServer, firstRun: boolean, dryRun: boolean) {
  const urls = server.phoneUrls();
  const primary = urls.find((u) => u.kind === 'ip');
  const local = urls.find((u) => u.kind === 'local');
  console.log('');
  console.log(`  ${c.bold('▦ PhoneDeck')} ${c.dim(`v${VERSION}`)}  ·  ${friendlyName()}${dryRun ? c.yellow('  [dry-run]') : ''}`);
  console.log('');
  if (!primary) {
    console.log(c.red(L('  ✗ 네트워크 주소를 찾지 못했어요. Wi-Fi에 연결돼 있나요?', '  ✗ No network address found. Are you on Wi-Fi?')));
  } else {
    console.log(L('  폰 카메라로 스캔하세요 (폰과 컴퓨터가 같은 Wi-Fi):', '  Scan with your phone camera (same Wi-Fi as this computer):'));
    console.log('');
    await printQR(primary.url);
    console.log(`  📱 ${c.cyan(primary.url)}`);
    if (local) console.log(c.dim(L(`     아이폰은 ${local.host} 주소로 자동 전환돼서 IP가 바뀌어도 계속 동작해요`, `     iPhones switch to ${local.host} automatically, so the icon survives IP changes`)));
  }
  console.log(`  ✏️  ${L('버튼 편집', 'Edit keys')}: ${c.cyan(`http://localhost:${server.port}/edit`)}`);

  if (process.platform === 'darwin') {
    const { macAccessibilityTrusted } = await import('./actions/mac.js');
    const trusted = await macAccessibilityTrusted();
    if (trusted === false) {
      console.log('');
      console.log(
        c.yellow(
          L(
            '  ⚠ 손쉬운 사용 권한이 없어서 단축키·글자 입력·미디어 키가 동작하지 않아요.',
            '  ⚠ No Accessibility permission yet: hotkeys, typing and media keys will fail.',
          ),
        ),
      );
      console.log(
        L(
          '    시스템 설정 → 개인정보 보호 및 보안 → 손쉬운 사용에서 이 터미널 앱을 켜 주세요. (phonedeck doctor 로 확인)',
          '    Enable this terminal app in System Settings → Privacy & Security → Accessibility. (check: phonedeck doctor)',
        ),
      );
      if (firstRun) {
        // Opens the right settings pane once, on the very first run.
        run('open', ['x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility']).catch(() => {});
      }
    }
  }

  console.log('');
  console.log(
    c.dim(
      L(
        '  Ctrl+C 로 종료 · 컴퓨터 켤 때 자동 실행: phonedeck service install',
        '  Ctrl+C to stop · start at login: phonedeck service install',
      ),
    ),
  );
  console.log('');
}

// ───────────────────────────── commands
async function cmdStart(flags: Flags, forceOpenEditor = false) {
  let loaded;
  try {
    loaded = loadConfig();
  } catch (e) {
    die(L(`설정 파일 오류: ${(e as Error).message}`, `Config error: ${(e as Error).message}`));
  }
  const { config, created, errors } = loaded;
  const port = flags.port ?? config.port;
  const log = makeLogger(flags.service);
  errors.forEach((e) => log(`⚠ ${e}`));

  const server = new DeckServer(config, loadToken(), { port, dryRun: flags.dryRun, log });
  try {
    await server.listen();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EADDRINUSE') {
      const ping = await pingServer(port);
      if (ping) {
        if (flags.service) process.exit(0);
        console.log(c.green(L(`\n  ✓ PhoneDeck이 이미 실행 중이에요 (포트 ${port}).`, `\n  ✓ PhoneDeck is already running (port ${port}).`)));
        if (forceOpenEditor) openInBrowser(`http://localhost:${port}/edit`);
        await cmdQr(flags);
        return;
      }
      die(L(`포트 ${port}을 다른 프로그램이 쓰고 있어요. --port 로 다른 포트를 지정하세요.`, `Port ${port} is used by another program. Pick another with --port.`));
    }
    throw e;
  }

  if (flags.service) log(L(`서비스 모드로 시작 (포트 ${port})`, `Started as a service (port ${port})`));
  // --no-open also keeps System Settings closed (useful for scripted or test runs).
  else await printBanner(server, created && !flags.noOpen, flags.dryRun);

  if (!flags.service && (forceOpenEditor || (created && !flags.noOpen))) openInBrowser(`http://localhost:${port}/edit`);

  const shutdown = () => {
    server.close().finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

async function cmdQr(flags: Flags) {
  const port = configPort(flags);
  let url: string | null = null;
  const ping = await pingServer(port);
  if (ping) {
    try {
      url = (await editorApi<{ primaryUrl: string | null }>(port, 'state')).primaryUrl;
    } catch {
      /* fall through */
    }
  }
  if (!url) {
    const ip = primaryAddress();
    if (!ip) die(L('네트워크 주소를 찾지 못했어요. Wi-Fi에 연결돼 있나요?', 'No network address found. Are you on Wi-Fi?'));
    url = phoneUrl(ip, port, loadToken());
  }
  console.log('');
  if (!ping) console.log(c.yellow(L('  ⚠ 서버가 꺼져 있어요. 스캔하기 전에 phonedeck 을 실행하세요.', '  ⚠ The server is not running. Start it with: phonedeck')));
  console.log(L('  폰 카메라로 스캔하세요:', '  Scan with your phone camera:'));
  console.log('');
  await printQR(url);
  console.log(`  📱 ${c.cyan(url)}`);
  const ln = localName();
  if (ln) console.log(c.dim(`     ${phoneUrl(ln, port, '…').replace(/\?k=.*/, '')}  (mDNS)`));
  console.log('');
}

async function cmdEdit(flags: Flags) {
  const port = configPort(flags);
  if (await pingServer(port)) {
    openInBrowser(`http://localhost:${port}/edit`);
    console.log(L(`  ✏️  편집기를 열었어요: http://localhost:${port}/edit`, `  ✏️  Opened the editor: http://localhost:${port}/edit`));
    return;
  }
  await cmdStart(flags, true);
}

async function cmdStop(flags: Flags) {
  const port = configPort(flags);
  if (!(await pingServer(port))) {
    console.log(L('  서버가 실행 중이 아니에요.', '  The server is not running.'));
    return;
  }
  await editorApi(port, 'shutdown', 'POST').catch(() => {});
  console.log(c.green(L('  ✓ 서버를 껐어요.', '  ✓ Server stopped.')));
  const st = await service.status();
  if (st.installed) console.log(c.dim(L('    다음 로그인 때 다시 자동으로 켜져요. 완전히 끄려면: phonedeck service uninstall', '    It will start again at next login. To disable: phonedeck service uninstall')));
}

async function cmdToken(sub: string | undefined, flags: Flags) {
  if (sub !== 'reset') die(L('사용법: phonedeck token reset', 'Usage: phonedeck token reset'));
  const port = configPort(flags);
  if (await pingServer(port)) await editorApi(port, 'token/reset', 'POST');
  else resetToken();
  console.log(c.green(L('  ✓ 새 연결 키를 만들었어요. 폰에서 새 QR을 스캔하세요.', '  ✓ New pairing key. Scan the new QR code on your phone.')));
  await cmdQr(flags);
}

async function cmdService(sub: string | undefined, flags: Flags) {
  if (sub === 'install') {
    if (service.isEphemeralInstall() && !flags.force) {
      die(
        L(
          'npx로 실행 중이라 자동 실행을 설정할 수 없어요 (npx 폴더는 지워질 수 있어요).\n  먼저 설치하세요: npm install -g phonedeck  →  phonedeck service install',
          'Running from npx, whose cache can disappear.\n  Install first: npm install -g phonedeck  →  phonedeck service install',
        ),
      );
    }
    const port = configPort(flags);
    if (await pingServer(port)) {
      // Hand over to the background service.
      await editorApi(port, 'shutdown', 'POST').catch(() => {});
      await new Promise((r) => setTimeout(r, 500));
    }
    const p = await service.install();
    console.log(c.green(L(`  ✓ 자동 실행을 켰어요 (${service.serviceLabel()})`, `  ✓ PhoneDeck now starts at login (${service.serviceLabel()})`)));
    console.log(c.dim(`    ${p.file}`));
    console.log(c.dim(L(`    로그: ${logFile()}`, `    Log: ${logFile()}`)));
    if (process.platform === 'darwin') {
      console.log('');
      console.log(
        c.yellow(
          L(
            '  ⚠ 백그라운드에서는 node가 직접 키를 보내요. 손쉬운 사용 목록에 node를 추가해 주세요:',
            '  ⚠ In the background, node sends the keys itself. Add node to the Accessibility list:',
          ),
        ),
      );
      console.log(`    ${c.cyan(fs.realpathSync(p.node))}`);
      console.log(
        c.dim(
          L(
            '    (시스템 설정 → 개인정보 보호 및 보안 → 손쉬운 사용 → + → ⌘⇧G 로 위 경로 붙여넣기)\n    Node를 업데이트하면 경로가 바뀌어서 다시 추가해야 할 수 있어요.',
            '    (System Settings → Privacy & Security → Accessibility → + → ⌘⇧G and paste the path)\n    Updating Node can change this path; re-add it if keys stop working.',
          ),
        ),
      );
      run('open', ['x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility']).catch(() => {});
    }
    return;
  }
  if (sub === 'uninstall') {
    const r = await service.uninstall();
    const port = configPort(flags);
    if (await pingServer(port)) await editorApi(port, 'shutdown', 'POST').catch(() => {});
    console.log(r.removed ? c.green(L('  ✓ 자동 실행을 껐어요', '  ✓ Start-at-login removed')) : L('  자동 실행이 설정돼 있지 않았어요', '  Start-at-login was not set up'));
    return;
  }
  if (sub === 'status' || sub === undefined) {
    const st = await service.status();
    const running = await pingServer(configPort(flags));
    console.log(
      `  ${L('자동 실행', 'Start at login')}: ${st.installed ? c.green(L('켜짐', 'on')) : L('꺼짐', 'off')}${st.installed ? c.dim(`  (${st.file})`) : ''}`,
    );
    console.log(`  ${L('지금 실행 중', 'Running now')}: ${running ? c.green(L('예', 'yes')) : L('아니요', 'no')}`);
    return;
  }
  die(L('사용법: phonedeck service <install|uninstall|status>', 'Usage: phonedeck service <install|uninstall|status>'));
}

// ───────────────────────────── main
async function main() {
  const { cmd, flags } = parseArgs(process.argv.slice(2));
  if (flags.version) return console.log(VERSION);
  if (flags.help || cmd[0] === 'help') return console.log(HELP());

  switch (cmd[0] ?? 'start') {
    case 'start':
      return cmdStart(flags);
    case 'qr':
      return cmdQr(flags);
    case 'edit':
    case 'open':
      return cmdEdit(flags);
    case 'doctor':
      process.exitCode = await runDoctor(configPort(flags));
      return;
    case 'service':
      return cmdService(cmd[1], flags);
    case 'token':
      return cmdToken(cmd[1], flags);
    case 'stop':
      return cmdStop(flags);
    case 'config':
      return console.log((await import('./paths.js')).paths.config);
    default:
      console.log(HELP());
      die(L(`알 수 없는 명령: ${cmd[0]}`, `Unknown command: ${cmd[0]}`));
  }
}

main().catch((e) => {
  console.error(c.red(`✗ ${(e as Error).stack || e}`));
  process.exit(1);
});
