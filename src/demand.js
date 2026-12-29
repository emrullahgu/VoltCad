// Talep katsayısı kural motoru ve yük özeti (Dalga 2e-11). DOM'suz saf mantık.
// Belge: docs/features/demand.md · Arayüz: src/ext/demand.js (TALEP) · Veri: data/demand/*.json
//
// Model:
//   - Her devre satırı bir yük sınıfına (loadClass) atanır: classify(row). Tali pano besleme satırları 'tali' sınıfıdır.
//   - Profil (kullanıcı doğrulamalı JSON) her sınıf için bir kural taşır:
//       {method: 'constant'|'byCount'|'byLoad'|'largestMotor', factor?, steps?: [{upTo, factor}], basis?: 'kW'|'kVA', largest?}
//   - Pano talebi = Σ sınıf talepleri (isteğe bağlı olarak × ks). Profil seçilmemişse panel.js eski yolu (Pt = Pk · ks) kullanır.
// Katsayılar mühendislik varsayımıdır: yönetmelik/standart değerleri kullanıcı tarafından yürürlükteki metinden doğrulanmalıdır.
import { kindOf, noPower } from './panel.js';
import { rowKey, foldDesc, demandClassFromText, isSpareText } from './loadwords.js';
import { selectTransformer } from './net/sources.js';
import TR_PROFILE from '../data/demand/tr-ic-tesisler.json' with { type: 'json' };
import GENERIC_PROFILE from '../data/demand/genel-sabit.json' with { type: 'json' };
import SAMPLE_PROFILE from '../data/demand/ornek-kullanici.json' with { type: 'json' };
import { t, tOut, numLocale, getOutLang, N_ } from './i18n.js';
import { csvRow, csvCellQ } from './csvout.js';

export const PROFILE_FORMAT = 'voltcad-demand-profile';

/** Yük sınıfları (anahtar → ad); t parametresi çeviricidir (t: arayüz, tOut: çıktı) */
const loadClassesIn = (t) => ({
  konut: t('Konut (daire)'),
  aydinlatma: t('Aydınlatma'),
  priz: t('Priz'),
  motor: t('Motor'),
  isitma: t('Isıtma'),
  hvac: t('İklimlendirme (HVAC)'),
  mutfak: t('Mutfak'),
  asansor: t('Asansör'),
  yedek: t('Yedek'),
  diger: t('Diğer'),
  tali: t('Tali pano beslemesi'),
});
export const LOAD_CLASSES = loadClassesIn(t);
/** CSV/rapora yazılan yük sınıfı adları (belgenin çıktı dili) */
export const loadClassesOut = () => loadClassesIn(tOut);
/** Kural yöntemleri */
const methodsIn = (t) => ({
  constant: t('Sabit katsayı'),
  byCount: t('Adede göre (n ≤ sınır → katsayı)'),
  byLoad: t('Yük kademeli (ilk X kW × k1, kalan × k2 …)'),
  largestMotor: t('En büyük motor (en büyük × kE + diğerleri × k)'),
});
export const METHODS = methodsIn(t);
/** CSV/rapora yazılan kural yöntemi adları (belgenin çıktı dili) */
export const methodsOut = () => methodsIn(tOut);
const isClass = (c) => typeof c === 'string' && Object.prototype.hasOwnProperty.call(LOAD_CLASSES, c);
const num = (v, d = null) => (v === '' || v == null || !Number.isFinite(+v) ? d : +v);
/** Pozitif sayı; boş, sıfır ve geçersizde d (boş ks alanı 0 sayılırsa talep 0 kW çıkar) */
const posOr = (v, d) => { const x = num(v, d); return x > 0 ? x : d; };
const fmt = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(), { minimumFractionDigits: 0, maximumFractionDigits: d }));
/** fmt'in çıktı dili karşılığı (CSV'ye yazılan açılım metni) */
const fmtOut = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { minimumFractionDigits: 0, maximumFractionDigits: d }));

