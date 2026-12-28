// Hak ediş — proje durumu (project.ext.progress) ve tek giriş noktası hesap — saf mantık, DOM yok.
// Kayıt / arayüz: src/ext/progress.js · belge: docs/features/progress.md
// Parçalar: contract.js (sözleşme keşfi), periods.js (dönem / ataşman / miktar), icmal.js (fiyat farkı, KDV, kesinti, icmal),
// revdiff.js (metraj farkı), xlsxf.js + workbook.js (formüllü XLSX), report.js (PDF).
import { normalizeContract, emptyContract, contractTotal, qtyDigits } from './contract.js';
import { normalizePeriods, computeQuantities, snapshotOf, printedRows } from './periods.js';
import { keepIdentity } from './contract.js';
import { normalizeTemplate, emptyTemplate, computeIcmal } from './icmal.js';
import { toCsv, csvNum, unitLabelOut } from '../prices.js';
import { tOut, N_, fmtNumOut, withMessageTrace } from '../i18n.js';
import { toOut, dateOut, pctOut, todayIso } from '../i18nout.js';

export const PROGRESS_KEY = 'progress';
export const PROGRESS_VERSION = 1;

/** Varsayılan durum */
export function defaultProgress() {
  return { v: PROGRESS_VERSION, contract: emptyContract(), periods: [], template: emptyTemplate(), cur: '', report: false, lastDiff: null, meta: { project: '', employer: '', contractor: '', contractNo: '' } };
}

/** Durumu düzeltir (eski / elle düzenlenmiş veri); aynı nesneyi döndürür */
export function normalizeProgress(st) {
  if (!st || typeof st !== 'object') return defaultProgress();
  st.v = PROGRESS_VERSION;
  // Düzeltme yerinde ve tekrarlanabilir: dönem / satır / kalem / şablon / künye nesnelerinin kimliği korunur, böylece
  // arayüzün tuttuğu başvurular (sekme düğmeleri) başka bir progressState() çağrısından sonra da projeye yazar.
  st.contract = normalizeContract(st.contract);
  st.periods = normalizePeriods(st.periods);
  st.template = st.template && typeof st.template === 'object' && !Array.isArray(st.template) ? keepIdentity(st.template, normalizeTemplate(st.template)) : normalizeTemplate(st.template);
  st.cur = String(st.cur || '');
  st.report = !!st.report;
  // son metraj farkı (XLSX / PDF çıktısına girer): {label, t, d: quantityDiff sonucu}
  if (!(st.lastDiff && typeof st.lastDiff === 'object' && Array.isArray(st.lastDiff.d?.rows) && st.lastDiff.d.totals)) st.lastDiff = null;
  const m = st.meta && typeof st.meta === 'object' ? st.meta : {};
  const meta = { project: String(m.project || ''), employer: String(m.employer || ''), contractor: String(m.contractor || ''), contractNo: String(m.contractNo || '') };
  st.meta = m === st.meta ? keepIdentity(m, meta) : meta;
  // yinelenen dönem numaraları: sırayla yeniden numaralanır
  const seen = new Set();
  for (const p of st.periods) { while (seen.has(p.no)) p.no++; seen.add(p.no); }
  return st;
}

/**
 * Tüm hesap: sözleşme bedeli, dönem miktarları, icmal.
 * Onaylı (kilitli) olup anlık görüntüsü bulunmayan dönemler (eski dosya / elle kilitlenmiş) bu hesapta dondurulur:
 * p.snap yazılır (durum değişir, proje kaydında saklanır). Onay anı geçmiş olduğundan künye, B, uyarı ve karşılaştırma yazılmaz (snap.v yok).
 */
export function computeAll(st) {
  let q = computeQuantities(st.contract, st.periods);
  let ic = computeIcmal(st.template, q);
  let froze = false;
  st.periods.forEach((p, n) => { if (p.locked && !p.snap) { p.snap = snapshotOf(q.periods[n], ic.rows[n]); froze = true; } });
  if (froze) { q = computeQuantities(st.contract, st.periods); ic = computeIcmal(st.template, q); }
  return { total: contractTotal(st.contract), q: q.periods, icmal: ic.rows, currency: st.contract.currency };
}

/**
 * Dönemi onaylar (kilitler: o anki değerlerin ve belgeye yazılan bütün bilgilerin anlık görüntüsü alınır) ya da onayı kaldırır (görüntü silinir).
 * diff: belgeye giren metraj karşılaştırması {label, t, d, stale?} (varsayılan st.lastDiff). Uyarılar dilden bağımsız saklanır.
 */
