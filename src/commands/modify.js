// Ü1.10 — Düzenleme komutları (AutoCAD istem sırası ve seçenekleri). Tablo: docs/features/komut-esligi.md
// MOVE, COPY, STRETCH, BREAK, JOIN, LENGTHEN, ALIGN (PEDIT: pedit.js)
import { uL, uA, unDeg } from '../units.js';
import { t, tn } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { KW } from './kw.js';
import { gv, sv } from '../cmdvars.js';
import { stretchPickset } from '../selection.js'; // Ü3.1
import { linePath, previewEntity, previewPrims, drawLabel, lenLabel, fmt, newId, stretchEntity } from '../editor.js';
import { translate } from '../geometry.js';
import { transformEntity } from '../document.js';
import { freshIdentity } from '../dxfident.js';
import { transform3Command } from '../xform3d.js';
import { translate3, align3, scale3, mul3 } from '../kernel3d/solids.js';
import { breakEntity } from '../modify.js';
import { alignMatrix } from '../modify2.js';
import { dist, breakAt, breakCurve, joinSmart, joinGroups, lengthOf, lengthenArcAngle } from '../cmdgeom.js';
import { lengthenCurve, lengthenTo, curveLength } from '../editgeom.js'; // Ü3.4
import { JOIN_TYPES, joinCurves, joinCurveGroups } from '../joincurves.js';
import { D2R, msg, clearSel, showSel, distOpts, nonNeg, markOp, undoMark, undoLast, pickType, askObjects } from './util.js';

const clone = (o) => structuredClone(o);
const isPoly = (e) => e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D';
const parseVal = (s) => +String(s).trim().replace(',', '.');

// FILLET / CHAMFER: src/commands/corner.js (Ü3.4)
export { filletTool, chamferTool } from './corner.js';

// ==================== MOVE / COPY ====================
/**
 * TAŞI / KOPYALA — "Baz noktasını belirtin veya [Yer değiştirme(/Mod)] <Yer değiştirme>:",
 * "İkinci noktayı belirtin (veya [Dizi]) <ilk noktayı yer değiştirme olarak kullan>:", KOPYALA'da sonra
 * "İkinci noktayı belirtin veya [Dizi/Bitir/Geri al] <Bitir>:". Kopyalama modu: COPYMODE.
 */