// ---------------- Sınıflandırma ----------------
// Katlanmış metinde (foldDesc) aranır; öbür dillerin sözcükleri loadwords.js'te
const RX = [
  ['yedek', /\b(yedek(?! parca)|rezerv|spare(?! parts?\b))\b|^yedek(?! parca)/],
  ['asansor', /asansor|yuruyen merdiven|(?<!fork)lift\b/],
  ['mutfak', /mutfak|firin|ocak|bulasik|davlumbaz|kuzine|set ustu|mikrodalga/],
  ['hvac', /klima|split|\bvrf\b|\bvrv\b|chiller|fan ?coil|fancoil|iklimlendir|havalandirma|\bhvac\b|isi pompasi|klima santrali|\bkst\b/],
  ['isitma', /isitici|isitma|kombi(?!n)|termosifon|sofben|boyler|rezistans|radyator|kazan(i|\b)|elektrikli isit/],
  ['konut', /\bdaire\b|konut|mesken/],
];
/** Priz devresinde cihaz adı sayılan sözcükler (yer adları — mutfak, asansör, kazan dairesi, daire — sayılmaz) */
const RX_EQUIP = [
  ['mutfak', /firin|ocak|bulasik|davlumbaz|kuzine|set ustu|mikrodalga/],
  ['hvac', RX[3][1]],
  ['isitma', /isitici|kombi(?!n)|termosifon|sofben|boyler|rezistans|radyator|elektrikli isit/],
];
/**
 * Devre satırının yük sınıfı. Öncelik: tali besleme → satırdaki loadClass → pano sınıfı (opts.panelClass) →
 * aydınlatma/priz devre türü (yedek ve prizde cihaz adları önce) → açıklamadan tahmin → panel.js devre türü (motor/diğer).
 * @param {object} row devre satırı (panel.js)
 * @param {{panelClass?: string}} opts
 */
export function classify(row, opts = {}) {
  if (!row) return 'diger';
  if (row.virtual) return 'tali';
  if (isClass(row.loadClass) && row.loadClass !== 'tali') return row.loadClass;
  if (isClass(opts.panelClass) && opts.panelClass !== 'tali') return opts.panelClass;
  const d = foldDesc(row.desc);
  const k = row.kind && ['aydinlatma', 'priz', 'motor', 'diger'].includes(row.kind) ? row.kind : kindOf(row);
  // Aydınlatma/priz devrelerinde yer adları (mutfak, asansör, kazan dairesi, daire) sınıfı değiştirmez:
  // "Mutfak aydınlatma" ve "Asansör kabin aydınlatması" aydınlatma, "Mutfak priz" priz kalır.
  // Prizde yalnız açık cihaz adları (fırın, ocak, bulaşık, klima, termosifon…) özel sınıfa geçirir.
  if (k === 'aydinlatma' || k === 'priz') {
    if (RX[0][1].test(d)) return 'yedek';
    if (k === 'priz') for (const [cls, rx] of RX_EQUIP) if (rx.test(d)) return cls;
    return (k === 'priz' && demandClassFromText(d, true)) || k;
  }
  for (const [cls, rx] of RX) if (rx.test(d)) return cls;
  if (isSpareText(d) && !(+row.P > 0)) return 'yedek'; // Fransızca "Réserve" depo da demektir: gücü olan satır talepten düşmesin
  return demandClassFromText(d) || (k === 'motor' ? k : 'diger');
}

// ---------------- Kademe metni ----------------
/** "8:0,6; *:0,4" → [{upTo: 8, factor: 0.6}, {upTo: null, factor: 0.4}] (ondalık virgül/nokta; * ya da ∞ = sınırsız) */
export function parseSteps(text) {
  const out = [];
  for (const part of String(text ?? '').split(/[;\n]+/)) {
    const s = part.trim();
    if (!s) continue;
    const m = s.match(/^([^:=]+)[:=](.+)$/);
    if (!m) throw new Error(t('Kademe anlaşılamadı: "{s}" (biçim: sınır:katsayı, ör. 8:0,6; *:0,4)', { s }));
    const a = m[1].trim(), b = m[2].trim().replace(',', '.');
    const upTo = /^(\*|∞|inf|sonsuz|kalan)$/i.test(a) ? null : +a.replace(',', '.');
    if (upTo !== null && !(upTo > 0)) throw new Error(t('Kademe sınırı pozitif olmalı: "{a}"', { a }));
    const factor = +b.replace('%', '') / (/%/.test(b) ? 100 : 1);
    if (!Number.isFinite(factor) || factor < 0) throw new Error(t('Katsayı geçersiz: "{v}"', { v: m[2].trim() }));
    out.push({ upTo, factor });
  }
  return out;
}
/** Kademe listesi → metin */
export function formatSteps(steps) {
  return (steps || []).map((s) => `${s.upTo == null ? '*' : String(s.upTo).replace('.', ',')}:${String(s.factor).replace('.', ',')}`).join('; ');
}

