// Elektrik hesap raporu "4. Sonuç" listesinin bulgu şemasına taşınması — saf mantık, DOM yok.
// Rapor bölümleri (registerReportSection) uygunsuzlukları eskisi gibi ctx.issues dizisine METİN olarak ekler (geriye uyumlu);
// bu modülü kullanan bölümler ayrıca ctx.findings dizisine şemalı bulguyu (kod, şiddet, madde, öneri) ekler. Sonuç listesi
// issueFindings() ile bulgulardan kurulur: şemalı bulgusu olmayan düz metinler textFinding() ile sınıflandırılır.
// Belge: docs/features/findings.md · Testler: tests/findings.test.js
import { ROW_RULES, inOutLang } from './panel-rows.js';
import { rowRuleContext, panelNet } from '../panel.js';
import { protectionCheck, protCounts } from '../net/protection.js';
import { reportFinding } from './calcfind.js';
import { PANEL_LEVEL } from './panel-level.js';
import { t, tOut } from '../i18n.js';
import { rowKey } from '../loadwords.js';
import { toOut, clauseOut } from '../i18nout.js';

/** Pano düzeyi rapor uygunsuzluklarının kodları (src/rules/panel.js kurallarıyla aynı kod ve madde) */
export const PANEL_CODES = {
  ...PANEL_LEVEL,
  'PNL.ICN': { severity: 'error', get clause() { return tOut('IEC 60364-4-43 434.5.1 (kesme kapasitesi ≥ beklenen kısa devre akımı)'); }, fix: t('Daha yüksek kesme kapasiteli cihaz seçin ya da kaskadı üretici tablosuyla doğrulayın') },
  'PNL.FEEDIZ': { severity: 'error', clause: 'IEC 60364-4-43 433.1 (In ≤ Iz)', fix: t('Besleme kablosu kesitini büyütün') },
};

/**
 * Cetvel satırının bulguları (panel.js rowIssues ile aynı kurallar, aynı sıra, aynı metin) — şemalı; metinler belgenin çıktı dilinde.
 * @returns {{code, severity, message, clause, fix, kind, warn: boolean}[]}
 */
export function rowFindings(pn, row) {
  const x = rowRuleContext(pn, row, true);
  const out = [];
  inOutLang(() => { for (const r of ROW_RULES) {
    if (r.own || !r.when(x)) continue; // own: protectionErrors ekler
    out.push({ code: r.code, severity: r.severity, message: r.text(x), clause: r.clause || '', fix: r.fix ?? null, kind: r.kind, warn: !!r.warn, ...(r.unk ? { unk: true } : {}) });
  } });
  return out;
}

/**
 * Bir devre satırının rapor uygunsuzluğu (uyarı olmayan satır bulguları tek satırda; uygunsuzluk yoksa denetlenemeyen koşullar): metin eski raporla aynıdır
 * ("TP-1 / devre 2 (Priz): In 32 A > Iz′ …, …"); maddeler birleşik, kodlar data.codes'ta.
 * @returns {object|null}
 */
export function rowReportFinding(pn, row, list = rowFindings(pn, row)) {
  const real = list.filter((x) => !x.warn && !x.unk);
  const bad = real.length ? list.filter((x) => !x.warn) : list.filter((x) => x.unk);
  if (!bad.length) return null;
  const where = row.virtual ? tOut('{no} beslemesi', { no: String(row.no).slice(1) }) : tOut('devre {no}', { no: rowKey(row) });
  const sev = bad.some((x) => x.severity === 'error') ? 'error' : bad[0].severity;
  return {
    code: bad.length === 1 ? bad[0].code : 'PNL.ROW', severity: sev,
    message: `${pn.name} / ${where} (${row.desc}): ${bad.map((x) => toOut(x.message)).join(', ')}`,
    clause: [...new Set(bad.map((x) => x.clause).filter(Boolean))].join('; '),
    fix: bad.length === 1 ? bad[0].fix : bad.map((x) => x.fix).filter(Boolean).join(' / ') || null,
    refs: { panel: pn.name, circuit: rowKey(row) }, data: { codes: bad.map((x) => x.code) },
  };
}

/** Pano düzeyi rapor uygunsuzluğu (PNL.ICN / PNL.FEEDIZ) */
export function panelReportFinding(code, panel, message) {
  const d = PANEL_CODES[code] || {};
  return { code, severity: d.severity || 'error', message, clause: d.clause || '', fix: d.fix ?? null, refs: { panel, circuit: null } };
}

