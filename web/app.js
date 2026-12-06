// PhoneDeck – phone client. Plain JavaScript, no build step.
// Connects to the computer over WebSocket, draws the deck, sends button presses.
import { fitGrid, PAGE_COLORS, paintKey } from './keys.js';

const $ = (s) => document.querySelector(s);
const el = (tag, cls) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  return e;
};
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const ko = /^ko/i.test(navigator.language || '');
const T = (k, e) => (ko ? k : e);
document.documentElement.lang = ko ? 'ko' : 'en';

const ua = navigator.userAgent;
const isIOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const isAndroid = /Android/.test(ua);
const isSamsung = /SamsungBrowser/.test(ua);
const isMobile = isIOS || isAndroid;
const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  window.matchMedia('(display-mode: fullscreen)').matches ||
  navigator.standalone === true;

// ───────────────────────────── pairing token
// The token lives in the URL (so "Add to Home Screen" keeps it) and in localStorage.
// iOS home-screen apps have their own storage, so a re-paired token may only be in one of them:
// try each candidate and move on if the computer rejects it.
const TOKEN_KEY = 'phonedeck.token';
const urlToken = new URLSearchParams(location.search).get('k') || '';
const storedToken = localStorage.getItem(TOKEN_KEY) || '';
const tokenCandidates = [...new Set([urlToken, storedToken].filter(Boolean))];
let token = tokenCandidates[0] || '';
if (token) localStorage.setItem(TOKEN_KEY, token);
if (token && !urlToken) history.replaceState(null, '', `/?k=${encodeURIComponent(token)}`);

function useToken(t) {
  token = t;
  localStorage.setItem(TOKEN_KEY, t);
  history.replaceState(null, '', `/?k=${encodeURIComponent(t)}`);
}

// ───────────────────────────── preferences
const prefs = {
  wake: localStorage.getItem('phonedeck.wake') !== '0',
  haptics: localStorage.getItem('phonedeck.haptics') !== '0',
};
function setPref(k, v) {
  prefs[k] = v;
  localStorage.setItem(`phonedeck.${k}`, v ? '1' : '0');
}

// ───────────────────────────── state
let deck = null;
let states = {};
let current = Number(sessionStorage.getItem('phonedeck.page') || 0);
let ws = null;
let connected = false;
let everConnected = false;
let rid = 0;
const pending = new Map();
let retryDelay = 400;
let retryTimer = null;
let offlineTimer = null;
let fatal = null;
let firstDeck = true;
let pongTimer = null;

const appEl = $('#app');
const screenEl = $('#screen');
const pagesEl = $('#pages');
const tabsEl = $('#tabs');
const statusEl = $('#status-led');
const knobEl = $('#knob');
const fsBtn = $('#fs-btn');

// ───────────────────────────── haptics
let hapticLabel = null;
function haptic(kind = 'tap') {
  if (!prefs.haptics) return;
  try {
    if (navigator.vibrate) {
      navigator.vibrate(kind === 'err' ? [18, 50, 18] : kind === 'tick' ? 4 : 10);
      return;
    }
    if (isIOS) {
      // iOS Safari has no vibrate API. Toggling a native <input switch> makes the
      // Taptic Engine tick (iOS 18+). Apple may restrict this in newer releases.
      if (!hapticLabel) {
        const input = el('input');
        input.type = 'checkbox';
        input.setAttribute('switch', '');
        input.id = 'pd-haptic';
        hapticLabel = el('label');
        hapticLabel.htmlFor = 'pd-haptic';
        const wrap = el('div');
        wrap.style.cssText = 'position:fixed;left:-20px;top:-20px;width:1px;height:1px;opacity:0;overflow:hidden;pointer-events:none';
        wrap.append(input, hapticLabel);
        document.body.append(wrap);
      }
      hapticLabel.click();
    }
  } catch {
    /* never let haptics break a press */
  }
}

// ───────────────────────────── keep the screen awake
let wakeLock = null;
let wakeVideo = null;
async function applyWake() {
  if (!prefs.wake || document.visibilityState !== 'visible') return releaseWake();
  if ('wakeLock' in navigator && window.isSecureContext) {
    try {
      if (!wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => (wakeLock = null));
      }
      return;
    } catch {
      /* fall back to the video trick */
    }
  }
  if (!isMobile) return;
  // Plain http has no Wake Lock API: a tiny muted looping video keeps most phones awake.
  if (!wakeVideo) {
    wakeVideo = el('video');
    wakeVideo.setAttribute('playsinline', '');
    wakeVideo.setAttribute('muted', '');
    wakeVideo.muted = true;
    wakeVideo.loop = true;
    wakeVideo.src = '/nosleep.mp4';
    wakeVideo.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
    document.body.append(wakeVideo);
  }
  if (wakeVideo.paused) wakeVideo.play().catch(() => {});
}
function releaseWake() {
  if (wakeLock) wakeLock.release().catch(() => {});
  wakeLock = null;
  if (wakeVideo) wakeVideo.pause();
}