// ---------------- Profil doğrulama ----------------
function normSteps(steps, where, errors) {
  if (!Array.isArray(steps) || !steps.length) { errors.push(t('{where}: kademe listesi (steps) boş', { where })); return []; }
  const out = [];
  let prev = 0, open = false;
  steps.forEach((s, i) => {
    const upTo = s?.upTo == null || s.upTo === '' || s.upTo === '*' ? null : num(s.upTo);
    const factor = num(s?.factor);
    if (open) errors.push(t('{where}: sınırsız kademeden sonra kademe olamaz (#{n})', { where, n: i + 1 }));
    if (upTo !== null && !(upTo > prev)) errors.push(t('{where}: kademe sınırları artan ve pozitif olmalı (#{n})', { where, n: i + 1 }));
    if (factor == null || factor < 0 || factor > 2) errors.push(t('{where}: katsayı 0…2 aralığında olmalı (#{n})', { where, n: i + 1 }));
    if (upTo === null) open = true; else prev = upTo;
    out.push({ upTo, factor: factor ?? 1 });
  });
  return out;
}
/** Kural → normalize kural (hatalar errors dizisine) */
export function normalizeRule(r, where = t('kural'), errors = []) {
  if (!r || typeof r !== 'object') { errors.push(t('{where}: kural nesnesi yok', { where })); return { method: 'constant', factor: 1 }; }
  const method = METHODS[r.method] ? r.method : null;
  if (!method) { errors.push(t('{where}: bilinmeyen yöntem "{method}"', { where, method: r.method })); return { method: 'constant', factor: 1 }; }
  const out = { method };
  if (r.note) out.note = String(r.note);
  if (method === 'constant') {
    const f = num(r.factor, Array.isArray(r.steps) && r.steps.length ? num(r.steps[0]?.factor) : null);
    if (f == null || f < 0 || f > 2) errors.push(t('{where}: sabit katsayı 0…2 aralığında olmalı', { where }));
    out.factor = f ?? 1;
  } else if (method === 'byCount' || method === 'byLoad') {
    out.steps = normSteps(r.steps, where, errors);
    if (method === 'byLoad') out.basis = r.basis === 'kVA' ? 'kVA' : 'kW';
    // son kademe sınırlıysa sınırın ötesi son katsayıyla devam eder (uyarı validateProfile'da)
  } else if (method === 'largestMotor') {
    const L = num(r.largest, 1.25), f = num(r.factor, 1);
    if (!(L > 0) || L > 3) errors.push(t('{where}: en büyük motor katsayısı 0…3 aralığında olmalı', { where }));
    if (f < 0 || f > 2) errors.push(t('{where}: diğer motorlar katsayısı 0…2 aralığında olmalı', { where }));
    out.largest = L; out.factor = f;
  }
  return out;
}
/**
 * Profil doğrulama (kullanıcı JSON'u içe aktarılırken de kullanılır).
 * @returns {{ok: boolean, errors: string[], warnings: string[], profile: object|null}}
 */
