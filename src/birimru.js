// Rusça ekran ve belgede kaynak kodda t() dışında yazılan birimler (ör. 'P kW', `${v} A`) ГОСТ 8.417 Rusça gösterimiyle görünür.
// Yalnız tamamı sayı + birim olan metin ve sütun başlığının sonundaki birim çevrilir: kullanıcı metnine dokunulmaz. Belge: docs/features/i18n.md
const RU = {
  kVA: 'кВА', VA: 'ВА', MVA: 'МВА', kW: 'кВт', W: 'Вт', MW: 'МВт', mW: 'мВт', kWh: 'кВт·ч', MWh: 'МВт·ч', Wh: 'Вт·ч', kWp: 'кВт пик', Wp: 'Вт пик', kvar: 'квар', Mvar: 'Мвар', kvarh: 'квар·ч', var: 'вар',
  kV: 'кВ', V: 'В', mV: 'мВ', kA: 'кА', A: 'А', mA: 'мА', Ah: 'А·ч', 'kA²s': 'кА²с', 'A²s': 'А²с', 'Ω': 'Ом', 'mΩ': 'мОм', 'kΩ': 'кОм', 'MΩ': 'МОм', 'µF': 'мкФ', mH: 'мГн', Hz: 'Гц', kHz: 'кГц',
  mm: 'мм', 'mm²': 'мм²', cm: 'см', 'cm²': 'см²', m: 'м', 'm²': 'м²', 'm³': 'м³', km: 'км', s: 'с', ms: 'мс', min: 'мин', h: 'ч', kg: 'кг', N: 'Н', kN: 'кН', Nm: 'Н·м', kPa: 'кПа',
  lx: 'лк', klx: 'клк', lm: 'лм', klm: 'клм', cd: 'кд', J: 'Дж', kJ: 'кДж', cal: 'кал', K: 'К', MB: 'МБ', KB: 'КБ', GB: 'ГБ',
};
const TOK = /[\p{L}µ][\p{L}²³]*/gu, isUnit = (w) => Object.hasOwn(RU, w);
const swap = (s) => s.replace(TOK, (w) => RU[w] || w);

/** Değer ("12,5 kW", "3 A / 5 A", "4 W/m²"); başka sözcük varsa metin olduğu gibi döner */
function value(s) {
  const w = s.match(TOK);
  return w && w.every((x) => isUnit(x) || x === 'x') && !/\d\p{L}|\p{L}\d/u.test(s.replace(/x/g, ' ')) && /\d ?[^\d\p{L}]*\p{L}/u.test(s) ? swap(s) : s;
}
/** Sütun başlığı: "… [kW]", "P kW", "I1 / I2 A"; Rusça sözcükten sonraki tek harf ("Класс A") birim sayılmaz */
function header(s) {
  const m = /^(.*?)(\[[^\]]+\]|\([^)]+\)|(?<=[\s])[^\s[\]()]+|^[^\s[\]()]+)$/u.exec(s);
  if (!m) return s;
  const w = m[2].match(TOK), open = /^[[(]/.test(m[2]);
  if (!w || !w.every(isUnit) || /\d/.test(m[2]) || (!m[1] && w[0].length < 2) || (!open && m[2].length === 1 && /\p{Script=Cyrillic}/u.test(m[1]))) return s;
  return m[1] + swap(m[2]);
}
/** @param {string} lang ekran ya da belge dili @param {boolean} head sütun başlığı / etiket */
export function unitText(s, lang, head = false) {
  if (lang !== 'ru' || typeof s !== 'string' || s.length > 80) return s;
  const v = value(s);
  return v === s && head ? header(s) : v;
}
/** Rapor anahtar–değer satırları */
export const unitPairs = (pairs, lang) => (lang !== 'ru' ? pairs : pairs.map(([k, v, ...rest]) => [unitText(k, lang, true), unitText(v, lang), ...rest]));
/** Rapor tablosu: [sütunlar, satırlar] */
export function unitTable(cols, rows, lang) {
  if (lang !== 'ru') return [cols, rows];
  const cells = (a) => a?.map((c) => unitText(c, lang));
  return [cols.map((c) => ({ ...c, t: unitText(c.t, lang, true) })), rows.map((r) => (Array.isArray(r) ? cells(r) : { ...r, cells: cells(r.cells) }))];
}
