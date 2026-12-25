// 3B katı komutları (çekirdek: src/kernel3d/solids.js, dönüşüm: src/xform3d.js; belge: docs/features/kernel3d.md)
//   Hazır katılar : BOX (KUTU), WEDGE (KAMA), CYLINDER (SILINDIR), CONE (KONI), SPHERE (KURE), TORUS (SIMIT), PYRAMID (PIRAMIT)
//   Düzenleme     : SLICE (DILIMLE), LOFT, INTERFERE (GIRISIM)
//   3B dönüşüm    : 3DMOVE, 3DROTATE (ROTATE3D), 3DSCALE, 3DALIGN, MIRROR3D
//   Çizim         : 3DPOLY
// Noktalarda Z yazılabilir (x,y,z ya da @dx,dy,dz); tıklanan nokta geçerli yüksekliktedir (ELEV). Her komut tek geri alma adımıdır.
import { registerCommand, registerTool, registerMenuItem, getSysvar, getHost } from '../ext-api.js';
import { linePath, drawLabel, newId } from '../editor.js';
import { prompt, promptTool } from '../prompt.js';
import { askObjects, distOpts, msg } from '../commands/util.js';
import { runSolidJob, cancelled, isAborted, checkedResult } from '../solidjob.js';
import { currentElevation } from './model3d.js';
import { extrudeHeightFromPoints } from './solid3d.js';
import { isSolid, isSolidProfile, makeSolidEntity, setAnalytic, solidWorldMesh, sharedKernel, styleProps } from '../kernel3d/api.js';
import { solidProfileOf } from '../kernel3d/profile.js';
import { encodeMesh, meshBBox, meshVolume, checkClosed } from '../kernel3d/mesh.js';
import { primitive, primitiveProps, xf3Mesh, xf3Props, translate3, rotate3, mirror3, scale3, align3, mul3, cross3, sub3, dot3, unit3 } from '../kernel3d/solids.js';
import { transform3Command } from '../xform3d.js';
import { hasBrep, dropBrep } from '../brep/entity.js';
import { isSolidLike, solidOf, acisNote } from '../acis/solid.js';
import { t, tn, numLocale } from '../i18n.js';

const clone = (o) => structuredClone(o);
const D2R = Math.PI / 180;
const f3 = (v, d = 3) => (+(+v).toFixed(d)).toLocaleString(numLocale(), { maximumFractionDigits: d });
const seg = () => getSysvar('VCSOLIDSEG', 64);
const P3 = (p) => [p[0], p[1], p.length > 2 && Number.isFinite(p[2]) ? p[2] : currentElevation()];
const d2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const solidsOf = (doc, ids) => ids.filter((id) => isSolidLike(doc.items.get(id)?.e));
const select = (ed, ids) => { ed.sel.clear(); for (const id of ids) ed.sel.add(id); ed.selectionChanged(); };
const report = (ed, r) => { if (r.ok) select(ed, r.ids || []); msg(ed, r.msg, !r.ok); };

// Seçenekler (Türkçe kısaltma aynı istemdeki başka seçeneğin AutoCAD harfiyle çakışmaz — bkz. src/commands/kw.js)
export const KW3 = {
  center: { key: 'Center', tr: 'Merkez' }, cube: { key: 'Cube', tr: 'Küp' }, length: { key: 'Length', tr: 'Uzunluk' }, diameter: { key: 'Diameter', tr: 'Çap' },
  top: { key: 'Top', en: 'Top radius', tr: 'üst Yarıçap', id: 'top' }, sides: { key: 'Sides', tr: 'Kenar sayısı' }, inscribed: { key: 'Inscribed', tr: 'köşeden Geçen' },
  x: { key: 'Xaxis', en: 'Xaxis', tr: 'X', id: 'x' }, y: { key: 'Yaxis', tr: 'Y', id: 'y' }, z: { key: 'Zaxis', tr: 'Z', id: 'z' },
  xy: { key: 'XY', tr: 'XY', id: 'xy' }, yz: { key: 'YZ', tr: 'YZ', id: 'yz' }, zx: { key: 'ZX', tr: 'ZX', id: 'zx' }, p3: { key: '3points', en: '3points', tr: '3 nokta', id: '3p' },
  both: { key: 'Both', en: 'keep Both sides', tr: 'İki taraf', id: 'both' }, copy: { key: 'Copy', tr: 'Kopya' }, displacement: { key: 'Displacement', tr: 'Yer değiştirme' },
  cont: { key: 'Continue', tr: 'Devam' }, exit: { key: 'eXit', tr: 'Çıkış' },
  yes: { key: 'Yes', tr: 'Evet' }, no: { key: 'No', tr: 'Hayır' }, close: { key: 'Close', tr: 'Kapat' }, undo: { key: 'Undo', tr: 'Geri al' },
};
export const KW3_SETS = {
  BOX: [[KW3.center], [KW3.cube, KW3.length]], CYLINDER: [[KW3.diameter]], CONE: [[KW3.top], [KW3.diameter]], PYRAMID: [[KW3.sides], [KW3.inscribed], [KW3.top]],
  '3DMOVE': [[KW3.displacement]], '3DALIGN': [[KW3.copy], [KW3.cont], [KW3.exit]], '3DROTATE': [[KW3.x, KW3.y, KW3.z], [KW3.copy]], SLICE: [[KW3.xy, KW3.yz, KW3.zx, KW3.p3], [KW3.both]],
  MIRROR3D: [[KW3.xy, KW3.yz, KW3.zx, KW3.p3], [KW3.yes, KW3.no]], '3DPOLY': [[KW3.close, KW3.undo]],
};

