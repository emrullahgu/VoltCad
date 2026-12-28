// Hak ediş — fiyat farkı (kullanıcı şablonu), KDV, kesintiler (kullanıcı şablonu) ve icmal (özet) — saf mantık, DOM yok.
// Kayıt / arayüz: src/ext/progress.js · belge: docs/features/progress.md
//
// KAPSAM: VoltCAD yasal oran dağıtmaz ve mevzuat yorumu yapmaz. Kesinti türleri ve oranları, KDV oranı, fiyat farkı
// katsayıları ve B katsayısı tamamen KULLANICI ŞABLONUDUR. Kodda sabit oran yoktur; örnek şablon "KURGUSAL" etiketlidir.
//
// Fiyat farkı (şablon motoru; formül ve katsayılar kullanıcının güncel mevzuat metninden doğrulamasına bırakılır):
//   Pn = Σ_k a_k · I_n,k / I_0,k        (a_k: ağırlık, Σ a_k = 1 beklenir; I_0: temel endeks, I_n: dönem endeksi)
//   F_n = round₂(A_n · B · (Pn − 1))    (A_n: bu dönem sözleşme fiyatlarıyla yapılan iş; B: kullanıcı katsayısı)
//   Dönemde Pn doğrudan girilebilir (esc.pn) ya da fiyat farkı tutarı elle yazılabilir (esc.amount).
// İcmal (n. dönem; her satır için Kümülatif = Σ_{k≤n} bu dönem_k, Önceki = Kümülatif(n−1), Bu dönem = fark):
//   1 Sözleşme fiyatlarıyla yapılan iş           A_n
//   2 Fiyat farkı                                  F_n
//   3 Toplam                                       T_n = A_n + F_n
//   4 KDV (%v, kullanıcı)                          V_n = round₂(T_n · v/100)
//   5 Tahakkuk                                     G_n = T_n + V_n
//   6 Kesintiler (şablon; her biri)                D_n,j = round₂(taban_j · r_j/100)  ya da dönemde elle girilen tutar
//        taban: 'work' A_n, 'total' T_n, 'vat' V_n, 'gross' G_n
//   7 Kesintiler toplamı                           ΣD_n
//   8 Ödenecek tutar                               Ö_n = G_n − ΣD_n
// Onaylı (kilitli) dönem: onay anında alınan anlık görüntü (p.snap.icmal) kullanılır; şablon / KDV / kesinti oranı / B /
// endeks değişse de o dönemin satırları değişmez ve sonraki dönemin "Önceki" sütunları onaylı kümülatiften başlar.
import { round } from '../boqcost.js';
import { newId } from './contract.js';
import { numLocale, t, N_ } from '../i18n.js';

const num = (v, d = null) => (v === '' || v == null || !Number.isFinite(+v) ? d : +v);
// Kesinti tabanı / türü etiketleri: N_ işaretli kaynak metin — arayüzde t(), XLSX/PDF çıktısında tOut() ile çevrilir
export const DED_BASES = { work: N_('Yapılan iş (A)'), total: N_('Toplam (A + F)'), vat: N_('KDV'), gross: N_('Tahakkuk (KDV dahil)') };
export const DED_KINDS = { pct: N_('Oran (%)'), manual: N_('Dönemde elle tutar') };

/** Boş şablon (hiçbir oran yok) */
export function emptyTemplate() {
  return { vatPct: null, esc: { on: false, B: null, terms: [] }, deductions: [], fictional: false };
}

/**
 * KURGUSAL örnek şablon — gerçek/yasal oran DEĞİLDİR. Biçimi ve aritmetiği denemek içindir; adlar genel, oranlar uydurmadır.
 * Kullanıcı kendi sözleşmesindeki ve güncel mevzuattaki değerleri girmelidir.
 */
export function sampleTemplate() {
  return {
    vatPct: 10, fictional: true,
    esc: { on: true, B: 0.9, terms: [
      { key: 'L', label: t('Örnek endeks L (işçilik, kurgusal)'), weight: 0.3, base: 100 },
      { key: 'M', label: t('Örnek endeks M (malzeme, kurgusal)'), weight: 0.7, base: 200 },
    ] },
    deductions: [
      { id: 'ORN1', label: t('Örnek kesinti 1 (%2,5 iş tutarından — KURGUSAL)'), kind: 'pct', base: 'work', rate: 2.5, note: 'kurgusal' },
      { id: 'ORN2', label: t('Örnek kesinti 2 (%1,25 tahakkuktan — KURGUSAL)'), kind: 'pct', base: 'gross', rate: 1.25, note: 'kurgusal' },
      { id: 'ORN3', label: t('Örnek kesinti 3 (dönemde elle — KURGUSAL)'), kind: 'manual', base: 'work', rate: null, note: 'kurgusal' },
    ],
  };
}

