// PhoneDeck editor – runs only on the computer (http://localhost:<port>/edit).

const $ = (s, root = document) => root.querySelector(s);
const el = (tag, props = {}, ...children) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null) e.append(c);
  return e;
};
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const ko = /^ko/i.test(navigator.language || '');
const T = (k, e) => (ko ? k : e);
document.documentElement.lang = ko ? 'ko' : 'en';

const I18N = {
  connectTitle: T('📱 폰 연결', '📱 Connect your phone'),
  connectHelp: T('폰 카메라로 QR을 스캔하세요. 폰과 컴퓨터가 같은 Wi-Fi에 있어야 해요.', 'Scan with your phone camera. Phone and computer must be on the same Wi-Fi.'),
  devicesTitle: T('연결된 기기', 'Connected devices'),
  resetToken: T('🔑 연결 키 재발급', '🔑 Reset pairing key'),
  layoutTitle: T('화면 배치', 'Layout'),
  columns: T('세로 화면 칸 수', 'Columns (portrait)'),
  landscapeColumns: T('가로 화면 칸 수', 'Columns (landscape)'),
  addPage: T('+ 페이지', '+ Page'),
  renamePage: T('이름 바꾸기', 'Rename'),
  deletePage: T('페이지 삭제', 'Delete page'),
  importShortcuts: T('⚡ 맥 단축어 가져오기', '⚡ Import Mac Shortcuts'),
  gridHelp: T('버튼을 눌러 편집하고, 끌어서 순서를 바꾸세요. 바꾼 내용은 폰에 바로 반영돼요.', 'Click a key to edit it, drag to reorder. Changes show up on your phone instantly.'),
};
document.querySelectorAll('[data-i18n]').forEach((e) => (e.textContent = I18N[e.dataset.i18n]));

const ACTIONS = [
  ['', T('동작 없음', 'No action')],
  ['hotkey', T('⌨️ 단축키', '⌨️ Hotkey')],
  ['text', T('💬 글자 입력', '💬 Type text')],
  ['app', T('🚀 앱 열기', '🚀 Open app')],
  ['url', T('🌐 주소 열기', '🌐 Open URL')],
  ['shell', T('🖥️ 명령 실행', '🖥️ Run command')],
  ['media', T('⏯️ 미디어', '⏯️ Media')],
  ['volume', T('🔊 볼륨', '🔊 Volume')],
  ['mic', T('🎙️ 마이크 켜기/끄기', '🎙️ Mic on/off')],
  ['shortcut', T('⚡ 맥 단축어', '⚡ Mac Shortcut')],
  ['page', T('📄 페이지 이동', '📄 Go to page')],
  ['multi', T('🔗 여러 동작 연속', '🔗 Multi-action')],
];
const STEP_ACTIONS = [...ACTIONS.filter(([k]) => k && k !== 'multi'), ['delay', T('⏱️ 기다리기', '⏱️ Wait')]];
const KIND_BADGE = { hotkey: 'KEY', text: 'TEXT', app: 'APP', url: 'URL', shell: 'CMD', media: 'MEDIA', volume: 'VOL', mic: 'MIC', shortcut: 'SC', page: 'PAGE', multi: 'MULTI' };

const EMOJIS = '📋 📥 ↩️ 📸 🎙️ 🔇 🔊 🔉 ⏯️ ⏮️ ⏭️ 🎥 🎬 🔴 💻 🌐 📝 💬 📧 📅 🔒 🪟 🗂️ ⬇️ 🚀 ⚡ 🧰 🧪 🐞 🔁 ✅ ❌ ☕ 🌙 💡 🎮 🎧 🖥️ ⌨️ 🏠 ⬅️ ➡️ ⭐'.split(' ');
const COLORS = ['', '#2563eb', '#0d9488', '#16a34a', '#ca8a04', '#ea580c', '#dc2626', '#db2777', '#7c3aed', '#374151', '#0f172a'];

// ───────────────────────────── state
let S = null; // server state
let cfg = null; // working config
let pageIdx = 0;
let sel = null; // selected slot index on the current page
let saveTimer = null;
let savePromise = Promise.resolve();