export function validateProfile(raw) {
  const errors = [], warnings = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, errors: [t('Profil bir JSON nesnesi olmalı')], warnings, profile: null };
  if (raw.format != null && raw.format !== PROFILE_FORMAT) warnings.push(t('Biçim "{got}" beklenen "{want}" değil', { got: raw.format, want: PROFILE_FORMAT }));
  const id = String(raw.id ?? '').trim();
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(id)) errors.push(t('Profil kimliği (id) harf/rakam/-/_ ile 1–64 karakter olmalı'));
  if (id === 'yok') errors.push(t('"yok" ayrılmış kimliktir'));
  const name = String(raw.name ?? '').trim();
  if (!name) errors.push(t('Profil adı (name) boş'));
  const rules = {};
  if (!raw.rules || typeof raw.rules !== 'object' || Array.isArray(raw.rules)) errors.push(t('Kurallar (rules) nesnesi yok'));
  else {
    for (const [cls, r] of Object.entries(raw.rules)) {
      if (!isClass(cls)) { warnings.push(t('Bilinmeyen yük sınıfı "{cls}" yok sayıldı', { cls })); continue; }
      rules[cls] = normalizeRule(r, t('{cls} kuralı', { cls: LOAD_CLASSES[cls] }), errors);
      if ((rules[cls].steps || []).length && rules[cls].steps[rules[cls].steps.length - 1].upTo !== null) warnings.push(t('{cls}: son kademe sınırlı — sınırın ötesinde son katsayı kullanılır', { cls: LOAD_CLASSES[cls] }));
      if (rules[cls].method === 'largestMotor' && cls !== 'motor' && cls !== 'asansor') warnings.push(t('{cls}: "en büyük motor" yöntemi motor dışı sınıfta', { cls: LOAD_CLASSES[cls] }));
    }
  }
  const def = raw.default ? normalizeRule(raw.default, t('Varsayılan kural'), errors) : { method: 'constant', factor: 1 };
  const profile = {
    format: PROFILE_FORMAT, version: 1, id, name,
    status: String(raw.status || 'kullanici'),
    verify: raw.verify !== false,
    source: raw.source ? String(raw.source) : '',
    date: raw.date ? String(raw.date) : '',
    notes: Array.isArray(raw.notes) ? raw.notes.map(String) : raw.notes ? [String(raw.notes)] : [],
    useKs: !!raw.useKs,
    rules, default: def,
  };
  return { ok: !errors.length, errors, warnings, profile: errors.length ? null : profile };
}

const freeze = (p) => { const v = validateProfile(p); if (!v.ok) throw new Error(`Hazır talep profili geçersiz (${p?.id}): ${v.errors.join('; ')}`); return v.profile; };
/** Dağıtılan hazır profiller (data/demand/*.json) — sıra: TR, genel, kurgusal örnek */
export const BUILTIN_PROFILES = [freeze(TR_PROFILE), freeze(GENERIC_PROFILE), freeze(SAMPLE_PROFILE)].map((p) => Object.freeze({ ...p, builtin: true }));
/** Kimliğe göre profil (önce kullanıcı listesi, sonra hazırlar); bulunamazsa null */
export function findProfile(id, user = []) {
  if (!id || id === 'yok') return null;
  return (Array.isArray(user) ? user : []).find((p) => p && p.id === id) || BUILTIN_PROFILES.find((p) => p.id === id) || null;
}

// ---------------- Kural uygulama ----------------
/** Kademeli toplam: ilk sınıra kadar × k1, sonraki dilim × k2 … (son kademe sınırlıysa ötesi son katsayıyla) */
export function tiered(steps, X) {
  let rest = Math.max(0, +X || 0), prev = 0, out = 0;
  const parts = [];
  for (const s of steps || []) {
    if (rest <= 0) break;
    const cap = s.upTo == null ? Infinity : s.upTo - prev;
    const take = Math.min(rest, cap);
    out += take * s.factor; parts.push({ take, factor: s.factor });
    rest -= take; prev = s.upTo == null ? prev : s.upTo;
  }
  if (rest > 0) { const f = steps?.length ? steps[steps.length - 1].factor : 1; out += rest * f; parts.push({ take: rest, factor: f }); }
  return { value: out, parts };
}
/** Adede göre katsayı: n ≤ upTo olan ilk kademe (son kademe sınırlıysa ötesi son katsayı) */
export function countFactor(steps, n) {
  for (const s of steps || []) if (s.upTo == null || n <= s.upTo + 1e-9) return s.factor;
  return steps?.length ? steps[steps.length - 1].factor : 1;
}

/**
 * Bir kuralı bir sınıfın yük kalemlerine uygular.
 * @param {object} rule normalize kural
 * @param {{P: number, cos?: number, units?: number}[]} items P: elektriksel güç [kW] (kalem toplamı), units: adet (vars. 1)
 * @returns {{P, Q, S, n, Pd, Qd, Sd, f, text, textOut}}  f = Pd / P (etkin katsayı); textOut: çıktı dilinde açılım
 */
