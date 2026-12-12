// PLC alarm listesi — sinyal türü kural tablosundan alarm üretimi — saf mantık, DOM yok.
// Arayüz: src/ext/plcpages.js (PLCALARM / ALARMLISTE) · Model: src/plc.js · Belge: docs/features/plcpages.md
//
// Kural tablosu (ilk eşleşen kural kazanır; proje kabulüdür, standart değeri değildir):
//   {id, label, when: {kind?: ['DI'|'DO'|'AI'|'AO'], sigType?: ['24VDC'|'230VAC'|'4-20mA'|'0-10V'|'PT100'], match?: düzenli ifade
//    (sembol + açıklama, büyük/küçük harf duyarsız, Türkçe harfler sadeleştirilerek)}, alarms: [alarm…]}
//   alarm: {suffix: 'HH', type: 'HH'|'H'|'L'|'LL'|'FAULT'|'STATE'|'DISCREPANCY', text, priority: 1–4, setpoint?: % ölçüm aralığı,
//           delay?: s, deadband?: %, active?: 0|1 (STATE: alarm durumu), pair?: düzenli ifade (DISCREPANCY: aynı cihazın geri bildirim
//           girişi)}
// Alarm yönetimi kavramları (öncelik, alarm sınıfı, gecikme, ölü bant, alarm etiketi) IEC 62682 / ANSI/ISA-18.2 yaşam döngüsü
// fikrine dayanır: öncelik, sonucun ağırlığı ve izin verilen tepki süresiyle belirlenir; değerler projede rasyonalize edilmelidir.
// 4–20 mA kanalda sinyal hatası sınırları (< 3,6 mA ya da > 21 mA) NAMUR NE 43 önerisinden alınmıştır (kendi ifademizle);
// 0–10 V kanalda canlı sıfır olmadığından tel kopukluğu bu yolla ayırt edilemez. Standart metni kopyalanmamıştır.
import { assignmentRows, allocate, sanitizeIdent, usedRow, stationByUid } from '../plc.js';
import { writeXlsx, toCsv } from '../xlsx.js';

export const PRIORITIES = Object.freeze({ 1: 'Acil', 2: 'Yüksek', 3: 'Orta', 4: 'Düşük' });
export const TYPES = Object.freeze({
  HH: 'Çok yüksek', H: 'Yüksek', L: 'Düşük', LL: 'Çok düşük', FAULT: 'Sinyal / sensör hatası', STATE: 'Durum alarmı', DISCREPANCY: 'Komut / geri bildirim uyuşmazlığı',
});
/** NAMUR NE 43 önerisi: 4–20 mA ölçüm sinyalinde hata bölgesi sınırları [mA] */
export const NE43 = Object.freeze({ low: 3.6, high: 21 });

