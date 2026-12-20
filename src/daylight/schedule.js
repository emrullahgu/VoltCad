// Gün ışığı — kullanım takvimi (Dalga 4, dl-climate). Saf, DOM'suz; worker'da da çalışır.
// Belge: docs/features/daylight-climate.md
//
// İklim serisinin her saati için "kullanımda mı" maskesi üretir (yıllık metrikler — dl-annual — bu maskeyle sayar).
// Saat, iklim verisinin yerel STANDART saatine göre değerlendirilir: aralık ortası (w.t, UTC) + saat dilimi (meta.tz).
// Yaz saati (DST) bilerek UYGULANMAZ: EPW standart saattedir; takvim sabit saat dilimiyle kurulur, mart/ekim
// geçişlerinde kayma olmaz.
// Hazır takvimler:
//  • 'lm83'   IES LM-83 yıllık metrikleri için 08:00–18:00, haftanın her günü (yılda 3650 saat). LM-83-23 sürümünde
//             çözümleme döneminin aynen korunduğu DOĞRULANMALI. LM-83-12 §2.1 dönemi "yerel saat" (local clock time)
//             olarak tanımlar; yaz saati uygulanan bölgelerde bu, DST'li duvar saati anlamına gelebilir. VoltCAD planın
//             §3 ölçütü ("DST'de kayma yok") gereği bilerek yerel STANDART saati kullanır; DST uygulanan yerlerde sDA/ASE
//             sonuçları duvar saatiyle çalışan LM-83 araçlarından ayrılabilir — yorum DOĞRULANMALI (Türkiye 2016'dan
//             beri sürekli UTC+3 olduğundan orada fark yoktur).
//  • 'office' 08:00–18:00, pazartesi–cuma (VoltCAD örneği; bir standarttan alınmamıştır).
//  • 'sun-up' güneşin ufkun üstünde olduğu bütün saatler (güneş yüksekliği verilmelidir).
//  • 'always' bütün saatler.
//  • 'custom' start/end/days/holidays ile.

import { skyError } from './sky.js';
import { t, N_ } from '../i18n.js';

const HOUR = 3600000;

export const SCHEDULE_PRESETS = Object.freeze({
  lm83: Object.freeze({ start: 8, end: 18, days: Object.freeze([1, 2, 3, 4, 5, 6, 7]) }),
  office: Object.freeze({ start: 8, end: 18, days: Object.freeze([1, 2, 3, 4, 5]) }),
  always: Object.freeze({ start: 0, end: 24, days: Object.freeze([1, 2, 3, 4, 5, 6, 7]) }),
});
export const SCHEDULE_KINDS = Object.freeze(['lm83', 'office', 'sun-up', 'always', 'custom']);

export function scheduleLabel(kind) {
  switch (kind) {
    case 'lm83': return t('LM-83 yöntemiyle 08:00–18:00, her gün');
    case 'office': return t('Ofis: 08:00–18:00, pazartesi–cuma');
    case 'sun-up': return t('Güneş ufkun üstündeyken');
    case 'always': return t('Bütün saatler');
    case 'custom': return t('Özel takvim');
    default: return String(kind);
  }
}

/** Yerel standart saat bileşenleri: {hour (kesirli), dow (1 = pazartesi … 7 = pazar), md 'AA-GG'} */
export function localStandardTime(ms, tz = 0) {
  const d = new Date(ms + tz * HOUR);
  const hour = d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;
  const dow = ((d.getUTCDay() + 6) % 7) + 1;
  const md = `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  return { hour, dow, md };
}

/**
 * Kullanım takvimi maskesi.
 * @param {{n:number, t:Float64Array|number[], meta?:{tz?:number}, tz?:number}} w iklim nesnesi ya da daylightSeries
 *   (t: aralık ortası UTC ms)
 * @param {{kind?:string, start?:number, end?:number, days?:number[], holidays?:string[], sunAlt?:ArrayLike<number>}} [spec]
 *   start/end yerel standart saat [h, 0–24; start < end], days 1 = pazartesi … 7 = pazar, holidays 'AA-GG' listesi
 *   (o günler kullanım dışı), sunAlt 'sun-up' için güneş yüksekliği [°] (yoksa w.sunAlt). Saat, aralık ORTASI
 *   [start, end) içindeyse kullanımdadır: 08–18 → etiketleri 09…18 olan on saatlik aralık.
 * @returns {{mask:Uint8Array, hours:number, kind:string}}
 */
export function occupancySchedule(w, spec = {}) {
  const kind = spec.kind || 'lm83';
  if (!SCHEDULE_KINDS.includes(kind)) throw skyError('sched/kind', N_('Bilinmeyen kullanım takvimi: {kind}'), { kind: String(kind) });
  const n = w.n, tz = Number.isFinite(w.meta?.tz) ? w.meta.tz : (Number.isFinite(w.tz) ? w.tz : 0);
  const mask = new Uint8Array(n);
  if (kind === 'sun-up') {
    const alt = spec.sunAlt || w.sunAlt;
    if (!alt || alt.length !== n) throw skyError('sched/sun', N_('Güneş yüksekliği serisi gerekli'));
    let hours = 0;
    for (let i = 0; i < n; i++) if (alt[i] > 0) { mask[i] = 1; hours++; }
    return { mask, hours: hours * ((w.stepMin || 60) / 60), kind };
  }
  const base = SCHEDULE_PRESETS[kind] || {};
  const start = Number.isFinite(spec.start) ? spec.start : (base.start ?? 8);
  const end = Number.isFinite(spec.end) ? spec.end : (base.end ?? 18);
  if (!(start >= 0 && end <= 24 && start < end)) throw skyError('sched/range', N_('Takvim saatleri 0–24 arasında ve başlangıç bitişten küçük olmalı: {start}–{end}'), { start, end });
  const days = new Set(Array.isArray(spec.days) ? spec.days : (base.days || [1, 2, 3, 4, 5, 6, 7]));
  for (const d of days) if (!Number.isInteger(d) || d < 1 || d > 7) throw skyError('sched/day', N_('Gün numarası 1 (pazartesi) – 7 (pazar) olmalı: {day}'), { day: String(d) });
  const holidays = new Set(spec.holidays || []);
  let hours = 0;
  for (let i = 0; i < n; i++) {
    const lt = localStandardTime(w.t[i], tz);
    if (lt.hour >= start && lt.hour < end && days.has(lt.dow) && !holidays.has(lt.md)) { mask[i] = 1; hours++; }
  }
  return { mask, hours: hours * ((w.stepMin || 60) / 60), kind };
}
