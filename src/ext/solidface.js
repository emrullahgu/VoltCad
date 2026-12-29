// PRESSPULL (YUZCEK): katının düz yüzünü dışa çeker ya da içe iter · CONVTOSOLID (KATIYACEVIR): kapalı yüz ağını / kalınlıklı
// kapalı nesneyi katıya çevirir. Çekirdek: src/kernel3d/face.js, csg.js. Belge: docs/features/kernel3d.md
import { registerCommand, registerTool, registerMenuItem, getSysvar, getHost } from '../ext-api.js';
import { newId } from '../editor.js';
import { prompt, promptTool } from '../prompt.js';
import { msg } from '../commands/util.js';
import { runSolidJob, cancelled, isAborted, partsOverlap } from '../solidjob.js';
import { isSolid, isSolidProfile, makeSolidEntity, setAnalytic, extrudeSolid, solidWorldMesh, sharedKernel, styleProps } from '../kernel3d/api.js';
import { encodeMesh, makeMesh, meshBBox, meshVolume, checkClosed, splitShells } from '../kernel3d/mesh.js';
import { healMesh, toleranceOf } from '../kernel3d/csg.js';
import { faceAt, topFaceAt, faceRegion, facePrism } from '../kernel3d/face.js';
import { isPolyMeshEntity, polyMeshWorld } from '../acis/doc.js';
import { ocsSign } from '../model3d.js';
import { hasBrep, dropBrep } from '../brep/entity.js';
import { isAcisSolid, isSolidLike, solidOf, acisNote } from '../acis/solid.js';
import { t, tn, numLocale } from '../i18n.js';

const clone = (o) => structuredClone(o);
const f3 = (v, d = 6) => (+(+v).toFixed(d)).toLocaleString(numLocale(), { maximumFractionDigits: d });
const report = (ed, r) => { if (r.ok) { ed.sel.clear(); for (const id of r.ids) ed.sel.add(id); ed.selectionChanged(); } msg(ed, r.msg, !r.ok); };

/**
 * Noktadaki katı yüzü. Z'li nokta yüzün üstünde olmalı; Z'siz nokta (plan) en üstteki yüzü bulur. only: yalnız bu katı
 * @returns {{id, tri, n, area}|{error: string}}
 */
export function findFace(doc, p, only = null) {
  const has = p.length > 2 && Number.isFinite(p[2]);
  let best = null, edge = false, locked = false;
  for (const [id, it] of doc.items) {
    if (!isSolidLike(it.e) || (only != null && id !== only) || !doc.isVisible(it)) continue;
    let m;
    try { m = solidWorldMesh(solidOf(it.e)); } catch { continue; } // çözülemeyen ACIS katısı
    const b = meshBBox(m);
    if (!b || p[0] < b[0] - 1 || p[0] > b[3] + 1 || p[1] < b[1] - 1 || p[1] > b[4] + 1) if (!has) continue;
    const f = has ? faceAt(m, p, Math.max(toleranceOf(b, 1000), 1e-9)) : topFaceAt(m, p[0], p[1]);
    if (!f) continue;
    if (doc.isLocked(it)) { locked = true; continue; }
    if (f.edge) { edge = true; continue; }
    if (!best || (!has && f.z > best.z)) best = { id, m, tri: f.tri, z: f.z };
  }
  if (!best) return { error: edge ? t('Nokta birden çok yüzün sınırında: yüzün içinden bir nokta verin') : locked ? t('Katı kilitli katmanda') : t('Bu noktada katı yüzü yok') };
  return { id: best.id, tri: best.tri, ...faceRegion(best.m, best.tri) };
}

