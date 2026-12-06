import crypto from 'node:crypto';
import fs from 'node:fs';
import YAML from 'yaml';
import { defaultConfig } from './defaults.js';
import { L } from './i18n.js';
import { ensureHome, paths, writeFileAtomic } from './paths.js';

export type MediaKey = 'playpause' | 'next' | 'prev';
export type VolumeOp = 'up' | 'down' | 'mute';

export type Action =
  | { type: 'hotkey'; keys: string }
  | { type: 'text'; text: string }
  | { type: 'app'; name: string }
  | { type: 'url'; url: string }
  | { type: 'shell'; command: string; wait?: boolean }
  | { type: 'media'; key: MediaKey }
  | { type: 'volume'; op: VolumeOp }
  | { type: 'mic' }
  | { type: 'shortcut'; name: string }
  | { type: 'page'; page: string }
  | { type: 'delay'; ms: number }
  | { type: 'multi'; steps: Action[] };

export type ActionType = Action['type'];

export const ACTION_TYPES: ActionType[] = [
  'hotkey',
  'text',
  'app',
  'url',
  'shell',
  'media',
  'volume',
  'mic',
  'shortcut',
  'page',
  'delay',
  'multi',
];

export type ImageFit = 'cover' | 'contain';
export type LabelPos = 'bottom' | 'top' | 'hidden';
export type ColorMode = 'background' | 'icon';

export interface Button {
  id: string;
  label: string;
  /** Emoji or short text. */
  icon: string;
  /** Built-in icon name (see web/glyphs.json). Wins over `icon`. */
  glyph?: string;
  /** Uploaded picture in ~/.phonedeck/images. Wins over `glyph` and `icon`. */
  image?: string;
  /** How the picture fills the key (default cover). */
  fit?: ImageFit;
  /** Where the label goes (default bottom). */
  labelPos?: LabelPos;
  color: string;
  /** Paint the colour on the key (default) or on the icon over a dark key. */
  colorMode?: ColorMode;
  action: Action | null;
}

export interface Page {
  id: string;
  name: string;
  buttons: (Button | null)[];
}

/** A column count, or 'auto' to make the keys as large as the screen allows. */
export type Columns = number | 'auto';

export interface DeckConfig {
  version: 1;
  port: number;
  columns: Columns;
  landscapeColumns: Columns;
  /** Show the volume dial next to the keys. */
  knob: boolean;
  pages: Page[];
}

export const DEFAULT_PORT = 7777;
const MAX_PAGES = 30;
const MAX_BUTTONS = 64;

export const newId = () => crypto.randomBytes(4).toString('hex');

