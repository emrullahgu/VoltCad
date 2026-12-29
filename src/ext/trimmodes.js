// KIRP (TRIM) / UZAT (EXTEND) araçları — AutoCAD istemleri ve seçenekleri (Ü1.10):
//   TRIMEXTENDMODE 1 Hızlı (varsayılan): tüm görünür nesneler kesici/sınır kenarıdır
//       [cuTting edges(Boundary edges)/Crossing/mOde/Project/eRase/Undo]; boş alana iki tık: iki noktalı çit
//   TRIMEXTENDMODE 0 Standart: önce kenarlar seçilir (Enter: tümü), sonra
//       [Fence/Crossing/Project/Edge/eRase/Undo]   (eRase yalnız KIRP'ta)
//   İki kipte de öteki kipin seçenekleri yazılabilir (Hızlı'da F = Çit, E = kenar uzantısı; Standart'ta T/B, O).
//   Kenar uzantısı: EDGEMODE · İzdüşüm: PROJMODE (2B çizimde etkisiz) · Shift+tık: KIRP içinde uzatır, UZAT içinde kırpar
// Geometri: src/trimmodes.js
import { registerTool } from '../ext-api.js';
import { linePath, newId, previewEntity } from '../editor.js';
import { saidLocked } from '../commands/util.js';
import { TRIM_TYPES, EXTEND_TYPES, alongOf, collectEdges, trimAt, extendAt, fenceTrim, fenceExtend } from '../trimmodes.js';
import { trimHatchAt } from '../hatchtrim.js';
import { t, tn } from '../i18n.js';
import { undoOwn } from '../undomem.js';
import { prompt, matchKeyword } from '../prompt.js';
import { SELECT_KW, lastId, previousIds, allIds } from '../selectobj.js';
import { trimSettings, gv, sv } from '../cmdvars.js';

export { trimSettings };

const clone = (o) => structuredClone(o);
// Seçenekler: AutoCAD anahtar sözcüğü + Türkçe karşılık; eski VoltCAD harfleri takma ad olarak sürer (src/prompt.js)
const K = {
  edgesT: { key: 'cuTting', en: 'cuTting edges', tr: 'Kenarlar', id: 'edges', alias: ['K', 'B', 'KENAR'] },
  edgesB: { key: 'Boundary', en: 'Boundary edges', tr: 'Kenarlar', id: 'edges', alias: ['K', 'T', 'KENAR'] },
  crossing: { key: 'Crossing', tr: 'keSişen' },
  mode: { key: 'mOde', tr: 'Mod' },
  project: { key: 'Project', tr: 'İzdüşüm' },
  erase: { key: 'eRase', tr: 'siL' },
  undo: { key: 'Undo', tr: 'Geri al', alias: ['G', 'U', 'GERI'] },
  fence: { key: 'Fence', tr: 'Çit', alias: ['F', 'Ç', 'CIT'] },
  edge: { key: 'Edge', tr: 'kenar uZantısı', alias: ['E', 'KENARMODU'] },
  extend: { key: 'Extend', tr: 'Uzat' },
  noExtend: { key: 'No', en: 'No extend', tr: 'uzatMa', id: 'noextend' },
  none: { key: 'None', tr: 'Yok' },
  ucs: { key: 'Ucs', tr: 'Ucs' },
  view: { key: 'View', tr: 'Görünüm' },
  quick: { key: 'Quick', tr: 'Hızlı' },
  standard: { key: 'Standard', tr: 'Standart' },
};
/** İstemdeki seçenek kümeleri (çakışma testi) */
export const TRIM_KW_SETS = [
  [K.edgesT, K.crossing, K.mode, K.project, K.erase, K.undo], [K.edgesB, K.crossing, K.mode, K.project, K.undo],
  [K.fence, K.crossing, K.project, K.edge, K.erase, K.undo], [K.extend, K.noExtend], [K.none, K.ucs, K.view], [K.quick, K.standard], [K.mode],
];
/**
 * @param {object} ed Editor
 * @param {'trim'|'extend'} kind
 */
