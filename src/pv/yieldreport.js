// GES yıllık verim raporu (Dalga 3, pvyield): rapor modeli, PDF (PdfDoc), XLSX sayfaları ve saatlik CSV. Saf (PdfDoc DOM'suz).
// Belge: docs/features/pvyield.md
import { PdfDoc } from '../pdfdoc.js';
import { toCsv } from '../xlsx.js';
import { waterfallGroups, yieldIncomplete } from './yield.js';
import { t, tOut, N_, numLocale, getOutLang, tcOut } from '../i18n.js';
import { pctOut, dateOut, nameOut } from '../i18nout.js';

const AY = [N_('Oca'), N_('Şub'), N_('Mar'), N_('Nis'), N_('May'), N_('Haz'), N_('Tem'), N_('Ağu'), N_('Eyl'), N_('Eki'), N_('Kas'), N_('Ara')];
const ayOut = (m) => tOut(AY[m - 1]);
export const MONTHS_TR = AY;
const fmtTR = (v, d = 1) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+(+v).toFixed(d)).toLocaleString(numLocale(), { minimumFractionDigits: d, maximumFractionDigits: d }));
export { fmtTR };
export const fmtOut = (v, d) => f(v, d);
/** Rapor (çıktı dili) sayı biçimi */
const f = (v, d = 1) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+(+v).toFixed(d)).toLocaleString(numLocale(getOutLang()), { minimumFractionDigits: d, maximumFractionDigits: d }));
const MODEL_LABEL = {
  temp: { faiman: N_('Faiman (IEC 61853-2 biçimi)'), pvsyst: N_('PVsyst Uc/Uv ısıl dengesi'), sapm: 'SAPM (Sandia)', noct: N_('NOCT basit') },
  dc: { pvwatts: N_('PVWatts DC (doğrusal + γ)'), desoto: N_('Tek diyot De Soto (5 parametre)') },
  inv: { curve: N_('Verim eğrisi (OND / katalog)'), pvwatts: N_('PVWatts evirici bağıntısı'), flat: N_('Sabit verim') },
  transposition: { perez: 'Perez 1990', haydavies: 'Hay-Davies', isotropic: N_('İzotropik') },
  iam: { ashrae: 'ASHRAE', martin_ruiz: 'Martin-Ruiz', physical: N_('Fizik (Fresnel)'), none: N_('yok') },
};
export const YIELD_DISCLAIMER = N_('Ön fizibilite benzetimidir: sonuçlar kullanıcının yüklediği iklim verisine, katalog / PAN / OND verisine ve girilen kayıp varsayımlarına bağlıdır; bankaya sunulabilir enerji raporu (P50/P90 belirsizlik analizi) yerine geçmez. Algoritmalar pvlib-python (BSD-3-Clause) referans uygulamasıyla aynı tanımları izler; standart madde numaraları lisanslı metinden doğrulanmalıdır.');

// ---------------- arazili yerleşim metinleri (pencere t, rapor tOut ile kurar: ikisi aynı şeyi söyler) ----------------
/** Taşıyıcı denetimlerinin çekincesi. C: {state, bad, unknown}; bütün masalar uygunsa '' */
export const carrierText = (C, T = t) => (!C || C.state === true || (C.bad === 0 && C.unknown === 0) ? ''
  : T(N_('Taşıyıcı denetimleri: {n} masa uygun değil, {m} masa kontrol edilemedi; verim, yerleşimin bu hâliyle kurulacağı kabulüyle hesaplandı'), { n: C.bad ?? '?', m: C.unknown ?? '?' }));
/** Düz zemin karşılaştırması; düz sonuç yoksa kontrol edilemedi */
export function flatText(yf0, yf1, T = t) {
  const g = T === tOut ? f : fmtTR;
  return yf0 > 0 && Number.isFinite(yf1) ? T(N_('Düz zemin kabulüyle {yf0} kWh/kWp, arazide {yf1} kWh/kWp (fark %{d})'), { yf0: g(yf0, 0), yf1: g(yf1, 0), d: g(+(100 * (yf1 / yf0 - 1)).toFixed(1) + 0, 1) }) : T(N_('Düz zemin karşılaştırması kontrol edilemedi'));
}
/** runYield'in arazili sonucunun metinleri; arazisiz sonuçta null. Eğim ve azimut aralığı masalarındır (groups[].range: [eğim, azimut]…, yerleşim
 *  penceresiyle aynı aralık); grup değeri ortalamadır, yalnız range yoksa kullanılır */