export function applyRule(rule, items) {
  const its = (items || []).map((x) => {
    const P = Math.max(0, +x.P || 0), cos = Math.min(1, Math.max(0.05, +x.cos || 1)), units = Math.max(0, num(x.units, 1));
    const S = P / cos;
    return { P, S, Q: Math.sqrt(Math.max(0, S * S - P * P)), units: units > 0 ? units : 1 };
  });
  const P = its.reduce((s, x) => s + x.P, 0), S = its.reduce((s, x) => s + x.S, 0), Q = its.reduce((s, x) => s + x.Q, 0);
  const n = its.reduce((s, x) => s + x.units, 0);
  const r = rule || { method: 'constant', factor: 1 };
  // desc(t, fmt): açılım metni — arayüz (text) ve çıktı dili (textOut: CSV/rapor) için aynı kurgu
  let f = 1, desc, Pd, Qd, Sd;
  if (r.method === 'byCount') {
    f = countFactor(r.steps, n);
    desc = (t, fmt) => `n = ${fmt(n, 0)} → k = ${fmt(f, 3)}`;
  } else if (r.method === 'byLoad') {
    const X = r.basis === 'kVA' ? S : P;
    const tt = tiered(r.steps, X);
    f = X > 0 ? tt.value / X : (r.steps?.[0]?.factor ?? 1);
    const u = r.basis === 'kVA' ? 'kVA' : 'kW';
    desc = (t, fmt) => `${tt.parts.map((p) => `${fmt(p.take, 2)} ${u} × ${fmt(p.factor, 3)}`).join(' + ') || `0 ${u}`} = ${fmt(tt.value, 3)} ${u}`;
  } else if (r.method === 'largestMotor') {
    let best = null;
    for (const x of its) { const pu = x.P / x.units; if (!best || pu > best.P) best = { P: pu, Q: x.Q / x.units, S: x.S / x.units }; }
    const L = num(r.largest, 1.25), fo = num(r.factor, 1);
    if (best) {
      Pd = L * best.P + fo * (P - best.P); Qd = L * best.Q + fo * (Q - best.Q); Sd = L * best.S + fo * (S - best.S);
      f = P > 0 ? Pd / P : 1;
      desc = (t, fmt) => t('en büyük {big} kW × {kE} + diğerleri {rest} kW × {k} = {Pd} kW', { big: fmt(best.P, 2), kE: fmt(L, 2), rest: fmt(P - best.P, 2), k: fmt(fo, 2), Pd: fmt(Pd, 3) });
    } else { f = 1; desc = (t) => t('motor yok'); }
  } else {
    f = num(r.factor, 1);
    desc = (t, fmt) => `k = ${fmt(f, 3)}`;
  }
  if (Pd == null) { Pd = f * P; Qd = f * Q; Sd = f * S; }
  return { P, Q, S, n, Pd, Qd, Sd, f, text: desc(t, fmt), textOut: desc(tOut, fmtOut) };
}

// ---------------- Pano talebi ----------------
/**
 * Pano satırlarından talep gücü (panel.js computePanel satırları: Pel, cos, virtual …).
 * Görünür güç panel.js ile aynı kabulle aritmetik toplanır (S = Σ P/cosφ); bütün sınıflarda katsayı aynıysa
 * cosφ değişmez ve sonuç Pk · k'ya eşittir.
 * @param {object} pn pano
 * @param {object[]} rows devre satırları (tali besleme satırları dahil)
 * @param {object} profile normalize profil
 * @param {{useKs?: boolean, unitsOf?: (row, pn) => number|null, panelClass?: string}} opts
 * @returns {{profileId, profileName, verify, useKs, ks, classes: object[], Pk, Pt, Qt, St, cos, k}}
 */
