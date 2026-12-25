// Dosya uyumu: R12 (AC1009) ve öncesi DXF'lerde POLYLINE'ın alt sınıf işareti (100) yoktur; türü yalnız 70 bayrağı söyler.
// LibreDWG hepsini 2B sayar: 3B çoklu çizgi (8) ilk köşenin kotuna yassılır, çokgen ağı (16) düz çizgiye döner,
// çok yüzlü ağın (64) köşeleri hiç gelmezdi. Burada 3B çizgi doğru türe çevrilir, ağlar ham gövdeyle saklanır.

import { moveRaw } from './rawmove.js';

const up = (s) => String(s ?? '').trim().toUpperCase();
const int = (r, c) => { const p = r.find((x) => x[0] === c); return (p && parseInt(p[1], 10)) || 0; };
const isSpace = (n) => /^[*$](model|paper)_space/i.test(n || '');
const keyOf = (n) => (!n || isSpace(n) ? '' : up(n));

/** İşaretsiz kayda alt sınıf işaretlerini ekler: tutamaç / ortak alanlar AcDbEntity'ye, gerisi `classes`e */
function mark(rec, classes) {
  if (rec.some((p) => p[0] === 100)) return rec;
  const common = new Set([6, 8, 48, 60, 62, 67, 370, 420, 430, 440]), head = [], ent = [], own = [];
  let xd = rec.findIndex((p) => p[0] === 1001); if (xd < 0) xd = rec.length;
  for (let i = 1; i < xd; i++) (rec[i][0] === 5 || rec[i][0] === 330 ? head : common.has(rec[i][0]) ? ent : own).push(rec[i]);
  return [rec[0], ...head, [100, 'AcDbEntity'], ...ent, ...classes.map((c) => [100, c]), ...own, ...rec.slice(xd)];
}
/** R12 ağ POLYLINE'ı mı (işaretsiz, 70 & 16 ya da 64) */
export const isOldMesh = (t, rec) => t === 'POLYLINE' && (int(rec, 70) & 80) !== 0 && !rec.some((p) => p[0] === 100);
export const markMesh = (rec) => mark(rec, [int(rec, 70) & 64 ? 'AcDbPolyFaceMesh' : 'AcDbPolygonMesh']);
/** Ağın köşesi / SEQEND'i. flags: POLYLINE'ın 70 değeri */
export function markMeshSub(rec, flags) {
  if (up(rec[0][1]) !== 'VERTEX') return mark(rec, []);
  if (!(flags & 64)) return mark(rec, ['AcDbVertex', 'AcDbPolygonMeshVertex']);
  const f = int(rec, 70);
  return mark(rec, f & 128 && !(f & 64) ? ['AcDbFaceRecord'] : ['AcDbVertex', 'AcDbPolyFaceMeshVertex']);
}

/**
 * Dönüştürücü çıktısı: 3B çizgileri çevirir, taranan ağları (old: [{blk, info}], dosya sırasıyla) varlıklarına bağlar.
 * Tutamaçsız dosyada eşleme aynı kapsayıcıdaki sırayla yapılır. ents: pass.ents
 */
export function fixOldPolylines(db, old, ents) {
  const q = new Map();
  for (const o of old || []) { const k = keyOf(o.blk); if (!q.has(k)) q.set(k, []); q.get(k).push(o.info); }
  const done = new Set();
  const visit = (list, k) => {
    for (const e of list || []) {
      if (e?.type !== 'POLYLINE2D' || done.has(e)) continue;
      done.add(e);
      if (e.flag & 80 && old?.length) {
        const info = q.get(k)?.shift();
        if (!info || e.handle == null) continue;
        e.type = 'POLYLINE';
        for (const f of ['vertices', 'flag', 'elevation', 'startWidth', 'endWidth', 'smoothType', 'thickness', 'extrusionDirection', 'meshMVertexCount', 'meshNVertexCount', 'surfaceMDensity', 'surfaceNDensity', '_seq']) delete e[f];
        ents[up(e.handle)] = info;
      } else if (e.flag & 8) {
        e.type = 'POLYLINE3D';
        for (const f of ['elevation', 'thickness', 'meshMVertexCount', 'meshNVertexCount', 'surfaceMDensity', 'surfaceNDensity']) delete e[f];
        for (const v of e.vertices || []) for (const f of ['bulge', 'startWidth', 'endWidth', 'tangentDirection']) delete v[f];
      }
    }
  };
  visit(db.entities, '');
  for (const b of db.tables?.BLOCK_RECORD?.entries || []) visit(b.entities, keyOf(b.name));
}

/** Ham ağın R12'ye yazılacak kayıtları {raw, sub} ya da null (ağ değil / dönüşümü ifade edilemiyor) */
function meshRecs(e) {
  const { raw, sub } = (e?.type === 'POLYLINE' && e._pass) || {};
  if (!raw || !sub?.length || !(int(raw, 70) & 80)) return null;
  return e._xf ? moveRaw('POLYLINE', raw, sub, e._xf) : { raw, sub };
}
export const canWriteR12Mesh = (e) => !!meshRecs(e);
/** Ağı R12 POLYLINE + VERTEX olarak yazar; yazılamazsa false (çağıran patlatır). common: dxfwriter.js */
export function writeR12Mesh(w, e, common) {
  const m = meshRecs(e);
  if (!m) return false;
  const put = (rec, type) => {
    common(w, type, e);
    for (const [c, v] of rec) if ((c >= 10 && c <= 42 && c !== 39) || (c >= 70 && c <= 75) || c === 66) w.g(c, String(v).trim());
  };
  put(m.raw, 'POLYLINE');
  for (const r of m.sub) if (up(r[0]?.[1]) === 'VERTEX') put(r, 'VERTEX');
  common(w, 'SEQEND', e);
  return true;
}
