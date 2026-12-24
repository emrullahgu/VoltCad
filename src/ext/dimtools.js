// Ölçü düzenleme komutları: DIMEDIT, DIMTEDIT, DIMSPACE, DIMBREAK, DIMINSPECT, DIMJOGLINE, DIMCENTER; ölçü tutamaçları; ek ölçü
// verisinin DXF'te saklanması. Saf işlemler: src/dim/edit.js · Belge: docs/features/dimedit.md
// SPDX-License-Identifier: GPL-3.0-or-later
import './dxfcompat.js'; // XDATA geri okuması bu modülün yükleme kancasından önce çalışsın
import './dimstyle.js';
import { registerCommand, registerTool, registerMenuItem, registerXdataField, registerLoadHook, registerGripProvider, getHost } from '../ext-api.js';
import { t } from '../i18n.js';
import { promptTool, prompt } from '../prompt.js';
import { previewEntity } from '../editor.js';
import { effectiveStyle } from '../dimstyle.js';
import { dimxPart, dimxSet, dimxRestore, DIMX_KEYS } from '../dim/persist.js';
import { dimGrips, dimGripStretch, dimGripOptions, dimGripApply } from '../dim/grips.js';
import { dimChanges, canNativize, nativizeDim } from '../dim/nativize.js';
import { centerLines } from '../dim/draw.js';
import { moveDimText, homeDimText, justifyDimText, obliqueDim, spaceDims, breakDim, jogDim, isLinear } from '../dim/edit.js';
import { askObjects, angOpts, distOpts, msg, pickType } from '../commands/util.js';

DIMX_KEYS.forEach((key, k) => registerXdataField({ key, label: t('Ölçü ek verisi'), get: (e) => dimxPart(e, k), set: (e, v) => dimxSet(e, k, v) }));
registerLoadHook((db, doc) => {
  for (const it of doc.items?.values?.() || []) if (it.e?.__dimx) { const x = dimxRestore(doc, it.e); if (x) { it.e = x; doc._build?.(it); } }
  for (const L of doc.layouts || []) (L.entities || []).forEach((e, i) => { if (e?.__dimx) { const x = dimxRestore(doc, e); if (x) L.entities[i] = x; } });
});
registerGripProvider(['DIMENSION'], { grips: dimGrips, stretch: dimGripStretch, options: dimGripOptions, apply: dimGripApply });

const isDim = (it) => /DIMENSION$/.test(it?.e?.type || '') && canNativize(it.e);
const selDims = (ed) => [...ed.sel].filter((id) => isDim(ed.doc.items.get(id)));
/** Ölçülere fn uygular, tek geri alma adımı; işlenen sayı */
function apply(ed, label, ids, fn) {
  const { changes, skipped } = dimChanges(ed.doc, ids, fn);
  if (changes.length) { ed.doc.commit(label, changes); ed.selectionChanged?.(); }
  if (skipped.length) msg(ed, t('{n} ölçü bu işleme uygun değil, atlandı', { n: skipped.length }));
  return changes.length;
}
const done = (ed, n) => ed.finishTool(t('{n} ölçü değiştirildi', { n }));
const askDims = (ed, tl, title, onDone, o = {}) => askObjects(ed, tl, { title, filter: isDim, onDone: (ids) => { if (!ids.length) { ed.finishTool(); return; } onDone(ids); }, ...o });
const promptOf = (ed, start, o = {}) => { let tl; tl = promptTool(ed, { base: () => tl?.rubber || null, ...o, start(x) { tl = x; start(x); } }); return tl; };

// ================================================================ DIMEDIT
const HOME = { key: 'Home', tr: 'Varsayılan', id: 'home' }, NEW = { key: 'New', tr: 'Yeni', id: 'new' }, ROTATE = { key: 'Rotate', tr: 'Döndür', id: 'rotate' }, OBL = { key: 'Oblique', tr: 'Eğik', id: 'oblique' };
export function dimEditTool(ed) {
  const title = t('ÖLÇÜ DÜZENLE'), pre = selDims(ed);
  return promptOf(ed, (tl) => {
    const run = (label, fn) => (pre.length ? done(ed, apply(ed, label, pre, fn)) : askDims(ed, tl, title, (ids) => done(ed, apply(ed, label, ids, fn))));
    prompt(ed, tl, t('Ölçü düzenleme türünü girin'), {
      title, inputKind: 'keyword', keywords: [HOME, NEW, ROTATE, OBL], default: 'home',
      onKeyword: (id) => {
        if (id === 'home') run(t('Ölçü yazısı varsayılan yerine'), (e) => { homeDimText(e); });
        else if (id === 'new') prompt(ed, tl, t('Yeni ölçü yazısını girin (<> = ölçülen değer)'), { title, inputKind: 'string', spaces: true, defaultText: '<>', onValue: (s) => { run(t('Ölçü metni'), (e) => { e.text = s === '<>' ? '' : s; }); return true; }, onEnter: () => { run(t('Ölçü metni'), (e) => { e.text = ''; }); return true; } });
        else if (id === 'rotate') prompt(ed, tl, t('Ölçü yazısının açısını belirtin'), angOpts(ed, tl, { title, default: 0, onValue: (a) => { run(t('Ölçü yazısını döndür'), (e) => { if (Math.abs(a) < 1e-9) delete e._txtRot; else e._txtRot = a; }); return true; } }));
        else prompt(ed, tl, t('Eğiklik açısını girin'), { ...angOpts(ed, tl, { title, onValue: (a) => { run(t('Eğik ölçü'), (e) => obliqueDim(e, a)); return true; } }), defaultText: t('yok'), onEnter: () => { run(t('Eğik ölçü'), (e) => obliqueDim(e, null)); return true; } });
      },
    });
  });
}

