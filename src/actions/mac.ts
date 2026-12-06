import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { MediaKey, VolumeOp } from '../config.js';
import { run } from '../exec.js';
import { L } from '../i18n.js';
import type { Combo } from '../keys.js';
import { readState, writeState } from '../paths.js';
import { ActionError, type Executor, type LiveStates } from './types.js';

/** ANSI virtual key codes – layout independent, so shortcuts work with Korean input too. */
const KEY_CODES: Record<string, number> = {
  a: 0, s: 1, d: 2, f: 3, h: 4, g: 5, z: 6, x: 7, c: 8, v: 9, b: 11, q: 12, w: 13, e: 14, r: 15,
  y: 16, t: 17, '1': 18, '2': 19, '3': 20, '4': 21, '6': 22, '5': 23, '=': 24, '9': 25, '7': 26,
  '-': 27, '8': 28, '0': 29, ']': 30, o: 31, u: 32, '[': 33, i: 34, p: 35, enter: 36, l: 37, j: 38,
  "'": 39, k: 40, ';': 41, '\\': 42, ',': 43, '/': 44, n: 45, m: 46, '.': 47, tab: 48, space: 49,
  '`': 50, backspace: 51, escape: 53, f17: 64, f18: 79, f19: 80, f20: 90, f5: 96, f6: 97, f7: 98,
  f3: 99, f8: 100, f9: 101, f11: 103, f13: 105, f16: 106, f14: 107, f10: 109, f12: 111, f15: 113,
  insert: 114, home: 115, pageup: 116, delete: 117, f4: 118, end: 119, f2: 120, pagedown: 121,
  f1: 122, left: 123, right: 124, down: 125, up: 126,
};

const MOD_NAMES: Record<string, string> = {
  cmd: 'command down',
  ctrl: 'control down',
  alt: 'option down',
  shift: 'shift down',
  win: 'command down',
};

/** NX_KEYTYPE_* values for hardware media keys. */
const NX_KEY: Record<MediaKey, number> = { playpause: 16, next: 17, prev: 18 };

const ACCESSIBILITY_HINT = () =>
  L(
    '시스템 설정 → 개인정보 보호 및 보안 → 손쉬운 사용에서 phonedeck을 실행한 앱(터미널 또는 node)을 허용해 주세요. `phonedeck doctor`로 확인할 수 있어요.',
    'Allow the app running phonedeck (Terminal or node) in System Settings → Privacy & Security → Accessibility. Run `phonedeck doctor` to check.',
  );

function friendly(err: unknown): ActionError {
  const msg = (err as Error)?.message ?? String(err);
  if (/1002|not allowed to send keystrokes|-25211|assistive access|not allowed assistive/i.test(msg)) {
    return new ActionError(L('손쉬운 사용 권한이 필요해요', 'Accessibility permission required'), ACCESSIBILITY_HINT());
  }
  if (/-1743|not authori[sz]ed to send apple events/i.test(msg)) {
    return new ActionError(
      L('자동화 권한이 필요해요', 'Automation permission required'),
      L(
        '시스템 설정 → 개인정보 보호 및 보안 → 자동화에서 System Events 제어를 허용해 주세요.',
        'Allow control of System Events in System Settings → Privacy & Security → Automation.',
      ),
    );
  }
  return new ActionError(msg.replace(/^.*execution error: /, '').replace(/\s*\(-?\d+\)\s*$/, ''));
}

async function osa(script: string, args: string[] = [], language?: 'JavaScript'): Promise<string> {
  try {
    const { stdout } = await run('osascript', [...(language ? ['-l', language] : []), '-e', script, ...args], {
      timeout: 15_000,
    });
    return stdout.trim();
  } catch (e) {
    throw friendly(e);
  }
}

const TEXT_SCRIPT = `on run argv
  set newText to item 1 of argv
  set oldClip to missing value
  try
    set oldClip to the clipboard as text
  end try
  set the clipboard to newText
  delay 0.05
  tell application "System Events" to key code 9 using {command down}
  delay 0.3
  if oldClip is not missing value then set the clipboard to oldClip
end run`;

// Posts a hardware media-key event (works for Music, Spotify, browsers…).
// Note: `ev.CGEvent` bridges to an empty event in JXA on recent macOS;
// `performSelector('CGEvent')` returns the real CGEventRef (type 14).
const MEDIA_SCRIPT = `ObjC.import('Cocoa');
ObjC.import('CoreGraphics');
ObjC.import('ApplicationServices');
function run(argv) {
  // CGEventPost fails silently without Accessibility – report it instead.
  if (!$.AXIsProcessTrusted()) throw new Error('not allowed assistive access');
  var key = parseInt(argv[0], 10);
  [true, false].forEach(function (down) {
    var ev = $.NSEvent.otherEventWithTypeLocationModifierFlagsTimestampWindowNumberContextSubtypeData1Data2(
      14, $.NSMakePoint(0, 0), down ? 0xa00 : 0xb00, 0, 0, null, 8, (key << 16) | ((down ? 0xa : 0xb) << 8), -1);
    var cg = ev.performSelector('CGEvent');
    if ($.CGEventGetType(cg) !== 14) throw new Error('could not build media key event');
    $.CGEventPost(0, cg);
  });
  return 'ok';
}`;

const READ_VOLUME_SCRIPT = `set s to get volume settings
set o to output muted of s
set i to input volume of s
set v to output volume of s
return (o as text) & "," & (i as text) & "," & (v as text)`;

