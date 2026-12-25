// Ölçek listesi (AutoCAD SCALELISTEDIT benzeri) — saf mantık, DOM yok.
// Her ölçek "kâğıt birimi = çizim birimi" oranıdır: { name, paper, drawing }. Örnekler: 1:50 → {paper:1, drawing:50},
// 2:1 (büyütme) → {paper:2, drawing:1}, 1:33,3 → {paper:1, drawing:33.3}.
// N = drawing / paper: pdf.js'nin scaleN'i ve pafta penceresinin "1:N" değeri bu sayıdır (N < 1 büyütmedir).
// Liste belgeye özgüdür (.vcad 'scalelist', src/ext/scalelist.js); tanımlanmamışsa DEFAULT_SCALES kullanılır.

export const DEFAULT_SCALES = Object.freeze([
  [1, 1], [1, 2], [1, 5], [1, 10], [1, 20], [1, 25], [1, 50], [1, 75], [1, 100], [1, 200], [1, 250], [1, 500],
  [1, 1000], [1, 2000], [1, 5000], [2, 1], [5, 1], [10, 1],
].map(([paper, drawing]) => Object.freeze({ name: `${paper}:${drawing}`, paper, drawing })));

const MAX_ENTRIES = 200;
const num = (s) => { const t = String(s ?? '').trim().replace(',', '.'); return /^[+]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t) ? +t : NaN; };
const ok = (v) => Number.isFinite(v) && v > 0 && v < 1e9;

/** Sayıyı kısa yazar (en çok 6 anlamlı basamak, sondaki sıfırlar atılır; Türkçe ondalık virgül) */
export function fmtNum(v) {
  if (!Number.isFinite(v)) return '';
  return String(+v.toPrecision(6)).replace('.', ',');
}

/** "1:50", "1/50", "1 : 33,3", "2:1", "50" (= 1:50), "1=50" → {paper, drawing} ya da null */
export function parseScale(text) {
  const t = String(text ?? '').trim();
  if (!t) return null;
  const m = t.match(/^([^:/=]+)\s*[:/=]\s*([^:/=]+)$/);
  let paper, drawing;
  if (m) { paper = num(m[1]); drawing = num(m[2]); } else { paper = 1; drawing = num(t); }
  return ok(paper) && ok(drawing) ? { paper, drawing } : null;
}

/** Ölçek kaydının 1:N değeri (N = çizim / kâğıt) */
export const scaleN = (s) => (s && ok(+s.paper) && ok(+s.drawing) ? +s.drawing / +s.paper : NaN);

/** Varsayılan ad: "1:50", "2:1", "1:33,3" */
export const defaultName = (s) => `${fmtNum(+s.paper)}:${fmtNum(+s.drawing)}`;

/** 1:N değerinin görüntü metni: N ≥ 1 → "1:N", N < 1 → "K:1" (K = 1/N, tam sayıya yakınsa) */
export function formatN(N, sep = ':') {
  if (!ok(N)) return '';
  if (N >= 1) return `1${sep}${fmtNum(N)}`;
  const K = 1 / N;
  return Math.abs(K - Math.round(K)) < 1e-6 ? `${Math.round(K)}${sep}1` : `1${sep}${fmtNum(N)}`;
}

/** Sığdırılmış çıktının yaklaşık ölçeği: "~1:0,72", "~1:33,4", "~1:250" (küçük değer tam sayıya yuvarlanırsa ölçek yanlış yazılır: 0,72 → "~1:1") */
export const fitScaleText = (N) => `~${formatN(N >= 100 ? Math.round(N) : +N.toPrecision(N >= 10 ? 3 : 2))}`;

/** Tek kaydı doğrular/temizler; geçersizse null */
export function sanitizeEntry(e) {
  if (!e || typeof e !== 'object') return null;
  const paper = typeof e.paper === 'number' ? e.paper : num(e.paper);
  const drawing = typeof e.drawing === 'number' ? e.drawing : num(e.drawing);
  if (!ok(paper) || !ok(drawing)) return null;
  const name = String(e.name ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 64) || defaultName({ paper, drawing });
  return { name, paper, drawing };
}

/** Listeyi temizler: geçersiz kayıtlar atılır, aynı ad tekrarlanmaz (ilki kalır), en çok 200 kayıt */
export function sanitizeList(list) {
  const out = [], seen = new Set();
  for (const e of Array.isArray(list) ? list : []) {
    const s = sanitizeEntry(e);
    if (!s || seen.has(s.name.toLocaleUpperCase('tr'))) continue;
    seen.add(s.name.toLocaleUpperCase('tr')); out.push(s);
    if (out.length >= MAX_ENTRIES) break;
  }
  return out;
}

/** Belgenin ölçek listesi (tanımlanmamışsa varsayılanların kopyası) */
export function scaleListOf(doc) {
  const l = doc && Array.isArray(doc._scaleList) ? sanitizeList(doc._scaleList) : [];
  return l.length ? l : DEFAULT_SCALES.map((s) => ({ ...s }));
}

/** Belgenin listesi varsayılandan farklı mı (kaydetmeye değer mi) */
export function isCustomList(list) {
  const l = sanitizeList(list);
  return !(l.length === DEFAULT_SCALES.length && l.every((s, i) => s.name === DEFAULT_SCALES[i].name && s.paper === DEFAULT_SCALES[i].paper && s.drawing === DEFAULT_SCALES[i].drawing));
}

/** N değerine eşit (göreli 1e-6) kaydı bulur; yoksa null */
export function findByN(list, N) {
  if (!ok(N)) return null;
  return (list || []).find((s) => Math.abs(scaleN(s) - N) <= 1e-6 * Math.max(1, N)) || null;
}

/** Ada göre (büyük/küçük harf duyarsız) ya da metin olarak ölçek çözer: önce listede ad, sonra "1:N" ayrıştırma */
export function resolveScale(list, text) {
  const t = String(text ?? '').trim();
  if (!t) return null;
  const byName = (list || []).find((s) => s.name.toLocaleUpperCase('tr') === t.toLocaleUpperCase('tr'));
  if (byName) return { ...byName };
  const p = parseScale(t);
  return p ? { name: defaultName(p), ...p } : null;
}