export function panelDemand(pn, rows, profile, opts = {}) {
  const panelClass = opts.panelClass ?? pn?.demand?.cls;
  const groups = new Map();
  for (const r of rows || []) {
    const cls = classify(r, { panelClass });
    const P = num(r.Pel, num(r.P, 0)) || 0;
    let units = num(r.units, null);
    if (opts.unitsOf) { const u = opts.unitsOf(r, pn); if (num(u) > 0) units = +u; }
    if (!groups.has(cls)) groups.set(cls, []);
    groups.get(cls).push({ P, cos: r.cos, units: units > 0 ? units : 1, no: r.no });
  }
  const classes = [];
  let Pk = 0, Pd = 0, Qd = 0, Sd = 0;
  for (const cls of Object.keys(LOAD_CLASSES)) {
    const its = groups.get(cls);
    if (!its) continue;
    const rule = profile?.rules?.[cls] || profile?.default || { method: 'constant', factor: 1 };
    const a = applyRule(rule, its);
    classes.push({ cls, label: LOAD_CLASSES[cls], count: its.length, method: rule.method, rule, ruleFrom: profile?.rules?.[cls] ? t('sınıf') : t('varsayılan'), ...a });
    Pk += a.P; Pd += a.Pd; Qd += a.Qd; Sd += a.Sd;
  }
  const useKs = opts.useKs ?? !!profile?.useKs;
  const ks = useKs ? posOr(pn?.ks, 1) : 1;
  const Pt = Pd * ks, St = Sd * ks, Qt = Qd * ks;
  return {
    profileId: profile?.id ?? null, profileName: profile?.name ?? '', verify: profile?.verify !== false, useKs, ks,
    classes, Pk, Pt, Qt, St, cos: St > 1e-12 ? Math.min(1, Pt / St) : null, k: Pk > 1e-12 ? Pt / Pk : 1,
  };
}

/**
 * panel.js setPanelDemand için kanca üretir.
 * @param {{profileFor: (pn) => profile|null, useKs?: (pn, profile) => boolean, unitsOf?: (row, pn) => number|null}} o
 * @returns {(pn, rows) => object|null}
 */
export function makePanelDemandHook(o = {}) {
  return (pn, rows) => {
    const profile = o.profileFor ? o.profileFor(pn) : null;
    if (!profile) return null;
    return panelDemand(pn, rows, profile, { useKs: o.useKs ? o.useKs(pn, profile) : undefined, unitsOf: o.unitsOf });
  };
}

/**
 * Proje durumu ({profile, useKs, userProfiles}) + pano listesi → kanca seçicileri.
 * Pano başına seçim pn.demand.profile: undefined/'' → proje varsayılanı, 'yok' → profil yok (eski ks yolu).
 * Tali besleme satırının adedi alt panonun pn.demand.units değeridir (ör. daire sayısı).
 */
export function hookOptions(state, list) {
  const st = state || {};
  const byName = new Map((list || []).map((p) => [p.name, p]));
  return {
    profileFor: (pn) => {
      const sel = pn?.demand?.profile;
      const id = sel == null || sel === '' ? st.profile : sel;
      return findProfile(id, st.userProfiles);
    },
    useKs: (pn, profile) => (pn?.demand?.useKs != null ? !!pn.demand.useKs : st.useKs != null ? !!st.useKs : !!profile?.useKs),
    unitsOf: (row) => {
      if (!row?.virtual || typeof row.no !== 'string' || !row.no.startsWith('→')) return null;
      const c = byName.get(row.no.slice(1));
      return num(c?.demand?.units) > 0 ? +c.demand.units : null;
    },
  };
}

// ---------------- Yük özeti ----------------
const SQ3 = Math.sqrt(3);
/**
 * Pano ve bina yük özeti.
 * @param {object[]} list panolar
 * @param {Map} resMap computeProject sonucu
 * @param {{buildingFactor?: number}} opts buildingFactor: kök panolar arası eşzamanlılık (vars. 1)
 * @returns {{panels: object[], building: object, byClass: object[]}} building.missing: gücü bilinmeyen devreler; panels[].low: bu yüzden alt sınır olan pano
 */
