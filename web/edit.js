// PhoneDeck editor – runs only on the computer (http://localhost:<port>/edit).
import { fitGrid, paintKey } from './keys.js';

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
  knob: T('볼륨 다이얼 표시', 'Show the volume dial'),
  layoutHelp: T('자동으로 두면 폰을 세로·가로로 돌릴 때마다 버튼이 화면을 꽉 채우도록 칸 수가 바뀌어요.', 'On Auto, the column count changes as you rotate the phone so the keys always fill the screen.'),
  portrait: T('세로', 'Portrait'),
  landscape: T('가로', 'Landscape'),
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

const EMOJIS = '📋 📥 ↩️ 📸 🎙️ 🔇 🔊 🔉 ⏯️ ⏮️ ⏭️ 🎥 🎬 🔴 💻 🌐 📝 💬 📧 📅 🔒 🪟 🗂️ ⬇️ 🚀 ⚡ 🧰 🧪 🐞 🔁 ✅ ❌ ☕ 🌙 💡 🎮 🎧 🖥️ ⌨️ 🏠 ⬅️ ➡️ ⭐ ❤️ 👍 😂 🎉 🔥 💯 👋 🙏 🍕 🐱'.split(' ');
const COLORS = ['', '#2f6bff', '#06b6d4', '#0d9488', '#22c55e', '#84cc16', '#eab308', '#f97316', '#ef4444', '#ec4899', '#8b5cf6', '#334155', '#f8fafc'];
const SVG_OPEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">';
let G = { groups: [], icons: {}, ko: {} }; // built-in icons (glyphs.json)

// ───────────────────────────── state
let S = null; // server state
let cfg = null; // working config
let pageIdx = 0;
let sel = null; // selected slot index on the current page
let saveTimer = null;
let savePromise = Promise.resolve();
let previewLand = false;
let lookTab = null; // icon tab the user last opened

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
  const fill = (sel, max, value) => {
    sel.innerHTML = '';
    sel.append(el('option', { value: 'auto', text: T('자동 (추천)', 'Auto (recommended)') }));
    for (let i = 1; i <= max; i++) sel.append(el('option', { value: String(i), text: String(i) }));
    sel.value = String(value);
  };
  fill($('#columns'), 8, cfg.columns);
  fill($('#landscape-columns'), 12, cfg.landscapeColumns);
  $('#knob-on').checked = cfg.knob !== false;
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

const colValue = (v) => (v === 'auto' ? 'auto' : Number(v));
$('#columns').addEventListener('change', (e) => {
  cfg.columns = colValue(e.target.value);
  changed();
});
$('#landscape-columns').addEventListener('change', (e) => {
  cfg.landscapeColumns = colValue(e.target.value);
  changed();
});
$('#knob-on').addEventListener('change', (e) => {
  cfg.knob = e.target.checked;
  changed();
});
$('#orient').addEventListener('click', (e) => {
  const o = e.target.closest('button')?.dataset.o;
  if (!o) return;
  previewLand = o === 'landscape';
  $('#orient').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.o === o));
  renderGrid();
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
              page().buttons.push({ id: newId(), icon: '', glyph: 'zap', label: name.slice(0, 60), color: '#8b5cf6', action: { type: 'shortcut', name } });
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

function previewSize() {
  // A typical phone screen (minus the dock), so "auto" picks what the phone will pick.
  return previewLand ? { W: 620, H: 300 } : { W: 330, H: 560 };
}

function previewColumns() {
  const setting = previewLand ? cfg.landscapeColumns : cfg.columns;
  if (setting !== 'auto') return Number(setting) || 3;
  const n = Math.max(1, ...cfg.pages.map((p) => p.buttons.length));
  const { W, H } = previewSize();
  return fitGrid(n, W, H).cols;
}

