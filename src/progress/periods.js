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
// Onaydan sonra birim fiyat değişirse önceden onaylanan işin farkı R = round₂(Q_önc × P) − T_önc de bu döneme girer (redo; ayrı yazılır).
// contract.keepApproved açıkken girmez: T_kum(n) = T_önc + round₂(Q_bu × P), eski miktar onaylı tutarında kalır.
// Bu yazım "bu dönem" toplamlarının dönemler boyunca sözleşme bedeline (iş tamamlanınca) tam olarak eklenmesini sağlar.
// Uyarılar: negatif bu dönem miktarı, negatif kümülatif, sözleşme miktarı aşımı (%), tarih sırası, ifade hatası.
import { evaluate } from '../params.js';
import { round } from '../boqcost.js';
import { entLength, entArea } from '../qprops.js';
import { unitToMeter } from '../calc.js';
import { findByUid } from '../uid.js';
import { newId, itemAmount, contractTotal, keepIdentity, qtyDigits, overQty } from './contract.js';
import { unitFactor, unitLabel, unitDim } from '../prices.js';
import { t, fmtNum, numLocale, unpackMessage } from '../i18n.js';
import { dateUi, todayIso } from '../i18nout.js';

const num = (v, d = null) => (v === '' || v == null || !Number.isFinite(+v) ? d : +v);

/**
 * Miktar ifadesi (ataşman): "12,5*3", "2 x 4,20 x 3", "(10+2,5)*2", "1.250,50", "3 x -2". Türkçe ondalık virgül kabul edilir:
 * rakamlar arasındaki virgül ondalık sayılır; binlik ayracı nokta, ardından ondalık virgül geldiğinde ("1.250,50") ya da iki ve
 * daha çok üçlü grupta ("1.250.000") atılır; Excel'den gelen boşluklu binlik ("1 250,50") de okunur (tek grup "1.250" belirsizdir, ondalık nokta sayılır); işlev bağımsız
 * değişkenleri ';' ile ayrılmalıdır (max(1;2)). 'x' / '×' çarpmadır; ardından işaretli sayı gelebilir ("3 x -2").
 * Değerlendirme params.js güvenli ayrıştırıcısıyla yapılır (eval yok).
 * @returns {{value: number|null, error: string|null}}
 */
export function evalQtyExpr(expr) {
  const s0 = String(expr ?? '').trim();
  if (!s0) return { value: null, error: null };
  const s = qtyExprSyntax(s0).replace(/;/g, ',');
  try { return { value: evaluate(s, {}), error: null }; } catch (err) { return { value: null, error: err.message || String(err) }; }
}

/** Türkçe yazımı ayrıştırıcı sözdizimine çevirir (binlik nokta, ondalık virgül, x / × çarpımı); ';' dokunulmaz */
export function qtyExprSyntax(expr) {
  return String(expr ?? '').trim()
    .replace(/(?<![\d.,])(?<![\d.,]\s+)\d{1,3}(?:\s\d{3})+(?!\d)(?!\s+[\d.,])/g, (m) => m.replace(/\s/g, '')) // 1 250,50 → 1250,50 ("1 2" hatadır)
    .replace(/(?<![\d.,])\d{1,3}(?:\.\d{3})+(?=,\d)/g, (m) => m.replace(/\./g, '')) // 1.250,50 → 1250,50
    .replace(/(?<![\d.,])\d{1,3}(?:\.\d{3}){2,}(?![\d.,])/g, (m) => m.replace(/\./g, '')) // 1.250.000 → 1250000
    .replace(/(\d),(\d)/g, '$1.$2').replace(/(\d|\))\s*[x×X]\s*(?=-?\s*[\d(.])/g, '$1*');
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
    ...(o.locked && validSnap(o.snap) ? { snap: o.snap } : {}),
  };
}

/** Onay anlık görüntüsü geçerli mi: {t, items: {kalemId: {cum, prev, amtCum, amtPrev, at?: {poz, desc, unit, qty, price}}}, contract?: {total, currency, frozenAt, n}, icmal: {now, prev, cum, ded, ...}} */
function validSnap(s) {
  return !!(s && typeof s === 'object' && s.items && typeof s.items === 'object' && s.icmal && typeof s.icmal === 'object'
    && ['now', 'prev', 'cum'].every((k) => s.icmal[k] && typeof s.icmal[k] === 'object') && Array.isArray(s.icmal.ded));
}

