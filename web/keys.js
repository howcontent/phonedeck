// Shared by the phone deck (app.js) and the editor preview (edit.js):
// how a key looks, and how many columns make the keys as large as possible.

const SVG_OPEN =
  '<svg class="glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';

/**
 * Draw a key's face into element `k` (which already has class "key").
 * `b` is a button ({ label, icon, color, colorMode, labelPos, fit }), `svg` the built-in icon's
 * SVG body (trusted, bundled with PhoneDeck) and `img` the picture URL, if any.
 */
export function paintKey(k, b, { svg, img } = {}) {
  k.textContent = '';
  k.classList.remove('has-img', 'text-only', 'tint-icon', 'lbl-bottom', 'lbl-top', 'lbl-hidden');
  k.style.removeProperty('--c');
  k.style.removeProperty('--tint');

  const color = b.color || '';
  if (color && b.colorMode === 'icon') {
    k.classList.add('tint-icon');
    k.style.setProperty('--tint', color);
  } else if (color) {
    k.style.setProperty('--c', color);
  }

  const face = document.createElement('span');
  face.className = 'face';
  let art = true;
  if (img) {
    const i = document.createElement('img');
    i.className = b.fit === 'contain' ? 'img contain' : 'img';
    i.alt = '';
    i.draggable = false;
    i.decoding = 'async';
    i.src = img;
    i.addEventListener('error', () => {
      i.remove();
      k.classList.remove('has-img');
    });
    face.append(i);
    k.classList.add('has-img');
  } else if (svg) {
    face.innerHTML = `${SVG_OPEN}${svg}</svg>`;
  } else if (b.icon) {
    const e = document.createElement('span');
    e.className = 'emoji';
    e.textContent = b.icon;
    face.append(e);
  } else {
    art = false;
  }
  k.append(face);

  const label = document.createElement('span');
  label.className = 'label';
  if (!art) {
    // Text-only key ("BRB", "LIVE"…): the label is the face.
    k.classList.add('text-only');
    label.textContent = b.label || '·';
    face.append(label);
    return;
  }
  const pos = b.labelPos || 'bottom';
  k.classList.add(`lbl-${pos}`);
  if (b.label && pos !== 'hidden') {
    label.textContent = b.label;
    k.append(label);
  }
}

/**
 * Pick the grid for `n` keys inside a W×H box.
 * cols: a fixed column count, or 0 for "auto" (the count that gives the largest keys).
 */
export function fitGrid(n, W, H, { cols = 0, minTile = 54, maxTile = 210 } = {}) {
  n = Math.max(1, n);
  const ratio = 0.12; // gap as a share of the key size
  const size = (c, r) => Math.min(W / (c + ratio * (c - 1)), H / (r + ratio * (r - 1)));
  let best = null;
  const options = cols > 0 ? [cols] : Array.from({ length: Math.min(12, n) }, (_, i) => i + 1);
  for (const c of options) {
    const rows = Math.ceil(n / c);
    const tile = size(c, rows);
    if (!best || tile > best.tile + 0.5) best = { cols: c, rows, tile };
  }
  let { tile } = best;
  let scroll = false;
  if (tile < minTile) {
    // Too many keys to fit: keep them usable and let the page scroll.
    tile = Math.min(maxTile, Math.max(minTile, W / (best.cols + ratio * (best.cols - 1))));
    scroll = true;
  }
  tile = Math.floor(Math.min(maxTile, tile));
  const gap = Math.round(Math.min(18, Math.max(6, tile * ratio)));
  return { cols: best.cols, rows: best.rows, tile, gap, scroll };
}

/** LED colours for the page buttons, in order. */
export const PAGE_COLORS = ['#fb923c', '#facc15', '#4ade80', '#2dd4bf', '#60a5fa', '#a78bfa', '#f472b6'];