// ───────────────────────────── connection
function setStatus(s) {
  statusEl.classList.toggle('on', s === 'on');
  statusEl.classList.toggle('off', s === 'off');
}

function connect() {
  clearTimeout(retryTimer);
  if (!token) return showFatal('notoken');
  // A rejected key won't start working by itself: wait for a re-pair (paste / retry),
  // and don't redraw the overlay while the user is pasting a new link.
  if (fatal === 'badtoken') return;
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  setStatus('connecting');
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const sock = new WebSocket(`${proto}://${location.host}/ws?k=${encodeURIComponent(token)}`);
  ws = sock;

  sock.onopen = () => {
    if (ws !== sock) return;
    connected = true;
    everConnected = true;
    fatal = null;
    retryDelay = 400;
    clearTimeout(offlineTimer);
    offlineTimer = null;
    setStatus('on');
    hideOverlay();
    useToken(token);
    sock.send(JSON.stringify({ t: 'hello', standalone: isStandalone() }));
  };

  sock.onmessage = (ev) => {
    let m;
    try {
      m = JSON.parse(ev.data);
    } catch {
      return;
    }
    onMessage(m);
  };

  sock.onclose = (ev) => {
    if (ws !== sock) return;
    ws = null;
    connected = false;
    for (const p of pending.values()) p.fail(T('연결이 끊겼어요', 'Disconnected'));
    pending.clear();

    if (ev.code === 4001) {
      const next = tokenCandidates[tokenCandidates.indexOf(token) + 1];
      if (next) {
        token = next;
        return connect();
      }
      setStatus('off');
      return showFatal('badtoken');
    }
    setStatus('connecting');
    if (!offlineTimer) offlineTimer = setTimeout(showOffline, everConnected ? 2500 : 1200);
    retryTimer = setTimeout(connect, retryDelay);
    retryDelay = Math.min(retryDelay * 1.6, 5000);
  };
  sock.onerror = () => {};
}

/** After the phone wakes up, a socket can look open but be dead. Ping it. */
function checkAlive() {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    retryDelay = 400;
    return connect();
  }
  clearTimeout(pongTimer);
  ws.send(JSON.stringify({ t: 'ping' }));
  pongTimer = setTimeout(() => {
    const s = ws;
    ws = null;
    connected = false;
    if (s) {
      s.onclose = null;
      try {
        s.close();
      } catch {
        /* ignore */
      }
    }
    retryDelay = 400;
    connect();
  }, 2500);
}

function onMessage(m) {
  switch (m.t) {
    case 'deck': {
      const pageId = deck?.pages[current]?.id;
      deck = m.deck;
      states = m.states || {};
      render(pageId);
      if (firstDeck) {
        firstDeck = false;
        maybeHopToLocal().then(maybeShowInstall);
      }
      break;
    }
    case 'states':
      states = m.states || {};
      applyStates();
      break;
    case 'knobError':
      haptic('err');
      toast(m.error || T('볼륨을 바꾸지 못했어요', 'Could not change the volume'), true, m.hint);
      break;
    case 'result': {
      const p = pending.get(m.rid);
      if (!p) break;
      pending.delete(m.rid);
      if (m.ok) p.done(m);
      else p.fail(m.error, m.hint);
      break;
    }
    case 'goto':
      goToPageId(m.page);
      break;
    case 'pong':
      clearTimeout(pongTimer);
      break;
  }
}

// ───────────────────────────── rendering
function imageUrl(src) {
  return src ? `${src}?k=${encodeURIComponent(token)}` : '';
}

function render(keepPageId) {
  if (!deck) return;
  pagesEl.innerHTML = '';
  for (const page of deck.pages) {
    const sec = el('section', 'page');
    sec.dataset.page = page.id;
    const grid = el('div', 'grid');
    for (const b of page.buttons) grid.append(b ? keyEl(b) : el('div', 'slot-empty'));
    sec.append(grid);
    pagesEl.append(sec);
  }
  const keep = keepPageId ? deck.pages.findIndex((p) => p.id === keepPageId) : -1;
  current = keep >= 0 ? keep : Math.min(Math.max(0, current), deck.pages.length - 1);
  knobEl.hidden = !deck.knob;
  renderTabs();
  lastFit = null;
  layout(false);
  applyStates();
  scrollToPage(current, false);
}

