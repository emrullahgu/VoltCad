// DXF yamasında blok yeniden adlandırma (src/dxf/patchwriter.js). Öncesinde eski blok "silinen", yenisi "eklenen" sayılıyordu: blok kaydının
// uzantı sözlüğü ve XDATA'sı yitiyor, dinamik blok statik kopyaya dönüyor, örnekleri başvurduğu için eski adlı blok da dosyada kalıyordu. Saf modül.
import { sourceTables, nameKey, recVal } from './sourcedoc.js';
import { normHandle } from '../dxfident.js';

/**
 * Adı değişen bloklar (blok kaydı tutamacından tanınır; yalnız harf büyüklüğü değişen, takas edilen ve eski adı yeni bloğa verilenler dahil)
 * ayrıştırılmış kaynakta S YERİNDE yeniden adlandırılır; fark hesabı için anahtarları yeni ada çevrilmiş durum görüntüsü döner (değişiklik
 * yoksa snap'in kendisi). refs: 2 grubu blok adı olan türler
 */
export function renameSourceBlocks(doc, S, snap, refs) {
  const own = new Map(); // tutamaç → belgedeki ad; aynı tutamacı taşıyan ikinci blok (başka çizimden kopya) varsa belirsizdir
  for (const [n, b] of doc.blocks || []) { const h = normHandle(b?.handle); if (h) own.set(h, own.has(h) ? null : n); }
  const names = new Set(), ren = new Map(); // ESKİ → yeni ad
  for (const i of sourceTables(S).find((t) => t.name === 'BLOCK_RECORD')?.recs || []) {
    const old = nameKey(recVal(S, S.recs[i], 2)), n = own.get(S.recs[i].h), was = snap.bnames?.get(old);
    names.add(old);
    if (n && was != null && n !== was && !old.startsWith('*') && !n.startsWith('*') && !(snap.blocks.get(old)?.flags & 4)) ren.set(old, n);
  }
  for (let again = true; again;) { again = false; for (const [old, n] of ren) { const k = nameKey(n); if (k !== old && (names.has(k) || snap.blocks.has(k)) && !ren.has(k)) { ren.delete(old); again = true; } } } // yeni ad kaynakta dolu
  if (!ren.size) return snap;
  for (const r of S.recs) {
    const block = r.type === 'BLOCK';
    if (!block && r.type !== 'BLOCK_RECORD' && !refs.has(r.type)) continue;
    for (let k = r.s + 1; k < r.e; k++) {
      if (S.code[k] >= 1000) break;
      if (S.code[k] !== 2 && !(block && S.code[k] === 3)) continue;
      const to = ren.get(nameKey(S.vl[k]));
      if (to != null) S.vl[k] = to;
      if (!block) break;
    }
  }
  // 'b|AD|H' ve 'b|AD' anahtarları
  const key = (k) => { if (typeof k !== 'string' || !k.startsWith('b|')) return k; const j = k.lastIndexOf('|'), whole = ren.get(k.slice(2)); if (whole != null) return 'b|' + nameKey(whole); const to = j > 2 ? ren.get(k.slice(2, j)) : null; return to != null ? 'b|' + nameKey(to) + k.slice(j) : k; };
  const map = (m, val = (v) => v) => m && new Map([...m].map(([k, v]) => [key(k), val(v)]));
  return { ...snap, renamed: ren, ents: map(snap.ents), bare: map(snap.bare), parts: map(snap.parts, key), blocks: new Map([...snap.blocks].map(([k, v]) => [ren.has(k) ? nameKey(ren.get(k)) : k, v])),
    ...(snap.x2 ? { x2: { ...snap.x2, order: map(snap.x2.order) } } : {}) };
}