export function terrainTexts(res, T = t) {
  const X = res.terrain;
  if (!X) return null;
  const g = T === tOut ? f : fmtTR, P = res.meta.plane, nom = X.own === false ? null : +P.surfAz, all = X.groups.flatMap((q) => q.range || [[q.tilt, q.az]]), D = all.map(([, a]) => (nom == null ? 0 : ((((a - nom) % 360) + 540) % 360) - 180)), uc = (a, fn) => a.reduce((m, v) => fn(m, v));
  const tl = all.map(([a]) => a), az = (d) => ((((nom ?? +P.surfAz) + d) % 360) + 360) % 360, tables = X.groups.reduce((s, q) => s + q.tables.length, 0);
  return {
    // azimut aralığı dizinin azimutu çevresindedir: kuzeye bakan dizide 350–10° olabilir
    plane: X.own === false ? T(N_('{n} masa, hepsi GESVERIM düzlemiyle hesaplandı (eğim {a}°, azimut {c}°)'), { a: g(+P.tilt, 1), c: g(+P.surfAz, 1), n: tables }) : T(N_('eğim {a}–{b}°, azimut {c}–{d}°, {n} masa'), { a: g(uc(tl, Math.min), 1), b: g(uc(tl, Math.max), 1), c: g(az(uc(D, Math.min)), 1), d: g(az(uc(D, Math.max)), 1), n: tables }),
    shade: X.shading ? T(N_('yakın arazi {a} · masalar {b} · gök yaygını {c} kWh'), { a: g(X.hill_kWh, 0), b: g(X.table_kWh, 0), c: g(X.sky_kWh, 0) }) : '',
    orient: X.own === false ? '' : T(N_('yönelim farkı {d} kWh'), { d: g(X.orient_kWh, 0) }),
    flat: flatText(X.flat?.Yf, res.annual.Yf, T), fit: X.flat ? T(N_('Düz zeminde {n0}, arazide {n1} modül sığıyor'), { n0: X.flat.modules, n1: X.modules }) : '',
    carrier: carrierText(X.carrier, T),
    limits: [T(N_('Hesabın sınırları: gök yaygını sıraya dik düşey kesitte (2B) hesaplanır, önündeki arazi yaygın ışınımı azaltmaz; masadan bir masa derinliğinden yakın arazi ufuk sayılmaz; 5° yön adımından dar sırt kaçabilir; arazi verisi dışındaki tepeler, bina ve ağaçlar bilinmez; masa kalınlığı ve zeminden yansıyan ışınımın gölgesi hesaplanmaz; bir stringe girmeyen modülün yönelim farkı yazılmaz')),
      X.far && X.shading ? T(N_('Uzak ufuk verisi de kullanıldı: sahadaki tepe iki kez sayılmış olabilir')) : ''].filter(Boolean),
  };
}
/** Şelale kaleminin altındaki arazi ayrıntısı */
export const terrainDetail = (X, key) => (key === 'shadeIrr' ? X?.shade : key === 'mismatch' ? X?.orient : '') || '';

/**
 * Rapor modeli.
 * @param {object} res runYield çıktısı @param {object|null} self selfConsumption çıktısı (isteğe bağlı)
 * @param {{title?:string, project?:string, weatherName?:string, systemName?:string, author?:string, date?:string}} o
 */