function keyEl(b) {
  const k = el('button', 'key');
  k.type = 'button';
  k.dataset.id = b.id;
  paintKey(k, b, { svg: b.svg, img: imageUrl(b.image) });
  if (b.toggle) {
    k.classList.add('toggle');
    k.dataset.toggle = b.toggle;
  }
  if (b.kind === 'page') k.classList.add('link');
  k.setAttribute('aria-label', b.label || b.icon || b.id);
  // Instant "pressed" look on touch; the action itself fires on click.
  k.addEventListener('pointerdown', () => k.classList.add('down'));
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) k.addEventListener(ev, () => k.classList.remove('down'));
  k.addEventListener('click', () => press(b, k));
  return k;
}

// ───────────────────────────── layout: fill the screen in portrait and landscape
let lastFit = null;

function layout(animate = true) {
  if (!deck) return;
  const land = window.innerWidth > window.innerHeight;
  appEl.classList.toggle('land', land);
  const W = pagesEl.clientWidth;
  const H = pagesEl.clientHeight;
  if (!W || !H) return;
  const pad = Math.round(Math.max(10, Math.min(20, Math.min(W, H) * 0.04)));
  // Same key size on every page, so muscle memory carries over.
  const n = Math.max(1, ...deck.pages.map((p) => p.buttons.length));
  const setting = land ? deck.landscapeColumns : deck.columns;
  const fit = fitGrid(n, W - pad * 2, H - pad * 2, { cols: setting === 'auto' ? 0 : Number(setting) || 0 });
  const same = lastFit && lastFit.cols === fit.cols && Math.abs(lastFit.tile - fit.tile) < 1 && lastFit.gap === fit.gap;
  if (same) return;

  // FLIP: remember where the keys were, re-lay them out, then glide them to their new spots.
  const grid = pagesEl.children[current]?.firstChild;
  const before = animate && lastFit && grid ? rects(grid) : null;

  scrollLockUntil = Date.now() + 120;
  pagesEl.style.setProperty('--pad', `${pad}px`);
  pagesEl.querySelectorAll('.page').forEach((sec) => {
    sec.classList.toggle('scroll', fit.scroll);
    const g = sec.firstChild;
    g.style.gridTemplateColumns = `repeat(${fit.cols}, ${fit.tile}px)`;
    g.style.gridAutoRows = `${fit.tile}px`;
    g.style.setProperty('--gap', `${fit.gap}px`);
  });
  lastFit = fit;
  pagesEl.scrollLeft = current * pagesEl.clientWidth;

  if (before) {
    const after = rects(grid);
    for (const [node, a] of after) {
      const b = before.get(node);
      if (!b) continue;
      const dx = b.left - a.left;
      const dy = b.top - a.top;
      const s = b.width / a.width;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(s - 1) < 0.01) continue;
      node.animate(
        [{ transformOrigin: 'top left', transform: `translate(${dx}px, ${dy}px) scale(${s})` }, { transformOrigin: 'top left', transform: 'none' }],
        { duration: 320, easing: 'cubic-bezier(.2,.8,.2,1)' },
      );
    }
  }
}

/** Key positions relative to the screen panel (which itself moves when the phone rotates). */
function rects(grid) {
  const base = screenEl.getBoundingClientRect();
  const map = new Map();
  for (const node of grid.children) {
    const r = node.getBoundingClientRect();
    map.set(node, { left: r.left - base.left, top: r.top - base.top, width: r.width || 1 });
  }
  return map;
}

function renderTabs() {
  tabsEl.innerHTML = '';
  tabsEl.hidden = !deck || deck.pages.length < 2;
  if (tabsEl.hidden) return;
  deck.pages.forEach((p, i) => {
    const t = el('button', 'hw pk');
    t.type = 'button';
    t.textContent = String(i + 1);
    t.title = p.name;
    t.setAttribute('aria-label', p.name);
    t.style.setProperty('--led', PAGE_COLORS[i % PAGE_COLORS.length]);
    t.addEventListener('click', () => {
      haptic();
      scrollToPage(i, true);
    });
    tabsEl.append(t);
  });
  updateTabs();
}

let flashTimer = null;
function flashPageName() {
  const f = $('#page-flash');
  const p = deck?.pages[current];
  if (!p || deck.pages.length < 2) return;
  f.textContent = p.name;
  f.style.color = PAGE_COLORS[current % PAGE_COLORS.length];
  f.classList.add('show');
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => f.classList.remove('show'), 900);
}

