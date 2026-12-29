// Hak ediş — revizyonlar arası metraj farkı (iki çizim sürümü ya da sözleşme keşfi ↔ güncel çizim) — saf mantık, DOM yok.
// Kayıt / arayüz: src/ext/progress.js · belge: docs/features/progress.md
//
// Miktarlar her iki tarafta da keşif/maliyet modülünün aynı kurallarıyla (src/boqcost.js costQuantities) üretilir ve
// kalem anahtarıyla ("kategori|kalem") eşlenir:
//   Δq = q_yeni − q_eski,   Δ% = Δq / q_eski · 100 (q_eski = 0 ise yok)
//   Birim fiyat (metraj birimi başına) önceliği: sözleşme kalemi (P × k × (1 + fire/100)) > güncel maliyet satırının etkin fiyatı (T / q)
//   T_eski = round₂(q_eski · p), T_yeni = round₂(q_yeni · p), ΔT = T_yeni − T_eski
//   Keşif artışı % = ΣΔT / ΣT_eski · 100 (yalnız fiyatı bilinen kalemler)
import { round } from '../boqcost.js';
import { unitLabelOut, unitFactor } from '../prices.js';
import { tOut, N_ } from '../i18n.js';
import { srcOut, itemOut, pctOut } from '../i18nout.js';

export const DIFF_STATUS = { added: N_('Eklendi'), removed: N_('Kalktı'), changed: N_('Değişti'), same: N_('Aynı') };

/** Miktar ondalığı: km / 100 m birimli satırda 3 ondalık metreyi yutar */
const dig = (u) => (unitFactor('m', u).factor < 1 ? 6 : 3);

/** Sözleşmeden metraj birimi başına fiyat: anahtar → {price, poz, unit} */
export function pricesFromContract(contract) {
  const m = new Map();
  // net metraj birimi başına: P × k × (1 + fire/100) — dondurulan tutar net miktarla yeniden üretilir
  for (const it of contract?.items || []) if (it.key && !m.has(it.key)) m.set(it.key, { price: (+it.price || 0) * (it.factor > 0 ? it.factor : 1) * (1 + (+it.waste || 0) / 100), poz: it.poz, src: 'sözleşme', unit: it.qtyUnit || it.unit });
  return m;
}
/** Maliyet satırlarından etkin fiyat (fire, birim çarpanı ve kur dahil): anahtar → {price, poz}. k: 1 keşif para birimi kaç karşılaştırma
 *  para birimi eder (boqcost.js rateTo); null ise (kur yok) fiyat verilmez */
export function pricesFromCost(cost, k = 1) {
  const m = new Map();
  if (k > 0) for (const L of cost?.lines || []) if ((L.status === 'ok' || L.status === 'warn') && L.qty > 0) m.set(L.key, { price: L.amount / L.qty * k, poz: L.poz, src: 'maliyet', unit: L.unit });
  return m;
}
/** Aynı ölçü mü (m ↔ km ↔ 100 m çevrilir): a birimindeki miktarın b birimindeki çarpanı ya da null. Birimi yazılmamış satır aynı sayılır */
const sameUnit = (a, b) => { if (!a || !b) return 1; const f = unitFactor(a, b); return f.ok && !f.warn ? f.factor : null; };
/** Birden çok fiyat kaynağını öncelik sırasıyla birleştirir (sonrakiler alt: ilk kaynağın birimi uymazsa kullanılır) */
export function mergePrices(...maps) {
  const out = new Map();
  for (const m of maps) for (const [k, v] of m || []) { const p = out.get(k); out.set(k, p ? { ...p, alt: [...(p.alt || []), v] } : v); }
  return out;
}

