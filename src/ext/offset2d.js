// ÖTELE (OFFSET) aracı — AutoCAD seçenekleri:
//   mesafe istemi : sayı ya da iki nokta; T (N) Noktadan geçen, E (S) Kaynağı sil, L (K) Katman [Geçerli/Kaynak]
//   nesne istemi  : nesne seç; E/B Bitir, U/G Geri al
//   taraf istemi  : taraf noktası (Noktadan geçen modunda geçiş noktası); M (Ç) Çoklu, E/B Bitir, U/G Geri al
//   OFFSETGAPTYPE : 0 = keskin köşe (varsayılan), 1 = yay, 2 = pah (ayrı komut)
// Polyline'lar yayları koruyarak ve kendini kesmeden ötelenir; bir polyline birden çok parçaya ayrılabilir.
// Geometri: src/offset2d.js
import { registerCommand, registerTool } from '../ext-api.js';
import { linePath, previewEntity, newId, fmt } from '../editor.js';
import { offsetEntities, entityDistance, plineFromEntity, plineSide, OFFSET_TYPES } from '../offset2d.js';

/** Oturum boyunca geçerli ayarlar (AutoCAD: OFFSETDIST = −1 → Noktadan geçen, OFFSETERASE, Katman seçeneği, OFFSETGAPTYPE) */
export const offsetSettings = { through: false, erase: false, layer: 'source', gapType: 0 };

const clone = (o) => structuredClone(o);
const up = (s) => s.trim().toLocaleUpperCase('tr-TR').replace(/İ/g, 'I');
const RX = {
  through: /^(T|N|THROUGH|NOKTADAN|GEC|GEÇ)$/,
  erase: /^(E|S|ERASE|SIL|SİL)$/,
  layer: /^(L|K|LAYER|KATMAN)$/,
  exit: /^(E|X|B|EXIT|BITIR|BİTİR|CIK|ÇIK)$/,
  undo: /^(U|G|UNDO|GERI|GERİ)$/,
  multiple: /^(M|Ç|C|MULTIPLE|COKLU|ÇOKLU)$/,
  yes: /^(Y|E|YES|EVET)$/,
  no: /^(N|H|NO|HAYIR)$/,
  current: /^(C|G|CURRENT|GECERLI|GEÇERLI)$/,
  source: /^(S|K|SOURCE|KAYNAK)$/,
};
const num = (s) => { const t = s.trim().replace(',', '.'); return /^[+]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t) ? +t : NaN; };
const GAP_NAMES = ['Uzat (keskin köşe)', 'Yay', 'Pah'];