export function transformTool(ed, copy) {
  const ids = [...ed.sel];
  const name = copy ? t('KOPYALA') : t('TAŞI');
  const hist = []; // kopyalar (Geri al)
  let tl;
  let many = false; // Çoklu: COPYMODE 1 iken bu komutta sürekli kopyalama
  const single = () => copy && !many && gv(ed, 'COPYMODE') === 1;
  // u: UCS'teki yer değiştirme vektörü (AutoCAD gibi geçerli UCS'te yorumlanır; lastDisp de UCS'te saklanır)
  // end: kopyadan sonra komut biter (Yer değiştirme ve "ilk noktayı yer değiştirme olarak kullan")
  // u[2]: yazılan Z (x,y,z · @dx,dy,dz) — yükseklik saklayan nesneler Z yönünde de taşınır (src/xform3d.js)
  function applyU(u, end = false) {
    ed.app.lastDisp = [u[0], u[1], ...(u[2] ? [u[2]] : [])];
    const [dx, dy] = ed.rotU(u);
    if (!u[2]) { apply([translate(dx, dy)], end); return; }
    const r = transform3Command(ed.doc, copy ? t('Kopyala') : t('Taşı'), ids, translate3(dx, dy, u[2]), { copy });
    if (r.note) queueMicrotask(() => msg(ed, r.note.replace(/^ — /, '')));
    if (!copy) { ed.selectionChanged(); ed.finishTool(t('{length} nesne taşındı', { length: r.n })); return; }
    hist.push(markOp(ed.doc, r.ids));
    msg(ed, t('{length} nesne kopyalandı', { length: r.n }));
    if (end || single()) ed.finishTool(); else second(false);
  }
  /** WCS noktası → UCS vektörü (orijine göre konum) */
  const vecU = (p) => [...ed.toU(p), p[2] || 0];
  function apply(mats, end = false) {
    const label = copy ? t('Kopyala') : t('Taşı');
    if (!copy) { ed.doc.transformIds(label, ids, mats[0], false); ed.selectionChanged(); ed.finishTool(t('{length} nesne taşındı', { length: ids.length })); return; }
    const made = mats.length === 1 ? ed.doc.transformIds(label, ids, mats[0], true) : copyMany(ed.doc, label, ids, mats);
    hist.push(markOp(ed.doc, made));
    msg(ed, t('{length} nesne kopyalandı', { length: made.length }));
    if (end || single()) ed.finishTool(); else second(false);
  }
  const base = () => {
    tl.pts = [];
    prompt(ed, tl, t('Baz noktasını belirtin'), {
      title: name, keywords: !copy ? [KW.displacement] : single() ? [KW.displacement, KW.modeO, KW.multiple] : [KW.displacement, KW.mode], default: 'displacement',
      onPoint: (p) => { tl.pts = [p]; second(true); },
      onKeyword: (id) => {
        if (id === 'multiple') { many = true; base(); return; }
        if (id === 'mode') {
          prompt(ed, tl, t('Kopyalama modu seçeneğini girin'), {
            title: name, keywords: [KW.single, KW.multiple], or: false, inputKind: 'keyword', default: single() ? 'single' : 'multiple',
            onKeyword: (m) => { sv(ed, 'COPYMODE', m === 'single' ? 1 : 0); base(); },
          });
          return;
        }
        const d = ed.app.lastDisp || [0, 0];
        prompt(ed, tl, t('Yer değiştirmeyi belirtin'), {
          title: name, defaultText: d.slice(0, 3).map((v) => fmt(v)).join('; '),
          onPoint: (p) => applyU(vecU(p), true), // yazılan "dx,dy" ya da tıklanan noktanın UCS koordinatları yer değiştirmedir (AutoCAD)
          onEnter: () => applyU(d, true),
        });
      },
    });
  };
  function second(firstTime) {
    const opts = { title: name, onPoint: (p) => { const a = ed.toU(tl.pts[0]), b = ed.toU(p); applyU([b[0] - a[0], b[1] - a[1], p.length > 2 ? p[2] - (tl.pts[0][2] || 0) : 0]); } };
    if (firstTime) {
      // Enter: baz noktası yer değiştirme olarak kullanılır (AutoCAD)
      prompt(ed, tl, t('İkinci noktayı belirtin'), {
        ...opts, keywords: copy ? [KW.array] : [], onKeyword: array, defaultText: t('ilk noktayı yer değiştirme olarak kullan'),
        onEnter: () => applyU(vecU(tl.pts[0]), true),
      });
      return;
    }
    prompt(ed, tl, t('İkinci noktayı belirtin'), {
      ...opts, keywords: [KW.array, KW.exit, KW.undo], default: 'exit',
      onKeyword: (id) => {
        if (id === 'exit') { ed.finishTool(); return; }
        if (id === 'array') { array(); return; }
        const h = hist.pop();
        if (h) undoMark(ed, h, t('Kopyala geri al'));
        second(false); // hepsi geri alınsa da Enter bitirir (<Bitir>); yoksa kaynağın üstüne gizli kopya konurdu
      },
    });
  }
  /** Dizi: öğe sayısı (kaynak dahil); ikinci nokta aralığı, Sığdır'da son öğeyi verir */
  function array() {
    prompt(ed, tl, t('Dizideki öğe sayısını girin'), { title: name, inputKind: 'int', onValue: (n) => {
      if (!(n >= 2 && n <= 32767)) { msg(ed, t('Öğe sayısı en az 2 olmalı'), true); return true; }
      const place = (fit) => { tl.arr = { n, fit }; prompt(ed, tl, t('İkinci noktayı belirtin'), { title: name, keywords: fit ? [] : [KW.fitS], onKeyword: () => place(true), onPoint: (p) => { const m = mats(p); tl.arr = null; apply(m); } }); };
      place(false); return true;
    } });
  }
  function mats(p) {
    const a = tl.pts[0], { n, fit } = tl.arr, k = fit ? 1 / (n - 1) : 1;
    return Array.from({ length: n - 1 }, (_, i) => translate((p[0] - a[0]) * k * (i + 1), (p[1] - a[1]) * k * (i + 1)));
  }
  return promptTool(ed, {
    pts: [], arr: null, skipSnapIds: copy ? null : new Set(ids),
    base: () => tl.pts[0],
    start(tt) { tl = tt; base(); },
    preview(ctx, r, c) {
      if (!tl.pts.length) return;
      linePath(ctx, r, [tl.pts[0], c]);
      for (const m of tl.arr ? mats(c).slice(0, 100) : [translate(c[0] - tl.pts[0][0], c[1] - tl.pts[0][1])]) previewPrims(ctx, r, ed, ids, m);
      lenLabel(ctx, r, tl.pts[0], c, ed);
    },
  });
}
/** Aynı nesnelerin birden çok matrisle kopyası — tek geri alma adımı */
export function copyMany(doc, label, ids, mats) {
  const src = ids.map((id) => doc.items.get(id)?.e).filter(Boolean);
  return doc.addEntities(label, mats.flatMap((m) => src.map((e0) => { const e = clone(e0); transformEntity(e, m); freshIdentity(doc, e); return e; })));
}