function renderGrid() {
  const grid = $('#grid');
  grid.innerHTML = '';
  $('#phone').classList.toggle('land', previewLand);
  grid.style.gridTemplateColumns = `repeat(${previewColumns()}, minmax(0, 1fr))`;
  const buttons = page().buttons;

  const dropOn = (node, index) => {
    node.addEventListener('dragover', (e) => {
      const file = [...(e.dataTransfer?.items || [])].some((i) => i.kind === 'file');
      if (dragFrom == null && !file) return;
      e.preventDefault();
      node.classList.add('drop-target');
    });
    node.addEventListener('dragleave', () => node.classList.remove('drop-target'));
    node.addEventListener('drop', async (e) => {
      e.preventDefault();
      node.classList.remove('drop-target');
      // A picture dropped from the desktop becomes that key's image.
      const file = [...(e.dataTransfer?.files || [])].find((f) => f.type.startsWith('image/'));
      if (file && dragFrom == null) {
        let b = page().buttons[index];
        if (!b) {
          addButton(index, false);
          b = page().buttons[index];
        }
        sel = index;
        await setPicture(b, file);
        return;
      }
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
    const key = el('div', {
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
    });
    paintKey(key, b, { svg: b.image ? undefined : G.icons[b.glyph], img: b.image ? `/img/${b.image}` : '' });
    if (b.action) key.append(el('span', { class: 'kind', text: KIND_BADGE[b.action.type] || '' }));
    dropOn(key, i);
    grid.append(key);
  });

  const add = el('button', { class: 'slot', text: '+', title: T('버튼 추가 (사진을 끌어다 놓아도 돼요)', 'Add key (or drop a picture)'), onclick: () => addButton(buttons.length) });
  dropOn(add, buttons.length);
  grid.append(add);
}

function addButton(index, focus = true) {
  const b = { id: newId(), icon: '', glyph: 'star', label: T('새 버튼', 'New key'), color: '#2f6bff', action: { type: 'hotkey', keys: '' } };
  const list = page().buttons;
  if (index < list.length) list[index] = b;
  else list.push(b);
  sel = index;
  changed();
  renderInspector();
  if (focus) setTimeout(() => $('#f-label')?.select(), 0);
}

// ───────────────────────────── pictures
/** Shrink to at most 512 px (keys are small) – GIFs stay as they are so they keep animating. */
async function preparePicture(file) {
  if (file.type === 'image/gif' && file.size <= 4 * 1024 * 1024) return file;
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error(T('이 파일은 열 수 없어요', 'Cannot open this file')));
      i.src = url;
    });
    const w0 = img.naturalWidth || 512;
    const h0 = img.naturalHeight || 512;
    const scale = Math.min(1, 512 / Math.max(w0, h0));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w0 * scale));
    canvas.height = Math.max(1, Math.round(h0 * scale));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = (type, q) => new Promise((r) => canvas.toBlob(r, type, q));
    const webp = await blob('image/webp', 0.9);
    return webp && webp.type === 'image/webp' ? webp : await blob('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function setPicture(b, file) {
  if (!file?.type.startsWith('image/')) return toast(T('사진 파일을 골라 주세요', 'Choose a picture file'), true);
  setSaveState(T('사진 올리는 중…', 'Uploading picture…'));
  try {
    const body = await preparePicture(file);
    const r = await fetch('/api/editor/image', { method: 'POST', headers: { 'x-phonedeck': 'editor', 'content-type': body.type || 'application/octet-stream' }, body });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || r.statusText);
    b.image = j.name;
    delete b.glyph;
    b.icon = '';
    lookTab = 'photo';
    changed();
    renderInspector();
  } catch (e) {
    setSaveState(`⚠ ${e.message}`, true);
    toast(e.message, true);
  }
}

