// Klasik AutoCAD komut satırı sürümleri: -ARRAY, SOLID, MREDO, OOPS; nesne seçin istemlerinde L (Son)
import { registerCommand, registerTool, registerAction, registerInit } from '../ext-api.js';
import { oops } from '../oops.js';
import { prompt, promptTool } from '../prompt.js';
import { askObjects, distOpts, clearSel, ucsA } from '../commands/util.js';
import { unionBox } from '../commands/array.js';
import { rectParams, createRectArray, createPathArray, MAX_ARRAY_ENTITIES } from '../arrays.js';
import { rotate, translate } from '../geometry.js';
import { savePrevious, lastId } from '../selectobj.js';
import { newId } from '../editor.js';
import { t, tn } from '../i18n.js';

// ------------------------------------------------------------------ -ARRAY (ayrı kopyalar)
/** Döndürülmeyen polar dizide nesnenin baz noktası (AutoCAD): merkez, ilk köşe / başlangıç, ekleme noktası; bilinmeyen türde null */
function refPoint(e) {
  const p = e?.center || (e?.type === 'TEXT' && (e.halign || e.valign) && ![3, 5].includes(e.halign) ? e.endPoint : null) || e?.insertionPoint || e?.startPoint || e?.vertices?.[0] || e?.firstPoint || e?.fitPoints?.[0] || e?.controlPoints?.[0];
  const ocs = ['CIRCLE', 'ARC', 'INSERT', 'TEXT', 'LWPOLYLINE'].includes(e?.type) && e.extrusionDirection?.z < -0.5;
  return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? [ocs ? -p.x : p.x, p.y] : null;
}
registerCommand(['-ARRAY', '-DIZI'], 'arraycl');
registerTool('arraycl', (ed) => {
  const title = t('DİZİ'), doc = ed.doc;
  let ids = [...ed.sel], tl;
  const ask = (text, o) => prompt(ed, tl, text, { title, ...o });
  const end = (r) => { if (r.error) { ed.app.message(r.error, true); ed.finishTool(); return; } savePrevious(ed, ids); clearSel(ed); ed.finishTool(tn('Dizi: {n} yeni nesne', r.ids.length)); };
  const count = (text, next) => ask(text, { inputKind: 'int', positive: true, default: 1, onValue: (n) => { next(n); return true; } });
  const nonZero = (next, retry) => (v) => { if (v) next(v); else { ed.app.message(t('Aralık sıfır olamaz'), true); retry(); } return true; };
  const rect = () => count(t('Satır sayısını girin'), (rows) => count(t('Sütun sayısını girin'), (cols) => {
    if (rows * cols < 2) { ed.app.message(t('Tek öğeli dizi, yapılacak bir şey yok'), true); rect(); return; }
    const make = (rs, cs) => end(createRectArray(doc, ids, rectParams({ rows, cols, rowSpacing: rs, colSpacing: cs, angle: ucsA(ed) }), { newId }));
    const colD = (rs) => (cols < 2 ? make(rs, 0) : ask(t('Sütunlar arasındaki mesafeyi belirtin'), distOpts(ed, tl, { title, onValue: nonZero((v) => make(rs, v), () => colD(rs)) })));
    if (rows < 2) { colD(0); return; }
    const rowD = () => ask(cols < 2 ? t('Satırlar arasındaki mesafeyi belirtin') : t('Satırlar arasındaki mesafeyi ya da birim hücreyi belirtin'), { ...distOpts(ed, tl, { title, onValue: nonZero(colD, rowD) }), // tek sütun: iki nokta satır aralığıdır; birim hücre yalnız çok sütunda
      ...(cols < 2 ? {} : { onPoint: (a) => { tl.from = a; ask(t('Karşı köşeyi belirtin'), { onPoint: (b) => { tl.from = null; const u = ed.toU(a), v = ed.toU(b); if (u[0] === v[0] || u[1] === v[1]) { ed.app.message(t('Aralık sıfır olamaz'), true); rowD(); } else make(v[1] - u[1], v[0] - u[0]); } }); } }) });
    rowD();
  }));
  const polar = () => {
    let base = null;
    const tooMany = (n) => { if (n * ids.length <= MAX_ARRAY_ENTITIES) return false; ed.app.message(t('Dizi çok büyük'), true); return true; }; // öğeler kurulmadan denetlenir
    const center = () => ask(t('Dizinin merkez noktasını belirtin'), { keywords: [{ key: 'Base', tr: 'Baz noktası', id: 'base' }], onKeyword: () => ask(t('Baz noktasını belirtin'), { onPoint: (p) => { base = p; center(); } }), onPoint: items });
    const items = (c) => { tl.from = c; ask(t('Dizideki öğe sayısını girin'), { inputKind: 'int', positive: true, onEnter: () => { fill(c, null); return true; }, onValue: (n) => { if (n < 2) { ed.app.message(t('Tek öğeli dizi, yapılacak bir şey yok'), true); items(c); } else if (tooMany(n)) items(c); else fill(c, n); return true; } }); }; // Enter: sayı yerine aralarındaki açı
    const fill = (c, n) => ask(t('Doldurulacak açıyı belirtin (+: saat yönünün tersi, -: saat yönü)'), { inputKind: 'real', default: 360, onValue: (deg) => {
      const f = Math.max(-360, Math.min(360, deg));
      if (!deg && n == null) { ed.app.message(t('Açı sıfır olamaz'), true); fill(c, n); } else if (!deg || n == null) between(c, n, f); else turn(c, n, (f * Math.PI) / 180 / (Math.abs(f) === 360 ? n : n - 1));
      return true;
    } });
    // öğe sayısı verilmedi: doldurulan açıya sığdığı kadar; doldurma açısı 0: sayı × aralarındaki açı (AutoCAD)
    const between = (c, n, f) => ask(t('Öğeler arasındaki açıyı belirtin'), { inputKind: 'real', onValue: (a) => {
      const k = n ?? (Math.abs(f) === 360 ? Math.floor(360 / Math.abs(a) + 1e-9) : Math.floor(Math.abs(f / a) + 1e-9) + 1);
      if (!a || !Number.isFinite(k)) { ed.app.message(t('Açı sıfır olamaz'), true); between(c, n, f); } else if (k < 2) { ed.app.message(t('Tek öğeli dizi, yapılacak bir şey yok'), true); between(c, n, f); } else if (tooMany(k)) between(c, n, f); else turn(c, k, ((n == null ? Math.abs(a) * Math.sign(f) : a) * Math.PI) / 180);
      return true;
    } });
    const turn = (c, n, step) => ask(t('Dizilen nesneler döndürülsün mü?'), { inputKind: 'keyword', keywords: [{ key: 'Yes', tr: 'Evet', id: 'yes' }, { key: 'No', tr: 'Hayır', id: 'no' }], default: 'yes', onKeyword: (k) => {
      const bb = unionBox(doc, ids), b = base || refPoint(doc.items.get(ids.at(-1))?.e) || (bb ? [(bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2] : c);
      end(createPathArray(doc, ids, { items: Array.from({ length: n }, (_, i) => {
        const s = Math.sin(step * i), q = Math.cos(step * i), x = b[0] - c[0], y = b[1] - c[1];
        return { m: !i ? translate(0, 0) : k === 'yes' ? rotate(step * i, c[0], c[1]) : translate(q * x - s * y - x, s * x + q * y - y) };
      }) }, { newId, label: t('Polar dizi ({n} öğe)', { n }) }));
    } });
    center();
  };
  const type = () => ask(t('Dizi türünü girin'), { or: false, inputKind: 'keyword', keywords: [{ key: 'Rectangular', tr: 'Dikdörtgen', id: 'r' }, { key: 'Polar', tr: 'Polar', id: 'p' }], default: 'r', onKeyword: (k) => (k === 'r' ? rect() : polar()) });
  return promptTool(ed, { from: null, base: () => tl?.from, start(x) { tl = x; if (ids.length) type(); else askObjects(ed, tl, { title, onDone: (l) => { ids = l; if (l.length) type(); else ed.finishTool(); } }); } });
});

// ------------------------------------------------------------------ SOLID (2B dolu üçgen / dörtgen; 3. ve 4. nokta çapraz sırada)
registerCommand(['SOLID', '2DSOLID', 'DOLUYUZEY'], 'solid2d');
registerTool('solid2d', (ed) => promptTool(ed, { base: null, start(tl) {
  const title = t('DOLU YÜZEY'), ask = (text, o) => prompt(ed, tl, text, { title, ...o });
  const pt = ([x, y]) => ({ x, y, z: 0 });
  const add = (a, b, c, d) => ed.doc.addEntities(title, [{ type: 'SOLID', ...ed.newEntityProps(), corner1: pt(a), corner2: pt(b), corner3: pt(c), corner4: pt(d), thickness: 0 }]);
  const third = (a, b) => ask(t('Üçüncü noktayı belirtin'), { onEnter: () => { ed.finishTool(); return true; }, onPoint: (c) => ask(t('Dördüncü noktayı belirtin'), { defaultText: t('çıkış'), onEnter: () => { add(a, b, c, c); ed.finishTool(); return true; }, onPoint: (d) => { add(a, b, c, d); third(c, d); } }) });
  const first = () => ask(t('İlk noktayı belirtin'), { onEnter: () => { ed.finishTool(); return true; }, onPoint: (a) => ask(t('İkinci noktayı belirtin'), { onPoint: (b) => third(a, b) }) });
  first();
} }));

// ------------------------------------------------------------------ MREDO
registerCommand(['MREDO', 'COKLUYINELE'], 'mredo');
registerTool('mredo', (ed) => promptTool(ed, { start(tl) {
  const run = (n) => { let k = 0; ed.finishTool(); while (k < n && ed.doc.redoStack.length && ed.doc.redo()) k++; ed.app.message(k ? tn('{n} işlem yinelendi', k) : t('Yinelenecek işlem yok')); };
  prompt(ed, tl, t('İşlem sayısını girin'), { title: 'MREDO', inputKind: 'int', positive: true, keywords: [{ key: 'All', tr: 'Tümü', id: 'all' }, { key: 'Last', tr: 'Son', id: 'last' }], onKeyword: (id) => run(id === 'all' ? Infinity : 1), onValue: (n) => { run(n); return true; }, onEnter: () => { ed.finishTool(); return true; } });
} }));

// ------------------------------------------------------------------ OOPS
registerCommand(['OOPS', 'SILINENIGETIR'], 'oops');
registerAction('oops', (ed) => { const n = oops(ed.doc, 'OOPS'); ed.app.message(n ? tn('{n} silinen nesne geri geldi', n) : t('Geri getirilecek silinmiş nesne yok'), !n); });

// ------------------------------------------------------------------ "nesne seçin" istemlerinde L / SON: son çizilen nesne (entsel)
/** Nesnenin üzerindeki temsilci nokta: ilk parçanın ortası */
function pointOn(it) {
  const p = it.prims?.find((x) => x.t === 'pl' && x.pts.length >= 2);
  if (p) return p.pts.length > 2 ? [(p.pts[0] + p.pts[2]) / 2, (p.pts[1] + p.pts[3]) / 2] : [p.pts[0], p.pts[1]];
  const f = it.prims?.find((x) => x.t === 'fill'); if (f) return [f.rings[0][0], f.rings[0][1]];
  return it.bbox ? [(it.bbox[0] + it.bbox[2]) / 2, (it.bbox[1] + it.bbox[3]) / 2] : [0, 0];
}
registerInit((host) => {
  const ed = host.editor; if (!ed) return;
  /** prompt.js: pick isteminde L yazıldı. Bu tek seçim boyunca isabet yalnız son nesnedir */
  ed.pickLast = (give) => {
    const id = lastId(ed.doc), it = id == null ? null : ed.doc.items.get(id);
    if (!it) { ed.app.message(t('Çizimde seçilebilecek nesne yok.'), true); return; }
    const own = Object.hasOwn(ed, 'hitCandidates') ? ed.hitCandidates : null;
    ed.hitCandidates = (x, y, tol, filter) => (!filter || filter(it) ? [{ id, d: 0 }] : []);
    try { give(pointOn(it)); } finally { if (own) ed.hitCandidates = own; else delete ed.hitCandidates; }
  };
});