function updateTabs() {
  [...tabsEl.children].forEach((t, i) => t.classList.toggle('on', i === current));
  // Centre the active page button by hand: scrollIntoView would cancel the page's smooth scroll.
  const t = tabsEl.children[current];
  if (t && appEl.classList.contains('land')) tabsEl.scrollTo({ top: t.offsetTop - (tabsEl.clientHeight - t.offsetHeight) / 2 });
  else if (t) tabsEl.scrollTo({ left: t.offsetLeft - (tabsEl.clientWidth - t.offsetWidth) / 2 });
  sessionStorage.setItem('phonedeck.page', String(current));
}

// While we scroll the pages ourselves, the in-between positions must not count as a swipe.
let scrollLockUntil = 0;

function scrollToPage(i, smooth) {
  const changedPage = i !== current;
  current = i;
  scrollLockUntil = Date.now() + (smooth ? 800 : 120);
  pagesEl.scrollTo({ left: i * pagesEl.clientWidth, behavior: smooth ? 'smooth' : 'auto' });
  updateTabs();
  if (smooth && changedPage) flashPageName();
}

function goToPageId(id) {
  const i = deck ? deck.pages.findIndex((p) => p.id === id) : -1;
  if (i >= 0 && i !== current) scrollToPage(i, true);
}

pagesEl.addEventListener(
  'scroll',
  () => {
    if (Date.now() < scrollLockUntil) return;
    const i = Math.round(pagesEl.scrollLeft / Math.max(1, pagesEl.clientWidth));
    if (i !== current && deck && i < deck.pages.length) {
      current = i;
      updateTabs();
      flashPageName();
    }
  },
  { passive: true },
);

function applyStates() {
  pagesEl.querySelectorAll('.key.toggle').forEach((k) => k.classList.toggle('active', !!states[k.dataset.toggle]));
  // While the user is turning the dial, their own value wins over slightly older echoes.
  if (Date.now() > knob.localUntil) {
    knob.level = typeof states.volume === 'number' ? states.volume : null;
    knob.muted = !!states.outputMute;
  } else if (states.outputMute === true) {
    knob.muted = true;
  }
  drawKnob();
}

// ───────────────────────────── volume dial
// Turn it like a real knob (circular drag). Tap to mute. 270° of travel = 0–100 %.
const DEG_PER_STEP = 2.7;
const knob = { level: null, muted: false, pending: 0, acc: 0, rot: 0, sendTimer: 0, localUntil: 0, lastTick: 0 };

function drawKnob() {
  if (!deck?.knob) return;
  const known = knob.level !== null;
  knobEl.classList.toggle('unknown', !known);
  knobEl.classList.toggle('muted', knob.muted);
  const lvl = known ? knob.level : 0;
  const levelEl = knobEl.querySelector('.level');
  levelEl.style.strokeDasharray = known ? `${lvl} 100` : '';
  levelEl.style.opacity = known && (knob.muted || lvl === 0) ? '0' : '';
  const rot = known ? -135 + (270 * lvl) / 100 : knob.rot;
  knobEl.querySelector('.knob-cap').style.setProperty('--rot', `${rot}deg`);
  $('#knob-val').textContent = knob.muted ? 'MUTE' : known ? String(lvl) : '';
  $('#knob-unit').textContent = knob.muted ? '' : 'VOL';
  knobEl.setAttribute('aria-valuenow', known ? String(lvl) : '');
}

function turnKnob(deg) {
  knob.acc += deg / DEG_PER_STEP;
  const step = Math.trunc(knob.acc);
  if (!step) return;
  knob.acc -= step;
  if (knob.level !== null) {
    const next = Math.max(0, Math.min(100, knob.level + step));
    if (next === knob.level && !knob.muted) return; // already at the end stop
    knob.level = next;
  }
  knob.rot += step * DEG_PER_STEP;
  knob.muted = false;
  knob.pending += step;
  knob.localUntil = Date.now() + 900;
  drawKnob();
  const now = Date.now();
  if (now - knob.lastTick > 45) {
    knob.lastTick = now;
    haptic('tick');
  }
  if (!knob.sendTimer) knob.sendTimer = setTimeout(flushKnob, 70);
}

function flushKnob() {
  clearTimeout(knob.sendTimer);
  knob.sendTimer = 0;
  if (!knob.pending) return;
  if (!connected || !ws) {
    knob.pending = 0;
    return toast(T('컴퓨터와 연결되어 있지 않아요', 'Not connected to your computer'), true);
  }
  ws.send(JSON.stringify({ t: 'knob', delta: knob.pending }));
  knob.pending = 0;
}

