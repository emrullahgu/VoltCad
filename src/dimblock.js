// Dosyadan gelen (blok grafikli) ölçünün *D bloğundaki değer yazısı — saf mantık (geometry.js kullanır).
// Ölçü ölçeklenince ya da metni değişince blok içindeki sayı da güncellenir; AutoCAD yeniden ürettiğinde aynı değeri yazar.
import { dimIsUnit, dimLengthText, parseLength } from './units.js';
import { shownMeasures, xfScale } from './dim/measure.js';

const NUM_RE = /\d+(?:[.,]\d+)?|(?<!\d)[.,]\d+/g; // DIMZIN 4: ",5"
/** MTEXT biçim kodlarının (\H2.5x; \A1; \C1; …) içindeki sayılar değer sayılmaz: aynı uzunlukta boşlukla örtülür */
const maskCodes = (s) => s.replace(/\\[HWQTACLFfpS][^;\\{}]*;/g, (m) => ' '.repeat(m.length)).replace(/\\[Pp~]/g, '  ');

export function formatDim(v, dec, sep, trim, zin = 0) {
  let s = v.toFixed(Math.max(0, Math.min(8, dec)));
  if (trim && s.includes('.')) s = s.replace(/\.?0+$/, '');
  if (zin & 4) s = s.replace(/^0\./, '.');
  return sep === ',' ? s.replace('.', ',') : s;
}

