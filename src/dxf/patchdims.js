// Kaynak yaması: değişen ya da silinen ölçünün artık hiçbir kaydın kullanmadığı anonim görünüm bloğu (*D…). Saf mantık, DOM yok.
// Yazıcı değişen ölçüye yeni *D bloğu verir; eskisi bırakılsaydı aç → taşı → kaydet her turda dosyaya ölçü başına bir blok eklerdi.
// Çağıran: src/dxf/patchwriter.js. Belge: docs/features/dxfpatch.md
import { contentHash } from '../dxfident.js';
import { recVal } from './sourcedoc.js';

const DIMS = new Set(['DIMENSION', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION']);

/**
 * Çıkarılabilecek kaynak bloklar. Yalnız bütün başvuranları değişen / silinen ölçü olan ve taze yazımda da anılmayan bloklar döner.
 * @param {{S, F, sB, refs, containers, snap, cur: Map, fg: Map, up: Function, skip: Set, docBlocks: Set, brOf: (ad: string) => string|null}} c
 */
export function staleDimBlocks({ S, F, sB, refs, containers, snap, cur, fg, up, skip, docBlocks, brOf }) {
  const gone = new Set(); // değişen / silinen ölçü kayıtları
  for (const c of containers) for (const g of c.groups) {
    const r = S.recs[g[0]];
    if (!DIMS.has(r.type) || !r.h) continue;
    const key = c.pfx + '|' + r.h;
    if (!snap.ents.has(key)) continue;
    const e = cur.get(key);
    if (!e || (fg.has(key) && contentHash(e) !== snap.ents.get(key))) gone.add(g[0]);
  }
  if (!gone.size) return [];
  const fresh = new Set();
  for (const r of F.recs) if (DIMS.has(r.type) || r.type === 'INSERT') fresh.add(up(recVal(F, r, 2) ?? ''));
  const out = [];
  for (const b of sB) {
    const nu = up(b.name);
    if (!/^\*D/.test(nu) || skip.has(b) || (fresh.has(nu) && docBlocks.has(nu))) continue; // belgede olmayan ad (yay ölçüsünün yüklemede kaldırılan bloğu): taze yazımdaki aynı adlı blok yenidir
    const by = refs.name.get('BLOCK|' + nu) || [], br = brOf(nu);
    if (by.length && by.every((i) => gone.has(i)) && !(br && refs.h.get(br)?.some((i) => !gone.has(i)))) out.push(b);
  }
  return out;
}