document.addEventListener('paste', (e) => {
  const b = selected();
  const file = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith('image/'));
  if (!b || !file || e.target.closest?.('input, textarea')) return;
  e.preventDefault();
  setPicture(b, file);
});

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

  const repaint = () => changed();

  // label + position
  const label = el('input', { id: 'f-label', value: b.label, maxlength: 60 });
  label.addEventListener('input', () => {
    b.label = label.value;
    repaint();
  });
  const seg = (options, value, onPick) => {
    const box = el('div', { class: 'seg' });
    for (const [v, t] of options) {
      box.append(
        el('button', {
          type: 'button',
          class: v === value ? 'on' : '',
          text: t,
          onclick: () => {
            box.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.textContent === t));
            onPick(v);
          },
        }),
      );
    }
    return box;
  };
  const labelPos = seg(
    [['bottom', T('아래', 'Bottom')], ['top', T('위', 'Top')], ['hidden', T('숨김', 'Hidden')]],
    b.labelPos || 'bottom',
    (v) => {
      if (v === 'bottom') delete b.labelPos;
      else b.labelPos = v;
      repaint();
    },
  );

  // big live preview of this key
  const big = el('div', { class: 'key big-key' });
  const paintBig = () => paintKey(big, b, { svg: b.image ? undefined : G.icons[b.glyph], img: b.image ? `/img/${b.image}` : '' });
  paintBig();
  const repaintAll = () => {
    paintBig();
    repaint();
  };
  label.addEventListener('input', paintBig);

  // look: icon / emoji / photo / text only
  const current = b.image ? 'photo' : b.glyph ? 'icon' : b.icon ? 'emoji' : 'text';
  const tab = lookTab && lookTab !== 'text' && current === 'text' ? lookTab : current;
  const lookBody = el('div', { class: 'look-body' });
  const tabs = el('div', { class: 'look-tabs' });
  const TABS = [
    ['icon', T('아이콘', 'Icons')],
    ['photo', T('사진', 'Picture')],
    ['emoji', T('이모지', 'Emoji')],
    ['text', T('글자만', 'Text only')],
  ];
  const openTab = (id) => {
    lookTab = id;
    tabs.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.dataset.tab === id));
    lookBody.innerHTML = '';
    if (id === 'icon') lookBody.append(glyphPicker(b, repaintAll));
    if (id === 'photo') lookBody.append(photoPicker(b, repaintAll));
    if (id === 'emoji') lookBody.append(emojiPicker(b, repaintAll));
    if (id === 'text') {
      lookBody.append(
        el('p', { class: 'hint', text: T('아이콘 없이 이름을 크게 보여 줘요. "BRB", "LIVE" 같은 버튼에 좋아요.', 'Shows the label large, without an icon – good for "BRB" or "LIVE".') }),
        el('button', {
          class: 'btn ghost small',
          text: T('글자만 쓰기', 'Use text only'),
          onclick: () => {
            delete b.glyph;
            delete b.image;
            b.icon = '';
            repaintAll();
          },
        }),
      );
    }
  };
  for (const [id, t] of TABS) tabs.append(el('button', { type: 'button', 'data-tab': id, text: t, onclick: () => openTab(id) }));
  openTab(tab);

  // colours
  const swatches = el('div', { class: 'swatches' });
  const drawSwatches = () => {
    swatches.innerHTML = '';
    for (const c of COLORS) {
      swatches.append(
        el('button', {
          class: (b.color || '') === c ? 'on' : '',
          style: `background:${c || '#15171c'}`,
          title: c || T('검정', 'Black'),
          onclick: () => {
            b.color = c;
            drawSwatches();
            repaintAll();
          },
        }),
      );
    }
    const custom = el('input', { type: 'color', value: b.color || '#15171c' });
    custom.addEventListener('input', () => {
      b.color = custom.value;
      repaintAll();
    });
    swatches.append(custom);
  };
  drawSwatches();
  const colorMode = seg(
    [['background', T('버튼에 칠하기', 'Fill the key')], ['icon', T('아이콘에 칠하기', 'Colour the icon')]],
    b.colorMode || 'background',
    (v) => {
      if (v === 'icon') b.colorMode = 'icon';
      else delete b.colorMode;
      repaintAll();
    },
  );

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
    el(
      'div',
      { class: 'icon-row' },
      big,
      el('div', {}, el('label', { class: 'field' }, el('span', { text: T('이름', 'Label') }), label), el('div', { class: 'field' }, el('span', { text: T('이름 위치', 'Label position') }), labelPos)),
    ),
    el('div', { class: 'field' }, el('span', { text: T('모양', 'Look') }), tabs, lookBody),
    el('div', { class: 'field' }, el('span', { text: T('색상', 'Colour') }), swatches, colorMode),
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

