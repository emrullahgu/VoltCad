// Hak ediş — sözleşme keşfi (baz metraj) — saf mantık, DOM yok.
// Kayıt / arayüz: src/ext/progress.js · belge: docs/features/progress.md
//
// Sözleşme keşfi, keşif/maliyet modülünün (src/boqcost.js computeCost) fiyatlandırılmış satırlarından BİR KEZ dondurulur:
// poz numarası, tanımı, poz birimi, sözleşme birim fiyatı (sözleşme para biriminde) ve sözleşme miktarı kopyalanır.
// Fiyat listesi sonradan güncellense ya da kaldırılsa da sözleşme fiyatı değişmez (birim fiyatlı işte hak ediş sözleşme
// birim fiyatıyla düzenlenir). Elle "ek kalem" (ör. sonradan onaylanan yeni fiyat) eklenebilir.
//
// Birimler: sözleşme miktarı POZ BİRİMİNDEDİR (ör. 100 m). Çizimden gelen metraj miktarı (m, adet) çarpanla çevrilir:
//   q_poz = q_metraj × k          (k = prices.js unitFactor(metraj birimi, poz birimi).factor)
// Tutar: T = round₂(q_poz × P)    (P: sözleşme birim fiyatı; kuruşa yuvarlanır, yarım değer sıfırdan uzağa — Excel ROUND)
import { round, rowKey } from '../boqcost.js';
import { unitFactor, unitLabel, currencyCode, fold } from '../prices.js';

export const CONTRACT_VERSION = 1;
let seq = 0;
/** Kısa, oturum içinde tekil kimlik (sözleşme kalemi, dönem, satır, kesinti) */
export const newId = (p = 'K') => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;
const num = (v, d = null) => (v === '' || v == null || !Number.isFinite(+v) ? d : +v);
const str = (v, d = '') => (v == null ? d : String(v));
/** Poz karşılaştırma anahtarı (büyük/küçük harf, Türkçe karakter ve boşluk duyarsız) */
export const pozKey = (p) => fold(p).replace(/\s+/g, '');

/** Boş sözleşme */
export function emptyContract(currency = 'TRY') {
  return { v: CONTRACT_VERSION, name: '', currency: currencyCode(currency, 'TRY'), frozenAt: null, source: '', includeWaste: true, items: [] };
}

/** Sözleşme kalemini düzeltir (eksik alanlar, türler) */
export function normalizeItem(it, i = 0) {
  const o = it && typeof it === 'object' ? it : {};
  const unit = unitLabel(o.unit) || 'adet';
  const qtyUnit = unitLabel(o.qtyUnit) || unit;
  const f = num(o.factor);
  return {
    id: str(o.id) || newId('K'),
    key: str(o.key), // boqcost satır anahtarı "kategori|kalem" (çizimden ölçüm ve revizyon farkı için)
    no: str(o.no) || String(i + 1),
    poz: str(o.poz), desc: str(o.desc), item: str(o.item), cat: str(o.cat, 'Ek kalemler') || 'Ek kalemler',
    unit, qtyUnit, factor: f > 0 ? f : unitFactor(qtyUnit, unit).factor,
    qty: num(o.qty, 0), price: num(o.price, 0),
    waste: Math.min(100, Math.max(0, num(o.waste, 0))), // dondurmada miktara katılan fire % (metraj farkında net miktara dönmek için)
    src: o.src === 'manual' ? 'manual' : 'boq', note: str(o.note),
  };
}

/** Sözleşmeyi düzeltir; aynı nesneyi döndürür */
export function normalizeContract(c) {
  if (!c || typeof c !== 'object') return emptyContract();
  const d = emptyContract(c.currency);
  for (const [k, v] of Object.entries(d)) if (c[k] == null) c[k] = v;
  c.currency = currencyCode(c.currency, 'TRY');
  c.name = str(c.name);
  c.includeWaste = c.includeWaste !== false;
  c.items = (Array.isArray(c.items) ? c.items : []).filter((x) => x && typeof x === 'object').map(normalizeItem);
  const ids = new Set();
  for (const it of c.items) { while (ids.has(it.id)) it.id = newId('K'); ids.add(it.id); }
  return c;
}

/** Kalem tutarı (sözleşme fiyatıyla) */
export const itemAmount = (it, qty = it.qty) => round((+qty || 0) * (+it.price || 0), 2);
/** Sözleşme bedeli = Σ round₂(q × P) */
export function contractTotal(c) { return round((c?.items || []).reduce((s, it) => s + itemAmount(it), 0), 2); }