// ================================================================ DIMTEDIT
const LEFT = { key: 'Left', tr: 'Sol', id: 'left' }, RIGHT = { key: 'Right', tr: 'sağ (R)', alias: ['SAG', 'SAĞ'], id: 'right' }, CENTER = { key: 'Center', tr: 'Orta', id: 'center' }, HOMET = { key: 'Home', tr: 'Varsayılan', id: 'home' }, ANG = { key: 'Angle', tr: 'Açı', id: 'angle' };
export function dimTeditTool(ed) {
  const title = t('ÖLÇÜ YAZISI'), sel = selDims(ed);
  let id = sel.length === 1 ? sel[0] : null, cur = null;
  const start = (tl) => {
    const place = () => {
      cur = nativizeDim(ed.doc, ed.doc.items.get(id).e);
      const one = (label, fn) => done(ed, apply(ed, label, [id], fn));
      prompt(ed, tl, t('Ölçü yazısının yeni konumunu belirtin'), {
        title, keywords: [LEFT, RIGHT, CENTER, HOMET, ANG],
        onPoint: (p) => one(t('Ölçü yazısını taşı'), (e) => { moveDimText(e, { x: p[0], y: p[1] }); }),
        onKeyword: (k) => {
          if (k === 'home') one(t('Ölçü yazısı varsayılan yerine'), (e) => { homeDimText(e); });
          else if (k === 'angle') prompt(ed, tl, t('Ölçü yazısının açısını belirtin'), angOpts(ed, tl, { title, default: 0, onValue: (a) => { one(t('Ölçü yazısını döndür'), (e) => { if (Math.abs(a) < 1e-9) delete e._txtRot; else e._txtRot = a; }); return true; } }));
          else one(t('Ölçü yazısını hizala'), (e) => justifyDimText(e, k));
        },
      });
    };
    if (id != null) { place(); return; }
    prompt(ed, tl, t('Ölçü seçin'), { title, inputKind: 'pick', onPoint: (p) => { const h = ed.hitTest(p[0], p[1], ed.tol(8), isDim); if (h == null) { msg(ed, t('Ölçü seçin')); return; } id = h; place(); } });
  };
  return promptOf(ed, start, { preview(ctx, r, c) { if (cur) previewEntity(ctx, r, ed, moveDimText(structuredClone(cur), { x: c[0], y: c[1] })); } });
}

// ================================================================ DIMSPACE
export function dimSpaceTool(ed) {
  const title = t('ÖLÇÜ ARALIĞI');
  return promptOf(ed, (tl) => {
    prompt(ed, tl, t('Taban ölçüsünü seçin'), { title, inputKind: 'pick', onPoint: (p) => {
      const base = ed.hitTest(p[0], p[1], ed.tol(8), isDim);
      if (base == null) { msg(ed, t('Ölçü seçin')); return; }
      askDims(ed, tl, title, (all) => {
        const ids = all.filter((x) => x !== base);
        if (!ids.length) { ed.finishTool(); return; }
        const go = (v) => {
          const b = nativizeDim(ed.doc, ed.doc.items.get(base).e), { changes } = dimChanges(ed.doc, ids, () => true);
          const n = b ? spaceDims(b, changes.map((c) => c.after), v) : 0;
          if (n) ed.doc.commit(t('Ölçüleri arala'), changes.filter((c) => JSON.stringify(c.before) !== JSON.stringify(c.after)));
          if (n < ids.length) msg(ed, t('{n} ölçü tabana paralel değil, atlandı', { n: ids.length - n }));
          done(ed, n);
        };
        prompt(ed, tl, t('Aralık değerini girin (0 = aynı hizaya)'), { ...distOpts(ed, tl, { title, onValue: (v) => { go(v); return true; } }), keywords: [{ key: 'Auto', tr: 'Otomatik', id: 'auto' }], default: 'auto', onKeyword: () => go(null) });
      }, { text: t('Aralanacak ölçüleri seçin') });
    } });
  });
}