// ---------------------------------------------------------------- hazır katılar
/**
 * Hazır katı varlığı. at: yerleştirme noktası, rot: Z çevresinde dönme (etkin UCS açısı). Eğri yüzeylilere analitik özellik eklenir.
 */
export function primitiveEntity(kind, p, at, { rot = 0, segments = seg(), props = {} } = {}) {
  const M = mul3(translate3(...at), rotate3([0, 0, 0], [0, 0, 1], rot));
  const e = makeSolidEntity(xf3Mesh(primitive(kind, p, segments), M), props, { op: kind, operands: [], params: { ...p } });
  const x = primitiveProps(kind, p);
  if (!x) return e;
  const w = xf3Props(x, M);
  if (x.bbox) w.bbox ||= x.bbox.map((v, i) => v + at[i % 3]); // eğri yüzeyliler Z çevresinde bakışımlı
  return setAnalytic(e, w);
}
export function createPrimitive(doc, name, kind, p, at, o = {}) {
  let e;
  try { e = primitiveEntity(kind, p, at, o); } catch (err) { return { ok: false, ids: [], msg: `${name}: ${t(err?.message || String(err))}` }; }
  const ids = doc.addEntities(name, [e]);
  const v = e.history.params.exact?.props.volume ?? meshVolume(solidWorldMesh(e));
  return { ok: true, ids, msg: t('{name}: katı oluşturuldu, hacim {v}', { name, v: f3(v, 6) }) };
}
const props = (ed) => { const { isVisible: _v, ...p } = ed.newEntityProps(); return styleProps(p); };
/** Yükseklik istemi: sayı (işaretli) ya da iki nokta; cb(h) */
function askHeight(ed, tl, title, cb, o = {}) {
  const check = (h) => { if (!(Math.abs(h) > 1e-12)) { msg(ed, t('Yükseklik sıfır olamaz'), true); return; } cb(h); };
  prompt(ed, tl, t('Yüksekliği belirtin'), {
    title, inputKind: 'distance', points: true, ...o, onValue: (v) => { check(v); return true; },
    onPoint: (p) => {
      tl.base = () => p; tl.preview = (ctx, r, c) => { linePath(ctx, r, [p, c]); drawLabel(ctx, r, c, `h = ${f3(extrudeHeightFromPoints(p, c))}`); };
      prompt(ed, tl, t('İkinci noktayı belirtin'), { title, onPoint: (q) => check(extrudeHeightFromPoints(p, q)) });
    },
  });
}
/** Yarıçap istemi: sayı, merkezden nokta ya da çap; cb(r, nokta|null) */
function askRadius(ed, tl, title, text, c, cb, { keywords = [KW3.diameter], onKeyword = null } = {}) {
  tl.base = () => c;
  tl.preview = (ctx, r, q) => { const R = d2(c, q); linePath(ctx, r, Array.from({ length: 49 }, (_, i) => [c[0] + R * Math.cos((i * Math.PI) / 24), c[1] + R * Math.sin((i * Math.PI) / 24)])); linePath(ctx, r, [c, q]); };
  prompt(ed, tl, text, {
    title, inputKind: 'distance', points: true, positive: true, keywords,
    onValue: (v) => { cb(v, null); return true; },
    onPoint: (q) => { if (!(d2(c, q) > 0)) { msg(ed, t('Değer sıfırdan büyük olmalı.'), true); return; } cb(d2(c, q), q); },
    onKeyword: (id) => { if (id !== 'diameter') { onKeyword?.(id); return; } prompt(ed, tl, t('Çapı belirtin'), distOpts(ed, tl, { title, positive: true, onValue: (v) => { cb(v / 2, null); return true; } })); },
  });
}