const str = (v: unknown, max = 2000) => (typeof v === 'string' ? v.slice(0, max) : v == null ? '' : String(v).slice(0, max));
const int = (v: unknown, def: number, min: number, max: number) => {
  const n = typeof v === 'number' ? v : parseInt(String(v), 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : def;
};
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;
export const GLYPH_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
export const IMAGE_RE = /^[a-f0-9]{16,64}\.(png|jpg|webp|gif)$/;
const columns = (v: unknown, max: number): Columns => (v === 'auto' || v == null || v === '' || v === 0 ? 'auto' : int(v, 3, 1, max));

function normalizeAction(raw: unknown, where: string, errors: string[], depth = 0): Action | null {
  if (raw == null) return null;
  if (!isObj(raw)) {
    errors.push(`${where}: action must be an object`);
    return null;
  }
  const t = raw.type;
  switch (t) {
    case 'hotkey':
      return { type: 'hotkey', keys: str(raw.keys, 100) };
    case 'text':
      return { type: 'text', text: str(raw.text, 20_000) };
    case 'app':
      return { type: 'app', name: str(raw.name, 300) };
    case 'url':
      return { type: 'url', url: str(raw.url, 4000) };
    case 'shell': {
      const a: Action = { type: 'shell', command: str(raw.command, 20_000) };
      if (raw.wait === false) a.wait = false;
      return a;
    }
    case 'media': {
      const key = raw.key === 'next' || raw.key === 'prev' ? raw.key : 'playpause';
      return { type: 'media', key };
    }
    case 'volume': {
      const op = raw.op === 'up' || raw.op === 'down' ? raw.op : 'mute';
      return { type: 'volume', op };
    }
    case 'mic':
      return { type: 'mic' };
    case 'shortcut':
      return { type: 'shortcut', name: str(raw.name, 300) };
    case 'page':
      return { type: 'page', page: str(raw.page, 100) };
    case 'delay':
      return { type: 'delay', ms: int(raw.ms, 300, 0, 10_000) };
    case 'multi': {
      if (depth > 0) {
        errors.push(`${where}: multi actions cannot be nested`);
        return null;
      }
      const steps = Array.isArray(raw.steps) ? raw.steps : [];
      return {
        type: 'multi',
        steps: steps
          .slice(0, 50)
          .map((s, i) => normalizeAction(s, `${where}.steps[${i}]`, errors, depth + 1))
          .filter((s): s is Action => s !== null),
      };
    }
    default:
      errors.push(`${where}: unknown action type "${String(t)}"`);
      return null;
  }
}

export interface NormalizeResult {
  config: DeckConfig;
  errors: string[];
  /** True when ids had to be generated or fixed (worth writing back to disk). */
  changed: boolean;
}

export function normalizeConfig(raw: unknown): NormalizeResult {
  const errors: string[] = [];
  let changed = false;
  const r = isObj(raw) ? raw : {};
  if (!isObj(raw)) errors.push('config must be an object');

  const usedPageIds = new Set<string>();
  const usedButtonIds = new Set<string>();

  const rawPages = Array.isArray(r.pages) ? r.pages.slice(0, MAX_PAGES) : [];
  const pages: Page[] = rawPages.map((p, pi) => {
    const po = isObj(p) ? p : {};
    let id = str(po.id, 64).trim();
    if (!id || usedPageIds.has(id)) {
      id = `page-${newId()}`;
      changed = true;
    }
    usedPageIds.add(id);
    const rawButtons = Array.isArray(po.buttons) ? po.buttons.slice(0, MAX_BUTTONS) : [];
    const buttons = rawButtons.map((b, bi): Button | null => {
      if (b == null) return null;
      if (!isObj(b)) {
        errors.push(`pages[${pi}].buttons[${bi}]: must be an object or null`);
        return null;
      }
      let bid = str(b.id, 64).trim();
      if (!bid || usedButtonIds.has(bid)) {
        bid = newId();
        changed = true;
      }
      usedButtonIds.add(bid);
      const color = str(b.color, 16);
      const button: Button = {
        id: bid,
        label: str(b.label, 60),
        icon: str(b.icon, 16),
        color: COLOR_RE.test(color) ? color : '',
        action: normalizeAction(b.action, `pages[${pi}].buttons[${bi}]`, errors),
      };
      // Optional look fields are only written when they differ from the default.
      const glyph = str(b.glyph, 48);
      if (glyph && GLYPH_RE.test(glyph)) button.glyph = glyph;
      const image = str(b.image, 80);
      if (image) {
        if (IMAGE_RE.test(image)) button.image = image;
        else errors.push(`pages[${pi}].buttons[${bi}]: invalid image name "${image}"`);
      }
      if (b.fit === 'contain') button.fit = 'contain';
      if (b.labelPos === 'top' || b.labelPos === 'hidden') button.labelPos = b.labelPos;
      if (b.colorMode === 'icon') button.colorMode = 'icon';
      return button;
    });
    return { id, name: str(po.name, 40) || `Page ${pi + 1}`, buttons };
  });

  if (pages.length === 0) {
    pages.push({ id: 'main', name: L('메인', 'Main'), buttons: [] });
    changed = true;
  }

  // Page links must point to an existing page.
  const pageIds = new Set(pages.map((p) => p.id));
  const checkLinks = (a: Action | null, where: string) => {
    if (!a) return;
    if (a.type === 'page' && !pageIds.has(a.page)) errors.push(`${where}: page "${a.page}" does not exist`);
    if (a.type === 'multi') a.steps.forEach((s, i) => checkLinks(s, `${where}.steps[${i}]`));
  };
  pages.forEach((p, pi) => p.buttons.forEach((b, bi) => b && checkLinks(b.action, `pages[${pi}].buttons[${bi}]`)));

  return {
    config: {
      version: 1,
      port: int(r.port, DEFAULT_PORT, 1024, 65535),
      columns: columns(r.columns, 8),
      landscapeColumns: columns(r.landscapeColumns, 12),
      knob: r.knob !== false,
      pages,
    },
    errors,
    changed,
  };
}

const HEADER = () =>
  L(
    ` PhoneDeck 설정 파일
 - 컴퓨터 브라우저에서 편집하는 게 가장 쉬워요:  phonedeck edit
 - 직접 고쳐도 저장하는 순간 폰에 바로 반영돼요.
 동작(action) 종류:
   hotkey   { keys: "cmd+shift+4" }        단축키 (mod = 맥은 cmd, 그 외 ctrl)
   text     { text: "안녕하세요" }           글자 입력 (클립보드로 붙여넣기)
   app      { name: "Safari" }             앱 열기
   url      { url: "https://..." }         주소 열기
   shell    { command: "...", wait: true } 이 컴퓨터에서 명령 실행
   media    { key: playpause | next | prev }
   volume   { op: up | down | mute }
   mic      {}                             마이크 음소거 켜기/끄기 (macOS, Linux)
   shortcut { name: "단축어 이름" }          macOS 단축어 실행
   page     { page: "페이지 id" }            폰 화면의 페이지 이동
   multi    { steps: [ ...동작, { type: delay, ms: 300 } ] }
 버튼 모양:
   glyph: mic              기본 아이콘 (편집기의 아이콘 탭에서 고르기)
   image: 1a2b….png         올린 사진 (~/.phonedeck/images)
   fit: contain            사진을 잘리지 않게 (기본은 꽉 채우기)
   labelPos: top | hidden  이름 위치 (기본 아래)
   colorMode: icon         색을 배경 대신 아이콘에
 columns / landscapeColumns: auto 또는 칸 수,  knob: false 로 볼륨 다이얼 숨기기`,
    ` PhoneDeck config
 - The easiest way to edit this is in your browser:  phonedeck edit
 - Manual edits are picked up live and pushed to your phone.
 Action types:
   hotkey   { keys: "cmd+shift+4" }        keyboard shortcut (mod = cmd on macOS, ctrl elsewhere)
   text     { text: "Hello" }              type text (pasted via clipboard)
   app      { name: "Safari" }             open an app
   url      { url: "https://..." }         open a URL
   shell    { command: "...", wait: true } run a command on this computer
   media    { key: playpause | next | prev }
   volume   { op: up | down | mute }
   mic      {}                             toggle microphone mute (macOS, Linux)
   shortcut { name: "My Shortcut" }        run a macOS Shortcut
   page     { page: "page id" }            switch page on the phone
   multi    { steps: [ ...actions, { type: delay, ms: 300 } ] }
 Key look:
   glyph: mic              built-in icon (pick one in the editor's Icons tab)
   image: 1a2b….png         uploaded picture (~/.phonedeck/images)
   fit: contain            show the whole picture (default: fill the key)
   labelPos: top | hidden  label position (default bottom)
   colorMode: icon         colour the icon instead of the key
 columns / landscapeColumns: auto or a number,  knob: false hides the volume dial`,
  );

export function serializeConfig(config: DeckConfig): string {
  const doc = new YAML.Document(config);
  doc.commentBefore = HEADER();
  return doc.toString({ lineWidth: 0 });
}

export function saveConfig(config: DeckConfig): void {
  ensureHome();
  writeFileAtomic(paths.config, serializeConfig(config));
}

export interface LoadResult {
  config: DeckConfig;
  created: boolean;
  errors: string[];
}

/** Load the config from disk, creating a platform-specific default on first run. */
export function loadConfig(): LoadResult {
  ensureHome();
  if (!fs.existsSync(paths.config)) {
    // Normalize so the in-memory copy matches what a re-read from disk produces.
    const { config } = normalizeConfig(defaultConfig(process.platform));
    saveConfig(config);
    return { config, created: true, errors: [] };
  }
  const text = fs.readFileSync(paths.config, 'utf8');
  let raw: unknown;
  try {
    raw = YAML.parse(text);
  } catch (e) {
    throw new Error(`${paths.config}: ${(e as Error).message}`);
  }
  const { config, errors, changed } = normalizeConfig(raw);
  if (changed) saveConfig(config);
  return { config, created: false, errors };
}

export function findButton(config: DeckConfig, id: string): { button: Button; page: Page } | null {
  for (const page of config.pages) {
    for (const b of page.buttons) if (b && b.id === id) return { button: b, page };
  }
  return null;
}