const page = () => cfg.pages[pageIdx];
const selected = () => (sel == null ? null : page().buttons[sel] ?? null);
const newId = () => Math.random().toString(16).slice(2, 10).padEnd(8, '0');
const isMac = () => S?.platform === 'darwin';

// ───────────────────────────── api
async function api(method, path, body) {
  const r = await fetch(`/api/editor/${path}`, {
    method,
    headers: { 'x-phonedeck': 'editor', ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || (j.errors || []).join('\n') || r.statusText);
  return j;
}

function setSaveState(text, isErr = false) {
  const s = $('#save-state');
  s.textContent = text;
  s.classList.toggle('err', isErr);
}

function scheduleSave() {
  setSaveState(T('저장 중…', 'Saving…'));
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 350);
}

function flushSave() {
  clearTimeout(saveTimer);
  saveTimer = null;
  savePromise = savePromise.then(async () => {
    try {
      await api('PUT', 'config', cfg);
      setSaveState(T('✓ 저장됨 · 폰에 반영됨', '✓ Saved · live on phone'));
    } catch (e) {
      setSaveState(`⚠ ${e.message}`, true);
    }
  });
  return savePromise;
}

function changed() {
  renderGrid();
  scheduleSave();
}

// ───────────────────────────── toast + modal
let toastTimer;
function toast(msg, isErr = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('err', isErr);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
}

function modal(content) {
  const card = $('#modal-card');
  card.innerHTML = '';
  card.append(content);
  $('#modal').hidden = false;
}
const closeModal = () => ($('#modal').hidden = true);
$('#modal').addEventListener('click', (e) => e.target.id === 'modal' && closeModal());

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast(T('복사했어요', 'Copied'));
  } catch {
    prompt(T('복사하세요', 'Copy this'), text);
  }
}

// ───────────────────────────── side panel
function renderSide() {
  $('#host-name').textContent = S.name ? `· ${S.name}` : '';
  $('#version').textContent = `v${S.version}`;
  $('#dry-run').hidden = !S.dryRun;
  $('#qr').innerHTML = S.qrSvg || `<p style="color:#111">${T('네트워크를 찾지 못했어요', 'No network found')}</p>`;
  const urls = $('#urls');
  urls.innerHTML = '';
  for (const u of S.urls) {
    urls.append(
      el(
        'div',
        { class: 'url' },
        el('span', { text: u.url.replace(/\?k=.*/, ''), title: u.url }),
        el('em', { text: u.kind === 'local' ? 'mDNS' : u.iface }),
        el('button', { class: 'btn ghost copy', text: T('복사', 'Copy'), onclick: () => copy(u.url) }),
      ),
    );
  }
  $('#columns').value = cfg.columns;
  $('#landscape-columns').value = cfg.landscapeColumns;
  $('#config-path').innerHTML = `${T('설정 파일', 'Config file')}: <code>${esc(S.configPath)}</code>`;
  $('#import-shortcuts').hidden = !isMac();
  renderClients(S.clients);
}

function renderClients(clients) {
  const ul = $('#clients');
  ul.innerHTML = '';
  if (!clients.length) {
    ul.append(el('li', { class: 'empty', text: T('아직 연결된 폰이 없어요', 'No phone connected yet') }));
    return;
  }
  for (const c of clients) {
    ul.append(
      el(
        'li',
        {},
        el('span', {}, el('i', { class: 'dot' }), c.device),
        el('span', { class: 'muted small', text: `${c.ip}${c.standalone ? ' · ' + T('홈 화면 앱', 'home-screen app') : ''}` }),
      ),
    );
  }
}

$('#columns').addEventListener('change', (e) => {
  cfg.columns = Math.min(8, Math.max(1, Number(e.target.value) || 3));
  e.target.value = cfg.columns;
  changed();
});
$('#landscape-columns').addEventListener('change', (e) => {
  cfg.landscapeColumns = Math.min(12, Math.max(1, Number(e.target.value) || 5));
  e.target.value = cfg.landscapeColumns;
  changed();
});