/**
 * Keşif/maliyet sonucundan sözleşme keşfi dondurur.
 * Yalnız fiyatı çözülmüş satırlar (status ok/warn) alınır; eşlenmemiş, fiyatı/kuru olmayan ve hariç satırlar atlanır
 * (skipped listesinde döner). Sözleşme birim fiyatı = poz fiyatı × kur (sözleşme para birimine), 4 ondalık.
 * Miktar: includeWaste (varsayılan) ise fire dahil miktar (MALIYET ara toplamı ile aynı), değilse net metraj.
 * @param {object} cost computeCost() sonucu
 * @param {{name?: string, includeWaste?: boolean, date?: string, source?: string}} o
 * @returns {{contract: object, skipped: {key: string, item: string, why: string}[]}}
 */
export function freezeContract(cost, o = {}) {
  const c = emptyContract(cost?.currency || 'TRY');
  c.name = str(o.name);
  c.includeWaste = o.includeWaste !== false;
  c.frozenAt = o.date || new Date().toISOString().slice(0, 10);
  c.source = str(o.source, 'Keşif / maliyet (MALIYET)');
  const skipped = [];
  let i = 0;
  for (const L of cost?.lines || []) {
    if (L.status !== 'ok' && L.status !== 'warn') { if (L.status !== 'skip') skipped.push({ key: L.key, item: L.item, why: L.status }); continue; }
    const factor = L.factor > 0 ? L.factor : 1;
    const q = (c.includeWaste ? L.qtyGross : L.qty) * factor;
    c.items.push(normalizeItem({
      id: newId('K'), key: L.key, no: String(++i), poz: L.poz, desc: L.pozDesc || L.item, item: L.item, cat: L.cat,
      unit: L.priceUnit || L.unit, qtyUnit: L.unit, factor, qty: round(q, 3), waste: c.includeWaste ? L.wastePct || 0 : 0, price: round((+L.unitPrice || 0) * (L.rate ?? 1), 4),
      src: 'boq', note: L.rate != null && L.rate !== 1 ? `${L.currency} × ${L.rate}` : '',
    }, i - 1));
  }
  return { contract: c, skipped };
}

/**
 * Yeniden dondurma: yeni keşifteki kalemler eskileriyle anahtar (yoksa poz) üzerinden eşlenir ve ESKİ kimlikleri alır;
 * böylece dönemlerdeki ölçümler kaybolmaz. Elle eklenen kalemler korunur. Yeni keşifte olmayan, ölçümü bulunan eski
 * kalemler de (miktar 0 ile) korunur ki geçmiş hak edişler bozulmasın.
 * @param {object} oldC eski sözleşme
 * @param {object} newC freezeContract().contract
 * @param {Set<string>} measured ölçüm kaydı olan kalem kimlikleri
 */
export function mergeContract(oldC, newC, measured = new Set()) {
  const out = normalizeContract({ ...newC, items: [] });
  const used = new Set();
  const byKey = new Map(), byPoz = new Map();
  for (const it of oldC?.items || []) { if (it.key && !byKey.has(it.key)) byKey.set(it.key, it); if (it.poz && !byPoz.has(pozKey(it.poz))) byPoz.set(pozKey(it.poz), it); }
  for (const it of newC.items || []) {
    const prev = (it.key && byKey.get(it.key)) || (it.poz && byPoz.get(pozKey(it.poz))) || null;
    const n = normalizeItem({ ...it });
    if (prev && !used.has(prev.id)) { n.id = prev.id; used.add(prev.id); }
    out.items.push(n);
  }
  for (const it of oldC?.items || []) {
    if (used.has(it.id)) continue;
    if (it.src === 'manual') out.items.push(normalizeItem(it));
    else if (measured.has(it.id)) out.items.push(normalizeItem({ ...it, qty: 0, note: `${it.note ? it.note + '; ' : ''}yeni keşifte yok` }));
  }
  out.items.forEach((it, i) => { it.no = String(i + 1); });
  return out;
}

/** Elle sözleşme kalemi (ek kalem / yeni fiyat) */
export function manualItem({ poz = '', desc = '', unit = 'adet', qty = 0, price = 0, cat = 'Ek kalemler', note = '' } = {}) {
  return normalizeItem({ id: newId('K'), key: rowKey(cat, desc || poz), poz, desc, item: desc, cat, unit, qtyUnit: unit, factor: 1, qty, price, src: 'manual', note });
}

/** Metraj miktarı (metraj biriminde) → poz birimine */
export const toPozUnit = (it, q) => (+q || 0) * (it.factor > 0 ? it.factor : 1);