/** Varsayılan kural tablosu (örnek / genel; projeye göre değiştirin) */
export const DEFAULT_RULES = Object.freeze([
  { id: 'ariza', label: 'Arıza / termik / acil durdurma girişi', when: { kind: ['DI'], match: '(ARIZA|HATA|TERMIK|FAULT|TRIP|ACIL|ESTOP|KACAK|ALARM)' },
    alarms: [{ suffix: 'AL', type: 'STATE', text: 'Arıza', priority: 2, active: 0, delay: 0 }] },
  { id: 'seviye', label: 'Seviye / basınç / akış anahtarı', when: { kind: ['DI'], match: '(SEVIYE|LEVEL|LSH|LSL|BASINC|PRESS|AKIS|FLOW)' },
    alarms: [{ suffix: 'AL', type: 'STATE', text: 'Sınır anahtarı devrede', priority: 3, active: 1, delay: 2 }] },
  { id: 'komut', label: 'Çalıştırma komutu (geri bildirim denetimi)', when: { kind: ['DO'], match: '(KOMUT|CMD|CALISTIR|START|RUN_?C|SUR)' },
    alarms: [{ suffix: 'UYM', type: 'DISCREPANCY', text: 'Çalıştırma komutu var, geri bildirim yok', priority: 2, delay: 5, pair: '(CALIS|RUN|GERI|FB|ONAY)' }] },
  { id: 'ai420', label: 'Analog giriş 4–20 mA', when: { kind: ['AI'], sigType: ['4-20mA'] },
    alarms: [
      { suffix: 'HH', type: 'HH', text: 'Çok yüksek', priority: 1, setpoint: 95, deadband: 1, delay: 2 },
      { suffix: 'H', type: 'H', text: 'Yüksek', priority: 3, setpoint: 85, deadband: 1, delay: 5 },
      { suffix: 'L', type: 'L', text: 'Düşük', priority: 3, setpoint: 15, deadband: 1, delay: 5 },
      { suffix: 'LL', type: 'LL', text: 'Çok düşük', priority: 1, setpoint: 5, deadband: 1, delay: 2 },
      { suffix: 'F', type: 'FAULT', text: 'Sinyal hatası (tel kopuk / verici arızası)', priority: 2, delay: 1 },
    ] },
  { id: 'ai010', label: 'Analog giriş 0–10 V', when: { kind: ['AI'], sigType: ['0-10V'] },
    alarms: [
      { suffix: 'H', type: 'H', text: 'Yüksek', priority: 3, setpoint: 90, deadband: 1, delay: 5 },
      { suffix: 'L', type: 'L', text: 'Düşük', priority: 3, setpoint: 10, deadband: 1, delay: 5 },
    ] },
  { id: 'pt100', label: 'Sıcaklık (PT100)', when: { kind: ['AI'], sigType: ['PT100'] },
    alarms: [
      { suffix: 'H', type: 'H', text: 'Sıcaklık yüksek', priority: 2, setpoint: 85, deadband: 1, delay: 10 },
      { suffix: 'L', type: 'L', text: 'Sıcaklık düşük', priority: 4, setpoint: 10, deadband: 1, delay: 10 },
      { suffix: 'F', type: 'FAULT', text: 'Sensör kopuk / kısa devre (ölçüm aralığı dışı)', priority: 2, delay: 1 },
    ] },
  { id: 'aigenel', label: 'Öteki analog girişler', when: { kind: ['AI'] },
    alarms: [{ suffix: 'H', type: 'H', text: 'Yüksek', priority: 3, setpoint: 90, deadband: 1, delay: 5 }, { suffix: 'L', type: 'L', text: 'Düşük', priority: 3, setpoint: 10, deadband: 1, delay: 5 }] },
]);

const str = (v, max = 200) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
const num = (v, lo, hi, def) => { const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def; };
const KINDS = ['DI', 'DO', 'AI', 'AO'];
/** Türkçe harfleri sadeleştirip büyük harfe çevirir (kural eşleşmesi için) */
export const fold = (s) => String(s ?? '').toLocaleUpperCase('tr').replace(/İ/g, 'I').replace(/Ş/g, 'S').replace(/Ğ/g, 'G').replace(/Ü/g, 'U').replace(/Ö/g, 'O').replace(/Ç/g, 'C');
function safeRe(src) {
  if (!src) return null;
  const s = String(src).slice(0, 200);
  if (/\(\?[<=!]|\\[1-9]|(\+|\*|\})\)?(\+|\*)/.test(s)) return null; // geri başvuru / iç içe niceleyici (yavaş ifade) reddedilir
  try { return new RegExp(s, 'i'); } catch { return null; }
}

/** Kural tablosunu doğrular (bozuk kurallar / alarmlar atılır) */
export function normalizeRules(rules) {
  const out = [];
  for (const r of Array.isArray(rules) ? rules.slice(0, 100) : []) {
    if (!r || typeof r !== 'object') continue;
    const w = r.when && typeof r.when === 'object' ? r.when : {};
    const when = {};
    const list = (v) => (Array.isArray(v) ? v : typeof v === 'string' && v ? [v] : []);
    const kind = list(w.kind).map((k) => String(k).toUpperCase()).filter((k) => KINDS.includes(k));
    if (kind.length) when.kind = kind;
    const sig = list(w.sigType).map((s) => str(s, 12)).filter(Boolean);
    if (sig.length) when.sigType = sig;
    if (w.match && safeRe(w.match)) when.match = str(w.match, 200);
    const alarms = [];
    for (const a of Array.isArray(r.alarms) ? r.alarms.slice(0, 12) : []) {
      if (!a || typeof a !== 'object' || !TYPES[a.type]) continue;
      const suffix = sanitizeIdent(str(a.suffix, 12)) || a.type;
      const x = { suffix, type: a.type, text: str(a.text, 120) || TYPES[a.type], priority: Math.round(num(a.priority, 1, 4, 3)) };
      if (['HH', 'H', 'L', 'LL'].includes(a.type)) x.setpoint = num(a.setpoint, 0, 100, a.type.startsWith('H') ? 90 : 10);
      if (a.delay != null) x.delay = num(a.delay, 0, 3600, 0);
      if (a.deadband != null) x.deadband = num(a.deadband, 0, 50, 0);
      if (a.type === 'STATE') x.active = num(a.active, 0, 1, 1) >= 0.5 ? 1 : 0;
      if (a.type === 'DISCREPANCY') x.pair = a.pair && safeRe(a.pair) ? str(a.pair, 200) : '(CALIS|RUN|GERI|FB)';
      alarms.push(x);
    }
    if (!alarms.length && r.alarms?.length) continue;
    out.push({ id: str(r.id, 40) || `k${out.length + 1}`, label: str(r.label, 80), when, alarms });
  }
  return out;
}