$('#reset-token').addEventListener('click', async () => {
  if (!confirm(T('연결 키를 새로 만들까요?\n연결된 폰은 모두 끊기고, QR을 다시 스캔해야 해요.', 'Create a new pairing key?\nAll phones disconnect and must scan the new QR code.'))) return;
  await api('POST', 'token/reset');
  S = await api('GET', 'state');
  renderSide();
  renderInspector();
  toast(T('새 QR 코드를 폰으로 스캔하세요', 'Scan the new QR code with your phone'));
});

// ───────────────────────────── pages
function renderPageTabs() {
  const tabs = $('#page-tabs');
  tabs.innerHTML = '';
  cfg.pages.forEach((p, i) =>
    tabs.append(
      el('button', {
        class: i === pageIdx ? 'on' : '',
        text: p.name,
        onclick: () => {
          pageIdx = i;
          sel = null;
          renderPageTabs();
          renderGrid();
          renderInspector();
        },
      }),
    ),
  );
  $('#delete-page').disabled = cfg.pages.length < 2;
}

$('#add-page').addEventListener('click', () => {
  const name = prompt(T('새 페이지 이름', 'New page name'), T(`페이지 ${cfg.pages.length + 1}`, `Page ${cfg.pages.length + 1}`));
  if (!name) return;
  cfg.pages.push({ id: `page-${newId()}`, name: name.slice(0, 40), buttons: [] });
  pageIdx = cfg.pages.length - 1;
  sel = null;
  renderPageTabs();
  renderInspector();
  changed();
});

$('#rename-page').addEventListener('click', () => {
  const name = prompt(T('페이지 이름', 'Page name'), page().name);
  if (!name) return;
  page().name = name.slice(0, 40);
  renderPageTabs();
  changed();
});

$('#delete-page').addEventListener('click', () => {
  if (cfg.pages.length < 2) return;
  if (!confirm(T(`"${page().name}" 페이지와 버튼을 모두 지울까요?`, `Delete page "${page().name}" and all its keys?`))) return;
  const gone = page().id;
  cfg.pages.splice(pageIdx, 1);
  // Drop links that pointed at the deleted page.
  const strip = (a) => {
    if (!a) return a;
    if (a.type === 'page' && a.page === gone) return null;
    if (a.type === 'multi') a.steps = a.steps.map(strip).filter(Boolean);
    return a;
  };
  cfg.pages.forEach((p) => p.buttons.forEach((b) => b && (b.action = strip(b.action))));
  pageIdx = Math.max(0, pageIdx - 1);
  sel = null;
  renderPageTabs();
  renderInspector();
  changed();
});

$('#import-shortcuts').addEventListener('click', async () => {
  const { shortcuts, error } = await api('GET', 'shortcuts');
  const list = el('div', { class: 'modal-list' });
  if (!shortcuts.length) {
    list.append(el('p', { class: 'muted', text: error || T('단축어 앱에 단축어가 없어요.', 'No shortcuts found in the Shortcuts app.') }));
  }
  for (const name of shortcuts) list.append(el('label', {}, el('input', { type: 'checkbox', value: name }), name));
  modal(
    el(
      'div',
      {},
      el('h3', { text: T('맥 단축어 가져오기', 'Import Mac Shortcuts') }),
      el('p', { class: 'muted small', text: T('고른 단축어가 이 페이지에 버튼으로 추가돼요.', 'Selected shortcuts become keys on this page.') }),
      list,
      el(
        'div',
        { class: 'actions' },
        el('button', { class: 'btn ghost', text: T('취소', 'Cancel'), onclick: closeModal }),
        el('button', {
          class: 'btn',
          text: T('추가', 'Add'),
          onclick: () => {
            const picked = [...list.querySelectorAll('input:checked')].map((i) => i.value);
            for (const name of picked) {
              page().buttons.push({ id: newId(), icon: '⚡', label: name.slice(0, 60), color: '#7c3aed', action: { type: 'shortcut', name } });
            }
            closeModal();
            if (picked.length) {
              changed();
              toast(T(`${picked.length}개를 추가했어요`, `Added ${picked.length}`));
            }
          },
        }),
      ),
    ),
  );
});

