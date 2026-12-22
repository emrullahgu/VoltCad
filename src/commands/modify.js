// Ü1.10 — Düzenleme komutları (AutoCAD istem sırası ve seçenekleri). Tablo: docs/features/komut-esligi.md
// FILLET, CHAMFER, MOVE, COPY, STRETCH, BREAK, JOIN, LENGTHEN, ALIGN (PEDIT: pedit.js)
import { t, tn } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { KW } from './kw.js';
import { gv, sv } from '../cmdvars.js';
import { linePath, previewEntity, previewPrims, drawLabel, lenLabel, fmt, newId, stretchEntity } from '../editor.js';
import { translate } from '../geometry.js';
import { transformEntity } from '../document.js';
import { freshIdentity } from '../dxfident.js';
import { filletCurves, filletLines, chamferLines, cornerPolyline, breakEntity } from '../modify.js';
import { lengthenEntity, alignMatrix } from '../modify2.js';
import { dist, filletParallel, chamferD2, nearestPiece, breakAt, breakCurve, joinSmart, joinGroups, lengthOf, lengthenArcAngle, lengthenDynamic } from '../cmdgeom.js';
import { D2R, msg, clearSel, showSel, distOpts, nonNeg, markOp, undoMark, undoLast, pickType, askObjects } from './util.js';

const clone = (o) => structuredClone(o);
const isPoly = (e) => e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D';
const parseVal = (s) => +String(s).trim().replace(',', '.');

// ==================== FILLET / CHAMFER (ortak akış) ====================
/**
 * @param {object} c {title(), cmdName, first(), kwFirst, kwSecond, onOption(id, back), legacy(s, back), types, polyArgs(), corner(e1,p1,e2,p2,shift), label()}
 */