export function yieldReportModel(res, self = null, o = {}) {
  const A = res.annual, Z = res.sizes, M = res.models, P = res.meta.plane, Lo = res.meta.losses;
  const X = terrainTexts(res, tOut), TR = res.terrain;
  const title = tOut('{project} — yıllık enerji verimi', { project: o.project || o.systemName || 'GES' });
  const meta = [
    [tOut('Proje'), o.project || '—'], [tOut('Sistem'), o.systemName || (Z.simple ? tOut('Basit tanım (kWp / kW)') : '—')],
    [tOut('İklim verisi'), nameOut(o.weatherName || res.meta.site.name) || '—'],
    [tOut('Konum'), `${f(res.meta.site.lat, 4)}°, ${f(res.meta.site.lon, 4)}° · UTC${res.tz >= 0 ? '+' : ''}${f(res.tz, 1)}`],
    [tOut('Düzlem'), X && TR.own !== false ? tOut('{v}; albedo {albedo}', { v: X.plane, albedo: f(P.albedo, 2) }) : tOut('eğim {tilt}°, azimut {surfAz}° (güney 180°), albedo {albedo}', { tilt: f(P.tilt, 1), surfAz: f(P.surfAz, 1), albedo: f(P.albedo, 2) })],
    [tOut('DC kurulu güç'), tOut('{v} kWp ({nMod} modül)', { v: f(Z.Pstc_W / 1000, 2), nMod: Z.nMod })], [tOut('AC güç'), tOut('{v} kW ({nInv} evirici)', { v: f(Z.Pac_W / 1000, 2), nInv: Z.nInv })],
    [tOut('DC/AC oranı'), f(Z.dcac, 2)],
  ];
  const eksik = yieldIncomplete(res, { out: true });
  const summary = [
    ...(eksik ? [[tOut('Durum'), eksik]] : []), ...(X?.carrier ? [[tOut('Durum'), X.carrier]] : []),
    [tOut('Yatay ışınım (GHI)'), `${f(A.H_ghi, 0)} kWh/m²`], [tOut('Eğik düzlem ışınımı (POA)'), `${f(A.H_poa, 0)} kWh/m²`],
    [tOut('Etkin ışınım (gölge, IAM, kirlenme sonrası)'), `${f(A.H_eff, 0)} kWh/m²`],
    [tOut('Dizi çıkışı (sıcaklık sonrası)'), `${f(A.E_array / 1000, 2)} MWh`], [tOut('Evirici girişi (DC)'), `${f(A.E_dc / 1000, 2)} MWh`],
    [tOut('Evirici çıkışı (AC)'), `${f(A.E_ac / 1000, 2)} MWh`], [tOut('Şebekeye verilen (net)'), `${f(A.E_grid / 1000, 2)} MWh`],
    [tOut('Özgül verim Yf'), `${f(A.Yf, 0)} kWh/kWp`], [tOut('Referans verim Yr'), `${f(A.Yr, 0)} h`], [tOut('Performans oranı PR'), `${pctOut(f(A.PR * 100, 1))}`],
    [tOut('Kapasite faktörü (AC)'), `${pctOut(f(A.CF * 100, 1))}`], [tOut('AC kırpma saatleri'), `${f(A.clipHours, 0)} h`], [tOut('En yüksek hücre sıcaklığı'), `${f(A.tcMax, 1)} °C`],
    ...(res.sizes && Lo.year > 1 ? [[tOut('Benzetim yılı'), String(Lo.year)]] : []),
  ];
  const models = [
    [tOut('Gök modeli'), (MODEL_LABEL.transposition[M.transposition] ? tOut(MODEL_LABEL.transposition[M.transposition]) : M.transposition)], ['IAM', (MODEL_LABEL.iam[M.iam] ? tOut(MODEL_LABEL.iam[M.iam]) : M.iam)],
    [tOut('Hücre sıcaklığı'), (MODEL_LABEL.temp[M.temp] ? tOut(MODEL_LABEL.temp[M.temp]) : M.temp)], [tOut('DC model'), (MODEL_LABEL.dc[M.dc] ? tOut(MODEL_LABEL.dc[M.dc]) : M.dc)], [tOut('Evirici'), (MODEL_LABEL.inv[M.inv] ? tOut(MODEL_LABEL.inv[M.inv]) : M.inv)],
  ];
  const monthlyCols = [{ t: tOut('Ay'), w: 8 }, { t: 'GHI kWh/m²', w: 12, align: 'right' }, { t: 'POA kWh/m²', w: 12, align: 'right' }, { t: tOut('T ort. °C'), w: 10, align: 'right' },
    { t: 'DC MWh', w: 12, align: 'right' }, { t: 'AC MWh', w: 12, align: 'right' }, { t: tOut('Şebeke MWh'), w: 13, align: 'right' }, { t: 'Yf kWh/kWp', w: 12, align: 'right' }, { t: 'PR %', w: 9, align: 'right' }];
  const monthlyRows = res.monthly.map((m) => [ayOut(m.month), f(m.H_ghi, 1), f(m.H_poa, 1), f(m.tAir, 1), f(m.E_dc / 1000, 2), f(m.E_ac / 1000, 2), f(m.E_grid / 1000, 2), f(m.Yf, 1), f(m.PR * 100, 1)]);
  monthlyRows.push({ cells: [tOut('Yıl'), f(A.H_ghi, 0), f(A.H_poa, 0), '', f(A.E_dc / 1000, 2), f(A.E_ac / 1000, 2), f(A.E_grid / 1000, 2), f(A.Yf, 0), f(A.PR * 100, 1)], bold: true });
  const wfCols = [{ t: tOut('Kalem'), w: 40 }, { t: tOut('Grup'), w: 14 }, { t: tOut('Kayıp kWh'), w: 16, align: 'right' }, { t: tOut('Kayıp %'), w: 12, align: 'right' }, { t: tOut('Sonra kWh'), w: 18, align: 'right' }];
  const wfRows = res.waterfall.filter((s) => s.start || Math.abs(s.loss) > 1e-9).flatMap((s) => [(s.start ? { cells: [tOut(s.label), tOut(s.group), '', '', f(s.kWh, 0)], bold: true } : [tOut(s.label), tOut(s.group), f(s.loss, 0), f(s.pct, 2), f(s.kWh, 0)]), ...(terrainDetail(X, s.key) ? [[`   ${terrainDetail(X, s.key)}`, '', '', '', '']] : [])]);
  wfRows.push({ cells: [tOut('Şebekeye verilen'), '', f(res.waterfall[0].kWh - A.E_grid, 0), f(res.waterfall[0].kWh > 0 ? 100 * (1 - A.E_grid / res.waterfall[0].kWh) : 0, 2), f(A.E_grid, 0)], bold: true });
  const groups = waterfallGroups(res.waterfall);
  const lossRows = [
    [tOut('Kirlenme'), Array.isArray(Lo.soiling_pct) ? tOut('aylık: %{v}', { v: Lo.soiling_pct.map((x) => f(x, 1)).join(' / ') }) : `${pctOut(f(Lo.soiling_pct, 2))}`],
    [tOut('Modül kalitesi'), `${pctOut(f(Lo.quality_pct, 2))}`], ['LID', `${pctOut(f(Lo.lid_pct, 2))}`], [tOut('Yaşlanma'), tOut('%{degradation_pct_yr}/yıl (yıl {year})', { degradation_pct_yr: f(Lo.degradation_pct_yr, 2), year: Lo.year || 1 })],
    [tOut('Uyumsuzluk'), `${pctOut(f(Lo.mismatch_pct, 2))}`], [tOut('Diğer DC'), `${pctOut(f(Lo.otherDc_pct, 2))}`],
    [tOut('DC kablo (STC)'), `${pctOut(f(Lo.dcWiring_pct, 2))}${Lo.dcWiringSource ? ` (${Lo.dcWiringSource})` : ''}`], [tOut('AC kablo (anma)'), `${pctOut(f(Lo.acWiring_pct, 2))}${Lo.acWiringSource ? ` (${Lo.acWiringSource})` : ''}`],
    [tOut('Trafo'), Lo.transformer && Lo.transformer.Sn_kVA > 0 ? tOut('{Sn_kVA} kVA, P0 {P0_W} W, Pk {Pk_W} W ({v} enerjili)', { Sn_kVA: f(Lo.transformer.Sn_kVA, 0), P0_W: f(Lo.transformer.P0_W, 0), Pk_W: f(Lo.transformer.Pk_W, 0), v: Lo.transformer.energized === 'production' ? tOut('yalnız üretimde') : tOut('sürekli') }) : tOut('yok')],
    [tOut('Kullanılamazlık'), `${pctOut(f(Lo.availability_pct, 2))}`],
    [tOut('Sıra gölgesi'), TR ? (TR.shading ? tOut('arazide masa masa; sıra adımı [m]: {r}; {v}', { r: TR.pitch?.min > 0 ? `${f(TR.pitch.min, 2)}–${f(TR.pitch.max, 2)}` : tOut('tek sıra'), v: TR.mode === 'bypass' ? tOut('baypas ({nBlocks} blok)', { nBlocks: Lo.terrain?.nBlocks || 1 }) : tOut('doğrusal') }) : tOut('hesaba katılmadı')) : Lo.shading && Lo.shading.L > 0 ? tOut('L {L} m, adım {pitch} m, {nRows} sıra, {v}', { L: f(Lo.shading.L, 2), pitch: f(Lo.shading.pitch, 2), nRows: Lo.shading.nRows || '∞', v: Lo.shading.mode === 'bypass' ? tOut('baypas ({nBlocks} blok)', { nBlocks: Lo.shading.nBlocks || 1 }) : tOut('doğrusal') }) : tOut('yok')],
  ];
  const sections = [
    { id: 'ozet', title: tOut('1. Özet'), blocks: [...(eksik ? [{ t: 'para', text: eksik, warn: true }] : []), ...(X?.carrier ? [{ t: 'para', text: X.carrier, warn: true }] : []), { t: 'kv', rows: summary }, { t: 'chart', kind: 'monthly' }] },
    { id: 'aylik', title: tOut('2. Aylık değerler'), blocks: [{ t: 'table', cols: monthlyCols, rows: monthlyRows }] },
    { id: 'kayip', title: tOut('3. Kayıp şelalesi'), blocks: [
      { t: 'para', text: tOut('Başlangıç: ufuksuz eğik düzlem ışınımı × DC kurulu güç ({v} MWh). Her kalem, zincirin bir önceki aşamasına göre bağıl kayıptır; kalemlerin toplamı başlangıç ile şebeke enerjisi farkına eşittir. Grup toplamları: {v2}. Evirici kalemleri toplamı = DC − AC = {v3} MWh.', { v: f(res.waterfall[0].kWh / 1000, 2), v2: Object.entries(groups).map(([k, v]) => `${tOut(k)} ${f(v / 1000, 2)} MWh`).join(' · '), v3: f(res.inverterSum / 1000, 3) }) },
      { t: 'chart', kind: 'waterfall' }, { t: 'table', cols: wfCols, rows: wfRows }] },
    { id: 'model', title: tOut('4. Modeller ve kayıp varsayımları'), blocks: [{ t: 'kv', rows: models }, { t: 'kv', rows: lossRows }, ...res.notes.map((n) => ({ t: 'para', text: tOut('Not: {n}', { n }) })), ...res.warnings.map((n) => ({ t: 'para', text: tOut('Uyarı: {n}', { n }), warn: true }))] },
  ];
  if (self) {
    const sRows = [
      [tOut('Yıllık tüketim'), `${f(self.E_load / 1000, 2)} MWh`], [tOut('Üretim'), `${f(self.E_prod / 1000, 2)} MWh`], [tOut('Öz tüketim (yerinde kullanılan)'), `${f(self.E_self / 1000, 2)} MWh`],
      [tOut('Şebekeye ihracat'), `${f(self.E_export / 1000, 2)} MWh`], [tOut('Şebekeden ithalat'), `${f(self.E_import / 1000, 2)} MWh`],
      ...(self.E_curtailed > 0 ? [[tOut('İhracat sınırı nedeniyle kısılan'), `${f(self.E_curtailed / 1000, 2)} MWh`]] : []),
      [tOut('Öz tüketim oranı'), `${pctOut(f(self.selfConsumption * 100, 1))}`], [tOut('Öz yeterlilik (otarşi)'), `${pctOut(f(self.selfSufficiency * 100, 1))}`], [tOut('En yüksek ihracat'), `${f(self.peakExport_kW, 1)} kW`],
    ];
    const blocks = [{ t: 'kv', rows: sRows }];
    if (o.loadName) blocks.unshift({ t: 'para', text: tOut('Yük profili: {loadName}{v}', { loadName: o.loadName, v: o.loadSample ? tOut(' — KURGUSAL örnek profil, gerçek tüketim değildir') : '' }) });
    if (self.monthly) blocks.push({ t: 'table', cols: [{ t: tOut('Ay'), w: 8 }, { t: tOut('Üretim MWh'), w: 14, align: 'right' }, { t: tOut('Tüketim MWh'), w: 14, align: 'right' }, { t: tOut('Öz tük. MWh'), w: 14, align: 'right' }, { t: tOut('İhracat MWh'), w: 14, align: 'right' }, { t: tOut('İthalat MWh'), w: 14, align: 'right' }, { t: tOut('Öz tük. %'), w: 11, align: 'right' }, { t: tOut('Öz yet. %'), w: 11, align: 'right' }],
      rows: self.monthly.map((m) => [ayOut(m.month), f(m.E_prod / 1000, 2), f(m.E_load / 1000, 2), f(m.E_self / 1000, 2), f(m.E_export / 1000, 2), f(m.E_import / 1000, 2), f(m.selfConsumption * 100, 1), f(m.selfSufficiency * 100, 1)]) });
    sections.push({ id: 'oztuketim', title: tOut('5. Öz tüketim'), blocks });
  }
  if (res.lifetime?.length > 1 && Lo.degradation_pct_yr > 0) {
    const L = res.lifetime;
    sections.push({ id: 'omur', title: tOut('{v}. Ömür boyu üretim (yaklaşık)', { v: self ? 6 : 5 }), blocks: [
      { t: 'para', text: tOut('Yıllık %{degradation_pct_yr} yaşlanmayla E_y = E_1·(1 − d)^(y − 1); kırpma gibi doğrusal olmayan etkiler yeniden hesaplanmaz. Toplam {length} yıl: {v} MWh.', { degradation_pct_yr: f(Lo.degradation_pct_yr, 2), length: L.length, v: f(L.reduce((s, x) => s + x.E, 0) / 1000, 1) }) },
      { t: 'table', cols: [{ t: tOut('Yıl'), w: 10 }, { t: 'MWh', w: 20, align: 'right' }, { t: tOut('Yıl'), w: 10 }, { t: 'MWh', w: 20, align: 'right' }],
        rows: Array.from({ length: Math.ceil(L.length / 2) }, (_, i) => { const a = L[i], b = L[i + Math.ceil(L.length / 2)]; return [String(a.year), f(a.E / 1000, 2), b ? String(b.year) : '', b ? f(b.E / 1000, 2) : '']; }) }] });
  }
  if (X) {
    const rows = [[tOut('Arazi yüzeyi'), TR.name || '—'], [tOut('Masa düzlemi'), `${X.plane}; ${tOut('{n} yönelim grubu', { n: TR.groups.length })}`], ...(TR.holes ? [[tOut('Boş bırakılan yerler'), tOut('arazi verisi olmayan {n} masa yeri', { n: TR.holes })]] : []),
      [tOut('Gölge kaybı'), X.shade || tOut('hesaba katılmadı')], ...(X.orient ? [[tOut('String içi yönelim kaybı'), X.orient]] : []), [tOut('Düz zemin karşılaştırması'), [X.flat, X.fit].filter(Boolean).join('; ')]];
    sections.push({ id: 'arazi', title: tOut('{v}. Arazi', { v: sections.length + 1 }), blocks: [{ t: 'kv', rows }, ...X.limits.map((text) => ({ t: 'para', text })),
      { t: 'table', cols: [{ t: tOut('Eğim °'), w: 20, align: 'right' }, { t: tOut('Azimut °'), w: 20, align: 'right' }, { t: tOut('Masa'), w: 20, align: 'right' }, { t: tOut('Modül payı %'), w: 20, align: 'right' }], rows: TR.groups.map((q) => [f(q.tilt, 1), f(q.az, 1), String(q.tables.length), f(q.w * 100, 1)]) }] });
  }
  return { title, meta, sections, date: o.date || '', author: o.author || '' };
}