/**
 * Onaylı (kilitli) dönemin anlık görüntüsü: o andaki miktar/tutar satırları ve icmal. Kilitli dönem bundan sonra şablon,
 * sözleşme fiyatı ya da önceki dönem değişse de bu değerlerle raporlanır ve sonraki dönemin "önceki" sütunlarına girer.
 * @param {object} P computeQuantities().periods[n]
 * @param {object} I computeIcmal().rows[n]
 * @param {object|null} o belgeye yazılan öbür bilgiler (v: 2): {meta, warn, qwarn, diff}. Yalnız gerçek onay anında verilir (model.js setLocked);
 *   görüntüsüz eski kilitli dönem sonradan dondurulurken verilmez, çünkü o anki değerler onay anınınki değildir
 */
export function snapshotOf(P, I, o = null) {
  const items = {};
  for (const [id, x] of P.items) items[id] = { cum: x.cum, prev: x.prev, amtCum: x.amtCum, amtPrev: x.amtPrev, ...(x.it ? { at: { no: x.it.no, poz: x.it.poz, desc: x.it.desc, unit: x.it.unit, qty: x.it.qty, price: x.it.price } } : {}) };
  const cp = (o) => JSON.parse(JSON.stringify(o ?? null));
  return {
    t: new Date().toISOString(), ...(o ? { v: 2, on: todayIso(), ...cp(o), esc: { on: !!I.escOn, B: I.B ?? null }, fictional: !!I.fictional } : {}), items, redo: P.redo || 0, ...(P.contract ? { contract: cp(P.contract) } : {}),
    icmal: { now: cp(I.now), prev: cp(I.prev), cum: cp(I.cum), ded: cp(I.ded), pn: I.pn ?? null, escHow: I.escHow || 'none', escTerms: cp(I.escTerms || []), vatPct: I.vatPct ?? null, ...(I.gaps?.length ? { gaps: cp(I.gaps), escGap: !!I.escGap } : {}) },
  };
}

/** Dönemleri numaraya göre sıralı düzeltir. Dizi ve dönem / satır nesneleri yerinde düzeltilir (kimlik korunur; arayüzün
 *  tuttuğu başvurular geçerli kalır); dizi değilse yeni dizi döner. */
export function normalizePeriods(list) {
  const out = (Array.isArray(list) ? list : []).map((o, i) => (o && typeof o === 'object' && !Array.isArray(o) ? keepIdentity(o, normalizePeriod(o, i)) : normalizePeriod(o, i)))
    .sort((a, b) => a.no - b.no || String(a.date).localeCompare(String(b.date)));
  if (!Array.isArray(list)) return out;
  list.length = 0;
  list.push(...out);
  return list;
}

/**
 * Onaylı dönemde kalemin onay anındaki sözleşme bilgisi (poz, tanım, birim, miktar, birim fiyat). Bunları saklamayan eski
 * görüntüde sözleşme miktarı bilinmez; güncel fiyat da ancak onaylı tutarı veriyorsa yazılır (null: çıktılarda "—").
 */
function itemAt(it, s) {
  if (s?.at && typeof s.at === 'object') return { ...it, poz: String(s.at.poz ?? it.poz), desc: String(s.at.desc ?? it.desc), no: String(s.at.no ?? it.no), unit: String(s.at.unit || it.unit), qty: num(s.at.qty), price: num(s.at.price) };
  if (!s) return { ...it, qty: null, price: null }; // onaydan sonra eklenen kalem onaylı sözleşmede yoktur
  return { ...it, qty: null, price: Math.abs(num(s.cum, 0)) > 1e-9 && !priceDiffers(it, s) ? it.price : null };
}
/** redo saklamayan eski onayda önceki işin birim fiyat farkı: onay anındaki fiyattan geri bulunur (fiyatı da saklanmamış kalem katılmaz) */
const oldRedo = (S) => round(Object.values(S.items).reduce((s, x) => s + (num(x?.at?.price) != null ? round(num(x.prev, 0) * x.at.price, 2) - num(x.amtPrev, 0) : 0), 0), 2);
const priceDiffers = (it, s) => Math.abs(itemAmount(it, num(s.cum, 0)) - num(s.amtCum, 0)) > 0.005;

