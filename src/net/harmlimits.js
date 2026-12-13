// Harmonik sınır profilleri ve emisyon tahsisi (Dalga 2e-4) — saf mantık, DOM yok.
// Veri: data/regs/harmonic-limits/*.json (kullanıcı doğrulamalı; her profil kaynak, URL ve "verify" bayrağı taşır)
// Kullanan: src/net/harmflow.js (HARMONIKAG), src/rules/harmflow.js (bulgular) · Belge: docs/features/harmflow.md
//
// Profil türleri (kind):
//   'ieee519'         PCC gerilim sınırları (bireysel / THD) ve Isc/IL sınıfına göre akım sınırları + TDD  (IEEE 519-2022 5.1–5.2)
//   'iec61000-3-6'    gösterge planlama seviyeleri (OG / YG) ve toplama üsleri α (IEC TR 61000-3-6:2008)
//   'capacitor-duty'  şönt kondansatör sürekli çalışma sınırları (IEEE 18-2012) — src/net/filters.js capacitorDuty
//
// Emisyon tahsisi — IEC TR 61000-3-6:2008 aşama 2 (anlaşma gücüne orantılı tahsis): OG için madde 8.2, YG-ÇYG için madde 9.2
// (eşitlik numaraları lisanslı kopyadan doğrulanmalıdır). Yalnız OG / YG PCC'de (Un > 1 kV) uygulanır; AG PCC'de tahsis
// yapılmaz (lv: true). Standart metni kopyalanmadı; bağıntılar yeniden türetildi:
//   Küresel katkı payı (üst şebekeden aktarılan bozulma çıkarılır; toplama yasası üssü α):
//       G_h = (L_hMV^α − (T_hUS·L_hUS)^α)^(1/α)                  L: planlama seviyesi [%], T_hUS: üst şebekeden aktarım katsayısı
//   Tesise düşen gerilim emisyon sınırı (Si: tesisin anlaşma gücü, St: sistemin toplam besleme kapasitesi):
//       E_Uhi = G_h·(Si/St)^(1/α)                                 [% Un]
//   Akım sınırı (Z_h: PCC'de h mertebesindeki şebeke harmonik empedansı, faz başına):
//       E_Ihi = E_Uhi / Z_h  →  [A] = (E_Uhi/100)·(Un/√3) / |Z_h|
//   Not: L_hMV'yi doğrudan (G_h yerine) kullanmak üst şebekeden gelen bozulmayı yok sayar ve tahsisi aşırı cömert yapar.
import IEEE519 from '../../data/regs/harmonic-limits/ieee519-2022.json' with { type: 'json' };
import IEC3_6 from '../../data/regs/harmonic-limits/iec61000-3-6-planlama.json' with { type: 'json' };
import TR_TEMPLATE from '../../data/regs/harmonic-limits/tr-epdk-sablon.json' with { type: 'json' };
import IEEE18 from '../../data/regs/harmonic-limits/ieee18-2012-kondansator.json' with { type: 'json' };
import { t } from '../i18n.js';

export const LIMITS_FORMAT = 'voltcad-harmonic-limits';
export const PROFILE_KINDS = { ieee519: 'IEEE 519 (PCC)', 'iec61000-3-6': t('IEC TR 61000-3-6 planlama'), 'capacitor-duty': t('Kondansatör görev sınırları') };
const SQ3 = Math.sqrt(3);
const num = (v) => (v === '' || v == null || !Number.isFinite(+v) ? null : +v);

/** Dağıtılan profiller (sıra: IEEE 519, IEC planlama, TR şablonu, IEEE 18) */
export const BUILTIN_LIMITS = [IEEE519, IEC3_6, TR_TEMPLATE, IEEE18];

/**
 * Kullanıcı profilini doğrular (JSON içe aktarma). Hatalar dizi olarak döner; profil değiştirilmez.
 * @returns {{ok: boolean, errors: string[], profile: object|null}}
 */