/** Şablonu düzeltir */
export function normalizeTemplate(t) {
  const d = emptyTemplate();
  const o = t && typeof t === 'object' ? t : d;
  const esc = o.esc && typeof o.esc === 'object' ? o.esc : d.esc;
  const keys = new Set();
  return {
    vatPct: (() => { const v = num(o.vatPct); return v == null ? null : Math.min(100, Math.max(0, v)); })(),
    fictional: !!o.fictional,
    esc: {
      on: !!esc.on, B: num(esc.B),
      terms: (Array.isArray(esc.terms) ? esc.terms : []).filter((x) => x && typeof x === 'object').map((x, i) => {
        let key = String(x.key || `E${i + 1}`).trim() || `E${i + 1}`;
        while (keys.has(key)) key += '_';
        keys.add(key);
        return { key, label: String(x.label || key), weight: num(x.weight, 0), base: num(x.base) };
      }),
    },
    deductions: (Array.isArray(o.deductions) ? o.deductions : []).filter((x) => x && typeof x === 'object').map((x) => ({
      id: String(x.id || newId('C')), label: String(x.label || 'Kesinti'), kind: x.kind === 'manual' ? 'manual' : 'pct',
      base: DED_BASES[x.base] ? x.base : 'work', rate: num(x.rate), note: String(x.note || ''),
    })),
  };
}

/**
 * Dönemin fiyat farkı katsayısı Pn.
 * @returns {{pn: number|null, how: 'none'|'direct'|'index', warnings: string[], terms: {key, label, weight, base, cur, ratio}[]}}
 */
export function priceIndex(tpl, period) {
  const warnings = [], terms = [], gaps = [];
  if (!tpl?.esc?.on) return { pn: null, how: 'none', warnings, terms };
  if (period?.esc?.pn != null) return { pn: period.esc.pn, how: 'direct', warnings, terms };
  const T = tpl.esc.terms || [];
  if (!T.length) { warnings.push(t('Fiyat farkı açık ama endeks terimi tanımlı değil (Pn girilmeli)')); return { pn: null, how: 'none', warnings, terms, gaps: [...warnings] }; }
  let pn = 0, wsum = 0, ok = true;
  for (const tm of T) {
    const cur = num(period?.esc?.idx?.[tm.key]);
    const ratio = tm.base > 0 && cur != null ? cur / tm.base : null;
    terms.push({ ...tm, cur, ratio });
    wsum += tm.weight || 0;
    if (ratio == null) { ok = false; warnings.push(tm.base > 0 ? t('{label}: dönem endeksi girilmemiş', { label: tm.label }) : t('{label}: temel endeks girilmemiş', { label: tm.label })); gaps.push(warnings.at(-1)); continue; }
    pn += (tm.weight || 0) * ratio;
  }
  if (Math.abs(wsum - 1) > 1e-6) warnings.push(t('Fiyat farkı ağırlıkları toplamı {wsum} (1 olmalı)', { wsum: (+wsum.toFixed(6)).toLocaleString(numLocale(), { maximumFractionDigits: 6 }) }));
  return { pn: ok ? round(pn, 6) : null, how: ok ? 'index' : 'none', warnings, terms, gaps };
}

/**
 * Tüm dönemlerin icmali.
 * @param {object} tpl normalizeTemplate()
 * @param {object} q computeQuantities() sonucu
 * @returns {{rows: object[]}} her dönem için {p, now: {...}, cum: {...}, prev: {...}, pn, ded: [{id,label,now,cum,prev}], warnings, gaps}
 *   gaps: ödenecek tutarı eksik bırakan girilmemiş değerler (metin); escGap: fiyat farkı açık ama hesaplanamadı (0,00 bir sonuç değildir)
 */