/** PRESSPULL: face (findFace sonucu) yüzünü h kadar taşır (+ dışa, − içe). Nesnenin kimliği korunur; tek geri alma adımı. */
export async function presspullCommand(doc, face, h, { signal = null, kernel = sharedKernel() } = {}) {
  const N = 'PRESSPULL', src = doc.items.get(face.id)?.e, e = isSolidLike(src) ? solidOf(src) : null, fail = (m) => ({ ok: false, ids: [], msg: `${N}: ${m}` });
  if (!isSolid(e)) return fail(t('Bu noktada katı yüzü yok'));
  if (!(Math.abs(+h) > 0)) return fail(t('Yükseklik sıfır olamaz'));
  const m = solidWorldMesh(e);
  if (!checkClosed(m).closed) return fail(t('Katı kapalı hacim değil (açık yüzey); işlem yapılamadı'));
  let r;
  try { r = await kernel.run('boolean', { kind: h > 0 ? 'union' : 'subtract', meshes: [m, facePrism(m, face, +h)] }); } catch (err) { return isAborted(signal) ? cancelled(N) : fail(err?.message || err); }
  if (isAborted(signal)) return cancelled(N);
  if (doc.items.get(face.id)?.e !== src) return fail(t('işlem sırasında çizim değişti — yeniden deneyin'));
  if (!r.mesh.tri.length) return fail(t('Katının tamamı silinirdi; çizim değiştirilmedi'));
  if (!r.closed) return fail(t('sonuç kapalı bir hacim olmadı (yüzeylerde açıklık kaldı)'));
  const v0 = meshVolume(m), v1 = meshVolume(r.mesh), a = dropBrep(clone(e));
  if (Math.abs(v1 - v0) <= 1e-12 * v0) return fail(t('Katı değişmedi'));
  delete a._xf;
  a.mesh = encodeMesh(r.mesh); a.history = { op: 'presspull', operands: [e.uid].filter(Boolean), params: { h: +h } };
  doc.commit(N, [{ id: face.id, before: clone(src), after: a }]);
  return { ok: true, ids: [face.id], msg: t('PRESSPULL: yüz {h} taşındı, hacim {v0} → {v1}', { h: f3(h, 4), v0: f3(v0), v1: f3(v1) }) + (hasBrep(e) ? tn(' — {n} katının kesin B-rep verisi korunamadı (ağ katısı olarak kaldı)', 1) : '') + acisNote([src]) };
}
registerCommand(['PRESSPULL', 'YUZCEK', 'YÜZÇEK'], 'solidPresspull');
registerTool('solidPresspull', (ed) => {
  const title = 'PRESSPULL';
  let tl;
  const got = (p, only) => {
    const f = findFace(ed.doc, p, only);
    if (f.error) { msg(ed, f.error, true); return; }
    tl.onFace = null;
    prompt(ed, tl, t('Yüz {a} alanlı. Mesafeyi belirtin (+ dışa, − içe)', { a: f3(f.area, 3) }), {
      title, inputKind: 'real',
      onValue: (h) => { if (!h) { msg(ed, t('Yükseklik sıfır olamaz'), true); return true; } runSolidJob(ed, tl, title, (signal) => presspullCommand(ed.doc, f, h, { signal }), report); return true; },
      onEnter: () => ed.finishTool(),
    });
  };
  return promptTool(ed, {
    start(x) {
      tl = x;
      tl.onFace = (hit) => got(hit.p, hit.id); // 3B görünümde yüze tıklama (src/ext/pick3d.js)
      prompt(ed, tl, t('Katının yüzüne tıklayın (3B görünümde her yüz, planda üst yüz) ya da x,y,z yazın'), { title, onPoint: (p) => got(p, null), onEnter: () => ed.finishTool() });
    },
  });
});
registerMenuItem({ label: t('3B katı: Yüzü çek / it (PRESSPULL)'), kbd: 'PRESSPULL', run: () => getHost().editor.run('PRESSPULL') });

// ---------------------------------------------------------------- CONVTOSOLID
const P = (q) => [q.x, q.y, +q.z || 0];
const isFace = (e) => e?.type === '3DFACE';
const polyMesh = (e) => (isPolyMeshEntity(e) ? polyMeshWorld(e) : null); // POLYFACE, M×N ağ, MESH (taşınmışsa yeni yerinde)
const thick = (e) => !!e?.thickness && isSolidProfile(e);
export const convertible = (e) => isAcisSolid(e) || isFace(e) || thick(e) || !!polyMesh(e);