// ---------------- PDF ----------------
function monthlyChart(D, res) {
  const W = D.cw, Hh = 52;
  D.ensure(Hh + 12);
  const x0 = D.ml + 12, y0 = D.y - Hh, w = W - 16, h = Hh - 8;
  const vals = res.monthly.map((m) => m.E_grid / 1000);
  const mx = Math.max(1e-9, ...vals);
  const step = niceStep(mx / 4);
  const top = Math.ceil(mx / step) * step;
  D.line(x0, y0, x0 + w, y0, 0.3); D.line(x0, y0, x0, y0 + h, 0.3);
  for (let v = 0; v <= top + 1e-9; v += step) { const y = y0 + (h * v) / top; D.line(x0 - 1, y, x0 + w, y, 0.08); D.text(x0 - 2, y - 1, f(v, step < 1 ? 1 : 0), 6.5, { align: 'right' }); }
  const bw = w / 12;
  vals.forEach((v, i) => { const bh = (h * Math.max(0, v)) / top; D.rect(x0 + i * bw + bw * 0.15, y0, bw * 0.7, bh, '0.98 0.72 0.2'); D.text(x0 + i * bw + bw / 2, y0 - 4, tOut(AY[i]), 6.5, { align: 'center' }); });
  D.text(x0, y0 + h + 2, tOut('Aylık şebeke enerjisi [MWh]'), 7.5, { bold: true });
  D.y = y0 - 8;
}
function niceStep(x) { if (!(x > 0)) return 1; const p = 10 ** Math.floor(Math.log10(x)); const r = x / p; return (r <= 1 ? 1 : r <= 2 ? 2 : r <= 5 ? 5 : 10) * p; }
function waterfallChart(D, res) {
  const items = res.waterfall.filter((s) => !s.start && Math.abs(s.pct) >= 0.05);
  const rowH = 4.2, Hh = (items.length + 2) * rowH + 6;
  D.ensure(Math.min(Hh, 200));
  const E0 = res.waterfall[0].kWh || 1;
  const xl = D.ml + 52, w = D.cw - 70;
  let y = D.y - rowH;
  const bar = (label, from, to, col, txt) => {
    if (y < D.mb + 10) { D.newPage(); y = D.y - rowH; }
    const a = Math.min(from, to) / E0, b = Math.max(from, to) / E0;
    D.text(xl - 2, y + 0.6, label, 6.8, { align: 'right' });
    D.rect(xl + w * Math.max(0, a), y, Math.max(0.3, w * (b - a)), rowH * 0.7, col);
    D.text(xl + w * Math.max(0, b) + 1.5, y + 0.6, txt, 6.5);
    y -= rowH;
  };
  bar(tOut('Başlangıç (POA × P_STC)'), 0, E0, '0.55 0.7 0.9', `${f(E0 / 1000, 1)} MWh`);
  let cur = E0;
  for (const s of items) { const nx = cur - s.loss; bar(tOut(s.label), cur, nx, s.loss >= 0 ? '0.86 0.36 0.3' : '0.3 0.7 0.4', `${s.loss >= 0 ? '−' : '+'}${pctOut(f(Math.abs(s.pct), 2))}`); cur = nx; }
  bar(tOut('Şebekeye verilen'), 0, res.annual.E_grid, '0.2 0.6 0.35', `${f(res.annual.E_grid / 1000, 1)} MWh (PR ${pctOut(f(res.annual.PR * 100, 1))})`);
  D.y = y - 3;
}

