// Dosyadan gelen (blok grafikli) ölçünün *D bloğundaki değer yazısı — saf mantık (geometry.js kullanır).
// Ölçü ölçeklenince ya da metni değişince blok içindeki sayı da güncellenir; AutoCAD yeniden ürettiğinde aynı değeri yazar.
import { dimIsUnit, dimLengthText, parseLength } from './units.js';

const NUM_RE = /\d+(?:[.,]\d+)?/g;
/** MTEXT biçim kodlarının (\H2.5x; \A1; \C1; …) içindeki sayılar değer sayılmaz: aynı uzunlukta boşlukla örtülür */
const maskCodes = (s) => s.replace(/\\[HWQTACLFfpS][^;\\{}]*;/g, (m) => ' '.repeat(m.length)).replace(/\\[Pp~]/g, '  ');

export function formatDim(v, dec, sep, trim) {
  let s = v.toFixed(Math.max(0, Math.min(8, dec)));
  if (trim && s.includes('.')) s = s.replace(/\.?0+$/, '');
  return sep === ',' ? s.replace('.', ',') : s;
}

/** Metinde ölçülen değeri (m) gösteren sayı: {i, s, dec, sep, trim} ya da null */
export function findValue(text, m, dd = null) {
  const masked = maskCodes(String(text ?? ''));
  NUM_RE.lastIndex = 0;
  let q;
  while ((q = NUM_RE.exec(masked))) {
    const s = q[0], sep = s.includes(',') ? ',' : '.', dec = (s.split(/[.,]/)[1] || '').length;
    const v = Number(s.replace(',', '.'));
    if (Math.abs(v - Math.abs(m)) <= 0.5000001 * 10 ** -dec + 1e-9 * Math.abs(m)) {
      const D = Number.isInteger(dd?.dec) && dd.dec >= 0 ? Math.max(dec, dd.dec) : dec || 2;
      return { i: q.index, s, dec: D, sep: dec ? sep : dd?.sep === ',' ? ',' : '.', trim: dec < D };
    }
  }
  return null;
}

// fit-inç / kesir değeri; kesir yığılmış da olabilir: 6{\\H0.7x;\\S1/2;}"
const UNIT_RE = /(?:\d+(?:\.\d+)?'-?\s*)?(?:\d+(?:[.,]\d+)?(?:E[+-]\d+)?)?(?:\s*(?:\{?\\[HA][^;{}]*;)*\\S\s*\d+\s*[/#^]\s*\d+;\}?|(?<=\d)\s+\d+\/\d+|(?<!\d)\d+\/\d+)?"?/g;
/** Bilimsel / mühendislik / mimari / kesirli değer yazısı (dd.lunit): findValue ile aynı dönüş, dec = hane */
export function findUnitValue(text, m, dd) {
  const T = String(text ?? ''), arch = dd.lunit >= 4, dec = Number.isInteger(dd.dec) && dd.dec >= 0 ? dd.dec : arch ? 4 : 2;
  const tol = (arch ? 0.5 / 2 ** dec : dd.lunit === 1 ? 0.5 * 10 ** (Math.floor(Math.log10(Math.abs(m) || 1)) - dec) : 0.5 * 10 ** -dec) * 1.0001 + 1e-9 * Math.abs(m);
  const u = { lunits: dd.lunit === 1 || dd.lunit === 5 ? 5 : 4 };
  for (const q of T.matchAll(UNIT_RE)) {
    const s = q[0].replace(/\s+$/, '');
    if (!/\d/.test(s) || /\\[HWQTACLFfp][^;]*$/.test(T.slice(0, q.index))) continue;
    const plain = s.replace(/\{?(?:\\[HA][^;{}]*;)*\\S\s*(\d+)\s*[/#^]\s*(\d+);\}?/, ' $1/$2').replace(/(\d),(\d)/, '$1.$2').trim();
    if (Math.abs(parseLength(plain, u) - Math.abs(m)) <= tol) return { i: q.index, s, dec, sep: dd.sep === ',' || (/\d,\d/.test(s) && !arch) ? ',' : '.', trim: false, lunit: dd.lunit };
  }
  return null;
}

/**
 * Blok varlıklarındaki değer yazısını günceller (ents yerinde değişir). from / to: {text: kullanıcı metni, m: gösterilen değer (DIMLFAC dahil)}.
 * @returns {boolean} bulundu mu
 */
export function retextDim(ents, from, to, dd = null) {
  const norm = (s) => (s && s !== '<>' ? s : '<>');
  const t0 = norm(from.text), t1 = norm(to.text);
  if (t0 === t1 && (!t0.includes('<>') || Math.abs(from.m - to.m) <= 1e-9 * Math.max(1, Math.abs(from.m)))) return true;
  for (const e of ents || []) {
    if ((e?.type !== 'MTEXT' && e?.type !== 'TEXT') || typeof e.text !== 'string') continue;
    let old = t0, val = null;
    if (t0.includes('<>')) { val = dimIsUnit(dd?.lunit) ? findUnitValue(e.text, from.m, dd) : findValue(e.text, from.m, dd); if (!val) continue; old = t0.replace('<>', () => val.s); }
    const f = val || { dec: Number.isInteger(dd?.dec) && dd.dec >= 0 ? dd.dec : 2, sep: dd?.sep === '.' ? '.' : ',', trim: true };
    const num = dimIsUnit(dd?.lunit) ? dimLengthText(Math.abs(to.m), dd.lunit, f.dec, f.sep, dd.zin) : formatDim(Math.abs(to.m), f.dec, f.sep, f.trim);
    const now = t1.replace('<>', () => num);
    const at = e.text.indexOf(old);
    if (at >= 0) { e.text = e.text.slice(0, at) + now + e.text.slice(at + old.length); return true; }
    if (val && t0 === t1) { e.text = e.text.slice(0, val.i) + num + e.text.slice(val.i + val.s.length); return true; }
  }
  return false;
}

/** Açısal ölçü mü (ölçekle değeri değişmez) */
export const isAngularDim = (e) => e?.type === 'DIMENSION' && [2, 5].includes((e.dimensionType ?? 0) & 15);

const cache = new WeakMap();
/**
 * Ekran: ölçeklenmiş (e._xf) ya da metni değişmiş blok grafikli ölçünün blok içeriği; değişiklik yoksa blk'nin kendisi.
 * Dönüş: {…blk, entities} (önbellekli)
 */
export function dimDisplayBlock(e, blk) {
  const p = e?._pass, sn = p?.snap;
  if (!sn || !Array.isArray(blk?.entities)) return blk;
  const x = e._xf, sc = x ? Math.sqrt(Math.abs(x[0] * x[3] - x[1] * x[2])) || 1 : 1;
  const txt = typeof e.text === 'string' ? e.text : '';
  if (Math.abs(sc - 1) < 1e-9 && txt === (sn.text ?? '')) return blk;
  const key = sc + '|' + txt, hit = cache.get(e);
  if (hit && hit.key === key && hit.src === blk.entities) return hit.b;
  const entities = blk.entities.map((q) => (q?.type === 'MTEXT' || q?.type === 'TEXT' ? { ...q } : q));
  const m0 = (Number(sn.measurement) || 0) * (p.dd?.lfac || 1);
  retextDim(entities, { text: sn.text ?? '', m: m0 }, { text: txt, m: isAngularDim(e) ? m0 : m0 * sc }, p.dd);
  const b = { ...blk, entities };
  cache.set(e, { key, src: blk.entities, b });
  return b;
}