function cornerTool(ed, c) {
  const hist = []; // bu komuttaki işlemler (Geri al)
  let tl;
  const pick1 = c.chamfer ? t('İlk çizgiyi seçin') : t('İlk nesneyi seçin');
  const pick2 = c.chamfer ? t('İkinci çizgiyi seçin ya da köşe uygulamak için Shift ile seçin') : t('İkinci nesneyi seçin ya da köşe uygulamak için Shift ile seçin');
  const first = () => {
    tl.first = null;
    prompt(ed, tl, pick1, {
      title: c.title(tl), inputKind: 'pick', keywords: c.kwFirst, onPoint: pickFirst, onText: (s) => c.legacy(s, first), onEnter: () => { clearSel(ed); ed.finishTool(); },
      onKeyword: (id) => {
        if (id === 'undo') { undoLast(ed, hist, t('Geri al')); first(); }
        else if (id === 'multiple') { tl.multiple = true; first(); }
        else if (id === 'polyline') prompt(ed, tl, t('2B polyline seçin'), { title: c.title(tl), inputKind: 'pick', onPoint: pickPoly, onEnter: first });
        else if (id === 'trim') trimMode(first);
        else c.onOption(id, first, tl);
      },
    });
  };
  const second = () => prompt(ed, tl, pick2, {
    title: c.title(tl), inputKind: 'pick', keywords: c.kwSecond, onPoint: pickSecond, onText: (s) => c.legacy(s, second), onKeyword: (id) => c.onOption(id, second, tl),
  });
  const trimMode = (back) => prompt(ed, tl, t('Kırpma modu seçeneğini girin'), {
    title: c.title(tl), or: false, inputKind: 'keyword', keywords: [KW.trim, KW.noTrim], default: gv(ed, 'TRIMMODE') === 0 ? 'notrim' : 'trim',
    onKeyword: (id) => { sv(ed, 'TRIMMODE', id === 'trim' ? 1 : 0); back(); },
  });
  const commit = (changes, label) => { ed.doc.commit(label, changes); hist.push(markOp(ed.doc)); clearSel(ed); if (tl.multiple) first(); else ed.finishTool(); };
  const fail = (m) => { msg(ed, m, true); clearSel(ed); first(); };
  function pickPoly(p) {
    const id = pickType(ed, p, ['LWPOLYLINE', 'POLYLINE2D']);
    if (id == null) { msg(ed, t('Polyline seçin')); return; }
    corners(id, null);
  }
  /** Polyline köşeleri: only null → tümü, sayı → yalnız o köşe */
  function corners(id, only, args = c.polyArgs()) {
    const e = ed.doc.items.get(id).e;
    const r = args && cornerPolyline(e, c.chamfer ? 'chamfer' : 'fillet', args[0], args[1], only);
    if (!r?.done) { msg(ed, r?.skipped ? t('{skipped} köşe için kenarlar çok kısa', { skipped: r.skipped }) : t('Uygun köşe yok (yalnız doğru–doğru köşeler)'), true); clearSel(ed); first(); return; }
    msg(ed, t('{done} köşe işlendi{v2}', { done: r.done, v2: r.skipped ? t(', {skipped} köşe kenar kısalığından atlandı', { skipped: r.skipped }) : '' }));
    commit([{ id, before: clone(e), after: r.e }], c.label());
  }
  function pickFirst(p) {
    const id = pickType(ed, p, c.types);
    if (id == null) { msg(ed, c.chamfer ? t('Çizgi veya polyline seçin') : t('Çizgi, yay, daire veya polyline seçin')); return; }
    tl.first = { id, p }; showSel(ed, [id]);
    second();
  }
  function pickSecond(p, ev) {
    const id = pickType(ed, p, c.types);
    if (id == null) { msg(ed, c.chamfer ? t('Çizgi veya polyline seçin') : t('Çizgi, yay, daire veya polyline seçin')); return; }
    const f = tl.first, e1 = ed.doc.items.get(f.id).e, e2 = ed.doc.items.get(id).e;
    if (id === f.id) {
      if (!isPoly(e1)) return;
      // aynı polylinein komşu iki parçası → aradaki köşe
      const a = nearestPiece(e1, f.p).i, b = nearestPiece(e1, p).i, n = e1.vertices.filter((q) => !(q.flag & 16)).length, closed = (e1.flag & 1) === 1;
      const at = b === a + 1 ? b : a === b + 1 ? a : closed && Math.abs(a - b) === n - 1 ? 0 : null;
      if (at == null) { fail(t('Polyline üzerinde komşu iki parça seçin')); return; }
      corners(id, at); return;
    }
    if (isPoly(e1) || isPoly(e2)) { fail(t('Polyline ile ayrı bir nesne arasında bu işlem desteklenmiyor (önce PEDIT Birleştir ya da PARÇALA)')); return; }
    const res = c.corner(e1, f.p, e2, p, !!ev?.shiftKey);
    if (res.error) { fail(res.error); return; }
    const ch = [];
    if (res.a) ch.push({ id: f.id, before: clone(e1), after: res.a });
    if (res.b) ch.push({ id, before: clone(e2), after: res.b });
    if (res.add) ch.push({ id: newId(), before: null, after: res.add });
    if (!ch.length) { fail(t('Değişiklik yok')); return; }
    commit(ch, c.label(!!ev?.shiftKey));
  }
  return promptTool(ed, { first: null, multiple: false, start(tt) { tl = tt; c.show(); first(); } });
}