/** Rapor modelini PDF'e yazar → Promise<Uint8Array> */
export async function yieldReportPdf(model, res) {
  const D = new PdfDoc({ header: model.title, footer: tOut('{v}{date} · VoltCAD — ön fizibilite benzetimi', { v: model.author ? model.author + ' · ' : '', date: dateOut(model.date) }), title: model.title });
  D.space(18);
  D.para(tOut('GES YILLIK ENERJİ VERİMİ'), 18, { bold: true, gap: 6 });
  D.kv(model.meta, 9.5, 52);
  D.space(3);
  D.para(tOut(YIELD_DISCLAIMER), 8, { color: '0.3 0.3 0.35' });
  for (const s of model.sections) {
    if (s.id === 'kayip' || s.id === 'oztuketim') D.newPage();
    D.bookmark(s.title, 0);
    D.heading(s.title);
    for (const b of s.blocks) {
      if (b.t === 'kv') D.kv(b.rows, 9, 70);
      else if (b.t === 'para') D.para(b.text, 8.5, b.warn ? { color: '0.6 0.35 0.05' } : {});
      else if (b.t === 'table') D.table(b.cols, b.rows, { pt: 7.4 });
      else if (b.t === 'chart' && res) { if (b.kind === 'monthly') monthlyChart(D, res); else waterfallChart(D, res); }
    }
  }
  return D.build();
}