/** @param {object} ed Editor */
export function offsetTool(ed) {
  const S = offsetSettings;
  const msg = (s, err = false) => ed.app.message?.(s, err);
  const t = {
    phase: 'dist', // 'dist' | 'dist2' | 'erase' | 'layer' | 'pick' | 'side'
    d: null,       // sayısal mesafe (Noktadan geçende null)
    p1: null,      // iki noktayla mesafe: ilk nokta
    src: null,     // seçilen kaynak nesne id
    cur: null,     // Çoklu modda bir sonraki ötelemenin kaynağı (son sonuç)
    multiple: false,
    erased: false, // seçilen kaynak bu seçimde silindi mi
    hist: [],      // [{doc, op, src, cur, erased, multiple}] — U ile geri alma
    prompt: '',
    base: () => (t.phase === 'dist2' ? t.p1 : null),

    onPoint(p) {
      if (t.phase === 'dist') { t.p1 = p; t.phase = 'dist2'; refresh(); return; }
      if (t.phase === 'dist2') {
        const d = Math.hypot(p[0] - t.p1[0], p[1] - t.p1[1]);
        if (!(d > 0)) { msg('Mesafe sıfır olamaz', true); return; }
        setDist(d); return;
      }
      if (t.phase === 'pick') return pick(p);
      if (t.phase === 'side') return apply(p);
    },

    onValue(s) {
      const v = up(s);
      if (t.phase === 'dist' || t.phase === 'dist2') {
        const n = num(s);
        if (n > 0) { setDist(n); return true; }
        if (t.phase === 'dist2') return false;
        if (RX.through.test(v)) { S.through = true; t.d = null; toPick(); return true; }
        if (RX.erase.test(v)) { t.phase = 'erase'; refresh(); return true; }
        if (RX.layer.test(v)) { t.phase = 'layer'; refresh(); return true; }
        return false;
      }
      if (t.phase === 'erase') {
        if (RX.yes.test(v)) S.erase = true; else if (RX.no.test(v)) S.erase = false; else return false;
        t.phase = 'dist'; refresh(); return true;
      }
      if (t.phase === 'layer') {
        if (RX.current.test(v)) S.layer = 'current'; else if (RX.source.test(v)) S.layer = 'source'; else return false;
        t.phase = 'dist'; refresh(); return true;
      }
      if (t.phase === 'pick') {
        if (RX.exit.test(v)) { done(); return true; }
        if (RX.undo.test(v)) { undo(); return true; }
        return false;
      }
      if (t.phase === 'side') {
        if (RX.multiple.test(v)) { t.multiple = true; refresh(); return true; }
        if (RX.exit.test(v)) { done(); return true; }
        if (RX.undo.test(v)) { undo(); return true; }
        return false;
      }
      return false;
    },

    finish() { // Enter
      if (t.phase === 'dist') { if (S.through) { t.d = null; toPick(); } else setDist(ed.app.offsetDist || 1); return; }
      if (t.phase === 'dist2') { t.phase = 'dist'; t.p1 = null; refresh(); return; }
      if (t.phase === 'erase' || t.phase === 'layer') { t.phase = 'dist'; refresh(); return; } // varsayılan: değişiklik yok
      if (t.phase === 'side' && t.multiple) { toPick(); return; } // AutoCAD: <sonraki nesne>
      done();
    },

    cancel() { clearSel(); },

    preview(ctx, r, c) {
      if (t.phase === 'dist2' && t.p1) { ctx.save(); ctx.setLineDash([6, 4]); linePath(ctx, r, [t.p1, c]); ctx.restore(); return; }
      if (t.phase !== 'side') return;
      const e = srcEntity();
      if (!e) return;
      const res = compute(e, c);
      if (res) for (const ne of res.ents) previewEntity(ctx, r, ed, ne);
    },
  };

  function setDist(d) { t.d = d; S.through = false; ed.app.offsetDist = d; toPick(); }
  function toPick() { t.phase = 'pick'; t.src = null; t.cur = null; t.multiple = false; t.erased = false; t.p1 = null; clearSel(); refresh(); }
  function done() { clearSel(); ed.finishTool(); }
  function clearSel() { if (ed.sel?.size) { ed.sel.clear(); ed.selectionChanged(); } }
  function srcEntity() { const id = t.cur ?? t.src; return id != null ? ed.doc.items.get(id)?.e || null : null; }
  const distText = () => (S.through ? 'Noktadan geçen' : fmt(t.d ?? ed.app.offsetDist ?? 1));
  const settingsText = () => `[Sil: ${S.erase ? 'Evet' : 'Hayır'} | Katman: ${S.layer === 'current' ? 'Geçerli' : 'Kaynak'} | OFFSETGAPTYPE=${S.gapType}]`;

  function promptText() {
    switch (t.phase) {
      case 'dist': return `ÖTELE ${settingsText()} — Mesafe ya da iki nokta <${distText()}> · T=Noktadan geçen E=Sil L=Katman`;
      case 'dist2': return 'ÖTELE — Mesafenin ikinci noktası';
      case 'erase': return `ÖTELE — Öteledikten sonra kaynak silinsin mi? <${S.erase ? 'Evet' : 'Hayır'}> · E/Y=Evet H/N=Hayır`;
      case 'layer': return `ÖTELE — Sonuç katmanı <${S.layer === 'current' ? 'Geçerli' : 'Kaynak'}> · G/C=Geçerli K/S=Kaynak`;
      case 'pick': return `ÖTELE (${distText()}) — Ötelenecek nesneyi seçin <Bitir> · E/B=Bitir U/G=Geri al`;
      default: {
        const what = S.through ? 'Geçiş noktasını belirtin' : 'Ötelenecek tarafta bir nokta belirtin';
        return `ÖTELE (${distText()}${t.multiple ? ', Çoklu' : ''}) — ${what} <${t.multiple ? 'sonraki nesne' : 'Bitir'}> · M/Ç=Çoklu E/B=Bitir U/G=Geri al`;
      }
    }
  }
  function refresh() { ed.setPrompt(promptText()); }

  function pick(p) {
    const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => OFFSET_TYPES.includes(it.e.type));
    if (id == null) {
      const any = ed.hitTest(p[0], p[1], ed.tol(8));
      if (any != null) msg(`${ed.doc.items.get(any).e.type} ötelenemez (LINE, ARC, CIRCLE, POLYLINE, ELLIPSE, SPLINE desteklenir)`, true);
      else msg('Nesne bulunamadı');
      return;
    }
    t.src = id; t.cur = null; t.erased = false; t.multiple = false; t.phase = 'side';
    ed.sel.clear(); ed.sel.add(id); ed.selectionChanged();
    refresh();
  }

  /**
   * Öteleme sonucu: {ents, d} ya da null. Polyline'da sonuç yalnız tarafa bağlıdır; önizlemede fare her
   * kıpırdadığında yeniden hesaplamamak için (kaynak, taraf, mesafe, OFFSETGAPTYPE) anahtarıyla saklanır.
   */
  let cache = null;
  function compute(e, p) {
    // Noktadan geçen + Çoklu: her geçiş noktası ilk seçilen nesneye göre (mesafe ondan ölçülür)
    const base = S.through ? ed.doc.items.get(t.src)?.e || e : e;
    const d = S.through ? entityDistance(base, p[0], p[1]) : t.d;
    if (!(d > 1e-12)) return null;
    let key = null;
    if (base.type === 'LWPOLYLINE' || base.type === 'POLYLINE2D') {
      key = `${plineSide(plineFromEntity(base), p[0], p[1]).side}|${d}|${S.gapType}`;
      if (cache && cache.e === base && cache.key === key) return cache.res;
    }
    const ents = offsetEntities(base, d, p[0], p[1], { gapType: S.gapType });
    const res = ents.length ? { ents, d } : null;
    if (key) cache = { e: base, key, res };
    return res;
  }

  function apply(p) {
    const e = srcEntity();
    if (!e) { msg('Kaynak nesne artık yok', true); toPick(); return; }
    const res = compute(e, p);
    if (!res) { msg(S.through ? 'Bu noktadan geçen öteleme yapılamaz (nokta nesnenin üzerinde ya da yay/daire içe çöküyor)' : 'Bu mesafede öteleme yapılamaz', true); return; }
    const doc = ed.doc;
    const layer = S.layer === 'current' ? (ed.newEntityProps ? ed.newEntityProps().layer : ed.currentLayer) : null;
    const add = res.ents.map((ne) => ({ id: newId(), e: layer ? { ...clone(ne), layer } : clone(ne) }));
    const changes = add.map((a) => ({ id: a.id, before: null, after: a.e }));
    const eraseNow = S.erase && !t.erased && doc.items.has(t.src);
    if (eraseNow) changes.push({ id: t.src, before: clone(doc.items.get(t.src).e), after: null });
    doc.commit('Ötele', changes);
    t.hist.push({ doc, op: doc.undoStack[doc.undoStack.length - 1], src: t.src, cur: t.cur, erased: t.erased, multiple: t.multiple });
    if (eraseNow) t.erased = true;
    if (add.length > 1) msg(`Öteleme ${add.length} parçaya ayrıldı`);
    if (t.multiple) {
      // sonraki ötelemenin kaynağı: tıklanan noktaya en yakın yeni parça
      let best = add[0], bd = Infinity;
      for (const a of add) { const dd = entityDistance(a.e, p[0], p[1]); if (dd < bd) { bd = dd; best = a; } }
      t.cur = best.id;
      ed.sel.clear(); ed.sel.add(best.id); ed.selectionChanged();
      refresh();
    } else toPick();
  }

  function undo() {
    const h = t.hist.pop();
    if (!h) { msg('Geri alınacak öteleme yok'); return; }
    if (h.doc.undoStack[h.doc.undoStack.length - 1] !== h.op) { t.hist = []; msg('Geri alınamadı: çizimde başka bir değişiklik yapılmış', true); return; }
    h.doc.undo();
    Object.assign(t, { src: h.src, cur: h.cur, erased: h.erased, multiple: h.multiple, phase: 'side' });
    const id = t.cur ?? t.src;
    ed.sel.clear(); if (ed.doc.items.has(id)) ed.sel.add(id); ed.selectionChanged();
    msg('Son öteleme geri alındı');
    refresh();
  }

  t.prompt = promptText();
  return t;
}

/** OFFSETGAPTYPE sistem değişkeni (0: uzat, 1: yay, 2: pah) */
export function gapTypeTool(ed) {
  const t = {
    prompt: `OFFSETGAPTYPE için yeni değer <${offsetSettings.gapType}> · 0=${GAP_NAMES[0]} 1=${GAP_NAMES[1]} 2=${GAP_NAMES[2]}`,
    onValue(s) {
      const v = s.trim();
      if (!/^[012]$/.test(v)) { ed.app.message?.('OFFSETGAPTYPE 0, 1 ya da 2 olmalı', true); return true; }
      offsetSettings.gapType = +v;
      ed.finishTool(`OFFSETGAPTYPE = ${v} (${GAP_NAMES[+v]})`);
      return true;
    },
    finish() { ed.finishTool(); },
  };
  return t;
}

// O/OFFSET/OTELE komut adları editor.js'te 'offset' aracına çözülür; yerleşik araç bu eklentiye devreder
registerTool('offset', (ed) => offsetTool(ed));
registerCommand(['OFFSETGAPTYPE', 'OTELEBOSLUK', 'ÖTELEBOŞLUK'], 'offsetgaptype');
registerTool('offsetgaptype', (ed) => gapTypeTool(ed));
