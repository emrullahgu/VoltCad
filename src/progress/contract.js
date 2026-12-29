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
import { unitFactor, unitLabel, unitKey, currencyCode, fold, isRowPoz } from '../prices.js';
import { t } from '../i18n.js';
import { todayIso } from '../i18nout.js';

export const CONTRACT_VERSION = 1;
/** Sözleşme birim fiyatının ondalığı: belgelerde bu haneyle yazılır, tutar yazılan fiyattan bulunur */
export const PRICE_DIGITS = 4;
let seq = 0;
/** Kısa, oturum içinde tekil kimlik (sözleşme kalemi, dönem, satır, kesinti) */
export const newId = (p = 'K') => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;
const num = (v, d = null) => (v === '' || v == null || !Number.isFinite(+v) ? d : +v);
const str = (v, d = '') => (v == null ? d : String(v));
/** Poz karşılaştırma anahtarı (büyük/küçük harf, Türkçe karakter ve boşluk duyarsız) */
export const pozKey = (p) => fold(p).replace(/\s+/g, '');

const plain = (x) => x != null && typeof x === 'object' && !Array.isArray(x);
/**
 * Düzeltilmiş (yeni) değeri eski nesnenin İÇİNE yazar ve eski nesneyi döndürür: düz nesnelerde fazlalık anahtarlar silinir,
 * ortak anahtarlar özyinelemeli işlenir; dizilerde öğeler (sayı eşitse sırayla, değilse id ile) eşlenir ve dizi kimliği korunur.
 * Böylece normalizasyon tekrar tekrar çağrılsa da arayüzün tuttuğu dönem / satır / kalem nesneleri projeden kopmaz.
 */
export function keepIdentity(orig, fresh) {
  if (orig === fresh) return orig;
  if (Array.isArray(orig) && Array.isArray(fresh)) {
    const objs = orig.filter(plain);
    const byId = new Map(objs.filter((x) => x.id != null).map((x) => [String(x.id), x]));
    const out = fresh.map((f, i) => {
      const o = objs.length === fresh.length ? objs[i] : plain(f) && f.id != null ? byId.get(String(f.id)) : undefined;
      return o !== undefined ? keepIdentity(o, f) : f;
    });
    orig.length = 0;
    orig.push(...out);
    return orig;
  }
  if (plain(orig) && plain(fresh)) {
    for (const k of Object.keys(orig)) if (!Object.prototype.hasOwnProperty.call(fresh, k)) delete orig[k];
    for (const [k, v] of Object.entries(fresh)) orig[k] = keepIdentity(orig[k], v);
    return orig;
  }
  return fresh;
}

/** Boş sözleşme */
export function emptyContract(currency = 'TRY') {
  return { v: CONTRACT_VERSION, name: '', currency: currencyCode(currency, 'TRY'), frozenAt: null, source: '', includeWaste: true, keepApproved: false, items: [], baseline: [] };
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
    ...(o.qd > QTY_DIGITS ? { qd: Math.min(9, Math.round(+o.qd)) } : {}), // ölçüm hanesi: poz birimi büyüyen kalemde (m → km) QTY_DIGITS’ten çok (mergeContract)
  };
}

