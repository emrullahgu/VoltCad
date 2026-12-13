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
import { t, tn } from '../i18n.js';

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
const num = (s) => { const tt = s.trim().replace(',', '.'); return /^[+]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(tt) ? +tt : NaN; };
const GAP_NAMES = [t('Uzat (keskin köşe)'), t('Yay'), t('Pah')];

/** @param {object} ed Editor */
export function offsetTool(ed) {
  const S = offsetSettings;
  const msg = (s, err = false) => ed.app.message?.(s, err);
  const tt = {
    phase: 'dist', // 'dist' | 'dist2' | 'erase' | 'layer' | 'pick' | 'side'
    d: null,       // sayısal mesafe (Noktadan geçende null)
    p1: null,      // iki noktayla mesafe: ilk nokta
    src: null,     // seçilen kaynak nesne id
    cur: null,     // Çoklu modda bir sonraki ötelemenin kaynağı (son sonuç)
    multiple: false,
    erased: false, // seçilen kaynak bu seçimde silindi mi
    hist: [],      // [{doc, op, src, cur, erased, multiple}] — U ile geri alma
    prompt: '',
    base: () => (tt.phase === 'dist2' ? tt.p1 : null),

    onPoint(p) {
      if (tt.phase === 'dist') { tt.p1 = p; tt.phase = 'dist2'; refresh(); return; }
      if (tt.phase === 'dist2') {
        const d = Math.hypot(p[0] - tt.p1[0], p[1] - tt.p1[1]);
        if (!(d > 0)) { msg(t('Mesafe sıfır olamaz'), true); return; }
        setDist(d); return;
      }
      if (tt.phase === 'pick') return pick(p);
      if (tt.phase === 'side') return apply(p);
    },

    onValue(s) {
      const v = up(s);
      if (tt.phase === 'dist' || tt.phase === 'dist2') {
        const n = num(s);
        if (n > 0) { setDist(n); return true; }
        if (tt.phase === 'dist2') return false;
        if (RX.through.test(v)) { S.through = true; tt.d = null; toPick(); return true; }
        if (RX.erase.test(v)) { tt.phase = 'erase'; refresh(); return true; }
        if (RX.layer.test(v)) { tt.phase = 'layer'; refresh(); return true; }
        return false;
      }
      if (tt.phase === 'erase') {
        if (RX.yes.test(v)) S.erase = true; else if (RX.no.test(v)) S.erase = false; else return false;
        tt.phase = 'dist'; refresh(); return true;
      }
      if (tt.phase === 'layer') {
        if (RX.current.test(v)) S.layer = 'current'; else if (RX.source.test(v)) S.layer = 'source'; else return false;
        tt.phase = 'dist'; refresh(); return true;
      }
      if (tt.phase === 'pick') {
        if (RX.exit.test(v)) { done(); return true; }
        if (RX.undo.test(v)) { undo(); return true; }
        return false;
      }
      if (tt.phase === 'side') {
        if (RX.multiple.test(v)) { tt.multiple = true; refresh(); return true; }
        if (RX.exit.test(v)) { done(); return true; }
        if (RX.undo.test(v)) { undo(); return true; }
        return false;
      }
      return false;
    },

    finish() { // Enter
      if (tt.phase === 'dist') { if (S.through) { tt.d = null; toPick(); } else setDist(ed.app.offsetDist || 1); return; }
      if (tt.phase === 'dist2') { tt.phase = 'dist'; tt.p1 = null; refresh(); return; }
      if (tt.phase === 'erase' || tt.phase === 'layer') { tt.phase = 'dist'; refresh(); return; } // varsayılan: değişiklik yok
      if (tt.phase === 'side' && tt.multiple) { toPick(); return; } // AutoCAD: <sonraki nesne>
      done();
    },

    cancel() { clearSel(); },

    preview(ctx, r, c) {
      if (tt.phase === 'dist2' && tt.p1) { ctx.save(); ctx.setLineDash([6, 4]); linePath(ctx, r, [tt.p1, c]); ctx.restore(); return; }
      if (tt.phase !== 'side') return;
      const e = srcEntity();
      if (!e) return;
      const res = compute(e, c);
      if (res) for (const ne of res.ents) previewEntity(ctx, r, ed, ne);
    },
  };

  function setDist(d) { tt.d = d; S.through = false; ed.app.offsetDist = d; toPick(); }
  function toPick() { tt.phase = 'pick'; tt.src = null; tt.cur = null; tt.multiple = false; tt.erased = false; tt.p1 = null; clearSel(); refresh(); }
  function done() { clearSel(); ed.finishTool(); }
  function clearSel() { if (ed.sel?.size) { ed.sel.clear(); ed.selectionChanged(); } }
  function srcEntity() { const id = tt.cur ?? tt.src; return id != null ? ed.doc.items.get(id)?.e || null : null; }
  const distText = () => (S.through ? t('Noktadan geçen') : fmt(tt.d ?? ed.app.offsetDist ?? 1));
  const settingsText = () => t('[Sil: {v} | Katman: {v2} | OFFSETGAPTYPE={gapType}]', { v: S.erase ? t('Evet') : t('Hayır'), v2: S.layer === 'current' ? t('Geçerli') : t('Kaynak'), gapType: S.gapType });

  function promptText() {
    switch (tt.phase) {
      case 'dist': return t('ÖTELE {v} — Mesafe ya da iki nokta <{v2}> · T=Noktadan geçen E=Sil L=Katman', { v: settingsText(), v2: distText() });
      case 'dist2': return t('ÖTELE — Mesafenin ikinci noktası');
      case 'erase': return t('ÖTELE — Öteledikten sonra kaynak silinsin mi? <{v}> · E/Y=Evet H/N=Hayır', { v: S.erase ? t('Evet') : t('Hayır') });
      case 'layer': return t('ÖTELE — Sonuç katmanı <{v}> · G/C=Geçerli K/S=Kaynak', { v: S.layer === 'current' ? t('Geçerli') : t('Kaynak') });
      case 'pick': return t('ÖTELE ({v}) — Ötelenecek nesneyi seçin <Bitir> · E/B=Bitir U/G=Geri al', { v: distText() });
      default: {
        const what = S.through ? t('Geçiş noktasını belirtin') : t('Ötelenecek tarafta bir nokta belirtin');
        return t('ÖTELE ({v}{v2}) — {what} <{v3}> · M/Ç=Çoklu E/B=Bitir U/G=Geri al', { v: distText(), v2: tt.multiple ? t(', Çoklu') : '', what, v3: tt.multiple ? t('sonraki nesne') : t('Bitir') });
      }
    }
  }
  function refresh() { ed.setPrompt(promptText()); }

  function pick(p) {
    const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => OFFSET_TYPES.includes(it.e.type));
    if (id == null) {
      const any = ed.hitTest(p[0], p[1], ed.tol(8));
      if (any != null) msg(t('{v} ötelenemez (LINE, ARC, CIRCLE, POLYLINE, ELLIPSE, SPLINE desteklenir)', { v: ed.doc.items.get(any).e.type }), true);
      else msg(t('Nesne bulunamadı'));
      return;
    }
    tt.src = id; tt.cur = null; tt.erased = false; tt.multiple = false; tt.phase = 'side';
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
    const base = S.through ? ed.doc.items.get(tt.src)?.e || e : e;
    const d = S.through ? entityDistance(base, p[0], p[1]) : tt.d;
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
    if (!e) { msg(t('Kaynak nesne artık yok'), true); toPick(); return; }
    const res = compute(e, p);
    if (!res) { msg(S.through ? t('Bu noktadan geçen öteleme yapılamaz (nokta nesnenin üzerinde ya da yay/daire içe çöküyor)') : t('Bu mesafede öteleme yapılamaz'), true); return; }
    const doc = ed.doc;
    const layer = S.layer === 'current' ? (ed.newEntityProps ? ed.newEntityProps().layer : ed.currentLayer) : null;
    const add = res.ents.map((ne) => ({ id: newId(), e: layer ? { ...clone(ne), layer } : clone(ne) }));
    const changes = add.map((a) => ({ id: a.id, before: null, after: a.e }));
    const eraseNow = S.erase && !tt.erased && doc.items.has(tt.src);
    if (eraseNow) changes.push({ id: tt.src, before: clone(doc.items.get(tt.src).e), after: null });
    doc.commit(t('Ötele'), changes);
    tt.hist.push({ doc, op: doc.undoStack[doc.undoStack.length - 1], src: tt.src, cur: tt.cur, erased: tt.erased, multiple: tt.multiple });
    if (eraseNow) tt.erased = true;
    if (add.length > 1) msg(tn('Öteleme {n} parçaya ayrıldı', add.length));
    if (tt.multiple) {
      // sonraki ötelemenin kaynağı: tıklanan noktaya en yakın yeni parça
      let best = add[0], bd = Infinity;
      for (const a of add) { const dd = entityDistance(a.e, p[0], p[1]); if (dd < bd) { bd = dd; best = a; } }
      tt.cur = best.id;
      ed.sel.clear(); ed.sel.add(best.id); ed.selectionChanged();
      refresh();
    } else toPick();
  }

  function undo() {
    const h = tt.hist.pop();
    if (!h) { msg(t('Geri alınacak öteleme yok')); return; }
    if (h.doc.undoStack[h.doc.undoStack.length - 1] !== h.op) { tt.hist = []; msg(t('Geri alınamadı: çizimde başka bir değişiklik yapılmış'), true); return; }
    h.doc.undo();
    Object.assign(tt, { src: h.src, cur: h.cur, erased: h.erased, multiple: h.multiple, phase: 'side' });
    const id = tt.cur ?? tt.src;
    ed.sel.clear(); if (ed.doc.items.has(id)) ed.sel.add(id); ed.selectionChanged();
    msg(t('Son öteleme geri alındı'));
    refresh();
  }

  tt.prompt = promptText();
  return tt;
}