export function validateLimits(p) {
  const errors = [];
  if (!p || typeof p !== 'object') return { ok: false, errors: [t('Profil nesne değil')], profile: null };
  if (p.format !== LIMITS_FORMAT) errors.push(t('format "{LIMITS_FORMAT}" olmalı', { LIMITS_FORMAT }));
  if (!/^[\w.-]{1,60}$/.test(String(p.id ?? ''))) errors.push(t('id: 1–60 karakter (harf, rakam, . _ -)'));
  if (!PROFILE_KINDS[p.kind]) errors.push(`kind: ${Object.keys(PROFILE_KINDS).join(' | ')}`);
  if (!String(p.source ?? '').trim()) errors.push(t('source (kaynak ve tarih) zorunlu'));
  if (p.kind === 'ieee519') {
    if (!Array.isArray(p.voltage) || !p.voltage.every((r) => num(r?.maxV) > 0 && num(r?.ind) >= 0 && num(r?.thd) >= 0)) errors.push('voltage: [{maxV, ind, thd}]');
    const c = p.current;
    if (!c || !Array.isArray(c.bands) || !Array.isArray(c.classes) || !c.classes.every((k) => Array.isArray(k?.lim) && k.lim.length === c.bands.length && num(k.tdd) >= 0)) errors.push(t('current: {bands, classes: [{lim (bant sayısı kadar), tdd}]}'));
  } else if (p.kind === 'iec61000-3-6') {
    if (!p.levels || typeof p.levels !== 'object') errors.push('levels: {MV?, HV?}');
    else for (const [k, L] of Object.entries(p.levels)) {
      if (!L || typeof L !== 'object') { errors.push(t('levels.{k} nesne olmalı', { k })); continue; }
      if (L.values && typeof L.values !== 'object') errors.push(t('levels.{k}.values nesne olmalı', { k }));
      if (L.rules && !Array.isArray(L.rules)) errors.push(t('levels.{k}.rules dizi olmalı', { k }));
    }
  } else if (p.kind === 'capacitor-duty') {
    const d = p.duty || {};
    if (!['Vrms', 'Vpeak', 'Irms', 'Q'].every((k) => num(d[k]) > 0)) errors.push(t('duty: {Vrms, Vpeak, Irms, Q} (% anma)'));
  }
  return { ok: !errors.length, errors, profile: errors.length ? null : p };
}

/** Profil bul: kullanıcı profilleri önce, sonra yerleşikler; tür verilirse süzer */
export function getLimits(id, { user = [], kind = null } = {}) {
  const all = [...(Array.isArray(user) ? user : []), ...BUILTIN_LIMITS];
  const p = all.find((x) => x?.id === id && (!kind || x.kind === kind));
  return p || (kind ? all.find((x) => x?.kind === kind && x.status !== 'sablon') || null : null);
}

// ---------------------------------------------------------------- IEEE 519
/** Gerilim sınırı satırı (Un hat gerilimi, V) — ≤ maxV olan ilk satır; yoksa null */
export function voltageLimit(profile, Un) {
  const U = num(Un);
  if (!(U > 0) || !Array.isArray(profile?.voltage)) return null;
  return profile.voltage.find((r) => U <= r.maxV) || null;
}
/** Isc/IL sınıfı: {index, label, lim[], tdd} ya da null */
export function currentClass(profile, ratio) {
  const r = num(ratio), cl = profile?.current?.classes;
  if (!(r > 0) || !Array.isArray(cl)) return null;
  const i = cl.findIndex((c) => (c.lt != null ? r < c.lt : c.le != null ? r <= c.le : true));
  return i < 0 ? null : { index: i, ...cl[i] };
}
/** Bireysel akım sınırı (% IL); h ≤ evenFactor.maxH çiftlerde çarpanla */
export function currentLimit(profile, cls, h) {
  const c = profile?.current;
  if (!cls || !c || !(h >= 2 && h <= (c.hMax ?? 50))) return null;
  const b = c.bands.findIndex(([lo, hi]) => h >= lo && h < hi);
  if (b < 0) return null;
  const base = cls.lim[b];
  const ef = c.evenFactor;
  return ef && h % 2 === 0 && h <= ef.maxH ? base * ef.factor : base;
}
/** Akım sınırları uygulanabilir mi (gerilim aralığı) */
export const currentApplies = (profile, Un) => { const c = profile?.current, U = num(Un); return !!c && U >= (c.minV ?? 0) && U <= (c.maxV ?? Infinity); };

