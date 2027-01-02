// Nokta listesinden parsel sınırı: köşe sırası ve sıra önerisi. Satırları src/pv/terrainio.js okur, burada ayrıştırıcı yoktur.
// Saf modül. Nokta: {no, x (sağa), y (yukarı), z, desc}, metre. Belge: docs/features/harita-vaziyet.md
import { t } from '../i18n.js';
import { checkRings, closeRing, findCrossings, GEO_LIMITS, makeResult, signedArea } from './common.js';
import { plainKey } from './parcel.js';

const fail = (problem) => ({ ok: false, problem });
const SAME = 1e-3; // m: aynı numaranın aynı yer sayıldığı uzaklık
const near = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) <= SAME;
/** Sınır köşesi olduğunu açıkça söyleyen kodlar (sadeleştirilmiş yazım) */
const CORNER_CODES = new Set(['parsel', 'parselkosesi', 'parselkose', 'parselsiniri', 'parselsinir', 'sinir', 'siniri', 'sinirkosesi', 'sinirnoktasi', 'mulkiyet', 'mulkiyetsiniri', 'kadastro']);

/** Numara → nokta. Aynı numara başka yerde de varsa değeri null'dur: hangisi olduğu bilinemez. Numarasız satırın adı sırasıdır */
function byName(points) {
  const map = new Map();
  points.forEach((p, i) => {
    const no = p.no || String(i + 1), old = map.get(no);
    map.set(no, old === undefined ? p : old && near(old, p) ? old : null);
  });
  return map;
}

/** "P101" → ['P', '101'] */
const split = (no) => /^(.*?)(\d+)$/.exec(no);

/**
 * Köşe sırası metni → numaralar. Virgül, noktalı virgül ya da boşlukla ayrılan her bölüm bir numara, iki numaralı aralık ("101-118")
 * ya da tireyle yazılmış sıradır ("101-102-103").
 * @param {(no: string) => boolean} known numara listede var mı (tireli numaralar için)
 * @returns {{ok: true, list: string[]} | {ok: false, problem: string}}
 */
export function parseOrder(text, known = () => false) {
  const list = [], parts = String(text ?? '').replace(/\s*[-–—]\s*/g, '-').split(/[\s,;]+/).filter(Boolean);
  for (const part of parts) {
    if (known(part)) { list.push(part); continue; }
    const names = [], cut = part.split('-');
    for (let i = 0; i < cut.length;) { // tireli numara: listede olan en uzun ad
      let n = cut.length - i;
      while (n > 1 && !known(cut.slice(i, i + n).join('-'))) n--;
      names.push(cut.slice(i, i + n).join('-')); i += n;
    }
    if (names.some((v) => !v)) return fail(t('Köşe sırası okunamadı: "{v}"', { v: part }));
    const [a, b] = names.map(split);
    if (names.length !== 2 || !a || !b || a[1] !== b[1]) { list.push(...names); continue; }
    const from = +a[2], to = +b[2], n = Math.abs(to - from) + 1;
    if (!(n <= GEO_LIMITS.maxPoints)) return fail(t('Köşe sırası okunamadı: "{v}"', { v: part }));
    for (let i = 0; i < n; i++) list.push(a[1] + String(from + (to < from ? -i : i)).padStart(a[2].length, '0'));
  }
  return list.length ? { ok: true, list } : fail(t('Köşe sırasını yazın (ör. 101-102-103 ya da 101-118)'));
}

/**
 * Yazılan sıradaki köşeler.
 * @returns {{ok: true, names: string[], points: object[]} | {ok: false, problem: string}}
 */
export function orderCorners(points, text) {
  const map = byName(points), r = parseOrder(text, (no) => map.has(no));
  if (!r.ok) return r;
  const names = r.list;
  if (names.length > 1 && names[0] === names.at(-1)) names.pop(); // kapanış köşesi yazılmış
  const show = (l) => l.slice(0, 10).join(', ') + (l.length > 10 ? ' …' : '');
  const lost = names.filter((no) => !map.has(no));
  if (lost.length) return fail(t('Listede olmayan nokta: {list}', { list: show(lost) }));
  const unsure = [...new Set(names.filter((no) => !map.get(no)))];
  if (unsure.length) return fail(t('Aynı numara iki ayrı yerde: {list}', { list: show(unsure) }));
  const seen = new Set(), twice = names.filter((no) => seen.has(no) || !seen.add(no));
  if (twice.length) return fail(t('Sırada iki kez yazılan nokta: {list}', { list: show(twice) }));
  if (names.length < 3) return fail(t('Parsel için en az 3 köşe gerekir'));
  return { ok: true, names, points: names.map((no) => map.get(no)) };
}

/**
 * Sıra önerisi; yalnız iki kuşkusuz durumda verilir, yoksa null:
 *   1) ilk nokta sonda yinelenmiş ve aradaki noktalar kendini kesmeyen bir sınır oluşturuyor;
 *   2) parsel köşesi kodlu noktaların tek bir kodu, art arda giden numaraları ve kendini kesmeyen bir sırası var.
 * Öneri kullanıcı onaylamadan kullanılmaz.
 * @param {{bad?: number}} o bad: okunamayan satır sayısı; biri köşe olabileceği için öneri verilmez
 * @returns {{names: string[], text: string, why: string}|null}
 */
export function proposeOrder(points, { bad = 0 } = {}) {
  if (bad || points.length < 3 || points.length > 5000) return null;
  const names = points.map((p, i) => p.no || String(i + 1)), map = byName(points);
  if ([...map.values()].includes(null)) return null;
  const simple = (list) => {
    const ring = list.map((no) => [map.get(no).x, map.get(no).y]), x = findCrossings([ring]);
    return list.length > 2 && new Set(list).size === list.length && ring.every((p, i) => !near(map.get(list[i]), map.get(list[(i + 1) % list.length]))) &&
      x.finished && !x.hits.length && Math.abs(signedArea(ring)) > 1e-6;
  };
  const last = points.length - 1;
  if (near(points[0], points[last]) && (names[0] === names[last] || !points[0].no)) {
    const list = names.slice(0, -1);
    return simple(list) ? { names: list, text: list.join(', '), why: t('liste ilk noktada kapanıyor ve sınır kendini kesmiyor') } : null;
  }
  const codes = points.map((p) => plainKey(p.desc || '')), hit = [...new Set(codes.filter((c) => CORNER_CODES.has(c)))];
  if (hit.length !== 1) return null;
  const list = names.filter((_, i) => codes[i] === hit[0]), no = list.map(split);
  const inRow = no.every((m, i) => m && (!i || (m[1] === no[i - 1][1] && +m[2] === +no[i - 1][2] + 1)));
  return inRow && simple(list)
    ? { names: list, text: list.join(', '), why: t('"{code}" kodlu noktaların numaraları art arda ve sınır kendini kesmiyor', { code: points[codes.indexOf(hit[0])].desc }) } : null;
}

/** Sıralı köşeler → okuyucu sonucu (src/geo/common.js makeResult). Sistem bilinmez, kullanıcı seçer */
export function cornersResult(points, props = {}) {
  const out = makeResult(), ring = points.map((p) => (p.z == null ? [p.x, p.y] : [p.x, p.y, p.z]));
  const closed = closeRing([...ring, ring[0]], out, '', 0);
  if (closed) {
    const rings = [{ points: closed, part: 0, hole: false }];
    checkRings(rings, out, '', 0);
    out.res.features.push({ type: 'polygon', rings, props });
  }
  return out.done();
}