function boxTool(kind, title) {
  return (ed) => {
    const make = (at, p) => { ed.finishTool(); report(ed, createPrimitive(ed.doc, title, kind, p, at, { rot: ed.ucs?.a || 0, props: props(ed) })); };
    return promptTool(ed, {
      start(tl) {
        const height = (a, dx, dy, ctr) => askHeight(ed, tl, title, (h) => make(ctr ? [a[0], a[1], a[2] - h / 2] : a, { dx, dy, dz: h }));
        // Uzunluk: UCS X boyunca uzunluk, Y boyunca genişlik (eksi değer ters yöne), ardından yükseklik
        const sizes = (a, ctr) => {
          const ask = (text, cb) => prompt(ed, tl, text, distOpts(ed, tl, { title, onValue: (v) => { if (!v) msg(ed, t('Taban kenarları sıfır olamaz'), true); else cb(v); return true; } }));
          ask(t('Uzunluğu belirtin'), (L) => ask(t('Genişliği belirtin'), (W) => { const u = ed.toU(a), w = ctr ? ed.toW([u[0] - L / 2, u[1] - W / 2]) : a; height([w[0], w[1], a[2]], L, W, ctr); }));
        };
        const second = (a, ctr) => {
          tl.base = () => a;
          tl.preview = (ctx, r, c) => {
            const u = ed.toU(a), v = ed.toU(c), o = ctr ? [2 * u[0] - v[0], 2 * u[1] - v[1]] : u;
            linePath(ctx, r, [o, [v[0], o[1]], v, [o[0], v[1]], o].map((q) => ed.toW(q)));
          };
          prompt(ed, tl, ctr ? t('Köşeyi belirtin') : t('Karşı köşeyi belirtin'), {
            title, keywords: [KW3.cube, KW3.length],
            onPoint: (q) => {
              const [u, v] = [ed.toU(a), ed.toU(q)], k = ctr ? 2 : 1, dx = (v[0] - u[0]) * k, dy = (v[1] - u[1]) * k;
              if (!(Math.abs(dx) > 1e-12 && Math.abs(dy) > 1e-12)) { msg(ed, t('Taban kenarları sıfır olamaz'), true); return; }
              const w = ed.toW([v[0] - dx, v[1] - dy]), p0 = [w[0], w[1], a[2]], dz = q.length > 2 ? q[2] - a[2] : 0;
              if (Math.abs(dz) > 1e-12) make(ctr ? [p0[0], p0[1], a[2] - Math.abs(dz)] : p0, { dx, dy, dz: ctr ? 2 * Math.abs(dz) : dz }); // köşe başka kotta: yükseklik bellidir
              else height(p0, dx, dy, ctr);
            },
            onKeyword: (k) => (k === 'length' ? sizes(a, ctr) : prompt(ed, tl, t('Kenar uzunluğunu belirtin'), distOpts(ed, tl, {
              title, positive: true, onValue: (L) => { const u = ed.toU(a), w = ctr ? ed.toW([u[0] - L / 2, u[1] - L / 2]) : a; make([w[0], w[1], a[2] - (ctr ? L / 2 : 0)], { dx: L, dy: L, dz: L }); return true; },
            }))),
          });
        };
        prompt(ed, tl, t('İlk köşeyi belirtin'), {
          title, keywords: [KW3.center], onPoint: (p) => second(P3(p), false),
          onKeyword: () => prompt(ed, tl, t('Merkezi belirtin'), { title, onPoint: (p) => second(P3(p), true) }),
        });
      },
    });
  };
}
/** Merkez + yarıçap ile başlayan hazır katılar */
function roundTool(kind, title) {
  return (ed) => {
    const make = (at, p, rot = 0) => { ed.finishTool(); report(ed, createPrimitive(ed.doc, title, kind, p, at, { rot, props: props(ed) })); };
    return promptTool(ed, {
      start(tl) {
        let n = 4, inscribed = false;
        const top = (c, r, p, rot) => {
          let r2 = 0;
          const h = () => askHeight(ed, tl, title, (H) => make(c, { ...p, h: H, r2 }, rot), {
            keywords: [KW3.top], onKeyword: () => prompt(ed, tl, t('Üst yarıçapı belirtin'), distOpts(ed, tl, { title, default: r2, onValue: (v) => { if (v < 0) msg(ed, t('Değer negatif olamaz.'), true); else { r2 = p.k ? v * p.k : v; h(); } return true; } })),
          });
          h();
        };
        const radius = (c) => {
          if (kind === 'pyramid') {
            askRadius(ed, tl, title, inscribed ? t('Taban yarıçapını belirtin (merkez – köşe)') : t('Taban yarıçapını belirtin (merkez – kenar ortası)'), c, (r, q) => {
              const k = inscribed ? 1 : 1 / Math.cos(Math.PI / n), dir = q ? Math.atan2(q[1] - c[1], q[0] - c[0]) : (ed.ucs?.a || 0) - Math.PI / 2; // yazılınca taban kenarı yatay
              const first = (inscribed && q) ? dir : dir + Math.PI / n;
              const P = { n, r: r * k, h: 0, a: first };
              let r2 = 0;
              const H = () => askHeight(ed, tl, title, (h) => make(c, { ...P, h, r2 }), {
                keywords: [KW3.top], onKeyword: () => prompt(ed, tl, t('Üst yarıçapı belirtin'), distOpts(ed, tl, { title, default: 0, onValue: (v) => { if (v < 0) msg(ed, t('Değer negatif olamaz.'), true); else { r2 = v * k; H(); } return true; } })),
              });
              H();
            }, { keywords: [KW3.inscribed], onKeyword: () => { inscribed = !inscribed; radius(c); } });
            return;
          }
          if (kind === 'torus') {
            askRadius(ed, tl, title, t('Simit yarıçapını belirtin'), c, (R) => askRadius(ed, tl, title, t('Boru yarıçapını belirtin'), c, (r) => {
              if (!(r < R)) { msg(ed, t('Simit yarıçapı boru yarıçapından büyük olmalı'), true); return; }
              make(c, { R, r });
            }));
            return;
          }
          askRadius(ed, tl, title, kind === 'sphere' ? t('Yarıçapı belirtin') : t('Taban yarıçapını belirtin'), c, (r) => {
            if (kind === 'sphere') make(c, { r }); else if (kind === 'cylinder') askHeight(ed, tl, title, (h) => make(c, { r, h })); else top(c, r, { r }, 0);
          });
        };
        const centre = () => prompt(ed, tl, kind === 'sphere' || kind === 'torus' ? t('Merkezi belirtin') : t('Taban merkezini belirtin'), {
          title, keywords: kind === 'pyramid' ? [KW3.sides] : [], onPoint: (p) => radius(P3(p)),
          onKeyword: () => prompt(ed, tl, t('Kenar sayısını girin'), { title, inputKind: 'int', default: n, onValue: (v) => { if (v < 3 || v > 512) msg(ed, t('Piramit kenar sayısı 3…512 olmalı'), true); else { n = v; centre(); } return true; } }),
        });
        centre();
      },
    });
  };
}
const PRIMS = [
  ['box', ['BOX', 'KUTU'], 'solidBox', t('Kutu')], ['wedge', ['WEDGE', 'WE', 'KAMA'], 'solidWedge', t('Kama')],
  ['cylinder', ['CYLINDER', 'CYL', 'SILINDIR', 'SİLİNDİR'], 'solidCylinder', t('Silindir')], ['cone', ['CONE', 'KONI', 'KONİ'], 'solidCone', t('Koni')],
  ['sphere', ['SPHERE', 'KURE', 'KÜRE'], 'solidSphere', t('Küre')], ['torus', ['TORUS', 'TOR', 'SIMIT', 'SİMİT'], 'solidTorus', t('Simit')],
  ['pyramid', ['PYRAMID', 'PYR', 'PIRAMIT', 'PİRAMİT'], 'solidPyramid', t('Piramit')],
];
for (const [kind, names, id, label] of PRIMS) {
  registerCommand(names, id);
  registerTool(id, kind === 'box' || kind === 'wedge' ? boxTool(kind, names[0]) : roundTool(kind, names[0]));
  registerMenuItem({ label: t('3B katı: {label} ({cmd})', { label, cmd: names[0] }), kbd: names[0], run: () => getHost().editor.run(names[0]) });
}