// ================================================================ DIMBREAK
export function dimBreakTool(ed) {
  const title = t('ÖLÇÜ KIRMA'), pre = selDims(ed);
  const REMOVE = { key: 'Remove', tr: 'Kaldır', id: 'remove' }, AUTO = { key: 'Auto', tr: 'Otomatik', id: 'auto' }, MANUAL = { key: 'Manual', tr: 'Elle', id: 'manual' };
  return promptOf(ed, (tl) => {
    const run = (ids, objs) => {
      let n = 0;
      const doc = ed.doc, k = apply(ed, t('Ölçüyü kır'), ids, (e, b, id) => {
        const src = objs || [...doc.items.keys()].filter((q) => q !== id && doc.isVisible(doc.items.get(q)) !== false);
        const box = doc.items.get(id).bbox, hit = (a) => a && box && a[0] <= box[2] && a[2] >= box[0] && a[1] <= box[3] && a[3] >= box[1];
        const m = breakDim(e, src.filter((q) => q !== id && hit(doc.items.get(q)?.bbox)).map((q) => doc.items.get(q).prims || []));
        n += m; return m > 0;
      });
      ed.finishTool(t('{k} ölçüde {n} kırılma', { k, n }));
    };
    const how = (ids) => {
      const own = new Set(ids.map((id) => ed.doc.items.get(id)));
      prompt(ed, tl, t('Ölçüyü kıracak nesneyi seçin'), {
        title, inputKind: 'pick', keywords: [AUTO, MANUAL, REMOVE], default: 'auto',
        onKeyword: (k) => {
          if (k === 'auto') run(ids, null);
          else if (k === 'remove') done(ed, apply(ed, t('Ölçü kırılmalarını kaldır'), ids, (e) => { if (!e._brk) return false; delete e._brk; return true; }));
          else prompt(ed, tl, t('İlk kırılma noktasını belirtin'), { title, onPoint: (p) => { tl.rubber = p; prompt(ed, tl, t('İkinci kırılma noktasını belirtin'), { title, onPoint: (q) => { const r = Math.hypot(q[0] - p[0], q[1] - p[1]) / 2; if (!(r > 0)) return; done(ed, apply(ed, t('Ölçüyü kır'), ids, (e) => { e._brk = [...(e._brk || []), { x: (p[0] + q[0]) / 2, y: (p[1] + q[1]) / 2, r }]; })); } }); } });
        },
        onPoint: (p) => { const h = ed.hitTest(p[0], p[1], ed.tol(8), (it) => !own.has(it)); if (h == null) { msg(ed, t('Nesne yok')); return; } run(ids, [h]); },
      });
    };
    if (pre.length) how(pre); else askDims(ed, tl, title, how, { text: t('Kırılacak ölçüleri seçin') });
  });
}

// ================================================================ DIMINSPECT
export function dimInspectTool(ed) {
  const title = t('DENETİM ÖLÇÜSÜ'), pre = selDims(ed), ROUND = { key: 'Round', tr: 'Yuvarlak', id: 'round' }, ANGULAR = { key: 'Angular', tr: 'Açılı', id: 'angular' }, NONE = { key: 'None', tr: 'çerçeveSiz', id: 'none' }, REMOVE = { key: 'rEmove', tr: 'Kaldır', id: 'remove' };
  return promptOf(ed, (tl) => {
    const run = (label, fn) => (pre.length ? done(ed, apply(ed, label, pre, fn)) : askDims(ed, tl, title, (ids) => done(ed, apply(ed, label, ids, fn))));
    prompt(ed, tl, t('Çerçeve biçimini girin'), { title, inputKind: 'keyword', keywords: [ROUND, ANGULAR, NONE, REMOVE], default: 'round', onKeyword: (shape) => {
      if (shape === 'remove') { run(t('Denetim ölçüsünü kaldır'), (e) => { if (!e._insp) return false; delete e._insp; return true; }); return; }
      const rate = (label) => { const go = (r) => run(t('Denetim ölçüsü'), (e) => { e._insp = { shape, label, rate: r }; }); prompt(ed, tl, t('Denetim oranını girin'), { title, inputKind: 'string', spaces: true, defaultText: '100%', onValue: (s) => { go(s === '.' ? '' : s); return true; }, onEnter: () => { go('100%'); return true; } }); };
      prompt(ed, tl, t('Denetim etiketini girin'), { title, inputKind: 'string', spaces: true, defaultText: t('yok'), onValue: (s) => { rate(s); return true; }, onEnter: () => { rate(''); return true; } });
    } });
  });
}