export function loadSummary(list, resMap, opts = {}) {
  const L = Array.isArray(list) ? list : [];
  const byName = new Map(L.map((p) => [p.name, p]));
  const kids = (p) => L.filter((c) => c.parent === p.name && c !== p);
  const ownInst = new Map(), clsInst = new Map();
  for (const p of L) {
    const r = resMap?.get?.(p.name);
    const rows = (r?.rows || []).filter((x) => !x.virtual);
    ownInst.set(p.name, rows.reduce((s, x) => s + (num(x.Pel, num(x.P, 0)) || 0), 0));
    for (const x of rows) {
      const c = classify(x, { panelClass: p.demand?.cls });
      clsInst.set(c, (clsInst.get(c) || 0) + (num(x.Pel, num(x.P, 0)) || 0));
    }
  }
  const subMemo = new Map();
  const subtree = (p, depth = 0) => {
    if (subMemo.has(p.name)) return subMemo.get(p.name);
    subMemo.set(p.name, ownInst.get(p.name) || 0); // döngü koruması
    const v = (ownInst.get(p.name) || 0) + (depth < 50 ? kids(p).reduce((s, c) => s + subtree(c, depth + 1), 0) : 0);
    subMemo.set(p.name, v);
    return v;
  };
  const own = new Map(L.map((p) => [p.name, noPower(p).map((c) => `${p.name}/${rowKey(c, p.circuits.indexOf(c))}`)]));
  const low = (p, depth = 0) => own.get(p.name).length > 0 || (depth < 50 && kids(p).some((c) => low(c, depth + 1)));
  const roots = L.filter((p) => !p.parent || !byName.has(p.parent));
  const depthOf = (p) => { let d = 0, q = p; while (q?.parent && byName.has(q.parent) && d < 50) { q = byName.get(q.parent); d++; } return d; };
  const order = [];
  const seen = new Set();
  const walk = (p) => { if (seen.has(p.name)) return; seen.add(p.name); order.push(p); for (const c of kids(p)) walk(c); };
  for (const r of roots) walk(r);
  for (const p of L) walk(p);
  const panels = order.map((p) => {
    const r = resMap?.get?.(p.name) || null;
    const cos = posOr(r?.cos, 1);
    const Pt = num(r?.Pt, 0) || 0;
    const S = Pt / cos;
    return {
      name: p.name, parent: p.parent || '', depth: depthOf(p), U: num(p.U, 400) || 400,
      installedOwn: ownInst.get(p.name) || 0, installed: subtree(p), Pk: num(r?.Pk, 0) || 0, Pt, S, cos, I: num(r?.It, 0) || 0,
      k: r?.demand ? r.demand.k : posOr(p.ks, 1), method: r?.demand ? 'profil' : 'ks',
      profileId: r?.demand?.profileId ?? null, profileName: r?.demand?.profileName ?? '', verify: !!r?.demand?.verify,
      classes: r?.demand?.classes || null, low: low(p), main: r?.main ?? null, ...(r?.mainIr ? { mainIr: r.mainIr } : {}),
    };
  });
  const bf = posOr(opts.buildingFactor, 1);
  const rootRows = panels.filter((x) => roots.some((r) => r.name === x.name));
  const installed = rootRows.reduce((s, x) => s + x.installed, 0);
  const Psum = rootRows.reduce((s, x) => s + x.Pt, 0), Ssum = rootRows.reduce((s, x) => s + x.S, 0);
  const U = rootRows.length ? rootRows[0].U : 400;
  const Pd = Psum * bf, Sd = Ssum * bf;
  const building = {
    roots: rootRows.map((x) => x.name), installed, Pd, Sd, cos: Sd > 1e-12 ? Pd / Sd : 1, buildingFactor: bf, U,
    I: Sd > 0 ? (Sd * 1000) / (SQ3 * U) : 0, k: installed > 1e-12 ? Pd / installed : 1,
    anyProfile: panels.some((x) => x.method === 'profil'), anyVerify: panels.some((x) => x.verify), missing: L.flatMap((p) => own.get(p.name)),
  };
  const byClass = Object.keys(LOAD_CLASSES).filter((c) => clsInst.has(c)).map((c) => ({ cls: c, label: LOAD_CLASSES[c], installed: clsInst.get(c) }));
  return { panels, building, byClass };
}

