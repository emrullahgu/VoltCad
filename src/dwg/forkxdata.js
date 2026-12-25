// Çatal LibreDWG'nin (0.14) R2000 yazımında bozulan XDATA'nın DWG baytlarında düzeltilmesi — saf mantık.
// Birden çok uygulamalı kayıtta (1001 A … 1001 B …) yazıcı bütün veriyi ilk uygulamanın altına koyar: katman açıklaması
// AcCmTransparency'nin, başka programın verisi VOLTCAD'in verisi olur ve okuyan program onu bulamaz. Veri baytları doğrudur;
// yalnız uygulama sınırları kaynak DXF'e göre yeniden konur. Belge: docs/features/dwgwrite.md
import { InplaceR2000 } from './inplace/edit.js';
import { writeR2000 } from './inplace/r2000file.js';

const up = (s) => String(s ?? '').trim().toUpperCase();
/** EED öğesinin (R2000) toplam bayt sayısı; tanınmayan kod: 0 */
function itemSize(d, i) {
  const c = d[i];
  if (c === 0) return 4 + d[i + 1]; // uzunluk, kod sayfası (2), metin
  if (c === 2) return 2;
  if (c === 3 || c === 5) return 9;
  if (c === 4) return 2 + d[i + 1];
  if (c >= 10 && c <= 15) return 25;
  if (c >= 40 && c <= 42) return 9;
  return c === 70 ? 3 : c === 71 ? 5 : 0;
}
/** DXF öğeleri → beklenen EED kodları (1010 / 1020 / 1030 tek noktadır) */
const codesOf = (items) => items.filter(([c]) => !(c >= 1020 && c <= 1039)).map(([c]) => c - 1000);

/** Birleşik veriyi uygulamalara ayırır; kaynakla birebir örtüşmüyorsa null */
export function splitEed(data, apps) {
  const out = [];
  let i = 0;
  for (const a of apps) {
    const from = i;
    for (const c of a.codes) {
      const n = data[i] === c ? itemSize(data, i) : 0;
      if (!n || i + n > data.length) return null;
      i += n;
    }
    if (i > from) out.push({ app: a.app, data: data.slice(from, i) });
  }
  return i === data.length ? out : null;
}

/**
 * @param {Uint8Array} bytes çatal çıktısı
 * @param {object} scan scanDxf(ön-işlenmiş DXF): tutamaçlar DWG'dekilerle aynıdır
 * @returns {{bytes: Uint8Array, fixed: number, left: number}} left: ayrılamayan kayıt sayısı
 */
export function fixForkXdata(bytes, scan) {
  const todo = [], visit = (r) => { if (!r) return; let n = 0; for (const p of r.pairs) if (p[0] === 1001) n++; if (n > 1) todo.push(r); r.children?.forEach(visit); visit(r.seqend); };
  for (const T of scan.tables.values()) (T.records || []).forEach(visit);
  for (const b of scan.blocks) { visit(b.block); b.ents.forEach(visit); visit(b.endblk); }
  scan.entities.forEach(visit); (scan.objects || []).forEach(visit);
  if (!todo.length) return { bytes, fixed: 0, left: 0 };
  const S = new InplaceR2000(bytes), ids = new Map();
  for (const r of scan.tables.get('APPID')?.records || []) if (r.type === 'APPID' && r.handle) ids.set(up(r.s(2)), parseInt(r.handle, 16));
  let fixed = 0, left = 0;
  for (const r of todo) {
    const h = parseInt(r.handle, 16);
    if (!(h > 0) || !S.rec(h)) continue; // R2000'e yazılmayan kayıt
    try {
      const was = S.open(h).o.eed || [], apps = r.xdata().map((x) => ({ app: ids.get(up(x.app)), codes: codesOf(x.items) })).filter((a) => a.codes.length);
      if (apps.length < 2 || was.length >= apps.length) continue;
      const eed = was.length === 1 && apps.every((a) => a.app > 0) ? splitEed(was[0].data, apps) : null;
      if (!eed) { left++; continue; }
      S.modify(h, (o) => { o.eed = eed; }); fixed++;
    } catch { left++; }
  }
  if (!fixed) return { bytes, fixed, left };
  return { bytes: writeR2000(S.doc, { replace: S.replace }).bytes, fixed, left };
}