// ---------------- XLSX / CSV ----------------
/** writeXlsx sayfaları: Özet, Aylık, Kayıp şelalesi, (Öz tüketim), Saatlik */
export function yieldXlsxSheets(res, self = null, model = null, { hourlyLoad = null } = {}) {
  const m = model || yieldReportModel(res, self);
  const A = res.annual, X = terrainTexts(res, tOut), arazi = m.sections.find((s) => s.id === 'arazi');
  const sheets = [];
  sheets.push({ name: tOut('Özet'), rows: [[tcOut('veri', 'Alan'), tOut('Değer')], ...m.meta, ...m.sections[0].blocks.find((b) => b.t === 'kv').rows, ...res.warnings.map((n) => [tOut('Uyarı: {n}', { n })]), ...(arazi ? [...arazi.blocks[0].rows, ...X.limits.map((x) => [x])] : [])], widths: [44, 50] });
  sheets.push({ name: tOut('Aylık'), freeze: true, rows: [[tOut('Ay'), 'GHI kWh/m²', 'POA kWh/m²', tOut('T hava °C'), 'DC kWh', 'AC kWh', tOut('Şebeke kWh'), 'Yf kWh/kWp', 'PR'],
    ...res.monthly.map((x) => [ayOut(x.month), r3(x.H_ghi), r3(x.H_poa), r3(x.tAir), r3(x.E_dc), r3(x.E_ac), r3(x.E_grid), r3(x.Yf), r4(x.PR)]),
    [tOut('Yıl'), r3(A.H_ghi), r3(A.H_poa), '', r3(A.E_dc), r3(A.E_ac), r3(A.E_grid), r3(A.Yf), r4(A.PR)]] });
  sheets.push({ name: tOut('Kayıp şelalesi'), freeze: true, rows: [[tOut('Kalem'), tOut('Grup'), tOut('Kayıp kWh'), tOut('Kayıp %'), tOut('Sonra kWh')], ...res.waterfall.flatMap((s) => [[tOut(s.label), tOut(s.group), s.start ? '' : r3(s.loss), s.start ? '' : r4(s.pct), r3(s.kWh)], ...(terrainDetail(X, s.key) ? [[`   ${terrainDetail(X, s.key)}`]] : [])])], widths: [36, 12, 14, 10, 16] });
  if (self) {
    sheets.push({ name: tOut('Öz tüketim'), freeze: true, rows: [[tOut('Ay'), tOut('Üretim kWh'), tOut('Tüketim kWh'), tOut('Öz tüketim kWh'), tOut('İhracat kWh'), tOut('İthalat kWh'), tOut('Kısılan kWh'), tOut('Öz tüketim oranı'), tOut('Öz yeterlilik')],
      ...(self.monthly || []).map((x) => [ayOut(x.month), r3(x.E_prod), r3(x.E_load), r3(x.E_self), r3(x.E_export), r3(x.E_import), r3(x.E_curtailed), r4(x.selfConsumption), r4(x.selfSufficiency)]),
      [tOut('Yıl'), r3(self.E_prod), r3(self.E_load), r3(self.E_self), r3(self.E_export), r3(self.E_import), r3(self.E_curtailed), r4(self.selfConsumption), r4(self.selfSufficiency)]] });
  }
  if (res.hourly) sheets.push({ name: tOut('Saatlik'), freeze: true, rows: hourlyRows(res, hourlyLoad) });
  return sheets;
}
const r3 = (v) => (v == null || !Number.isFinite(+v) ? '' : Math.round(v * 1000) / 1000);
const r4 = (v) => (v == null || !Number.isFinite(+v) ? '' : Math.round(v * 10000) / 10000);