// ---------------------------------------------------------------- düzlem istemi (SLICE, MIRROR3D)
const NORMALS = { xy: [0, 0, 1], yz: [1, 0, 0], zx: [0, 1, 0] };
/** Düzlem: iki nokta (düşey düzlem; three: ilk nokta 3 noktanın ilkidir), XY/YZ/ZX + nokta ya da 3 nokta. XY/YZ/ZX etkin UCS'tedir. cb({n, c, p}) */
function askPlane(ed, tl, title, text, cb, { three = false } = {}) {
  const done = (n, p) => { const u = n && unit3(n); if (!u) { msg(ed, t('Düzlem tanımlanamadı (noktalar çakışık ya da doğrusal)'), true); start(); return; } tl.base = () => null; tl.preview = null; cb({ n: u, c: dot3(u, p), p }); };
  const rubber = (p) => { tl.base = () => p; tl.preview = (ctx, r, c) => linePath(ctx, r, [p, c]); };
  const points = (pts) => {
    const next = () => prompt(ed, tl, t('Düzlemin {n}. noktasını belirtin (x,y,z)', { n: pts.length + 1 }), { title, onPoint: (p) => { pts.push(P3(p)); rubber(pts.at(-1)); if (pts.length < 3) next(); else done(cross3(sub3(pts[1], pts[0]), sub3(pts[2], pts[0])), pts[0]); } });
    next();
  };
  const start = () => {
    tl.base = () => null; tl.preview = null;
    prompt(ed, tl, text, {
      title, keywords: [KW3.xy, KW3.yz, KW3.zx, KW3.p3], default: '3p',
      onPoint: (p0) => { const a = P3(p0); rubber(a); if (three) { points([a]); return; } prompt(ed, tl, t('Düzlemin ikinci noktasını belirtin (düşey düzlem)'), { title, onPoint: (q) => { const b = P3(q); done([-(b[1] - a[1]), b[0] - a[0], 0], a); } }); },
      onKeyword: (id) => {
        if (NORMALS[id]) { const [x, y] = ed.rotU(NORMALS[id]); prompt(ed, tl, t('Düzlem üzerinde bir nokta belirtin'), { title, defaultText: '0; 0; 0', onPoint: (p) => done([x, y, NORMALS[id][2]], P3(p)), onEnter: () => done([x, y, NORMALS[id][2]], [...(ed.ucs?.o || [0, 0]), 0]) }); return; }
        points([]);
      },
    });
  };
  start();
}

/**
 * SLICE: katıları n·x = c düzlemiyle böler. keep: 'both' | 'pos' (n yönü) | 'neg'. İlk kalan parça nesnenin kimliğini sürdürür.
 * @returns {Promise<{ok, ids, msg}>}
 */