// ---------------------------------------------------------------- IEC TR 61000-3-6
/** Toplama üssü α (profil tablosu; yoksa h < 5 → 1, h ≤ 10 → 1,4, aksi 2) */
export function alphaOf(h, profile = IEC3_6) {
  for (const r of profile?.alpha || []) {
    if (r.hLt != null ? h < r.hLt : r.hLe != null ? h <= r.hLe : true) return r.a;
  }
  return h < 5 ? 1 : h <= 10 ? 1.4 : 2;
}
const inSet = (h, set) => {
  if (set === 'even') return h % 2 === 0;
  if (set === 'odd-3') return h % 2 === 1 && h % 3 === 0;
  if (set === 'odd-non3') return h % 2 === 1 && h % 3 !== 0;
  return true;
};
/** Seviye anahtarı: Un ≤ MV.maxV → 'MV', aksi 'HV'; Un ≤ 1 kV → null (AG: bu profilde yok) */
export function levelOf(profile, Un) {
  const U = num(Un);
  if (!(U > 1000) || !profile?.levels) return null;
  const mv = profile.levels.MV;
  if (mv && U <= (mv.maxV ?? 35000)) return 'MV';
  return profile.levels.HV ? 'HV' : mv ? 'MV' : null;
}
/** Planlama seviyesi [% Un] (h, seviye) — tanımsız ise null */
export function planningLevel(profile, level, h) {
  const L = profile?.levels?.[level];
  if (!L) return null;
  const v = num(L.values?.[h]);
  if (v != null) return v;
  for (const r of L.rules || []) {
    if (h >= r.from && h <= r.to && inSet(h, r.set)) return Math.max(0, (r.k || 0) * (r.ref || 1) / h + (r.c || 0));
  }
  return null;
}
/** Planlama THD [%] */
export const planningThd = (profile, level) => num(profile?.levels?.[level]?.thd);

/**
 * Küresel katkı G_h = (L^α − (T·Lus)^α)^(1/α). Üst şebeke payı planlama seviyesini aşıyorsa 0 (tahsis yok) ve exhausted.
 * @returns {{G, alpha, exhausted: boolean}}
 */
export function globalContribution({ L, Lus = 0, T = 1, alpha = 1 }) {
  const a = num(alpha) > 0 ? +alpha : 1;
  const l = num(L), u = (num(T) ?? 1) * (num(Lus) ?? 0);
  if (!(l >= 0)) return { G: null, alpha: a, exhausted: false };
  const d = l ** a - Math.max(0, u) ** a;
  return d > 0 ? { G: d ** (1 / a), alpha: a, exhausted: false } : { G: 0, alpha: a, exhausted: true };
}
/** Gerilim emisyon sınırı E_Uhi = G·(Si/St)^(1/α) [% Un] */
export function emissionVoltage(G, Si, St, alpha = 1) {
  const g = num(G), s = num(Si), t = num(St), a = num(alpha) > 0 ? +alpha : 1;
  if (!(g >= 0) || !(s > 0) || !(t > 0)) return null;
  return g * Math.min(1, s / t) ** (1 / a);
}
/** Akım emisyon sınırı [A] = (E_U/100)·(Un/√3)/|Z_h| */
export function emissionCurrent(EU, Un, Zh) {
  const e = num(EU), U = num(Un), z = num(Zh);
  if (!(e >= 0) || !(U > 0) || !(z > 0)) return null;
  return (e / 100) * (U / SQ3) / z;
}

