// Dosya uyumu avı: her varlık türünü, seyrek kullanılan özellikleriyle birlikte tek çizimde toplayan sentetik ekleme ve
// iki DXF'i tutamaçtan eşleyip grup grup karşılaştıran denetleyici. Tutamaçlar kaynağın en yükseğinin üstünden verilir.
import { recsOf, textOf, typ, g, hOf, ownOf, N } from './uyum3.mjs';

const SUB = new Set(['VERTEX', 'ATTRIB', 'SEQEND']);
/** Kaynağa bütün varlık türlerini ekler → {txt, H: ad → tutamaç} */
export function zengin(src, { ver = null } = {}) {
  const R = recsOf(src), H = {};
  let n = R.reduce((m, r) => Math.max(m, parseInt(hOf(r) || '0', 16) || 0), 0) + 0x200;
  const nh = () => (n++).toString(16).toUpperCase();
  if (ver) R[0][R[0].findIndex((p) => p[1].trim() === '$ACADVER') + 1][1] = ver;
  const find = (t, f = () => true) => R.find((r) => typ(r) === t && f(r));
  const secEnd = (s) => { const i = R.findIndex((r) => typ(r) === 'SECTION' && g(r, 2) === s); return R.findIndex((r, k) => k > i && typ(r) === 'ENDSEC'); };
  const tabEnd = (s) => { const i = R.findIndex((r) => typ(r) === 'TABLE' && g(r, 2) === s); return R.findIndex((r, k) => k > i && typ(r) === 'ENDTAB'); };
  const tab = (s) => N(g(find('TABLE', (r) => g(r, 2) === s), 5));
  const ms = hOf(find('BLOCK_RECORD', (r) => /^\*model_space$/i.test(g(r, 2)))), ents = [], blks = [], objs = [];
  const f = (v) => (Number.isInteger(v) ? v.toFixed(1) : String(v));
  const P = (c, x, y, z = 0) => [[c, f(x)], [c + 10, f(y)], [c + 20, f(z)]];
  const up = (x, y, z) => P(210, x, y, z);
  const mk = (t, own, body, com = []) => [[0, t], [5, nh()], [330, own], [100, 'AcDbEntity'], [8, '0'], ...com, ...body];
  const E = (name, t, body, com) => { const r = mk(t, ms, body, com); H[name] = hOf(r); ents.push(r); return r; };
  const xd = (r, s) => r.push([1001, 'YABANCI'], [1000, s]);
  const rec = (T, t, body) => { const r = [[0, t], [t === 'DIMSTYLE' ? 105 : 5, nh()], [330, tab(T)], [100, 'AcDbSymbolTableRecord'], ...body]; R.splice(tabEnd(T), 0, r); const h = R.find((q) => typ(q) === 'TABLE' && g(q, 2) === T), k = h.findIndex((p) => p[0] === 70); h[k][1] = String(+h[k][1] + 1); return hOf(r); };
  if (!find('APPID', (r) => g(r, 2) === 'YABANCI')) rec('APPID', 'APPID', [[100, 'AcDbRegAppTableRecord'], [2, 'YABANCI'], [70, '0']]);
  // tablolar: hiçbir nesnenin kullanmadığı çizgi tipi, yazı stili, katman, blok; adlı görünüm ve UCS
  H.ltBos = rec('LTYPE', 'LTYPE', [[100, 'AcDbLinetypeTableRecord'], [2, 'BOSTA_TIP'], [70, '0'], [3, 'Bosta __ _ __'], [72, '65'], [73, '2'], [40, '15.0'], [49, '10.0'], [74, '0'], [49, '-5.0'], [74, '0']]);
  H.stBos = rec('STYLE', 'STYLE', [[100, 'AcDbTextStyleTableRecord'], [2, 'BOSTA_YAZI'], [70, '0'], [40, '0.0'], [41, '0.8'], [50, '10.0'], [71, '0'], [42, '2.5'], [3, 'isocp.shx'], [4, '']]);
  H.laBos = rec('LAYER', 'LAYER', [[100, 'AcDbLayerTableRecord'], [2, 'BOSTA_KATMAN'], [70, '0'], [62, '5'], [6, 'Continuous'], [370, '35'], ...(g(find('LAYER'), 390) ? [[390, g(find('LAYER'), 390)]] : [])]);
  H.view = rec('VIEW', 'VIEW', [[100, 'AcDbViewTableRecord'], [2, 'PANO_ONU'], [70, '0'], [40, '50.0'], [10, '120.0'], [20, '40.0'], [41, '80.0'], [11, '0.0'], [21, '0.0'], [31, '1.0'], [12, '0.0'], [22, '0.0'], [32, '0.0'], [42, '50.0'], [43, '0.0'], [44, '0.0'], [50, '0.0'], [71, '0'], [281, '0'], [72, '0']]);
  H.ucs = rec('UCS', 'UCS', [[100, 'AcDbUCSTableRecord'], [2, 'SAHA'], [70, '0'], ...P(10, 100, 50), ...P(11, 0.8, 0.6), ...P(12, -0.6, 0.8), [79, '0'], [146, '0.0']]);
  const block = (name, list, flags = '0') => { const h = rec('BLOCK_RECORD', 'BLOCK_RECORD', [[100, 'AcDbBlockTableRecord'], [2, name], [340, '0']]); blks.push([[0, 'BLOCK'], [5, nh()], [330, h], [100, 'AcDbEntity'], [8, '0'], [100, 'AcDbBlockBegin'], [2, name], [70, flags], ...P(10, 1, 2), [3, name], [1, '']], ...list(h), [[0, 'ENDBLK'], [5, nh()], [330, h], [100, 'AcDbEntity'], [8, '0'], [100, 'AcDbBlockEnd']]); return h; };
  const line = (own, x) => mk('LINE', own, [[100, 'AcDbLine'], ...P(10, x, 0), ...P(11, x + 5, 10)]);
  H.blBos = block('BOSTA_BLOK', (h) => { const l = line(h, 0); H.blBosL = hOf(l); return [l]; });
  const attdef = (own, tag, extra = []) => mk('ATTDEF', own, [[100, 'AcDbText'], ...P(10, 0, 3), [40, '2.5'], [1, 'V0'], [50, '15.0'], [41, '0.9'], [100, 'AcDbAttributeDefinition'], [3, 'Soru?'], [2, tag], [70, '8'], [73, '12'], ...extra]);
  block('ETIKET', (h) => { const a = attdef(h, 'KOD'), l = line(h, 0); H.attdef = hOf(a); return [l, a]; }, '2');
  // doğrular / eğriler: kalınlık, eğik ve ters yönelim, görünmezlik, gerçek renk, saydamlık
  E('line', 'LINE', [[100, 'AcDbLine'], [39, '3.0'], ...P(10, 0, 0, 5), ...P(11, 10, 0, 7), ...up(0, 0.6, 0.8)], [[62, '30'], [420, '16744192'], [48, '2.5'], [370, '50'], [440, '33554559']]);
  E('gizli', 'LINE', [[100, 'AcDbLine'], ...P(10, 0, 5), ...P(11, 10, 5)], [[60, '1']]);
  E('daireE', 'CIRCLE', [[100, 'AcDbCircle'], ...P(10, 5, 6, 7), [40, '4.0'], ...up(1, 0, 0)]);
  E('daireT', 'CIRCLE', [[100, 'AcDbCircle'], ...P(10, -30, 6, 0), [40, '4.0'], ...up(0, 0, -1)]);
  E('yayE', 'ARC', [[100, 'AcDbCircle'], ...P(10, 5, 6, 7), [40, '4.0'], ...up(0, -1, 0), [100, 'AcDbArc'], [50, '30.0'], [51, '120.0']]);
  E('yayT', 'ARC', [[100, 'AcDbCircle'], ...P(10, -50, 6, 0), [40, '4.0'], ...up(0, 0, -1), [100, 'AcDbArc'], [50, '30.0'], [51, '120.0']]);
  E('elipsE', 'ELLIPSE', [[100, 'AcDbEllipse'], ...P(10, 70, 6, 3), ...P(11, 0, 8, 0), ...up(1, 0, 0), [40, '0.5'], [41, '0.0'], [42, '3.0']]);
  E('elipsT', 'ELLIPSE', [[100, 'AcDbEllipse'], ...P(10, 90, 6), ...P(11, 8, 0), ...up(0, 0, -1), [40, '0.5'], [41, '0.5'], [42, '3.0']]);
  E('lw', 'LWPOLYLINE', [[100, 'AcDbPolyline'], [90, '3'], [70, '129'], [38, '12.0'], [39, '4.0'], [10, '0.0'], [20, '20.0'], [40, '1.0'], [41, '2.0'], [42, '0.5'], [10, '10.0'], [20, '20.0'], [40, '0.0'], [41, '0.0'], [10, '10.0'], [20, '30.0'], [40, '0.0'], [41, '0.0'], ...up(0, 0, -1)]);
  E('lwE', 'LWPOLYLINE', [[100, 'AcDbPolyline'], [90, '2'], [70, '0'], [43, '0.0'], [38, '5.0'], [10, '0.0'], [20, '0.0'], [10, '10.0'], [20, '4.0'], ...up(0, -1, 0)]);
  const poly = (name, sub, flag, verts, head = [], vsub = 'AcDb2dVertex') => {
    const p = E(name, 'POLYLINE', [[100, sub], [66, '1'], ...P(10, 0, 0, head.z || 0), [70, String(flag)], ...(head.b || [])]);
    verts.forEach((v, i) => { const r = mk('VERTEX', hOf(p), [[100, 'AcDbVertex'], [100, vsub], ...P(10, ...v.p), ...(v.b || []), [70, String(v.f || 0)]]); if (v.x) xd(r, v.x); H[`${name}V${i}`] = hOf(r); ents.push(r); if (v.d) sozluk(r, v.d); });
    const s = mk('SEQEND', hOf(p), []); H[`${name}S`] = hOf(s); ents.push(s); return p;
  };
  const sozluk = (r, w) => { const d = nh(), x = nh(); r.splice(2, 0, [102, '{ACAD_XDICTIONARY'], [360, d], [102, '}']); objs.push([[0, 'DICTIONARY'], [5, d], [330, hOf(r)], [100, 'AcDbDictionary'], [280, '1'], [281, '1'], [3, 'VERI'], [360, x]], [[0, 'XRECORD'], [5, x], [330, d], [100, 'AcDbXrecord'], [280, '1'], [1, w]]); return d; };
  poly('pl3', 'AcDb3dPolyline', 8, [{ p: [0, 0, 1], f: 32, x: 'kose0' }, { p: [10, 0, 2], f: 32, d: 'kose sozlugu' }, { p: [10, 10, 3], f: 32 }], {}, 'AcDb3dPolylineVertex');
  poly('pl3s', 'AcDb3dPolyline', 12, [{ p: [0, 0, 0], f: 48 }, { p: [5, 9, 4], f: 48 }, { p: [10, 0, 0], f: 48 }, { p: [0, 0, 0], f: 40 }, { p: [2.5, 3.4, 1.5], f: 40 }, { p: [5, 4.5, 2], f: 40 }, { p: [7.5, 3.4, 1.5], f: 40 }, { p: [10, 0, 0], f: 40 }], { b: [[75, '5']] }, 'AcDb3dPolylineVertex');
  poly('pl2', 'AcDb2dPolyline', 128, [{ p: [0, 40, 6], b: [[42, '0.4']], x: 'kose2b' }, { p: [10, 40, 6] }, { p: [10, 50, 6] }], { z: 6, b: [[40, '0.5'], [41, '0.5']] });
  poly('pl2s', 'AcDb2dPolyline', 4, [{ p: [0, 60, 0], f: 16 }, { p: [5, 70, 0], f: 16 }, { p: [10, 60, 0], f: 16 }, { p: [0, 60, 0], f: 8 }, { p: [5, 65, 0], f: 8 }, { p: [10, 60, 0], f: 8 }], { b: [[75, '5']] });
  E('spl', 'SPLINE', [[100, 'AcDbSpline'], ...up(0, 0, 1), [70, '8'], [71, '3'], [72, '8'], [73, '4'], [74, '2'], [42, '0.0000001'], [43, '0.0000001'], [44, '0.0000000001'], ...P(12, 0, 1), ...P(13, 1, 0), ...[0, 0, 0, 0, 1, 1, 1, 1].map((k) => [40, f(k)]), ...P(10, 0, 80, 1), ...P(10, 0, 90, 2), ...P(10, 10, 90, 3), ...P(10, 20, 90, 4), ...P(11, 0, 80, 1), ...P(11, 20, 90, 4)]);
  E('nokta', 'POINT', [[100, 'AcDbPoint'], ...P(10, 3, 4, 5), [39, '2.0'], ...up(0, 1, 0), [50, '30.0']]);
  E('solid', 'SOLID', [[100, 'AcDbTrace'], ...P(10, 0, 0, 4), ...P(11, 5, 0, 4), ...P(12, 0, 5, 4), ...P(13, 5, 5, 4), [39, '2.0'], ...up(0, -1, 0)]);
  E('yuz', '3DFACE', [[100, 'AcDbFace'], ...P(10, 0, 0, 1), ...P(11, 5, 0, 2), ...P(12, 5, 5, 3), ...P(13, 0, 5, 4), [70, '5']]);
  E('xl', 'XLINE', [[100, 'AcDbXline'], ...P(10, 1, 2, 3), ...P(11, 0.6, 0.8, 0)]);
  E('ray', 'RAY', [[100, 'AcDbRay'], ...P(10, 1, 2, 3), ...P(11, 0, 0.6, 0.8)]);
  // yazılar
  E('yaziT', 'TEXT', [[100, 'AcDbText'], [39, '1.0'], ...P(10, 100, 0, 2), [40, '2.5'], [1, 'Ters %%c50 %%d'], [50, '20.0'], [41, '0.7'], [51, '12.0'], [71, '2'], [72, '1'], ...P(11, 110, 0, 2), ...up(0, 0, 1), [100, 'AcDbText'], [73, '2']]);
  E('yaziS', 'TEXT', [[100, 'AcDbText'], ...P(10, 100, 10), [40, '2.5'], [1, 'Sigdir'], [72, '5'], ...P(11, 130, 10), [100, 'AcDbText']]);
  E('yaziE', 'TEXT', [[100, 'AcDbText'], ...P(10, 1, 2, 3), [40, '2.5'], [1, 'Duvar'], ...up(0, -1, 0), [100, 'AcDbText']]);
  const uzun = 'Uzun metin '.repeat(60) + '\\PSon satir {\\C1;kirmizi} \\S1/2;';
  E('mt', 'MTEXT', [[100, 'AcDbMText'], ...P(10, 100, 20, 1), [40, '2.5'], [41, '50.0'], [46, '20.0'], [71, '5'], [72, '5'], ...(uzun.match(/[\s\S]{1,250}/g).map((s, i, a) => [i === a.length - 1 ? 1 : 3, s])), ...up(0, 0, 1), ...P(11, 0.8, 0.6), [73, '2'], [44, '1.5'], [90, '1'], [63, '2'], [45, '1.4'], [441, '0']]);
  E('mtE', 'MTEXT', [[100, 'AcDbMText'], ...P(10, 100, 40, 1), [40, '2.5'], [41, '50.0'], [71, '1'], [72, '1'], [1, 'Duvarda'], ...up(0, -1, 0), ...P(11, 1, 0, 0), [73, '1'], [44, '1.0']]);
  E('attdefM', 'ATTDEF', [[100, 'AcDbText'], ...P(10, 100, 60), [40, '2.5'], [1, 'V'], [71, '4'], [72, '2'], ...P(11, 120, 60), [100, 'AcDbAttributeDefinition'], [3, 'Soru'], [2, 'SERBEST'], [70, '13'], [73, '8'], [74, '1']]);
  // blok eklemeleri
  E('ins', 'INSERT', [[100, 'AcDbBlockReference'], [2, 'ETIKET'], ...P(10, 200, 0, 3), [41, '-2.0'], [42, '1.5'], [43, '1.5'], [50, '30.0'], ...up(0, 0, -1)]);
  E('insE', 'INSERT', [[100, 'AcDbBlockReference'], [2, 'ETIKET'], ...P(10, 20, 3, 4), ...up(0, -1, 0)]);
  E('mins', 'INSERT', [[100, 'AcDbMInsertBlock'], [2, 'ETIKET'], ...P(10, 200, 50), [70, '3'], [71, '2'], [44, '20.0'], [45, '15.0']]);
  { const i = E('insA', 'INSERT', [[100, 'AcDbBlockReference'], [66, '1'], [2, 'ETIKET'], ...P(10, 200, 100)]); const a = mk('ATTRIB', hOf(i), [[100, 'AcDbText'], ...P(10, 200, 103), [40, '2.5'], [1, 'K-1'], [50, '15.0'], [41, '0.9'], [71, '2'], [72, '1'], ...P(11, 205, 103), [100, 'AcDbAttribute'], [2, 'KOD'], [70, '9'], [73, '12'], [74, '2']], [[62, '1'], [60, '1']]); const s = mk('SEQEND', hOf(i), []); xd(s, 'son'); H.atr = hOf(a); H.insAS = hOf(s); ents.push(a, s); }
  // taramalar: ilişkili kenar sınırı (doğru, yay, elips, eğri), adacık, kot, çekirdek noktası, desen başlangıcı
  { const l = E('snr', 'LWPOLYLINE', [[100, 'AcDbPolyline'], [90, '4'], [70, '1'], [43, '0.0'], [10, '300.0'], [20, '0.0'], [10, '340.0'], [20, '0.0'], [10, '340.0'], [20, '30.0'], [10, '300.0'], [20, '30.0']]);
    const h = E('tarama', 'HATCH', [[100, 'AcDbHatch'], ...P(10, 0, 0, 5), ...up(0, 0, 1), [2, 'ANSI31'], [70, '0'], [71, '1'], [91, '2'],
      [92, '7'], [72, '0'], [73, '1'], [93, '4'], [10, '300.0'], [20, '0.0'], [10, '340.0'], [20, '0.0'], [10, '340.0'], [20, '30.0'], [10, '300.0'], [20, '30.0'], [97, '1'], [330, hOf(l)],
      [92, '16'], [93, '1'], [72, '2'], [10, '320.0'], [20, '15.0'], [40, '5.0'], [50, '0.0'], [51, '360.0'], [73, '1'], [97, '0'],
      [75, '1'], [76, '1'], [52, '15.0'], [41, '2.0'], [77, '0'], [78, '1'], [53, '60.0'], [43, '3.0'], [44, '4.0'], [45, '-5.4990659'], [46, '3.175'], [79, '0'], [98, '1'], [10, '305.0'], [20, '5.0']]);
    l.splice(2, 0, [102, '{ACAD_REACTORS'], [330, hOf(h)], [102, '}']); }
  E('taramaK', 'HATCH', [[100, 'AcDbHatch'], ...P(10, 0, 0, 0), ...up(0, 0, 1), [2, 'SOLID'], [70, '1'], [71, '0'], [91, '1'], [92, '1'], [93, '4'],
    [72, '1'], [10, '350.0'], [20, '0.0'], [11, '380.0'], [21, '0.0'],
    [72, '2'], [10, '380.0'], [20, '10.0'], [40, '10.0'], [50, '270.0'], [51, '450.0'], [73, '1'],
    [72, '3'], [10, '370.0'], [20, '20.0'], [11, '10.0'], [21, '0.0'], [40, '0.5'], [50, '0.0'], [51, '180.0'], [73, '1'],
    [72, '1'], [10, '360.0'], [20, '20.0'], [11, '350.0'], [21, '0.0'], [97, '0'], [75, '0'], [76, '1'], [98, '0']], [[62, '3']]);
  E('taramaT', 'HATCH', [[100, 'AcDbHatch'], ...P(10, 0, 0, 2), ...up(0, 0, -1), [2, 'SOLID'], [70, '1'], [71, '0'], [91, '1'], [92, '3'], [72, '1'], [73, '1'], [93, '2'], [10, '-400.0'], [20, '0.0'], [42, '1.0'], [10, '-390.0'], [20, '0.0'], [42, '1.0'], [97, '0'], [75, '0'], [76, '1'], [98, '0']]);
  R.splice(secEnd('OBJECTS'), 0, ...objs); R.splice(secEnd('ENTITIES'), 0, ...ents); R.splice(secEnd('BLOCKS'), 0, ...blks);
  const hs = R[0].findIndex((p) => p[1].trim() === '$HANDSEED'); R[0][hs + 1][1] = (n + 1).toString(16).toUpperCase();
  return { txt: textOf(R.flat()), H };
}