export async function sliceCommand(doc, ids, plane, { keep = 'both', signal = null, kernel = sharedKernel() } = {}) {
  const S = solidsOf(doc, ids);
  if (!S.length) return { ok: false, ids: [], msg: t('SLICE: katı (VSOLID) seçilmedi') };
  const src = S.map((id) => [id, doc.items.get(id).e]), changes = [], out = [], errs = [];
  let miss = 0, brep = 0, n = 0;
  for (const [id, e] of src) {
    if (isAborted(signal)) return cancelled('SLICE');
    let r, s;
    try {
      s = solidOf(e);
      const mesh = solidWorldMesh(s);
      if (!checkClosed(mesh).closed) throw new Error(t('Katı su geçirmez değil (açık yüzey); işlem yapılamadı'));
      r = await kernel.run('slice', { mesh, n: plane.n, c: plane.c });
      if (r.pos && r.neg) { checkedResult(r.pos); checkedResult(r.neg); }
    } catch (err) { if (isAborted(signal)) break; errs.push(String(err?.message || err)); continue; }
    if (!r.pos || !r.neg) { miss++; continue; }
    n++;
    if (hasBrep(e)) brep++;
    (keep === 'both' ? [r.pos, r.neg] : [r[keep]]).forEach((q, k) => {
      const a = dropBrep(clone(s));
      delete a._xf;
      a.mesh = encodeMesh(q.mesh); a.history = { op: 'slice', operands: [e.uid].filter(Boolean) };
      if (k === 0) { changes.push({ id, before: clone(e), after: a }); out.push(id); } else { delete a.uid; delete a.handle; const nid = newId(); changes.push({ id: nid, before: null, after: a }); out.push(nid); }
    });
  }
  if (isAborted(signal)) return cancelled('SLICE');
  if (src.some(([id, e]) => doc.items.get(id)?.e !== e)) return { ok: false, ids: [], msg: t('SLICE: işlem sırasında çizim değişti — yeniden deneyin') };
  const tail = (miss ? tn(' — düzlem {n} katıyı kesmiyor (değişmedi)', miss) : '') + (errs.length ? tn(' — {n} katı atlandı ({v})', errs.length, { v: [...new Set(errs)].join('; ') }) : '') + (brep ? tn(' — {n} katının kesin B-rep verisi düştü (ağ katısı olarak kaldı)', brep) : '');
  if (!changes.length) return { ok: false, ids: [], msg: t('SLICE: hiçbir katı bölünmedi') + tail };
  const acis = acisNote(changes.map((c) => c.before).filter(Boolean));
  doc.commit('SLICE', changes);
  return { ok: true, ids: out, msg: t('SLICE: {n} katı bölündü, {m} parça kaldı', { n, m: out.length }) + tail + acis };
}
registerCommand(['SLICE', 'DILIMLE', 'DİLİMLE'], 'solidSlice');
registerTool('solidSlice', (ed) => {
  const ids = solidsOf(ed.doc, [...ed.sel]);
  if (!ids.length) { queueMicrotask(() => { ed.finishTool(); msg(ed, t('SLICE: katı (VSOLID) seçilmedi'), true); }); return { prompt: 'SLICE' }; }
  let tl;
  const go = (pl, keep) => runSolidJob(ed, tl, 'SLICE', (signal) => sliceCommand(ed.doc, ids, pl, { keep, signal }), report);
  return promptTool(ed, {
    start(x) {
      tl = x;
      askPlane(ed, tl, 'SLICE', t('Kesme düzleminin ilk noktasını belirtin'), (pl) => prompt(ed, tl, t('Kalacak tarafta bir nokta belirtin'), {
        title: 'SLICE', keywords: [KW3.both], default: 'both', onKeyword: () => { go(pl, 'both'); },
        onPoint: (p) => { const s = dot3(pl.n, P3(p)) - pl.c; if (Math.abs(s) < 1e-9 * Math.max(1, Math.abs(pl.c))) { msg(ed, t('Nokta düzlemin üzerinde: tarafı belirleyin'), true); return; } go(pl, s > 0 ? 'pos' : 'neg'); },
      }));
    },
  });
}, { needsSel: true });
registerMenuItem({ label: t('3B katı: Düzlemle böl (SLICE)'), kbd: 'SLICE', run: () => getHost().editor.run('SLICE') });

// ---------------------------------------------------------------- LOFT
/** LOFT: farklı kotlardaki kapalı profiller (ve uçta bir nokta) arasında katı. Kesitler kota göre sıralanır. */
export async function loftCommand(doc, ids, { signal = null, delobj = getSysvar('DELOBJ', 3), segments = seg(), kernel = sharedKernel() } = {}) {
  const src = ids.map((id) => [id, doc.items.get(id)?.e]).filter(([, e]) => isSolidProfile(e) || e?.type === 'POINT');
  const sections = [];
  let skipped = ids.length - src.length;
  for (const [id, e] of src) {
    if (e.type === 'POINT') { sections.push({ id, e, point: [e.position.x, e.position.y], z: +e.position.z || 0 }); continue; }
    let p;
    try { p = solidProfileOf(e, { segments }); } catch (err) { return { ok: false, ids: [], msg: 'LOFT: ' + (err?.message || err) }; }
    if (!p) { skipped++; continue; }
    if (p.groups.length !== 1 || p.groups[0].length !== 1) return { ok: false, ids: [], msg: t('LOFT: delikli ya da çok parçalı bölge kesit olamaz') };
    sections.push({ id, e, rings: p.groups[0], z: p.z });
  }
  if (sections.length < 2) return { ok: false, ids: [], msg: t('LOFT: en az iki kapalı kesit seçin (polyline, daire, elips, bölge; uçta nokta olabilir)') };
  sections.sort((a, b) => a.z - b.z);
  let r;
  if (isAborted(signal)) return cancelled('LOFT');
  try {
    r = checkedResult(await kernel.run('loft', { sections: sections.map(({ rings, point, z }) => (rings ? { rings, z } : { point, z })) }));
  } catch (err) { return isAborted(signal) ? cancelled('LOFT') : { ok: false, ids: [], msg: 'LOFT: ' + (err?.message || err) }; }
  if (isAborted(signal)) return cancelled('LOFT');
  if (src.some(([id, e]) => doc.items.get(id)?.e !== e)) return { ok: false, ids: [], msg: t('LOFT: işlem sırasında çizim değişti — yeniden deneyin') };
  const first = sections.find((s) => s.rings).e, id = newId();
  const changes = [{ id, before: null, after: makeSolidEntity(r.mesh, styleProps(first), { op: 'loft', operands: sections.map((s) => s.e.uid) }) }];
  if (delobj) for (const s of sections) changes.push({ id: s.id, before: clone(s.e), after: null });
  doc.commit('LOFT', changes);
  return { ok: true, ids: [id], msg: t('LOFT: {n} kesitten katı, hacim {v}', { n: sections.length, v: f3(r.volume, 6) }) + (skipped ? t(', {skipped} uygun olmayan atlandı', { skipped }) : '') };
}
registerCommand(['LOFT', 'KESITARASI', 'KESİTARASI'], 'solidLoft');
registerTool('solidLoft', (ed) => {
  const ids = [...ed.sel];
  const tl = { prompt: 'LOFT' };
  queueMicrotask(() => { if (ed.tool === tl) runSolidJob(ed, tl, 'LOFT', (signal) => loftCommand(ed.doc, ids, { signal }), report); });
  return tl;
}, { needsSel: true });
registerMenuItem({ label: t('3B katı: Kesitler arası katı (LOFT)'), kbd: 'LOFT', run: () => getHost().editor.run('LOFT') });