(function setupKnob() {
  let drag = null;
  knobEl.addEventListener('pointerdown', (e) => {
    const r = knobEl.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    drag = { id: e.pointerId, cx, cy, x: e.clientX, y: e.clientY, a: Math.atan2(e.clientY - cy, e.clientX - cx), moved: false, t: performance.now() };
    knobEl.setPointerCapture(e.pointerId);
    knobEl.classList.add('grab');
    if (prefs.wake) applyWake();
  });
  knobEl.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 6) drag.moved = true;
    const dx = e.clientX - drag.cx;
    const dy = e.clientY - drag.cy;
    if (Math.hypot(dx, dy) < 12) return; // angles jump around the centre
    const a = Math.atan2(dy, dx);
    let d = a - drag.a;
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    drag.a = a;
    turnKnob((d * 180) / Math.PI);
  });
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const tap = !drag.moved && performance.now() - drag.t < 450;
    drag = null;
    knobEl.classList.remove('grab');
    flushKnob();
    if (tap) pressKnob();
  };
  knobEl.addEventListener('pointerup', end);
  knobEl.addEventListener('pointercancel', end);
})();

function pressKnob() {
  haptic();
  if (!connected || !ws) return toast(T('컴퓨터와 연결되어 있지 않아요', 'Not connected to your computer'), true);
  ws.send(JSON.stringify({ t: 'knob', press: true }));
}

// ───────────────────────────── full screen
const docEl = document.documentElement;
const canFullscreen = () => !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
const inFullscreen = () => !!(document.fullscreenElement || document.webkitFullscreenElement) || window.matchMedia('(display-mode: fullscreen)').matches;
const FS_ENTER =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/></svg>';
const FS_EXIT =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3v3a2 2 0 0 1-2 2H3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M16 21v-3a2 2 0 0 1 2-2h3"/></svg>';

/** iPhone home-screen apps are already full screen; Safari tabs can only get there via "Add to Home Screen". */
function updateFullscreenButton() {
  const fullAlready = window.matchMedia('(display-mode: fullscreen)').matches || (isIOS && isStandalone() && !canFullscreen());
  fsBtn.hidden = fullAlready || (!canFullscreen() && !isIOS);
  const on = !!(document.fullscreenElement || document.webkitFullscreenElement);
  fsBtn.innerHTML = on ? FS_EXIT : FS_ENTER;
  fsBtn.setAttribute('aria-label', on ? T('전체 화면 끝내기', 'Exit full screen') : T('전체 화면', 'Full screen'));
}

function toggleFullscreen() {
  haptic();
  if (canFullscreen()) {
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      (document.exitFullscreen || document.webkitExitFullscreen)?.call(document);
    } else {
      const req = docEl.requestFullscreen || docEl.webkitRequestFullscreen;
      Promise.resolve(req?.call(docEl, { navigationUI: 'hide' })).catch(() => toast(T('전체 화면을 켤 수 없어요', 'Full screen is not available'), true));
    }
    return;
  }
  // iPhone Safari has no full screen for web pages: the home-screen app is the full-screen mode.
  showInstall(true, true);
}
fsBtn.addEventListener('click', toggleFullscreen);
document.addEventListener('fullscreenchange', updateFullscreenButton);
document.addEventListener('webkitfullscreenchange', updateFullscreenButton);
updateFullscreenButton();

// ───────────────────────────── pressing
function flash(k, cls) {
  k.classList.remove('ok', 'err');
  void k.offsetWidth;
  k.classList.add(cls);
  setTimeout(() => k.classList.remove(cls), 500);
}

function press(b, k) {
  haptic();
  if (prefs.wake) applyWake();

  // Page links are handled on the phone – instant, and they work offline.
  if (b.kind === 'page') {
    if (b.page) goToPageId(b.page);
    return;
  }
  if (!b.kind) return;
  if (!connected || !ws) {
    flash(k, 'err');
    toast(T('컴퓨터와 연결되어 있지 않아요', 'Not connected to your computer'), true);
    return;
  }

  const id = ++rid;
  k.classList.add('busy');
  const timer = setTimeout(() => {
    if (!pending.has(id)) return;
    pending.delete(id);
    k.classList.remove('busy');
    flash(k, 'err');
    toast(T('컴퓨터가 응답하지 않아요', 'No response from the computer'), true);
  }, 20_000);
  pending.set(id, {
    done(m) {
      clearTimeout(timer);
      k.classList.remove('busy');
      flash(k, 'ok');
      if (m.goto) goToPageId(m.goto);
      if (m.output) toast(m.output);
    },
    fail(error, hint) {
      clearTimeout(timer);
      k.classList.remove('busy');
      flash(k, 'err');
      haptic('err');
      toast(error || T('실행하지 못했어요', 'Failed'), true, hint);
    },
  });
  ws.send(JSON.stringify({ t: 'press', id: b.id, rid: id }));
}

