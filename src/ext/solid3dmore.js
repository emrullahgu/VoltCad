// POLYSOLID (çoklu katı, duvar) ve 3DARRAY (3B dizi). Çekirdek: src/kernel3d/wall.js, src/xform3d.js (transformMany3Command)
// Belge: docs/features/kernel3d.md, docs/features/model3d.md. Her komut tek geri alma adımıdır.
import { registerCommand, registerTool, registerMenuItem, getHost, getSysvar } from '../ext-api.js';
import { linePath } from '../editor.js';
import { prompt, promptTool } from '../prompt.js';
import { distOpts, msg, pickType } from '../commands/util.js';
import { currentElevation } from './model3d.js';
import { pathOfEntity, getElevation } from '../model3d.js';
import { makeSolidEntity, solidWorldMesh, styleProps, isSolid } from '../kernel3d/api.js';
import { checkClosed, meshBBox, meshVolume } from '../kernel3d/mesh.js';
import { translate3, rotate3, sub3 } from '../kernel3d/solids.js';
import { wallMesh } from '../kernel3d/wall.js';
import { transformMany3Command } from '../xform3d.js';
import { t, tn, numLocale } from '../i18n.js';

const f3 = (v, d = 3) => (+(+v).toFixed(d)).toLocaleString(numLocale(), { maximumFractionDigits: d });
const P3 = (p, z = currentElevation()) => [p[0], p[1], p.length > 2 && Number.isFinite(p[2]) ? p[2] : z];
const select = (ed, ids) => { ed.sel.clear(); for (const id of ids) ed.sel.add(id); ed.selectionChanged(); };

// Türkçe kısaltma aynı istemdeki başka seçeneğin AutoCAD harfiyle çakışmaz (H: Height, hizalama: Z)
export const KWM = {
  object: { key: 'Object', tr: 'Nesne' }, height: { key: 'Height', tr: 'Yükseklik' }, width: { key: 'Width', tr: 'Genişlik' }, justify: { key: 'Justify', tr: 'hiZalama', id: 'justify' },
  left: { key: 'Left', tr: 'soL', id: 'left' }, center: { key: 'Center', tr: 'Merkez' }, right: { key: 'Right', tr: 'Sağ' },
  close: { key: 'Close', tr: 'Kapat' }, undo: { key: 'Undo', tr: 'Geri al' },
  rect: { key: 'Rectangular', tr: 'Dikdörtgen', id: 'rect' }, polar: { key: 'Polar', tr: 'daireSel', id: 'polar' }, yes: { key: 'Yes', tr: 'Evet' }, no: { key: 'No', tr: 'Hayır' },
};
export const KWM_SETS = [[KWM.object, KWM.height, KWM.width, KWM.justify], [KWM.left, KWM.center, KWM.right], [KWM.close, KWM.undo], [KWM.rect, KWM.polar], [KWM.yes, KWM.no]];