/** Seçili 3DFACE'ler birlikte tek ağ, her POLYFACE ve her kalınlıklı kapalı nesne ayrı katı olur. Açık ağ çevrilmez. */
export async function convToSolidCommand(doc, ids, { signal = null, delobj = getSysvar('DELOBJ', 3), segments = getSysvar('VCSOLIDSEG', 64), kernel = sharedKernel() } = {}) {
  const N = 'CONVTOSOLID', src = ids.map((id) => [id, doc.items.get(id)?.e]).filter(([, e]) => convertible(e));
  if (!src.length) return { ok: false, ids: [], msg: t('CONVTOSOLID: 3DSOLID, 3DFACE, ağ (POLYFACE, MESH) ya da kalınlığı olan kapalı nesne seçin') };
  const jobs = [], errs = [], faces = src.filter(([, e]) => isFace(e));
  if (faces.length) {
    const pos = [], tri = [];
    for (const [, e] of faces) {
      const c = [e.corner1, e.corner2, e.corner3, e.corner4 || e.corner3].map(P), k = pos.length / 3;
      for (const q of c) pos.push(...q);
      tri.push(k, k + 1, k + 2, k, k + 2, k + 3);
    }
    jobs.push({ from: faces, mesh: makeMesh(pos, tri) });
  }
  for (const x of src) if (!isFace(x[1])) jobs.push({ from: [x], mesh: isAcisSolid(x[1]) ? null : polyMesh(x[1]) });
  const changes = [], out = [];
  let vol = 0;
  for (const j of jobs) {
    if (isAborted(signal)) return cancelled(N);
    const e = j.from[0][1];
    let mesh, exact = null;
    try {
      if (isAcisSolid(e)) { mesh = solidWorldMesh(solidOf(e, segments)); } else if (j.mesh) mesh = healMesh(j.mesh); else { const r = await extrudeSolid(e, e.thickness * ocsSign(e), { segments, kernel, signal }); mesh = r.mesh; exact = r.exact || null; }
    } catch (err) { if (isAborted(signal)) break; errs.push(String(err?.message || err)); continue; }
    const c = checkClosed(mesh);
    if (!mesh.tri.length || !c.closed) { errs.push(t('yüzler kapalı bir hacim oluşturmuyor ({n} açık kenar)', { n: c.boundary + c.nonManifold })); continue; }
    try {
      if (j.mesh && await partsOverlap(splitShells(mesh), { nested: true, kernel, signal })) { errs.push(t('kapalı yüzeyler birbirini kesiyor, ortak hacim iki kez sayılırdı')); continue; }
    } catch (err) { if (isAborted(signal)) break; errs.push(String(err?.message || err)); continue; }
    const id = newId(); out.push(id); vol += exact?.volume ?? meshVolume(mesh);
    changes.push({ id, before: null, after: setAnalytic(makeSolidEntity(mesh, styleProps(e), { op: 'import', operands: j.from.slice(0, 64).map(([, q]) => q.uid).filter(Boolean) }), exact) });
    if (delobj) for (const [i, q] of j.from) changes.push({ id: i, before: clone(q), after: null });
  }
  if (isAborted(signal)) return cancelled(N);
  if (src.some(([id, e]) => doc.items.get(id)?.e !== e)) return { ok: false, ids: [], msg: `${N}: ` + t('işlem sırasında çizim değişti — yeniden deneyin') };
  const tail = errs.length ? ' — ' + [...new Set(errs)].join('; ') : '';
  if (!out.length) return { ok: false, ids: [], msg: t('CONVTOSOLID: katı oluşturulamadı') + tail };
  const done = acisNote(jobs.flatMap((j) => j.from.map(([, e]) => e)).filter((e) => isAcisSolid(e) && changes.some((c) => c.after?.history.operands.includes(e.uid))));
  doc.commit(N, changes);
  return { ok: true, ids: out, msg: t('CONVTOSOLID: {n} katı, toplam hacim {v}', { n: out.length, v: f3(vol) }) + tail + done };
}
registerCommand(['CONVTOSOLID', 'KATIYACEVIR', 'KATIYAÇEVİR'], 'convToSolid');
registerTool('convToSolid', (ed) => {
  const ids = [...ed.sel];
  let tl;
  queueMicrotask(() => { if (ed.tool === tl) runSolidJob(ed, tl, 'CONVTOSOLID', (signal) => convToSolidCommand(ed.doc, ids, { signal }), report); });
  return (tl = { prompt: 'CONVTOSOLID' });
}, { needsSel: true });
registerMenuItem({ label: t('3B katı: Katıya çevir (CONVTOSOLID)'), kbd: 'CONVTOSOLID', run: () => getHost().editor.run('CONVTOSOLID') });