// ───────────────────────────── toast
let toastTimer = null;
function toast(msg, isErr = false, hint = '') {
  const t = $('#toast');
  t.innerHTML = esc(msg) + (hint ? `<small>${esc(hint)}</small>` : '');
  t.classList.toggle('err', isErr);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), hint ? 6000 : 2600);
}

// ───────────────────────────── overlay
function showOverlay({ title, text = '', list = [], spinner = false, retry = '', extra = null }) {
  $('#overlay-spinner').hidden = !spinner;
  $('#overlay-title').textContent = title;
  $('#overlay-text').textContent = text;
  const ul = $('#overlay-list');
  ul.innerHTML = list.map((li) => `<li>${li}</li>`).join('');
  if (extra) ul.append(extra);
  const btn = $('#overlay-retry');
  btn.hidden = !retry;
  btn.textContent = retry;
  $('#overlay').hidden = false;
}
function hideOverlay() {
  $('#overlay').hidden = true;
}

$('#overlay-retry').addEventListener('click', () => {
  if (fatal === 'badtoken') location.reload();
  retryDelay = 400;
  connect();
});

function showOffline() {
  offlineTimer = null;
  if (connected || fatal) return;
  showOverlay({
    spinner: true,
    title: T('컴퓨터를 찾는 중…', 'Looking for your computer…'),
    text: T('오래 걸리면 아래를 확인해 주세요.', 'If this takes a while, check:'),
    list: [
      T('폰과 컴퓨터가 <b>같은 Wi-Fi</b>에 연결돼 있나요?', 'Are the phone and computer on the <b>same Wi-Fi</b>?'),
      T('컴퓨터에서 <code>phonedeck</code>이 실행 중인가요?', 'Is <code>phonedeck</code> running on the computer?'),
      T(
        '회사·카페 Wi-Fi는 기기끼리 연결을 막기도 해요. 컴퓨터를 폰의 개인용 핫스팟에 연결해 보세요.',
        'Office/café Wi-Fi often blocks device-to-device traffic. Try joining the computer to your phone’s hotspot.',
      ),
    ],
    retry: T('다시 연결', 'Retry'),
  });
}

function showFatal(kind) {
  fatal = kind;
  if (kind === 'notoken') {
    showOverlay({
      title: T('QR 코드로 열어 주세요', 'Open PhoneDeck from the QR code'),
      text: T('컴퓨터에서 아래 명령을 실행하고, 나오는 QR 코드를 폰 카메라로 스캔하세요.', 'Run this on your computer, then scan the QR code with your phone camera.'),
      list: ['<code>phonedeck qr</code>'],
    });
    return;
  }
  // badtoken: let the user paste the new link (handy inside a home-screen app).
  const box = el('li');
  box.innerHTML = `<div style="margin-bottom:6px">${T('새 연결 링크를 붙여 넣어도 돼요', 'Or paste the new link')}</div>
    <input id="relink" inputmode="url" autocomplete="off" placeholder="http://…/?k=…"
      style="width:100%;padding:10px;border-radius:10px;border:1px solid var(--line);background:#0b0d12;color:var(--text);font-size:15px" />`;
  showOverlay({
    title: T('연결 키가 바뀌었어요', 'The pairing key changed'),
    text: T('컴퓨터에서 새 QR 코드를 스캔해 주세요. 홈 화면 아이콘을 쓰고 있다면 지우고 다시 추가하는 게 가장 확실해요.', 'Scan the new QR code from your computer. If you use the home-screen icon, removing and re-adding it is the surest fix.'),
    list: ['<code>phonedeck qr</code>'],
    extra: box,
    retry: T('다시 시도', 'Try again'),
  });
  $('#relink').addEventListener('change', (e) => {
    try {
      const k = new URL(e.target.value.trim()).searchParams.get('k');
      if (k) {
        useToken(k);
        fatal = null;
        hideOverlay();
        connect();
      }
    } catch {
      toast(T('링크 형식이 아니에요', 'That is not a valid link'), true);
    }
  });
}