// ---------------------------------------------------------------- POLYSOLID
const PS = { height: 80, width: 5, justify: 'center' }; // oturum boyunca son değerler (AutoCAD varsayılanları)
/** Yol ([x,y,z] noktaları, yatay) → duvar katısı. Tek geri alma adımı */
export function polysolidCommand(doc, pts, { width = PS.width, height = PS.height, justify = PS.justify, closed = false, props = {} } = {}) {
  const N = 'POLYSOLID', bad = (m) => ({ ok: false, ids: [], msg: `${N}: ${m}` });
  const z = pts[0]?.[2] || 0, last = pts.at(-1);
  // başlangıç noktasına dönen yol kapalıdır (son nokta yinelenir): aksi halde uçlar üst üste biner
  if (!closed && pts.length > 3 && Math.hypot(last[0] - pts[0][0], last[1] - pts[0][1]) <= 1e-9 * Math.max(1, Math.abs(z), Math.abs(last[0]), Math.abs(last[1]))) { closed = true; pts = pts.slice(0, -1); }
  if (pts.some((p) => Math.abs((p[2] || 0) - z) > 1e-9 * Math.max(1, Math.abs(z)))) return bad(t('yol yatay olmalı (bütün noktalar aynı Z\'de)'));
  let r;
  try { r = wallMesh(pts, { width, height, justify, closed, z }); } catch (err) { return bad(t(err?.message || String(err))); }
  const v = meshVolume(r.mesh);
  if (!checkClosed(r.mesh).closed || Math.abs(v - r.area * Math.abs(height)) > 1e-6 * v) return bad(t('duvar katısı oluşturulamadı'));
  const ids = doc.addEntities(N, [makeSolidEntity(r.mesh, props, { op: 'polysolid', operands: [], params: { width, height, justify } })]);
  return { ok: true, ids, msg: t('{name}: katı oluşturuldu, hacim {v}', { name: N, v: f3(v, 6) }) };
}
const PATHS = ['LINE', 'LWPOLYLINE', 'POLYLINE2D', 'ARC', 'CIRCLE'];
registerCommand(['POLYSOLID', 'COKLUKATI', 'ÇOKLUKATI', 'DUVARKATI'], 'polysolid');
registerTool('polysolid', (ed) => {
  const title = 'POLYSOLID', pts = [], last0 = ed.lastPoint || [0, 0];
  const props = () => { const { isVisible: _v, ...p } = ed.newEntityProps(); return styleProps(p); };
  const make = (path, closed) => { const r = polysolidCommand(ed.doc, path, { ...PS, closed, props: props() }); if (r.ok) { ed.finishTool(); select(ed, r.ids); } msg(ed, r.msg, !r.ok); return r.ok; };
  return promptTool(ed, {
    base: () => pts.at(-1) || null,
    preview(ctx, r, c) {
      if (!pts.length) return;
      linePath(ctx, r, [...pts, c]);
      try { const { mesh } = wallMesh([...pts, c], { ...PS, height: 1 }), n = mesh.pos.length / 6; linePath(ctx, r, Array.from({ length: n + 1 }, (_, i) => [mesh.pos[(i % n) * 3], mesh.pos[(i % n) * 3 + 1]])); } catch { /* bu imleç yerinde duvar kurulamaz */ }
    },
    start(tl) {
      const num = (text, key) => prompt(ed, tl, text, distOpts(ed, tl, { title, positive: true, default: PS[key], onValue: (v) => { PS[key] = v; first(); return true; } }));
      const first = () => prompt(ed, tl, t('Başlangıç noktasını belirtin (genişlik {w}, yükseklik {h})', { w: f3(PS.width), h: f3(PS.height) }), {
        title, keywords: [KWM.object, KWM.height, KWM.width, KWM.justify],
        onPoint: (p) => { pts.push(P3(p)); next(); },
        onKeyword: (k) => {
          if (k === 'height') num(t('Yüksekliği belirtin'), 'height');
          else if (k === 'width') num(t('Genişliği belirtin'), 'width');
          else if (k === 'justify') prompt(ed, tl, t('Yol duvarın neresinde (gidiş yönüne göre)'), { title, inputKind: 'keyword', keywords: [KWM.left, KWM.center, KWM.right], default: PS.justify, onKeyword: (j) => { PS.justify = j; first(); } });
          else object();
        },
        onEnter: () => ed.finishTool(),
      });
      const object = () => prompt(ed, tl, t('Yol nesnesini seçin (çizgi, polyline, yay, daire)'), {
        title, onPoint: (p) => {
          const id = pickType(ed, p, PATHS), path = id != null ? pathOfEntity(ed.doc.items.get(id)?.e, { segments: getSysvar('VCSOLIDSEG', 64) }) : null;
          if (!path) { msg(ed, t('Burada uygun nesne yok'), true); return; }
          make(path.pts, path.closed);
        }, onEnter: () => ed.finishTool(),
      });
      const next = () => prompt(ed, tl, t('Sonraki noktayı belirtin'), {
        title, keywords: pts.length > 2 ? [KWM.close, KWM.undo] : [KWM.undo],
        onPoint: (p) => { pts.push(P3(p, pts[0][2])); next(); },
        onKeyword: (k) => { if (k === 'close') { make(pts, true); return; } pts.pop(); ed.lastPoint = pts.at(-1) || last0; if (pts.length) next(); else first(); },
        onEnter: () => { if (pts.length < 2) ed.finishTool(); else make(pts, false); },
      });
      first();
    },
  });
});
registerMenuItem({ label: t('3B katı: Çoklu katı / duvar (POLYSOLID)'), kbd: 'POLYSOLID', run: () => getHost().editor.run('POLYSOLID') });