/** Metinde ölçülen değeri (m) gösteren sayı: {i, s, dec, sep, trim} ya da null */
export function findValue(text, m, dd = null) {
  const masked = maskCodes(String(text ?? ''));
  NUM_RE.lastIndex = 0;
  let q;
  while ((q = NUM_RE.exec(masked))) {
    for (const s of /\d/.test(q[0][0]) ? [q[0]] : [q[0], q[0].slice(1)]) { // 'TİP.100': nokta sayının parçası olmayabilir
      const sep = s.includes(',') ? ',' : '.', dec = (s.split(/[.,]/)[1] || '').length;
      const v = Number(s.replace(',', '.'));
      if (Math.abs(v - Math.abs(m)) > 0.5000001 * 10 ** -dec + 1e-9 * Math.abs(m)) continue;
      const D = Number.isInteger(dd?.dec) && dd.dec >= 0 ? Math.max(dec, dd.dec) : dec || 2;
      return { i: q.index + q[0].length - s.length, s, dec: D, sep: dec ? sep : dd?.sep === ',' ? ',' : '.', trim: dec < D };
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

/** DIMRND / DIMALTRND yuvarlaması (src/dim/format.js ile aynı) */
const roundTo = (v, r) => (r > 0 ? Math.round(v / r + 1e-9) * r : v);
/**
 * Değerden türeyen bütün sayılar: sınırlar (DIMLIM) ve ikinci birim (DIMALT) birincil değerle birlikte yenilenir, yoksa biri eski kalırdı.
 * Hepsi önce eski metinde aranır (100 → 200 olunca yeni 200, eski ikinci birim 200 sanılmasın). Biri bulunamazsa metne dokunulmaz.
 */
function retextParts(ents, t0, m0, m1, dd) {
  const parts = [], add = (k, d) => {
    const v = (m, tol) => roundTo(Math.abs(m * k + tol * k), d.rnd);
    for (const tol of dd.lim ? [dd.lim[0], -dd.lim[1]] : [0]) parts.push([v(m0, tol), v(m1, tol), d]);
  };
  if (t0.includes('<>')) add(1, dd);
  if (dd.alt && /<>|\[\]/.test(t0)) add(dd.alt.k, { sep: dd.sep, ...dd.alt });
  const L = (ents || []).filter((e) => (e?.type === 'MTEXT' || e?.type === 'TEXT') && typeof e.text === 'string').map((e) => ({ e, s: e.text, ed: [] }));
  for (const [a, b, d] of parts) {
    const unit = dimIsUnit(d.lunit);
    let ok = false;
    for (const x of L) {
      const q = unit ? findUnitValue(x.s, a, d) : findValue(x.s, a, d);
      if (!q) continue;
      x.ed.push([q.i, q.s.length, unit ? dimLengthText(b, d.lunit, q.dec, q.sep, d.zin) : formatDim(b, q.dec, q.sep, q.trim, d.zin)]);
      x.s = x.s.slice(0, q.i) + ' '.repeat(q.s.length) + x.s.slice(q.i + q.s.length);
      ok = true; break;
    }
    if (!ok) return false;
  }
  for (const x of L) for (const [i, n, s] of x.ed.sort((p, q) => q[0] - p[0])) x.e.text = x.e.text.slice(0, i) + s + x.e.text.slice(i + n);
  return true;
}

/**
 * Blok varlıklarındaki değer yazısını günceller (ents yerinde değişir). from / to: {text: kullanıcı metni, m: gösterilen değer (DIMLFAC dahil)}.
 * @returns {boolean} bulundu mu
 */
export function retextDim(ents, from, to, dd = null) {
  const norm = (s) => (s && s !== '<>' ? s : '<>');
  const t0 = norm(from.text), t1 = norm(to.text);
  if (t0 === t1 && (!t0.includes('<>') || Math.abs(from.m - to.m) <= 1e-9 * Math.max(1, Math.abs(from.m)))) return true;
  let m0 = from.m, m1 = to.m;
  if ((dd?.lim || dd?.alt || dd?.rnd) && retextParts(ents, t0, m0, m1, dd)) { if (t0 === t1) return true; m0 = m1 = roundTo(Math.abs(m1), dd.rnd); }
  for (const e of ents || []) {
    if ((e?.type !== 'MTEXT' && e?.type !== 'TEXT') || typeof e.text !== 'string') continue;
    let old = t0, val = null;
    if (t0.includes('<>')) { val = dimIsUnit(dd?.lunit) ? findUnitValue(e.text, m0, dd) : findValue(e.text, m0, dd); if (!val) continue; old = t0.replace('<>', () => val.s); }
    const f = val || { dec: Number.isInteger(dd?.dec) && dd.dec >= 0 ? dd.dec : 2, sep: dd?.sep === '.' ? '.' : ',', trim: true };
    const num = dimIsUnit(dd?.lunit) ? dimLengthText(Math.abs(m1), dd.lunit, f.dec, f.sep, dd.zin) : formatDim(Math.abs(m1), f.dec, f.sep, f.trim, dd?.zin);
    const now = t1.replace('<>', () => num);
    const at = e.text.indexOf(old);
    if (at >= 0) { e.text = e.text.slice(0, at) + now + e.text.slice(at + old.length); return true; }
    if (val && t0 === t1) { e.text = e.text.slice(0, val.i) + num + e.text.slice(val.i + val.s.length); return true; }
  }
  return false;
}

const cache = new WeakMap();
/**
 * Ekran: ölçeklenmiş (e._xf) ya da metni değişmiş blok grafikli ölçünün blok içeriği; değişiklik yoksa blk'nin kendisi.
 * Dönüş: {…blk, entities} (önbellekli)
 */
export function dimDisplayBlock(e, blk) {
  const p = e?._pass, sn = p?.snap;
  if (!sn || !Array.isArray(blk?.entities)) return blk;
  const sc = xfScale(e);
  const txt = typeof e.text === 'string' ? e.text : '';
  if (Math.abs(sc - 1) < 1e-9 && txt === (sn.text ?? '')) return blk;
  const key = sc + '|' + txt, hit = cache.get(e);
  if (hit && hit.key === key && hit.src === blk.entities) return hit.b;
  const entities = blk.entities.map((q) => (q?.type === 'MTEXT' || q?.type === 'TEXT' ? { ...q } : q));
  const { m0, m } = shownMeasures(e);
  retextDim(entities, { text: sn.text ?? '', m: m0 }, { text: txt, m }, p.dd);
  const b = { ...blk, entities };
  cache.set(e, { key, src: blk.entities, b });
  return b;
}