// ---------------------------------------------------------------- INTERFERE
/** Katı çiftlerinin kesişimi. @returns {Promise<{ok, msg, pairs: [{a, b, volume, mesh}]}>} */
export async function interfereSolids(doc, ids, { signal = null, kernel = sharedKernel() } = {}) {
  if (isAborted(signal)) return { ...cancelled('INTERFERE'), pairs: [] };
  const S = solidsOf(doc, ids).map((id) => { const e = doc.items.get(id).e, mesh = solidWorldMesh(solidOf(e)); return { id, e, mesh, b: meshBBox(mesh) }; });
  if (S.length < 2) return { ok: false, ids: [], pairs: [], msg: t('INTERFERE: en az iki katı (VSOLID) seçin') };
  if (S.some(({ mesh }) => !checkClosed(mesh).closed)) return { ok: false, ids: [], pairs: [], msg: t('Katı su geçirmez değil (açık yüzey); işlem yapılamadı') };
  const pairs = [];
  for (let i = 0; i < S.length; i++) for (let j = i + 1; j < S.length; j++) {
    const A = S[i], B = S[j];
    if ([0, 1, 2].some((k) => A.b[k] >= B.b[k + 3] || B.b[k] >= A.b[k + 3])) continue; // kutular ayrık ya da yalnız değiyor
    let r;
    try { r = await kernel.run('boolean', { kind: 'intersect', meshes: [A.mesh, B.mesh], engine: getSysvar('VCSOLIDKERNEL', 'auto') }); } catch (err) { if (isAborted(signal)) return { ...cancelled('INTERFERE'), pairs: [] }; throw err; }
    if (isAborted(signal)) return { ...cancelled('INTERFERE'), pairs: [] };
    if (r.mesh.tri.length) checkedResult(r);
    if (r.mesh.tri.length && r.volume > 1e-9 * Math.min(Math.abs(meshVolume(A.mesh)), Math.abs(meshVolume(B.mesh)))) pairs.push({ a: A.id, b: B.id, volume: r.volume, mesh: r.mesh });
  }
  if (S.some(({ id, e }) => doc.items.get(id)?.e !== e)) return { ok: false, ids: [], pairs: [], msg: t('işlem sırasında çizim değişti — yeniden deneyin') };
  return { ok: true, pairs, ids: [...new Set(pairs.flatMap((p) => [p.a, p.b]))], msg: pairs.length ? tn('INTERFERE: {n} çakışma, toplam hacim {v}', pairs.length, { v: f3(pairs.reduce((s, p) => s + p.volume, 0), 6) }) : t('INTERFERE: seçilen katılar çakışmıyor') };
}
registerCommand(['INTERFERE', 'INF', 'GIRISIM', 'GİRİŞİM'], 'solidInterfere');
registerTool('solidInterfere', (ed) => {
  const ids = [...ed.sel], doc = ed.doc;
  const tl = { prompt: 'INTERFERE' };
  const after = (_ed, r) => {
    report(ed, r);
    if (!r.pairs?.length) return;
    ed.tool = promptTool(ed, { start(x) {
      prompt(ed, x, t('Çakışma hacimleri katı olarak oluşturulsun mu?'), { title: 'INTERFERE', keywords: [KW3.yes, KW3.no], inputKind: 'keyword', default: 'no', onKeyword: (k) => {
        ed.finishTool();
        if (k !== 'yes') return;
        select(ed, doc.addEntities('INTERFERE', r.pairs.map((p) => makeSolidEntity(p.mesh, props(ed), { op: 'intersect', operands: [doc.items.get(p.a)?.e.uid, doc.items.get(p.b)?.e.uid] }))));
      } });
    } });
    ed.app.onTool?.('solidInterfere');
    ed.app.prompt?.(ed.tool.prompt, ed.tool.spec);
  };
  queueMicrotask(() => { if (ed.tool === tl) runSolidJob(ed, tl, 'INTERFERE', (signal) => interfereSolids(doc, ids, { signal }), after); });
  return tl;
}, { needsSel: true });
registerMenuItem({ label: t('3B katı: Çakışma denetimi (INTERFERE)'), kbd: 'INTERFERE', run: () => getHost().editor.run('INTERFERE') });