// ==================== STRETCH ====================
/**
 * ESNET — kesişen pencere(ler) ya da tek tek seçim → Enter → baz noktası [Yer değiştirme] → ikinci nokta.
 * Pencere içindeki uçlar esner; tek tek ya da tam pencereyle seçilen nesneler bütün olarak taşınır (AutoCAD).
 */
export function stretchTool(ed) {
  const title = t('ESNET');
  let tl;
  const { ids: picked, winOf } = stretchPickset(ed) || { ids: [], winOf: () => null }; // editor.run seçimi hazırlar (yoksa "Nesneleri seçin" motoru: selectobj.js)
  let ids = picked;
  const move = (e, id, dx, dy) => stretchEntity(e, winOf(id), dx, dy, ed.doc.items.get(id)?.bbox);
  function apply(dx, dy) {
    ids = ids.filter((id) => ed.doc.items.has(id)); // ortak çalışmada bu arada silinmiş olabilir
    if (!ids.length) { ed.finishTool(t('Değişiklik yok')); return; }
    const n = ids.length, plan = new Map(ids.map((id) => { const e = clone(ed.doc.items.get(id).e); move(e, id, dx, dy); return [id, e]; }));
    ed.doc.commit(t('Esnet'), ids.map((id) => ({ id, before: clone(ed.doc.items.get(id).e), after: plan.get(id) })));
    clearSel(ed);
    ed.finishTool(t('{length} nesne uzatıldı/taşındı', { length: n }));
  }
  const applyU = (u) => { ed.app.lastDisp = [u[0], u[1]]; apply(...ed.rotU(u)); };
  const base = () => prompt(ed, tl, t('Baz noktasını belirtin'), {
    title, keywords: [KW.displacement], default: 'displacement',
    onPoint: (p) => { tl.pts = [p]; prompt(ed, tl, t('İkinci noktayı belirtin'), { title, defaultText: t('ilk noktayı yer değiştirme olarak kullan'), onPoint: (q) => { const a = ed.toU(p), b = ed.toU(q); applyU([b[0] - a[0], b[1] - a[1]]); }, onEnter: () => applyU(ed.toU(p)) }); },
    onKeyword: () => { const d = ed.app.lastDisp || [0, 0]; prompt(ed, tl, t('Yer değiştirmeyi belirtin'), { title, defaultText: `${fmt(d[0])}; ${fmt(d[1])}`, onPoint: (p) => applyU(ed.toU(p)), onEnter: () => applyU(d) }); },
  });
  function preview(ctx, r, c) {
    if (!tl.pts.length) return;
    linePath(ctx, r, [tl.pts[0], c]);
    for (const id of ids.slice(0, 500)) { const e = ed.doc.items.has(id) && clone(ed.doc.items.get(id).e); if (!e) continue; move(e, id, c[0] - tl.pts[0][0], c[1] - tl.pts[0][1]); previewEntity(ctx, r, ed, e); }
  }
  return promptTool(ed, {
    pts: [], base: () => tl.pts[0], preview,
    start(tt) { tl = tt; if (ids.length) base(); },
    autoRun() { if (!ids.length) ed.finishTool(); },
  });
}