const DEF = { 6: 'BYLAYER', 39: 0, 38: 0, 48: 1, 60: 0, 62: 256, 370: -1, 210: 0, 220: 0, 230: 1, 50: 0, 51: 0, 41: 1, 42: 1, 43: 1, 71: 0, 72: 0, 73: 0, 74: 0, 70: 0, 280: 0, 7: 'STANDARD' };
const norm = (v) => { const s = String(v).trim(); return /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s) ? String(+(+s).toPrecision(9) || 0) : s.replace(/\\U\+([0-9A-F]{4})/gi, (_, x) => String.fromCharCode(parseInt(x, 16))); };
/** Kaydın içeriği: tutamaç, sahip, 102 grupları ve alt sınıf işaretleri dışındaki çiftler, koda göre (sıra korunur) */
export function icerik(r) {
  const m = new Map(); let q = false, x = false;
  for (const [c, v] of r.slice(1)) { if (c >= 1000) x = true; if (x) { (m.get('xd') || m.set('xd', []).get('xd')).push(norm(v)); continue; } if (c === 102) { q = v.trim() !== '}'; continue; } if (q || c === 100 || c === 5 || c === 105 || c === 330) continue; (m.get(c) || m.set(c, []).get(c)).push(norm(v)); }
  return m;
}
/** İki DXF'in varlıklarını tutamaçtan karşılaştırır → fark satırları. ek: ayrıca karşılaştırılacak tablo/nesne türleri; atla(tür, kod) */
export function fark(a, b, { atla = () => false } = {}) {
  const A = recsOf(a).filter((r) => (r.sec === 'ENTITIES' || r.sec === 'BLOCKS') && hOf(r) && !/^(BLOCK|ENDBLK)$/.test(typ(r)));
  const B = new Map(recsOf(b).filter((r) => (r.sec === 'ENTITIES' || r.sec === 'BLOCKS') && hOf(r)).map((r) => [hOf(r), r])), out = [];
  for (const r of A) {
    const h = hOf(r), t = typ(r), o = B.get(h);
    if (!o) { out.push(`${t} ${h}: yok`); continue; }
    if (typ(o) !== t) { out.push(`${t} ${h}: tür ${typ(o)}`); continue; }
    if (SUB.has(t) && ownOf(o) !== ownOf(r)) out.push(`${t} ${h}: sahip`);
    const x = icerik(r), y = icerik(o);
    for (const c of new Set([...x.keys(), ...y.keys()])) {
      if (atla(t, c)) continue;
      const d = c in DEF ? [norm(DEF[c])] : null, p = x.get(c) || d, q = y.get(c) || d, J = (z) => (z ? z.join('|').toUpperCase() : '-');
      if (J(p) !== J(q)) out.push(`${t} ${h} ${c}: ${J(p).slice(0, 90)} → ${J(q).slice(0, 90)}`);
    }
  }
  return out;
}
