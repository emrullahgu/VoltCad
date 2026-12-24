// Doğrusal armatürde fotometri ekseni ↔ çizim sembolü denetimi (DOM'suz): EULUMDAT'ta armatür boyu C90–C270, IES'te C0–C180
// doğrultusundadır; sembolün uzun kenarı yerel X'te ise EULUMDAT tipi 90° C0 ofseti ister. Dağılım kendiliğinden döndürülmez, bildirilir.
import { entsBBox } from '../arrays.js';
import { t } from '../i18n.js';

const RATIO = 1.5; // bundan az uzun kenar oranı "doğrusal" sayılmaz
const SKIP = new Set(['TEXT', 'MTEXT', 'ATTDEF', 'ATTRIB', 'POINT']);

/**
 * Işık yayan alanın uzun kenarı, bloğun uzun kenarına dik kalan armatürleri sayar.
 * @param {object[]} lums luminairesFromInserts çıktısı @param {object[]} instances resolveInstances çıktısı
 * @param {Map} blocks blok tanımları @param {number} [c0] luminairesFromInserts'e verilen genel C0 ofseti [°]
 * @returns {{n: number, types: string[]}}
 */
export function axisMismatch(lums, instances, blocks, c0 = 0) {
  const at = new Map(lums.map((L) => [`${L.x}|${L.y}`, L]));
  const box = new Map(), types = new Set();
  let n = 0;
  for (const I of instances || []) {
    const T = I.type, a = +T?.emitL || 0, b = +T?.emitW || 0;
    if (!(a > 0 && b > 0) || T.ph?.sym === 'rot' || Math.max(a, b) < RATIO * Math.min(a, b)) continue;
    const L = at.get(`${I.dx}|${I.dy}`);
    if (!L) continue;
    if (!box.has(L.name)) {
      let bb = null;
      try { bb = entsBBox((blocks?.get?.(L.name)?.entities || []).filter((e) => !SKIP.has(e.type)), blocks); } catch { /* ölçülemeyen blok */ }
      box.set(L.name, bb && bb.every(Number.isFinite) ? [bb[2] - bb[0], bb[3] - bb[1]] : null);
    }
    const s = box.get(L.name);
    if (!s) continue;
    const w = s[0] * Math.abs(L.e?.xScale ?? 1), h = s[1] * Math.abs(L.e?.yScale ?? 1);
    if (!(w > 0 || h > 0) || Math.max(w, h) < RATIO * Math.min(w, h)) continue;
    // C0'ın blok yerel X eksenine açısı: genel ofset + armatür ek açısı + tip ofseti
    const off = ((I.rotZ - L.a0) * L.s * 180) / Math.PI + (+c0 || 0) + (+T.c0 || 0);
    const emitAxis = off + (b > a ? 90 : 0), blockAxis = h > w ? 90 : 0;
    const d = Math.abs((((emitAxis - blockAxis) % 180) + 270) % 180 - 90); // 0…90
    if (d > 60) { n++; types.add(T.id); }
  }
  return { n, types: [...types] };
}

/** Arayüz uyarısı ('' = sorun yok) */
export function axisWarning(lums, instances, blocks, c0 = 0) {
  const r = axisMismatch(lums, instances, blocks, c0);
  return r.n ? t('{n} armatürde (tip {types}) ışık yayan alanın boyu sembolün uzun kenarına dik: dağılım 90° dönük olabilir — FOTOMETRİ tip tablosunda C0 ofsetini (90°) denetleyin', { n: r.n, types: r.types.join(', ') }) : '';
}