/** Sözleşmeyi düzeltir; aynı nesneyi döndürür */
export function normalizeContract(c) {
  if (!c || typeof c !== 'object') return emptyContract();
  const d = emptyContract(c.currency);
  for (const [k, v] of Object.entries(d)) if (c[k] == null) c[k] = v;
  c.currency = currencyCode(c.currency, 'TRY');
  c.name = str(c.name);
  if (!(num(c.rounding?.from) != null && num(c.rounding?.to) != null)) delete c.rounding;
  c.includeWaste = c.includeWaste !== false;
  c.keepApproved = c.keepApproved === true; // true: onaydan sonra değişen birim fiyat yalnız yeni miktara uygulanır (periods.js)
  const raw = (Array.isArray(c.items) ? c.items : []).filter((x) => x && typeof x === 'object');
  const items = raw.map((x, i) => keepIdentity(x, normalizeItem(x, i))); // kalem nesnelerinin kimliği korunur
  if (Array.isArray(c.items)) { c.items.length = 0; c.items.push(...items); } else c.items = items;
  // dondurmada fiyatsız / hariç olduğu için sözleşmeye girmeyen metraj satırları (metraj farkında taban): {key, cat, item, unit, qty}
  c.baseline = (Array.isArray(c.baseline) ? c.baseline : []).filter((x) => x && typeof x === 'object' && x.key).map((x) => ({
    key: str(x.key), cat: str(x.cat), item: str(x.item), unit: str(x.unit), qty: num(x.qty, 0),
  }));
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
 * @param {{name?: string, includeWaste?: boolean, keepApproved?: boolean, date?: string, source?: string}} o
 * @returns {{contract: object, skipped: {key: string, item: string, why: string}[], rounded: {item: string, from: number, to: number, diff: number}[]}}
 *   rounded: birim fiyatın 4 ondalığa yuvarlanması tutarını değiştiren kalemler; toplamları contract.rounding {from: keşif, to: sözleşme}
 */
export function freezeContract(cost, o = {}) {
  const c = emptyContract(cost?.currency || 'TRY');
  c.name = str(o.name);
  c.includeWaste = o.includeWaste !== false;
  c.keepApproved = o.keepApproved === true;
  c.frozenAt = o.date || todayIso();
  const rounded = [];
  c.source = str(o.source, t('Keşif / maliyet (MALIYET)'));
  const skipped = [];
  let i = 0, from = 0;
  for (const L of cost?.lines || []) {
    if (L.status !== 'ok' && L.status !== 'warn') {
      if (L.status !== 'skip') skipped.push({ key: L.key, item: L.item, why: L.status });
      // sözleşmeye girmeyen satırın dondurma anındaki net metrajı: sonraki metraj farkında "eklendi" sayılmasın
      if (L.key) c.baseline.push({ key: str(L.key), cat: str(L.cat), item: str(L.item), unit: str(L.unit), qty: round(+L.qty || 0, 6) });
      continue;
    }
    const factor = L.factor > 0 ? L.factor : 1;
    const q = (c.includeWaste ? L.qtyGross : L.qty) * factor;
    const exact = (+L.unitPrice || 0) * (L.rate ?? 1);
    c.items.push(normalizeItem({
      id: newId('K'), key: L.key, no: String(++i), poz: L.poz, desc: L.pozDesc || L.item, item: L.item, cat: L.cat,
      unit: L.priceUnit || L.unit, qtyUnit: L.unit, factor, qty: round(q, 6), waste: c.includeWaste ? L.wastePct || 0 : 0, price: round(exact, PRICE_DIGITS),
      src: 'boq', note: L.rate != null && L.rate !== 1 ? `${L.currency} × ${L.rate}` : '',
    }, i - 1));
    const n = c.items.at(-1), was = round(q * exact, 2), is = itemAmount(n);
    from += was;
    if (Math.abs(is - was) > 0.004) rounded.push({ item: L.item, from: exact, to: n.price, diff: round(is - was, 2) });
  }
  if (rounded.length) c.rounding = { from: round(from, 2), to: contractTotal(c) };
  return { contract: c, skipped, rounded };
}

/** Kalemin dönemlerdeki ölçümlerini yeni poz birimine çevirir (tutarlar ve onaylı tutarlar değişmez; onay anındaki miktar ve fiyat da aynı birime geçer) */
function convertMeasures(periods, id, k, unit) {
  for (const p of periods) {
    if (p.cum?.[id] != null) p.cum[id] = round(p.cum[id] * k, 9);
    for (const L of p.lines || []) if (L.itemId === id) { L.value = round((+L.value || 0) * k, 9); if (L.expr) L.expr = `(${L.expr})*${String(k).replace('.', ',')}`; }
    const s = p.snap?.items?.[id];
    if (!s) continue;
    s.cum = round(s.cum * k, 9); s.prev = round(s.prev * k, 9);
    if (s.at && typeof s.at === 'object') s.at = { ...s.at, unit, ...(s.at.qty != null ? { qty: round(s.at.qty * k, 6) } : {}), ...(s.at.price != null ? { price: round(s.at.price / k, 8) } : {}) };
  }
}

/**
 * Yeniden dondurma: yeni keşifteki kalemler eskileriyle anahtar (yoksa poz) üzerinden eşlenir ve ESKİ kimlikleri alır;
 * böylece dönemlerdeki ölçümler kaybolmaz. Elle eklenen kalemler korunur. Yeni keşifte olmayan, ölçümü bulunan eski
 * kalemler de (miktar 0 ile) korunur ki geçmiş hak edişler bozulmasın.
 * @param {object} oldC eski sözleşme
 * @param {object} newC freezeContract().contract
 * @param {Set<string>} measured ölçüm kaydı olan kalem kimlikleri
 * @param {object[]|null} periods dönemler: poz birimi değişen kalemin (m → 100 m) ölçümleri yeni birime YERİNDE çevrilir. Verilmezse
 *   ölçümler çevrilemez: birimi değişen ölçülmüş kalem kimliğini yeni kaleme vermez (300 m, 300 km sayılmasın)
 */
export function mergeContract(oldC, newC, measured = new Set(), periods = null) {
  const out = normalizeContract({ ...newC, keepApproved: oldC?.keepApproved, items: [] });
  const used = new Set(), prevOf = new Map(), olds = oldC?.items || [];
  // ölçümün anlamı poz birimindedir: birimi değişen kalem ancak ölçümü çevrilebiliyorsa eski kimliği alır
  const link = (n, o) => {
    const u = unitFactor(o.unit, n.unit);
    if (!u.ok || (u.factor !== 1 && !periods && measured.has(o.id))) return;
    prevOf.set(n, o); used.add(o.id);
    if (u.factor !== 1) convertMeasures(periods || [], o.id, u.factor, n.unit);
  };
  // önce bütün anahtarlar, sonra poz: aynı pozlu başka bir kalem anahtarı duran kalemin ölçümlerini almasın.
  // Elle eklenen kalem yalnız anahtarıyla eşlenir (poz ortaksa ikisi de sözleşmede kalır).
  for (const it of newC.items || []) { const o = it.key && olds.find((x) => x.key === it.key && !used.has(x.id)); if (o) link(it, o); }
  // Aynı pozlu birden çok eski kalemde önce ölçümü olan eşlenir.
  const keys = new Set((newC.items || []).map((x) => x.key));
  for (const only of [true, false]) for (const it of newC.items || []) {
    if (prevOf.has(it) || !it.poz) continue;
    const o = olds.find((x) => !used.has(x.id) && (!only || measured.has(x.id)) && x.src !== 'manual' && !(x.key && keys.has(x.key)) && x.poz && pozKey(x.poz) === pozKey(it.poz)
        && (!isRowPoz(it.poz) || fold(x.desc) === fold(it.desc))); // "#12" yalnız satır numarasıdır: tanım da aynı olmalı
    if (o) link(it, o);
  }
  for (const it of newC.items || []) {
    const n = normalizeItem({ ...it }), o = prevOf.get(it);
    if (o) {
      n.id = o.id;
      // birim k kat büyüdüyse ölçümün hanesi de artar: 1234,567891 m = 1,234567891 km; 6 haneye yuvarlansa miktarsız dönemde tutar doğardı
      const qd = qtyDigits(o) - Math.round(Math.log10(unitFactor(o.unit, n.unit).factor));
      if (qd > QTY_DIGITS) n.qd = Math.min(9, qd); else delete n.qd;
    }
    out.items.push(n);
  }
  for (const it of olds) {
    if (used.has(it.id)) continue;
    if (it.src === 'manual') out.items.push(normalizeItem(it));
    else if (measured.has(it.id)) {
      const gone = t('{note}yeni keşifte yok', { note: '' }); // art arda dondurmada not yinelenmez
      out.items.push(normalizeItem({ ...it, ...(keys.has(it.key) ? { key: '' } : {}), qty: 0, note: it.note?.endsWith(gone) ? it.note : t('{note}yeni keşifte yok', { note: it.note ? it.note + '; ' : '' }) }));
    }
  }
  out.items.forEach((it, i) => { it.no = String(i + 1); });
  return out;
}

/** Elle sözleşme kalemi (ek kalem / yeni fiyat). Uzunluk poz birimlerinde (km, 100 m) metraj birimi m'dir ve çarpan
 *  unitFactor('m', poz birimi) olur; çizimden ölçülen metre böylece poz birimine çevrilir (1000 m → 1 km). */
export function manualItem({ poz = '', desc = '', unit = 'adet', qty = 0, price = 0, cat = 'Ek kalemler', note = '' } = {}) {
  const uf = unitFactor('m', unit);
  const len = uf.ok && unitLabel(unit) !== unitLabel('m') && uf.factor !== 1;
  return normalizeItem({ id: newId('K'), key: rowKey(cat, desc || poz), poz, desc, item: desc, cat, unit, qtyUnit: len ? 'm' : unit, factor: len ? uf.factor : 1, qty, price, src: 'manual', note });
}

const conv = (a, b) => { const u = unitFactor(a, b); return u.ok && !u.warn ? u.factor : null; };
/**
 * Kalemin güncel metrajı poz biriminde. Satırın KENDİ birimi (dondurmadan sonra m yerine km girilmiş olabilir) kalemin metraj birimine,
 * oradan sözleşmenin çarpanıyla poz birimine çevrilir: miktar sözleşme miktarıyla aynı ölçekte kalır (m ↔ takım 1:1; rc.7'nin 1:1 dondurduğu
 * kg ↔ ton da). Metraj birimine çevrilemiyorsa doğrudan poz birimine çevrilir.
 * Aynı ad birden çok birimle sayılıyorsa (anahtar "…|birim") birimi uyan satır alınır; başka kalemin satırı alınmaz.
 * @returns {{qty: number|null, row: object|null}} qty null: satır yok (row null) ya da birimi çevrilemiyor
 */
export function takeoffToPoz(it, rows, items = []) {
  const own = new Set(items.filter((x) => x !== it).map((x) => x.key));
  const tail = (a, b, u) => a.startsWith(`${b}|`) && ['m', unitKey(u)].includes(unitKey(a.slice(b.length + 1)));
  const list = (rows || []).filter((r) => r.key === it.key || (!own.has(r.key) && (tail(r.key, it.key, r.unit) || tail(it.key, r.key, it.qtyUnit))));
  list.sort((a, b) => (b.key === it.key) - (a.key === it.key));
  for (const r of list) {
    const g = conv(r.unit, it.qtyUnit), f = g == null ? conv(r.unit, it.unit) : g * (it.factor > 0 ? it.factor : 1);
    if (f != null) return { qty: r.qty * f, row: r };
  }
  return { qty: null, row: list[0] || null };
}

/** Metraj miktarı (metraj biriminde) → poz birimine */
export const toPozUnit = (it, q) => (+q || 0) * (it.factor > 0 ? it.factor : 1);

const longUnit = (it) => it?.factor < 1 || unitFactor('m', it?.unit).factor < 1; // km / 100 m pozu: 3 ondalık metreyi yutar
/** Dönem miktarının ondalığı (fire dahil sözleşme miktarı 43,8375 olabilir; tam miktar yazılabilsin) */
export const QTY_DIGITS = 6;
/** Kalemin ölçüm hanesi: poz birimi büyüyen kalemde (m → km) daha çok (mergeContract) */
export const qtyDigits = (it) => it?.qd || QTY_DIGITS;
/** Sözleşme miktarı aşıldı mı; 3 ondalıkla yuvarlanıp yazılmış tam miktar (43,838 / 43,8375) aşım değildir */
export const overQty = (it, cum) => it.qty > 0 && cum > it.qty * (1 + 1e-9) + (longUnit(it) ? 5e-7 : 5e-4);

/**
 * Yeniden dondurma para birimini değiştirip eski para birimindeki tutarları (onaylı dönem, elle fiyat farkı / kesinti,
 * elle ya da ölçümü kaldığı için korunan kalem) yenileriyle karıştırır mı?
 */
export function currencyClash(oldC, newC, periods = [], measured = new Set()) {
  if (!oldC?.items?.length || oldC.currency === newC.currency) return false;
  return periods.some((p) => p.locked || p.esc?.amount != null || Object.keys(p.ded || {}).length > 0) || mergeContract(oldC, newC, measured, structuredClone(periods)).items.length > newC.items.length;
}
