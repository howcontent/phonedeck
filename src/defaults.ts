import type { Action, Button, DeckConfig } from './config.js';
import { DEFAULT_PORT, newId } from './config.js';
import { L } from './i18n.js';

const b = (icon: string, label: string, action: Action | null, color = ''): Button => ({
  id: newId(),
  icon,
  label,
  color,
  action,
});

const C = {
  blue: '#2563eb',
  green: '#16a34a',
  orange: '#ea580c',
  red: '#dc2626',
  purple: '#7c3aed',
  gray: '#374151',
  teal: '#0d9488',
};

/** First-run deck, tuned per operating system so every button works out of the box. */
export function defaultConfig(platform: NodeJS.Platform): DeckConfig {
  const mediaAndVolume: Button[] = [
    b('⏯️', L('재생/정지', 'Play/Pause'), { type: 'media', key: 'playpause' }, C.purple),
    b('⏮️', L('이전 곡', 'Previous'), { type: 'media', key: 'prev' }, C.purple),
    b('⏭️', L('다음 곡', 'Next'), { type: 'media', key: 'next' }, C.purple),
    b('🔇', L('음소거', 'Mute'), { type: 'volume', op: 'mute' }, C.gray),
    b('🔉', L('볼륨 -', 'Volume -'), { type: 'volume', op: 'down' }, C.gray),
    b('🔊', L('볼륨 +', 'Volume +'), { type: 'volume', op: 'up' }, C.gray),
  ];

  const toWork = b('🧰', L('작업 페이지', 'Work page'), { type: 'page', page: 'work' }, C.teal);
  const toMain = b('⬅️', L('메인으로', 'Back'), { type: 'page', page: 'main' }, C.teal);

  if (platform === 'darwin') {
    return {
      version: 1,
      port: DEFAULT_PORT,
      columns: 3,
      landscapeColumns: 5,
      pages: [
        {
          id: 'main',
          name: L('메인', 'Main'),
          buttons: [
            b('📋', L('복사', 'Copy'), { type: 'hotkey', keys: 'cmd+c' }, C.blue),
            b('📥', L('붙여넣기', 'Paste'), { type: 'hotkey', keys: 'cmd+v' }, C.blue),
            b('↩️', L('실행 취소', 'Undo'), { type: 'hotkey', keys: 'cmd+z' }, C.blue),
            ...mediaAndVolume,
            b('🎙️', L('마이크', 'Mic'), { type: 'mic' }, C.red),
            b('📸', L('화면 캡처', 'Screenshot'), { type: 'hotkey', keys: 'cmd+shift+4' }, C.orange),
            b('🪟', L('미션 컨트롤', 'Mission Control'), { type: 'hotkey', keys: 'ctrl+up' }, C.orange),
            b('🔒', L('화면 잠금', 'Lock screen'), { type: 'hotkey', keys: 'ctrl+cmd+q' }, C.gray),
            b('🌐', 'GitHub', { type: 'url', url: 'https://github.com' }, C.green),
            toWork,
          ],
        },
        {
          id: 'work',
          name: L('작업', 'Work'),
          buttons: [
            toMain,
            b('💻', L('터미널', 'Terminal'), { type: 'app', name: 'Terminal' }, C.gray),
            b('🗂️', 'Finder', { type: 'app', name: 'Finder' }, C.blue),
            b('📝', L('메모', 'Notes'), { type: 'app', name: 'Notes' }, C.orange),
            b('⬇️', L('다운로드 폴더', 'Downloads'), { type: 'shell', command: 'open ~/Downloads' }, C.blue),
            b('🕒', L('시각 복사', 'Copy time'), { type: 'shell', command: 'date "+%Y-%m-%d %H:%M" | tr -d "\\n" | pbcopy' }, C.teal),
            b(
              '💬',
              L('인사말 입력', 'Type greeting'),
              { type: 'text', text: L('안녕하세요! 확인 후 답변드리겠습니다.', 'Hi! I will get back to you shortly.') },
              C.green,
            ),
            b(
              '🚀',
              L('작업 시작', 'Start work'),
              {
                type: 'multi',
                steps: [
                  { type: 'app', name: 'Terminal' },
                  { type: 'delay', ms: 400 },
                  { type: 'url', url: 'https://github.com' },
                ],
              },
              C.purple,
            ),
            b('🙈', L('다른 앱 가리기', 'Hide others'), { type: 'hotkey', keys: 'cmd+alt+h' }, C.gray),
          ],
        },
      ],
    };
  }

  if (platform === 'win32') {
    return {
      version: 1,
      port: DEFAULT_PORT,
      columns: 3,
      landscapeColumns: 5,
      pages: [
        {
          id: 'main',
          name: L('메인', 'Main'),
          buttons: [
            b('📋', L('복사', 'Copy'), { type: 'hotkey', keys: 'ctrl+c' }, C.blue),
            b('📥', L('붙여넣기', 'Paste'), { type: 'hotkey', keys: 'ctrl+v' }, C.blue),
            b('↩️', L('실행 취소', 'Undo'), { type: 'hotkey', keys: 'ctrl+z' }, C.blue),
            ...mediaAndVolume,
            b('📸', L('화면 캡처', 'Snip'), { type: 'hotkey', keys: 'win+shift+s' }, C.orange),
            b('🖥️', L('바탕 화면', 'Desktop'), { type: 'hotkey', keys: 'win+d' }, C.orange),
            b('🔒', L('화면 잠금', 'Lock'), { type: 'hotkey', keys: 'win+l' }, C.gray),
            b('🗂️', L('탐색기', 'Explorer'), { type: 'hotkey', keys: 'win+e' }, C.blue),
            b('🌐', 'GitHub', { type: 'url', url: 'https://github.com' }, C.green),
            toWork,
          ],
        },
        {
          id: 'work',
          name: L('작업', 'Work'),
          buttons: [
            toMain,
            b('📝', L('메모장', 'Notepad'), { type: 'app', name: 'notepad' }, C.orange),
            b('🧮', L('계산기', 'Calculator'), { type: 'app', name: 'calc' }, C.gray),
            b('⚙️', L('설정', 'Settings'), { type: 'url', url: 'ms-settings:' }, C.gray),
            b(
              '💬',
              L('인사말 입력', 'Type greeting'),
              { type: 'text', text: L('안녕하세요! 확인 후 답변드리겠습니다.', 'Hi! I will get back to you shortly.') },
              C.green,
            ),
            b('🧾', L('작업 관리자', 'Task Manager'), { type: 'hotkey', keys: 'ctrl+shift+escape' }, C.red),
          ],
        },
      ],
    };
  }

  return {
    version: 1,
    port: DEFAULT_PORT,
    columns: 3,
    landscapeColumns: 5,
    pages: [
      {
        id: 'main',
        name: L('메인', 'Main'),
        buttons: [
          b('📋', L('복사', 'Copy'), { type: 'hotkey', keys: 'ctrl+c' }, C.blue),
          b('📥', L('붙여넣기', 'Paste'), { type: 'hotkey', keys: 'ctrl+v' }, C.blue),
          b('↩️', L('실행 취소', 'Undo'), { type: 'hotkey', keys: 'ctrl+z' }, C.blue),
          ...mediaAndVolume,
          b('🎙️', L('마이크', 'Mic'), { type: 'mic' }, C.red),
          b('🌐', 'GitHub', { type: 'url', url: 'https://github.com' }, C.green),
          toWork,
        ],
      },
      {
        id: 'work',
        name: L('작업', 'Work'),
        buttons: [
          toMain,
          b('💬', L('인사말 입력', 'Type greeting'), { type: 'text', text: L('안녕하세요!', 'Hello!') }, C.green),
        ],
      },
    ],
  };
}
