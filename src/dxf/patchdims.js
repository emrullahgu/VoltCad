// Kaynak yaması: değişen ya da silinen ölçünün artık hiçbir kaydın kullanmadığı anonim görünüm bloğu (*D…). Saf mantık, DOM yok.
// Yazıcı değişen ölçüye yeni *D bloğu verir; eskisi bırakılsaydı aç → taşı → kaydet her turda dosyaya ölçü başına bir blok eklerdi.
// Çağıran: src/dxf/patchwriter.js. Belge: docs/features/dxfpatch.md
import { fingerprint } from './fingerprint.js';
import { recVal } from './sourcedoc.js';

const DIMS = new Set(['DIMENSION', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION']);

/**
 * Çıkarılabilecek kaynak bloklar. Yalnız bütün başvuranları değişen / silinen ölçü olan ve taze yazımda da anılmayan bloklar döner.
 * @param {{S, F, sB, refs, containers, snap, cur: Map, blocks: Set, fg: Map, up: Function, skip: Set, brOf: (ad: string) => string|null}} c
 */
export function staleDimBlocks({ S, F, sB, refs, containers, snap, cur, blocks, fg, up, skip, brOf }) {
  const gone = new Set(); // değişen / silinen ölçü kayıtları
  for (const c of containers) for (const g of c.groups) {
    const r = S.recs[g[0]];
    if (!DIMS.has(r.type) || !r.h) continue;
    const key = c.pfx + '|' + r.h;
    if (!snap.ents.has(key)) continue;
    const e = cur.get(key);
    if (!e || (fg.has(key) && fingerprint(e) !== snap.ents.get(key))) gone.add(g[0]);
  }
  // silinen paftanın bloğuyla birlikte çıkan ölçüler: görünüm bloğu kalsaydı yay uzunluğu ölçüsü modelde geri kurulurdu
  for (const b of skip) if (/^\*paper_space/i.test(b.name)) for (const g of b.groups) if (DIMS.has(S.recs[g[0]].type)) gone.add(g[0]);
  if (!gone.size) return [];
  const fresh = new Set();
  for (const r of F.recs) if (DIMS.has(r.type) || r.type === 'INSERT') fresh.add(up(recVal(F, r, 2) ?? ''));
  const out = [];
  for (const b of sB) {
    const nu = up(b.name);
    if (!/^\*D/.test(nu) || skip.has(b)) continue;
    const by = refs.name.get('BLOCK|' + nu) || [], br = brOf(nu);
    // Yay uzunluğu ölçüsünün bloğu yüklemede çizimden çıkar (src/dxfcompat.js); taze yazım aynı adı başka ölçüye verir: ad çakışması
    // başvuru sayılmaz. Blok kalsaydı içindeki işaretten silinen / taşınan ölçü eski yerinde geri gelirdi.
    if (fresh.has(nu) && (blocks.has(nu) || !by.length || by.some((i) => S.recs[i].type !== 'ARC_DIMENSION'))) continue;
    if (by.length && by.every((i) => gone.has(i)) && !(br && refs.h.get(br)?.some((i) => !gone.has(i)))) out.push(b);
  }
  return out;
}