export function computeIcmal(tpl, q) {
  const acc = { work: 0, esc: 0, total: 0, vat: 0, gross: 0, dedTotal: 0, pay: 0 };
  let redo = 0; // birim fiyat değişikliğinden gelen kısım (A'nın içindedir; yalnız gösterilir)
  const addRedo = (r, v) => { r.prev.redo = redo; r.now.redo = v; redo = r.cum.redo = round(redo + v, 2); return r; };
  const dacc = new Map(), dname = new Map();
  const out = [];
  for (const P of q.periods) {
    const p = P.p, warnings = [], gaps = [];
    const S = p.locked && p.snap?.icmal ? p.snap.icmal : null;
    if (S) {
      const n2 = (o, k) => round(num(o?.[k], 0), 2);
      const pick = (o) => Object.fromEntries(Object.keys(acc).map((k) => [k, n2(o, k)]));
      const now = pick(S.now), prev = pick(S.prev), cum = pick(S.cum);
      if (Object.keys(acc).some((k) => Math.abs(acc[k] - prev[k]) > 0.005)) warnings.push(t('{no} No\'lu hak ediş onaylı: önceki icmal onaydan sonra değişti — onaylı değerler kullanıldı', { no: p.no }));
      for (const k of Object.keys(acc)) acc[k] = cum[k];
      const ded = S.ded.filter((d) => d && typeof d === 'object').map((d) => ({ id: String(d.id), label: String(d.label || ''), now: n2(d, 'now'), prev: n2(d, 'prev'), cum: n2(d, 'cum') }));
      for (const d of ded) { dacc.set(d.id, d.cum); dname.set(d.id, d.label); }
      out.push(addRedo({ p, now, prev, cum: { ...cum }, pn: num(S.pn), escHow: String(S.escHow || 'none'), escTerms: Array.isArray(S.escTerms) ? S.escTerms : [], vatPct: num(S.vatPct), ded, frozen: true, gaps: Array.isArray(S.gaps) ? S.gaps.map(String) : [], escGap: !!S.escGap, warnings: [...P.warnings, ...warnings, ...(Array.isArray(S.gaps) ? S.gaps.map(String) : [])] }, P.redo || 0));
      continue;
    }
    const A = P.work.now;
    const pi = priceIndex(tpl, p);
    warnings.push(...pi.warnings);
    let F = 0, escHow = 'none', escGap = false;
    if (tpl.esc?.on) {
      if (p.esc?.amount != null) { F = round(p.esc.amount, 2); escHow = 'manual'; }
      else if (pi.pn != null) {
        if (tpl.esc.B == null) { escGap = true; gaps.push(t('Fiyat farkı B katsayısı girilmemiş (fiyat farkı hesaplanmadı)')); warnings.push(gaps.at(-1)); }
        else { F = round(A * tpl.esc.B * (pi.pn - 1), 2); escHow = pi.how; }
      } else { escGap = true; gaps.push(...pi.gaps); }
    }
    const T = round(A + F, 2);
    const vp = p.vatPct != null ? p.vatPct : tpl.vatPct;
    if (vp == null) { gaps.push(t('KDV oranı girilmemiş (0 alındı) — şablonda ya da dönemde girin')); warnings.push(gaps.at(-1)); }
    const V = round(T * (vp || 0) / 100, 2);
    const G = round(T + V, 2);
    const bases = { work: A, total: T, vat: V, gross: G };
    const ded = [];
    let Dsum = 0;
    for (const d of tpl.deductions || []) {
      let v;
      if (d.kind === 'manual') v = round(num(p.ded?.[d.id], 0), 2);
      else if (p.ded?.[d.id] != null) v = round(p.ded[d.id], 2); // dönemde elle düzeltme
      else { if (d.rate == null) { gaps.push(t('"{label}": oran girilmemiş', { label: d.label })); warnings.push(gaps.at(-1)); } v = round((bases[d.base] || 0) * (d.rate || 0) / 100, 2); }
      const prev = dacc.get(d.id) || 0, cum = round(prev + v, 2);
      dacc.set(d.id, cum); dname.set(d.id, d.label);
      ded.push({ id: d.id, label: d.label, now: v, prev, cum });
      Dsum += v;
    }
    // şablondan silinmiş ama onaylı dönemde kesilmiş kalem: kümülatif toplamda durduğu için satırı da görünür
    for (const [id, cum] of dacc) if (cum && !ded.some((d) => d.id === id)) ded.push({ id, label: dname.get(id) || '', now: 0, prev: cum, cum });
    Dsum = round(Dsum, 2);
    const pay = round(G - Dsum, 2);
    const now = { work: A, esc: F, total: T, vat: V, gross: G, dedTotal: Dsum, pay };
    const prev = { ...acc };
    for (const k of Object.keys(acc)) acc[k] = round(acc[k] + now[k], 2);
    if (pay < 0) warnings.push(t('Ödenecek tutar negatif'));
    out.push(addRedo({ p, now, prev, cum: { ...acc }, pn: pi.pn, escHow, escTerms: pi.terms, vatPct: vp, ded, gaps, escGap, warnings: [...P.warnings, ...warnings] }, P.redo || 0));
  }
  return { rows: out };
}
