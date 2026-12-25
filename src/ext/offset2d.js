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
import { prompt, matchKeyword } from '../prompt.js';
import { offsetSettings, gv, sv } from '../cmdvars.js';
import { curveOf, curveSide } from '../curves.js';

// Ayarlar ve OFFSETDIST / OFFSETGAPTYPE sistem değişkenleri: src/cmdvars.js
export { offsetSettings };

const clone = (o) => structuredClone(o);
// Ü1.2: seçenekler AutoCAD anahtar sözcüğü + Türkçe karşılık; eski VoltCAD harfleri takma ad olarak sürer (src/prompt.js)
const K = {
  through: { key: 'Through', tr: 'Noktadan geçen', alias: ['T', 'N', 'NOKTADAN', 'GEC', 'GEÇ'] },
  erase: { key: 'Erase', tr: 'Sil', alias: ['E', 'S'] },
  layer: { key: 'Layer', tr: 'Katman', alias: ['L', 'K'] },
  exit: { key: 'Exit', tr: 'Bitir', alias: ['E', 'X', 'B', 'CIK', 'ÇIK'] },
  undo: { key: 'Undo', tr: 'Geri al', alias: ['U', 'G'] },
  multiple: { key: 'Multiple', tr: 'Çoklu', alias: ['M', 'Ç', 'C'] },
  yes: { key: 'Yes', tr: 'Evet', alias: ['Y', 'E'] },
  no: { key: 'No', tr: 'Hayır', alias: ['N', 'H'] },
  current: { key: 'Current', tr: 'Geçerli', alias: ['C', 'G'] },
  source: { key: 'Source', tr: 'Kaynak', alias: ['S', 'K'] },
};
/** Evre → istemdeki seçenekler */
const PHASE_KW = {
  dist: [K.through, K.erase, K.layer], erase: [K.yes, K.no], layer: [K.current, K.source],
  pick: [K.exit, K.undo], side: [K.exit, K.multiple, K.undo],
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
      const kw = matchKeyword(s, PHASE_KW[tt.phase] || [])?.id;
      if (tt.phase === 'dist' || tt.phase === 'dist2') {
        const n = num(s);
        if (n > 0) { setDist(n); return true; }
        if (tt.phase === 'dist2') return false;
        if (kw === 'through') { setThrough(); return true; }
        if (kw === 'erase') { tt.phase = 'erase'; refresh(); return true; }
        if (kw === 'layer') { tt.phase = 'layer'; refresh(); return true; }
        return false;
      }
      if (tt.phase === 'erase') {
        if (kw === 'yes') S.erase = true; else if (kw === 'no') S.erase = false; else return false;
        tt.phase = 'dist'; refresh(); return true;
      }
      if (tt.phase === 'layer') {
        if (kw === 'current') S.layer = 'current'; else if (kw === 'source') S.layer = 'source'; else return false;
        tt.phase = 'dist'; refresh(); return true;
      }
      if (tt.phase === 'pick') {
        if (kw === 'exit') { done(); return true; }
        if (kw === 'undo') { undo(); return true; }
        return false;
      }
      if (tt.phase === 'side') {
        if (kw === 'multiple') { tt.multiple = true; refresh(); return true; }
        if (kw === 'exit') { done(); return true; }
        if (kw === 'undo') { undo(); return true; }
        return false;
      }
      return false;
    },

    finish() { // Enter
      if (tt.phase === 'dist') { const d = gv(ed, 'OFFSETDIST'); if (d > 0) setDist(d); else setThrough(); return; }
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

  function setDist(d) { tt.d = d; sv(ed, 'OFFSETDIST', d); toPick(); }
  function setThrough() { tt.d = null; sv(ed, 'OFFSETDIST', -1); toPick(); }
  function toPick() { tt.phase = 'pick'; tt.src = null; tt.cur = null; tt.multiple = false; tt.erased = false; tt.p1 = null; clearSel(); refresh(); }
  function done() { clearSel(); ed.finishTool(); }
  function clearSel() { if (ed.sel?.size) { ed.sel.clear(); ed.selectionChanged(); } }
  function srcEntity() { const id = tt.cur ?? tt.src; return id != null ? ed.doc.items.get(id)?.e || null : null; }
  const distText = () => { const d = tt.d ?? gv(ed, 'OFFSETDIST'); return d > 0 ? fmt(d) : t('Noktadan geçen'); };
  const yn = (v) => (v ? t('Evet') : t('Hayır'));
  const layerText = () => (S.layer === 'current' ? t('Geçerli') : t('Kaynak'));
  // AutoCAD "Current settings: Erase source=No Layer=Source OFFSETGAPTYPE=0" — başlıkta parantez içinde
  const settingsText = () => t('Sil={v}, Katman={v2}, OFFSETGAPTYPE={gapType}', { v: yn(S.erase), v2: layerText(), gapType: S.gapType });

  /** Ü1.2: AutoCAD istemleri (yapılandırılmış; seçenekler tıklanabilir) */
  function show() {
    const kw = PHASE_KW[tt.phase] || [];
    switch (tt.phase) {
      case 'dist': return prompt(ed, tt, t('Öteleme mesafesini belirtin'), { title: t('ÖTELE ({v})', { v: settingsText() }), keywords: kw, defaultText: distText(), inputKind: 'distance', points: true });
      case 'dist2': return prompt(ed, tt, t('İkinci noktayı belirtin'), { title: t('ÖTELE') });
      case 'erase': return prompt(ed, tt, t('Öteledikten sonra kaynak nesne silinsin mi?'), { title: t('ÖTELE'), keywords: kw, default: S.erase ? 'yes' : 'no', inputKind: 'keyword' });
      case 'layer': return prompt(ed, tt, t('Ötelenen nesnelerin katman seçeneğini girin'), { title: t('ÖTELE'), keywords: kw, or: false, default: S.layer === 'current' ? 'current' : 'source', inputKind: 'keyword' });
      case 'pick': return prompt(ed, tt, t('Ötelenecek nesneyi seçin'), { title: t('ÖTELE ({v})', { v: distText() }), keywords: kw, default: 'exit' });
      default: {
        const what = S.through ? t('Geçiş noktasını belirtin') : t('Ötelenecek tarafta bir nokta belirtin');
        return prompt(ed, tt, what, { title: t('ÖTELE ({v}{v2})', { v: distText(), v2: tt.multiple ? t(', Çoklu') : '' }), keywords: kw, ...(tt.multiple ? { defaultText: t('sonraki nesne') } : { default: 'exit' }) });
      }
    }
  }
  function refresh() { show(); }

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
   * Öteleme sonucu: {ents, d} ya da null. Polyline, elips ve spline'da sonuç yalnız tarafa bağlıdır; önizlemede fare her
   * kıpırdadığında yeniden hesaplamamak için (kaynak, taraf, mesafe, OFFSETGAPTYPE) anahtarıyla saklanır.
   */
  let cache = null, curve = null;
  function compute(e, p) {
    // Noktadan geçen + Çoklu: her geçiş noktası ilk seçilen nesneye göre (mesafe ondan ölçülür)
    const base = S.through ? ed.doc.items.get(tt.src)?.e || e : e;
    const d = S.through ? entityDistance(base, p[0], p[1]) : tt.d;
    if (!(d > 1e-12)) return null;
    let key = null;
    if (base.type === 'LWPOLYLINE' || base.type === 'POLYLINE2D') {
      key = `${plineSide(plineFromEntity(base), p[0], p[1]).side}|${d}|${S.gapType}`;
    } else if (base.type === 'ELLIPSE' || base.type === 'SPLINE') {
      if (curve?.e !== base) curve = { e: base, C: curveOf(base) };
      if (curve.C) key = `${curveSide(curve.C, p[0], p[1])}|${d}`;
    }
    if (key && cache && cache.e === base && cache.key === key) return cache.res;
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

  show(); // editor.run araç atandıktan sonra tool.prompt'u (ve tool.spec'i) gösterir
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