/** Saatlik tablo: yerel zaman (güneş konumunun hesaplandığı an: EPW/CSV'de aralık ortası), POA, etkin ışınım, hücre sıcaklığı, P_DC, P_AC, P_şebeke (kW), [yük kWh] */
export function hourlyRows(res, load = null) {
  const H = res.hourly;
  const head = [tOut('Yerel zaman (hesap anı)'), 'POA W/m²', tOut('Etkin W/m²'), tOut('T hücre °C'), 'P_DC kW', 'P_AC kW', tOut('P_şebeke kW')];
  if (load) head.push(tOut('Yük kWh'));
  const rows = [head];
  const tz = res.tz || 0;
  for (let i = 0; i < H.t.length; i++) {
    const d = new Date(H.t[i] + tz * 3600000);
    const ts = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
    // ışınımı bilinmeyen gündüz adımı: 0 üretim değil, boş hücre
    const r = H.gap?.[i] ? [ts, '', '', '', '', '', ''] : [ts, r1(H.poa[i]), r1(H.eff[i]), r1(H.tcell[i]), r3(H.pdc[i]), r3(H.pac[i]), r3(H.pgrid[i])];
    if (load) r.push(r3(load[i]));
    rows.push(r);
  }
  return rows;
}
const r1 = (v) => (Number.isFinite(+v) ? Math.round(v * 10) / 10 : '');
/** Saatlik CSV metni (`;` ayraçlı, BOM'lu) */
export const hourlyCsv = (res, load = null) => toCsv(hourlyRows(res, load));