// ---------------------------------------------------------------- 3B dönüşümler
const finishXf = (ed, title, ids, M, o = {}) => {
  const r = transform3Command(ed.doc, title, ids, M, o);
  ed.finishTool();
  if (r.ok) select(ed, r.ids);
  msg(ed, (r.ok ? (o.copy ? tn('{title}: {n} nesne kopyalandı', r.n, { title }) : tn('{title}: {n} nesne dönüştürüldü', r.n, { title })) : t('{title}: değişiklik yok', { title })) + r.note, !r.ok);
};
const xfTool = (id, names, label, start) => {
  registerCommand(names, id);
  registerTool(id, (ed) => promptTool(ed, { start: (tl) => start(ed, tl, [...ed.sel], names[0]) }), { needsSel: true });
  registerMenuItem({ label: t('3B: {label} ({cmd})', { label, cmd: names[0] }), kbd: names[0], run: () => getHost().editor.run(names[0]) });
};
const rubberTo = (tl, p) => { tl.base = () => p; tl.preview = (ctx, r, c) => linePath(ctx, r, [p, c]); };
/** p tıklanmışsa (Z'siz) taban noktasının kotunda sayılır */
const P3at = (p, z) => [p[0], p[1], p.length > 2 && Number.isFinite(p[2]) ? p[2] : z];

xfTool('move3d', ['3DMOVE', '3BTASI', '3BTAŞI'], t('3B taşı'), (ed, tl, ids, title) => {
  prompt(ed, tl, t('Baz noktasını belirtin'), {
    title, keywords: [KW3.displacement], default: 'displacement',
    onPoint: (p) => { const a = P3(p); rubberTo(tl, a); prompt(ed, tl, t('İkinci noktayı belirtin'), {
      title, defaultText: t('ilk noktayı yer değiştirme olarak kullan'), onPoint: (q) => finishXf(ed, title, ids, translate3(...sub3(P3at(q, a[2]), a))),
      onEnter: () => finishXf(ed, title, ids, translate3(...ed.rotU(ed.toU(a)), +p[2] || 0)), // Z yazılmadıysa 0 (ELEV değil): Yer değiştirme seçeneği ve TAŞI ile aynı
    }); },
    onKeyword: () => prompt(ed, tl, t('Yer değiştirmeyi belirtin'), { title, onPoint: (p) => { const u = ed.toU(p), [dx, dy] = ed.rotU(u); finishXf(ed, title, ids, translate3(dx, dy, p[2] || 0)); } }),
  });
});
xfTool('rotate3d', ['3DROTATE', 'ROTATE3D', '3BDONDUR', '3BDÖNDÜR'], t('3B döndür'), (ed, tl, ids, title) => {
  const angle = (c, d, copy = false) => {
    tl.base = () => null; tl.preview = null;
    prompt(ed, tl, t('Dönme açısını belirtin (derece, sağ el kuralı)'), {
      title, inputKind: 'real', keywords: copy ? [] : [KW3.copy], onKeyword: () => angle(c, d, true),
      onValue: (v) => { if (!(Math.abs(v) > 1e-12)) { msg(ed, t('Açı sıfır olamaz'), true); return true; } finishXf(ed, title, ids, rotate3(c, d, v * D2R), { copy }); return true; },
    });
  };
  prompt(ed, tl, t('Dönme ekseninin geçtiği noktayı belirtin'), {
    title, onPoint: (p) => {
      const a = P3(p); rubberTo(tl, a);
      prompt(ed, tl, t('Eksenin ikinci noktasını belirtin'), {
        title, keywords: [KW3.x, KW3.y, KW3.z], default: 'z',
        onKeyword: (k) => { const v = { x: [1, 0], y: [0, 1], z: [0, 0] }[k]; angle(a, [...ed.rotU(v), k === 'z' ? 1 : 0]); },
        onPoint: (q) => { const b = P3at(q, a[2]); if (!(d3(a, b) > 0)) { msg(ed, t('Eksenin iki noktası aynı olamaz'), true); return; } angle(a, sub3(b, a)); },
      });
    },
  });
});
xfTool('scale3d', ['3DSCALE', '3BOLCEKLE', '3BÖLÇEKLE'], t('3B ölçekle'), (ed, tl, ids, title) => {
  prompt(ed, tl, t('Baz noktasını belirtin'), {
    title, onPoint: (p) => { const a = P3(p); rubberTo(tl, a); prompt(ed, tl, t('Ölçek katsayısını belirtin'), { title, inputKind: 'real', positive: true, keywords: [KW3.copy], onKeyword: () => prompt(ed, tl, t('Ölçek katsayısını belirtin'), { title, inputKind: 'real', positive: true, onValue: (s) => { finishXf(ed, title, ids, scale3(a, s), { copy: true }); return true; } }), onValue: (s) => { finishXf(ed, title, ids, scale3(a, s)); return true; } }); },
  });
});
/**
 * 3DALIGN matrisi: kaynak ve hedef düzlemleri (1–3 nokta) çakıştırılır. Verilmeyen yönler AutoCAD'deki gibi etkin UCS'ten gelir:
 * ikinci nokta yoksa X ve Y UCS eksenleri, üçüncü nokta yoksa Y yönü UCS XY düzlemine koşut. a: UCS açısı (rad)
 */