// ───────────────────────────── grid preview
let dragFrom = null;

function renderGrid() {
  const grid = $('#grid');
  grid.innerHTML = '';
  grid.style.gridTemplateColumns = `repeat(${cfg.columns}, 1fr)`;
  const buttons = page().buttons;

  const dropOn = (node, index) => {
    node.addEventListener('dragover', (e) => {
      if (dragFrom == null) return;
      e.preventDefault();
      node.classList.add('drop-target');
    });
    node.addEventListener('dragleave', () => node.classList.remove('drop-target'));
    node.addEventListener('drop', (e) => {
      e.preventDefault();
      node.classList.remove('drop-target');
      if (dragFrom == null || dragFrom === index) return;
      const list = page().buttons;
      if (index >= list.length) {
        const [b] = list.splice(dragFrom, 1);
        list.push(b);
        sel = list.length - 1;
      } else {
        [list[dragFrom], list[index]] = [list[index], list[dragFrom]];
        sel = index;
      }
      dragFrom = null;
      changed();
      renderInspector();
    });
  };

  buttons.forEach((b, i) => {
    if (!b) {
      const slot = el('button', { class: 'slot', text: '+', title: T('버튼 추가', 'Add key'), onclick: () => addButton(i) });
      dropOn(slot, i);
      grid.append(slot);
      return;
    }
    const key = el(
      'div',
      {
        class: `key${i === sel ? ' sel' : ''}`,
        draggable: 'true',
        onclick: () => {
          sel = i;
          renderGrid();
          renderInspector();
        },
        ondragstart: (e) => {
          dragFrom = i;
          e.dataTransfer.effectAllowed = 'move';
          key.classList.add('dragging');
        },
        ondragend: () => {
          dragFrom = null;
          key.classList.remove('dragging');
        },
      },
      b.icon ? el('span', { class: 'icon', text: b.icon }) : null,
      el('span', { class: 'label', text: b.label || (b.icon ? '' : '·') }),
      b.action ? el('span', { class: 'kind', text: KIND_BADGE[b.action.type] || '' }) : null,
    );
    if (b.color) key.style.setProperty('--c', b.color);
    dropOn(key, i);
    grid.append(key);
  });

  const add = el('button', { class: 'slot', text: '+', title: T('버튼 추가', 'Add key'), onclick: () => addButton(buttons.length) });
  dropOn(add, buttons.length);
  grid.append(add);
}

function addButton(index) {
  const b = { id: newId(), icon: '⭐', label: T('새 버튼', 'New key'), color: '#2563eb', action: { type: 'hotkey', keys: '' } };
  const list = page().buttons;
  if (index < list.length) list[index] = b;
  else list.push(b);
  sel = index;
  changed();
  renderInspector();
  setTimeout(() => $('#f-label')?.select(), 0);
}

// ───────────────────────────── inspector
function defaultAction(type) {
  const otherPage = cfg.pages.find((_, i) => i !== pageIdx)?.id || cfg.pages[0].id;
  return (
    {
      hotkey: { type, keys: '' },
      text: { type, text: '' },
      app: { type, name: '' },
      url: { type, url: 'https://' },
      shell: { type, command: '' },
      media: { type, key: 'playpause' },
      volume: { type, op: 'up' },
      mic: { type },
      shortcut: { type, name: '' },
      page: { type, page: otherPage },
      delay: { type, ms: 300 },
      multi: { type, steps: [] },
    }[type] ?? null
  );
}

let appsCache = null;
let shortcutsCache = null;
async function datalist(id, loader) {
  let dl = document.getElementById(id);
  if (!dl) {
    dl = el('datalist', { id });
    document.body.append(dl);
    try {
      const items = await loader();
      dl.append(...items.map((v) => el('option', { value: v })));
    } catch {
      /* optional */
    }
  }
  return id;
}

