import type { Action } from '../config.js';
import { runShell, sleep } from '../exec.js';
import { L } from '../i18n.js';
import { parseCombo } from '../keys.js';
import { linuxExecutor } from './linux.js';
import { macExecutor } from './mac.js';
import { ActionError, type Executor, type LiveStates } from './types.js';
import { windowsExecutor } from './windows.js';

export { ActionError, type LiveStates };

export const executor: Executor =
  process.platform === 'darwin' ? macExecutor : process.platform === 'win32' ? windowsExecutor : linuxExecutor;

export interface ActionContext {
  dryRun: boolean;
  /** Ask connected phones to switch page (used for page steps triggered outside the phone). */
  goto?: (pageId: string) => void;
  log?: (line: string) => void;
}

export interface ActionResult {
  goto?: string;
  output?: string;
  /** New toggle state for mic / mute buttons. */
  state?: { kind: 'mic' | 'outputMute'; on: boolean };
}

const SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

export function describeAction(a: Action | null): string {
  if (!a) return '—';
  switch (a.type) {
    case 'hotkey':
      return `hotkey ${a.keys}`;
    case 'text':
      return `text "${a.text.slice(0, 24)}${a.text.length > 24 ? '…' : ''}"`;
    case 'app':
      return `app ${a.name}`;
    case 'url':
      return `url ${a.url}`;
    case 'shell':
      return `shell ${a.command.slice(0, 40)}${a.command.length > 40 ? '…' : ''}`;
    case 'media':
      return `media ${a.key}`;
    case 'volume':
      return `volume ${a.op}`;
    case 'mic':
      return 'mic toggle';
    case 'shortcut':
      return `shortcut "${a.name}"`;
    case 'page':
      return `page → ${a.page}`;
    case 'delay':
      return `delay ${a.ms}ms`;
    case 'multi':
      return `multi (${a.steps.length} steps)`;
  }
}

export async function executeAction(action: Action | null, ctx: ActionContext): Promise<ActionResult> {
  if (!action) return {};

  // Structural actions run even in dry-run mode.
  if (action.type === 'page') {
    return { goto: action.page };
  }
  if (action.type === 'delay') {
    await sleep(Math.min(10_000, Math.max(0, action.ms)));
    return {};
  }
  if (action.type === 'multi') {
    const result: ActionResult = {};
    for (const step of action.steps) {
      const r = await executeAction(step, ctx);
      if (r.goto) {
        result.goto = r.goto;
        ctx.goto?.(r.goto);
      }
      if (r.state) result.state = r.state;
      if (r.output) result.output = r.output;
    }
    return result;
  }

  if (ctx.dryRun) {
    ctx.log?.(`   (dry-run) ${describeAction(action)}`);
    return {};
  }

  switch (action.type) {
    case 'hotkey': {
      let combo;
      try {
        combo = parseCombo(action.keys);
      } catch (e) {
        throw new ActionError(L(`단축키 형식이 잘못됐어요: ${action.keys}`, `Invalid hotkey: ${action.keys}`), (e as Error).message);
      }
      await executor.hotkey(combo);
      return {};
    }
    case 'text':
      await executor.text(action.text);
      return {};
    case 'app':
      await executor.app(action.name);
      return {};
    case 'url':
      if (!SCHEME_RE.test(action.url)) {
        throw new ActionError(L('주소는 https:// 처럼 스킴으로 시작해야 해요', 'URL must start with a scheme like https://'));
      }
      await executor.url(action.url);
      return {};
    case 'shell': {
      if (!action.command.trim()) throw new ActionError(L('명령이 비어 있어요', 'Command is empty'));
      try {
        const output = await runShell(action.command, action.wait !== false);
        return { output: output.slice(0, 300) };
      } catch (e) {
        throw new ActionError((e as Error).message.slice(0, 300));
      }
    }
    case 'media':
      await executor.media(action.key);
      return {};
    case 'volume': {
      const muted = await executor.volume(action.op);
      return muted === undefined ? {} : { state: { kind: 'outputMute', on: muted } };
    }
    case 'mic': {
      const muted = await executor.mic();
      return { state: { kind: 'mic', on: muted } };
    }
    case 'shortcut':
      if (action.name.startsWith('-')) throw new ActionError('Invalid shortcut name');
      await executor.shortcut(action.name);
      return {};
  }
}
