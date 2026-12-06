import type { Action, Button, DeckConfig } from './config.js';
import { DEFAULT_PORT, newId } from './config.js';
import { L } from './i18n.js';

interface Look {
  /** Colour the icon on a dark key instead of filling the key. */
  iconColor?: boolean;
}

const b = (glyph: string, label: string, action: Action | null, color = '', look: Look = {}): Button => {
  const button: Button = { id: newId(), icon: '', glyph, label, color, action };
  if (look.iconColor) button.colorMode = 'icon';
  return button;
};

/** Saturated "backlit LCD" colours. */
const C = {
  blue: '#2f6bff',
  cyan: '#06b6d4',
  teal: '#0d9488',
  green: '#22c55e',
  yellow: '#eab308',
  orange: '#f97316',
  red: '#ef4444',
  pink: '#ec4899',
  purple: '#8b5cf6',
  slate: '#334155',
};
const ICON = { iconColor: true };

const base = (pages: DeckConfig['pages']): DeckConfig => ({
  version: 1,
  port: DEFAULT_PORT,
  columns: 'auto',
  landscapeColumns: 'auto',
  knob: true,
  pages,
});

/** First-run deck, tuned per operating system so every key works out of the box. */
export function defaultConfig(platform: NodeJS.Platform): DeckConfig {
  const media: Button[] = [
    b('play', L('재생/정지', 'Play/Pause'), { type: 'media', key: 'playpause' }, C.purple),
    b('skip-back', L('이전 곡', 'Previous'), { type: 'media', key: 'prev' }, C.purple, ICON),
    b('skip-forward', L('다음 곡', 'Next'), { type: 'media', key: 'next' }, C.purple, ICON),
  ];
  const mute = b('volume-x', L('음소거', 'Mute'), { type: 'volume', op: 'mute' }, C.slate);
  const toWork = b('folder', L('작업 페이지', 'Work page'), { type: 'page', page: 'work' }, C.teal);
  const toMain = b('arrow-left', L('메인으로', 'Back'), { type: 'page', page: 'main' }, C.teal);
  const github = b('globe', 'GitHub', { type: 'url', url: 'https://github.com' }, C.green);
  const greeting = b(
    'message-square',
    L('인사말 입력', 'Type greeting'),
    { type: 'text', text: L('안녕하세요! 확인 후 답변드리겠습니다.', 'Hi! I will get back to you shortly.') },
    C.green,
  );

  if (platform === 'darwin') {
    return base([
      {
        id: 'main',
        name: L('메인', 'Main'),
        buttons: [
          b('copy', L('복사', 'Copy'), { type: 'hotkey', keys: 'cmd+c' }, C.blue),
          b('clipboard-paste', L('붙여넣기', 'Paste'), { type: 'hotkey', keys: 'cmd+v' }, C.blue),
          b('undo-2', L('실행 취소', 'Undo'), { type: 'hotkey', keys: 'cmd+z' }, C.blue, ICON),
          ...media,
          mute,
          b('mic', L('마이크', 'Mic'), { type: 'mic' }, C.red),
          b('camera', L('화면 캡처', 'Screenshot'), { type: 'hotkey', keys: 'cmd+shift+4' }, C.orange),
          b('layout-grid', L('미션 컨트롤', 'Mission Control'), { type: 'hotkey', keys: 'ctrl+up' }, C.orange, ICON),
          b('search', 'Spotlight', { type: 'hotkey', keys: 'cmd+space' }, C.cyan, ICON),
          b('smile', L('이모지', 'Emoji'), { type: 'hotkey', keys: 'ctrl+cmd+space' }, C.yellow),
          b('lock', L('화면 잠금', 'Lock screen'), { type: 'hotkey', keys: 'ctrl+cmd+q' }),
          github,
          toWork,
        ],
      },
      {
        id: 'work',
        name: L('작업', 'Work'),
        buttons: [
          toMain,
          b('square-terminal', L('터미널', 'Terminal'), { type: 'app', name: 'Terminal' }, C.slate),
          b('folder-open', 'Finder', { type: 'app', name: 'Finder' }, C.blue),
          b('notebook-pen', L('메모', 'Notes'), { type: 'app', name: 'Notes' }, C.yellow),
          b('download', L('다운로드 폴더', 'Downloads'), { type: 'shell', command: 'open ~/Downloads' }, C.cyan, ICON),
          b('clock', L('시각 복사', 'Copy time'), { type: 'shell', command: 'date "+%Y-%m-%d %H:%M" | tr -d "\\n" | pbcopy' }, C.teal, ICON),
          greeting,
          b(
            'rocket',
            L('작업 시작', 'Start work'),
            {
              type: 'multi',
              steps: [
                { type: 'app', name: 'Terminal' },
                { type: 'delay', ms: 400 },
                { type: 'url', url: 'https://github.com' },
              ],
            },
            C.pink,
          ),
          b('eye-off', L('다른 앱 가리기', 'Hide others'), { type: 'hotkey', keys: 'cmd+alt+h' }),
        ],
      },
    ]);
  }

  if (platform === 'win32') {
    return base([
      {
        id: 'main',
        name: L('메인', 'Main'),
        buttons: [
          b('copy', L('복사', 'Copy'), { type: 'hotkey', keys: 'ctrl+c' }, C.blue),
          b('clipboard-paste', L('붙여넣기', 'Paste'), { type: 'hotkey', keys: 'ctrl+v' }, C.blue),
          b('undo-2', L('실행 취소', 'Undo'), { type: 'hotkey', keys: 'ctrl+z' }, C.blue, ICON),
          ...media,
          mute,
          b('scissors', L('화면 캡처', 'Snip'), { type: 'hotkey', keys: 'win+shift+s' }, C.orange),
          b('monitor', L('바탕 화면', 'Desktop'), { type: 'hotkey', keys: 'win+d' }, C.orange, ICON),
          b('search', L('검색', 'Search'), { type: 'hotkey', keys: 'win+s' }, C.cyan, ICON),
          b('smile', L('이모지', 'Emoji'), { type: 'hotkey', keys: 'win+.' }, C.yellow),
          b('folder-open', L('탐색기', 'Explorer'), { type: 'hotkey', keys: 'win+e' }, C.blue),
          b('lock', L('화면 잠금', 'Lock'), { type: 'hotkey', keys: 'win+l' }),
          github,
          toWork,
        ],
      },
      {
        id: 'work',
        name: L('작업', 'Work'),
        buttons: [
          toMain,
          b('notebook-pen', L('메모장', 'Notepad'), { type: 'app', name: 'notepad' }, C.yellow),
          b('calculator', L('계산기', 'Calculator'), { type: 'app', name: 'calc' }, C.slate),
          b('settings', L('설정', 'Settings'), { type: 'url', url: 'ms-settings:' }, C.slate, ICON),
          greeting,
          b('activity', L('작업 관리자', 'Task Manager'), { type: 'hotkey', keys: 'ctrl+shift+escape' }, C.red),
        ],
      },
    ]);
  }

  return base([
    {
      id: 'main',
      name: L('메인', 'Main'),
      buttons: [
        b('copy', L('복사', 'Copy'), { type: 'hotkey', keys: 'ctrl+c' }, C.blue),
        b('clipboard-paste', L('붙여넣기', 'Paste'), { type: 'hotkey', keys: 'ctrl+v' }, C.blue),
        b('undo-2', L('실행 취소', 'Undo'), { type: 'hotkey', keys: 'ctrl+z' }, C.blue, ICON),
        ...media,
        mute,
        b('mic', L('마이크', 'Mic'), { type: 'mic' }, C.red),
        github,
        toWork,
      ],
    },
    {
      id: 'work',
      name: L('작업', 'Work'),
      buttons: [toMain, greeting],
    },
  ]);
}
