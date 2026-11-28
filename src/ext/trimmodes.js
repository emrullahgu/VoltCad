// KIRP (TRIM) / UZAT (EXTEND) araçları — AutoCAD seçenekleri:
//   hızlı mod (varsayılan): tüm görünür nesneler kesici/sınır kenarıdır
//   K  Kenarlar   : kesici/sınır kenarlarını seç (tıklama ya da boş alanda pencere; Enter: bitir, seçim yoksa tümü);
//                   komuttan önce seçili nesneler varsa doğrudan kenar kümesi olur
//   Ç  Çit        : çoklu noktalı çit; çitin kestiği parçalar kırpılır (UZAT'ta çite değen uçlar uzar)
//   E  Kenar modu : Uzat ↔ Uzatma yok (AutoCAD EDGEMODE) — sınırın sanal uzantısı da kesici/sınır sayılır
//   G  Geri al    : bu komut içindeki son işlemi geri alır
//   Shift+tık     : KIRP içinde uzatır, UZAT içinde kırpar
// Geometri: src/trimmodes.js
import { registerTool } from '../ext-api.js';
import { linePath, newId } from '../editor.js';
import { TRIM_TYPES, EXTEND_TYPES, collectEdges, trimAt, extendAt, fenceTrim, fenceExtend } from '../trimmodes.js';

/** Kenar modu oturum boyunca TRIM ve EXTEND için ortaktır (AutoCAD EDGEMODE sistem değişkeni gibi) */
export const trimSettings = { edgeExtend: false };

const clone = (o) => structuredClone(o);
const up = (s) => s.trim().toLocaleUpperCase('tr-TR').replace(/İ/g, 'I');
const RX = {
  edges: /^(K|T|B|KENAR|KENARLAR)$/, // T: AutoCAD TRIM "cuTting edges", B: EXTEND "Boundary edges"
  fence: /^(Ç|F|ÇIT|CIT|FENCE)$/,
  mode: /^(E|EDGE|KENARMODU)$/,
  undo: /^(G|U|GERI|UNDO)$/,
};

/**
 * @param {object} ed Editor
 * @param {'trim'|'extend'} kind
 */