export function filletTool(ed) {
  const R = () => gv(ed, 'FILLETRAD') || 0;
  const trim = () => gv(ed, 'TRIMMODE') !== 0;
  return cornerTool(ed, {
    chamfer: false, types: ['LINE', 'ARC', 'CIRCLE', 'LWPOLYLINE', 'POLYLINE2D'],
    kwFirst: [KW.undo, KW.polyline, KW.radius, KW.trim, KW.multiple], kwSecond: [KW.radius],
    title: (tl) => (tl.multiple ? t('YUVARLA (R={r}, çoklu)', { r: fmt(R()) }) : t('YUVARLA (R={r})', { r: fmt(R()) })),
    show: () => msg(ed, trim() ? t('Geçerli ayarlar: Mod = KIRP, Yarıçap = {r}', { r: fmt(R()) }) : t('Geçerli ayarlar: Mod = KIRPMA, Yarıçap = {r}', { r: fmt(R()) })),
    // eski "R5" kısayolu sürer
    legacy: (s, back) => { const m = s.match(/^[Rr]\s*([\d.,]+)$/), v = m ? parseVal(m[1]) : NaN; if (!(v >= 0)) return false; sv(ed, 'FILLETRAD', v); back(); return true; },
    onOption: (id, back, tl) => prompt(ed, tl, t('Yuvarlatma yarıçapını belirtin'), distOpts(ed, tl, { title: t('YUVARLA'), default: R(), onValue: nonNeg(ed, (v) => { sv(ed, 'FILLETRAD', v); back(); }) })),
    polyArgs: () => { if (R() > 0) return [R(), R()]; msg(ed, t('Önce yarıçap girin (R<değer>)'), true); return null; },
    label: (shift) => (R() && !shift ? `Yuvarla R=${R()}` : t('Köşe birleştir')),
    corner(e1, p1, e2, p2, shift) {
      const r = shift ? 0 : R(), tr = trim() || shift; // AutoCAD: Shift ile seçim keskin köşe (R=0) uygular
      if (e1.type === 'LINE' && e2.type === 'LINE') {
        const par = filletParallel(e1, p1, e2, p2, tr); // paralel çizgiler: yarım daire (yarıçaptan bağımsız)
        if (par) return { b: par.lines?.[1], add: par.arc };
        const res = filletLines(e1, p1, e2, p2, r);
        if (!res) return { error: t('Çizgiler paralel veya yarıçap çok büyük') };
        return { a: tr ? res.lines[0] : null, b: tr ? res.lines[1] : null, add: res.arc };
      }
      if (!(r > 0)) return { error: t('Yay/daire ile yuvarlatma için yarıçap girin (R<değer>)') };
      const res = filletCurves(e1, p1, e2, p2, r);
      if (!res) return { error: t('Bu yarıçapla teğet yay bulunamadı') };
      return { a: tr ? res.a : null, b: tr ? res.b : null, add: res.arc };
    },
  });
}