// ---------------------------------------------------------------- 3DARRAY
export const MAX_COPIES = 20000;
/** Dikdörtgen dizi: satır (UCS Y), sütun (UCS X), kat (Z). Kaynak ilk elemandır */
export function arrayRect3(rows, cols, levels, dy, dx, dz, a = 0) {
  const c = Math.cos(a), s = Math.sin(a), M = [];
  for (let k = 0; k < levels; k++) for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) if (i || j || k) M.push(translate3(j * dx * c - i * dy * s, j * dx * s + i * dy * c, k * dz));
  return M;
}
/** Dairesel dizi: n eleman (kaynak dahil), dolgu açısı (radyan; tam turda son eleman ilkinin üzerine gelmez). rot: false ise mid noktası döner, nesne dönmez */
export function arrayPolar3(n, fill, p, d, { rotate = true, mid = [0, 0, 0] } = {}) {
  const full = Math.abs(Math.abs(fill) - 2 * Math.PI) < 1e-9, step = fill / (full ? n : n - 1), M = [];
  for (let i = 1; i < n; i++) { const R = rotate3(p, d, i * step); M.push(rotate ? R : translate3(...sub3([0, 4, 8].map((k) => R[k] * mid[0] + R[k + 1] * mid[1] + R[k + 2] * mid[2] + R[k + 3]), mid))); }
  return M;
}
/** Nesnenin en alt / en üst Z'si (kalınlık hariç) */
function zSpan(e) {
  const P = [e.startPoint, e.endPoint, e.position, e.corner1, e.corner2, e.corner3, e.corner4, ...(e.type === 'POLYLINE3D' ? e.vertices || [] : []), ...(e.type === 'SPLINE' ? [...(e.controlPoints || []), ...(e.fitPoints || [])] : [])];
  const z = ['LINE', 'POINT', '3DFACE', 'POLYLINE3D', 'SPLINE'].includes(e.type) ? P.filter(Boolean).map((p) => +(p.vertex || p).z || 0) : [getElevation(e) ?? (+e.elevation || 0)];
  return z.length ? [z.reduce((a, b) => Math.min(a, b)), z.reduce((a, b) => Math.max(a, b))] : [0, 0];
}
/** Seçimin 3B kutu ortası */
export function middle(doc, ids) {
  const boxOf = (it) => { if (!it.bbox) return null; const z = zSpan(it.e); return [it.bbox[0], it.bbox[1], z[0], it.bbox[2], it.bbox[3], z[1]]; };
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const id of ids) {
    const it = doc.items.get(id); if (!it) continue;
    const q = isSolid(it.e) ? meshBBox(solidWorldMesh(it.e)) : boxOf(it);
    if (q) for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], q[k]); b[k + 3] = Math.max(b[k + 3], q[k + 3]); }
  }
  return b[0] <= b[3] ? [0, 1, 2].map((k) => (b[k] + b[k + 3]) / 2) : [0, 0, 0];
}
export function array3Command(doc, ids, Ms) {
  if (!Ms.length) return { ok: false, ids: [], msg: t('3DARRAY: tek elemanlı dizi — değişiklik yok') };
  // birim matris: kopya kaynağın tam üstüne gelir. Öteleme ortanın kayması olarak, koordinat yuvarlamasıyla ölçülür (harita koordinatında 3 birim aralık geçerlidir)
  const o = middle(doc, ids), tol = 1e-14 * Math.max(1, ...o.map(Math.abs));
  const same = (M) => [0, 4, 8].every((r, i) => [0, 1, 2].every((k) => Math.abs(M[r + k] - (i === k ? 1 : 0)) <= 1e-9)
    && Math.abs([0, 1, 2].reduce((s, k) => s + (M[r + k] - (i === k ? 1 : 0)) * o[k], M[r + 3])) <= tol);
  if (Ms.some(same)) return { ok: false, ids: [], msg: t('3DARRAY: nesnelerin ortası eksende ve nesneler döndürülmüyor: kopyalar üst üste binerdi') };
  if (Ms.length * ids.length > MAX_COPIES) return { ok: false, ids: [], msg: t('3DARRAY: {n} kopya sınırı aşılıyor', { n: MAX_COPIES }) };
  const r = transformMany3Command(doc, '3DARRAY', ids, Ms);
  return { ...r, msg: (r.ok ? tn('{title}: {n} nesne kopyalandı', r.n, { title: '3DARRAY' }) : t('{title}: değişiklik yok', { title: '3DARRAY' })) + r.note };
}
registerCommand(['3DARRAY', '3BDIZI', '3BDİZİ'], 'array3d');
registerTool('array3d', (ed) => {
  const title = '3DARRAY', ids = [...ed.sel];
  const done = (Ms) => { const r = array3Command(ed.doc, ids, Ms); ed.finishTool(); if (r.ok) select(ed, [...ids, ...r.ids]); msg(ed, r.msg, !r.ok); };
  return promptTool(ed, {
    start(tl) {
      const count = (text, def, min, cb) => prompt(ed, tl, text, { title, inputKind: 'int', default: def, onValue: (v) => { if (!(v >= min)) msg(ed, t('En az {n} olmalı', { n: min }), true); else cb(v); return true; } });
      const dist = (n, text, cb) => { if (n < 2) { cb(0); return; } prompt(ed, tl, text, distOpts(ed, tl, { title, onValue: (v) => { if (!v) msg(ed, t('Aralık sıfır olamaz'), true); else cb(v); return true; } })); };
      const rect = () => count(t('Satır sayısını girin (Y yönü)'), 1, 1, (r) => count(t('Sütun sayısını girin (X yönü)'), 1, 1, (c) => count(t('Kat sayısını girin (Z yönü)'), 1, 1, (l) =>
        dist(r, t('Satır aralığını belirtin (Y)'), (dy) => dist(c, t('Sütun aralığını belirtin (X)'), (dx) => dist(l, t('Kat aralığını belirtin (Z)'), (dz) => {
          if (r * c * l * ids.length > MAX_COPIES + ids.length) { ed.finishTool(); msg(ed, t('3DARRAY: {n} kopya sınırı aşılıyor', { n: MAX_COPIES }), true); return; }
          done(arrayRect3(r, c, l, dy, dx, dz, ed.ucs?.a || 0));
        }))))));
      const polar = () => count(t('Eleman sayısını girin (kaynak dahil)'), 4, 2, (n) => prompt(ed, tl, t('Doldurulacak açıyı belirtin (derece; +: saat yönünün tersi)'), {
        title, inputKind: 'real', default: 360, onValue: (deg) => {
          if (!deg || Math.abs(deg) > 360) { msg(ed, t('Açı sıfır olamaz ve 360° aşamaz'), true); return true; }
          prompt(ed, tl, t('Dizilen nesneler döndürülsün mü?'), { title, inputKind: 'keyword', keywords: [KWM.yes, KWM.no], default: 'yes', onKeyword: (k) => axis(n, (deg * Math.PI) / 180, k === 'yes') });
          return true;
        },
      }));
      const axis = (n, fill, rotate) => prompt(ed, tl, t('Dönme ekseninin geçtiği noktayı belirtin'), {
        title, onPoint: (p) => {
          const a = P3(p);
          tl.base = () => a; tl.preview = (ctx, r, c) => linePath(ctx, r, [a, c]);
          prompt(ed, tl, t('Eksenin ikinci noktasını belirtin'), {
            title, defaultText: t('Z yönü'), onEnter: () => done(arrayPolar3(n, fill, a, [0, 0, 1], { rotate, mid: middle(ed.doc, ids) })),
            onPoint: (q) => { const d = sub3(P3(q, a[2]), a); if (!(Math.hypot(...d) > 0)) { msg(ed, t('Eksenin iki noktası aynı olamaz'), true); return; } done(arrayPolar3(n, fill, a, d, { rotate, mid: middle(ed.doc, ids) })); },
          });
        },
      });
      prompt(ed, tl, t('Dizi türünü seçin'), { title, inputKind: 'keyword', keywords: [KWM.rect, KWM.polar], default: 'rect', onKeyword: (k) => (k === 'polar' ? polar() : rect()) });
    },
  });
}, { needsSel: true });
registerMenuItem({ label: t('3B: 3B dizi (3DARRAY)'), kbd: '3DARRAY', run: () => getHost().editor.run('3DARRAY') });