const CODE_KEYS = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'enter', NumpadEnter: 'enter',
  Space: 'space', Escape: 'escape', Backspace: 'backspace', Delete: 'delete', Tab: 'tab', Home: 'home', End: 'end',
  PageUp: 'pageup', PageDown: 'pagedown', Insert: 'insert', Minus: '-', Equal: '=', Comma: ',', Period: '.',
  Slash: '/', Backslash: '\\', Semicolon: ';', Quote: "'", Backquote: '`', BracketLeft: '[', BracketRight: ']',
};
function keyFromCode(code) {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^Numpad\d$/.test(code)) return code.slice(6);
  if (/^F\d{1,2}$/.test(code)) return code.toLowerCase();
  return CODE_KEYS[code] || null;
}

function hotkeyField(action, onChange) {
  const input = el('input', { value: action.keys, placeholder: isMac() ? 'cmd+shift+4' : 'ctrl+shift+s', spellcheck: 'false' });
  input.addEventListener('input', () => {
    action.keys = input.value.trim();
    onChange();
  });
  let recording = false;
  const rec = el('button', { class: 'btn ghost small rec', text: T('⏺ 녹화', '⏺ Record') });
  const stop = () => {
    recording = false;
    rec.classList.remove('on');
    rec.textContent = T('⏺ 녹화', '⏺ Record');
    window.removeEventListener('keydown', onKey, true);
  };
  const onKey = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const key = keyFromCode(e.code);
    if (!key) return; // modifier only – wait for the real key
    if (key === 'escape' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) return stop();
    const mods = [];
    if (e.ctrlKey) mods.push('ctrl');
    if (e.altKey) mods.push('alt');
    if (e.shiftKey) mods.push('shift');
    if (e.metaKey) mods.push(isMac() ? 'cmd' : 'win');
    input.value = [...mods, key].join('+');
    action.keys = input.value;
    onChange();
    stop();
  };
  rec.addEventListener('click', () => {
    if (recording) return stop();
    recording = true;
    rec.classList.add('on');
    rec.textContent = T('키를 누르세요…', 'Press keys…');
    window.addEventListener('keydown', onKey, true);
  });
  return el(
    'div',
    {},
    el('label', { class: 'field' }, el('span', { text: T('단축키', 'Keys') }), el('div', { class: 'hotkey-row' }, input, rec)),
    el('div', {
      class: 'hint',
      html: T(
        '예: <code>cmd+shift+4</code> <code>ctrl+up</code> <code>mod+c</code><br><code>mod</code>는 맥에선 cmd, 윈도우·리눅스에선 ctrl이에요. cmd+q처럼 브라우저가 가로채는 키는 직접 입력하세요.',
        'e.g. <code>cmd+shift+4</code> <code>ctrl+up</code> <code>mod+c</code><br><code>mod</code> = cmd on macOS, ctrl elsewhere. Type keys the browser intercepts (like cmd+q) by hand.',
      ),
    }),
  );
}