export function chamferTool(ed) {
  const g = (n) => gv(ed, n), trim = () => g('TRIMMODE') !== 0, byAngle = () => g('CHAMMODE') === 1;
  const cur = () => (byAngle() ? t('Uzunluk = {a}, Açı = {b}°', { a: fmt(g('CHAMFERC')), b: fmt(g('CHAMFERD')) }) : t('Mesafe1 = {a}, Mesafe2 = {b}', { a: fmt(g('CHAMFERA')), b: fmt(g('CHAMFERB')) }));
  /** Kapsanan iç açısı φ olan köşede ikinci mesafe */
  const d2At = (phi) => { const A = g('CHAMFERD') * D2R, th = Math.PI - A - phi; return th > 1e-9 ? (g('CHAMFERC') * Math.sin(A)) / Math.sin(th) : NaN; };
  const setD = (a, b) => { sv(ed, 'CHAMFERA', a); sv(ed, 'CHAMFERB', b); sv(ed, 'CHAMMODE', 0); };
  return cornerTool(ed, {
    chamfer: true, types: ['LINE', 'LWPOLYLINE', 'POLYLINE2D'],
    kwFirst: [KW.undo, KW.polyline, KW.distance, KW.angle, KW.trim, KW.chMethod, KW.multiple], kwSecond: [KW.distance, KW.angle, KW.chMethod],
    title: (tl) => (tl.multiple ? t('PAH ({v}, çoklu)', { v: cur() }) : t('PAH ({v})', { v: cur() })),
    show: () => msg(ed, trim() ? t('(KIRP modu) Geçerli pah {v}', { v: cur() }) : t('(KIRPMA modu) Geçerli pah {v}', { v: cur() })),
    // eski tek satır: "U5" / "U5/3"
    legacy: (s, back) => { const m = s.match(/^[UuDd]\s*([\d.,]+)(?:\s*[/;x*]\s*([\d.,]+))?$/); if (!m) return false; const a = parseVal(m[1]), b = m[2] ? parseVal(m[2]) : a; if (!(a >= 0 && b >= 0)) return false; setD(a, b); back(); return true; },
    onOption(id, back, tl) {
      const title = t('PAH');
      const dst = (text, def, set) => prompt(ed, tl, text, distOpts(ed, tl, { title, default: def, onValue: nonNeg(ed, set) }));
      if (id === 'distance') dst(t('İlk pah mesafesini belirtin'), g('CHAMFERA'), (a) => dst(t('İkinci pah mesafesini belirtin'), a, (b) => { setD(a, b); back(); }));
      else if (id === 'angle') dst(t('İlk çizgideki pah uzunluğunu belirtin'), g('CHAMFERC'), (a) => prompt(ed, tl, t('İlk çizgiden pah açısını belirtin'), {
        title, inputKind: 'angle', default: g('CHAMFERD'),
        onValue: (d) => { if (!(d >= 0 && d < 180)) { msg(ed, t('Açı 0 ile 180 derece arasında olmalı'), true); return true; } sv(ed, 'CHAMFERC', a); sv(ed, 'CHAMFERD', d); sv(ed, 'CHAMMODE', 1); back(); return true; },
      }));
      else prompt(ed, tl, t('Pah yöntemini girin'), { title, or: false, inputKind: 'keyword', keywords: [KW.distance, KW.angle], default: byAngle() ? 'angle' : 'distance', onKeyword: (k) => { sv(ed, 'CHAMMODE', k === 'angle' ? 1 : 0); back(); } });
    },
    polyArgs() {
      const a = byAngle() ? g('CHAMFERC') : g('CHAMFERA'), b = byAngle() ? d2At : g('CHAMFERB');
      if (a > 0 || (!byAngle() && b > 0)) return [Math.max(a, 1e-12), b];
      msg(ed, t('Önce pah mesafesi girin (Mesafe seçeneği)'), true); return null;
    },
    label: (shift) => (shift ? t('Köşe birleştir') : `Pah (${cur()})`),
    corner(e1, p1, e2, p2, shift) {
      const tr = trim() || shift;
      let d1 = 0, d2 = 0;
      if (!shift && byAngle()) { d1 = g('CHAMFERC'); d2 = chamferD2(e1, p1, e2, p2, d1, g('CHAMFERD')); if (d2 == null) return { error: t('Bu uzunluk ve açıyla pah yapılamaz') }; }
      else if (!shift) { d1 = g('CHAMFERA'); d2 = g('CHAMFERB'); }
      const res = chamferLines(e1, p1, e2, p2, d1, d2);
      if (!res) return { error: t('Çizgiler paralel veya mesafe çizgiden uzun') };
      return { a: tr ? res.lines[0] : null, b: tr ? res.lines[1] : null, add: res.bevel };
    },
  });
}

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
  const single = () => copy && gv(ed, 'COPYMODE') === 1;
  // u: UCS'teki yer değiştirme vektörü (AutoCAD gibi geçerli UCS'te yorumlanır; lastDisp de UCS'te saklanır)
  // end: kopyadan sonra komut biter (Yer değiştirme ve "ilk noktayı yer değiştirme olarak kullan")
  function applyU(u, end = false) { ed.app.lastDisp = [u[0], u[1]]; const [dx, dy] = ed.rotU(u); apply([translate(dx, dy)], end); }
  /** WCS noktası → UCS vektörü (orijine göre konum) */
  const vecU = (p) => ed.toU(p);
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
      title: name, keywords: copy ? [KW.displacement, KW.mode] : [KW.displacement], default: 'displacement',
      onPoint: (p) => { tl.pts = [p]; second(true); },
      onKeyword: (id) => {
        if (id === 'mode') {
          prompt(ed, tl, t('Kopyalama modu seçeneğini girin'), {
            title: name, keywords: [KW.single, KW.multiple], or: false, inputKind: 'keyword', default: single() ? 'single' : 'multiple',
            onKeyword: (m) => { sv(ed, 'COPYMODE', m === 'single' ? 1 : 0); base(); },
          });
          return;
        }
        const d = ed.app.lastDisp || [0, 0];
        prompt(ed, tl, t('Yer değiştirmeyi belirtin'), {
          title: name, defaultText: `${fmt(d[0])}; ${fmt(d[1])}`,
          onPoint: (p) => applyU(vecU(p), true), // yazılan "dx,dy" ya da tıklanan noktanın UCS koordinatları yer değiştirmedir (AutoCAD)
          onEnter: () => applyU(d, true),
        });
      },
    });
  };
  function second(firstTime) {
    const opts = { title: name, onPoint: (p) => { const a = ed.toU(tl.pts[0]), b = ed.toU(p); applyU([b[0] - a[0], b[1] - a[1]]); } };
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
        second(hist.length === 0);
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
function copyMany(doc, label, ids, mats) {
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
  let tl, ids = [];
  const winOf = new Map(); // nesne → kendisini seçen (son) kesişen pencere
  const preset = [...ed.sel], cw = ed.crossingOfSelection(), presetWin = cw ? [cw] : [];
  const move = (e, id, dx, dy) => {
    stretchEntity(e, winOf.get(id) || [-Infinity, -Infinity, Infinity, Infinity], dx, dy);
  };
  function apply(dx, dy) {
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
  const got = (list, w) => { if (!list.length) { ed.finishTool(); return; } ids = list; for (const b of w) for (const id of ed.boxSelect(b, true)) winOf.set(id, b); tl.base = () => tl.pts[0]; tl.preview = preview; base(); };
  function preview(ctx, r, c) {
    if (!tl.pts.length) return;
    linePath(ctx, r, [tl.pts[0], c]);
    for (const id of ids.slice(0, 500)) { const e = clone(ed.doc.items.get(id).e); move(e, id, c[0] - tl.pts[0][0], c[1] - tl.pts[0][1]); previewEntity(ctx, r, ed, e); }
  }
  return promptTool(ed, {
    pts: [], base: () => null, preview() {},
    start(tt) {
      tl = tt;
      if (preset.length) { got(preset, presetWin); return; }
      msg(ed, t('Esnetilecek nesneleri kesişen pencereyle (sağdan sola) seçin'));
      askObjects(ed, tl, { title, onDone: got });
    },
  });
}

// ==================== BREAK ====================
export function breakTool(ed) {
  const title = t('KOPAR');
  const TYPES = ['LINE', 'ARC', 'CIRCLE', 'LWPOLYLINE', 'POLYLINE2D', 'ELLIPSE', 'SPLINE'];
  let tl;
  const second = (withFirst) => prompt(ed, tl, t('İkinci kopma noktasını belirtin'), {
    title, keywords: withFirst ? [KW.firstPoint] : [],
    onPoint: (q) => cut(q),
    onText: (s) => { if (s !== '@') return false; cut(null); return true; }, // "@": ilk nokta (tek noktadan kopar)
    onKeyword: () => prompt(ed, tl, t('İlk kopma noktasını belirtin'), { title, onPoint: (p) => { tl.pts = [p]; second(false); } }),
  });
  function cut(q) {
    const e = ed.doc.items.get(tl.id)?.e, p = tl.pts[0];
    if (!e) { ed.finishTool(); return; }
    const same = !q || dist(p, q) < 1e-9;
    const parts = same ? breakAt(e, p) : ['ELLIPSE', 'SPLINE'].includes(e.type) ? breakCurve(e, p, q) : breakEntity(e, p, q);
    clearSel(ed);
    if (!parts) { msg(ed, same && e.type === 'CIRCLE' ? t('Daire tek noktadan koparılamaz') : t('Kopma yapılamadı'), true); ed.finishTool(); return; }
    ed.doc.commit(t('Kopar'), [{ id: tl.id, before: clone(e), after: null }, ...parts.map((x) => ({ id: newId(), before: null, after: x }))]);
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
        tl.id = id; tl.pts = [p]; showSel(ed, [id]); second(true);
      } });
    },
  });
}

