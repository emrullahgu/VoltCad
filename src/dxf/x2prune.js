// Ü2.10a: dinamik blok nesnelerinden (BLOCKVISIBILITYPARAMETER, BLOCK*ACTION…) silinen çizim nesnelerine başvuruları ayıklama — saf mantık.
// AutoCAD tanımdan nesne silinince onu görünürlük durumlarından ve eylem seçiminden çıkarır; graf ve öteki parametreler kalır.
import { normHandle } from '../dxfident.js';

const PTR = (c) => (c >= 320 && c <= 369) || (c >= 390 && c <= 399);
export const isDynParam = (t) => /^(ACDB)?BLOCK\w*(PARAMETER|ACTION|GRIP|ENTITY)$/i.test(String(t).trim());

/**
 * p: kaydın çiftleri [kod, değer, …]; dead(tutamaç) → başvurulan nesne yazılmayacak mı.
 * Sayaçlı listede (hemen önceki grup, listenin uzunluğu) girdi çıkarılır ve sayaç düşürülür; başka yerde işaretçi boş (0) olur.
 * Değişiklik yoksa null.
 */
export function pruneDynRecord(p, dead) {
  if (!isDynParam(p[0]?.[1])) return null;
  const vis = /VISIBILITYPARAMETER$/i.test(String(p[0][1]).trim());
  const i0 = p.findIndex((q) => q[0] === 100);
  if (i0 < 0) return null;
  const out = p.slice(0, i0);
  let sub = '', hit = false;
  for (let i = i0; i < p.length; i++) {
    const [c, v] = p[i];
    if (c === 100) sub = String(v).trim();
    if (c >= 1000 || !PTR(c)) { out.push(p[i]); continue; }
    let j = i; while (j < p.length && p[j][0] === c) j++;
    const run = p.slice(i, j), isDead = (q) => { const h = normHandle(q[1]); return !!h && dead(h); }, left = run.filter((q) => !isDead(q));
    if (left.length === run.length) out.push(...run);
    else {
      hit = true;
      const k = out.length - 1, n = out[k];
      if ((vis || sub === 'AcDbBlockAction') && n[0] !== 100 && !PTR(n[0]) && Number(n[1]) === run.length) { out[k] = [n[0], String(left.length), n[2]]; out.push(...left); }
      else out.push(...run.map((q) => (isDead(q) ? [q[0], '0', q[2]] : q)));
    }
    i = j - 1;
  }
  return hit ? out : null;
}