export function setLocked(st, p, on, diff = st.lastDiff) {
  if (!p) return;
  delete p.snap;
  p.locked = false;
  if (!on) return;
  withMessageTrace((pack) => {
    const r = computeAll(st), n = st.periods.indexOf(p), P = r.q[n], I = r.icmal[n];
    const list = (a) => [...new Set(a)].map((w) => pack(w));
    if (P) p.snap = snapshotOf(P, I, { meta: st.meta, qwarn: list(P.warnings), gaps: list(I.gaps), warn: list(I.warnings.slice(P.warnings.length)), diff: diff?.d ? diff : null });
  });
  p.locked = true;
}

/** Dönemin belgesine giren metraj karşılaştırması: onaylı dönemde yalnız onayda saklanan; taslakta verilen (güncel) */
export function diffFor(P, live) {
  const d = P?.frozen ? P.p.snap.diff : live;
  return d && Array.isArray(d.d?.rows) && d.d.totals && d.d.counts ? d : null;
}
/** Saklanan an (ISO, UTC) → belge dilinde yerel tarih ve saat; an değilse '' */
export function stampOut(iso, day = dateOut) {
  const x = new Date(iso);
  return /^\d{4}-\d\d-\d\dT/.test(String(iso)) && !Number.isNaN(+x) ? `${day(todayIso(x))} ${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')}` : '';
}
/** Karşılaştırmanın tarihi ve güncelliği (bütün belgelerde aynı satırlar) */
export const diffRows = (diff) => [...(stampOut(diff.t) ? [[tOut('Karşılaştırma tarihi'), stampOut(diff.t)]] : []), ...(diff.stale ? [[tOut('Uyarı'), tOut(DIFF_STALE)]] : [])];
export const DIFF_STALE = N_('Bu karşılaştırma güncel değil: metraj karşılaştırmadan sonra değişti. Yeniden alın.');

/** Belge künyesi [[ad, değer]]: onaylı dönemde onay anındaki; saklanmamışsa boş (icmal uyarısı bunu yazar) */
export function partyRows(st, P) {
  const m = (P?.frozen ? P.p.snap.meta : st.meta) || {};
  return [[tOut('İş / proje'), m.project], [tOut('Sözleşme no'), m.contractNo], [tOut('İşveren'), m.employer], [tOut('Yüklenici'), m.contractor]].filter((r) => r[1]).map((r) => [r[0], String(r[1])]);
}
/** Onay tarihi satırı; onaylı değilse ya da saklanmamışsa boş */
export const approvalRows = (P) => (P?.frozen && P.p.snap.on ? [[tOut('Onay tarihi'), dateOut(P.p.snap.on)]] : []);

/** Seçili dönemin indeksi (yoksa son dönem) */
export function periodIndex(st, id = st.cur) {
  const i = st.periods.findIndex((p) => p.id === id);
  return i >= 0 ? i : st.periods.length - 1;
}

/** Dönem kilitli mi (onaylanmış hak ediş düzenlenmez) */
export const isLocked = (p) => !!p?.locked;

const n3 = (v) => csvNum(v, 6), n2 = (v) => csvNum(v, 2);

/** Seçili dönemin hak ediş tablosu + icmali CSV (Excel Türkçe; ; ayraçlı, ondalık virgül) */
export function progressCsv(st, res, idx) {
  const P = res.q[idx], I = res.icmal[idx];
  if (!P) return toCsv([[tOut('Hak ediş dönemi yok')]]);
  const cur = P.contract.currency;
  const R = [[tOut('{no} No\'lu hak ediş — {date}', { no: P.p.no, date: dateOut(P.p.date) })], ...partyRows(st, P), [tOut('Durum'), P.p.locked ? tOut('onaylı (kilitli){frozen}', { frozen: '' }) : tOut('taslak')], ...approvalRows(P), [],
    [tOut('Sıra'), tOut('Poz No'), tOut('Tanım'), tOut('Birim'), tOut('Sözleşme miktarı'), tOut('Birim fiyat ({cur})', { cur }), tOut('Önceki kümülatif'), tOut('Bu dönem'), tOut('Kümülatif'), tOut('Önceki tutar ({cur})', { cur }), tOut('Kümülatif tutar ({cur})', { cur }), tOut('Bu dönem tutar ({cur})', { cur }), tOut('Gerçekleşme %')]];
  for (const { x: r } of printedRows(st.contract, P)) {
    const v = r.it; // onaylı dönemde onay anındaki birim fiyat ve miktar
    R.push([v.no, v.poz, v.desc, unitLabelOut(v.unit), v.qty == null ? '—' : n3(v.qty), v.price == null ? '—' : csvNum(v.price, 4), csvNum(r.prev, qtyDigits(v)), csvNum(r.now, qtyDigits(v)), csvNum(r.cum, qtyDigits(v)), n2(r.amtPrev), n2(r.amtCum), n2(r.amtNow), r.pct == null ? '' : n2(r.pct)]);
  }
  R.push(['', '', tOut('Toplam'), '', '', '', '', '', '', n2(P.work.prev), n2(P.work.cum), n2(P.work.now), '']);
  R.push([], [tOut('İcmal'), '', '', tOut('Kümülatif'), tOut('Önceki'), tOut('Bu dönem')]);
  for (const [label, k] of icmalRows(I)) {
    if (k === 'ded') { for (const d of I.ded) R.push([dedLabel(d), '', '', n2(d.cum), n2(d.prev), n2(d.now)]); continue; }
    R.push([label(I), '', '', n2(I.cum[k]), n2(I.prev[k]), icmalNow(I, k, n2)]);
  }
  if (P.warnings.length || I.warnings.length) { R.push([], [tOut('Uyarılar')]); for (const w of [...new Set(I.warnings)]) R.push(['', toOut(w)]); }
  R.push([], [tOut('Not'), tOut(PROGRESS_NOTES[0])]);
  return toCsv(R);
}