/** OFFSETGAPTYPE sistem değişkeni (0: uzat, 1: yay, 2: pah) */
export function gapTypeTool(ed) {
  const tt = {
    prompt: t('OFFSETGAPTYPE için yeni değer <{gapType}> · 0={v} 1={v2} 2={v3}', { gapType: offsetSettings.gapType, v: GAP_NAMES[0], v2: GAP_NAMES[1], v3: GAP_NAMES[2] }),
    onValue(s) {
      const v = s.trim();
      if (!/^[012]$/.test(v)) { ed.app.message?.(t('OFFSETGAPTYPE 0, 1 ya da 2 olmalı'), true); return true; }
      offsetSettings.gapType = +v;
      ed.finishTool(`OFFSETGAPTYPE = ${v} (${GAP_NAMES[+v]})`);
      return true;
    },
    finish() { ed.finishTool(); },
  };
  return tt;
}

// O/OFFSET/OTELE komut adları editor.js'te 'offset' aracına çözülür; yerleşik araç bu eklentiye devreder
registerTool('offset', (ed) => offsetTool(ed));
registerCommand(['OFFSETGAPTYPE', 'OTELEBOSLUK', 'ÖTELEBOŞLUK'], 'offsetgaptype');
registerTool('offsetgaptype', (ed) => gapTypeTool(ed));
