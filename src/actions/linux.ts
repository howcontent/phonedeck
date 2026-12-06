import { spawn } from 'node:child_process';
import type { MediaKey, VolumeOp } from '../config.js';
import { has, run } from '../exec.js';
import { L } from '../i18n.js';
import type { Combo } from '../keys.js';
import { ActionError, type Executor, type LiveStates } from './types.js';

const XKEY: Record<string, string> = {
  enter: 'Return', tab: 'Tab', space: 'space', escape: 'Escape', backspace: 'BackSpace', delete: 'Delete',
  insert: 'Insert', up: 'Up', down: 'Down', left: 'Left', right: 'Right', home: 'Home', end: 'End',
  pageup: 'Prior', pagedown: 'Next', '-': 'minus', '=': 'equal', ',': 'comma', '.': 'period', '/': 'slash',
  '\\': 'backslash', ';': 'semicolon', "'": 'apostrophe', '`': 'grave', '[': 'bracketleft', ']': 'bracketright',
};
const XMOD: Record<string, string> = { ctrl: 'ctrl', alt: 'alt', shift: 'shift', win: 'super', cmd: 'ctrl' };

async function xdotool(args: string[]) {
  if (!(await has('xdotool'))) {
    throw new ActionError(
      L('xdotool이 필요해요', 'xdotool is required'),
      L('sudo apt install xdotool (Wayland에서는 동작하지 않을 수 있어요)', 'sudo apt install xdotool (may not work on Wayland)'),
    );
  }
  await run('xdotool', args);
}

/** Default output volume in percent (first channel). */
async function sinkVolume(): Promise<number | undefined> {
  try {
    const m = (await pactl(['get-sink-volume', '@DEFAULT_SINK@'])).match(/(\d+)%/);
    return m ? Number(m[1]) : undefined;
  } catch {
    return undefined;
  }
}

async function pactl(args: string[]): Promise<string> {
  if (!(await has('pactl'))) throw new ActionError(L('pactl(PulseAudio/PipeWire)이 필요해요', 'pactl (PulseAudio/PipeWire) is required'));
  return (await run('pactl', args)).stdout;
}

export const linuxExecutor: Executor = {
  async hotkey(c: Combo) {
    const key = XKEY[c.key] ?? c.key;
    await xdotool(['key', '--clearmodifiers', [...c.mods.map((m) => XMOD[m]), key].join('+')]);
  },

  async text(text: string) {
    await xdotool(['type', '--delay', '4', '--', text]);
  },

  async app(name: string) {
    const child = spawn(name, [], { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
  },

  async url(url: string) {
    await run('xdg-open', [url]);
  },

  async media(key: MediaKey) {
    const map = { playpause: 'play-pause', next: 'next', prev: 'previous' };
    if (await has('playerctl')) {
      await run('playerctl', [map[key]]);
      return;
    }
    const xk = { playpause: 'XF86AudioPlay', next: 'XF86AudioNext', prev: 'XF86AudioPrev' };
    await xdotool(['key', xk[key]]);
  },

  async volume(op: VolumeOp) {
    if (op === 'mute') {
      await pactl(['set-sink-mute', '@DEFAULT_SINK@', 'toggle']);
      const out = await pactl(['get-sink-mute', '@DEFAULT_SINK@']);
      return /yes/i.test(out);
    }
    await pactl(['set-sink-volume', '@DEFAULT_SINK@', op === 'up' ? '+5%' : '-5%']);
    return undefined;
  },

  async volumeStep(delta: number) {
    const d = Math.round(delta);
    await pactl(['set-sink-volume', '@DEFAULT_SINK@', `${d >= 0 ? '+' : '-'}${Math.abs(d)}%`]);
    const level = await sinkVolume();
    if (level !== undefined && level > 100) {
      await pactl(['set-sink-volume', '@DEFAULT_SINK@', '100%']);
      return 100;
    }
    return level;
  },

  async mic() {
    await pactl(['set-source-mute', '@DEFAULT_SOURCE@', 'toggle']);
    return /yes/i.test(await pactl(['get-source-mute', '@DEFAULT_SOURCE@']));
  },

  async shortcut(): Promise<void> {
    throw new ActionError(L('단축어 동작은 macOS 전용이에요', 'Shortcuts actions are macOS only'));
  },

  async readStates(): Promise<LiveStates> {
    if (!(await has('pactl'))) return {};
    try {
      const [sink, source, volume] = await Promise.all([
        pactl(['get-sink-mute', '@DEFAULT_SINK@']),
        pactl(['get-source-mute', '@DEFAULT_SOURCE@']),
        sinkVolume(),
      ]);
      return { outputMuted: /yes/i.test(sink), micMuted: /yes/i.test(source), volume };
    } catch {
      return {};
    }
  },

  async listShortcuts() {
    return [];
  },

  async listApps() {
    return ['firefox', 'google-chrome', 'code', 'nautilus', 'gnome-terminal', 'spotify'];
  },
};