/** A satırının altında bilgi satırı: tutar A'nın içindedir, toplama ayrıca girmez */
export const redoLabel = () => `  ${tOut('bunun birim fiyat değişikliğinden gelen kısmı (önceki işler)')}`;
/** Bu dönemin tutarı: hesaplanamayan fiyat farkı 0,00 yazılmaz */
export const icmalNow = (I, k, f) => (k === 'esc' && I.escGap ? '—' : f(I.now[k]));
/** Kesinti adı; orana karşın dönemde elle yazılmış tutar işaretlenir */
export const dedLabel = (d) => d.label + (d.how === 'override' ? ` — ${tOut('elle (dönem)')}` : '');
/** Fiyat farkı satırının adı: tutar neyle bulunduysa o yazılır (elle girilen tutarın Pn ile ilgisi yoktur) */
export const escLabel = (I) => tOut('Fiyat farkı (F){pn}', { pn: I.escHow === 'manual' ? ` — ${tOut('elle girildi')}` : I.pn != null ? ` — Pn = ${fmtNumOut(I.pn, 6)}` : I.escGap ? ` — ${tOut('hesaplanmadı')}` : '' });
/** Eksik girdiyle bulunan toplamların satır adına eklenen not; eksik yoksa '' */
export const gapNote = (I) => (I.gaps?.length ? ` — ${tOut('KESİN DEĞİL, eksik girdi var')}` : '');
/** Dönemin icmal satırları: birim fiyat farkı satırı yalnız tutarı varsa */
export const icmalRows = (I) => ICMAL_ROWS.filter(([, k]) => k !== 'redo' || I.cum.redo || I.prev.redo || I.now.redo);
/** İcmal satır sırası: [etiket(I), alan] ('ded' → şablondaki kesintiler) */
const ICMAL_ROWS = [
  [() => tOut('Sözleşme fiyatlarıyla yapılan iş (A)'), 'work'],
  [redoLabel, 'redo'],
  [escLabel, 'esc'],
  [() => tOut('Toplam (A + F)'), 'total'],
  [(I) => `${tOut('KDV')} (${pctOut(fmtNumOut(I.vatPct ?? 0))})`, 'vat'],
  [() => tOut('Tahakkuk (KDV dahil)'), 'gross'],
  [() => '', 'ded'],
  [() => tOut('Kesintiler toplamı'), 'dedTotal'],
  [(I) => tOut('Ödenecek tutar') + gapNote(I), 'pay'],
];

/** Kabuller ve sınırlar (rapor / XLSX / arayüz) */
export const PROGRESS_NOTES = [
  N_('Bu tablo bir mühendislik yardımcısıdır; resmî hak ediş formu, kesin hesap ya da mevzuat yorumu değildir. Geçici hak ediş ilgili genel şartnamenin yürürlükteki metnine göre düzenlenir; madde numarası baskıya göre değişebilir, güncel Resmî Gazete metninden doğrulanmalıdır.'),
  N_('Kesinti türleri ve oranları, KDV oranı, fiyat farkı katsayıları ve B katsayısı kullanıcı şablonudur; VoltCAD yasal oran dağıtmaz. "KURGUSAL" etiketli örnek şablon gerçek değer içermez.'),
  N_('Sözleşme birim fiyatları keşif dondurulduğu andaki fiyat listesinden kopyalanır; fiyat listesi sonradan değişse de hak ediş sözleşme fiyatıyla hesaplanır.'),
  N_('Bu dönem = kümülatif(n) − kümülatif(n−1). Tutarlar kuruşa yuvarlanır (yarım değer sıfırdan uzağa, Excel ROUND ile aynı).'),
];