/** Kalemin verilen birimdeki fiyatı; birimi uyan fiyat yoksa null */
function priceIn(prices, k, unit) {
  const p = prices.get(k);
  for (const x of p ? [p, ...(p.alt || [])] : []) { const f = sameUnit(unit, x.unit); if (f != null) return f === 1 ? x : { ...x, price: x.price * f }; }
  return null;
}
/** Eşlenen satır çiftleri: birimi uyuşmayan kalem (12 m ↔ 12 adet) tek satırda karşılaştırılmaz, kalkan + eklenen olur */
function pairs(A, B) {
  const out = [];
  for (const k of new Set([...A.keys(), ...B.keys()])) {
    let a = A.get(k), b = B.get(k);
    const f = a && b ? sameUnit(a.unit, b.unit) : 1;
    if (f == null) { out.push({ k, a }, { k, b }); continue; }
    if (f > 1) a = { ...a, unit: b.unit, qty: a.qty * f }; else if (f < 1) b = { ...b, unit: a.unit, qty: b.qty / f }; // küçük birimde
    out.push({ k, a, b });
  }
  return out;
}

/**
 * İki metraj satır kümesinin farkı.
 * @param {{key, cat, item, unit, qty}[]} oldRows eski (referans) sürüm
 * @param {{key, cat, item, unit, qty}[]} newRows yeni sürüm
 * @param {{prices?: Map<string, {price, poz}>, tol?: number, keepSame?: boolean}} o
 */
export function quantityDiff(oldRows, newRows, o = {}) {
  const tol = o.tol ?? 1e-6;
  const prices = o.prices || new Map();
  const A = new Map((oldRows || []).map((r) => [r.key, r])), B = new Map((newRows || []).map((r) => [r.key, r]));
  const rows = [];
  let tOld = 0, tNew = 0, nPriced = 0, nUnpriced = 0;
  const list = pairs(A, B);
  for (const { k, a, b } of list) {
    const n = dig((b || a).unit), qOld = round(+a?.qty || 0, n), qNew = round(+b?.qty || 0, n);
    const dQty = round(qNew - qOld, n);
    const status = !a ? 'added' : !b ? 'removed' : Math.abs(dQty) > tol ? 'changed' : 'same';
    if (status === 'same' && !o.keepSame) continue;
    const pr = priceIn(prices, k, (b || a).unit);
    const r = { key: k, cat: (b || a).cat, item: (b || a).item, unit: (b || a).unit, qOld, qNew, dQty, pct: qOld > 0 ? dQty / qOld * 100 : null, status, poz: pr?.poz || '', price: pr ? pr.price : null };
    if (pr) {
      r.aOld = round(qOld * pr.price, 2); r.aNew = round(qNew * pr.price, 2); r.dAmt = round(r.aNew - r.aOld, 2);
      tOld += r.aOld; tNew += r.aNew; nPriced++;
    } else nUnpriced++;
    rows.push(r);
  }
  // fiyatlı ama değişmeyen kalemler de taban tutara girer (artış yüzdesi tüm keşfe göre)
  if (!o.keepSame) for (const { k, a, b } of list) {
    if (!a || !b || rows.some((r) => r.key === k)) continue;
    const pr = priceIn(prices, k, b.unit);
    const n = dig(b.unit); // yazılan (yuvarlanmış) miktarla: değişmeyen kalem tutar farkı üretmez
    if (pr) { tOld += round(round(+a.qty || 0, n) * pr.price, 2); tNew += round(round(+b.qty || 0, n) * pr.price, 2); }
  }
  const ord = { added: 0, changed: 1, removed: 2, same: 3 };
  rows.sort((x, y) => String(x.cat).localeCompare(String(y.cat), 'tr') || ord[x.status] - ord[y.status] || String(x.item).localeCompare(String(y.item), 'tr', { numeric: true }));
  tOld = round(tOld, 2); tNew = round(tNew, 2);
  const dAmt = round(tNew - tOld, 2);
  return {
    rows, totals: { old: tOld, new: tNew, d: dAmt, pct: tOld > 0 ? dAmt / tOld * 100 : null },
    counts: { added: rows.filter((r) => r.status === 'added').length, removed: rows.filter((r) => r.status === 'removed').length, changed: rows.filter((r) => r.status === 'changed').length, priced: nPriced, unpriced: nUnpriced },
  };
}