/** Koruma paketinin (TN-C / TT / IT, KAK tipi, SPD) kesin uygunsuzlukları ve denetlenemeyen KAK tipi: sonuç bölümü bunlar varken "sağlanmaktadır" diyemez. RA·IΔn satır denetimindedir. */
export const protectionErrors = (list) => protectionCheck({ list }, { net: panelNet() }).filter(protCounts)
  .map(({ code, severity, message, clause, fix, refs }) => ({ code, severity, message, clause, fix, refs: { panel: refs.panel, circuit: refs.circuit } }));

/** Rapor bölümü bağlamına uygunsuzluk ekler (metin ctx.issues'a, bulgu ctx.findings'e) — src/rules/calcfind.js */
export { reportFinding };

/**
 * Düz metin uygunsuzluk → bulgu (kod ve madde metnin başına göre). Bilinen bölümler: pano ısıl hesabı, ana bara,
 * topraklama ağı, kayıplar / trafo, harmonik, koruma, yıldırım (bu son üçü normalde şemalı gelir).
 */
const TEXT_RULES = [
  [/^Pano ısıl hesabı .*girdiler/, 'THERM.INPUT', 'unchecked', ''],
  [/^Pano ısıl hesabı/, 'THERM.TEMP', 'error', t('IEC TR 60890 (pano iç hava sıcaklığı ≤ izin verilen sınır)')],
  [/^Ana bara/, 'THERM.BUS', 'error', t('DIN 43671 (bara akım taşıma kapasitesi)')],
  [/^Topraklama ağı \(ETTY\)/, 'EARTH.ETTY', 'error', t('Elektrik Tesislerinde Topraklamalar Yönetmeliği (izin verilen dokunma gerilimi UTp)')],
  [/^Topraklama ağı .*(girdiler|kontrol edilemedi)/, 'EARTH.INPUT', 'unchecked', ''],
  [/^Topraklama ağı .*Em = /, 'EARTH.TOUCH', 'error', t('IEEE 80 (ağ gerilimi Em ≤ izin verilen dokunma gerilimi)')],
  [/^Topraklama ağı .*Es = /, 'EARTH.STEP', 'error', t('IEEE 80 (adım gerilimi Es ≤ izin verilen adım gerilimi)')],
  [/^Trafo aşırı yüklü/, 'LOSS.OVER', 'error', t('IEC 60076-7 (trafo yükleme kılavuzu)')],
  [/^Trafo .*kademe tablosu/, 'LOSS.TIER', 'error', t('Kullanıcı kayıp kademe tablosu')],
  [/^Harmonik analizi: girdiler/, 'HARM.INPUT', 'unchecked', ''],
  [/^Harmonik: paralel rezonans/, 'HARM.RES', 'warning', ''],
  [/^Harmonik: IEEE 519 sınırları kontrol edilemedi/, 'HARM.INPUT', 'unchecked', ''],
  [/^Harmonik/, 'HARM', 'error', 'IEEE 519-2022'],
  [/^Koruma koordinasyonu/, 'PROT', 'error', 'IEC 60255-151:2009'],
  [/^Yıldırımdan korunma/, 'LPS', 'error', 'IEC 62305-3:2010'],
];
export function textFinding(text) {
  const s = String(text ?? '');
  for (const [re, code, severity, clause] of TEXT_RULES) if (re.test(s)) return { code, severity, message: s, clause, fix: null };
  return { code: 'RPT', severity: 'error', message: s, clause: '', fix: null };
}

/**
 * Sonuç listesi: ctx.issues metinleri sırasıyla, her biri için şemalı bulgu (ctx.findings'te varsa o, yoksa textFinding).
 * Bulgu, eklendiği sıra numarasıyla (at) eşleştirilir; metin değişmişse aynı metinli ilk kullanılmamış bulgu alınır.
 */
export function issueFindings(issues = [], findings = []) {
  const used = new Set();
  const byAt = new Map();
  findings.forEach((f, i) => { if (Number.isInteger(f?.at) && f.at >= 0 && !byAt.has(f.at)) byAt.set(f.at, i); });
  return issues.map((text, i) => {
    let k = byAt.get(i);
    if (k == null || used.has(k) || findings[k].message !== text) k = findings.findIndex((f, j) => !used.has(j) && f?.message === text);
    if (k >= 0 && k != null) { used.add(k); const { at, ...f } = findings[k]; return f; }
    return textFinding(text);
  });
}

/** Rapor satırı: "metin [madde]" (madde yoksa yalnız metin) */
export const findingLine = (f) => `${toOut(f.message)}${f.clause ? ` [${clauseOut(f.clause)}]` : ''}`;