// ================================================================ DIMJOGLINE
export function dimJoglineTool(ed) {
  const title = t('ÖLÇÜ ÇİZGİSİ KIRIĞI'), REMOVE = { key: 'Remove', tr: 'Kaldır', id: 'remove' };
  return promptOf(ed, (tl) => {
    const pick = (rm) => prompt(ed, tl, rm ? t('Kırığı kaldırılacak ölçüyü seçin') : t('Kırık eklenecek ölçüyü seçin'), { title, inputKind: 'pick', keywords: rm ? [] : [REMOVE], onKeyword: () => pick(true), onPoint: (p) => {
      const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => isDim(it) && (!it.e._native || isLinear(it.e)));
      if (id == null) { msg(ed, t('Doğrusal veya hizalı ölçü seçin')); return; }
      if (rm) { done(ed, apply(ed, t('Kırığı kaldır'), [id], (e) => { if (e._jog == null) return false; delete e._jog; return true; })); return; }
      const go = (q) => done(ed, apply(ed, t('Ölçü çizgisi kırığı'), [id], (e) => jogDim(e, q && { x: q[0], y: q[1] })));
      prompt(ed, tl, t('Kırığın konumunu belirtin'), { title, defaultText: t('otomatik'), onPoint: go, onEnter: () => { go(null); return true; } });
    } });
    pick(false);
  });
}

// ================================================================ DIMCENTER
export function dimCenterTool(ed) {
  const title = t('MERKEZ İŞARETİ');
  return promptOf(ed, (tl) => {
    prompt(ed, tl, t('Yay veya daire seçin'), { title, inputKind: 'pick', onEnter: () => { ed.finishTool(); return true; }, onPoint: (p) => {
      const id = pickType(ed, p, ['CIRCLE', 'ARC']);
      if (id == null) { msg(ed, t('Daire veya yay seçin')); return; }
      const e = ed.doc.items.get(id).e, fl = e.extrusionDirection?.z < -0.5 ? -1 : 1, s = effectiveStyle(ed.doc), pr = ed.dimProps(); // DIMCEN 0 ise ok boyu kullanılır
      const cen = (s.DIMCEN || 0) * (s.DIMSCALE || 1) || pr._dimAsz || 2.5;
      const L = centerLines({ x: e.center.x * fl, y: e.center.y }, e.radius, cen).map(([a, b]) => ({ type: 'LINE', ...ed.newEntityProps(), startPoint: { ...a, z: 0 }, endPoint: { ...b, z: 0 } }));
      ed.doc.addEntities(t('Merkez işareti'), L);
    } });
  });
}

for (const [names, id, make, label] of [
  [['DIMEDIT', 'DED', 'ÖLÇÜDÜZENLE', 'OLCUDUZENLE'], 'dimedit', dimEditTool, t('Ölçü düzenle (DIMEDIT)')],
  [['DIMTEDIT', 'DIMTED', 'ÖLÇÜYAZISI', 'OLCUYAZISI'], 'dimtedit', dimTeditTool, t('Ölçü yazısını taşı / hizala (DIMTEDIT)')],
  [['DIMSPACE', 'ÖLÇÜARALA', 'OLCUARALA'], 'dimspace', dimSpaceTool, t('Ölçüleri arala (DIMSPACE)')],
  [['DIMBREAK', 'ÖLÇÜKIR', 'OLCUKIR'], 'dimbreak', dimBreakTool, t('Ölçüyü kesişmede kır (DIMBREAK)')],
  [['DIMINSPECT', 'ÖLÇÜDENETİM', 'OLCUDENETIM'], 'diminspect', dimInspectTool, t('Denetim ölçüsü (DIMINSPECT)')],
  [['DIMJOGLINE', 'DJL', 'ÖLÇÜKIRIK', 'OLCUKIRIK'], 'dimjogline', dimJoglineTool, t('Ölçü çizgisine kırık (DIMJOGLINE)')],
  [['DIMCENTER', 'DCE', 'MERKEZİŞARETİ', 'MERKEZISARETI'], 'dimcenter', dimCenterTool, t('Merkez işareti (DIMCENTER)')],
]) {
  registerCommand(names, id);
  registerTool(id, make);
  registerMenuItem({ label, kbd: names[0], run: () => getHost().editor.run(id) });
}
registerCommand(['DIMJOGGED', 'DJO', 'JOG', 'KIRIKLIYARICAP'], 'dimjogged');
registerMenuItem({ label: t('Kırıklı yarıçap ölçüsü (DIMJOGGED)'), kbd: 'DIMJOGGED', run: () => getHost().editor.run('dimjogged') });