/** Yeni dönem (bir sonraki numara) */
export function newPeriod(periods = [], date = todayIso()) {
  const no = periods.reduce((m, p) => Math.max(m, p.no || 0), 0) + 1;
  const prev = periods.find((p) => p.no === no - 1);
  return normalizePeriod({ id: newId('D'), no, date, start: prev?.date || '', title: t('{no} No\'lu hak ediş', { no }) });
}

/**
 * Tüm dönemlerin kalem miktarları ve tutarları.
 * @param {object} contract normalizeContract()
 * @param {object[]} periods normalizePeriods()
 * @returns {{periods: {p, items: Map<kalemId, {cum, prev, now, amtCum, amtPrev, amtNow, pct, src, it}>, work: {cum, prev, now}, redo: number, contract: {total, currency, frozenAt, n}, warnings: string[]}[]}}
 *   it: satırın geçerli sözleşme bilgisi (onaylı dönemde onay anındaki); contract.total null: onay anındaki bedel bilinmiyor
 */
export function computeQuantities(contract, periods) {
  const items = contract?.items || [];
  const last = new Map(items.map((it) => [it.id, 0]));
  const lastAmt = new Map(); // önceki dönemin kümülatif tutarı (onaylı dönemde anlık görüntüden)
  const known = new Set(items.map((it) => it.id));
  const out = [];
  const live = { total: contractTotal(contract), currency: contract?.currency || '', frozenAt: contract?.frozenAt ?? null, n: items.length, name: contract?.name || '', rounding: contract?.rounding ?? null };
  let prevDate = '', prevCur = '';
  for (const p of periods) {
    const warnings = [];
    if (p.date && prevDate && p.date < prevDate) warnings.push(t('Dönem tarihi ({date}) önceki dönemden ({prevDate}) önce', { date: dateUi(p.date), prevDate: dateUi(prevDate) }));
    if (p.date) prevDate = p.date;
    const S = p.locked && p.snap ? p.snap : null; // onaylı dönem: anlık görüntü
    const con = S?.contract && typeof S.contract === 'object' ? { ...live, name: '', rounding: null, ...S.contract } : S ? { ...live, total: null, frozenAt: null, name: '', rounding: null } : live;
    if (prevCur && con.currency && prevCur !== con.currency) warnings.push(t('{no} No\'lu hak ediş: para birimi önceki dönemden farklı ({a} → {b}) — kümülatif tutarlar farklı para birimlerini toplar', { no: p.no, a: prevCur, b: con.currency }));
    prevCur = con.currency;
    const inc = new Map();
    if (!S) for (const L of p.lines) {
      if (!known.has(L.itemId)) { warnings.push(t('Ölçüm satırı sözleşmede olmayan kaleme bağlı{desc}', { desc: L.desc ? `: "${L.desc}"` : '' })); continue; }
      let v = num(L.value, 0);
      if (L.expr) { const r = evalQtyExpr(L.expr); if (r.error) { warnings.push(t('İfade hatası ({expr}): {error}', { expr: L.expr, error: r.error })); continue; } v = r.value; }
      inc.set(L.itemId, (inc.get(L.itemId) || 0) + v);
    }
    const rows = new Map();
    let wc = 0, wp = 0, redoSum = 0;
    let drift = false;
    for (const it of items) {
      const livePrev = last.get(it.id) || 0;
      const liveAmtPrev = lastAmt.has(it.id) ? lastAmt.get(it.id) : itemAmount(it, livePrev);
      let prev = livePrev, amtPrev = liveAmtPrev, cum, amtCum, src;
      const s = S?.items?.[it.id];
      if (S) {
        // onaylı dönem: miktar ve tutarlar onay anındaki değerler (sonradan eklenen kalem: onaylı kümülatifte yoktur)
        if (s) {
          prev = num(s.prev, livePrev); amtPrev = num(s.amtPrev, liveAmtPrev); cum = num(s.cum, prev); amtCum = num(s.amtCum, itemAmount(it, cum));
          if (Math.abs(prev - livePrev) > 1e-6 || Math.abs(amtPrev - liveAmtPrev) > 0.005) drift = true;
        } else { if (livePrev || liveAmtPrev) drift = true; prev = amtPrev = cum = amtCum = 0; } // onaylı belgede olmayan kalem onun toplamına girmez
        src = 'snap';
      } else {
        const hasCum = Object.prototype.hasOwnProperty.call(p.cum, it.id);
        if (hasCum && inc.has(it.id)) warnings.push(t('{poz}: kümülatif miktar girildiği için ölçüm satırları yok sayıldı', { poz: it.poz || it.desc }));
        cum = round(hasCum ? p.cum[it.id] : prev + (inc.get(it.id) || 0), qtyDigits(it));
        // onaylı tutar güncel fiyattan farklıysa (redo) keepApproved'da yeni miktar güncel fiyatla, eksilen miktar onaylı tutarıyla orantılı
        amtCum = !contract.keepApproved || Math.abs(itemAmount(it, prev) - amtPrev) <= 0.004 ? itemAmount(it, cum) : round(cum < prev && prev > 0 ? amtPrev * cum / prev : amtPrev + itemAmount(it, cum - prev), 2);
        src = hasCum ? 'cum' : inc.has(it.id) ? 'lines' : 'carry';
      }
      const now = round(cum - prev, qtyDigits(it)), v = S ? itemAt(it, s) : it;
      const r = { cum, prev, now, amtCum, amtPrev, amtNow: round(amtCum - amtPrev, 2), pct: v.qty > 0 ? cum / v.qty * 100 : null, src, it: v };
      rows.set(it.id, r);
      const tag = v.poz || v.desc || it.id;
      // birim fiyat onaydan sonra değişti: önceki işin fiyat farkı da bu döneme düşer (T_bu = Q_kum × P − T_önc)
      const redo = S ? 0 : round(itemAmount(it, prev) - amtPrev, 2);
      if (redo) {
        const q = { tag, qty: fmtNum(prev, 6), unit: unitLabel(it.unit), amount: redo.toLocaleString(numLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }) };
        if (!contract.keepApproved) redoSum += redo;
        warnings.push(contract.keepApproved ? t('{tag}: birim fiyat onaydan sonra değişti — önceden onaylanan {qty} {unit} iş onaylı tutarında kaldı, {amount} fark hak edişe yazılmadı', q)
          : t('{tag}: birim fiyat onaydan sonra değişti — önceden onaylanan {qty} {unit} işin {amount} tutarındaki farkı bu döneme girdi', q));
      }
      if (now < -1e-9) warnings.push(t('{tag}: bu dönem miktarı negatif ({now}) — önceki kümülatiften az ölçüldü', { tag, now }));
      if (cum < -1e-9) warnings.push(t('{tag}: kümülatif miktar negatif', { tag }));
      if (overQty(v, cum)) warnings.push(t('{tag}: sözleşme miktarı aşıldı (%{cum}) — iş artışı onayı gerekir', { tag, cum: fmtNum(cum / v.qty * 100, 1) }));
      else if (v.qty != null && !(v.qty > 0) && cum > 1e-9) warnings.push(t('{tag}: sözleşme miktarı 0 iken ölçüm var', { tag }));
      wc += amtCum; wp += amtPrev;
      last.set(it.id, cum);
      lastAmt.set(it.id, amtCum);
    }
    // yeniden dondurmada sözleşmeden çıkan (ölçümsüz) kalem onaylı belgede kalır
    if (S) for (const [id, s] of Object.entries(S.items)) if (!known.has(id) && s?.at) {
      const v = itemAt({ id, no: '', poz: '', desc: '', unit: '' }, s), cum = num(s.cum, 0), prev = num(s.prev, 0), amtCum = num(s.amtCum, 0), amtPrev = num(s.amtPrev, 0);
      rows.set(id, { cum, prev, now: round(cum - prev, 9), amtCum, amtPrev, amtNow: round(amtCum - amtPrev, 2), pct: v.qty > 0 ? cum / v.qty * 100 : null, src: 'snap', it: v });
    }
    if (S?.v >= 2) warnings.splice(0, warnings.length, ...(Array.isArray(S.qwarn) ? S.qwarn.map(unpackMessage) : [])); // onay anındaki uyarılar
    if (drift) warnings.push(t('{no} No\'lu hak ediş onaylı: önceki dönem(ler) onaydan sonra değişti — onaylı değerler kullanıldı', { no: p.no }));
    wc = round(wc, 2); wp = round(wp, 2);
    out.push({ p, items: rows, work: { cum: wc, prev: wp, now: round(wc - wp, 2) }, redo: S ? num(S.redo) ?? oldRedo(S) : round(redoSum, 2), contract: con, warnings, frozen: !!S });
  }
  return { periods: out };
}