// ==================== JOIN ====================
export function joinTool(ed) {
  const title = t('BİRLEŞTİR');
  const TYPES = ['LINE', 'ARC', 'LWPOLYLINE', 'POLYLINE2D'];
  const ok = (it) => TYPES.includes(it.e.type);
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
  const runSource = (ids) => run(ids, [joinSmart(ents(ids), tol())].filter(Boolean));
  const runAll = (ids) => run(ids, joinGroups(ents(ids), tol()));
  function more(src) {
    const e = ed.doc.items.get(src).e, arc = e.type === 'ARC';
    askObjects(ed, tl, {
      title, text: arc ? t('Kaynağa birleştirilecek yayları seçin') : t('Birleştirilecek nesneleri seçin'), filter: ok, preset: [src], keywords: arc ? [KW.cLose] : [],
      onKeyword: () => { // Kapat: yay tam daire olur
        const { startAngle, endAngle, ...rest } = clone(e); void startAngle; void endAngle; delete rest.handle;
        ed.doc.commit(t('Yayı kapat'), [{ id: src, before: clone(e), after: { ...rest, type: 'CIRCLE' } }]); clearSel(ed); ed.finishTool();
      },
      onDone: (ids) => { const list = [src, ...ids.filter((id) => id !== src)]; if (list.length < 2) { msg(ed, t('Birleştirmek için en az iki çizgi/yay/polyline seçin'), true); ed.finishTool(); return; } runSource(list); },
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
    autoRun() { if (!tl.pending) return; if (tl.pending.length) runAll(tl.pending); else { msg(ed, t('Birleştirmek için en az iki çizgi/yay/polyline seçin'), true); ed.finishTool(); } },
  });
}

// ==================== LENGTHEN ====================
export function lengthenTool(ed) {
  const title = t('UZUNLUK DEĞİŞTİR');
  const st = (ed.app.lengthen ||= {}); // son değerler (oturum)
  for (const [k, v] of Object.entries({ mode: 'total', delta: 0, deltaA: 0, percent: 100, total: 1, totalA: 57 })) st[k] ??= v;
  const TYPES = ['LINE', 'ARC', 'LWPOLYLINE', 'POLYLINE2D'];
  const hist = [];
  let tl;
  const ask = (text, opts) => prompt(ed, tl, text, { title, ...opts });
  const measure = () => ask(t('Ölçülecek nesneyi seçin'), {
    inputKind: 'pick',
    keywords: [KW.delta, KW.percent, KW.total, KW.dynamic], default: st.mode, onKeyword: option,
    onText: legacy,
    onPoint: (p) => {
      const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => !!lengthOf(it.e));
      if (id == null) { msg(ed, t('LINE, ARC veya açık polyline seçin')); return; }
      const m = lengthOf(ed.doc.items.get(id).e);
      msg(ed, m.angle == null ? t('Geçerli uzunluk: {len}', { len: fmt(m.length, 4) }) : t('Geçerli uzunluk: {len}, kapsanan açı: {a}°', { len: fmt(m.length, 4), a: fmt(m.angle, 4) }));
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
      onKeyword: () => ask(t('Fark açısını girin'), { inputKind: 'angle', default: st.deltaA, onValue: (v) => { st.deltaA = v; change('deltaA'); return true; } }) });
    else if (id === 'percent') ask(t('Yüzde uzunluğu girin'), { inputKind: 'real', positive: true, default: st.percent, onValue: (v) => { st.percent = v; change('percent'); return true; } });
    else if (id === 'total') ask(t('Toplam uzunluğu belirtin'), { ...distOpts(ed, tl, { title, positive: true, default: st.total, onValue: (v) => { st.total = v; change('total'); return true; } }), keywords: [KW.angle],
      onKeyword: () => ask(t('Toplam açıyı belirtin'), { inputKind: 'angle', positive: true, default: st.totalA, onValue: (v) => { st.totalA = v; change('totalA'); return true; } }) });
    else change('dynamic');
  }
  function change(kind) {
    tl.dyn = null;
    ask(t('Değiştirilecek nesneyi seçin'), {
      inputKind: 'pick',
      keywords: [KW.undo], onEnter: () => ed.finishTool(),
      onKeyword: () => { undoLast(ed, hist, t('Geri al')); change(kind); },
      onPoint: (p) => {
        const id = pickType(ed, p, TYPES);
        if (id == null) { msg(ed, t('LINE, ARC veya açık polyline seçin')); return; }
        const e = ed.doc.items.get(id).e;
        if (kind === 'dynamic') {
          tl.dyn = { id, p };
          ask(t('Yeni uç noktayı belirtin'), { onPoint: (q) => { write(id, e, lengthenDynamic(e, p, q)); change(kind); }, onEnter: () => change(kind) });
          return;
        }
        write(id, e, kind === 'deltaA' ? lengthenArcAngle(e, 'delta', st.deltaA, p) : kind === 'totalA' ? lengthenArcAngle(e, 'total', st.totalA, p)
          : lengthenEntity(e, { delta: 'DE', percent: 'P', total: 'T' }[kind], st[kind], p[0], p[1]));
      },
    });
  }
  function write(id, before, after) {
    if (!after) { msg(ed, t('Bu nesne/uç için uzunluk değiştirilemez (yay uç parça veya geçersiz uzunluk)'), true); return; }
    ed.doc.commit(t('Uzunluk değiştir'), [{ id, before: clone(before), after }]); hist.push(markOp(ed.doc));
  }
  return promptTool(ed, {
    dyn: null, start(tt) { tl = tt; measure(); },
    preview(ctx, r, c) { const e = tl.dyn && ed.doc.items.get(tl.dyn.id)?.e, n = e && lengthenDynamic(e, tl.dyn.p, c); if (n) { previewEntity(ctx, r, ed, n); drawLabel(ctx, r, c, fmt(lengthOf(n).length)); } },
  });
}

