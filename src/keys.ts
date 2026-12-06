/**
 * Hotkey parsing shared by every platform.
 *
 *   "cmd+shift+4"   "ctrl+alt+delete"   "mod+c"  (mod = cmd on macOS, ctrl elsewhere)
 */

export type Mod = 'cmd' | 'ctrl' | 'alt' | 'shift' | 'win';

export interface Combo {
  mods: Mod[];
  key: string;
}

const MOD_ALIASES: Record<string, Mod | 'mod'> = {
  cmd: 'cmd',
  command: 'cmd',
  '⌘': 'cmd',
  meta: 'cmd',
  ctrl: 'ctrl',
  control: 'ctrl',
  ctl: 'ctrl',
  '⌃': 'ctrl',
  alt: 'alt',
  option: 'alt',
  opt: 'alt',
  '⌥': 'alt',
  shift: 'shift',
  '⇧': 'shift',
  win: 'win',
  windows: 'win',
  super: 'win',
  mod: 'mod',
};

const KEY_ALIASES: Record<string, string> = {
  return: 'enter',
  enter: 'enter',
  tab: 'tab',
  space: 'space',
  spacebar: 'space',
  esc: 'escape',
  escape: 'escape',
  backspace: 'backspace',
  bksp: 'backspace',
  delete: 'delete',
  del: 'delete',
  forwarddelete: 'delete',
  up: 'up',
  down: 'down',
  left: 'left',
  right: 'right',
  arrowup: 'up',
  arrowdown: 'down',
  arrowleft: 'left',
  arrowright: 'right',
  home: 'home',
  end: 'end',
  pageup: 'pageup',
  pgup: 'pageup',
  pagedown: 'pagedown',
  pgdn: 'pagedown',
  insert: 'insert',
  minus: '-',
  dash: '-',
  hyphen: '-',
  equal: '=',
  equals: '=',
  comma: ',',
  period: '.',
  dot: '.',
  slash: '/',
  backslash: '\\',
  semicolon: ';',
  quote: "'",
  apostrophe: "'",
  backquote: '`',
  backtick: '`',
  grave: '`',
  leftbracket: '[',
  bracketleft: '[',
  rightbracket: ']',
  bracketright: ']',
};

const NAMED_KEYS = new Set([
  'enter',
  'tab',
  'space',
  'escape',
  'backspace',
  'delete',
  'up',
  'down',
  'left',
  'right',
  'home',
  'end',
  'pageup',
  'pagedown',
  'insert',
]);
const PUNCT = new Set(['-', '=', ',', '.', '/', '\\', ';', "'", '`', '[', ']']);

export function isValidKey(key: string): boolean {
  return /^[a-z0-9]$/.test(key) || /^f([1-9]|1[0-9]|20)$/.test(key) || NAMED_KEYS.has(key) || PUNCT.has(key);
}

const MOD_ORDER: Mod[] = ['ctrl', 'alt', 'shift', 'cmd', 'win'];

export function parseCombo(input: string, platform: NodeJS.Platform = process.platform): Combo {
  const raw = String(input ?? '').trim();
  if (!raw) throw new Error('empty hotkey');
  const parts = raw
    .split('+')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);
  if (raw.endsWith('++')) parts.push('='); // "cmd++" → cmd+= (the plus key)
  if (parts.length === 0) throw new Error(`invalid hotkey "${input}"`);

  const keyToken = parts[parts.length - 1];
  const mods = new Set<Mod>();
  for (const token of parts.slice(0, -1)) {
    const m = MOD_ALIASES[token];
    if (!m) throw new Error(`unknown modifier "${token}" in "${input}"`);
    if (m === 'mod') mods.add(platform === 'darwin' ? 'cmd' : 'ctrl');
    else if (m === 'cmd' && platform !== 'darwin') mods.add('ctrl');
    else if (m === 'win' && platform === 'darwin') mods.add('cmd');
    else mods.add(m);
  }

  if (MOD_ALIASES[keyToken] && parts.length === 1) {
    throw new Error(`hotkey "${input}" has only a modifier`);
  }
  const key = KEY_ALIASES[keyToken] ?? keyToken;
  if (!isValidKey(key)) throw new Error(`unknown key "${keyToken}" in "${input}"`);

  return { mods: MOD_ORDER.filter((m) => mods.has(m)), key };
}

export function formatCombo(c: Combo): string {
  return [...c.mods, c.key].join('+');
}