interface VolumeInfo {
  outputMuted: boolean | undefined;
  inputVolume: number | null;
  outputVolume: number | null;
}

async function readVolume(): Promise<VolumeInfo> {
  const out = await osa(READ_VOLUME_SCRIPT);
  const [o, i, v] = out.split(',');
  const num = (s: string) => (/^\d+$/.test(s?.trim()) ? Number(s.trim()) : null);
  return {
    outputMuted: o === 'true' ? true : o === 'false' ? false : undefined,
    inputVolume: num(i),
    outputVolume: num(v),
  };
}

export const macExecutor: Executor = {
  async hotkey(combo: Combo) {
    const code = KEY_CODES[combo.key];
    if (code === undefined) throw new ActionError(L(`지원하지 않는 키: ${combo.key}`, `Unsupported key: ${combo.key}`));
    const mods = combo.mods.map((m) => MOD_NAMES[m]);
    const using = mods.length ? ` using {${[...new Set(mods)].join(', ')}}` : '';
    await osa(`tell application "System Events" to key code ${code}${using}`);
  },

  async text(text: string) {
    await osa(TEXT_SCRIPT, [text]);
  },

  async app(name: string) {
    if (!name.trim()) throw new ActionError(L('앱 이름이 비어 있어요', 'App name is empty'));
    try {
      await run('open', ['-a', name], { timeout: 10_000 });
    } catch {
      throw new ActionError(L(`앱을 찾을 수 없어요: ${name}`, `App not found: ${name}`));
    }
  },

  async url(url: string) {
    try {
      await run('open', [url], { timeout: 10_000 });
    } catch (e) {
      throw new ActionError((e as Error).message);
    }
  },

  async media(key: MediaKey) {
    await osa(MEDIA_SCRIPT, [String(NX_KEY[key])], 'JavaScript');
  },

  async volume(op: VolumeOp) {
    if (op === 'mute') {
      const out = await osa(`set m to output muted of (get volume settings)
if m is missing value then return "na"
set volume output muted (not m)
return (not m) as text`);
      if (out === 'na') throw new ActionError(L('이 출력 장치는 음소거를 지원하지 않아요', 'This output device cannot be muted'));
      return out === 'true';
    }
    await macExecutor.volumeStep(op === 'up' ? 6 : -6);
    return undefined;
  },

  async volumeStep(delta: number) {
    const out = await osa(`set v to output volume of (get volume settings)
if v is missing value then return "na"
set n to v + (${Math.round(delta)})
if n > 100 then set n to 100
if n < 0 then set n to 0
set volume output volume n
if n > 0 then set volume output muted false
return n as text`);
    if (out === 'na') throw new ActionError(L('이 출력 장치는 볼륨을 바꿀 수 없어요', 'This output device has no volume control'));
    return Number(out);
  },

  async mic() {
    const { inputVolume } = await readVolume();
    if (inputVolume === null) throw new ActionError(L('마이크(입력 장치)를 찾을 수 없어요', 'No microphone (input device) found'));
    if (inputVolume > 0) {
      writeState({ micLevel: inputVolume });
      await osa('set volume input volume 0');
      return true;
    }
    const saved = Number(readState().micLevel);
    const level = Number.isFinite(saved) && saved > 0 ? saved : 75;
    await osa(`set volume input volume ${Math.round(level)}`);
    return false;
  },

  async shortcut(name: string) {
    if (!name.trim()) throw new ActionError(L('단축어 이름이 비어 있어요', 'Shortcut name is empty'));
    try {
      await run('shortcuts', ['run', name], { timeout: 120_000 });
    } catch (e) {
      const msg = (e as Error).message;
      throw new ActionError(
        /couldn.t find|not found|찾을 수/i.test(msg) ? L(`단축어를 찾을 수 없어요: ${name}`, `Shortcut not found: ${name}`) : msg,
      );
    }
  },

  async readStates(): Promise<LiveStates> {
    const v = await readVolume();
    return {
      outputMuted: v.outputMuted,
      micMuted: v.inputVolume === null ? undefined : v.inputVolume === 0,
      volume: v.outputVolume ?? undefined,
    };
  },

  async listShortcuts() {
    const { stdout } = await run('shortcuts', ['list'], { timeout: 15_000 });
    return stdout
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));
  },

  async listApps() {
    const dirs = ['/Applications', '/Applications/Utilities', '/System/Applications', '/System/Applications/Utilities', path.join(os.homedir(), 'Applications')];
    const names = new Set<string>();
    for (const dir of dirs) {
      try {
        for (const f of fs.readdirSync(dir)) if (f.endsWith('.app')) names.add(f.slice(0, -4));
      } catch {
        /* ignore */
      }
    }
    names.add('Finder');
    return [...names].sort((a, b) => a.localeCompare(b));
  },
};

/** Exported for doctor: is the process tree allowed to send keystrokes? */
export async function macAccessibilityTrusted(): Promise<boolean | null> {
  try {
    const out = await run('osascript', ['-l', 'JavaScript', '-e', "ObjC.import('ApplicationServices'); $.AXIsProcessTrusted()"], {
      timeout: 5000,
    });
    return out.stdout.trim() === 'true';
  } catch {
    return null;
  }
}

export { MEDIA_SCRIPT, TEXT_SCRIPT, READ_VOLUME_SCRIPT };