/** Satırın kurala uyup uymadığı */
export function ruleMatches(rule, row) {
  const w = rule.when || {};
  if (w.kind && !w.kind.includes(row.kind)) return false;
  if (w.sigType && !w.sigType.includes(row.sigType)) return false;
  if (w.match) { const re = safeRe(w.match); if (!re || !re.test(fold(`${row.symbol} ${row.comment}`))) return false; }
  return true;
}
/** İlk eşleşen kural (alarmsız kural "alarm üretme" demektir) */
export const matchRule = (row, rules = defaultRules()) => rules.find((r) => ruleMatches(r, row)) || null;
let DEF = null;
/** Varsayılan kurallar (doğrulanmış kopya; bir kez) */
export const defaultRules = () => (DEF ||= normalizeRules(DEFAULT_RULES));

const fmt = (v, d = 2) => (Math.round(v * 10 ** d) / 10 ** d).toLocaleString('tr-TR', { maximumFractionDigits: d });
/** Koşul metni ve ayar değeri */
export function condition(a, row) {
  if (a.type === 'STATE') return { cond: `Giriş = ${a.active}${a.active === 0 ? ' (kopuk tel güvenli: açan kontak)' : ''}`, sp: String(a.active) };
  if (a.type === 'DISCREPANCY') return { cond: `Komut = 1 iken ${a.pairSymbol || '(geri bildirim)'} = 0`, sp: '' };
  if (a.type === 'FAULT') {
    if (row.sigType === '4-20mA') return { cond: `Sinyal < ${fmt(NE43.low, 1)} mA ya da > ${fmt(NE43.high, 1)} mA (NAMUR NE 43)`, sp: `${fmt(NE43.low, 1)} / ${fmt(NE43.high, 1)} mA` };
    return { cond: 'Ölçüm aralığı dışında (kart tanı biti)', sp: '' };
  }
  const op = a.type.startsWith('H') ? '≥' : '≤';
  const ma = row.sigType === '4-20mA' ? ` (${fmt(4 + 16 * a.setpoint / 100, 2)} mA)` : row.sigType === '0-10V' ? ` (${fmt(a.setpoint / 10, 2)} V)` : '';
  return { cond: `Değer ${op} %${fmt(a.setpoint, 1)} ölçüm aralığı${ma}`, sp: `%${fmt(a.setpoint, 1)}${ma}` };
}

/**
 * Alarm listesi.
 * @param {object} m  PLC modeli
 * @param {{rules?, rows?, alloc?, devices?}} o
 * @returns {{alarms: object[], warnings: string[], unmatched: object[]}}
 *   alarm: {id, tag, source, address, station, device, kind, sigType, type, typeLabel, cond, sp, delay, deadband, priority,
 *           priorityLabel, message, rule, pointUid}
 */