const LOW = N_('Gücü girilmemiş devreler: {list}. Talep gücü yalnız alt sınırdır; bu yükle trafo önerilmez. Güçleri PANO cetvelinde girin');
const LOW_SPARE = N_('Yük beklenmeyen devrenin açıklamasına Yedek yazın');
/** Yükün neden eksik olduğu ('' = eksik değil); tr: t (arayüz) ya da tOut (çıktı) */
export function lowDemandText(sum, tr = t) { const m = sum?.building?.missing || []; return m.length ? tr(LOW, { list: m.slice(0, 10).join(', ') + (m.length > 10 ? ` … (${m.length})` : '') }) + `. ${tr(LOW_SPARE)}` : ''; }
/**
 * Bina talebinden trafo seçimi (src/net/sources.js selectTransformer; kd = 1 — eşzamanlılık talepte uygulandı).
 * @param {object} summary loadSummary çıktısı
 * @param {{reserve?, maxLoading?, n?, redundant?, ratings?}} o
 */
export function transformerForDemand(summary, o = {}) {
  const S = summary?.building?.Sd, low = lowDemandText(summary);
  if (low) return { ok: false, errors: [low], warnings: [], load: S, Sr: null }; // KAYIPRAPOR ile aynı kural: eksik yükle güç seçilmez
  if (!(S > 0)) return null;
  return selectTransformer({ loadKVA: S, diversity: 1, reserve: num(o.reserve, 20), maxLoading: num(o.maxLoading, 100), n: num(o.n, 1), redundant: !!o.redundant, ratings: o.ratings });
}

/** Yük özeti CSV (Excel uyumlu ; ayraç, UTF-8 BOM) */
export function summaryCsv(sum) {
  const f = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '' : (+v).toLocaleString(numLocale(getOutLang()), { minimumFractionDigits: 0, maximumFractionDigits: d, useGrouping: false }));
  const rows = [[tOut('Pano'), tOut('Üst pano'), tOut('Kurulu (kendi) kW'), tOut('Kurulu (alt ağaç) kW'), 'Pk kW', tOut('Yöntem'), tOut('Profil'), 'k', tOut('Talep kW'), tOut('Talep kVA'), 'cos φ', tOut('Talep akımı A'), tOut('Ana şalter A')]];
  for (const p of sum.panels) rows.push([`${'· '.repeat(p.depth)}${p.name}`, p.parent || tOut('kaynak'), f(p.installedOwn), f(p.installed), f(p.Pk), p.method === 'profil' ? tOut('talep profili') : 'ks', p.profileName, f(p.k, 3), f(p.Pt), f(p.S), f(p.cos, 3), f(p.I, 1), p.mainIr ? `${p.main} A, Ir = ${f(p.mainIr, 1)}` : p.main ?? '']);
  rows.push([]);
  const b = sum.building;
  rows.push([tOut('Bina'), '', '', f(b.installed), '', '', '', f(b.k, 3), f(b.Pd), f(b.Sd), f(b.cos, 3), f(b.I, 1), '']);
  rows.push([tOut('Kök panolar arası eşzamanlılık'), f(b.buildingFactor, 3)]);
  if (b.missing?.length) rows.push([lowDemandText(sum, tOut)]);
  rows.push([]);
  rows.push([tOut('Sınıf'), tOut('Kurulu kW')]);
  const CLS = loadClassesOut(), MTH = methodsOut();
  for (const c of sum.byClass) rows.push([CLS[c.cls] || c.label, f(c.installed)]);
  for (const p of sum.panels) {
    if (!p.classes) continue;
    rows.push([]);
    rows.push([`${p.name} — ${p.profileName}`, tOut('Sınıf'), tOut('Adet'), tOut('Kurulu kW'), tOut('Yöntem'), 'k', tOut('Talep kW'), tOut('Açılım')]);
    for (const c of p.classes) rows.push(['', CLS[c.cls] || c.label, f(c.n, 0), f(c.P), MTH[c.method] || c.method, f(c.f, 3), f(c.Pd), c.textOut ?? c.text]);
  }
  return '﻿' + rows.map((r) => csvRow(r, csvCellQ)).join('\r\n');
}

export const REFS = {
  tr: t('Elektrik İç Tesisleri Yönetmeliği (eşzamanlılık katsayıları) — yürürlükteki metin ve EDAŞ şartları kullanıcı tarafından doğrulanmalıdır'),
  iec: t('IEC 60364-3 / IEC 60364-1 (talep ve eşzamanlılığın belirlenmesi tasarımcıya bırakılır; katsayı tablosu standartta zorunlu değildir)'),
  trafo: t('Trafo seçimi: Sgerek = S · (1 + yedek) / βmax'),
};