export function trimExtendTool(ed, kind) {
  const isTrim = kind === 'trim';
  const NAME = isTrim ? 'KIRP' : 'UZAT';
  const msg = (s, err = false) => ed.app.message?.(s, err);
  const t = {
    phase: 'main', // 'main' | 'edges' | 'fence'
    edges: null,   // Set<id>: seçili kenarlar; null: tüm nesneler (hızlı mod)
    picked: null,  // kenar seçimi sırasında: Set<id>
    batches: [],   // kenar seçimi geri alma için eklenen id grupları
    win: null,     // pencere seçiminin ilk köşesi
    pts: [],       // çit noktaları
    hist: [],      // [{doc, op, edges}] — G ile geri alma
    prompt: '',
    base: () => (t.phase === 'fence' ? t.pts[t.pts.length - 1] ?? null : null),

    onPoint(p, ev) {
      if (t.phase === 'edges') return pickEdge(p, ev);
      if (t.phase === 'fence') { t.pts.push(p); refresh(); return; }
      const doTrim = isTrim !== !!ev?.shiftKey;
      if (doTrim) trimPick(p); else extendPick(p);
    },

    onValue(s) {
      const v = up(s);
      if (t.phase === 'edges') {
        if (RX.undo.test(v)) { const b = t.batches.pop(); if (b) { b.forEach((id) => t.picked.delete(id)); showSel(t.picked); } else msg('Geri alınacak seçim yok'); refresh(); return true; }
        return false;
      }
      if (t.phase === 'fence') {
        if (RX.undo.test(v)) { if (t.pts.pop() == null) msg('Geri alınacak çit noktası yok'); refresh(); return true; }
        return false;
      }
      if (RX.edges.test(v)) { t.phase = 'edges'; t.picked = new Set(); t.batches = []; t.win = null; showSel(t.picked); refresh(); return true; }
      if (RX.fence.test(v)) { t.phase = 'fence'; t.pts = []; refresh(); return true; }
      if (RX.mode.test(v)) { trimSettings.edgeExtend = !trimSettings.edgeExtend; msg(`Kenar modu: ${trimSettings.edgeExtend ? 'Uzat — kenarların sanal uzantıları da kullanılır' : 'Uzatma yok'}`); refresh(); return true; }
      if (RX.undo.test(v)) { undo(); refresh(); return true; }
      return false;
    },

    finish() {
      if (t.phase === 'edges') {
        t.edges = t.picked.size ? t.picked : null;
        t.picked = null; t.win = null; t.phase = 'main';
        showSel(t.edges);
        msg(t.edges ? `${t.edges.size} nesne ${isTrim ? 'kesici' : 'sınır'} kenarı olarak seçildi` : `Kenar seçilmedi — tüm nesneler ${isTrim ? 'kesici' : 'sınır'} kenarıdır`);
        refresh(); return;
      }
      if (t.phase === 'fence') { applyFence(); t.phase = 'main'; t.pts = []; refresh(); return; }
      clearSel();
      ed.finishTool();
    },

    cancel() { clearSel(); },

    preview(ctx, r, c) {
      if (t.phase === 'fence' && t.pts.length) {
        ctx.save(); ctx.setLineDash([6, 4]); ctx.strokeStyle = '#ff6b6b';
        linePath(ctx, r, [...t.pts, c]);
        ctx.restore();
      } else if (t.phase === 'edges' && t.win) {
        const a = t.win, crossing = c[0] < a[0];
        ctx.save(); ctx.strokeStyle = crossing ? '#3cc85a' : '#3c78ff';
        if (crossing) ctx.setLineDash([5, 4]);
        linePath(ctx, r, [a, [c[0], a[1]], c, [a[0], c[1]], a]);
        ctx.restore();
      }
    },
  };

  function edgeOpts() { return { ids: t.edges, extend: trimSettings.edgeExtend }; }

  function promptText() {
    if (t.phase === 'edges') {
      return t.win
        ? `${NAME} — Pencerenin karşı köşesi (sağdan sola: kesişen pencere)`
        : `${NAME} — ${isTrim ? 'Kesici' : 'Sınır'} kenarlarını seçin: tıklayın ya da boş alanda pencere (${t.picked.size} seçili) · Shift+tık: çıkar · G=geri al · Enter: bitir (seçim yoksa tümü)`;
    }
    if (t.phase === 'fence') return t.pts.length ? `${NAME} — Çit: sonraki nokta (${t.pts.length} nokta) · G=son noktayı geri al · Enter: ${isTrim ? 'kırp' : 'uzat'}` : `${NAME} — Çit: ilk nokta`;
    // durum başta (istem çubuğu dar ekranda sondan kısalır), seçenekler AutoCAD harfleriyle sonda
    const st = `[${isTrim ? 'kenar' : 'sınır'}: ${t.edges ? `${t.edges.size} seçili` : 'tümü'} | E: ${trimSettings.edgeExtend ? 'uzat' : 'uzatma yok'}]`;
    const what = isTrim ? 'Kırpılacak parçaya tıklayın, Shift+tık: uzat' : 'Uzatılacak uca yakın tıklayın, Shift+tık: kırp';
    return `${NAME} ${st} — ${what} · K=Kenarlar Ç=Çit E=Kenar modu G=Geri al`;
  }
  function refresh() { ed.setPrompt(promptText()); }

  function showSel(ids) {
    ed.sel.clear();
    if (ids) for (const id of ids) if (ed.doc.items.has(id)) ed.sel.add(id);
    ed.selectionChanged();
  }
  function clearSel() { if (t.edges || t.picked) { ed.sel.clear(); ed.selectionChanged(); } }

  function pickEdge(p, ev) {
    if (t.win) {
      const a = t.win; t.win = null;
      const box = [Math.min(a[0], p[0]), Math.min(a[1], p[1]), Math.max(a[0], p[0]), Math.max(a[1], p[1])];
      const ids = ed.boxSelect(box, p[0] < a[0]).filter((id) => !t.picked.has(id));
      ids.forEach((id) => t.picked.add(id));
      if (ids.length) t.batches.push(ids);
      msg(`${ids.length} nesne eklendi`);
    } else {
      const id = ed.hitTest(p[0], p[1], ed.tol(8));
      if (id == null) t.win = p;
      else if (ev?.shiftKey) t.picked.delete(id);
      else if (!t.picked.has(id)) { t.picked.add(id); t.batches.push([id]); }
    }
    showSel(t.picked); refresh();
  }

  /** Tek geri alma adımı; kenar kümesinde silinen nesnelerin yerine yeni parçaları geçer (G için takas kaydı tutulur) */
  function commit(label, changes, replaced = null) {
    const doc = ed.doc;
    if (!changes.length) return;
    doc.commit(label, changes);
    const swaps = [];
    if (t.edges && replaced) for (const [old, nids] of replaced) if (t.edges.has(old)) { t.edges.delete(old); nids.forEach((n) => t.edges.add(n)); swaps.push([old, nids]); }
    t.hist.push({ doc, op: doc.undoStack[doc.undoStack.length - 1], set: t.edges, swaps });
    if (t.edges) showSel(t.edges);
  }

  function undo() {
    const h = t.hist.pop();
    if (!h) { msg('Geri alınacak işlem yok'); return; }
    if (h.doc.undoStack[h.doc.undoStack.length - 1] !== h.op) { t.hist = []; msg('Geri alınamadı: çizimde başka bir değişiklik yapılmış', true); return; }
    const l = h.doc.undo();
    // takaslar yalnız aynı kenar kümesi hâlâ geçerliyse geri çevrilir (araya K ile yeni seçim girdiyse ona dokunulmaz)
    if (t.edges && t.edges === h.set) for (const [old, nids] of [...h.swaps].reverse()) { nids.forEach((n) => t.edges.delete(n)); t.edges.add(old); }
    if (t.edges) showSel(t.edges);
    msg(`Geri alındı: ${l}`);
  }

  function trimPick(p) {
    const doc = ed.doc;
    const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => TRIM_TYPES.includes(it.e.type));
    if (id == null) { msg('Kırpılabilir nesne yok (LINE, ARC, CIRCLE, POLYLINE, ELLIPSE, SPLINE)'); return; }
    const it = doc.items.get(id);
    const edges = collectEdges(doc, { ...edgeOpts(), exclude: id, bbox: it.bbox });
    const res = trimAt(it.e, p[0], p[1], edges, { deleteIsolated: !t.edges });
    if (!res) { msg(t.edges ? 'Nesne seçili kesici kenarlarla kesişmiyor' : 'Kırpma için yeterli kesişim yok'); return; }
    const add = res.add.map((e) => ({ id: newId(), e }));
    commit('Kırp', [{ id, before: clone(it.e), after: null }, ...add.map((a) => ({ id: a.id, before: null, after: a.e }))], [[id, add.map((a) => a.id)]]);
  }

  function extendPick(p) {
    const doc = ed.doc;
    const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => EXTEND_TYPES.includes(it.e.type));
    if (id == null) { msg('Uzatılabilir nesne yok (LINE, ARC, açık POLYLINE, elips yayı)'); return; }
    const it = doc.items.get(id);
    if (it.e.type === 'LWPOLYLINE' && (it.e.flag & 1)) { msg('Kapalı polyline uzatılamaz'); return; }
    const res = extendAt(it.e, p[0], p[1], collectEdges(doc, { ...edgeOpts(), exclude: id }));
    if (!res) { msg(trimSettings.edgeExtend ? 'Bu yönde sınır (ya da sınır uzantısı) bulunamadı' : 'Bu yönde sınır bulunamadı (E: kenar modu Uzat ile sınırın uzantısı da kullanılır)'); return; }
    commit('Uzat', [{ id, before: clone(it.e), after: res.e }]);
  }

  function applyFence() {
    if (t.pts.length < 2) { msg('Çit için en az iki nokta gerekli'); return; }
    const doc = ed.doc;
    if (isTrim) {
      const res = fenceTrim(doc, t.pts, { edgeIds: t.edges, extendEdges: trimSettings.edgeExtend, deleteIsolated: !t.edges });
      if (!res.length) { msg('Çit hiçbir nesneyi kırpmadı'); return; }
      const changes = [], replaced = [];
      for (const r of res) {
        const add = r.add.map((e) => ({ id: newId(), e }));
        changes.push({ id: r.id, before: clone(doc.items.get(r.id).e), after: null }, ...add.map((a) => ({ id: a.id, before: null, after: a.e })));
        replaced.push([r.id, add.map((a) => a.id)]);
      }
      commit('Çit ile kırp', changes, replaced);
      msg(`Çit: ${res.length} nesne kırpıldı`);
    } else {
      const res = fenceExtend(doc, t.pts, { edgeIds: t.edges, extendEdges: trimSettings.edgeExtend });
      if (!res.length) { msg('Çit hiçbir nesneyi uzatmadı'); return; }
      commit('Çit ile uzat', res.map((r) => ({ id: r.id, before: clone(doc.items.get(r.id).e), after: r.after })));
      msg(`Çit: ${res.length} nesne uzatıldı`);
    }
  }

  // komuttan önce seçili nesneler varsa kesici/sınır kenarı olarak alınır (K ile değiştirilir; K + Enter: tümü)
  const pre = [...(ed.sel || [])].filter((id) => ed.doc.items.has(id));
  if (pre.length) {
    t.edges = new Set(pre);
    msg(`Önceden seçili ${pre.length} nesne ${isTrim ? 'kesici' : 'sınır'} kenarı olarak kullanılıyor (K: değiştir, K + Enter: tüm nesneler)`);
  }

  t.prompt = promptText(); // editor.run araç atandıktan sonra tool.prompt'u gösterir
  return t;
}

registerTool('trim', (ed) => trimExtendTool(ed, 'trim'));
registerTool('extend', (ed) => trimExtendTool(ed, 'extend'));