// ==================== BREAK ====================
/** at: BREAKATPOINT — nesne, sonra tek kopma noktası (parça silinmez) */
export function breakTool(ed, at = false) {
  const title = at ? t('NOKTADAN KOPAR') : t('KOPAR');
  const TYPES = ['LINE', 'ARC', 'CIRCLE', 'LWPOLYLINE', 'POLYLINE2D', 'ELLIPSE', 'SPLINE', 'XLINE', 'RAY'];
  let tl;
  const second = (withFirst) => prompt(ed, tl, t('İkinci kopma noktasını belirtin'), {
    title, keywords: withFirst ? [KW.firstPoint] : [],
    // eğrinin üstüne tıklanınca Merkez yakalaması noktayı merkeze çeker; merkezden kopma yeri çıkmaz: imlecin gerçek yeri alınır
    onPoint: (q) => cut(ed.snap?.k === 'center' && ed.cursorScreen && dist(q, [ed.snap.x, ed.snap.y]) < 1e-9 ? ed.r.toWorld(...ed.cursorScreen) : q),
    onText: (s) => { if (s !== '@') return false; cut(null); return true; }, // "@": ilk nokta (tek noktadan kopar)
    onKeyword: () => prompt(ed, tl, t('İlk kopma noktasını belirtin'), { title, onPoint: (p) => { tl.pts = [p]; second(false); } }),
  });
  function cut(q) {
    const e = ed.doc.items.get(tl.id)?.e, p = tl.pts[0];
    if (!e) { ed.finishTool(); return; }
    const same = !q || dist(p, q) < 1e-9;
    const parts = same ? breakAt(e, p) : ['ELLIPSE', 'SPLINE'].includes(e.type) ? breakCurve(e, p, q) : breakEntity(e, p, q);
    clearSel(ed);
    if (!parts) { msg(ed, same && e.type === 'CIRCLE' ? t('Daire tek noktadan koparılamaz') : same && lengthOf(e)?.closed ? t('Tam elips ve kapalı spline tek noktadan koparılamaz') : t('Kopma yapılamadı'), true); ed.finishTool(); return; }
    ed.doc.commit(t('Kopar'), [{ id: tl.id, before: clone(e), after: null }, ...parts.map((x) => ({ id: newId(), before: null, after: x, splitFrom: tl.id }))]);
    ed.finishTool(t('Koparıldı → {length} parça', { length: parts.length }));
  }
  return promptTool(ed, {
    id: null, pts: [],
    base: () => tl.pts[0],
    cancel() { clearSel(ed); },
    start(tt) {
      tl = tt;
      prompt(ed, tl, t('Nesne seçin'), { title, inputKind: 'pick', onPoint: (p) => {
        const id = pickType(ed, p, TYPES);
        if (id == null) { msg(ed, t('Çizgi, yay, daire, polyline, elips ya da spline seçin')); return; }
        tl.id = id; showSel(ed, [id]);
        if (at) { prompt(ed, tl, t('Kopma noktasını belirtin'), { title, onPoint: (q) => { tl.pts = [q]; cut(null); } }); return; }
        tl.pts = [p]; second(true);
      } });
    },
  });
}