/** Dönemin belgelerine yazılan satırlar [{id, x}]: taslakta sözleşme kalemleri, onaylı dönemde onay anındaki sözleşme (sırasıyla) */
export function printedRows(contract, P) {
  const items = contract?.items || [];
  if (!P?.frozen) return items.map((it) => ({ id: it.id, x: P?.items.get(it.id) }));
  const S = P.p.snap.items;
  return [...P.items].filter(([id, x]) => S[id] || x.cum || x.prev).map(([id, x]) => ({ id, x })).sort((a, b) => (parseInt(a.x.it.no, 10) || 0) - (parseInt(b.x.it.no, 10) || 0));
}

/** Ölçüm satırı miktara girdi mi: '' girdi, 'cum' kalemde kümülatif girildi, 'expr' ifade hatalı, 'item' kalem sözleşmede yok. Dönemin kendi (kilitli) girdisinden bulunur */
export function lineIgnored(P, L) {
  if (!P.items.has(L.itemId)) return 'item';
  if (Object.prototype.hasOwnProperty.call(P.p.cum, L.itemId)) return 'cum';
  return L.expr && evalQtyExpr(L.expr).error ? 'expr' : '';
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
    const x = mode === 'area' ? (e.type === 'HATCH' ? null : entArea(e)) : entLength(e); // tarama, sınır nesnesiyle iki kez sayılmasın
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

const MODE_UNIT = { length: 'm', area: 'm²', count: 'adet' };
/** Ölçüm türü kalemin birimine yazılabilir mi: ölçü aynıysa, dondurmada kabul edilen metraj birimiyse ya da sayılan kalemin birimi tanınmıyorsa (nokta, set) */
export function measureFits(it, mode = 'length') {
  const mu = MODE_UNIT[mode] || 'adet', u = it?.unit;
  return unitFactor(mu, it?.qtyUnit || u).ok || unitFactor(mu, u).ok || (mode === 'count' && unitDim(u) == null);
}
/**
 * Çizimden ölçülen değeri (uzunluk m, alan m², adet) kalemin poz birimine çevirir:
 *   ölçüm birimi kalemin metraj birimiyse  q_poz = q × k (kalem çarpanı)
 *   değilse ve birimler dönüşebiliyorsa      q_poz = q × unitFactor(ölçüm birimi, poz birimi)   (ör. m → km: 0,001)
 *   aksi hâlde                               q_poz = q × k
 */

export function measureToPoz(it, value, mode = 'length') {
  const v = +value || 0;
  const k = it?.factor > 0 ? it.factor : 1;
  const mu = MODE_UNIT[mode] || 'adet';
  if (unitLabel(it?.qtyUnit || it?.unit) === unitLabel(mu)) return v * k;
  const uf = unitFactor(mu, it?.unit);
  return uf.ok ? v * uf.factor : v * unitFactor(mu, it?.qtyUnit).factor * k;
}

/** Ölçüm satırını çizimden yeniden ölçer (sel / layer); değer poz birimine çevrilir. Değişmezse null. */
export function remeasureLine(doc, L, item) {
  const mode = L.measure || defaultMeasure(item);
  let r = null;
  if (L.src === 'sel' && L.uids?.length) r = measureUids(doc, L.uids, mode);
  else if (L.src === 'layer' && L.layers?.length) r = measureLayers(doc, L.layers, mode);
  if (!r) return null;
  return { value: round(measureToPoz(item, r.value, mode), qtyDigits(item)), raw: r };
}
