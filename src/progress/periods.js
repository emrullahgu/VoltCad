// Hak ediş — dönemler, ataşman (ölçüm) satırları, kümülatif / önceki / bu dönem miktarları — saf mantık, DOM yok.
// Kayıt / arayüz: src/ext/progress.js · belge: docs/features/progress.md
//
// Dönem: {id, no, date, start, title, locked, cum: {kalemId: kümülatif miktar}, lines: [ölçüm satırı], esc, ded, vatPct, note}
// Ölçüm (ataşman) satırı: {id, itemId, desc, expr, value, src: 'manual'|'sel'|'layer'|'boq', uids?, layers?, measure?}
//   - Satır o dönemde YAPILAN ARTIŞI verir (poz biriminde). expr verilmişse değer ifadeden hesaplanır (en × boy × adet gibi).
//   - Dönemde kalem için kum[kalemId] girilmişse (ör. "yapılan kablo boyu" katmandan ölçüldü) o değer KÜMÜLATİFTİR ve satırlar
//     yok sayılır (uyarı verilir).
// Bağıntılar (n: dönem sırası, kalem i):
//   Q_kum(n) = kum_n[i]  (girilmişse)  |  Q_kum(n−1) + Σ satır_n[i]
//   Q_bu(n)  = Q_kum(n) − Q_kum(n−1)                      (Q_kum(0) = 0)
//   T_kum(n) = round₂(Q_kum(n) × P_i),  T_önc = T_kum(n−1),  T_bu = T_kum − T_önc
// Bu yazım "bu dönem" toplamlarının dönemler boyunca sözleşme bedeline (iş tamamlanınca) tam olarak eklenmesini sağlar.
// Uyarılar: negatif bu dönem miktarı, negatif kümülatif, sözleşme miktarı aşımı (%), tarih sırası, ifade hatası.
import { evaluate } from '../params.js';
import { round } from '../boqcost.js';
import { entLength, entArea } from '../qprops.js';
import { unitToMeter } from '../calc.js';
import { findByUid } from '../uid.js';
import { newId, itemAmount } from './contract.js';

const num = (v, d = null) => (v === '' || v == null || !Number.isFinite(+v) ? d : +v);

/**
 * Miktar ifadesi (ataşman): "12,5*3", "2 x 4,20 x 3", "(10+2,5)*2". Türkçe ondalık virgül kabul edilir: rakamlar arasındaki
 * virgül ondalık sayılır; işlev bağımsız değişkenleri ';' ile ayrılmalıdır (max(1;2)). 'x' / '×' çarpmadır.
 * Değerlendirme params.js güvenli ayrıştırıcısıyla yapılır (eval yok).
 * @returns {{value: number|null, error: string|null}}
 */
export function evalQtyExpr(expr) {
  const s0 = String(expr ?? '').trim();
  if (!s0) return { value: null, error: null };
  const s = s0.replace(/(\d),(\d)/g, '$1.$2').replace(/(\d|\))\s*[x×X]\s*(?=[\d(.])/g, '$1*').replace(/;/g, ',');
  try { return { value: evaluate(s, {}), error: null }; } catch (err) { return { value: null, error: err.message || String(err) }; }
}

/** Satır değeri: ifade varsa ifadeden, yoksa value alanından */
export function lineValue(L) {
  if (L?.expr) { const r = evalQtyExpr(L.expr); return r.error ? null : r.value; }
  return num(L?.value, 0);
}

