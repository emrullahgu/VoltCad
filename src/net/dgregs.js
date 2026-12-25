// Dağıtık üretim (GES / BESS) bağlantı ön değerlendirmesi için mevzuat / eşik kümesi — saf mantık, DOM yok (Dalga 2e-10).
// Hesap: src/net/dergen.js · Arayüz: src/ext/gridconn.js (GESBAGLANTI) · Belge: docs/features/gridconn.md
//
// Eşikler koda GÖMÜLMEZ: data/regs/tr-lisanssiz.json (ya da kullanıcının yüklediği aynı biçimdeki JSON) içinde tarih, dayanak,
// madde ("doğrulanmalı") ve durum bayrağıyla durur. Kullanıcı her denetimi proje ayarında açıp kapatabilir ve değerini
// değiştirebilir (ayar.regs = {id: {value, enabled}}). Değeri boş (null) olan açık denetim "denetlenmedi" sonucu verir.
//
// Biçim: {format: 'voltcad-regs', version: 1, id, name, status, verify, date, sources: [...], notes: [...], checks: [Denetim]}
// Denetim: {id, kind, enabled, value, unit, severity, label, dayanak, madde, durum, level?, note?}
//   kind (dergen.js değerlendirir):
//     singlePhaseMax  tek fazlı bağlanan evirici başına en büyük kurulu güç [kW]
//     lvMaxPower      AG bağlantı noktasında toplam en büyük kurulu güç [kW] (üstü OG bağlantı)
//     trafoShare      toplam üretim / trafo anma gücü üst sınırı [%]
//     voltageRise     bağlantı noktasında üretimden kaynaklanan gerilim yükselmesi [%] (level: 'AG' | 'OG')
//     busUmax         en yüksek üretim + en düşük yükte bara gerilimi üst sınırı [% Un]
//     busUmin         depolama şarjı + en yüksek yükte bara gerilimi alt sınırı [% Un]
//     reverseTrafo    ters güç akışında kaynak (trafo) yüklenmesi üst sınırı [% Sr]
//     exportLimit     bağlantı noktasından şebekeye verilen en büyük güç [kW]
//     scRatio         kullanıcı tanımlı oran S"k,min / ΣSr en küçük değeri [-]
//     skShare         ΣSr / S"k,min üst sınırı [%]
import TR_REGS from '../../data/regs/tr-lisanssiz.json' with { type: 'json' };
import { t, tOut } from '../i18n.js';
import { tData } from '../i18n-data.js';

export const REG_FORMAT = 'voltcad-regs';
export const REG_KINDS = {
  singlePhaseMax: t('Tek faz evirici gücü'),
  lvMaxPower: t('AG bağlantı gücü (gerilim seviyesi eşiği)'),
  trafoShare: t('Trafo payı'),
  voltageRise: t('Gerilim yükselmesi'),
  busUmax: t('Bara gerilimi üst sınırı'),
  busUmin: t('Bara gerilimi alt sınırı'),
  reverseTrafo: t('Ters güçte trafo yüklenmesi'),
  exportLimit: t('İhracat (şebekeye verilen güç) sınırı'),
  scRatio: t('Bağlanabilirlik oranı (kullanıcı tanımlı)'),
  skShare: t('Kurulu güç / S"k,min payı'),
};
export const REG_SEVERITIES = ['error', 'warning', 'info'];
export const DURUM_TR = {
  'kullanici-dogrulamali': t('kullanıcı doğrulamalı'), 'muhendislik-varsayimi': t('mühendislik varsayımı'), 'kullanici-tanimli': t('kullanıcı tanımlı'), ornek: t('örnek'), dogrulandi: t('kullanıcı doğruladı'),
};
const LIMIT = { checks: 100, text: 400 };
const str = (v, n = LIMIT.text) => (v == null ? '' : String(v).trim().slice(0, n));
const numOrNull = (v) => (v === '' || v == null || !Number.isFinite(+v) ? null : +v);

/**
 * Ham kural kümesini doğrular / tamamlar (girdi değişmez). Tanınmayan denetim türü ve kimliği yinelenen satır atılır.
 * @returns {{set, errors: string[]}}
 */
