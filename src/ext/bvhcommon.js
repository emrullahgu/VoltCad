// Ortak BVH ve ışın sorgu işçisi — arayüz bağlantısı (Dalga 3, bvhcommon). Saf mantık: src/geom/bvh.js,
// src/geom/bvhservice.js; işçi: src/geom/bvhworker.js. Belge: docs/features/bvhcommon.md
//   RADBVH  (sistem değişkeni, kayıt defteri): 0 radyozite kendi BVH'sini kullanır (varsayılan), 1 ortak BVH (sonuç aynı)
//   BVHTEST / BVHSINA: işçi üzerinden örnek sahnede (genel, kurgusal veri) ışın sorgusu + kaba kuvvet karşılaştırması
//   registerBvhService: tek örnek istemci (ilk kullanımda işçi açılır)
import { registerCommand, registerAction, registerSysvar, registerBvhService, getHost } from '../ext-api.js';
import { createBvhClient } from '../geom/bvhservice.js';
import { raycastBrute } from '../geom/bvh.js';
import { t } from '../i18n.js';

registerSysvar('RADBVH', {
  type: 'int', init: 0, values: [0, 1], scope: 'registry',
  desc: t('Radyozite görünürlük BVH\'si: 0 yerleşik, 1 ortak BVH (src/geom/bvh.js; aynı sonuç, büyük sahnede hızlı)'),
});

let client = null;
registerBvhService(() => client || (client = createBvhClient()));

/** Tohumlu kurgusal sahne: rastgele üçgen bulutu (sınama içindir, gerçek veri değildir) */
function sampleScene(m, seed = 7) {
  let s = seed >>> 0;
  const R = () => { s = (s + 0x6d2b79f5) >>> 0; let tv = s; tv = Math.imul(tv ^ (tv >>> 15), tv | 1); tv ^= tv + Math.imul(tv ^ (tv >>> 7), tv | 61); return ((tv ^ (tv >>> 14)) >>> 0) / 4294967296; };
  const tris = new Float64Array(9 * m);
  for (let i = 0; i < m; i++) {
    const c = [R() * 50, R() * 50, R() * 50];
    for (let v = 0; v < 3; v++) for (let a = 0; a < 3; a++) tris[9 * i + 3 * v + a] = c[a] + (R() - 0.5) * 1.5;
  }
  const k = 2000, rays = new Float64Array(6 * k);
  for (let i = 0; i < 6 * k; i++) rays[i] = i % 6 < 3 ? R() * 50 : R() - 0.5;
  return { tris, rays };
}

registerCommand(['BVHTEST', 'BVHSINA'], 'bvhtest');
registerAction('bvhtest', async () => {
  const H = getHost();
  try {
    const C = client || (client = createBvhClient());
    const { tris, rays } = sampleScene(20000);
    const ref = tris.slice(), rr = rays.slice();
    const t0 = performance.now();
    const b = await C.build('__bvhtest', tris);
    const t1 = performance.now();
    const r = await C.raycast('__bvhtest', rays);
    const t2 = performance.now();
    let bad = 0;
    for (let i = 0; i < 200; i++) {
      const h = raycastBrute(ref, [rr[6 * i], rr[6 * i + 1], rr[6 * i + 2]], [rr[6 * i + 3], rr[6 * i + 4], rr[6 * i + 5]]);
      if ((h ? h.tri : -1) !== r.tri[i]) bad++;
    }
    await C.drop('__bvhtest');
    H.toast(t('BVH ({v}): {triangles} üçgen, {nodes} düğüm, kurulum {v2} ms; 2000 ışın {v3} ms; kaba kuvvet farkı {bad}/200', { v: C.mode === 'worker' ? t('işçi') : t('satır içi'), triangles: b.stats.triangles, nodes: b.stats.nodes, v2: (t1 - t0).toFixed(0), v3: (t2 - t1).toFixed(0), bad }));
  } catch (err) {
    H.toast(t('BVH sınaması başarısız: {message}', { message: err?.message || err }));
  }
});