/** Dönemi düzeltir */
export function normalizePeriod(p, i = 0) {
  const o = p && typeof p === 'object' ? p : {};
  const lines = (Array.isArray(o.lines) ? o.lines : []).filter((x) => x && typeof x === 'object').map((L) => ({
    id: String(L.id || newId('S')), itemId: String(L.itemId || ''), desc: String(L.desc ?? ''), expr: String(L.expr ?? ''),
    value: num(L.value, 0), src: ['sel', 'layer', 'boq'].includes(L.src) ? L.src : 'manual',
    ...(Array.isArray(L.uids) ? { uids: L.uids.map(String) } : {}), ...(Array.isArray(L.layers) ? { layers: L.layers.map(String) } : {}),
    ...(L.measure ? { measure: String(L.measure) } : {}),
  }));
  const cum = {};
  for (const [k, v] of Object.entries(o.cum && typeof o.cum === 'object' ? o.cum : {})) { const x = num(v); if (x != null) cum[k] = x; }
  const ded = {};
  for (const [k, v] of Object.entries(o.ded && typeof o.ded === 'object' ? o.ded : {})) { const x = num(v); if (x != null) ded[k] = x; }
  const esc = o.esc && typeof o.esc === 'object' ? o.esc : {};
  const idx = {};
  for (const [k, v] of Object.entries(esc.idx && typeof esc.idx === 'object' ? esc.idx : {})) { const x = num(v); if (x != null) idx[k] = x; }
  return {
    id: String(o.id || newId('D')), no: Math.max(1, Math.round(num(o.no, i + 1))), date: String(o.date || ''), start: String(o.start || ''),
    title: String(o.title || ''), locked: !!o.locked, cum, lines, ded,
    esc: { pn: num(esc.pn), idx, ...(num(esc.amount) != null ? { amount: num(esc.amount) } : {}) },
    vatPct: num(o.vatPct), note: String(o.note || ''),
  };
}

/** Dönemleri numaraya göre sıralı düzeltir */
export function normalizePeriods(list) {
  const out = (Array.isArray(list) ? list : []).map(normalizePeriod).sort((a, b) => a.no - b.no || String(a.date).localeCompare(String(b.date)));
  return out;
}

/** Yeni dönem (bir sonraki numara) */
export function newPeriod(periods = [], date = new Date().toISOString().slice(0, 10)) {
  const no = periods.reduce((m, p) => Math.max(m, p.no || 0), 0) + 1;
  const prev = periods.find((p) => p.no === no - 1);
  return normalizePeriod({ id: newId('D'), no, date, start: prev?.date || '', title: `${no} No'lu hak ediş` });
}

/**
 * Tüm dönemlerin kalem miktarları ve tutarları.
 * @param {object} contract normalizeContract()
 * @param {object[]} periods normalizePeriods()
 * @returns {{periods: {p, items: Map<kalemId, {cum, prev, now, amtCum, amtPrev, amtNow, pct, src}>, work: {cum, prev, now}, warnings: string[]}[]}}
 */
export function computeQuantities(contract, periods) {
  const items = contract?.items || [];
  const last = new Map(items.map((it) => [it.id, 0]));
  const known = new Set(items.map((it) => it.id));
  const out = [];
  let prevDate = '';
  for (const p of periods) {
    const warnings = [];
    if (p.date && prevDate && p.date < prevDate) warnings.push(`Dönem tarihi (${p.date}) önceki dönemden (${prevDate}) önce`);
    if (p.date) prevDate = p.date;
    const inc = new Map();
    for (const L of p.lines) {
      if (!known.has(L.itemId)) { warnings.push(`Ölçüm satırı sözleşmede olmayan kaleme bağlı${L.desc ? `: "${L.desc}"` : ''}`); continue; }
      let v = num(L.value, 0);
      if (L.expr) { const r = evalQtyExpr(L.expr); if (r.error) { warnings.push(`İfade hatası (${L.expr}): ${r.error}`); continue; } v = r.value; }
      inc.set(L.itemId, (inc.get(L.itemId) || 0) + v);
    }
    const rows = new Map();
    let wc = 0, wp = 0;
    for (const it of items) {
      const prev = last.get(it.id) || 0;
      const hasCum = Object.prototype.hasOwnProperty.call(p.cum, it.id);
      if (hasCum && inc.has(it.id)) warnings.push(`${it.poz || it.desc}: kümülatif miktar girildiği için ölçüm satırları yok sayıldı`);
      const cum = round(hasCum ? p.cum[it.id] : prev + (inc.get(it.id) || 0), 3);
      const now = round(cum - prev, 3);
      const amtCum = itemAmount(it, cum), amtPrev = itemAmount(it, prev);
      const r = { cum, prev, now, amtCum, amtPrev, amtNow: round(amtCum - amtPrev, 2), pct: it.qty > 0 ? cum / it.qty * 100 : null, src: hasCum ? 'cum' : inc.has(it.id) ? 'lines' : 'carry' };
      rows.set(it.id, r);
      const tag = it.poz || it.desc || it.id;
      if (now < -1e-9) warnings.push(`${tag}: bu dönem miktarı negatif (${now}) — önceki kümülatiften az ölçüldü`);
      if (cum < -1e-9) warnings.push(`${tag}: kümülatif miktar negatif`);
      if (it.qty > 0 && cum > it.qty * (1 + 1e-9)) warnings.push(`${tag}: sözleşme miktarı aşıldı (%${(cum / it.qty * 100).toFixed(1)}) — iş artışı onayı gerekir`);
      else if (!(it.qty > 0) && cum > 1e-9) warnings.push(`${tag}: sözleşme miktarı 0 iken ölçüm var`);
      wc += amtCum; wp += amtPrev;
      last.set(it.id, cum);
    }
    wc = round(wc, 2); wp = round(wp, 2);
    out.push({ p, items: rows, work: { cum: wc, prev: wp, now: round(wc - wp, 2) }, warnings });
  }
  return { periods: out };
}