function fieldsFor(action, onChange, inMulti = false) {
  const wrap = el('div');
  const text = (label, key, opts = {}) => {
    const input = el(opts.multiline ? 'textarea' : 'input', { placeholder: opts.placeholder || '', list: opts.list, spellcheck: 'false' });
    input.value = action[key] ?? '';
    input.addEventListener('input', () => {
      action[key] = input.value;
      onChange();
    });
    return el('label', { class: 'field' }, el('span', { text: label }), input);
  };
  const select = (label, key, options) => {
    const s = el('select', {}, ...options.map(([v, t]) => el('option', { value: v, text: t })));
    s.value = action[key];
    s.addEventListener('change', () => {
      action[key] = s.value;
      onChange();
    });
    return el('label', { class: 'field' }, el('span', { text: label }), s);
  };
  const hint = (html, warn = false) => el('div', { class: `hint${warn ? ' warn' : ''}`, html });

  switch (action.type) {
    case 'hotkey':
      wrap.append(hotkeyField(action, onChange));
      break;
    case 'text':
      wrap.append(text(T('입력할 글자', 'Text to type'), 'text', { multiline: true }));
      if (!inMulti) wrap.append(hint(T('클립보드로 붙여넣어서 한글·이모지도 그대로 입력돼요.', 'Pasted via the clipboard, so any language and emoji work.')));
      break;
    case 'app': {
      const id = 'dl-apps';
      datalist(id, async () => (appsCache ??= (await api('GET', 'apps')).apps));
      wrap.append(text(T('앱 이름', 'App name'), 'name', { placeholder: isMac() ? 'Safari' : 'notepad', list: id }));
      break;
    }
    case 'url':
      wrap.append(text(T('주소', 'URL'), 'url', { placeholder: 'https://… , zoommtg://… , obsidian://…' }));
      break;
    case 'shell':
      wrap.append(text(T('명령', 'Command'), 'command', { multiline: true, placeholder: isMac() ? 'open ~/Downloads' : 'start .' }));
      {
        const cb = el('input', { type: 'checkbox' });
        cb.checked = action.wait !== false;
        cb.addEventListener('change', () => {
          if (cb.checked) delete action.wait;
          else action.wait = false;
          onChange();
        });
        wrap.append(el('label', { class: 'check' }, cb, T('끝날 때까지 기다리고 결과를 폰에 표시', 'Wait for it and show output on the phone')));
      }
      if (!inMulti) wrap.append(hint(T('이 명령은 컴퓨터에만 저장돼요. 폰은 버튼 번호만 보내서, 폰에서 명령을 바꿀 수는 없어요.', 'The command is stored only on this computer. The phone just sends the key id – it can never change what runs.')));
      break;
    case 'media':
      wrap.append(select(T('키', 'Key'), 'key', [['playpause', T('재생/일시정지', 'Play / Pause')], ['next', T('다음 곡', 'Next')], ['prev', T('이전 곡', 'Previous')]]));
      break;
    case 'volume':
      wrap.append(select(T('동작', 'Action'), 'op', [['up', T('볼륨 올리기', 'Volume up')], ['down', T('볼륨 내리기', 'Volume down')], ['mute', T('음소거 켜기/끄기', 'Toggle mute')]]));
      break;
    case 'mic':
      wrap.append(
        S.platform === 'win32'
          ? hint(T('마이크 토글은 아직 Windows를 지원하지 않아요.', 'Mic toggle is not supported on Windows yet.'), true)
          : hint(T('켜고 끌 때마다 폰 버튼에 상태가 표시돼요. (macOS는 입력 볼륨을 0으로 낮추는 방식)', 'The phone key shows the live state. (On macOS this sets input volume to 0.)')),
      );
      break;
    case 'shortcut': {
      if (!isMac()) {
        wrap.append(hint(T('맥 단축어는 macOS에서만 동작해요.', 'Shortcuts actions only work on macOS.'), true));
        break;
      }
      const id = 'dl-shortcuts';
      datalist(id, async () => (shortcutsCache ??= (await api('GET', 'shortcuts')).shortcuts));
      wrap.append(text(T('단축어 이름', 'Shortcut name'), 'name', { list: id }));
      break;
    }
    case 'page':
      wrap.append(select(T('이동할 페이지', 'Page'), 'page', cfg.pages.map((p) => [p.id, p.name])));
      break;
    case 'delay': {
      const input = el('input', { type: 'number', min: 0, max: 10000, step: 50, value: action.ms });
      input.addEventListener('input', () => {
        action.ms = Math.min(10000, Math.max(0, Number(input.value) || 0));
        onChange();
      });
      wrap.append(el('label', { class: 'field' }, el('span', { text: T('기다릴 시간 (ms)', 'Wait (ms)') }), input));
      break;
    }
    case 'multi':
      wrap.append(multiEditor(action, onChange));
      break;
  }
  return wrap;
}

