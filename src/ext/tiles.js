// VPORTS / -VPORTS: model alanını döşeli bölmelere ayırır (paftada: MVIEW düzenleri, src/ext/paper.js).
// Saf mantık: src/layout/tiles.js · belge: docs/features/pafta.md
import { registerPointerFilter, registerLoadHook, registerDxfFinalizer, registerInit, getHost } from '../ext-api.js';
import { prompt } from '../prompt.js';
import { windowActive } from '../selection.js';
import { tilesOf } from '../layout/region.js';
import { tileAt, activateTile, splitTiles, singleTile, joinTile, toggleTiles, saveTiles, restoreTiles, deleteSaved, savedNames, unpackTiles } from '../layout/tiles.js';
import { writeVports, readVports } from '../layout/vportdxf.js';
import { ARR } from './paper.js';
import { t, tn } from '../i18n.js';

const say = (m, bad = false) => getHost().app.message?.(m, bad);
// siL: S, AutoCAD'de Save'dir
export const TILE_KEYS = {
  n2: { key: '2', tr: '2', id: 'n2' }, n3: { key: '3', tr: '3', id: 'n3' }, n4: { key: '4', tr: '4', id: 'n4' }, single: { key: 'SIngle', tr: 'TEk', id: 'single' }, join: { key: 'Join', tr: 'Birleştir', id: 'join' },
  toggle: { key: 'Toggle', tr: 'Geçiş', id: 'toggle' }, save: { key: 'Save', tr: 'Kaydet', id: 'save' }, restore: { key: 'Restore', tr: 'geri Yükle', id: 'restore' }, del: { key: 'Delete', tr: 'siL', id: 'del' }, list: { key: '?', tr: '?', id: 'list' },
};

/** VPORTS aracının model alanındaki akışı (z: promptTool aracı) */
export function modelVports(ed, z) {
  const title = 'VPORTS', r = ed.r, doc = ed.doc, end = () => { if (ed.tool === z) ed.finishTool(); };
  const report = () => say(tn('Model alanı {n} bölmede gösteriliyor', tilesOf(r)?.list.length || 1));
  const split = (n, mode) => { if (splitTiles(r, n, mode)) report(); else say(t('Bölme çok küçük — bölünemez'), true); end(); };
  const askName = (text, next) => prompt(ed, z, text, { title, inputKind: 'string', spaces: true, onEnter: () => { end(); return true; }, onValue: (s) => { next(String(s).trim()); return true; } });
  const names = savedNames(doc);
  const need = (text, next) => { if (!names.length) { say(t('Kayıtlı bölme düzeni yok'), true); end(); return; } say(names.join(' · ')); askName(text, (s) => { if (next(s)) end(); else say(t('Bölme düzeni bulunamadı: {name}', { name: s }), true); }); };
  prompt(ed, z, t('Model alanı bölmeleri'), { title, or: false, inputKind: 'keyword', keywords: Object.values(TILE_KEYS), default: 'n3', onKeyword: (id) => {
    if (id === 'n4') split(4, 'v');
    else if (id === 'n2') prompt(ed, z, t('Pencere düzenini girin'), { title, or: false, inputKind: 'keyword', keywords: [ARR.h, ARR.v], default: 'v', onKeyword: (m) => { split(2, m); return true; } });
    else if (id === 'n3') prompt(ed, z, t('Pencere düzenini girin'), { title, or: false, inputKind: 'keyword', keywords: Object.values(ARR), default: 'r', onKeyword: (m) => { split(3, m); return true; } });
    else if (id === 'single') { singleTile(r); end(); }
    else if (id === 'toggle') { if (toggleTiles(r)) report(); else say(t('Önceki bölme düzeni yok'), true); end(); }
    else if (id === 'join') {
      if (!tilesOf(r)) { say(t('Model alanı tek bölme'), true); end(); return true; }
      z.onTile = (i) => { if (i === tilesOf(r)?.act) return; if (joinTile(r, i)) { report(); end(); } else say(t('Bölmeler birleşince dikdörtgen olmalı'), true); };
      prompt(ed, z, t('Etkin bölmeyle birleştirilecek bölmeye tıklayın'), { title, onPoint: () => {} });
    } else if (id === 'save') askName(t('Bölme düzeninin adı'), (s) => {
      if (!s || s.length > 255 || /[<>/\\":;?*|,=`]/.test(s) || s === '__proto__') { say(t('Geçersiz ad'), true); return; }
      saveTiles(r, s); doc.dirty = true; getHost().updateTitle?.(); say(t('Bölme düzeni kaydedildi: {name}', { name: s })); end();
    });
    else if (id === 'restore') need(t('Geri yüklenecek bölme düzeni'), (s) => restoreTiles(r, s) && (report(), true));
    else if (id === 'del') need(t('Silinecek bölme düzeni'), (s) => { const ok = deleteSaved(doc, s); if (ok) { doc.dirty = true; getHost().updateTitle?.(); } return ok; });
    else { say(names.length ? names.join(' · ') : t('Kayıtlı bölme düzeni yok')); report(); end(); }
    return true;
  } });
}

/** Etkin olmayan bölmeye basış onu etkinleştirir (komut sürerken de: çizgi bir bölmede başlar, ötekinde biter) */
export function tileFilter(type, e, ed) {
  const r = ed.r;
  if (!tilesOf(r) || (type !== 'down' && type !== 'move')) return false;
  const rect = ed.canvas.getBoundingClientRect(), i = tileAt(r, e.clientX - rect.left, e.clientY - rect.top), other = i >= 0 && i !== r.doc.vtiles.act && !ed.drag && !ed.pointers?.size && !windowActive(ed);
  const cur = other ? 'default' : '';
  if (ed._tileCur !== cur) { ed._tileCur = cur; ed.canvas.style.cursor = cur; }
  if (!other) return false;
  if (type === 'move') return true; // imleç etkin bölmede kalır
  if (e.button === 0 && ed.tool?.onTile) { ed.tool.onTile(i); return true; }
  if (e.button !== 0 && e.button !== 1) return false;
  ed.canvas.style.cursor = ed._tileCur = '';
  activateTile(r, i);
  ed.updateCursor?.(e.clientX - rect.left, e.clientY - rect.top);
  return e.button === 0; // orta düğme: etkinleştirir ve kaydırır
}
registerPointerFilter(tileFilter, { order: 5 });
registerLoadHook((db, doc) => { unpackTiles(doc, null); readVports(db, doc); });
registerDxfFinalizer((w) => writeVports(w, getHost()?.renderer));
registerInit((host) => {
  const c = host.editor?.canvas;
  // tekerlek imlecin altındaki bölmede çalışır: editörün dinleyicisinden önce
  c?.addEventListener?.('wheel', (e) => {
    const ed = getHost().editor, r = ed.r;
    if (!tilesOf(r) || ed.drag || windowActive(ed)) return;
    const b = c.getBoundingClientRect(), i = tileAt(r, e.clientX - b.left, e.clientY - b.top);
    if (i >= 0) activateTile(r, i);
  }, { capture: true, passive: true });
});