// ───────────────────────────── stable address (.local) for the home-screen icon
async function maybeHopToLocal() {
  const s = deck?.server;
  if (!s?.localName || isStandalone()) return;
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(location.hostname)) return;
  if (sessionStorage.getItem('phonedeck.hopTried')) return;
  sessionStorage.setItem('phonedeck.hopTried', '1');
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1800);
    const r = await fetch(`http://${s.localName}:${s.port}/api/ping`, { signal: ctrl.signal, cache: 'no-store' });
    clearTimeout(timer);
    const j = await r.json();
    // Same server reachable by name → move there before "Add to Home Screen",
    // so the icon keeps working when the computer's IP address changes.
    if (j.instance === s.instance) {
      location.replace(`http://${s.localName}:${s.port}/?k=${encodeURIComponent(token)}`);
      await new Promise(() => {}); // stop here while navigating
    }
  } catch {
    /* name not resolvable from this phone – stay on the IP */
  }
}

// ───────────────────────────── sheets: install guide + menu
const SHARE_SVG =
  '<svg class="share-glyph" viewBox="0 0 24 24" fill="none" stroke="#60a5fa" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>';

function openSheet(html, bind) {
  $('#sheet-body').innerHTML = html;
  $('#sheet').hidden = false;
  bind?.($('#sheet-body'));
}
function closeSheet() {
  $('#sheet').hidden = true;
}
$('#sheet').addEventListener('click', (e) => {
  if (e.target.id === 'sheet') closeSheet();
});

function installSteps() {
  if (isIOS) {
    return [
      T(`Safari의 <b>공유</b> 버튼 ${SHARE_SVG} 을 누르세요. (iOS 26은 <b>⋯</b> 버튼 안에 있어요)`, `Tap Safari’s <b>Share</b> button ${SHARE_SVG}. (On iOS 26 it’s inside the <b>⋯</b> button.)`),
      T('<b>홈 화면에 추가</b>를 누르세요.', 'Tap <b>Add to Home Screen</b>.'),
      T('<b>웹 앱으로 열기</b>가 켜져 있으면 그대로 두고 <b>추가</b>를 누르세요.', 'Leave <b>Open as Web App</b> on and tap <b>Add</b>.'),
      T('이제 홈 화면의 <b>PhoneDeck</b> 아이콘으로 여세요. 주소창 없이 전체 화면으로 열려요.', 'Open <b>PhoneDeck</b> from your home screen – full screen, no address bar.'),
    ];
  }
  if (isSamsung) {
    return [
      T('아래쪽 <b>≡ 메뉴</b>를 누르세요.', 'Tap the <b>≡ menu</b> at the bottom.'),
      T('<b>페이지 추가 → 홈 화면</b>을 누르세요.', 'Tap <b>Add page to → Home screen</b>.'),
      T('홈 화면의 <b>PhoneDeck</b> 아이콘으로 여세요. 주소창이 보이면 ⋯ 메뉴의 <b>전체 화면</b>을 쓰세요.', 'Open <b>PhoneDeck</b> from your home screen. If you see an address bar, use <b>Full screen</b> in the ⋯ menu.'),
    ];
  }
  return [
    T('오른쪽 위 <b>⋮ 메뉴</b>를 누르세요.', 'Tap the <b>⋮ menu</b> (top right).'),
    T('<b>홈 화면에 추가</b>(또는 <b>앱 설치</b>)를 누르세요.', 'Tap <b>Add to Home screen</b> (or <b>Install app</b>).'),
    T('홈 화면의 <b>PhoneDeck</b> 아이콘으로 여세요. 주소창이 보이면 ⋯ 메뉴의 <b>전체 화면</b>을 쓰세요.', 'Open <b>PhoneDeck</b> from your home screen. If you see an address bar, use <b>Full screen</b> in the ⋯ menu.'),
  ];
}

function showInstall(force = false, forFullscreen = false) {
  openSheet(
    `<h3>${forFullscreen ? T('전체 화면으로 쓰려면', 'To use it full screen') : T('홈 화면에 추가하기', 'Add to your home screen')}</h3>
     <p class="sub">${
       forFullscreen
         ? T('iPhone Safari는 웹 페이지를 전체 화면으로 띄울 수 없어요. 홈 화면에 추가해서 열면 주소창 없이 화면 전체를 써요.', 'iPhone Safari can’t show web pages full screen. Added to the home screen, PhoneDeck opens without the address bar and uses the whole screen.')
         : T('앱 설치 없이, 아이콘 하나로 바로 여는 스트림 덱이 돼요.', 'No app install – it becomes a one-tap Stream Deck.')
     }</p>
     <ol class="steps">${installSteps().map((s) => `<li>${s}</li>`).join('')}</ol>
     <div class="sheet-actions">
       ${force ? '' : `<button class="btn ghost" data-act="never">${T('다시 보지 않기', 'Don’t show again')}</button>`}
       <button class="btn" data-act="ok">${T('알겠어요', 'Got it')}</button>
     </div>`,
    (root) => {
      root.querySelector('[data-act="ok"]').addEventListener('click', () => {
        sessionStorage.setItem('phonedeck.installSeen', '1');
        closeSheet();
      });
      root.querySelector('[data-act="never"]')?.addEventListener('click', () => {
        localStorage.setItem('phonedeck.installDismissed', '1');
        closeSheet();
      });
    },
  );
}