export function buildAlarms(m, o = {}) {
  const rules = o.rules ? normalizeRules(o.rules) : defaultRules();
  const rows = (o.rows || assignmentRows(m, { alloc: o.alloc || allocate(m), devices: o.devices || null })).filter((r) => !r.out && !r.spare && r.symbol && usedRow(r));
  const alarms = [], warnings = [], unmatched = [];
  const tags = new Set(rows.map((r) => r.symbol.toUpperCase()));
  const used = new Set();
  for (const r of rows) {
    const rule = matchRule(r, rules);
    if (!rule) { unmatched.push(r); continue; }
    for (const a0 of rule.alarms) {
      const a = { ...a0 };
      if (a.type === 'DISCREPANCY') {
        const re = safeRe(a.pair);
        const fb = r.device ? rows.find((x) => x !== r && x.device === r.device && x.kind === 'DI' && re?.test(fold(`${x.symbol} ${x.comment}`))) : null;
        if (!fb) { warnings.push(`${r.symbol}: geri bildirim girişi bulunamadı (aynı cihazda ${a.pair} desenli DI) — uyuşmazlık alarmı üretilmedi`); continue; }
        a.pairSymbol = fb.symbol;
      }
      let tag = sanitizeIdent(`${r.symbol}_${a.suffix}`);
      if (used.has(tag.toUpperCase()) || tags.has(tag.toUpperCase())) {
        let i = 2; while (used.has(`${tag}_${i}`.toUpperCase()) || tags.has(`${tag}_${i}`.toUpperCase())) i++;
        warnings.push(`${tag}: etiket çakışması — ${tag}_${i} kullanıldı`);
        tag = `${tag}_${i}`;
      }
      used.add(tag.toUpperCase());
      const { cond, sp } = condition(a, r);
      alarms.push({
        id: `${r.point?.uid || r.key}:${a.suffix}`, tag, source: r.symbol, address: r.address, station: r.station?.name || stationByUid(m, r.card.station)?.name || '',
        device: r.device, kind: r.kind, sigType: r.sigType, type: a.type, typeLabel: TYPES[a.type], cond, sp, delay: a.delay ?? 0, deadband: a.deadband ?? null,
        priority: a.priority, priorityLabel: PRIORITIES[a.priority], message: `${r.comment || r.symbol}: ${a.text}`, rule: rule.id, pointUid: r.point?.uid || '',
      });
    }
  }
  return { alarms, warnings, unmatched };
}

/** Alarm listesi sütunları */
export const ALARM_COLUMNS = [
  ['n', 'No'], ['tag', 'Alarm etiketi'], ['source', 'Kaynak sembol'], ['address', 'Adres'], ['typeLabel', 'Tür'], ['cond', 'Koşul'], ['sp', 'Ayar değeri'],
  ['delay', 'Gecikme (s)'], ['deadband', 'Ölü bant (%)'], ['priorityLabel', 'Öncelik'], ['message', 'Mesaj'], ['device', 'Cihaz (DT)'], ['station', 'İstasyon'], ['rule', 'Kural'],
];
export const alarmTable = (alarms) => [ALARM_COLUMNS.map(([, l]) => l), ...alarms.map((a, i) => ALARM_COLUMNS.map(([k]) => (k === 'n' ? i + 1 : k === 'deadband' ? (a.deadband ?? '') : a[k] ?? '')))];
/** Alarm listesi CSV (; ayraçlı, UTF-8 BOM) */
export const alarmCsv = (alarms) => toCsv(alarmTable(alarms));
/** Alarm listesi XLSX: "Alarm listesi" + "Kurallar" sayfaları */
export function alarmXlsx(alarms, rules = defaultRules()) {
  const rr = [['Kural', 'Açıklama', 'G/Ç', 'Sinyal', 'Desen', 'Alarmlar']];
  for (const r of rules) rr.push([r.id, r.label, (r.when.kind || []).join(', '), (r.when.sigType || []).join(', '), r.when.match || '', r.alarms.map((a) => `${a.suffix} ${TYPES[a.type]} (${PRIORITIES[a.priority]})`).join('; ')]);
  return writeXlsx([{ name: 'Alarm listesi', rows: alarmTable(alarms), autoFilter: true, freeze: true }, { name: 'Kurallar', rows: rr }], { title: 'PLC alarm listesi' });
}
/** Öncelik dağılımı (rasyonalizasyon için özet): {Acil: n, …} */
export function prioritySummary(alarms) {
  const out = Object.fromEntries(Object.values(PRIORITIES).map((p) => [p, 0]));
  for (const a of alarms) out[a.priorityLabel] = (out[a.priorityLabel] || 0) + 1;
  return out;
}