function multiEditor(action, onChange) {
  const box = el('div');
  const draw = () => {
    box.innerHTML = '';
    const steps = el('div', { class: 'steps' });
    action.steps.forEach((step, i) => {
      const typeSel = el('select', {}, ...STEP_ACTIONS.map(([v, t]) => el('option', { value: v, text: t })));
      typeSel.value = step.type;
      typeSel.addEventListener('change', () => {
        action.steps[i] = defaultAction(typeSel.value);
        onChange();
        draw();
      });
      const move = (d) => () => {
        const j = i + d;
        if (j < 0 || j >= action.steps.length) return;
        [action.steps[i], action.steps[j]] = [action.steps[j], action.steps[i]];
        onChange();
        draw();
      };
      steps.append(
        el(
          'div',
          { class: 'step' },
          el(
            'div',
            { class: 'step-head' },
            typeSel,
            el('button', { class: 'btn ghost small', text: '↑', onclick: move(-1) }),
            el('button', { class: 'btn ghost small', text: '↓', onclick: move(1) }),
            el('button', {
              class: 'btn ghost small danger',
              text: '✕',
              onclick: () => {
                action.steps.splice(i, 1);
                onChange();
                draw();
              },
            }),
          ),
          fieldsFor(step, onChange, true),
        ),
      );
    });
    box.append(
      el('div', { class: 'field' }, el('span', { text: T('순서대로 실행돼요', 'Runs top to bottom') })),
      steps,
      el('button', {
        class: 'btn ghost small',
        text: T('+ 동작 추가', '+ Add step'),
        onclick: () => {
          action.steps.push(defaultAction(action.steps.length ? 'delay' : 'hotkey'));
          onChange();
          draw();
        },
      }),
    );
  };
  draw();
  return box;
}