export function trimExtendTool(ed, kind) {
  const isTrim = kind === 'trim';
  const NAME = isTrim ? 'KIRP' : 'UZAT';
  const msg = (s, err = false) => ed.app.message?.(s, err);
  const tt = {
    picking: () => tt.phase === 'main' || tt.phase === 'erase' || tt.phase === 'edges', // r6: nesne seçerken yakalama yok
    phase: 'main', // 'main' | 'edges' | 'fence' | 'seg' (iki noktalı çit) | 'cross' | 'erase' | 'edge' | 'project' | 'mode'
    edges: null,   // Set<id>: seçili kenarlar; null: tüm nesneler (hızlı mod)
    picked: null,  // kenar seçimi sırasında: Set<id>
    batches: [],   // kenar seçimi geri alma için eklenen id grupları
    win: null,     // pencere seçiminin ilk köşesi
    pts: [],       // çit noktaları
    hist: [],      // [{doc, op, edges}] — G ile geri alma
    prompt: '',
    base: () => (['fence', 'seg', 'cross'].includes(tt.phase) ? tt.pts[tt.pts.length - 1] ?? null : null),

    onPoint(p, ev) {
      if (tt.phase === 'edges') return pickEdge(p, ev);
      if (tt.phase === 'fence') { tt.pts.push(p); refresh(); return; }
      if (tt.phase === 'seg') { tt.pts.push(p); applyFence(!!ev?.shiftKey); toMain(); return; }
      if (tt.phase === 'cross') { tt.pts.push(p); if (tt.pts.length === 2) { applyCrossing(!!ev?.shiftKey); toMain(); } else refresh(); return; }
      if (tt.phase === 'erase') return pickErase(p, ev);
      if (tt.phase !== 'main') { msg(t('Bu istemde nokta kullanılamaz.'), true); return; }
      // Hızlı kip: boş alana tık iki noktalı çit başlatır (AutoCAD)
      if (ed.hitTest(p[0], p[1], ed.tol(8)) == null && saidLocked(ed, p, isTrim !== !!ev?.shiftKey ? TRIM_TYPES : EXTEND_TYPES)) return;
      if (trimSettings.quick && ed.hitTest(p[0], p[1], ed.tol(8)) == null) { tt.phase = 'seg'; tt.pts = [p]; refresh(); return; }
      const doTrim = isTrim !== !!ev?.shiftKey;
      if (doTrim) trimPick(p); else extendPick(p);
      refresh();
    },

    onValue(s) {
      const is = (...kw) => matchKeyword(s, kw)?.id;
      if (tt.phase === 'edges' || tt.phase === 'erase') {
        if (is(K.undo)) { const b = tt.batches.pop(); if (b) { b.forEach((id) => tt.picked.delete(id)); showSel(tt.picked); } else msg(t('Geri alınacak seçim yok')); refresh(); return true; }
        if (tt.phase === 'edges' && is(K.mode)) { tt.phase = 'mode'; refresh(); return true; }
        const how = matchKeyword(s, SELECT_KW)?.en.toLowerCase(); // Son / Önceki / Tümü (AutoCAD nesne seçimi)
        if (['last', 'previous', 'all'].includes(how)) {
          const l = lastId(ed.doc), ids = (how === 'all' ? allIds(ed.doc) : how === 'previous' ? previousIds(ed) : l == null ? [] : [l]).filter((id) => !tt.picked.has(id));
          ids.forEach((id) => tt.picked.add(id)); if (ids.length) tt.batches.push(ids);
          msg(tn('{n} nesne eklendi', ids.length)); showSel(tt.picked); refresh(); return true;
        }
        return false;
      }
      if (tt.phase === 'fence') {
        if (is(K.undo)) { if (tt.pts.pop() == null) msg(t('Geri alınacak çit noktası yok')); refresh(); return true; }
        return false;
      }
      if (tt.phase === 'edge') { const k = is(K.extend, K.noExtend); if (k) { trimSettings.edgeExtend = k === 'extend'; toMain(); } return !!k || bad(); }
      if (tt.phase === 'project') { const k = is(K.none, K.ucs, K.view); if (k) { sv(ed, 'PROJMODE', { none: 0, ucs: 1, view: 2 }[k]); toMain(); } return !!k || bad(); }
      if (tt.phase === 'mode') {
        const k = is(K.quick, K.standard);
        if (!k) return bad();
        trimSettings.quick = k === 'quick';
        if (trimSettings.quick) toMain(); else startEdges();
        return true;
      }
      if (tt.phase !== 'main') return false;
      switch (is(...mainKw()) || is(...hiddenKw())) {
        case 'edges': startEdges(); return true;
        case 'fence': tt.phase = 'fence'; tt.pts = []; break;
        case 'crossing': tt.phase = 'cross'; tt.pts = []; break;
        case 'edge': tt.phase = 'edge'; break;
        case 'project': tt.phase = 'project'; break;
        case 'mode': tt.phase = 'mode'; break;
        case 'erase': tt.phase = 'erase'; tt.picked = new Set(); tt.batches = []; showSel(tt.picked); break;
        case 'undo': undo(); break;
        default: return false;
      }
      refresh(); return true;
    },

    finish() {
      if (tt.phase === 'edges') {
        tt.edges = tt.picked.size ? tt.picked : null;
        tt.picked = null; tt.win = null; tt.phase = 'main';
        showSel(tt.edges);
        msg(tt.edges
          ? (isTrim ? t('{size} nesne kesici kenarı olarak seçildi', { size: tt.edges.size }) : t('{size} nesne sınır kenarı olarak seçildi', { size: tt.edges.size }))
          : (isTrim ? t('Kenar seçilmedi — tüm nesneler kesici kenarıdır') : t('Kenar seçilmedi — tüm nesneler sınır kenarıdır')));
        refresh(); return;
      }
      if (tt.phase === 'fence') { applyFence(!!ed.shiftHeld); toMain(); return; }
      if (tt.phase === 'erase') { applyErase(); toMain(); return; }
      if (tt.phase !== 'main') { toMain(); return; } // seçenek istemlerinde Enter: <geçerli değer> korunur
      clearSel();
      ed.finishTool();
    },

    cancel() { clearSel(); },

    preview(ctx, r, c) {
      if (tt.phase === 'main') { hover(ctx, r, c); return; }
      if (tt.phase === 'fence' && tt.pts.length) {
        ctx.save(); ctx.setLineDash([6, 4]); ctx.strokeStyle = '#ff6b6b';
        linePath(ctx, r, [...tt.pts, c]);
        ctx.restore();
      } else if (tt.phase === 'seg') {
        linePath(ctx, r, [tt.pts[0], c]);
      } else if ((tt.phase === 'edges' && tt.win) || (tt.phase === 'cross' && tt.pts.length)) {
        const a = tt.win || tt.pts[0], crossing = tt.phase === 'cross' || c[0] < a[0];
        ctx.save(); ctx.strokeStyle = crossing ? '#3cc85a' : '#3c78ff';
        if (crossing) ctx.setLineDash([5, 4]);
        linePath(ctx, r, [a, [c[0], a[1]], c, [a[0], c[1]], a]);
        ctx.restore();
      }
    },
  };

  function edgeOpts() { return { ids: tt.edges, extend: trimSettings.edgeExtend }; }

  const edgesKw = isTrim ? K.edgesT : K.edgesB, eraseKw = isTrim ? [K.erase] : [];
  const mainKw = () => (trimSettings.quick ? [edgesKw, K.crossing, K.mode, K.project, ...eraseKw, ...undoKw()] : [K.fence, K.crossing, K.project, K.edge, ...eraseKw, ...undoKw()]);
  const undoKw = () => (tt.hist.length ? [K.undo] : []); // AutoCAD: Undo ilk işlemden sonra görünür
  /** İstemde görünmeyen ama yazılabilen seçenekler (öteki kipin seçenekleri, eski VoltCAD harfleri) */
  const hiddenKw = () => [...(trimSettings.quick ? [K.fence, K.edge] : [edgesKw, K.mode]), K.undo];
  const bad = () => { msg(t('Geçersiz seçenek anahtar sözcüğü.'), true); return true; };
  function toMain() { tt.phase = 'main'; tt.pts = []; tt.win = null; tt.picked = null; refresh(); }
  function startEdges() { tt.phase = 'edges'; tt.picked = new Set(); tt.batches = []; tt.win = null; showSel(tt.picked); refresh(); }

  /** Ü1.2: AutoCAD istemleri (yapılandırılmış; seçenekler tıklanabilir). Durum başlıkta parantez içinde. */
  function show() {
    if (tt.phase === 'edges') {
      if (tt.win) return prompt(ed, tt, t('Karşı köşeyi belirtin (sağdan sola: kesişen pencere)'), { title: NAME });
      return prompt(ed, tt, isTrim ? t('Kesici kenarlarını seçin: tıklayın ya da boş alanda pencere, Shift+tık: çıkar') : t('Sınır kenarlarını seçin: tıklayın ya da boş alanda pencere, Shift+tık: çıkar'), {
        title: t('{NAME} ({size} seçili)', { NAME, size: tt.picked.size }), keywords: [K.mode], defaultText: tt.picked.size ? t('bitir') : t('tümünü seç'),
      });
    }
    if (tt.phase === 'fence') {
      return tt.pts.length
        ? prompt(ed, tt, t('Sonraki çit noktasını belirtin'), { title: tn('{NAME} — Çit ({n} nokta)', tt.pts.length, { NAME }), keywords: [K.undo], defaultText: isTrim ? t('kırp') : t('uzat') })
        : prompt(ed, tt, t('İlk çit noktasını belirtin'), { title: t('{NAME} — Çit', { NAME }) });
    }
    if (tt.phase === 'seg') return prompt(ed, tt, t('Sonraki çit noktasını belirtin'), { title: NAME });
    if (tt.phase === 'cross') return prompt(ed, tt, tt.pts.length ? t('Karşı köşeyi belirtin') : t('İlk köşeyi belirtin'), { title: NAME });
    if (tt.phase === 'erase') return prompt(ed, tt, t('Silinecek nesneleri seçin'), { title: NAME, defaultText: tt.picked.size ? t('sil') : t('çık') });
    if (tt.phase === 'edge') return prompt(ed, tt, t('Örtük kenar uzatma modunu girin'), { title: NAME, or: false, inputKind: 'keyword', keywords: [K.extend, K.noExtend], default: trimSettings.edgeExtend ? 'extend' : 'noextend' });
    if (tt.phase === 'project') return prompt(ed, tt, t('İzdüşüm seçeneğini girin'), { title: NAME, or: false, inputKind: 'keyword', keywords: [K.none, K.ucs, K.view], default: ['none', 'ucs', 'view'][gv(ed, 'PROJMODE')] });
    if (tt.phase === 'mode') return prompt(ed, tt, isTrim ? t('Kırpma modu seçeneğini girin') : t('Uzatma modu seçeneğini girin'), { title: NAME, or: false, inputKind: 'keyword', keywords: [K.quick, K.standard], default: trimSettings.quick ? 'quick' : 'standard' });
    const st = `${isTrim ? t('kenar') : t('sınır')}: ${tt.edges ? t('{size} seçili', { size: tt.edges.size }) : t('tümü')}, ${t('kenar modu')}: ${trimSettings.edgeExtend ? t('uzat') : t('uzatma yok')}`;
    const what = isTrim ? t('Kırpılacak nesneyi seçin ya da uzatmak için Shift ile seçin') : t('Uzatılacak nesneyi seçin ya da kırpmak için Shift ile seçin');
    return prompt(ed, tt, what, { title: `${NAME} (${st})`, keywords: mainKw(), inputKind: 'pick' });
  }
  function refresh() { show(); }

  function showSel(ids) {
    ed.sel.clear();
    if (ids) for (const id of ids) if (ed.doc.items.has(id)) ed.sel.add(id);
    ed.selectionChanged();
  }
  function clearSel() { if (tt.edges || tt.picked) { ed.sel.clear(); ed.selectionChanged(); } }

  function pickEdge(p, ev) {
    if (tt.win) {
      const a = tt.win; tt.win = null;
      const box = [Math.min(a[0], p[0]), Math.min(a[1], p[1]), Math.max(a[0], p[0]), Math.max(a[1], p[1])];
      const ids = ed.boxSelect(box, p[0] < a[0]).filter((id) => !tt.picked.has(id));
      ids.forEach((id) => tt.picked.add(id));
      if (ids.length) tt.batches.push(ids);
      msg(tn('{n} nesne eklendi', ids.length));
    } else {
      const id = ed.hitTest(p[0], p[1], ed.tol(8));
      if (id == null) tt.win = p;
      else if (ev?.shiftKey) tt.picked.delete(id);
      else if (!tt.picked.has(id)) { tt.picked.add(id); tt.batches.push([id]); }
    }
    showSel(tt.picked); refresh();
  }

  /** eRase: KIRP'tan çıkmadan nesne silme */
  function pickErase(p, ev) {
    const id = ed.hitTest(p[0], p[1], ed.tol(8));
    if (id == null) msg(t('Nesne bulunamadı'));
    else if (ev?.shiftKey) tt.picked.delete(id);
    else if (!tt.picked.has(id)) { tt.picked.add(id); tt.batches.push([id]); }
    showSel(tt.picked); refresh();
  }
  function applyErase() {
    const ids = [...tt.picked].filter((id) => ed.doc.items.has(id));
    showSel(tt.edges);
    if (ids.length) commit(t('Sil'), ids.map((id) => ({ id, before: clone(ed.doc.items.get(id).e), after: null })), ids.map((id) => [id, []]));
  }
  /** Crossing: pencerenin kestiği nesneler, pencere kenarlarıyla kesiştikleri yerden kırpılır/uzatılır (kapalı çit) */
  function applyCrossing(shift = false) {
    const [a, b] = tt.pts;
    tt.pts = [a, [b[0], a[1]], b, [a[0], b[1]], a];
    applyFence(shift);
  }

  /** Tek geri alma adımı; kenar kümesinde silinen nesnelerin yerine yeni parçaları geçer (G için takas kaydı tutulur) */
  function commit(label, changes, replaced = null) {
    const doc = ed.doc;
    if (!changes.length) return;
    doc.commit(label, changes);
    const swaps = [];
    if (tt.edges && replaced) for (const [old, nids] of replaced) if (tt.edges.has(old)) { tt.edges.delete(old); nids.forEach((n) => tt.edges.add(n)); swaps.push([old, nids]); }
    tt.hist.push({ doc, op: doc.undoStack[doc.undoStack.length - 1], set: tt.edges, swaps });
    if (tt.edges) showSel(tt.edges);
  }

  function undo() {
    const h = tt.hist.pop();
    if (!h) { msg(t('Geri alınacak işlem yok')); return; }
    const no = undoOwn(h.doc, h.op), l = h.op?.label;
    if (no) { tt.hist = []; msg(no, true); return; }
    // takaslar yalnız aynı kenar kümesi hâlâ geçerliyse geri çevrilir (araya K ile yeni seçim girdiyse ona dokunulmaz)
    if (tt.edges && tt.edges === h.set) for (const [old, nids] of [...h.swaps].reverse()) { nids.forEach((n) => tt.edges.delete(n)); tt.edges.add(old); }
    if (tt.edges) showSel(tt.edges);
    msg(t('Geri alındı: {l}', { l }));
  }

  /** İmleç nesne üzerindeyken sonucun önizlemesi: silinecek parça kırmızı, uzayacak nesne vurgulu (AutoCAD). Kenarlar nesne başına bir kez toplanır */
  let hv = null;
  function hover(ctx, r, c) {
    const doc = ed.doc, trim = isTrim !== !!ed.shiftHeld;
    const id = ed.hitTest(c[0], c[1], ed.tol(8), (it) => (trim ? TRIM_TYPES : EXTEND_TYPES).includes(it.e.type));
    if (id == null || (!trim && !tt.edges && doc.items.size > 20000)) return; // çok büyük çizimde her harekette tüm kenarlar toplanmaz
    const it = doc.items.get(id), key = [id, trim, trimSettings.edgeExtend, tt.edges?.size].join('|'), op = doc.undoStack.at(-1);
    if (hv?.key !== key || hv.e !== it.e || hv.set !== tt.edges || hv.op !== op) hv = { key, e: it.e, set: tt.edges, op, edges: collectEdges(doc, { ...edgeOpts(), exclude: id, ...(trim ? { bbox: it.bbox, along: alongOf(it.e) } : {}) }) };
    if (!trim) { const x = extendAt(it.e, c[0], c[1], hv.edges); if (x) previewEntity(ctx, r, ed, x.e); return; }
    for (const e of trimAt(it.e, c[0], c[1], hv.edges, { deleteIsolated: !tt.edges, self: !tt.edges || tt.edges.has(id) })?.cut || []) previewEntity(ctx, r, ed, e, '#ff5050', 3);
  }

  /** Tarama kırpma: tıklanan parça (tarama sınırı + kesici kenarlar) taramadan çıkarılır */
  function trimHatchPick(p) {
    const doc = ed.doc, id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => it.e.type === 'HATCH');
    if (id == null) return false;
    const it = doc.items.get(id), r = trimHatchAt(doc, it, p[0], p[1], { ids: tt.edges });
    if (!r.after) { msg(r.none === 'outside' ? t('Taranan alanın içine tıklayın') : r.none === 'many' ? t('Taramada çok fazla nesne var — yalnız kesici kenarları seçip tekrar deneyin') : t('Kesici kenarlar taramayı bölmüyor')); return true; }
    commit(t('Tarama kırp'), [{ id, before: clone(it.e), after: r.after }]);
    return true;
  }

  function trimPick(p) {
    const doc = ed.doc;
    const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => TRIM_TYPES.includes(it.e.type));
    if (id == null && trimHatchPick(p)) return;
    if (id == null) { msg(t('Kırpılabilir nesne yok (LINE, XLINE, RAY, ARC, CIRCLE, POLYLINE, ELLIPSE, SPLINE)')); return; }
    const it = doc.items.get(id);
    const edges = collectEdges(doc, { ...edgeOpts(), exclude: id, bbox: it.bbox, along: alongOf(it.e) });
    const res = trimAt(it.e, p[0], p[1], edges, { deleteIsolated: !tt.edges, self: !tt.edges || tt.edges.has(id) });
    if (!res) { msg(tt.edges ? t('Nesne seçili kesici kenarlarla kesişmiyor') : t('Kırpma için yeterli kesişim yok')); return; }
    const add = res.add.map((e) => ({ id: newId(), e }));
    commit(t('Kırp'), [{ id, before: clone(it.e), after: null }, ...add.map((a) => ({ id: a.id, before: null, after: a.e, splitFrom: id }))], [[id, add.map((a) => a.id)]]);
  }

  function extendPick(p) {
    const doc = ed.doc;
    const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => EXTEND_TYPES.includes(it.e.type));
    if (id == null) { msg(t('Uzatılabilir nesne yok (LINE, RAY, ARC, açık POLYLINE, elips yayı)')); return; }
    const it = doc.items.get(id);
    if (/POLYLINE/.test(it.e.type) && (it.e.flag & 1)) { msg(t('Kapalı polyline uzatılamaz')); return; }
    const res = extendAt(it.e, p[0], p[1], collectEdges(doc, { ...edgeOpts(), exclude: id }));
    if (!res) { msg(trimSettings.edgeExtend ? t('Bu yönde sınır (ya da sınır uzantısı) bulunamadı') : t('Bu yönde sınır bulunamadı (E: kenar uzantısı Uzat ile sınırın uzantısı da kullanılır)')); return; }
    commit(t('Uzat'), [{ id, before: clone(it.e), after: res.e }]);
  }

  /** shift: Shift basılıyken gösterilen çit/pencere öteki işlemi yapar (AutoCAD) */
  function applyFence(shift = false) {
    if (tt.pts.length < 2) { msg(t('Çit için en az iki nokta gerekli')); return; }
    const doc = ed.doc;
    if (isTrim !== shift) {
      const res = fenceTrim(doc, tt.pts, { edgeIds: tt.edges, extendEdges: trimSettings.edgeExtend, deleteIsolated: !tt.edges });
      if (!res.length) { msg(t('Çit hiçbir nesneyi kırpmadı')); return; }
      const changes = [], replaced = [];
      for (const r of res) {
        const add = r.add.map((e) => ({ id: newId(), e }));
        changes.push({ id: r.id, before: clone(doc.items.get(r.id).e), after: null }, ...add.map((a) => ({ id: a.id, before: null, after: a.e, splitFrom: r.id })));
        replaced.push([r.id, add.map((a) => a.id)]);
      }
      commit(t('Çit ile kırp'), changes, replaced);
      msg(tn('Çit: {n} nesne kırpıldı', res.length));
    } else {
      const res = fenceExtend(doc, tt.pts, { edgeIds: tt.edges, extendEdges: trimSettings.edgeExtend });
      if (!res.length) { msg(t('Çit hiçbir nesneyi uzatmadı')); return; }
      commit(t('Çit ile uzat'), res.map((r) => ({ id: r.id, before: clone(doc.items.get(r.id).e), after: r.after })));
      msg(tn('Çit: {n} nesne uzatıldı', res.length));
    }
  }

  // komuttan önce seçili nesneler varsa kesici/sınır kenarı olarak alınır (K ile değiştirilir; K + Enter: tümü)
  const pre = [...(ed.sel || [])].filter((id) => ed.doc.items.has(id));
  if (pre.length) {
    tt.edges = new Set(pre);
    msg(isTrim
      ? t('Önceden seçili {n} nesne kesici kenarı olarak kullanılıyor (K: değiştir, K + Enter: tüm nesneler)', { n: pre.length })
      : t('Önceden seçili {n} nesne sınır kenarı olarak kullanılıyor (K: değiştir, K + Enter: tüm nesneler)', { n: pre.length }));
  }

  if (!trimSettings.quick && !tt.edges) { tt.phase = 'edges'; tt.picked = new Set(); } // Standart kip: önce kenarlar sorulur
  show(); // editor.run araç atandıktan sonra tool.prompt'u (ve tool.spec'i) gösterir
  return tt;
}

registerTool('trim', (ed) => trimExtendTool(ed, 'trim'));
registerTool('extend', (ed) => trimExtendTool(ed, 'extend'));