// ==================== JOIN ====================
export function joinTool(ed) {
  const title = t('BİRLEŞTİR');
  const ok = (it) => JOIN_TYPES.includes(it.e.type), CURVE = /^(ELLIPSE|SPLINE|POLYLINE3D)$/;
  let tl;
  /** groups: [{entity, used}] — used, ids dizinleri; hepsi tek geri alma adımı */
  function run(ids, groups) {
    if (!groups.length) { msg(ed, t('Uç uca gelen nesne bulunamadı'), true); ed.finishTool(); return; }
    const made = groups.map((g) => ({ id: newId(), before: null, after: g.entity })), used = groups.flatMap((g) => g.used.map((k) => ids[k])), left = ids.length - used.length;
    ed.doc.commit(t('Birleştir ({joined})', { joined: used.length }), [...used.map((id) => ({ id, before: clone(ed.doc.items.get(id).e), after: null })), ...made]);
    showSel(ed, made.map((c) => c.id));
    const type = groups[0].entity.type === 'LWPOLYLINE' ? 'POLYLINE' : groups[0].entity.type;
    ed.finishTool((groups.length > 1 ? tn('{n} nesne birleştirildi → {k} nesne', used.length, { k: groups.length }) : tn('{n} nesne {type} olarak birleştirildi', used.length, { type }))
      + (left ? ' — ' + t('{leftover} nesne zincire bağlanmadı ve yerinde bırakıldı', { leftover: left }) : ''));
  }
  const ents = (ids) => ids.map((id) => ed.doc.items.get(id).e), tol = () => Math.max(1e-6, ed.tol(1) * 1e-3);
  /** Tek kaynak: sonuç kaynağı içermeli. Birlikte seçilenler: seçim sırasından bağımsız, bağlanabilen her grup birleşir */
  const runSource = (ids) => { const E = ents(ids); run(ids, [(E.some((e) => CURVE.test(e.type)) ? joinCurves : joinSmart)(E, tol())].filter(Boolean)); };
  /** Önce spline / elips / 3B polyline içeren zincirler, kalanlar joinGroups */
  function runAll(ids) {
    const E = ents(ids), G = joinCurveGroups(E, tol()), used = new Set(G.flatMap((g) => g.used)), rest = E.map((_, i) => i).filter((i) => !used.has(i) && !CURVE.test(E[i].type));
    run(ids, [...G, ...joinGroups(rest.map((i) => E[i]), tol()).map((g) => ({ ...g, used: g.used.map((k) => rest[k]) }))]);
  }
  function more(src) {
    const e = ed.doc.items.get(src).e, arc = e.type === 'ARC', earc = e.type === 'ELLIPSE';
    askObjects(ed, tl, {
      title, text: arc ? t('Kaynağa birleştirilecek yayları seçin') : earc ? t('Kaynağa birleştirilecek elips yaylarını seçin') : t('Birleştirilecek nesneleri seçin'), filter: ok, preset: [src], keywords: arc || earc ? [KW.cLose] : [],
      onKeyword: () => { // Kapat: yay tam daire, elips yayı tam elips olur
        if (earc) { ed.doc.commit(t('Yayı kapat'), [{ id: src, before: clone(e), after: { ...clone(e), startAngle: 0, endAngle: Math.PI * 2 } }]); clearSel(ed); ed.finishTool(); return; }
        const { startAngle, endAngle, ...rest } = clone(e); void startAngle; void endAngle; delete rest.handle;
        ed.doc.commit(t('Yayı kapat'), [{ id: src, before: clone(e), after: { ...rest, type: 'CIRCLE' } }]); clearSel(ed); ed.finishTool();
      },
      onDone: (ids) => { const list = [src, ...ids.filter((id) => id !== src)]; if (list.length < 2) { msg(ed, t('Birleştirmek için en az iki açık nesne seçin (çizgi, yay, polyline, elips yayı, spline)'), true); ed.finishTool(); return; } runSource(list); },
    });
  }
  return promptTool(ed, {
    start(tt) {
      tl = tt;
      const pre = [...ed.sel].filter((id) => ok(ed.doc.items.get(id)));
      if (pre.length === 1) { more(pre[0]); return; }
      tl.pending = pre; prompt(ed, tl, t('Nesneleri seçin'), { title }); // editor.run → autoRun: istem beklemeden çalışır
    },
    /** Önceden seçili nesneler: istem yok, komut hemen çalışır */
    autoRun() { if (!tl.pending) return; if (tl.pending.length) runAll(tl.pending); else { msg(ed, t('Birleştirmek için en az iki açık nesne seçin (çizgi, yay, polyline, elips yayı, spline)'), true); ed.finishTool(); } },
  });
}