// ---------------------------------------------------------------- çizimden ölçüm

/**
 * Nesnelerden miktar (metre / adet / m²). Uzunluk: LINE, ARC, (LW)POLYLINE (qprops.entLength); alan: kapalı eğriler;
 * adet: nesne sayısı (MINSERT sütun × satır). Çizim birimi INSUNITS ile metreye çevrilir.
 * @param {CadDocument} doc
 * @param {object[]} ents nesneler
 * @param {'length'|'count'|'area'} mode
 * @returns {{value: number, n: number, skipped: number}}
 */
export function measureEntities(doc, ents, mode = 'length') {
  const um = unitToMeter(doc?.units ?? 4);
  let v = 0, n = 0, skipped = 0;
  for (const e of ents || []) {
    if (!e) continue;
    if (mode === 'count') { const w = e.type === 'INSERT' ? Math.max(1, e.columnCount | 0 || 1) * Math.max(1, e.rowCount | 0 || 1) : 1; v += w; n++; continue; }
    const x = mode === 'area' ? entArea(e) : entLength(e);
    if (x == null || !(x > 0)) { skipped++; continue; }
    v += mode === 'area' ? x * um * um : x * um; n++;
  }
  return { value: round(v, 3), n, skipped };
}

/** Katman(lar)daki model uzayı nesnelerinden ölçüm (katman adı büyük/küçük harf duyarsız; '*' joker) */
export function measureLayers(doc, layers, mode = 'length') {
  const pats = (layers || []).map((s) => String(s).trim()).filter(Boolean).map((s) => new RegExp(`^${s.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i'));
  const ents = [];
  if (doc && pats.length) for (const id of doc.order || []) { const e = doc.items.get(id)?.e; if (e && pats.some((r) => r.test(e.layer || '0'))) ents.push(e); }
  return measureEntities(doc, ents, mode);
}

/** UID listesindeki nesnelerden ölçüm; bulunamayan UID'ler missing'de döner */
export function measureUids(doc, uids, mode = 'length') {
  const ents = [], missing = [];
  for (const u of uids || []) { const f = doc ? findByUid(doc, u) : null; if (f?.e) ents.push(f.e); else missing.push(u); }
  return { ...measureEntities(doc, ents, mode), missing };
}

/** Kalemin metraj birimine göre varsayılan ölçüm türü */
export function defaultMeasure(it) {
  const u = String(it?.qtyUnit || it?.unit || '').toLowerCase();
  if (u === 'm' || u === 'km' || u === '100 m') return 'length';
  if (u === 'm²' || u === 'm2') return 'area';
  return 'count';
}

/** Ölçüm satırını çizimden yeniden ölçer (sel / layer); değer poz birimine çevrilir. Değişmezse null. */
export function remeasureLine(doc, L, item) {
  const mode = L.measure || defaultMeasure(item);
  let r = null;
  if (L.src === 'sel' && L.uids?.length) r = measureUids(doc, L.uids, mode);
  else if (L.src === 'layer' && L.layers?.length) r = measureLayers(doc, L.layers, mode);
  if (!r) return null;
  const k = item?.factor > 0 ? item.factor : 1;
  return { value: round(r.value * k, 3), raw: r };
}
