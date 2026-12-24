// Ana pencerenin boyutu, konumu, ekranı ve büyütülmüş / tam ekran durumu (userData/window-state.json).
// Karar işlevi (placeWindow) saftır: ekran listesi dışarıdan verilir (tests/r5-masaustu.test.js).
// Ayrılmış ekran (dizüstü yuvadan çıktı), değişen çözünürlük: başlık çubuğu görünmüyorsa pencere var olan bir ekrana taşınır.
'use strict';
const path = require('node:path');

const DEFAULT = { width: 1400, height: 900 };
const MIN = { width: 640, height: 400 }; // yüksek ölçeklemede küçük ekran (1366×768, %150) pencereden dar kalmasın
const FILE = 'window-state.json';
const isBox = (b) => !!b && ['x', 'y', 'width', 'height'].every((k) => Number.isFinite(b[k]) && Math.abs(b[k]) < 1e6) && b.width > 0 && b.height > 0;
const round = (b) => ({ x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) });
const same = (a, b) => isBox(a) && isBox(b) && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/** Başlık çubuğu bu çalışma alanında tutulabilir mi: en az 120 × 16 birimlik parçası görünür */
function titleVisible(b, area) {
  const w = Math.min(b.x + b.width, area.x + area.width) - Math.max(b.x, area.x);
  const h = Math.min(b.y + 32, area.y + area.height) - Math.max(b.y, area.y);
  return w >= 120 && h >= 16;
}
function fitInto(size, area) {
  const width = Math.min(Math.max(size.width, MIN.width), area.width), height = Math.min(Math.max(size.height, MIN.height), area.height);
  return { x: Math.round(area.x + (area.width - width) / 2), y: Math.round(area.y + (area.height - height) / 2), width, height };
}

/**
 * Açılış yerleşimi → {x?, y?, width, height, maximized, fullscreen}.
 * displays: [{id, bounds, workArea}] (ilk öğe birincil ekran sayılır).
 */
function placeWindow(saved, displays) {
  const list = (Array.isArray(displays) ? displays : []).filter((d) => d && isBox(d.workArea));
  const maximized = saved?.maximized === true, fullscreen = saved?.fullscreen === true;
  if (!list.length) return { ...DEFAULT, maximized, fullscreen };
  if (!isBox(saved?.bounds)) return { ...fitInto(DEFAULT, list[0].workArea), maximized, fullscreen };
  const b = round(saved.bounds);
  const home = saved.display && (list.find((d) => same(d.bounds, saved.display.bounds)) || list.find((d) => d.id === saved.display.id));
  // büyütülmüş pencere başka bir ekrana geçirilmiş olabilir: o ekranda büyütülsün
  if ((maximized || fullscreen) && home && !titleVisible(b, home.workArea)) return { ...fitInto(b, home.workArea), maximized, fullscreen };
  const on = list.filter((d) => titleVisible(b, d.workArea));
  if (!on.length) return { ...fitInto(b, (home || list[0]).workArea), maximized, fullscreen };
  // çözünürlük küçüldüyse taşma kırpılır; birden çok ekrana yayılmış pencereye dokunulmaz
  if (on.length === 1 && list.length === 1) { b.width = Math.min(b.width, on[0].workArea.width); b.height = Math.min(b.height, on[0].workArea.height); }
  return { ...b, width: Math.max(b.width, MIN.width), height: Math.max(b.height, MIN.height), maximized, fullscreen };
}

function read(fsx, dir) {
  try { const o = JSON.parse(fsx.readFileSync(path.join(dir, FILE), 'utf8')); return o && typeof o === 'object' ? o : null; } catch { return null; }
}
/** Geçici dosya + yeniden adlandırma: yazarken kesilirse eski kayıt kalır */
function write(fsx, dir, state) {
  const f = path.join(dir, FILE), tmp = `${f}.${process.pid}.tmp`;
  try { fsx.mkdirSync(dir, { recursive: true }); fsx.writeFileSync(tmp, JSON.stringify(state)); fsx.renameSync(tmp, f); return true; } catch { try { fsx.unlinkSync(tmp); } catch { /* yok */ } return false; }
}
function capture(win, screen) {
  const bounds = win.getNormalBounds();
  if (!isBox(bounds)) return null;
  const s = { v: 1, bounds: round(bounds), maximized: !!win.isMaximized?.(), fullscreen: !!win.isFullScreen?.() };
  try { const d = screen.getDisplayMatching(win.getBounds()); if (d) s.display = { id: d.id, bounds: round(d.bounds) }; } catch { /* yok */ }
  return s;
}

/** Pencere değiştikçe kaydeder (0,5 sn durulunca, kapanırken hemen): süreç öldürülse de son yerleşim kalır. */
function track(win, { fs: fsx, dir, screen, delay = 500 }) {
  if (typeof win.getNormalBounds !== 'function') return () => {};
  let timer = null, last = '';
  const save = () => {
    clearTimeout(timer); timer = null;
    try {
      if (win.isDestroyed() || win.isMinimized()) return;
      const s = capture(win, screen), k = JSON.stringify(s);
      if (s && k !== last && write(fsx, dir, s)) last = k;
    } catch { /* pencere kapanıyor */ }
  };
  const later = () => { clearTimeout(timer); timer = setTimeout(save, delay); timer.unref?.(); };
  for (const ev of ['resize', 'move', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) win.on(ev, later);
  return save;
}

/** Electron screen → placeWindow ekran listesi (birincil ekran önde) */
function displaysOf(screen) {
  try { const p = screen.getPrimaryDisplay(); return [p, ...screen.getAllDisplays().filter((d) => d.id !== p.id)].map((d) => ({ id: d.id, bounds: d.bounds, workArea: d.workArea })); } catch { return []; }
}

module.exports = { placeWindow, titleVisible, read, write, capture, track, displaysOf, DEFAULT, MIN, FILE };