export function normalizeRegs(raw) {
  const errors = [];
  const o = raw && typeof raw === 'object' ? raw : {};
  if (o.format && o.format !== REG_FORMAT) errors.push(t('Biçim "{format}" tanınmadı (beklenen {REG_FORMAT})', { format: o.format, REG_FORMAT }));
  const set = {
    format: REG_FORMAT, version: 1, id: str(o.id, 60) || 'kullanici', name: str(o.name, 200) || t('Kullanıcı kural kümesi'),
    status: str(o.status, 60) || 'kullanici-dogrulamali', verify: o.verify !== false, date: str(o.date, 30), verifiedAt: str(o.verifiedAt, 30) || null,
    sources: [], notes: [], checks: [],
  };
  for (const s of Array.isArray(o.sources) ? o.sources.slice(0, 20) : []) if (s && typeof s === 'object') set.sources.push({ ad: str(s.ad, 200), rg: str(s.rg, 200), url: /^https?:\/\//.test(str(s.url)) ? str(s.url) : null, not: str(s.not) });
  for (const n of Array.isArray(o.notes) ? o.notes.slice(0, 20) : []) if (str(n)) set.notes.push(str(n));
  const seen = new Set();
  for (const c of Array.isArray(o.checks) ? o.checks : []) {
    if (set.checks.length >= LIMIT.checks) { errors.push(t('En çok {checks} denetim okunur', { checks: LIMIT.checks })); break; }
    if (!c || typeof c !== 'object') continue;
    const id = str(c.id, 60);
    if (!id || seen.has(id)) { errors.push(t('Denetim kimliği boş ya da yinelenen: "{id}"', { id })); continue; }
    if (!REG_KINDS[c.kind]) { errors.push(t('{id}: bilinmeyen denetim türü "{kind}"', { id, kind: c.kind })); continue; }
    seen.add(id);
    set.checks.push({
      id, kind: c.kind, enabled: c.enabled !== false, value: numOrNull(c.value), unit: str(c.unit, 20),
      severity: REG_SEVERITIES.includes(c.severity) ? c.severity : 'warning',
      level: c.kind === 'voltageRise' ? (c.level === 'OG' ? 'OG' : 'AG') : null,
      label: str(c.label) || REG_KINDS[c.kind], dayanak: str(c.dayanak), madde: c.madde == null ? null : str(c.madde, 80),
      durum: str(c.durum, 40) || 'kullanici-dogrulamali', note: str(c.note),
    });
  }
  return { set, errors };
}

/** JSON metninden kural kümesi (hata: istisna) */
export function parseRegsJson(text) {
  let o;
  try { o = JSON.parse(String(text ?? '')); } catch (err) { throw new Error(t('JSON okunamadı: {message}', { message: err.message })); }
  const { set, errors } = normalizeRegs(o);
  if (!set.checks.length) throw new Error(t('Kural kümesinde geçerli denetim yok{v1}', { v1: errors.length ? ` (${errors.slice(0, 3).join('; ')})` : '' }));
  return { set, errors };
}

/** Dağıtılan varsayılan küme (TR lisanssız üretim; tüm değerler kullanıcı doğrulamalı) */
export const DEFAULT_REGS = normalizeRegs(TR_REGS).set;

/**
 * Proje ayarındaki kullanıcı değişikliklerini (regs: {id: {value, enabled}}) uygular; değeri değiştirilen satırın durumu
 * 'kullanici-tanimli' olarak işaretlenir (dosyadaki değer korunur: fileValue).
 */
export function applyRegOverrides(set, over = {}) {
  const o = over && typeof over === 'object' ? over : {};
  return {
    ...set,
    checks: set.checks.map((c) => {
      const v = o[c.id];
      if (!v || typeof v !== 'object') return { ...c, fileValue: c.value, overridden: false };
      const out = { ...c, fileValue: c.value, overridden: false };
      if (typeof v.enabled === 'boolean') out.enabled = v.enabled;
      if ('value' in v) {
        const n = numOrNull(v.value);
        if (n !== c.value) { out.value = n; out.overridden = true; out.durum = 'kullanici-tanimli'; }
      }
      return out;
    }),
  };
}

/** Kullanıcı değişiklik kaydını normalleştirir (yalnız bilinen biçim) */
export function normalizeRegOverrides(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    if (!k || !v || typeof v !== 'object') continue;
    const e = {};
    if (typeof v.enabled === 'boolean') e.enabled = v.enabled;
    if ('value' in v) e.value = numOrNull(v.value);
    if (Object.keys(e).length) out[String(k).slice(0, 60)] = e;
  }
  return out;
}

/** Denetim satırının kısa dayanak metni (bulgu "clause" alanı); out: true → CSV / rapor (kümedeki metin aynen, belgenin çıktı dili) */
export function regClause(c, { out = false } = {}) {
  const parts = [out ? c.dayanak || '' : tData(c.dayanak || '')];
  if (c.madde) parts.push(out ? tOut('madde: {madde}', { madde: c.madde }) : t('madde: {madde}', { madde: c.madde }));
  parts.push(DURUM_TR[c.durum] || c.durum || '');
  return parts.filter(Boolean).join(' — ');
}