// ==================== LENGTHEN ====================
export function lengthenTool(ed) {
  const title = t('UZUNLUK DEĞİŞTİR');
  const st = (ed.app.lengthen ||= {}); // son değerler (oturum)
  for (const [k, v] of Object.entries({ mode: 'total', delta: 0, deltaA: 0, percent: 100, total: 1, totalA: 57 })) st[k] ??= v;
  const TYPES = ['LINE', 'ARC', 'LWPOLYLINE', 'POLYLINE2D', 'ELLIPSE', 'SPLINE'];
  const len = (e) => { const m = lengthOf(e); return m && m.angle == null ? { ...m, length: curveLength(e) ?? m.length } : m; };
  const hist = [];
  let tl;
  const ask = (text, opts) => prompt(ed, tl, text, { title, ...opts });
  const measure = () => ask(t('Ölçülecek nesneyi seçin'), {
    inputKind: 'pick',
    keywords: [KW.delta, KW.percent, KW.total, KW.dynamic], default: st.mode, onKeyword: option,
    onText: legacy,
    onPoint: (p) => {
      const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => !!lengthOf(it.e));
      if (id == null) { msg(ed, t('Çizgi, yay, elips yayı, spline ya da açık polyline seçin')); return; }
      const m = len(ed.doc.items.get(id).e);
      msg(ed, m.angle == null ? t('Geçerli uzunluk: {len}', { len: uL(ed, m.length) }) : unDeg(t('Geçerli uzunluk: {len}, kapsanan açı: {a}°', { len: uL(ed, m.length), a: uA(ed, m.angle) })));
      measure();
    },
  });
  /** Eski tek satır: DE5, P150, T2500 */
  function legacy(s) {
    const m = s.toUpperCase().match(/^(DE|P|T)\s*(-?[\d.,]+)$/);
    if (!m) return false;
    const v = parseVal(m[2]), k = { DE: 'delta', P: 'percent', T: 'total' }[m[1]];
    if (k !== 'delta' && !(v > 0)) { msg(ed, t('Değer sıfırdan büyük olmalı.'), true); return true; }
    st.mode = k; st[k] = v; change(k); return true;
  }
  function option(id) {
    st.mode = id;
    if (id === 'delta') ask(t('Fark uzunluğunu girin'), { ...distOpts(ed, tl, { title, default: st.delta, onValue: (v) => { st.delta = v; change('delta'); return true; } }), keywords: [KW.angle],
      onKeyword: () => ask(t('Fark açısını girin'), { inputKind: 'angle', angle: 'size', default: st.deltaA, onValue: (v) => { st.deltaA = v; change('deltaA'); return true; } }) });
    else if (id === 'percent') ask(t('Yüzde uzunluğu girin'), { inputKind: 'real', positive: true, default: st.percent, onValue: (v) => { st.percent = v; change('percent'); return true; } });
    else if (id === 'total') ask(t('Toplam uzunluğu belirtin'), { ...distOpts(ed, tl, { title, positive: true, default: st.total, onValue: (v) => { st.total = v; change('total'); return true; } }), keywords: [KW.angle],
      onKeyword: () => ask(t('Toplam açıyı belirtin'), { inputKind: 'angle', angle: 'size', positive: true, default: st.totalA, onValue: (v) => { st.totalA = v; change('totalA'); return true; } }) });
    else change('dynamic');
  }
  const after = (kind, e, p) => (kind === 'deltaA' ? lengthenArcAngle(e, 'delta', st.deltaA, p) : kind === 'totalA' ? lengthenArcAngle(e, 'total', st.totalA, p) : lengthenCurve(e, kind, st[kind], p));
  function change(kind) {
    tl.dyn = null; tl.kind = kind;
    ask(t('Değiştirilecek nesneyi seçin'), {
      inputKind: 'pick',
      keywords: [KW.undo], onEnter: () => ed.finishTool(),
      onKeyword: () => { undoLast(ed, hist, t('Geri al')); change(kind); },
      onPoint: (p) => {
        const id = pickType(ed, p, TYPES);
        if (id == null) { msg(ed, t('Çizgi, yay, elips yayı, spline ya da açık polyline seçin')); return; }
        const e = ed.doc.items.get(id).e;
        if (kind === 'dynamic') {
          tl.dyn = { id, p };
          ask(t('Yeni uç noktayı belirtin'), { onPoint: (q) => { write(id, e, lengthenTo(e, p, q)); change(kind); }, onEnter: () => change(kind) });
          return;
        }
        write(id, e, after(kind, e, p));
      },
    });
  }
  function write(id, before, after) {
    if (!after) {
      msg(ed, before.flag & 1 && /POLYLINE|SPLINE/.test(before.type) ? t('Kapalı nesnenin uzunluğu değiştirilemez') : before.type === 'SPLINE' ? t('Spline yalnız kısaltılabilir; bu uzunluk uygun değil') : /A$/.test(tl.kind) ? t('Açı yalnız yayda değiştirilir ve 0 ile 360 derece arasında kalmalıdır') : t('Bu uzunluk uygulanamaz: nesne tümden yok olur ya da yay tam turu aşar'), true);
      return;
    }
    ed.doc.commit(t('Uzunluk değiştir'), [{ id, before: clone(before), after }]); hist.push(markOp(ed.doc));
  }
  return promptTool(ed, {
    dyn: null, kind: null, start(tt) { tl = tt; measure(); },
    /** Dinamik: yeni uç; öteki kiplerde imlecin altındaki nesnenin sonucu */
    preview(ctx, r, c) {
      const id = tl.dyn ? tl.dyn.id : tl.kind && tl.kind !== 'dynamic' && c ? pickType(ed, c, TYPES) : null, e = id != null && ed.doc.items.get(id)?.e;
      const n = e && (tl.dyn ? lengthenTo(e, tl.dyn.p, c) : after(tl.kind, e, c));
      if (n) { previewEntity(ctx, r, ed, n); const L = len(n); if (L) drawLabel(ctx, r, c, fmt(L.length)); }
    },
  });
}