/**
 * Aşama 2 tahsis tablosu.
 * @param {{orders: number[], Un: number, Si: number (MVA), St: number (MVA), level?: 'MV'|'HV', usLevel?: 'HV'|'MV', T?: number | {h: T},
 *          profile?: object, usProfile?: object, Zh?: (h) => number|null}} o
 * @returns {{rows: [{h, alpha, L, Lus, T, G, EU, EI, exhausted}], level, usLevel, ratio, lv?: boolean, errors: string[]}}
 *   Un ≤ 1 kV → rows boş, lv: true, errors[0] açıklama (OG/YG PCC gerekir)
 */
export function emissionAllocation(o = {}) {
  const errors = [];
  const profile = o.profile || IEC3_6, us = o.usProfile || profile;
  // AG PCC (Un ≤ 1 kV): OG/YG planlama seviyeleri ve PCC'de görülen (trafo dahil) kaynak empedansı geçerli temel değildir —
  // tahsis yapılmaz (açıkça seviye verilse de). Un bilinmiyorsa eski davranış (OG) korunur.
  if (num(o.Un) > 0 && num(o.Un) <= 1000) {
    return { rows: [], level: null, usLevel: null, ratio: null, lv: true, errors: [t('emisyon tahsisi OG/YG PCC gerektirir — PCC AG (Un = {Un} V); aşama 2 OG barasında, yalnız şebeke empedansıyla değerlendirilmelidir', { Un: num(o.Un) })] };
  }
  const level = o.level || levelOf(profile, o.Un) || 'MV';
  const usLevel = o.usLevel === undefined ? (level === 'MV' ? 'HV' : null) : o.usLevel || null; // null: üst şebeke payı yok sayılır
  const Si = num(o.Si), St = num(o.St);
  if (!(Si > 0)) errors.push(t('Si (tesisin anlaşma gücü, MVA) > 0 girilmeli'));
  if (!(St > 0)) errors.push(t('St (sistemin toplam besleme kapasitesi, MVA) > 0 girilmeli'));
  if (Si > 0 && St > 0 && Si > St) errors.push(t('Si > St: tesis gücü toplam kapasiteden büyük — St\'yi doğrulayın (oran 1 alındı)'));
  const rows = [];
  for (const h of o.orders || []) {
    const a = alphaOf(h, profile);
    const L = planningLevel(profile, level, h);
    const Lus = usLevel ? planningLevel(us, usLevel, h) ?? 0 : 0;
    const T = typeof o.T === 'object' && o.T ? num(o.T[h]) ?? 1 : num(o.T) ?? 1;
    const g = L == null ? { G: null, exhausted: false } : globalContribution({ L, Lus, T, alpha: a });
    const EU = g.G == null ? null : emissionVoltage(g.G, Si, St, a);
    const z = typeof o.Zh === 'function' ? o.Zh(h) : null;
    rows.push({ h, alpha: a, L, Lus, T, G: g.G, EU, Zh: z, EI: EU == null ? null : emissionCurrent(EU, o.Un, z), exhausted: g.exhausted });
  }
  return { rows, level, usLevel, ratio: Si > 0 && St > 0 ? Si / St : null, errors };
}

// ---------------------------------------------------------------- kondansatör görev sınırları
/** {Vrms, Vpeak, Irms, Q} (% anma) — profil yoksa IEEE 18-2012 yerleşik değerleri */
export function dutyLimits(profile = IEEE18) {
  const d = profile?.duty || IEEE18.duty;
  return { Vrms: +d.Vrms, Vpeak: +d.Vpeak, Irms: +d.Irms, Q: +d.Q };
}

/** Profil künyesi (rapor / arayüz): "ad — kaynak (doğrulanmalı)" */
export function limitsCitation(p) {
  if (!p) return '—';
  return `${p.name}${p.verify ? t(' (doğrulanmalı)') : ''}`;
}