export function planeAlign3(src, dst, a = 0) {
  const X = [Math.cos(a), Math.sin(a), 0], Y = [-Math.sin(a), Math.cos(a), 0];
  const full = (P) => { // taban noktasına göre: UTM koordinatında yön yuvarlamada bozulmaz
    if (P.length < 2) return [[0, 0, 0], X, Y];
    const x = sub3(P[1], P[0]), y = P[2] ? sub3(P[2], P[0]) : cross3([0, 0, 1], x);
    return [[0, 0, 0], x, Math.hypot(...y) > 1e-9 * Math.hypot(...x) ? y : Y];
  };
  if (src.length < 2 && dst.length < 2) return translate3(...sub3(dst[0], src[0]));
  const L = align3(full(src), full(dst));
  return L && mul3(translate3(...dst[0]), mul3(L, translate3(...src[0].map((v) => -v))));
}
xfTool('align3d', ['3DALIGN', '3BHIZALA', '3BHİZALA'], t('3B hizala'), (ed, tl, ids, title) => {
  // AutoCAD sırası: önce kaynağın 1–3 noktası, sonra hedefin 1–3 noktası
  const src = [], dst = [];
  let copy = false;
  const plane = (P, text, more, next) => {
    const i = P.length;
    if (i === 3) { next(); return; }
    prompt(ed, tl, text[i], {
      title, ...(i ? { keywords: [more], default: more === KW3.cont ? 'continue' : 'exit' } : { keywords: P === src && !copy ? [KW3.copy] : [] }),
      onKeyword: (k) => { if (k === 'copy') { copy = true; plane(P, text, more, next); } else next(); },
      onPoint: (p) => {
        const q = i ? P3at(p, P[0][2]) : P3(p), u = i && sub3(q, P[0]), v = i > 1 && sub3(P[1], P[0]);
        if (i && !(Math.hypot(...(v ? cross3(u, v) : u)) > (v ? 1e-9 * Math.hypot(...u) * Math.hypot(...v) : 0))) { msg(ed, t('3DALIGN: noktalar çakışık ya da doğrusal'), true); return; }
        P.push(q); if (!i) rubberTo(tl, q);
        plane(P, text, more, next);
      },
    });
  };
  const run = () => { const M = planeAlign3(src, dst, ed.ucs?.a || 0); if (!M) { msg(ed, t('3DALIGN: noktalar çakışık ya da doğrusal'), true); ed.finishTool(); return; } finishXf(ed, title, ids, M, { copy }); };
  plane(src, [t('Kaynak düzlem: taban noktasını belirtin (x,y,z)'), t('Kaynak düzlem: ikinci noktayı belirtin (X yönü)'), t('Kaynak düzlem: üçüncü noktayı belirtin (Y yönü)')], KW3.cont, () => {
    rubberTo(tl, src[0]);
    plane(dst, [t('Hedef düzlem: birinci noktayı belirtin (x,y,z)'), t('Hedef düzlem: ikinci noktayı belirtin (X yönü)'), t('Hedef düzlem: üçüncü noktayı belirtin (Y yönü)')], KW3.exit, run);
  });
});
xfTool('mirror3d', ['MIRROR3D', '3DMIRROR', '3BAYNALA'], t('3B aynala'), (ed, tl, ids, title) => {
  askPlane(ed, tl, title, t('Ayna düzleminin ilk noktasını belirtin'), (pl) => prompt(ed, tl, t('Kaynak nesneler silinsin mi?'), {
    title, keywords: [KW3.yes, KW3.no], inputKind: 'keyword', default: 'no', onKeyword: (k) => finishXf(ed, title, ids, mirror3(pl.p, pl.n), { copy: k === 'no' }),
  }), { three: true });
});

// ---------------------------------------------------------------- 3DPOLY
registerCommand(['3DPOLY', '3BPOLY', '3BCOKLUCIZGI'], 'poly3d');
registerTool('poly3d', (ed) => {
  const pts = [];
  const make = (closed) => {
    if (pts.length < 2) { ed.finishTool(); return; }
    const { layer, colorIndex, color, lineType, lineweight, lineTypeScale, transparency, isVisible } = ed.newEntityProps();
    const p = Object.fromEntries(Object.entries({ layer, colorIndex, color, lineType, lineweight, lineTypeScale, transparency, isVisible }).filter(([, v]) => v !== undefined));
    ed.doc.addEntities('3DPOLY', [{ type: 'POLYLINE3D', ...p, flag: closed ? 9 : 8, vertices: pts.map(([x, y, z]) => ({ x, y, z })) }]);
    ed.finishTool(t('3DPOLY: {n} köşeli 3B polyline', { n: pts.length }));
  };
  return promptTool(ed, {
    base: () => pts.at(-1) || null,
    preview(ctx, r, c) { if (pts.length) linePath(ctx, r, [...pts, c]); },
    start(tl) {
      const next = () => prompt(ed, tl, pts.length ? t('Sonraki noktayı belirtin') : t('İlk noktayı belirtin (x,y,z)'), {
        title: '3DPOLY', keywords: pts.length > 2 ? [KW3.close, KW3.undo] : pts.length ? [KW3.undo] : [],
        onPoint: (p) => { pts.push(P3at(p, pts.length ? pts.at(-1)[2] : currentElevation())); next(); },
        onKeyword: (k) => { if (k === 'close') make(true); else { pts.pop(); next(); } },
        onEnter: () => make(false),
      });
      next();
    },
  });
});
registerMenuItem({ label: t('3B: 3B polyline (3DPOLY)'), kbd: '3DPOLY', run: () => getHost().editor.run('3DPOLY') });