// ==================== ALIGN ====================
export function alignTool(ed) {
  const ids = [...ed.sel], title = t('HİZALA');
  let tl;
  const ask = (text, onPoint, opts = {}) => prompt(ed, tl, text, { title, onPoint: (p) => { tl.pts.push(p); onPoint(); }, ...opts });
  // Z'li (x,y,z) yazılan noktalar: 3B hizalama (src/xform3d.js); atlanan nesneler bildirilir
  // Z yazılmayan nokta: ilk hedef ilk kaynağın, ikinci noktalar kendi ilk noktalarının kotunda (TAŞI ve 3DMOVE ile aynı)
  const pts3 = () => { const z = []; return tl.pts.map((p, i) => [p[0], p[1], (z[i] = p.length > 2 && Number.isFinite(p[2]) ? p[2] : i ? z[i > 1 ? i - 2 : 0] : 0)]); };
  const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  function align3d(scale) {
    if (!tl.pts.some((p) => p[2])) return false;
    const [s1, d1, s2, d2] = pts3(), M = align3(s2 ? [s1, s2] : [s1], s2 ? [d1, d2] : [d1]);
    const r = transform3Command(ed.doc, scale ? t('Hizala (ölçekli)') : t('Hizala'), ids, scale ? mul3(scale3(d1, d3(d1, d2) / d3(s1, s2)), M) : M);
    if (!r.ok) { ed.finishTool(); msg(ed, t('{title}: değişiklik yok', { title }) + r.note, true); return true; }
    if (r.note) queueMicrotask(() => msg(ed, r.note.replace(/^ — /, '')));
    ed.selectionChanged();
    ed.finishTool(scale ? t('{n} nesne hizalandı ve ölçeklendi', { n: r.n }) : t('{n} nesne hizalandı', { n: r.n }));
    return true;
  }
  function apply(scale) {
    if (align3d(scale)) return;
    const [s1, d1, s2, d2] = tl.pts;
    ed.doc.transformIds(scale ? t('Hizala (ölçekli)') : t('Hizala'), ids, alignMatrix(s1, d1, s2, d2, scale), false);
    ed.selectionChanged();
    ed.finishTool(scale ? t('{n} nesne hizalandı ve ölçeklendi', { n: ids.length }) : t('{n} nesne hizalandı', { n: ids.length }));
  }
  const one = () => { if (tl.pts.length > 2) tl.pts.length = 2; if (align3d(false)) return; ed.doc.transformIds(t('Hizala'), ids, alignMatrix(tl.pts[0], tl.pts[1]), false); ed.selectionChanged(); ed.finishTool(t('Taşındı')); };
  const scale = () => prompt(ed, tl, t('Nesneler hizalama noktalarına göre ölçeklensin mi?'), { title, inputKind: 'keyword', keywords: [KW.yes, KW.no], default: 'no', onKeyword: (id) => apply(id === 'yes') });
  const steps = [
    () => ask(t('İlk kaynak noktayı belirtin'), steps[1]),
    () => ask(t('İlk hedef noktayı belirtin'), steps[2]),
    () => ask(t('İkinci kaynak noktayı belirtin'), steps[3], { onEnter: one }), // Enter: yalnız taşı
    () => ask(t('İkinci hedef noktayı belirtin'), () => {
      const [s1, d1, s2, d2] = pts3();
      if (d3(s1, s2) < 1e-12 || d3(d1, d2) < 1e-12) { msg(ed, t('Noktalar çakışık'), true); tl.pts.splice(2); steps[2](); return; }
      steps[4]();
    }),
    () => prompt(ed, tl, t('Üçüncü kaynak noktayı belirtin'), { title, defaultText: t('devam'), onEnter: scale, onPoint: () => msg(ed, t('Üçüncü nokta çifti yalnız 3B hizalamada kullanılır; 2B çizimde Enter ile devam edin'), true) }),
  ];
  return promptTool(ed, {
    pts: [],
    base: () => (tl.pts.length % 2 === 1 ? tl.pts.at(-1) : null),
    start(tt) { tl = tt; steps[0](); },
    preview(ctx, r, c) { for (let i = 0; i + 1 < tl.pts.length; i += 2) linePath(ctx, r, [tl.pts[i], tl.pts[i + 1]]); if (tl.pts.length % 2 === 1) linePath(ctx, r, [tl.pts.at(-1), c]); },
  });
}
