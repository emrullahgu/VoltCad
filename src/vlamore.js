// Visual LISP — vlaapp.js'e ek ActiveX yöntemleri: tarama, spline, dolu alan, ölçüler, dizi, TransformBy, XData, etkin seçim kümesi.
// k: installVlaApp'in ortak yardımcıları (put, ref, own, pt, num …). Yöntem tabloları aynı imzayı kullanır: (nesne, …bağımsız değişkenler).
import { Cons, LispError, PickSet, T, asList, show, sym } from './lisp.js';
import { SafeArray, Variant, VT, point3Variant } from './vlisp.js';
import { fitSpline } from './cmdgeom.js';
import { hatchFields, hatchSettingsOf, findPattern } from './hatchpat.js';
import { boundaryPathOf } from './hatchassoc.js';
import { LIBRARY_PATTERNS } from './hatchlib.js';
import { entityAreaInfo } from './measuregeom.js';
import { registry as EXT } from './ext-api.js';
import { t } from './i18n.js';

const D2R = Math.PI / 180, fail = (m) => { throw new LispError(m); };
const xyz = (p) => ({ x: p[0], y: p[1], z: p[2] || 0 });
const Z = { x: 0, y: 0, z: 1 };

export function vlaMore(lisp, host, k) {
  const { put, ref, own, pt, num, nums, str, val, copyOf, tr, about, setOut, O, array, doc } = k;
  const pat = (n) => { try { return EXT.hatchLookup?.(n) || findPattern(n, LIBRARY_PATTERNS); } catch { return null; } };
  const dim = (o, f, text) => { const ed = host.editor, h = host.app?.dimTextHeight || host.app?.textHeight || ed.defaultTextHeight?.() || 2.5; return put(o, { type: 'DIMENSION', _native: true, text: text ?? '', ...(ed.dimProps?.() || { _dimTxt: h, _dimAsz: h, _prec: 2, _dsep: ',' }), ...f }); };
  const ADD = {
    /** Köşe sırası AutoCAD'deki gibi: 3. ve 4. nokta çapraz (papyon) düzendedir */
    AddSolid: (o, a, b, c, e) => put(o, { type: 'SOLID', corner1: xyz(pt(a)), corner2: xyz(pt(b)), corner3: xyz(pt(c)), corner4: xyz(pt(e)), extrusionDirection: { ...Z } }),
    AddSpline: (o, pts, a, b) => {
      const v = nums(pts), P = []; for (let i = 0; i + 2 < v.length; i += 3) P.push([v[i], v[i + 1]]);
      const tan = (x) => { const q = pt(x), l = Math.hypot(q[0], q[1]); return l > 1e-12 ? [q[0] / l, q[1] / l] : null; };
      const g = P.length >= 2 ? fitSpline(P, { t0: a == null ? null : tan(a), t1: b == null ? null : tan(b) }) : null; if (!g) fail(t('AddSpline: en az iki farklı nokta gerekli'));
      return put(o, { type: 'SPLINE', flag: 8, ...g, fitPoints: P.map(([x, y]) => ({ x, y, z: 0 })), numberOfFitPoints: P.length });
    },
    AddDimAligned: (o, a, b, c) => dim(o, { dimensionType: 1, rotationAngle: 0, subDefinitionPoint1: xyz(pt(a)), subDefinitionPoint2: xyz(pt(b)), definitionPoint: xyz(pt(c)) }),
    AddDimRotated: (o, a, b, c, r) => dim(o, { dimensionType: 0, rotationAngle: num(r), subDefinitionPoint1: xyz(pt(a)), subDefinitionPoint2: xyz(pt(b)), definitionPoint: xyz(pt(c)) }),
    /** Sınır AppendOuterLoop ile verilir; o zamana kadar tarama boştur */
    AddHatch: (o, type, name) => {
      const n = str(name), solid = /^SOLID$/i.test(n), kind = solid ? 'solid' : num(type) === 0 ? 'user' : 'pattern';
      if (kind === 'pattern' && !pat(n)) fail(t('tarama deseni bulunamadı: {name}', { name: n }));
      return put(o, { type: 'HATCH', ...hatchFields({ paths: [], kind, pattern: kind === 'pattern' ? pat(n) : null, scale: 1, angle: 0, double: false, style: 0, origin: null }) });
    },
  };
  /** Desen ölçeği / açısı: tanım çizgileri yeniden kurulur */
  const rescale = (e, ch) => {
    const s = hatchSettingsOf(e, [LIBRARY_PATTERNS]); if (s.kind === 'solid' || s.kind === 'gradient') { if (ch.angle != null) e.patternAngle = ch.angle * D2R; if (ch.scale) e.patternScale = ch.scale; return; }
    const f = hatchFields({ ...s, ...ch, paths: e.boundaryPaths || [], pattern: s.kind === 'pattern' ? s.drawn || s.pattern : null }); for (const q of ['patternAngle', 'patternScale', 'numberOfDefinitionLines', 'definitionLines']) e[q] = f[q];
  };
  const A0 = k.PROPS.Area; if (!A0.types.includes('HATCH')) k.PROPS.Area = { ...A0, types: [...A0.types, 'HATCH', 'REGION'], get: (e) => (e.type === 'HATCH' || e.type === 'REGION' ? entityAreaInfo(e, doc().blocks)?.area ?? fail(t('Nesnenin alanı hesaplanamadı')) : A0.get(e)) };
  Object.assign(k.PROPS, {
    PatternScale: { types: ['HATCH'], get: (e) => e.patternScale || 1, set: (e, v) => { const s = num(v); if (!(s > 0)) fail(t('ölçek sıfırdan büyük olmalı')); rescale(e, { scale: s }); } },
    PatternAngle: { types: ['HATCH'], get: (e) => e.patternAngle || 0, set: (e, v) => rescale(e, { angle: num(v) / D2R }) },
    ObjectID: { types: null, get: (e, c) => (typeof c.id === 'number' ? BigInt(c.id) : fail(t('Yöntem yalnız çizimdeki nesnelerde kullanılabilir'))) },
  });
  const hatch = (o) => { const r = ref(o); if (r.e.type !== 'HATCH') fail(t('Yöntem yalnız tarama nesnesinde kullanılabilir')); return r; };
  const loop = (outer) => (o, l) => {
    const r = hatch(o), x = val(l), objs = x instanceof SafeArray ? x.data : asList(x), ents = objs.map((y) => ref(val(y)).e);
    if (!ents.length) fail(t('Taranacak sınır seçilmedi.'));
    const paths = ents.length === 1 ? [boundaryPathOf(ents[0])] : joinLoop(ents);
    if (paths.some((p) => !p)) fail(t('Kapalı sınır bulunamadı'));
    if (paths[0].boundaryPathTypeFlag != null) paths[0].boundaryPathTypeFlag = outer ? paths[0].boundaryPathTypeFlag | 1 : paths[0].boundaryPathTypeFlag & ~17;
    r.write('VLA AppendLoop', (e) => { e.boundaryPaths = [...(e.boundaryPaths || []), ...paths]; e.numberOfBoundaryPaths = e.boundaryPaths.length; });
    return null;
  };
  /** Uç uca çizgi / yaylar → tek kapalı halka (sıra serbest) */
  function joinLoop(ents) {
    const segs = ents.map((e) => { const C = k.curveFor(e); return C && !C.closed ? { C, a: C.point(C.t0), b: C.point(C.t1) } : fail(t('Kapalı sınır bulunamadı')); });
    const near = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-6 * (1 + Math.abs(p[0]) + Math.abs(p[1]));
    const verts = [], push = (s, rev) => { const n = s.C.length, p0 = rev ? s.b : s.a, p1 = rev ? s.a : s.b, m = s.C.point(s.C.paramAt(n / 2)), dx = p1[0] - p0[0], dy = p1[1] - p0[1], ch = Math.hypot(dx, dy) || 1; const sag = ((m[0] - p0[0]) * dy - (m[1] - p0[1]) * dx) / ch; verts.push({ x: p0[0], y: p0[1], bulge: Math.abs(sag) < 1e-9 * ch ? 0 : (2 * sag) / ch }); return p1; };
    if (ents.some((e) => !['LINE', 'ARC'].includes(e.type))) fail(t('Tarama sınırı: çizgi ve yaylar ya da tek kapalı nesne bekleniyordu'));
    let cur = push(segs.shift(), false);
    while (segs.length) { const i = segs.findIndex((s) => near(s.a, cur) || near(s.b, cur)); if (i < 0) fail(t('Kapalı sınır bulunamadı')); const s = segs.splice(i, 1)[0]; cur = push(s, !near(s.a, cur)); }
    if (!near(cur, [verts[0].x, verts[0].y])) fail(t('Kapalı sınır bulunamadı'));
    return [boundaryPathOf({ type: 'LWPOLYLINE', flag: 1, vertices: verts })];
  }
  const ENT = {
    AppendOuterLoop: loop(true), AppendInnerLoop: loop(false),
    Evaluate: (o) => { if (!hatch(o).e.boundaryPaths?.length) fail(t('Taranacak sınır seçilmedi.')); return null; },
    /** Yalnız XY düzleminde kalan dönüşümler (taşıma, döndürme, düzgün ölçek, ayna) */
    TransformBy: (o, m) => {
      const x = val(m), v = x instanceof SafeArray ? x.data.map(Number) : asList(x).flatMap(asList).map(Number); if (v.length !== 16) fail(t('TransformBy: 4x4 matris bekleniyordu'));
      const z = (i) => Math.abs(v[i]) < 1e-9; if (![2, 6, 8, 9, 12, 13, 14].every(z) || !(v[10] > 0) || Math.abs(v[15] - 1) > 1e-9 || !z(11)) fail(t('TransformBy: yalnız XY düzlemindeki dönüşümler desteklenir'));
      if (Math.abs(Math.hypot(v[0], v[4]) - Math.hypot(v[1], v[5])) > 1e-9 * (1 + Math.hypot(v[0], v[4])) || Math.abs(v[0] * v[1] + v[4] * v[5]) > 1e-9 * (1 + Math.hypot(v[0], v[4]) ** 2)) fail(t('TransformBy: düzgün olmayan ölçek desteklenmiyor'));
      return tr(o, 'VLA TransformBy', [v[0], v[4], v[1], v[5], v[3], v[7]]);
    },
    ArrayRectangular: (o, rows, cols, lev, dr, dc) => {
      const R = num(rows), C = num(cols); if (!(R >= 1 && C >= 1 && R * C <= 100000) || num(lev) !== 1) fail(t('ArrayRectangular: satır ve sütun en az 1, düzey 1 olmalı'));
      const out = []; for (let i = 0; i < R; i++) for (let j = 0; j < C; j++) if (i || j) out.push(copyOf(o, [1, 0, 0, 1, j * num(dc), i * num(dr)], 'VLA Array')); return array(VT.OBJECT, out);
    },
    ArrayPolar: (o, n, a, c) => {
      const N = num(n), A = num(a), full = Math.abs(Math.abs(A) - 2 * Math.PI) < 1e-9; if (!(N >= 2 && N <= 100000) || !A) fail(t('ArrayPolar: en az 2 öğe ve sıfırdan farklı açı gerekli'));
      const out = []; for (let i = 1; i < N; i++) { const g = (A * i) / (full ? N : N - 1); out.push(copyOf(o, about(pt(c), [Math.cos(g), Math.sin(g), -Math.sin(g), Math.cos(g), 0, 0]), 'VLA Array')); } return array(VT.OBJECT, out);
    },
    GetXData: (o, app, tq, vq) => {
      const xd = (ref(o).e._pass?.xd || []), ty = [], vs = [], A = str(app).toUpperCase(); let inn = false;
      for (let i = 0; i < xd.length; i++) { const [c, v] = xd[i]; if (c === 1001) inn = !A || String(v).toUpperCase() === A; if (!inn) continue; ty.push(BigInt(c)); if (c >= 1010 && c <= 1013) { vs.push(point3Variant([Number(v), Number(xd[i + 1]?.[1]) || 0, Number(xd[i + 2]?.[1]) || 0])); i += 2; } else vs.push(new Variant(c >= 1060 ? VT.LONG : c >= 1040 ? VT.DOUBLE : VT.STRING, c >= 1060 ? BigInt(Math.trunc(Number(v))) : c >= 1040 ? Number(v) : String(v))); }
      setOut(tq, ty.length ? new SafeArray(VT.INTEGER, [[0, ty.length - 1]], ty) : null); setOut(vq, vs.length ? new SafeArray(VT.VARIANT, [[0, vs.length - 1]], vs) : null); return null;
    },
    SetXData: (o, ty, vs) => {
      const a = val(ty), b = val(vs), codes = a instanceof SafeArray ? a.data : asList(a), vals = b instanceof SafeArray ? b.data : asList(b), groups = []; if (codes.length !== vals.length) fail(t('SetXData: kod ve değer sayısı farklı'));
      codes.forEach((c, i) => { const v = val(vals[i]), n = Number(c); if (n === 1001) groups.push([v]); else if (!groups.length) fail(t('SetXData: ilk grup 1001 olmalı')); else groups[groups.length - 1].push(v instanceof SafeArray ? [BigInt(n), ...v.data] : new Cons(BigInt(n), v)); });
      const en = own(o).id, call = (n, x) => lisp.globals.get(sym(n))(x, lisp), E = lisp.globals.get(sym('VLAX-VLA-OBJECT->ENAME'))([o]);
      if (call('ENTMOD', [[new Cons(-1n, E), ...lisp.entList(E).slice(1), [-3n, ...groups]]]) == null) fail(t('nesne kilitli katmanda: {layer}', { layer: doc().items.get(en)?.e.layer })); return null;
    },
  };
  // ------------------------------------------------------------ etkin seçim kümesi: (ssget) sonrası (vla-get-ActiveSelectionSet doc)
  const SS = {
    items: () => (lisp.activeSS?.ids || []).filter((id) => doc().items.has(id)).map(O),
    methods: { Delete: () => { lisp.activeSS = null; return null; }, Clear: () => { lisp.activeSS = null; return null; }, Erase: () => { const l = SS.items().map((o) => o.id).filter((id) => !doc().isLocked?.(doc().items.get(id))); if (l.length) doc().deleteIds('VLA Erase', l); return null; } },
  };
  const ssget = lisp.globals.get(sym('SSGET'));
  if (ssget) lisp.def('SSGET', async (a, ip) => { const r = await ssget(a, ip); lisp.activeSS = r instanceof PickSet ? r : null; return r; });
  lisp.def('VLAX-TMATRIX', ([l]) => { const r = asList(l).map(asList); if (r.length !== 4 || r.some((x) => x.length !== 4)) fail(t('TransformBy: 4x4 matris bekleniyordu')); return array2(r.flat().map(Number)); });
  const array2 = (v) => new Variant(VT.ARRAY | VT.DOUBLE, new SafeArray(VT.DOUBLE, [[0, 3], [0, 3]], v));
  lisp.def('VLAX-READ-ENABLED-P', ([o]) => { try { ref(o); return T; } catch { return null; } });
  lisp.def('VLAX-WRITE-ENABLED-P', ([o]) => { try { const r = ref(o); return doc().isLocked?.(typeof r.id === 'number' ? r.it : doc().items.get(Number(String(r.id).split('|')[1]))) ? null : T; } catch { return null; } });
  return { ADD, ENT, SS };
}