/** Saklanan fark (keepSame ile alınmış) artık güncel metrajı göstermiyor mu: "yeni" sütunu güncel satırlarla karşılaştırılır */
export function diffStale(diff, rows) {
  const left = new Map((diff?.rows || []).filter((r) => r.qNew > 0).map((r) => [r.key, r]));
  for (const x of rows || []) {
    const r = left.get(x.key), f = r ? sameUnit(x.unit, r.unit) : null, n = dig(r?.unit);
    if (!r && round(+x.qty || 0, dig(x.unit)) === 0) continue;
    if (f == null || Math.abs(round((+x.qty || 0) * f, n) - r.qNew) > 1.01 * 10 ** -n) return true;
    left.delete(x.key);
  }
  return left.size > 0;
}

/**
 * Sözleşme keşfi (dondurulmuş) ↔ güncel metraj. Sözleşme miktarı poz biriminden metraj birimine ve net miktara geri çevrilir:
 *   q_metraj = q_poz / k / (1 + fire/100)   (fire: dondurmada miktara katılan fire %; güncel metraj da net olduğundan)
 * Elle eklenen sözleşme kalemleri çizimde karşılığı olmadığından listeye girmez.
 * Dondurmada fiyatsız / hariç olduğu için sözleşmeye girmeyen metraj satırları (contract.baseline, net metraj) da tabana
 * eklenir; aksi hâlde değişmeden duran bu satırlar "Eklendi" görünür ve sonradan fiyatlanırsa keşif artışını şişirirdi.
 */
export function contractRows(contract) {
  const base = new Set((contract?.baseline || []).map((b) => b?.key));
  // yeniden dondurmada fiyatsız kaldığı için miktarı 0'lanan ölçülmüş kalem: metrajı tabandadır
  const rows = (contract?.items || []).filter((it) => it.src !== 'manual' && it.key && !(it.qty === 0 && base.has(it.key))).map((it) => ({
    key: it.key, cat: it.cat, item: it.item || it.desc, unit: it.qtyUnit || it.unit,
    qty: round((+it.qty || 0) / (it.factor > 0 ? it.factor : 1) / (1 + (+it.waste || 0) / 100), dig(it.qtyUnit || it.unit)),
  }));
  const keys = new Set(rows.map((r) => r.key));
  for (const b of contract?.baseline || []) if (b?.key && !keys.has(b.key)) { keys.add(b.key); rows.push({ key: b.key, cat: b.cat, item: b.item, unit: b.unit, qty: round(+b.qty || 0, dig(b.unit)) }); }
  return rows;
}

/** Fark tablosu CSV satırları (; ayraçlı; prices.js toCsv ile yazılır). diff.currency: tutarların para birimi (yoksa currency) */
export function diffTableRows(diff, { currency = '' } = {}) {
  currency = diff.currency || currency;
  const R = [[tOut('Kategori'), tOut('Kalem'), tOut('Poz'), tOut('Birim'), tOut('Eski miktar'), tOut('Yeni miktar'), tOut('Δ miktar'), 'Δ %', tOut('Birim fiyat ({currency})', { currency }), tOut('Eski tutar ({currency})', { currency }), tOut('Yeni tutar ({currency})', { currency }), tOut('Δ tutar ({currency})', { currency }), tOut('Durum')]];
  for (const r of diff.rows) R.push([srcOut(r.cat), itemOut(r), r.poz, unitLabelOut(r.unit), r.qOld, r.qNew, r.dQty, r.pct == null ? '' : round(r.pct, 2), r.price == null ? '' : round(r.price, 4), r.aOld ?? '', r.aNew ?? '', r.dAmt ?? '', tOut(DIFF_STATUS[r.status])]);
  R.push([tOut('Toplam'), '', '', '', '', '', '', '', '', diff.totals.old, diff.totals.new, diff.totals.d, diff.totals.pct == null ? '' : `${tOut('Keşif artışı')} ${pctOut(diff.totals.pct)}`]);
  return R;
}