function maybeShowInstall() {
  if (!isMobile || isStandalone()) return;
  if (localStorage.getItem('phonedeck.installDismissed') || sessionStorage.getItem('phonedeck.installSeen')) return;
  showInstall(false);
}

function showMenu() {
  const s = deck?.server;
  const sw = (on) => `<button class="switch ${on ? 'on' : ''}" role="switch" aria-checked="${on}"></button>`;
  openSheet(
    `<h3>${esc(s?.name || 'PhoneDeck')}</h3>
     <p class="sub">${connected ? T('연결됨', 'Connected') : T('연결 안 됨', 'Not connected')} · ${esc(location.host)}${s ? ` · v${esc(s.version)}` : ''}</p>
     <div class="row" data-pref="wake"><div>${T('화면 켜 두기', 'Keep screen on')}<small>${T('덱을 보는 동안 화면이 꺼지지 않게 해요', 'Stops the screen from sleeping while the deck is open')}</small></div>${sw(prefs.wake)}</div>
     <div class="row" data-pref="haptics"><div>${T('진동 피드백', 'Haptic feedback')}<small>${T('버튼을 누를 때 톡 하고 진동해요', 'A light tap when you press a key')}</small></div>${sw(prefs.haptics)}</div>
     ${!fsBtn.hidden ? `<div class="row"><div>${T('전체 화면', 'Full screen')}<small>${T('주소창과 상태 막대를 숨겨요', 'Hide the address and status bars')}</small></div><button class="btn ghost" data-act="fs">${inFullscreen() ? T('끄기', 'Exit') : T('켜기', 'Enter')}</button></div>` : ''}
     ${!isStandalone() && isMobile ? `<div class="row"><div>${T('홈 화면에 추가하는 방법', 'How to add to home screen')}</div><button class="btn ghost" data-act="install">${T('보기', 'Show')}</button></div>` : ''}
     <div class="row"><div>${T('버튼 편집', 'Edit buttons')}<small>${T('컴퓨터에서 <code>phonedeck edit</code>', 'On your computer: <code>phonedeck edit</code>')}</small></div></div>
     <div class="sheet-actions">
       <button class="btn ghost" data-act="reconnect">${T('다시 연결', 'Reconnect')}</button>
       <button class="btn" data-act="close">${T('닫기', 'Close')}</button>
     </div>`,
    (root) => {
      root.querySelectorAll('[data-pref]').forEach((row) => {
        const key = row.dataset.pref;
        const btn = row.querySelector('.switch');
        row.addEventListener('click', () => {
          setPref(key, !prefs[key]);
          btn.classList.toggle('on', prefs[key]);
          btn.setAttribute('aria-checked', String(prefs[key]));
          if (key === 'wake') applyWake();
          if (key === 'haptics') haptic();
        });
      });
      root.querySelector('[data-act="fs"]')?.addEventListener('click', () => {
        closeSheet();
        toggleFullscreen();
      });
      root.querySelector('[data-act="install"]')?.addEventListener('click', () => showInstall(true));
      root.querySelector('[data-act="reconnect"]').addEventListener('click', () => {
        closeSheet();
        checkAlive();
      });
      root.querySelector('[data-act="close"]').addEventListener('click', closeSheet);
    },
  );
}

$('#menu-btn').addEventListener('click', () => {
  haptic();
  showMenu();
});

// ───────────────────────────── lifecycle
// Rotation, split view, full screen or the dock changing size all resize the screen panel.
let resizeRaf = 0;
const relayout = () => {
  cancelAnimationFrame(resizeRaf);
  resizeRaf = requestAnimationFrame(() => {
    layout(true);
    pagesEl.scrollLeft = current * pagesEl.clientWidth;
    updateFullscreenButton();
  });
};
window.addEventListener('resize', relayout);
window.addEventListener('orientationchange', relayout);
new ResizeObserver(relayout).observe(screenEl);
appEl.classList.toggle('land', window.innerWidth > window.innerHeight);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    checkAlive();
    if (prefs.wake) applyWake();
  }
});
window.addEventListener('pageshow', () => checkAlive());
window.addEventListener('online', () => {
  retryDelay = 400;
  connect();
});
document.addEventListener('gesturestart', (e) => e.preventDefault()); // no pinch-zoom on iOS

connect();