// ───────────────────────────── look pickers
function glyphPicker(b, onChange) {
  const search = el('input', { type: 'search', placeholder: T('아이콘 검색 (예: 마이크, play)', 'Search icons (e.g. mic, play)'), spellcheck: 'false' });
  const list = el('div', { class: 'glyph-list' });
  const pick = (name) => {
    b.glyph = name;
    delete b.image;
    b.icon = '';
    list.querySelectorAll('.on').forEach((x) => x.classList.remove('on'));
    list.querySelector(`[data-g="${name}"]`)?.classList.add('on');
    onChange();
  };
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    const match = (n) => !q || n.includes(q) || (G.ko[n] || '').includes(q);
    let html = '';
    for (const g of G.groups) {
      const names = g.icons.filter(match);
      if (!names.length) continue;
      if (!q) html += `<div class="glyph-group">${esc(ko ? g.ko : g.en)}</div>`;
      html += names.map((n) => `<button type="button" data-g="${n}" title="${n}${G.ko[n] ? ' · ' + esc(G.ko[n]) : ''}" class="${b.glyph === n ? 'on' : ''}">${SVG_OPEN}${G.icons[n]}</svg></button>`).join('');
    }
    list.innerHTML = html || `<p class="muted small">${T('찾는 아이콘이 없어요. 영어 이름으로도 찾아보세요.', 'No icon found. Try an English word.')}</p>`;
  };
  list.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-g]');
    if (btn) pick(btn.dataset.g);
  });
  search.addEventListener('input', draw);
  draw();
  setTimeout(() => list.querySelector('.on')?.scrollIntoView({ block: 'nearest' }), 0);
  return el('div', {}, search, list);
}

function emojiPicker(b, onChange) {
  const input = el('input', { class: 'icon-input', value: b.icon, maxlength: 16, title: T('이모지나 짧은 글자', 'Emoji or short text') });
  const set = (v) => {
    b.icon = v;
    delete b.glyph;
    delete b.image;
    onChange();
  };
  input.addEventListener('input', () => set(input.value.trim()));
  const grid = el(
    'div',
    { class: 'emoji-grid' },
    ...EMOJIS.map((e) =>
      el('button', {
        type: 'button',
        text: e,
        onclick: () => {
          input.value = e;
          set(e);
        },
      }),
    ),
  );
  return el('div', { class: 'emoji-pick' }, input, grid);
}

function photoPicker(b, onChange) {
  const file = el('input', { type: 'file', accept: 'image/*', hidden: true });
  file.addEventListener('change', () => file.files[0] && setPicture(b, file.files[0]));
  const drop = el(
    'div',
    { class: 'drop', role: 'button', tabindex: '0' },
    el('b', { text: b.image ? T('다른 사진으로 바꾸기', 'Replace picture') : T('사진 고르기', 'Choose a picture') }),
    el('span', { class: 'muted small', text: T('끌어다 놓거나 붙여넣기(⌘V)도 돼요 · PNG, JPG, GIF, WebP', 'Or drag it here, or paste (⌘V) · PNG, JPG, GIF, WebP') }),
  );
  drop.addEventListener('click', () => file.click());
  drop.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && file.click());
  drop.addEventListener('dragover', (e) => {
    e.preventDefault();
    drop.classList.add('over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    const f = [...e.dataTransfer.files].find((x) => x.type.startsWith('image/'));
    if (f) setPicture(b, f);
  });
  const box = el('div', {}, drop, file);
  if (b.image) {
    const fit = el('div', { class: 'seg' });
    for (const [v, t] of [['cover', T('꽉 채우기', 'Fill')], ['contain', T('전체 보이기', 'Fit')]]) {
      fit.append(
        el('button', {
          type: 'button',
          class: (b.fit || 'cover') === v ? 'on' : '',
          text: t,
          onclick: () => {
            if (v === 'contain') b.fit = 'contain';
            else delete b.fit;
            fit.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.textContent === t));
            onChange();
          },
        }),
      );
    }
    box.append(
      el(
        'div',
        { class: 'photo-row' },
        fit,
        el('button', {
          class: 'btn ghost small danger',
          text: T('사진 빼기', 'Remove picture'),
          onclick: () => {
            delete b.image;
            delete b.fit;
            b.glyph = 'image';
            lookTab = 'icon';
            onChange();
            renderInspector();
          },
        }),
      ),
      el('p', { class: 'hint', text: T('GIF는 움직이는 그대로 보여요. "전체 보이기"는 로고처럼 잘리면 안 되는 그림에 좋아요.', 'GIFs keep animating. "Fit" is best for logos that must not be cropped.') }),
    );
  }
  return box;
}

// ───────────────────────────── boot
async function load() {
  const [state, glyphs] = await Promise.all([api('GET', 'state'), fetch('/glyphs.json').then((r) => r.json()).catch(() => null)]);
  S = state;
  if (glyphs) G = glyphs;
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