// ==================== ALIGN ====================
export function alignTool(ed) {
  const ids = [...ed.sel], title = t('HİZALA');
  let tl;
  const ask = (text, onPoint, opts = {}) => prompt(ed, tl, text, { title, onPoint: (p) => { tl.pts.push(p); onPoint(); }, ...opts });
  function apply(scale) {
    const [s1, d1, s2, d2] = tl.pts;
    ed.doc.transformIds(scale ? t('Hizala (ölçekli)') : t('Hizala'), ids, alignMatrix(s1, d1, s2, d2, scale), false);
    ed.selectionChanged();
    ed.finishTool(scale ? t('{n} nesne hizalandı ve ölçeklendi', { n: ids.length }) : t('{n} nesne hizalandı', { n: ids.length }));
  }
  const one = () => { ed.doc.transformIds(t('Hizala'), ids, alignMatrix(tl.pts[0], tl.pts[1]), false); ed.selectionChanged(); ed.finishTool(t('Taşındı')); };
  const scale = () => prompt(ed, tl, t('Nesneler hizalama noktalarına göre ölçeklensin mi?'), { title, inputKind: 'keyword', keywords: [KW.yes, KW.no], default: 'no', onKeyword: (id) => apply(id === 'yes') });
  const steps = [
    () => ask(t('İlk kaynak noktayı belirtin'), steps[1]),
    () => ask(t('İlk hedef noktayı belirtin'), steps[2]),
    () => ask(t('İkinci kaynak noktayı belirtin'), steps[3], { onEnter: one }), // Enter: yalnız taşı
    () => ask(t('İkinci hedef noktayı belirtin'), () => {
      if (dist(tl.pts[0], tl.pts[2]) < 1e-12 || dist(tl.pts[1], tl.pts[3]) < 1e-12) { msg(ed, t('Noktalar çakışık'), true); tl.pts.splice(2); steps[2](); return; }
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