function renderInspector() {
  const root = $('#inspector');
  root.innerHTML = '';
  const b = selected();
  if (!b) {
    root.append(
      el('h3', { text: T('버튼 설정', 'Key settings') }),
      el('div', { class: 'empty', html: T('왼쪽 화면에서 버튼을 고르거나<br><b>+</b>를 눌러 새 버튼을 만드세요.', 'Pick a key in the preview<br>or press <b>+</b> to add one.') }),
    );
    return;
  }

  // icon + label
  const icon = el('input', { class: 'icon-input', value: b.icon, maxlength: 16, title: T('이모지나 짧은 글자', 'Emoji or short text') });
  icon.addEventListener('input', () => {
    b.icon = icon.value.trim();
    changed();
  });
  const label = el('input', { id: 'f-label', value: b.label, maxlength: 60 });
  label.addEventListener('input', () => {
    b.label = label.value;
    changed();
  });
  const emojis = el(
    'div',
    { class: 'emoji-grid' },
    ...EMOJIS.map((e) =>
      el('button', {
        text: e,
        onclick: () => {
          b.icon = e;
          icon.value = e;
          changed();
        },
      }),
    ),
  );

  // colours
  const swatches = el('div', { class: 'swatches' });
  const drawSwatches = () => {
    swatches.innerHTML = '';
    for (const c of COLORS) {
      swatches.append(
        el('button', {
          class: (b.color || '') === c ? 'on' : '',
          style: `background:${c || '#1f2633'}`,
          title: c || T('기본', 'Default'),
          onclick: () => {
            b.color = c;
            drawSwatches();
            changed();
          },
        }),
      );
    }
    const custom = el('input', { type: 'color', value: b.color || '#1f2633' });
    custom.addEventListener('input', () => {
      b.color = custom.value;
      changed();
    });
    swatches.append(custom);
  };
  drawSwatches();

  // action
  const typeSel = el('select', {}, ...ACTIONS.map(([v, t]) => el('option', { value: v, text: t })));
  typeSel.value = b.action?.type ?? '';
  const fields = el('div');
  const drawFields = () => {
    fields.innerHTML = '';
    if (b.action) fields.append(fieldsFor(b.action, changed));
  };
  typeSel.addEventListener('change', () => {
    b.action = defaultAction(typeSel.value);
    drawFields();
    changed();
  });
  drawFields();

  // actions row
  const result = el('div', { class: 'result' });
  const test = el('button', {
    class: 'btn',
    text: T('▶ 컴퓨터에서 실행해 보기', '▶ Test on this computer'),
    onclick: async () => {
      test.disabled = true;
      result.className = 'result';
      result.textContent = T('실행 중…', 'Running…');
      try {
        await flushSave();
        const r = await api('POST', `press/${b.id}`);
        result.className = `result ${r.ok ? 'ok' : 'err'}`;
        result.textContent = r.ok ? `✓ ${r.output || T('성공', 'Done')}` : `✗ ${r.error}${r.hint ? ` — ${r.hint}` : ''}`;
      } catch (e) {
        result.className = 'result err';
        result.textContent = `✗ ${e.message}`;
      } finally {
        test.disabled = false;
      }
    },
  });
  const move = (d) => () => {
    const list = page().buttons;
    const j = sel + d;
    if (j < 0 || j >= list.length) return;
    [list[sel], list[j]] = [list[j], list[sel]];
    sel = j;
    changed();
  };

  const pressUrl = S.primaryUrl ? `${new URL(S.primaryUrl).origin}/api/press/${b.id}?k=${S.token}` : '';

  root.append(
    el('h3', { text: T('버튼 설정', 'Key settings') }),
    el('div', { class: 'icon-row' }, icon, el('label', { class: 'field' }, el('span', { text: T('이름', 'Label') }), label)),
    emojis,
    el('div', { class: 'field' }, el('span', { text: T('색상', 'Colour') }), swatches),
    el('label', { class: 'field' }, el('span', { text: T('누르면 할 일', 'When pressed') }), typeSel),
    fields,
    el(
      'div',
      { class: 'actions' },
      test,
      el('button', { class: 'btn ghost small', text: '←', title: T('앞으로', 'Move left'), onclick: move(-1) }),
      el('button', { class: 'btn ghost small', text: '→', title: T('뒤로', 'Move right'), onclick: move(1) }),
      el('button', {
        class: 'btn ghost small',
        text: T('복제', 'Duplicate'),
        onclick: () => {
          const copyB = JSON.parse(JSON.stringify(b));
          copyB.id = newId();
          page().buttons.splice(sel + 1, 0, copyB);
          sel += 1;
          changed();
          renderInspector();
        },
      }),
      el('button', {
        class: 'btn ghost small danger',
        text: T('삭제', 'Delete'),
        onclick: () => {
          page().buttons.splice(sel, 1);
          sel = null;
          changed();
          renderInspector();
        },
      }),
    ),
    result,
    pressUrl
      ? el(
          'details',
          {},
          el('summary', { text: T('iPhone 단축어·Siri·액션 버튼에서 쓰기', 'Use from iPhone Shortcuts, Siri or the Action button') }),
          el('p', {
            html: T(
              '단축어 앱에서 <b>URL 내용 가져오기</b> 동작을 추가하고, 아래 주소와 방법 <b>POST</b>를 넣으세요. 그 단축어를 액션 버튼, 제어 센터, Siri, NFC 자동화에 연결하면 이 버튼이 실행돼요.',
              'In the Shortcuts app add <b>Get Contents of URL</b> with this address and method <b>POST</b>. Attach that shortcut to the Action button, Control Center, Siri or an NFC automation.',
            ),
          }),
          el('div', { class: 'url' }, el('span', { text: pressUrl }), el('button', { class: 'btn ghost copy', text: T('복사', 'Copy'), onclick: () => copy(pressUrl) })),
        )
      : null,
  );
}

// ───────────────────────────── boot
async function load() {
  S = await api('GET', 'state');
  cfg = S.config;
  pageIdx = Math.min(pageIdx, cfg.pages.length - 1);
  renderSide();
  renderPageTabs();
  renderGrid();
  renderInspector();
  setSaveState(T('모든 변경 사항이 자동 저장돼요', 'Changes save automatically'));
}

setInterval(async () => {
  try {
    const { clients } = await api('GET', 'clients');
    renderClients(clients);
  } catch {
    setSaveState(T('⚠ phonedeck이 꺼져 있어요', '⚠ phonedeck is not running'), true);
  }
}, 3000);

window.addEventListener('beforeunload', (e) => {
  if (saveTimer) {
    flushSave();
    e.preventDefault();
  }
});

load().catch((e) => {
  document.body.innerHTML = `<p style="padding:40px">${esc(e.message)}</p>`;
});
