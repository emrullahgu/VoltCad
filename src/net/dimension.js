// Boyutlandırma motoru (Dalga 2c-8) — saf mantık, DOM yok. Arayüz: src/ext/dimension.js (BOYUTLANDIR) · Belge: docs/features/dimension.md
//
// Ağ modeli / pano projesi üzerinde her devre (ve tali pano besleme hattı) için kablo kesiti S, paralel kablo sayısı n,
// PE ve N kesitleri seçilir; koruma cihazı (In) Ib'den türetilir ya da kullanıcı değeri korunur. Dört ölçüt + ek denetimler:
//
//   Ölçüt 1 — aşırı yük (IEC 60364-4-43 433.1):  Ib ≤ In ≤ Iz  ve  I2 ≤ 1,45·Iz
//       Iz = n · Iz0 · kθ · kg (IEC 60364-5-52 B.52.x; paralel kablolar gruplamada ayrı devre sayılır: grup = g + n − 1).
//       I2: MCB 1,45·In (IEC 60898-1 8.6.1), kompakt / ETU 1,30·Ir (IEC 60947-2 Tablo 6), gG sigorta If (IEC 60269-1 Tablo 2).
//       Harmonik (IEC 60364-5-52 Ek E, 2009 tablosu; 2024 seçeneği): 3F4T devrede I3 / Ifaz oranına göre k ve esas akım
//       (faz ya da nötr IN = 3·I3) → Iesas ≤ k·Iz.
//   Ölçüt 2 — kısa devre ısıl dayanımı (IEC 60364-4-43 434.5.2):  I²t ≤ k²S²  (faz: k Tablo 43A; PE: IEC 60364-5-54 A.54.x)
//       I²t: t ≥ 0,1 s ise Ik²·t (t = koruyucunun en geç açma süresi, TCC modeli; t ≤ 5 s geçerli); t < 0,1 s ise cihazın
//       geçirdiği enerji (TCC letThrough.i2t ya da devrede elle i2t). Veri yoksa "kontrol edilemedi" (kesiti büyütmez).
//       Denetim noktaları: devre başında Ik maks, devre sonunda Ik1 min.
//   Ölçüt 3 — otomatik kesme (IEC 60364-4-41 411): devre sonundaki Ik1 min'de koruyucunun en geç açma süresi ≤ Tablo 41.1
//       (son devre) ya da 5 s / 1 s (dağıtım). Eşdeğeri Ik1min ≥ Ia(t). MCB'de Ia = ani açma üst sınırı (B 5, C 10, D 20·In).
//       KAK seçeneği: TN-S / TN-C-S'de Zs·IΔn ≤ U0 (411.4.5), TT'de RA·IΔn ≤ 50 V (411.5.3). IT: ikinci arıza 2·Ia·Zs ≤ U (N yok)
//       ya da ≤ U0 (N dağıtılmış) (411.6.4; Zs pano Ze alanından).
//       Ik1 min (aday kesitle): Ik1 = cmin·U0 / (Zb + Zkablo), Zb = max(cmin·U0 / Ik1min,bara; pano Ze'si) — büyük olan kazanır,
//       kaynak verisi olmayan kısa devre sonucu tek başına kanıt değildir (Ze de yoksa denetlenemedi),
//       Zkablo = √(Rk² + Xk²), Rk = c·L/(k·n·S) + c·L/(k·n·S_PE) (c = 1,2 PVC ~70 °C / 1,28 XLPE 90 °C: ampacity.js hotFactor, panel.js loopCheck ile aynı),
//       Xk = 2·x·L/n (faz + PE döngüsü; x pano alanı Ω/km, varsayılan 0,08). Zb ile Zkablo'nun açıları bilinmediğinden
//       büyüklükleri aritmetik toplanır (|Zb| + |Zkablo| ≥ |Zb + Zkablo| → Ik1 min düşük kalır, güvenli taraf).
//   Ölçüt 4 — gerilim düşümü: devre %e ≤ devre türü sınırı ve kaynaktan Σ%e ≤ toplam sınır (panel.js rowLimits; normProfile
//       'TR-ETTY'). 'IEC' profilinde IEC 60364-5-52 Ek G: kamu AG beslemesi aydınlatma %3 / diğer %5, özel trafo %6 / %8 (toplam).
//   PE: IEC 60364-5-54 Tablo 54.2 (S ≤ 16: S; 16 < S ≤ 35: 16; S > 35: S/2) ve adyabatik S_PE ≥ √(I²t)/k (543.1.2).
//   N: tek fazda N = faz; çok fazda 524.2.3 koşullarıyla (S > 16 Cu / 25 Al, I3 ≤ %15) indirilebilir (allowReducedN).
//
// Arama: kilitli (sizeLock) ya da Iz tablosu olmayan (Al, kauçuk, elle Iz) satırlar yalnız denetlenir. Diğerlerinde n = 1…nmax,
// S artan sırada (n = 1: S ≤ maxSingleS; n > 1: S ≥ parMinS) tüm "sağlanmadı" (bad) durumları kalkan ilk aday seçilir.
// onlyIncrease: mevcut yapılandırma uygunsa korunur; aday toplam kesiti (n·S) mevcuttan küçük olamaz.
// Belirleyici ölçüt: her ölçütün tek başına sağlandığı ilk aday sırası; en geç sağlanan ölçüt seçimi belirler.
// Yineleme: besleme kesiti değişince alt panoların Ze / Ik / Σ%e değerleri değişir; değişiklik kalmayana dek (maxIter) yinelenir.
// İşletme modları: kısa devre sağlayıcısı (getShortCircuit → scAnalyze) tüm etkin modların zarfını verir (Ik3 max'ın en büyüğü,
// Ik1 min'in en küçüğü); yük akımı PANO'nunkidir, yük akışı sağlayıcısı (ib) yalnız karşılaştırma içindir.
import { voltageDrop, SECTIONS } from '../calc.js';
import { given, lvVolt, cosGiven } from '../verdict.js';
import { phaseDrops } from '../feedvd.js';
import { feederBuswayZ } from '../sc60909.js';
import { srcMissText, feedMissText, loopMissText, netUnkText, recordIssueText, misfitText, wstWhyText } from '../rules/panel-level.js';
import { izCorrected, izMissText, groupWith, kgStale, markKg, insulationOf, hasTable, hotFactor, CMIN, MAGNETIC, typicalCurve } from '../ampacity.js';
import { computeProject, panelBusIz, limitI, RATINGS, mainSelDevice, feederRow, panelIk, panelIkLow, rcdOf, SUPPLY } from '../panel.js';
import { normalizeTccDevice, tripIa, iaFor, assumedIi, overloadSet, tccFromLegacy, deviceLabel } from '../tcc/devices.js';
import { isMccbRow, rowIi, rowDeviceSel, rowSelDevice, rowRecordState, mainRecordState, selectivity, levelText, levelTextOut } from '../selectivity.js';
import { kValues, deviceOf, modelOf, MCB_CURVES, letThrough, loopImpedance, withstandVerdict, withstandWhy, withstandLimits, wholeRange, reducedNeutral, icnOf, buswayWithstand, conventionalI2 } from './withstand.js';
import { powerMismatchText, withLargerPower } from '../netgraph.js';
import { vfdOfRow } from './model.js';
import { evaluatePair, pairText, worseGround, groundText } from '../tcc/coord.js';
import { rmsFactor } from '../harmonics.js';
import { disconnectTime, isFinalCircuit, earthingResolver, altSourceMap, altUnproven, PROT_CLAUSE, penCheck } from './protection.js';
import { withSection, stripParallel, forgetCable, neutralS, parseCableText } from '../cabletext.js';
import { lowerFirst, t, tOut, N_, numLocale, localeNum, getOutLang, tcOut } from '../i18n.js';
import { rowKey } from '../loadwords.js';
import { wrongCount } from '../rules/panel-rows.js';
import { annexLoad, handRms } from './thd3.js';
import * as i18n from '../i18n.js';
import { csvRow, csvCellQ } from '../csvout.js';
import { toOut } from '../i18nout.js';
// Çevirmen seçimi: işlev içinde `const i18n = out ? I18N_OUT : I18N_UI` — çıkarıcı `i18n.t('…')` anahtarlarını toplar,
// çalışma anında arayüz dili (t) ya da çıktı dili (tOut) kullanılır.
const I18N_UI = i18n;
const I18N_OUT = { ...i18n, t: i18n.tOut, tn: i18n.tnOut, tc: i18n.tcOut };

export const DIM_VERSION = 1;
export const DIM_CLAUSE = {
  overload: 'IEC 60364-4-43 433.1', thermal: 'IEC 60364-4-43 434.5.2', k: t('IEC 60364-4-43 Tablo 43A'),
  disc: t('IEC 60364-4-41 411 / Tablo 41.1'), vd: 'IEC 60364-5-52 525 / Ek G', vdTR: t('Elektrik İç Tesisleri Yönetmeliği (proje sınırları)'),
  pe: t('IEC 60364-5-54 Tablo 54.2 / 543.1.2'), peK: t('IEC 60364-5-54 Tablo A.54.2 / A.54.4'), n: 'IEC 60364-5-52 524.2', annexE: 'IEC 60364-5-52 Ek E',
  iz: 'IEC 60364-5-52 B.52.2–B.52.17', parallel: t('IEC 60364-5-52 523.7 (eşit paylaşım)'), i2: t('IEC 60898-1 8.6.1 / IEC 60947-2 Tablo 6 / IEC 60269-1 Tablo 2'),
};
export const CRITERIA = { c1: t('Aşırı yük'), c2: t('Kısa devre ısıl (I²t)'), c3: t('Otomatik kesme'), c4: t('Gerilim düşümü') };
export const NORM_PROFILES = { 'TR-ETTY': t('TR — İç Tesisler Yönetmeliği sınırları (pano alanları)'), IEC: t('IEC 60364-5-52 Ek G (toplam)') };
/** IEC 60364-5-52 Ek G (bilgi): toplam gerilim düşümü sınırları [%] — A: kamu AG beslemesi, B: özel trafo */
export const ANNEX_G = { sayac: { aydinlatma: 3, other: 5 }, trafo: { aydinlatma: 6, other: 8 } };

/** Ayar varsayılanları (değiştirilebilir proje ayarı; standart değeri değildir) */
export const DIM_DEFAULTS = Object.freeze({
  scope: 'all', panel: '', normProfile: 'TR-ETTY', onlyIncrease: true, maxParallel: 4, parMinS: 50, maxSingleS: 240,
  peMode: 'equal', peSeparate: false, allowReducedN: false, annexE: '2009', sizeDevice: false, maxIter: 8, loopC: 1.2,
  i2tFallback: false, finalLimit: '2017', findings: true, report: false, engine: false, selectivity: true,
});
const num = (v, d = null) => (v === '' || v == null || !isFinite(+v) ? d : +v);
const pos = (v) => (num(v) > 0 ? +v : null);
const clampInt = (v, lo, hi, d) => { const x = Math.round(num(v, d)); return Math.min(hi, Math.max(lo, x)); };

/** Ayarları doğrular / tamamlar (girdi değişmez) */
export function normalizeDimSettings(raw) {
  const o = raw && typeof raw === 'object' ? raw : {};
  const D = DIM_DEFAULTS;
  const sec = (v, d) => (SECTIONS.includes(+v) ? +v : d);
  return {
    scope: ['all', 'panel', 'subtree'].includes(o.scope) ? o.scope : D.scope,
    panel: String(o.panel ?? '').trim(),
    normProfile: NORM_PROFILES[o.normProfile] ? o.normProfile : D.normProfile,
    onlyIncrease: o.onlyIncrease !== false,
    maxParallel: clampInt(o.maxParallel, 1, 8, D.maxParallel),
    parMinS: sec(o.parMinS, D.parMinS),
    maxSingleS: sec(o.maxSingleS, D.maxSingleS),
    peMode: ['equal', 'table', 'keep'].includes(o.peMode) ? o.peMode : D.peMode,
    peSeparate: !!o.peSeparate,
    allowReducedN: !!o.allowReducedN,
    annexE: o.annexE === '2024' ? '2024' : '2009',
    sizeDevice: !!o.sizeDevice,
    maxIter: clampInt(o.maxIter, 1, 30, D.maxIter),
    loopC: num(o.loopC) > 0.5 && num(o.loopC) < 2 ? +o.loopC : D.loopC,
    i2tFallback: !!o.i2tFallback,
    finalLimit: o.finalLimit === '2005' ? '2005' : '2017',
    findings: o.findings !== false,
    report: !!o.report,
    engine: !!o.engine,
    selectivity: o.selectivity !== false,
  };
}
/** Kalıcı biçim (varsayılanla aynıysa undefined) */
export function serializeDimSettings(st) {
  const s = normalizeDimSettings(st);
  return Object.keys(s).some((k) => s[k] !== DIM_DEFAULTS[k]) ? s : undefined;
}

// ---------------------------------------------------------------- yardımcılar
export const stdCeil = (S) => SECTIONS.find((x) => x >= S - 1e-9) ?? null;
const nextRating = (I) => RATINGS.find((r) => r >= I - 1e-9) ?? null;
const nf = (v, d = 2) => (v == null || v === '' || !isFinite(+v) ? '—' : localeNum(+v, numLocale(), d));
const sec = (S) => nf(S, 1);
/** Bulgu iletisinde öne çıkarılacak (eksik veri / açmama / denetlenemedi) satır: dizinini c.hot'a da yaz (dilden bağımsız seçim) */
const hot = (c, line) => { (c.hot ||= []).push(c.lines.length); c.lines.push(line); };
const tS = (t) => (t == null ? '—' : !isFinite(t) ? i18n.t('∞ (açmıyor)') : `${nf(t, t < 0.1 ? 4 : 3)} s`);

/** IEC 60364-5-54 Tablo 54.2: aynı malzemede en küçük PE kesiti [mm²] */
export function peTable(S) {
  const s = +S;
  if (!(s > 0)) return null;
  if (s <= 16 + 1e-9) return s;
  if (s <= 35 + 1e-9) return 16;
  return stdCeil(s / 2) ?? s / 2;
}
/** Adyabatik PE kesiti (543.1.2): S = √(I²t) / k [mm²] */
export const peAdiabatic = (i2t, k) => (i2t > 0 && k > 0 ? Math.sqrt(i2t) / k : null);

/** Kablo adı (NYM/NYY/N2X… kalıbı; başka bir ad kullanıcınındır, korunur) */
export function cableLabel(old, three, { S, n = 1, Spe = S, SN = S }) {
  const s = String(old || '').trim();
  if (s && !/^(NYM|NYY|H05|H07|N2X|NA2X|NAY)/i.test(s)) { const w = withSection(stripParallel(s), { S, Spe, ...(three ? { SN } : {}) }); return w ? `${w}${n > 1 ? t(' ({n} paralel)', { n }) : ''}` : s; }
  if (s && !/^(NYM|NYY|H05|H07|N2X|NA2X|NAY)/i.test(s)) return s;
  const base = s.split(' ')[0] || (three ? 'NYY' : 'NYM');
  const f = (v) => String(v).replace('.', ',');
  let core;
  const p = three && SN === S ? parseCableText(s) : null, four = p && !p.single && p.cores + p.extras.length === 4; // nötrsüz motor hattı (4x4) 5 damara çevrilmez
  if (four) core = Spe === S ? `4x${f(S)}` : `3x${f(S)}+${f(Spe)}`;
  else if (three) core = SN === S && Spe === S ? `5x${f(S)}` : SN === S ? `4x${f(S)}+${f(Spe)}` : `3x${f(S)}+${f(SN)}+${f(Spe)}`;
  else core = Spe === S ? `3x${f(S)}` : `2x${f(S)}+${f(Spe)}`;
  return `${base} ${core}${n > 1 ? t(' ({n} paralel)', { n }) : ''}`;
}

// ---------------------------------------------------------------- koruma cihazı
/** Seçicilik için satır cihazı: kendi TCC / katalog kaydı yoksa pano cetvelinin cihazı (Ii girilmemişse kabul aralığıyla) */
export function selDeviceOf(row, o = {}) {
  const d = deviceOf(row, o), I = pos(o.In) ?? pos(row?.InUsed) ?? pos(row?.In);
  return d?.id?.startsWith('dim-tm-') && !rowIi({ ...row, InUsed: I }) ? tccFromLegacy(rowDeviceSel({ ...row, InUsed: I })) : d;
}
export { iaFor, kValues, deviceOf, modelOf, letThrough, loopImpedance, conventionalI2 };

// ---------------------------------------------------------------- akım taşıma kapasitesi
/** n paralel kablonun Iz'si (gruplamada her paralel kablo ayrı devre) */
export function izOf(pn, row, S, n = 1, loaded = 3, user = row) {
  if (row.busway) { const q = panelBusIz(row.busway); return { manual: true, busway: true, ins: '', method: '', Iz0: q.In, IzTot: q.Iz, kt: q.k, kg: 1, bw: q, izMiss: q.miss, izUnk: q.miss.length > 0 }; } // panel.js ampCheck ile aynı: Iz = In·kT·kH·kM
  const ins = row.ins || insulationOf(row.cable);
  const method = row.method || pn.method || 'C';
  const kgBuried = row.kgBuried || pn.kgBuried, n0 = Math.max(1, Math.round(num(user?.n, 1)));
  const o = { ins, method, loaded, ambient: pn.ambient, ground: row.groundTemp ?? pn.groundTemp, group: groupWith(row.group || pn.group, n), groupMode: pn.groupMode, kgBuried, kgOld: kgStale(user, kgBuried, n) || (n > n0 && !kgStale(user, kgBuried, Infinity)) /* girilen kg şimdiki paralel sayısı içindir */, ksoil: row.ksoil || pn.ksoil };
  const uIz = pos(user?.Iz), badN = wrongCount(user?.n) ? ['n'] : []; // kesirli ya da eksi sayıyla bulunan Iz yargı için kullanılmaz (PANO ile aynı)
  if ((row.mat || 'Cu') !== 'Cu' || uIz || !hasTable(ins)) return { manual: true, ins, method, Iz0: uIz, IzTot: uIz, izMiss: badN, izUnk: badN.length > 0, why: (row.mat || 'Cu') !== 'Cu' ? t('Al iletken') : !hasTable(ins) ? t('60 °C kauçuk yalıtım') : t('Iz elle girilmiş') };
  const r = izCorrected(S, o);
  if (!r) return { manual: false, ins, method, Iz0: null, IzTot: null, why: +S > 0 ? t('{method} yönteminde {S} mm² için tablo değeri yok', { method, S }) : t('kesit girilmemiş') };
  return { manual: false, ins, method, Iz0: r.Iz, kt: r.kt, kg: r.kg, ksoil: r.ksoil, kgMissing: !!r.kgMissing, kgOut: !!r.kgOut, izMiss: [...r.izMiss, ...badN], izUnk: r.izUnk || badN.length > 0, group: o.group, IzC: r.IzC, IzTot: r.IzC * n };
}

/**
 * Satırın Iz'si; tali pano beslemesinde iki ucun ortam koşullarından elverişsizi (panel.js sameFeederIz ile aynı kural): kablo sıcak ya da
 * kalabalık uçta da aynı akımı taşır. Bir ucun düzeltme girdisi eksikse sonuç yalnız üst sınırdır; bir ucun tablo değeri yoksa Iz bilinmiyor.
 * Üst uç üst panonun, alt uç kendi panosunun (ya da beslemeye yazılmış) düzeltmeleriyle hesaplanır (satırda PANO'nun seçtiği küçük Iz′'li ucunkiler yazılıdır, okunmaz).
 */
function rowIz(X, S, n) {
  const T = X.target, a = izOf(X.pn, X.child ? { ...X.row, method: T.method, ksoil: null, kgBuried: null, group: null, groundTemp: null } : { ...X.row, ksoil: T.ksoil } /* satırda hesapta kullanılan kρ yazılıdır */, S, n, X.loaded, X.user);
  if (!X.child || a.busway || a.IzTot == null) return a;
  const b = izOf(X.child, T, S, n, X.loaded, X.user);
  if (b.IzTot == null) return b;
  if (b.manual !== a.manual) return a;
  const [m, o] = b.IzTot < a.IzTot ? [b, a] : [a, b];
  return o.izUnk && !m.izUnk ? { ...m, kgMissing: o.kgMissing, kgOut: o.kgOut, izMiss: o.izMiss, izUnk: true } : m;
}

// ---------------------------------------------------------------- tek satır
/**
 * Satır bağlamı (adaydan bağımsız değerler).
 * @param {object} a {pn, res, row, target, sc, st, sys, opts; own: {S, n, kgFor} özgün kablo — çalışma kopyasında kesit ve sayı değişmiş olabilir}
 */
function rowContext({ pn, res, row, target, own = null, scBus, st, sys, opts, list, childSys = null }) {
  const three = row.phase === '3F';
  const U0 = pos(pn.U1) ?? 230;
  const U = three ? (pos(pn.U) ?? 400) : U0;
  // Aşırı yük akımı PANO ile aynı temeldedir: anma gerilimindeki talep akımı (IEC 60364-4-43 433.1'deki Ib tasarım akımıdır); başka panonun yükünü de taşıyan
  // işletme modunda o modun giriş akımı (panel.js netLoad → row.Imax). Yük akışı aynı yükü düşen gerilimde biraz büyük bulur: yazılır, ama Ib yerine geçmez.
  const ibLf = typeof opts.ib === 'function' ? pos(opts.ib(pn, row)) : null;
  const lfOnly = ibLf != null && !!row.missing?.includes('cos') && !!vfdOfRow(row); // sürücülü yükte cos φ yerine giriş güç katsayısı: cetvel akımı yok
  const Ib = lfOnly ? ibLf : Math.max(num(row.I, 0), num(limitI(row, pos(row.IrUsed) ?? pos(row.InUsed)), 0)); // tali pano beslemesinde en yüklü faz
  const Ilow = row.missing?.includes('U') ? 0 : (num(row.Pel, 0) * 1000) / ((three ? Math.sqrt(3) : 1) * U * (cosGiven(row.cos) ? +row.cos : 1)); // eksik girdide bilinen yükün akımı: alt sınır
  const Ivd = lfOnly ? ibLf : row.loadMode ? Ib : num(row.I, Ilow); // %e dengeli yük akımıyla (panel.js ile aynı)
  const userIn = pos(target.In);
  // eksik güç ya da cos φ: Ib yalnız alt sınırdır, otomatik In seçilemez (panel.js missing)
  // yük akışı da aynı eksik girdiyi varsayılanla doldurur: Ib yine alt sınırdır (sürücülü yükte cos φ yerine giriş PF kullanılır)
  const miss = (row.missing || []).filter((k) => !['lim', 'x', 'Spe', 'IDN', 'bwX', 'bwR'].includes(k) && !(k === 'cos' && lfOnly));
  const zMiss = (row.missing || []).filter((k) => k === 'x' || k === 'Spe'); // empedans girdisi geçersiz: ölçüt 2–4 denetlenemez
  let In = row.virtual ? (pos(row.In) ?? pos(row.InUsed)) : (userIn ?? (num(target.In, 0) < 0 ? num(target.In) /* eksi anma akımı otomatik sayılmaz: PANO gibi In < Ib */ : miss.length ? null : nextRating(Ib)));
  let inChanged = false;
  // Aşırı yük, bütün spektrumun etkin faz akımıyla denetlenir: Irms = Ib·√(1 + THDi²), Ib temel bileşendir (cos φ kayma katsayısı; HARMONIKAG ile aynı kabul)
  const hT = row.spare || typeof opts.thd?.total !== 'function' ? null : opts.thd.total(pn, row); // HARMONIK satırı yoksa null
  const thdi = hT == null ? 0 : Math.max(pos(hT) ?? 0, pos(opts.thd(pn, row)) ?? 0, pos(target.thd3) ?? 0); // THDi hiçbir zaman THDi3'ten küçük değildir (elle girilen daha büyükse o)
  const F = rmsFactor(thdi), Irms = Ib * F;
  // HARMONIK satırı yokken elle girilen THDi3: cetvelin Ib'si temel bileşense etkin akım en az budur (2024: I3/I1, 2009: I3/Irms). Kablo Ek E ile ayrıca denetlenir; şalter bununla "uygun" denmeden önce sınanır
  const h3 = hT == null && !row.spare ? (pos(target.thd3) ?? 0) / 100 : 0, Ihand = Ib * handRms(100 * h3, st.annexE), Idev = Math.max(Irms, Ihand);
  // otomatik In (PANO: temel bileşenden) harmonikle yetmiyorsa "cihazı da boyutlandır" onu da yazar
  if (st.sizeDevice && In != null && In < Idev - 1e-9 && (userIn || (Idev > Ib && !row.virtual)) && nextRating(Idev)) { In = nextRating(Idev); inChanged = true; }
  const devRow = { ...row, InUsed: In, tcc: target.tcc ?? row.tcc, catalogId: target.catalogId ?? row.catalogId, i2t: inChanged || !userIn ? null : target.i2t ?? row.i2t /* değer eski cihazındır; In otomatikken cihaz belli değildir */, devKind: target.devKind ?? row.devKind, Ii: target.Ii ?? row.Ii };
  const dev = deviceOf(devRow, { catalog: opts.catalog, In });
  const model = modelOf(dev);
  const i2 = conventionalI2(model), Ir = overloadSet(dev); // ayarlı şalterde (IEC 60947-2) aşırı yük sınırı Ir'dir, In gövde anma akımı olarak kalır (PANO ile aynı)
  const mat = row.mat || target.mat || 'Cu';
  const ins = row.ins || insulationOf(row.cable);
  // kısa devre değerleri
  const busId = `P:${pn.name}`;
  const B = scBus?.get(busId) || null;
  // kaynak verisi yoksa ağ hesabı kaynak empedansını 0 alır: en büyük akım olarak kullanılmaz
  const noSrc = noSourceData(B);
  const scIk = (q) => (B && !noSrc && pos(B[q]) ? +B[q] : null);
  // ağ hesabı ile pano değeri birlikte varsa elverişsiz olan: en büyük akımda büyüğü, döngüde büyük empedans
  const IkmaxStart = Math.max(scIk('Ik3max') ?? 0, scIk('Ik1max') ?? 0, scIk('Ik2max') ?? 0, pos(res.Ik) ?? 0, pos(panelIk(res.ik3UpOld ? { ...pn, Ik3: '' } : pn, res.ZeIk ?? res.Ze)) ?? 0) || null; // ik3UpOld: üst panodan alınan eski değer kullanılmaz
  const IkLowStart = IkmaxStart ? null : pos(panelIkLow(pn, res.ZeIk ?? res.Ze)); // yalnız Ze: alt sınır, uygunluk kanıtı değil
  // girilen Ze geçersizse (0, eksi) PANO gibi denetlenmez; ağ değeri sessizce yerine konmaz
  const Zpan = pos(res.Ze), noZ = Zpan == null && (noSrc || !!res.zeBad), Znet = pos(B?.Ik1min) && !noZ ? (CMIN * U0) / B.Ik1min : null;
  const Zb = Math.max(Znet ?? 0, Zpan ?? 0) || null;
  const Ik1minBus = Zb ? (CMIN * U0) / Zb : null;
  const ikFrom = noZ ? t('kaynak / trafo verisi ya da geçerli pano Ze girilmedi') : B && !noSrc && !(res.zeFrom === 'elle' && Zpan > (Znet ?? 0)) ? t('kısa devre hesabı (işletme modları zarfı)') : Zpan ? t('pano Ze') : 'yok';
  const zeNote = Znet && (!noSrc || Znet > Zpan) && res.zeFrom === 'elle' && Zpan && Math.abs(Znet - Zpan) > 0.05 * Zb
    ? t('{pano}: kısa devre hesabından Zb = {a} Ω, panoya girilen Ze = {b} Ω uyuşmuyor — otomatik kesmede büyük olan {c} Ω kullanıldı', { pano: pn.name, a: nf(Znet, 4), b: nf(Zpan, 4), c: nf(Zb, 4) }) : null;
  // kesme süresi
  const final = isFinalCircuit(row, In, { finalLimit: st.finalLimit });
  const tA = disconnectTime(sys.sys, U0, { final, itSeparate: !!pn.itSeparate });
  const Ia = tripIa(model, tA.t); // pano cetveliyle aynı kural
  // KAK
  // TT'de devre KAK'ı yoksa pano ana KAK'ı da kesmeyi sağlar (411.5.3)
  const rcd = (row.virtual ? null : rcdOf(target)) ?? (sys.sys === 'TT' && pos(pn.mainRcd) ? { IdN: +pn.mainRcd, main: true } : null);
  // harmonik (3F4T)
  const thdHand = pos(target.thd3), thd3 = thdHand ?? (typeof opts.thd === 'function' ? pos(opts.thd(pn, row)) : null) ?? 0;
  const harmMiss = !row.spare && !thdHand ? opts.thd?.missing?.(pn, row, !three) || [] : []; // HARMONIK'te eksik satır; tek fazlı devrede yalnız adı bu devreyi gösteren
  // Ek E yüzdesi: 2009'da 3. harmoniğin (etkin) faz akımına, AMD1:2024'te temel bileşene oranı (HARMONIK penceresiyle aynı). HARMONIK'in THDi3n'i I1'in
  // yüzdesidir, 2009 için çevrilir; elle girilen THDi3 seçilen tablonun kendi yüzdesidir. f: Irms / I1
  const annexOf = (h3, thd = thdi, hand = false) => (three ? annexLoad(Ib, h3, { thd, hand, edition: st.annexE }) : null);
  const annex = annexOf(thd3, thdi, !!thdHand);
  // HARMONIK'te hiçbir devreye bağlanamayan satırlar: bu devrenin olabilirler; Ö1 en kötüsüyle de sağlanıyorsa etkisizdir
  const harmFree = !row.spare && !thdHand ? (opts.thd?.unassigned || []).filter((x) => x.THDi3n > 0 || x.THDi > 0) : [];
  const thdFree = harmFree.length ? Math.max(thd3, ...harmFree.map((x) => x.THDi3n || 0)) : 0;
  const freeLoads = harmFree.map((x) => { const T = Math.max(thdi, x.THDi || 0, x.THDi3n || 0), h = Math.max(thd3, x.THDi3n || 0); return { thd: T, thd3: h, Irms: Ib * rmsFactor(T), annex: annexOf(h, T) }; });
  // tali pano beslemesi: kendi HARMONIK satırı yoksa alt devrelerin bilinen harmoniği toplanmış olabilir (en kötü durum)
  const alt = row.virtual && hT == null && !thdHand ? opts.thd?.child?.(pn, row) : null;
  if (alt) freeLoads.push({ thd: alt.THDi, thd3: alt.THDi3n, Irms: Ib * rmsFactor(alt.THDi), annex: annexOf(alt.THDi3n, alt.THDi), alt: true });
  if (Ihand > Irms) freeLoads.push({ thd3: 100 * h3, Irms: Ihand, annex: null, hand: true });
  // gerilim düşümü sınırları
  let lim = num(row.lim), limT = num(row.limT);
  if (st.normProfile === 'IEC') {
    const sup = res.supply || pn.supply;
    const G = ANNEX_G[sup === 'sayac' ? 'sayac' : 'trafo'];
    lim = null; limT = row.kind === 'aydinlatma' ? G.aydinlatma : G.other;
  }
  // Σ%e tabanı: devrenin bağlı olduğu faz (dengesiz yük + nötr); üç fazlı devrede en yüklü faz — panel.js row.cumMax ile aynı
  const cumBase = Math.max(num(res.cumFeed, 0), num(res.cumPh?.[row.phase] ?? res.cumFeedMax, 0));
  const { k, kpe, peBasis } = kValues({ mat, ins, S: num(row.S, 0), peSeparate: st.peSeparate });
  const pen = penCheck({ ...target, S: row.S, mat, busway: row.busway, cable: target.cable ?? row.cable }, row.virtual ? childSys ?? sys.sys : sys.sys, row.virtual ? sys.sys : undefined);
  return {
    pen, // hattın PEN iletkeni (PANO ile ortak: protection.js penCheck); PEN taşımıyorsa null
    pn, res, row, target, user: own ? { ...target, n: own.n, kgFor: own.kgFor } : target, devRow, three, Ncur: (Math.min(neutralS({ ...target, S: row.S, cable: target.cable ?? row.cable }) ?? 0, num(row.S, 0))) * Math.max(1, Math.round(num(target.n, 1))), PEcur: Math.min(pos(target.Spe) ?? num(row.S, 0), num(row.S, 0)) * Math.max(1, Math.round(num(target.n, 1))), loaded: three ? 3 : 2, U, U0, Ib, thdi, F, Irms, Ivd, ibLf, ibFrom: lfOnly ? t('yük akışı') : row.loadMode ? t('işletme modu: {mode}', { mode: row.loadMode }) : t('pano cetveli'), ibSrc: lfOnly ? 'lf' : row.loadMode ? 'mode' : 'panel', In, Iset: In == null ? null : Ir ?? In, setN: Ir ? 'Ir' : 'In', inChanged, userIn, dev, model, i2,
    mat, ins, k, kpe, peBasis, L: row.busway && !feederBuswayZ(row) ? 0 : Math.max(0, num(row.L, 0)), noL: !(num(row.L, 0) > 0) && !row.spare, miss, zMiss, noU0: !lvVolt(pn.U1), noCurve: row.curve !== undefined && !MCB_CURVES.includes(row.curve) && !isMccbRow(devRow), iiAssumed: isMccbRow(devRow) && !devRow.tcc && /^dim-tm-/.test(dev?.id || '') && !given(devRow.Ii) ? 10 * In : dev && assumedIi(dev)?.[1] === 10 ? 10 * dev.device.In : null, noDev: !!dev && !model?.ok, noIi: isMccbRow(devRow) && !devRow.tcc && given(devRow.Ii) && rowIi(devRow) == null, noIdn: row.loopMiss === 'IDN' || (row.missing || []).includes('IDN'), spare: !!row.spare, cumUnk: res.cumUnk || null, zeNote, scMissing: B && scIk('Ik1min') != null ? B.missing || [] : [], metalLoop: (!!B && (Znet ?? 0) > 1.05 * (Zpan ?? 0)) /* girilen (ölçülen) Ze geçerliyken kaynak döngüsü sayılmaz; PANO ile aynı %5 */ || !!res.zeMetal || num(res.Ze, 0) < num(pn.Ra, 0), cos: num(row.cos, 1) || 1, x: num(row.x ?? pn.x, 0.08),
    loopC: Math.max(st.loopC, ins === 'XLPE' ? hotFactor(ins) : 0), IkmaxStart, IkLowStart, Ik1minBus, Zb, ikFrom, sys, final, tA, Ia, rcd, thd3, harmMiss, harmFree, thdFree, freeLoads, annex, lim, limT, cumBase, st, list, child: row.virtual ? list?.find((p) => p.name === String(row.no).replace(/^→/, '')) || null : null,
    srcMiss: B?.srcMiss || [], zeMetal: !!res.zeMetal, redN: reducedNeutral(pn, new Map((list || []).map((p) => [p.name, p]))),
    IkCalm: pos(res.Ik) && pos(res.Ik) < (IkmaxStart || 0) * (1 - 1e-9) ? pos(res.Ik) : null, // motorlar çalışmazken panodaki en büyük Ik: gecikmeli açmada enerjisi daha büyük olabilir
    ZeIT: pos(pn.Ze) ?? (res.zeDerived ? pos(res.Ze) : null), // PANO ile aynı: girilmemişse IT bölümü içinde üst panodan / kaynaktan türetilen döngü
    altAny: !!opts.alts?.get(pn.name)?.length, altMiss: altUnproven(opts.alts?.get(pn.name), B?.srcOk, sys.sys, B?.srcWhy), // PANO 'SRC' ile aynı kural
    bwLoop: feederBuswayZ(row, { loop: true }), // bara kanalı: kesit değil, tipin R′ / X′ / Icw değerleri
    ltStart: (IkmaxStart || IkLowStart) && model?.ok ? { ...letThrough(model, devRow, IkmaxStart || IkLowStart, { fallback: st.i2tFallback, Un: pos(pn.U), Icn: icnOf(pn, row) }), Ik: IkmaxStart || IkLowStart } : null,
    IefStart: Math.max(scIk('Ik1max') ?? 0, Ik1minBus ?? 0) || null, // devre başındaki toprak arızası akımı: PE'den geçen
  };
}

/** Aday için Ik1 min (devre sonu) */
function ik1End(X, S, n, Spe) {
  if (!X.Zb) return null;
  const { Rc, Xc, Zc } = loopImpedance({ L: X.L, S, Spe, n, mat: X.mat, loopC: X.loopC, x: X.x, bw: X.bwLoop });
  return { Ik: (CMIN * X.U0) / (X.Zb + Zc), Zs: X.Zb + Zc, Rc, Xc, Zc };
}

/** PE kesiti (mod ve aday faz kesitine göre); PEN taşıyan hatta en az 543.4.1 kesiti */
const peFor = (X, S, n) => (X.pen ? Math.min(S, Math.max(X.pen.Smin, peOf(X, S, n))) : peOf(X, S, n));
function peOf(X, S, n) {
  const st = X.st;
  if (st.peMode === 'equal') return S;
  if (st.peMode === 'keep' && pos(X.target.Spe)) return Math.min(+X.target.Spe, S);
  const tab = peTable(S);
  const lt = X.ltStart;
  const ad = lt?.i2t ? peAdiabatic(lt.i2t, X.kpe) / n : 0;
  return Math.min(S, stdCeil(Math.max(tab, ad || 0, st.onlyIncrease ? X.PEcur / n : 0)) ?? S); // yalnız büyüt: koruma iletkeni de küçültülmez
}
/** N kesiti (524.2) */
function nFor(X, S, n = 1) {
  if (!X.three) return S;
  const lim = X.mat === 'Al' ? 25 : 16;
  if (!X.st.allowReducedN || S <= lim + 1e-9 || X.thd3 > 15 + 1e-9 || X.thdFree > 15 + 1e-9 || X.harmMiss.length) return S;
  const N = Math.min(S, stdCeil(Math.max(lim, S / 2)) ?? S);
  return X.st.onlyIncrease && N * n < X.Ncur - 1e-9 ? S : N; // yalnız büyüt: kablodaki nötr de küçültülmez
}
/** Harmonikli devrede denetlenen akımın adı ve PANO'dan farkı */
const ibName = (X) => (X.F > 1 ? 'Irms' : 'Ib');
const harmText = (X) => t('HARMONIK: THDi = %{thd}, Irms = Ib·√(1 + THDi²) = {Ib} × {F} = {Irms} A; PANO yalnız temel bileşeni (Ib = {Ib} A) denetler', { thd: nf(X.thdi, 1), Ib: nf(X.Ib, 1), F: nf(X.F, 3), Irms: nf(X.Irms, 1) }) + (X.ibSrc === 'lf' || X.cos < 1 ? t('; cos φ temel bileşenin değeri sayılır: toplam güç katsayısı girildiyse harmonik akım iki kez sayılmıştır (güvenli taraf)') : '');
const missLine = (X) => (X.miss.includes('net') ? netUnkText(X.row.netUnk, t) : t('Girdi eksik ({list}) — kontrol edilemedi', { list: X.miss.map((k) => ({ P: 'P', cos: 'cos φ', load: t('tali pano yükü'), U: 'U' }[k] || k)).join(', ') }));
const worst = (arr) => (arr.includes('bad') ? 'bad' : arr.includes('unchecked') ? 'unchecked' : arr.includes('ok') ? 'ok' : 'na');

/** Kesit aramasında ölçüt 2: yargı I²t kabulüyle verilmez, ama kullanıcı kabulü açtıysa kesit yine onunla büyütülür (est) */
const c2Pass = (c2) => c2.status !== 'bad' && !c2.est;
/** Adayı dört ölçütle değerlendirir */
export function evaluateCandidate(X, S, n = 1, { Spe = null, SN = null, pen = null } = {}) {
  const pe = Spe ?? peFor(X, S, n), nn = SN ?? nFor(X, S, n);
  const out = { S, n, Spe: pe, SN: nn };
  // ---- ölçüt 1
  const iz = rowIz(X, S, n);
  const c1 = { key: 'c1', lines: [], status: 'ok', Iz: iz.IzTot, iz };
  if (iz.IzTot == null) { c1.status = 'unchecked'; c1.noIz = true; c1.lines.push(iz.busway ? t('Bara kanalı tipi eksik (In, R′20)') : t('Iz bulunamadı: {why} — Iz elle girilmeli', { why: iz.why })); }
  else {
    const IzTxt = iz.busway ? `${iz.bw.k === 1 ? '' : `${nf(iz.Iz0, 1)} × ${nf(iz.bw.kT, 3)} × ${nf(iz.bw.kH, 3)} × ${nf(iz.bw.kM, 3)} = `}${nf(iz.IzTot, 1)} A (${t('bara kanalı')}${iz.bw.k === 1 ? ', In' : ''})` : iz.manual ? t('{Iz0} A (elle girilen toplam)', { Iz0: nf(iz.Iz0, 1) }) : `${n > 1 ? `${n} × ` : ''}${nf(iz.Iz0, 1)} × ${nf(iz.kt, 2)} × ${nf(iz.kg, 2)}${iz.ksoil && iz.ksoil !== 1 ? ` × ${nf(iz.ksoil, 2)}` : ''} = ${nf(iz.IzTot, 1)} A`;
    const okA = X.In != null && X.Irms <= X.Iset + 1e-9, N = X.setN, Is = X.Iset == null ? '?' : X.setN === 'Ir' ? nf(X.Iset, 1) : X.In;
    // Ek E: harmonik nötr akımı kablonun gerçek kapasitesini düşürür; In ve 1,45 koşulu da bu kapasiteyle (faz akımı cinsinden) denetlenir
    const kH = X.annex && !X.annex.outOfTable ? Math.min(1, X.Irms / X.annex.Isize) : 1, red = kH < 1 - 1e-9;
    const IzH = red ? iz.IzTot * kH : iz.IzTot, IzN = red ? 'Iz,h' : 'Iz';
    if (red) c1.IzH = IzH;
    const okB = X.In != null && X.Iset <= IzH + 1e-9;
    c1.lines.push(`${ibName(X)} = ${nf(X.Irms, 1)} A ${okA ? '≤' : '>'} ${N} = ${Is} A${N === 'Ir' ? ` (In = ${X.In} A)` : ''} ${red ? '; ' : okB ? '≤ ' : '> '}Iz = ${iz.busway ? 'In·kT·kH·kM' : 'n·Iz0·kθ·kg'}${iz.ksoil && iz.ksoil !== 1 ? '·kρ' : ''} = ${IzTxt}${!iz.manual && n > 1 ? t(' (gruplama {group} devre)', { group: iz.group }) : ''}`);
    if (X.F > 1) hot(c1, harmText(X));
    if (red && N === 'Ir') c1.lines.push(`Iz,h = ${nf(kH, 3)} × ${nf(iz.IzTot, 1)} = ${nf(IzH, 1)} A ${okB ? '≥' : '<'} Ir = ${Is} A`);
    else if (red) c1.lines.push(t('Ek E ile düzeltilmiş kapasite Iz,h = {k} × {Iz} = {IzH} A {v} In = {In} A', { k: nf(kH, 3), Iz: nf(iz.IzTot, 1), IzH: nf(IzH, 1), v: okB ? '≥' : '<', In: X.In ?? '?' }));
    c1.lines.push(X.ibSrc === 'lf' ? t('Ib: yük akışından (sürücünün giriş güç katsayısıyla)') : X.ibSrc === 'mode' ? t('Ib: "{mode}" işletme modundaki giriş akımı (PANO ile aynı)', { mode: X.row.loadMode }) : t('Ib: anma gerilimindeki talep akımı (PANO ile aynı)'));
    const ibLf = X.ibLf == null ? null : X.ibLf * X.F, lfOver = okA && ibLf > X.Iset + 1e-9, lfTrip = lfOver && ibLf > 1.05 * X.Iset; // 1,05·In: en düşük geleneksel açmama akımı (IEC 60947-2; IEC 60898-1'de 1,13·In)
    c1.lfTrip = lfTrip;
    if (lfTrip && N === 'Ir') hot(c1, t('Yük akışında {I} A > 1,05·Ir = {lim} A: hat sonunda düşen gerilimle akım, şalterin geleneksel açmama akımını aşıyor (IEC 60947-2) — kontrol edilemedi', { I: nf(ibLf, 1), lim: nf(1.05 * X.Iset, 1) }));
    else if (lfOver) hot(c1, lfTrip ? t('Yük akışında {I} A > 1,05·In: hat sonunda düşen gerilimle akım, sınır olarak alınan en düşük geleneksel açmama akımını aşıyor (IEC 60947-2: 1,05·In; IEC 60898-1: 1,13·In) — kontrol edilemedi', { I: nf(ibLf, 1) }) : t('Yük akışında (düşen gerilimle) {I} A; en düşük geleneksel açmama akımı 1,05·In = {In} A aşılmıyor', { I: nf(ibLf, 1), In: nf(1.05 * X.Iset, 1) }));
    c1.deviceBad = !okA;
    let okC = true, aM = false;
    if (X.i2?.I2 != null) {
      okC = X.i2.I2 <= 1.45 * IzH * (1 + 1e-9);
      c1.lines.push(`${X.i2.text} = ${nf(X.i2.I2, 1)} A ${okC ? '≤' : '>'} 1,45·${IzN} = ${nf(1.45 * IzH, 1)} A (${X.i2.basis})`);
    } else if (X.i2?.basis === 'aM' && X.row.kind !== 'motor') { okC = false; c1.lines.push(X.i2.text); }
    else if (X.i2?.basis === 'aM') { aM = true; hot(c1, `${X.i2.text} — ${t('aşırı yük korumasını veren ikinci cihaz (termik röle) kontrol edilemedi')}`); }
    let okD = true;
    if (X.annex) {
      if (X.annex.outOfTable) { c1.lines.push(t('Ek E: I3n/I1 = %{x} tablo dışı — elle değerlendirin', { x: nf(X.annex.x, 1) })); c1.status = 'unchecked'; }
      else {
        okD = X.annex.Isize <= iz.IzTot + 1e-9;
        if (X.annex.other > 0) c1.lines.push(t('Ek E ({edition}): THDi3 = %{thd3}, √((faz akımı {Ibase} A / k = {k})² + (öbür harmonikler {I} A)²) = {Isize} A {v2} Iz = {IzTot} A (IN = 3·I3 = {IN} A)', { edition: X.annex.edition, thd3: nf(X.annex.x, 1), Ibase: nf(X.annex.Ibase, 1), k: nf(X.annex.k, 2), I: nf(X.annex.other, 1), Isize: nf(X.annex.Isize, 1), v2: okD ? '≤' : '>', IzTot: nf(iz.IzTot, 1), IN: nf(X.annex.IN, 1) }));
        else c1.lines.push(t('Ek E ({edition}): THDi3 = %{thd3}, esas {v1} akımı {Ibase} A / k = {k} = {Isize} A {v2} Iz = {IzTot} A (IN = 3·I3 = {IN} A)', { edition: X.annex.edition, thd3: nf(X.annex.x, 1), v1: X.annex.basis === 'phase' ? t('faz') : t('nötr'), Ibase: nf(X.annex.Ibase, 1), k: nf(X.annex.k, 2), Isize: nf(X.annex.Isize, 1), v2: okD ? '≤' : '>', IzTot: nf(iz.IzTot, 1), IN: nf(X.annex.IN, 1) }));
      }
    }
    if (X.In == null && X.miss.length) c1.status = 'unchecked';
    else if (!(okB && okC && okD)) c1.status = 'bad';
    else if (!okA) c1.status = 'bad';
    else if (iz.kgMissing || iz.kgOut) { c1.status = 'unchecked'; hot(c1, iz.kgMissing ? t('Gömülü gruplama katsayısı (B.52.18/19) girilmedi: kg = 1 ile Iz yalnız üst sınırdır — kontrol edilemedi') : t('Demetteki devre sayısı B.52.17 tablosunun dışında (> 20): Iz yalnız üst sınırdır — kontrol edilemedi')); }
    else if (iz.izMiss?.length) { c1.status = 'unchecked'; hot(c1, t('Iz′ düzeltme girdisi eksik ya da geçersiz: {list} — kontrol edilemedi', { list: izMissText(iz.izMiss) })); }
    else if (X.miss.length || lfTrip || aM) c1.status = 'unchecked';
    if (X.miss.length) hot(c1, missLine(X));
    if (X.harmMiss.length) {
      if (c1.status === 'ok') c1.status = 'unchecked';
      hot(c1, t('HARMONIK penceresinde eksik satır var ({list}): harmonik yük tam bilinmiyor, Iz yalnız üst sınırdır — kontrol edilemedi', { list: X.harmMiss.join(', ') }));
    }
    if (c1.status === 'ok') {
      const kotu = X.freeLoads.find((x) => {
        const a = x.annex, Izh = a?.outOfTable ? 0 : iz.IzTot * (a ? Math.min(1, x.Irms / a.Isize) : 1);
        return x.Irms > X.Iset + 1e-9 || x.Irms > Izh + 1e-9 || X.Iset > Izh + 1e-9 || (X.i2?.I2 != null && X.i2.I2 > 1.45 * Izh * (1 + 1e-9));
      });
      if (kotu) {
        c1.status = 'unchecked';
        if (kotu.hand) hot(c1, t('THDi3 = %{thd3} ile etkin akım {I} A, {v} = {In} A değerini aşabilir — kontrol edilemedi. HARMONIK penceresine devrenin satırını ya da daha büyük bir şalter girin', { thd3: nf(kotu.thd3, 1), I: nf(kotu.Irms, 1), v: X.setN, In: nf(X.Iset, 1) }));
        else if (kotu.alt) hot(c1, t('Alt panodaki devrelerin harmoniği bu beslemede toplanırsa (THDi = %{thd}, THDi3 = %{thd3}) Ö1 sağlanmaz — kontrol edilemedi. Beslemeye kendi HARMONIK satırını girin (ör. {example})', { thd: nf(kotu.thd, 1), thd3: nf(kotu.thd3, 1), example: `${X.pn.name}/${X.row.no}` }));
        else hot(c1, t('HARMONIK satırı hiçbir devreye bağlanamadı ({list}); bu devreye aitse THDi = %{thd}, THDi3 = %{thd3} ile Ö1 sağlanmaz — kontrol edilemedi. Satırın adını "pano/devre no" biçiminde yazın (ör. {example})', { list: X.harmFree.map((x) => x.label).join(', '), thd: nf(kotu.thd, 1), thd3: nf(kotu.thd3, 1), example: `${X.pn.name}/${X.row.no}` }));
      }
    }
    c1.cableOk = okB && okC && okD;
  }
  // ---- ölçüt 2
  const c2 = { key: 'c2', lines: [], status: 'na', checks: [] };
  const kS2 = (X.k * S * n) ** 2, kpe2 = (X.kpe * pe * n) ** 2, W = withstandLimits({ k: X.k, kpe: X.kpe, S, Spe: pe, SN: nn, n });
  const bw = X.bwLoop ? X.row.busway : null, icw2 = bw && buswayWithstand(bw), lim2 = bw ? icw2 : W.lim, limOk = bw ? icw2 : W.limOk, ltO = { Un: pos(X.pn.U), Icn: icnOf(X.pn, X.row) };
  const ef = X.IefStart && X.model?.ok ? letThrough(X.model, X.devRow, X.IefStart, ltO) : null, vo = { limOk, ph: bw ? null : W.ph, ef };
  const end = ik1End(X, S, n, pe);
  const pts = [];
  if (X.IkmaxStart) pts.push([t('Ik maks (devre başı)'), X.IkmaxStart, 'start']);
  else if (X.IkLowStart) pts.push([t('Ik alt sınırı U0/Ze (devre başı)'), X.IkLowStart, 'start']);
  if (X.IkCalm && withstandVerdict(letThrough(X.model, X.devRow, X.IkCalm, ltO), lim2, true, vo) === 'bad') pts.push([t('Ik maks, motorsuz (devre başı)'), X.IkCalm, 'calm']);
  if (end?.Ik) pts.push([t('Ik1 min (devre sonu)'), end.Ik, 'end']);
  if (!pts.length) { c2.status = 'unchecked'; hot(c2, t('Kısa devre akımı yok (kısa devre hesabı ya da pano Ze / Ik3 girilmeli)')); }
  for (const [lbl, Ik, where] of pts) {
    const lt = where === 'start' && X.ltStart ? X.ltStart : { ...letThrough(X.model, X.devRow, Ik, { fallback: X.st.i2tFallback, ...ltO }), Ik };
    let s = withstandVerdict(lt?.basis === undefined ? null : lt, lim2, where === 'calm' || (where === 'start' && !!X.IkmaxStart), where === 'end' ? { limOk } : vo), why = s === 'unchecked' && lt?.basis !== undefined ? withstandWhy(lt, lim2, { limOk, n }) : null; // PANO ile ortak yargı (withstand.js); aşağısı yalnız yazı
    if (!lt || lt.basis === undefined) { hot(c2, t('{lbl}: koruyucu modeli yok', { lbl })); }
    else if (lt.basis === 'açmıyor') { hot(c2, t('{lbl} = {v1} kA: koruyucu açmıyor{v2}', { lbl, v1: nf(Ik / 1000, 3), v2: where === 'end' ? t(' (ölçüt 3)') : '' })); }
    else if (!lt.adiabatic) { c2.lines.push(t('{lbl} = {v1} kA: t = {v2} > 5 s — adyabatik bağıntı geçerli değil (aşırı yük koşulu, ölçüt 1)', { lbl, v1: nf(Ik / 1000, 3), v2: tS(lt.t) })); }
    else if (bw && icw2 == null) { hot(c2, t('Tipte Icw yok — ısıl kısa devre dayanımı kontrol edilemedi')); }
    // ani açmada akım sınırlamasız üst sınır (gg.js i2tBound) dayanımın altında: dayanım kanıtlıdır
    else if (why && why !== 'I2T' && why !== 'ICW') { hot(c2, `${lbl} = ${nf(Ik / 1000, 3)} kA: ${wstWhyText(why, t)} — ${t('kontrol edilemedi')}`); }
    else if (s === 'ok' && lt.bound <= limOk * (1 + 1e-9)) {
      const cls = lt.boundBy === 'sınıf3', tb = nf(lt.tb, 1);
      if (lt.boundBy === 'zarf') c2.lines.push(`${lbl} = ${nf(Ik / 1000, 3)} kA: I²t ≤ ${nf(lt.bound, 0)} A²s (2,55·In, IEC 60898-1 8.6.1) ≤ ${nf(limOk, 0)} A²s`); else
      c2.lines.push(`${lbl} = ${nf(Ik / 1000, 3)} kA, t < ${tb} s: I²t ≤ ${cls ? `${nf(lt.bound, 0)} A²s (${t('EN 60898-1 enerji sınıfı 3')})` : `2·Ik²·${tb} = ${nf(lt.bound, 0)} A²s`} ≤ ${bw ? 'Icw²·tcw' : kpe2 < kS2 ? 'kPE²·SPE²' : 'k²·S²'} = ${nf(limOk, 0)} A²s`);
    }
    else if (bw && lt.i2t == null) { hot(c2, t('{lbl} = {v1} kA: açma {v2} < 0,1 s — geçirilen enerji (I²t) verisi yok; bara kanalının Icw²·tcw = {icw} A²s değeri üretici verisiyle doğrulanmalı', { lbl, v1: nf(Ik / 1000, 3), v2: tS(lt.t), icw: nf(icw2, 0) })); }
    else if (bw) { c2.lines.push(`${lbl} = ${nf(Ik / 1000, 3)} kA, t = ${tS(lt.t)}: I²t = ${nf(lt.i2t, 0)} A²s ${s === 'ok' ? '≤' : '>'} Icw²·tcw = ${nf(icw2, 0)} A²s`); }
    else if (lt.i2t == null) { hot(c2, t('{lbl} = {v1} kA: açma {v2} < 0,1 s — geçirilen enerji (I²t) verisi yok; k²S² = {kS2} A²s üretici verisiyle doğrulanmalı (kaba tahmin Ik²·t = {estimate} A²s)', { lbl, v1: nf(Ik / 1000, 3), v2: tS(lt.t), kS2: nf(kS2, 0), estimate: nf(lt.estimate, 0) })); }
    else {
      const okP = lt.i2t <= kS2 * (1 + 1e-9), okE = lt.i2t <= kpe2 * (1 + 1e-9);
      const how = lt.basis === 'süre' ? `Ik²·t = ${nf(Ik, 0)}² × ${nf(lt.t, 3)}` : lt.basis === 'veri' ? t('cihaz verisi (letThrough)') : lt.basis === 'elle' ? t('elle girilen I²t') : t('kabul Ik²·{t}', { t: nf(Math.max(lt.t, 0.01), 3) });
      if (lt.basis === 'kabul') { c2.est ||= lt.i2t > lim2 * (1 + 1e-9); hot(c2, t('I²t kabulü kanıt değildir: üretici verisi olmadan kontrol edilemedi')); }
      c2.lines.push(`${lbl} = ${nf(Ik / 1000, 3)} kA, t = ${tS(lt.t)}: I²t = ${how} = ${nf(lt.i2t, 0)} A²s ${okP ? '≤' : '>'} k²·(n·S)² = ${X.k}² × ${n > 1 ? `(${n}×${sec(S)})` : sec(S)}² = ${nf(kS2, 0)} A²s; Smin = √(I²t)/k = ${nf(Math.sqrt(lt.i2t) / X.k / n, 2)} mm²`);
      if (pe !== S || X.kpe !== X.k) c2.lines.push(`  PE: I²t ${okE ? '≤' : '>'} kPE²·(n·SPE)² = ${X.kpe}² × ${n > 1 ? `(${n}×${sec(pe)})` : sec(pe)}² = ${nf(kpe2, 0)} A²s (${X.peBasis})`);
    }
    if (where === 'start' && !X.IkmaxStart && s !== 'bad' && s !== 'unchecked') { s = 'unchecked'; hot(c2, t('En büyük kısa devre akımı bilinmiyor (yalnız Ze girilmiş): panoda Ik3 ya da kaynak / trafo verileri girilmeli')); }
    else if (where === 'start' && X.srcMiss.length && s === 'ok') { s = 'unchecked'; hot(c2, srcMissText(X.srcMiss, i18n.t)); }
    c2.checks.push({ where, Ik, lt, status: s });
  }
  if (pts.length) c2.status = worst(c2.checks.map((c) => c.status));
  if (pts.length && !X.IkmaxStart && !X.IkLowStart && c2.status !== 'bad') { c2.status = 'unchecked'; hot(c2, t('Kısa devre akımı yok (kısa devre hesabı ya da pano Ze / Ik3 girilmeli)')); }
  // uç noktalar yetmez: arıza hattın her yerinde olabilir (PANO ile ortak: withstand.js wholeRange)
  if (pts.length && X.model?.ok && lim2 != null && c2.status !== 'bad' && c2.status !== 'na') {
    const q = wholeRange(X.model, X.devRow, { Ik: X.IkCalm ?? X.IkmaxStart, top: X.IkmaxStart, Ze: X.sys.sys === 'IT' ? X.ZeIT : X.Zb, Ra: pos(X.pn.Ra), tt: X.sys.sys === 'TT', metal: X.zeMetal, it: X.sys.sys === 'IT' ? (X.pn.itNeutral ? 0.5 : 0.866) : 0, alt: X.altMiss.length > 0, alts: X.altAny, redN: X.redN, U0: X.U0, S, Spe: bw ? undefined : pe, SN: nn, n, mat: X.mat, L: X.L, loopC: X.loopC, x: X.x, bw: X.bwLoop, ...ltO, lim: lim2, limOk });
    const v = q.Ik ? `Ik = ${nf(q.Ik / 1000, 3)} kA${q.lt?.i2t > 0 ? `, I²t = ${nf(q.lt.i2t, 0)} A²s` : ''}: ` : '';
    if (q.status === 'bad') { c2.status = 'bad'; hot(c2, `${v}I²t > ${bw ? 'Icw²·tcw' : 'k²·S²'} = ${nf(lim2, 0)} A²s (${t('hat boyunca bir toprak arızasında')})`); }
    else if (q.ok) { if (c2.status === 'ok') { c2.range = [q.lo, q.hi]; c2.lines.push(t('Hat boyunca olabilecek bütün arıza akımlarında ({a}…{b} kA) kanıtlı', { a: nf(q.lo / 1000, 3), b: nf(q.hi / 1000, 3) })); } }
    else if (c2.status === 'ok') { c2.status = 'unchecked'; hot(c2, `${v}${wstWhyText(q.why, t)} — ${t('kontrol edilemedi')}`); }
  }
  if (c2.status === 'unchecked' && !bw && X.model?.ok && c2.checks.some((c) => c.status === 'unchecked' && ['I2T', 'CLS', 'CLSICN'].includes(withstandWhy(c.lt, lim2, { limOk, n })))) c2.lines.push(t('Şalterin enerji sınıfı ve üreticinin I²t değeri PANO penceresinde girilir'));
  if (X.noCurve && /^dim-mcb-/.test(X.dev?.id || '') && c2.status !== 'na') { c2.status = 'unchecked'; hot(c2, wstWhyText('DEV', t)); }
  if (X.noL && c2.status !== 'bad') { c2.status = 'unchecked'; hot(c2, t('Hat boyu girilmedi: devre sonu kontrol edilemedi')); }
  // ---- ölçüt 3
  const c3 = { key: 'c3', lines: [], status: 'unchecked', Ik1: end?.Ik ?? null, Zs: end?.Zs ?? null, t: null };
  const sys = X.sys.sys;
  c3.lines.push(i18n.t('Sistem {sys}{v1}; {text} ({clause})', { sys, v1: X.sys.assumed ? i18n.t(' (kabul)') : '', text: X.tA.text, clause: X.tA.clause }));
  if (sys === 'IT') {
    const Ze = X.ZeIT;
    if (Ze == null) hot(c3, t('IT ikinci arıza: pano Ze (açık iletken bölümler arası döngü) girilmemiş — kontrol edilemedi'));
    else {
      const Zs = Ze + loopImpedance({ L: X.L, S, Spe: pe, n, mat: X.mat, loopC: X.loopC, x: X.x, bw: X.bwLoop }).Zc;
      const Ux = X.pn.itNeutral ? X.U0 : X.U0 * Math.sqrt(3);
      const ok = X.Ia != null && isFinite(X.Ia) && 2 * X.Ia * Zs <= Ux + 1e-9;
      c3.status = ok ? 'ok' : 'bad';
      c3.Zs = Zs;
      c3.lines.push(t('IT ikinci arıza ({itSecond}): 2·Ia·Zs = 2 × {Ia} × {Zs} = {v1} V {v2} {v3} = {Ux} V', { itSecond: PROT_CLAUSE.itSecond, Ia: nf(X.Ia, 0), Zs: nf(Zs, 4), v1: nf(2 * (X.Ia || 0) * Zs, 0), v2: ok ? '≤' : '>', v3: X.pn.itNeutral ? 'U0' : 'U', Ux: nf(Ux, 0) }));
    }
  } else if (sys === 'TT' && X.rcd) {
    const Ra = pos(X.pn.Ra);
    if (Ra == null) hot(c3, t('TT, KAK {IdN} mA: RA girilmemiş — RA·IΔn ≤ 50 V kontrol edilemedi ({ttRcd})', { IdN: X.rcd.IdN, ttRcd: PROT_CLAUSE.ttRcd }));
    else { const v = (Ra * X.rcd.IdN) / 1000; c3.status = v <= 50 + 1e-9 ? 'ok' : 'bad'; c3.viaRcd = true; c3.lines.push(`TT, KAK: RA·IΔn = ${nf(Ra)} × ${nf(X.rcd.IdN / 1000, 3)} = ${nf(v, 1)} V ${v <= 50 + 1e-9 ? '≤' : '>'} 50 V (${PROT_CLAUSE.ttRcd})`); }
  } else if (!end) {
    hot(c3, t('Ik1 min yok ({v1}) — kontrol edilemedi', { v1: X.ikFrom === 'yok' ? t('kısa devre hesabı ya da pano Ze gerekli') : X.ikFrom }));
  } else {
    const t = X.model?.ok ? X.model.tmax(end.Ik) : Infinity;
    c3.t = t;
    const okO = X.Ia != null && isFinite(X.Ia) && end.Ik >= X.Ia * (1 - 1e-9) && (X.model?.model === 'MCB-60898' || t <= X.tA.t + 1e-9);
    if (X.bwLoop) c3.lines.push(`Ik1 min = cmin·U0/(Zb + Z) = ${nf(CMIN, 2)} × ${nf(X.U0, 0)} / (${nf(X.Zb, 4)} + ${nf(end.Zc, 4)}) = ${nf(end.Ik, 0)} A; Z = √(R² + X²), R = ${nf(end.Rc, 4)} Ω, X = ${nf(end.Xc, 4)} Ω (${i18n.t('bara kanalı')})`);
    else c3.lines.push(`Ik1 min = cmin·U0/(Zb + Zkablo) = ${nf(CMIN, 2)} × ${nf(X.U0, 0)} / (${nf(X.Zb, 4)} + ${nf(end.Zc, 4)}) = ${nf(end.Ik, 0)} A; Zkablo = √(R² + X²), R = ${nf(X.loopC, 2)}·L/(k·n)·(1/S + 1/SPE) = ${nf(end.Rc, 4)} Ω, X = 2·x·L/n = ${nf(end.Xc, 4)} Ω`);
    const mcb = X.model?.model === 'MCB-60898';
    c3.lines.push(i18n.t('Ia({t} s) = {v1}{v2}: Ik1 min {v3} Ia{v4} ({v5}); eşdeğeri Zs·Ia = {v6} V {v7} cmin·U0 = {v8} V', { t: nf(X.tA.t, 2), v1: X.Ia == null ? '—' : isFinite(X.Ia) ? `${nf(X.Ia, 0)} A` : '∞', v2: !mcb ? '' : typicalCurve(X.dev?.device?.curve) ? i18n.t(' ({curve} eğrisi: tipik üretici üst sınırı {m}·In, üretici verisiyle doğrulayın)', { curve: X.dev.device.curve, m: nf(MAGNETIC[X.dev.device.curve], 1) }) : i18n.t(' (MCB ani açma üst sınırı, IEC 60898-1)'), v3: okO ? '≥' : '<', v4: mcb ? '' : i18n.t(', açma süresi {v1} {v2} {t} s', { v1: tS(t), v2: t <= X.tA.t + 1e-9 ? '≤' : '>', t: nf(X.tA.t, 2) }), v5: sys === 'TT' ? PROT_CLAUSE.ttOcpd : PROT_CLAUSE.tnOcpd, v6: nf(end.Zs * (isFinite(X.Ia) ? X.Ia : 0), 0), v7: okO ? '≤' : '>', v8: nf(CMIN * X.U0, 0) }));
    if (okO && sys === 'TT' && X.metalLoop) { c3.status = 'unchecked'; hot(c3, i18n.t('TT: döngü empedansı kaynak verisinden türetildi, topraklayıcı dirençlerini içermez — Ze ölçülmeden kontrol edilemez')); }
    else if (okO && X.scMissing.length) { c3.status = 'unchecked'; hot(c3, i18n.t('Besleme kablosunun boyu / kesiti girilmemiş ({list}): Ik1 min olduğundan büyük — otomatik kesme kontrol edilemedi', { list: X.scMissing.join(', ') })); }
    else if (okO) c3.status = 'ok';
    else if (X.rcd && sys !== 'TN-C' && sys !== 'TT') {
      const v = end.Zs * X.rcd.IdN / 1000;
      const ok = v <= X.U0 + 1e-9;
      c3.status = ok ? 'ok' : 'bad'; c3.viaRcd = ok;
      if (ok && X.scMissing.length) { c3.status = 'unchecked'; hot(c3, i18n.t('Besleme kablosunun boyu / kesiti girilmemiş ({list}): Ik1 min olduğundan büyük — otomatik kesme kontrol edilemedi', { list: X.scMissing.join(', ') })); }
      c3.lines.push(i18n.t('KAK ile ({tnRcd}): Zs·IΔn = {Zs} × {v1} = {v2} V {v3} U0 = {U0} V', { tnRcd: PROT_CLAUSE.tnRcd, Zs: nf(end.Zs, 4), v1: nf(X.rcd.IdN / 1000, 3), v2: nf(v, 2), v3: ok ? '≤' : '>', U0: nf(X.U0, 0) }));
    } else if (sys === 'TT') {
      c3.status = 'bad';
      hot(c3, i18n.t('TT: KAK yok ve aşırı akım cihazıyla kesme sağlanmıyor (411.5.4) — KAK ekleyin'));
    } else c3.status = 'bad';
    if (c3.status === 'bad' && !(sys === 'TT' && X.metalLoop) && isFinite(X.Ia) && X.Ia > 0 && end.Zs * X.Ia <= X.U0 + 1e-9) c3.lines.push(i18n.t('Sınıra yakın: cmin olmadan Zs·Ia = {v1} V ≤ U0 = {u0} V — PANO yöntemi (cmin\'siz) otomatik kesmeyi "uygun" gösterir', { v1: nf(end.Zs * X.Ia, 1), u0: nf(X.U0, 0) }));
  }
  if (X.noL && c3.status === 'ok' && !(sys === 'TT' && X.rcd)) { c3.status = 'unchecked'; hot(c3, t('Hat boyu girilmedi: otomatik kesme kontrol edilemedi')); }
  if (X.In == null && X.miss.length && !(sys === 'TT' && X.rcd)) { c3.status = 'unchecked'; hot(c3, missLine(X)); }
  if (c3.status === 'ok' && !(sys === 'TT' && X.rcd) && (X.noU0 || (X.noCurve && !c3.viaRcd))) { c3.status = 'unchecked'; hot(c3, X.noU0 ? t('pano gerilimi geçersiz') : t('Açma eğrisi girilmedi: otomatik kesme kontrol edilemedi')); }
  if (X.noDev && !c3.viaRcd && !(sys === 'TT' && X.rcd)) { c3.status = 'unchecked'; hot(c3, t('Otomatik kesme kontrol edilemedi: {list}', { list: loopMissText('DEV', t) })); }
  if (X.iiAssumed && !(sys === 'TT' && X.rcd)) c3.lines.push(t('Kompakt şalterin Ii ayarı girilmedi: 10·In = {ii} A kabul edildi', { ii: nf(X.iiAssumed, 0) }));
  if (X.noIi && !c3.viaRcd && !(sys === 'TT' && X.rcd)) { c3.status = 'unchecked'; hot(c3, t('Kompakt şalterin Ii ayarı anma akımından küçük: A olarak girilmeli (kat değil)')); }
  if (X.noIdn && c3.status !== 'bad' && (sys === 'TT' || c3.viaRcd)) { c3.status = 'unchecked'; hot(c3, t('KAK IΔn (mA) girilmedi ya da geçersiz')); }
  const byRcd = c3.viaRcd || (X.rcd && end && (sys === 'TN-S' || sys === 'TN-C-S') && (end.Zs * X.rcd.IdN) / 1000 <= X.U0 + 1e-9);
  if (c3.status === 'ok' && !byRcd && X.altMiss.length) { c3.status = 'unchecked'; hot(c3, t('Otomatik kesme kontrol edilemedi: {list}', { list: loopMissText('SRC', t, X.altMiss) })); }
  // ---- ölçüt 4
  const c4 = { key: 'c4', lines: [], status: 'ok' };
  // bara kanalı: pano satırındaki R, X (R′20·L, X′·L; dağılmış yük payı dahil)
  const vd = voltageDrop({ phase: X.three ? 3 : 1, U: X.U, I: X.Ivd, cosphi: X.cos, ...(X.bwLoop && num(X.row.R) > 0 ? { L: 1, S: 1, k: 1 / X.row.R, x: num(X.row.X, 0) * 1000 } : { L: X.L, S, mat: X.mat, x: X.x, parallel: n }) });
  const alt = X.miss.length > 0 && !(X.lim > 0 && vd.pct > X.lim + 1e-9), low = alt && !X.row.virtual; // eksik yüklü devrede bilinen kısım Σ%e'ye katılmaz (PANO ile aynı)
  c4.pct = alt && !X.miss.includes('net') ? 0 : vd.pct; c4.cum = X.cumBase + (low ? 0 : vd.pct);
  // tali pano beslemesi: sınır en yüklü fazda da aranır (dengesiz yük + nötr akımı; PANO PNL.FEEDVD ile aynı)
  const phI = X.row.virtual ? X.row.phI : null, ph = phI ? phaseDrops({ ...phI, R: vd.R, X: vd.X, U0: X.U / Math.sqrt(3) }) : [], pctMax = Math.max(vd.pct, ...ph), wp = pctMax > vd.pct + 5e-4 ? `L${ph.indexOf(pctMax) + 1}` : '';
  const cumMax = Math.max(phI ? num(X.res.cumFeed, 0) + vd.pct : c4.cum, ...ph.map((v, i) => num(X.res.cumPh?.[`L${i + 1}`], 0) + Math.max(0, v, X.row.loadMode ? vd.pct : 0))), faz = wp ? t(' (en yüklü fazda {v})', { v: wp }) : '';
  c4.cum = cumMax; if (wp) c4.pctMax = pctMax;
  const f3 = X.three ? '√3' : '2';
  c4.lines.push(`%e = 100·${f3}·I·(R·cosφ + X·sinφ)/U = 100 × ${f3} × ${nf(X.Ivd, 2)} × (${nf(vd.R, 4)} × ${nf(X.cos, 2)} + ${nf(vd.X, 4)} × ${nf(Math.sqrt(1 - X.cos * X.cos), 2)}) / ${nf(X.U, 0)} = %${nf(vd.pct, 2)}; ${X.row.busway ? t('bara kanalı') : `R = L/(k·n·S) = ${nf(X.L, 1)}/(${vd.k}×${n > 1 ? `${n}×` : ''}${sec(S)})`}`);
  const okL = X.lim == null || pctMax <= X.lim + 1e-9, okT = X.limT == null || cumMax <= X.limT + 1e-9;
  if (X.lim != null) c4.lines.push(t('Devre: %{pct} {v1} %{lim}', { pct: nf(pctMax, 2), v1: okL ? '≤' : '>', lim: nf(X.lim, 2) }) + faz);
  if (X.limT != null) c4.lines.push(i18n.t('Kaynaktan Σ%e = {base} + {pct} = %{cum} {op} %{limT} ({clause})', { base: nf(X.cumBase, 2), pct: nf(cumMax - X.cumBase, 2), cum: nf(cumMax, 2), op: okT ? '≤' : '>', limT: nf(X.limT, 2), clause: X.st.normProfile === 'IEC' ? DIM_CLAUSE.vd : DIM_CLAUSE.vdTR }));
  if (X.lim == null && X.limT == null) c4.status = 'na';
  else c4.status = okL && okT ? 'ok' : 'bad';
  if (c4.status === 'ok' && !X.spare && (X.noL || X.miss.length || (X.cumUnk && X.limT != null))) {
    c4.status = 'unchecked';
    hot(c4, X.noL ? t('Hat boyu girilmedi: gerilim düşümü kontrol edilemedi') : X.miss.length ? missLine(X) : X.cumUnk === 'load' ? t('Kaynaktan Σ%e kontrol edilemedi: panoda yükü eksik devre var') : feedMissText(X.cumUnk, t, X.res.cumNet));
  }
  // eksik girdi: "uygun" kontrol edilemedi olur (zor ölçütü ya da true: "uygun değil" de kanıtlı değildir); TT'de KAK ile kesme bunlara bağlı değildir
  const eks = (cs, line, zor) => { for (const c of cs) if ((c.status === 'ok' || ((zor === true || zor === c) && c.status !== 'na')) && !(c === c3 && sys === 'TT' && X.rcd)) { c.status = 'unchecked'; hot(c, line); } }, bwMiss = (k) => (X.row.missing || []).includes(k);
  if (bwMiss('bwX')) eks([c2, c3, c4], t('Bara kanalı tipinde X′ yok: empedans yalnız alt sınır — kontrol edilemedi'));
  if (bwMiss('bwR')) { if (c2.status !== 'na') c2.lines = []; eks([c2, c3, c4], t('Bara kanalı tipi eksik (In, R′20)'), c2); } // hesap atamadan önceki kabloyla yapılmaz (boy 0: yalnız alt sınır), dayanımı bilinmez
  if (X.row.inLow) eks([c2, c3], missLine(X));
  if (X.zMiss.length) eks([c2, c3, c4], t('Reaktans x′ ya da PE kesiti geçersiz — kontrol edilemedi'), true);
  // PEN iletkeninin en küçük kesiti (543.4.1): aday bunun altında olamaz
  if (X.pen && !X.row.busway) {
    const Sp = Math.min(S, pen ?? pe), ok = Sp >= X.pen.Smin - 1e-9, line = `PEN ${nf(Sp, 1)} mm² ${ok ? '≥' : '<'} ${X.pen.Smin} mm² ${X.pen.mat} (${PROT_CLAUSE.pen})`;
    if (ok) c2.lines.push(line); else { if (c2.status !== 'bad') { c2.status = 'bad'; c2.hot = []; } hot(c2, line); }
  }
  out.c1 = c1; out.c2 = c2; out.c3 = c3; out.c4 = c4;
  // kablo seçimini engelleyen durumlar (cihaz sorunu Ib > In kablo ile çözülmez)
  out.cableOk = (c1.status !== 'bad' || c1.cableOk === true) && c2Pass(c2) && c3.status !== 'bad' && c4.status !== 'bad';
  out.ok = c1.status !== 'bad' && out.cableOk;
  out.pickOk = out.cableOk && !c1.noIz; // tablo değeri olmayan kesit (ör. F'de 25 mm² altı) önerilmez
  return out;
}

/** Aday listesi (sıralı) */
export function candidateList(st, { minTot = 0 } = {}) {
  const out = [];
  for (let n = 1; n <= st.maxParallel; n++) {
    for (const S of SECTIONS) {
      if (n === 1 && st.maxParallel > 1 && S > st.maxSingleS + 1e-9) continue;
      if (n > 1 && S < st.parMinS - 1e-9) continue;
      if (S * n < minTot - 1e-9) continue;
      out.push({ S, n });
    }
  }
  return out;
}

/** Kesiti girilmemiş ve seçilmemiş satırın ölçütleri: kesite bağlı olan hiçbir sonuç yazılmaz (PANO ile aynı: kontrol edilemedi) */
function noSection(X, e) {
  const st = X.row.spare ? 'na' : 'unchecked', blank = (key, x = {}) => ({ key, lines: [t('kesit girilmemiş')], hot: [0], status: st, ...x });
  const over = !X.row.spare && X.In != null && e.c1.deviceBad; // Ib > In kesitten bağımsızdır
  const c1 = over ? blank('c1', { status: 'bad', deviceBad: true, lines: [`${ibName(X)} = ${nf(X.Irms, 1)} A > ${X.setN} = ${nf(X.Iset, 1)} A`, t('kesit girilmemiş')] }) : blank('c1');
  return { ...e, c1: { ...c1, Iz: null, iz: null }, c2: blank('c2', { checks: [] }), c3: X.sys.sys === 'TT' && X.rcd ? e.c3 : blank('c3', { Ik1: null, Zs: null, t: null }), c4: blank('c4', { pct: null, cum: null }) };
}

/**
 * Tek satırı boyutlandırır.
 * @returns {object} satır sonucu {pano, no, index, virtual, child, desc, Ib, In, device, sys, locked, mode, from, to, changed, criteria, governing, ok, notes}
 */
export function dimensionRow(args) {
  let X = rowContext(args);
  const { row, target, st } = X;
  const nCur = Math.max(1, Math.round(num(target.n, 1)));
  const Scur = num(row.S, num(target.S, 1.5)) || 1.5;
  const SpeCur = pos(target.Spe) ?? Scur;
  const from = { S: Scur, n: nCur, Spe: SpeCur, SN: neutralS({ ...target, S: Scur, cable: target.cable ?? row.cable }) };
  const notes = X.zeNote ? [X.zeNote] : [], kayit = X.devRow.tcc ? null : rowRecordState(X.devRow, args.opts?.catalog, X.In);
  if (kayit && kayit.state !== 'ok') notes.push(recordIssueText(kayit.state, kayit.id, t));
  // devreye uymayan ya da anma akımı kayıtta olmayan cihaz: ölçütler sağlansa da satır "uygun" değildir (yargı PANO'da: PNL.DEVFIT / PNL.DEVREC)
  const misfit = [misfitText(row.recMisfit, false, nf, t), misfitText(row.recMisfit, true, nf, t)].filter(Boolean), devUnk = misfit.length > 0 || kayit?.state === 'rating';
  notes.push(...misfit);
  const diff = args.opts?.differ?.get(`${X.pn.name}/${rowKey(row)}`) || null;
  if (diff) notes.push(powerMismatchText(diff));
  const locked = !!target.sizeLock;
  // girdinin eksikliği özgün kabloyla aranır: BOYUTLANDIR'ın kendi eklediği paralel kablo (kgN, > 20 devre) sonraki turda satırı "yalnız denetlendi" yapmaz
  const own = args.own || target, izProbe = rowIz(X, pos(own.S) ?? Scur, Math.max(1, Math.round(num(own.n, 1))));
  const noS = !izProbe.busway && pos(row.S) == null && pos(target.S) == null; // kesit girilmemiş: 1,5 mm² yalnız aramanın başlangıcıdır, yargı onunla verilmez
  // eksik yükle kesit seçilmez; hat boyu ya da gruplama katsayısı bilinmiyorken kesit küçültülmez
  const unkInput = X.miss.length > 0 || X.In < 0 || wrongCount(own.n) || (!st.onlyIncrease && (X.noL || X.zMiss.length > 0 || X.harmMiss.length > 0 || X.harmFree.length > 0 || !!izProbe.izUnk));
  const noIn = X.In == null && !X.miss.length && X.Ib > 0; // Ib'yi karşılayan anma akımı yok: Ö1 denetlenemez, yalnız Ö2–Ö4 ile kesit önerilmez
  const evalOnly = locked || izProbe.manual || args.checkOnly || unkInput || noIn;
  // yalnız denetlenen satırda büyütülmüş In projeye yazılmaz: yargı girilen In ile verilir
  if (evalOnly && X.inChanged) X = rowContext({ ...args, st: { ...st, sizeDevice: false } });
  if (unkInput && !args.checkOnly) notes.push(t('Eksik girdi nedeniyle kesit değiştirilmedi — yalnız denetlendi'));
  if (noIn) notes.push(t('Ib için uygun anma akımı yok; devreyi bölün'));
  if (izProbe.manual) notes.push(t('Iz tablosu kullanılmıyor ({why}) — yalnız denetlendi', { why: izProbe.why }));
  if (locked) notes.push(t('Kesit kilitli (kullanıcı) — yalnız denetlendi'));
  const stdCur = SECTIONS.includes(Scur);
  if (!stdCur) notes.push(t('Kesit {Scur} mm² standart dizide değil{v1}', { Scur, v1: evalOnly ? '' : t(' — standart kesite getirildi') }));
  const cur = evaluateCandidate(X, Scur, nCur, { Spe: Math.min(SpeCur, Scur), SN: from.SN, pen: X.pen?.S ?? null }); // kablodaki nötr: "İndirilmiş N" açık diye küçük sayılmaz
  let chosen = cur, mode = 'kept';
  let governing = null;
  if (!evalOnly && X.Ib > 0) {
    const full = candidateList(st);
    // belirleyici ölçüt: her ölçütün (kablo açısından) ilk sağlandığı aday sırası
    const first = { c1: -1, c2: -1, c3: -1, c4: -1 };
    const evals = [];
    let firstAll = -1;
    // kesitle tekdüze iyileşen ölçütler (ö3 otomatik kesme, ö4 gerilim düşümü): en büyük adayla (en çok paralel × en büyük
    // kesit) sağlanmıyorsa hiçbir adayla sağlanamaz → aramada beklenmez (ör. üst panoda Σ%e sınırı zaten aşılmış).
    // Yoklama yalnız ilk PROBE_AT aday sonuç vermezse yapılır (olağan durumda ek maliyet yok).
    const impossible = new Set();
    const PROBE_AT = 2;
    for (let i = 0; i < full.length; i++) {
      if (i === PROBE_AT && firstAll < 0) {
        const big = full[full.length - 1];
        const eb = evaluateCandidate(X, big.S, big.n);
        if (eb.c3.status === 'bad') impossible.add('c3');
        if (eb.c4.status === 'bad') impossible.add('c4');
      }
      const e = evaluateCandidate(X, full[i].S, full[i].n);
      evals.push(e);
      const pass = { c1: !e.c1.noIz && (e.c1.status !== 'bad' || e.c1.cableOk === true), c2: c2Pass(e.c2), c3: e.c3.status !== 'bad', c4: e.c4.status !== 'bad' };
      for (const k of Object.keys(first)) if (first[k] < 0 && pass[k]) first[k] = i;
      if (firstAll < 0 && e.pickOk) firstAll = i;
      if (firstAll >= 0 && Object.values(first).every((v) => v >= 0)) break;
      if (firstAll < 0 && impossible.size && Object.keys(first).every((k) => first[k] >= 0 || impossible.has(k))) break;
    }
    const m = Math.max(...Object.values(first));
    if (firstAll > 0 || (firstAll < 0 && m > 0)) governing = Object.keys(first).find((k) => first[k] === m) || null;
    else if (firstAll === 0 || m === 0) governing = 'min';
    if (st.onlyIncrease && (noS ? cur.pickOk : cur.cableOk) && stdCur) { chosen = cur; mode = 'kept'; }
    else {
      const minTot = Math.max(st.onlyIncrease ? Scur * nCur : 0, args.opts?.floor?.get(keyOf(X.pn.name, args.index)) ?? 0);
      let pick = null;
      for (let i = 0; i < evals.length && !pick; i++) if (evals[i].pickOk && evals[i].S * evals[i].n >= minTot - 1e-9) pick = evals[i];
      if (!pick && !impossible.size) {
        // erken durdurulan aramada kalan adaylar
        const rest = candidateList(st, { minTot }).filter((c) => !evals.some((e) => e.S === c.S && e.n === c.n));
        for (const c of rest) { const e = evaluateCandidate(X, c.S, c.n); if (e.pickOk) { pick = e; break; } }
      }
      if (pick) { chosen = pick; mode = pick.S === cur.S && pick.n === cur.n && pick.Spe === cur.Spe && pick.SN === cur.SN ? 'kept' : 'sized'; }
      else {
        // hiçbir adayla sağlanamayan ölçütler yok sayılarak (rapor edilir) diğerlerini sağlayan ilk aday
        const never = Object.keys(first).filter((k) => first[k] < 0);
        const passK = (e, k) => (k === 'c1' ? (!e.c1.noIz || e === cur) && (e.c1.status !== 'bad' || e.c1.cableOk === true) : k === 'c2' ? c2Pass(e.c2) : e[k].status !== 'bad');
        const okSome = (e) => Object.keys(first).every((k) => never.includes(k) || passK(e, k));
        let alt = null;
        const evalIdx = new Map(evals.map((x) => [`${x.S}|${x.n}`, x]));
        if (never.length < 4) {
          for (const c of candidateList(st, { minTot })) {
            const e = evalIdx.get(`${c.S}|${c.n}`) || evaluateCandidate(X, c.S, c.n);
            if (okSome(e)) { alt = e; break; }
          }
          // sağlanamayan bir ölçüt varken kablo küçültülmez (ö4'te düşüm daha da büyürdü): ya bugünkü kalır ya büyüğü seçilir
          if (alt && !noS && alt.S * alt.n < Scur * nCur - 1e-9) {
            alt = stdCur && okSome(cur) ? null : candidateList(st, { minTot: Scur * nCur }).map((c) => evaluateCandidate(X, c.S, c.n)).find(okSome) ?? null;
          }
        }
        const names = never.map((k) => t('ölçüt {v1} ({v2})', { v1: k.slice(1), v2: lowerFirst(CRITERIA[k]) })).join(', ');
        if (alt) { chosen = alt; mode = 'partial'; notes.push(t('{v1} hiçbir kesitle (en büyük kesit / paralel sayısı sınırında) sağlanamıyor — diğer ölçütleri sağlayan kesit seçildi; koruma cihazını, eğriyi, KAK\'ı ya da besleme empedansını gözden geçirin', { v1: names || t('Bazı ölçütler') })); }
        else { chosen = cur; mode = 'none'; notes.push(t('{v1} sağlayan kesit bulunamadı (en büyük kesit / paralel sayısı sınırında) — mevcut kesit korundu', { v1: names || t('Tüm ölçütleri') })); }
      }
    }
  }
  // cetvel / çizim farkı varken Ib > In kalıyorsa kesit yetersiz cihaza göre küçültülmez
  if (diff && chosen.c1.deviceBad && chosen.S * chosen.n < Scur * nCur - 1e-9) { chosen = cur; mode = 'kept'; }
  if (X.F > 1) notes.push(harmText(X));
  if (chosen.c1.deviceBad && X.setN === 'Ir' && X.Irms <= X.In + 1e-9) notes.push(X.F > 1 ? t('Irms = {Ib} A > Ir = {Ir} A — şalterin aşırı yük ayarını (Ir) yükseltin', { Ib: nf(X.Irms, 1), Ir: nf(X.Iset, 1) }) : t('Ib = {Ib} A > Ir = {Ir} A — şalterin aşırı yük ayarını (Ir) yükseltin', { Ib: nf(X.Ib, 1), Ir: nf(X.Iset, 1) }));
  else if (chosen.c1.deviceBad && X.In != null) { const a = { Ib: nf(X.Irms, 1), In: X.In, v1: st.sizeDevice ? '' : t(' (ayarlarda "cihazı da boyutlandır")') }; notes.push(X.F > 1 ? t('Irms = {Ib} A > In = {In} A — koruma cihazını büyütün{v1}', a) : t('Ib = {Ib} A > In = {In} A — koruma cihazını büyütün{v1}', a)); }
  if (chosen.c3.status === 'bad' && X.model?.model === 'MCB-60898' && X.row.curve && X.row.curve !== 'B') notes.push(t('Otomatik kesme için daha düşük ani açma eğrisi (ör. B) ya da KAK düşünün'));
  const unsized = noS && (evalOnly || mode === 'none' || !(X.Ib > 0)); // kesit seçilmedi: girilmemiş kalır
  if (unsized) chosen = noSection(X, chosen);
  if (noS) Object.assign(from, { S: null, Spe: pos(target.Spe), SN: pos(target.SN) });
  const to = unsized ? { ...from } : { S: chosen.S, n: chosen.n, Spe: chosen.Spe, SN: chosen.SN };
  const changed = to.S !== from.S || to.n !== from.n || to.SN !== from.SN || (to.Spe !== from.Spe && (pos(target.Spe) || to.Spe !== to.S));
  // PEN kesiti yazılı değilse (S_PE ve kablo adı boş) faz kesitiyle aynı sayılmaz: PANO ile aynı, kontrol edilemedi
  if (X.pen?.status === 'unchecked' && !unsized && to.Spe === to.S && !row.spare && chosen.c2.status !== 'bad') chosen = { ...chosen, c2: { ...chosen.c2, status: 'unchecked', lines: [...chosen.c2.lines, t('PEN kesiti girilmemiş — kontrol edilemedi')], hot: [...(chosen.c2.hot || []), chosen.c2.lines.length] } };
  const crit = { c1: chosen.c1, c2: chosen.c2, c3: chosen.c3, c4: chosen.c4 };
  const statuses = Object.values(crit).map((c) => c.status);
  return {
    pano: X.pn.name, no: rowKey(row), index: args.index, virtual: !!row.virtual, child: row.virtual ? String(row.no).replace(/^→/, '') : null,
    desc: row.desc || '', three: X.three, phase: row.phase, kind: row.kind, Ib: X.Ib, ibFrom: X.ibFrom, ibSrc: X.ibSrc, ibLf: X.ibLf, ...(row.loadMode ? { ibMode: row.loadMode } : {}), In: X.In, Iset: X.Iset, inChanged: X.inChanged && !evalOnly,
    device: X.dev ? deviceLabel(X.dev) : '—', deviceModel: X.model?.model || null, sys: X.sys, tA: X.tA, Ia: X.Ia, IkmaxStart: X.IkmaxStart, Ik1minBus: X.Ik1minBus, ikFrom: X.ikFrom, zeNote: X.zeNote,
    ...(X.row.busway ? { busway: true } : {}), k: X.k, kpe: X.kpe, ...(X.F > 1 ? { thdi: X.thdi, Irms: X.Irms } : {}), thd3: X.thd3, annex: X.annex, locked, evalOnly, mode, from, to, changed: changed && !evalOnly, cable: changed && !evalOnly ? cableLabel(target.cable ?? row.cable, X.three, to) : X.row.busway ? row.busway.name || row.busway.type || '' : (target.cable ?? row.cable),
    criteria: crit, governing, status: ['na', 'ok'].includes(worst(statuses)) ? (devUnk ? 'unchecked' : 'ok') : worst(statuses), ok: !statuses.includes('bad'), notes,
  };
}

// ---------------------------------------------------------------- proje
/** Pano listesini ağaç sırasıyla (üstten alta) döndürür */
export function treeOrder(list) {
  const names = new Set(list.map((p) => p.name));
  const out = [], seen = new Set();
  const visit = (p, d) => { if (seen.has(p.name) || d > 50) return; seen.add(p.name); out.push({ p, d }); for (const c of list.filter((x) => x !== p && x.parent === p.name)) visit(c, d + 1); };
  for (const r of list.filter((p) => !p.parent || !names.has(p.parent))) visit(r, 0);
  return out;
}
/** Kapsamdaki pano adları */
export function scopePanels(list, st) {
  const all = list.map((p) => p.name);
  if (st.scope === 'all' || !st.panel) return new Set(all);
  if (st.scope === 'panel') return new Set(all.includes(st.panel) ? [st.panel] : []);
  const out = new Set();
  const add = (n, d = 0) => { if (out.has(n) || d > 50) return; out.add(n); for (const p of list) if (p.parent === n) add(p.name, d + 1); };
  if (all.includes(st.panel)) add(st.panel);
  return out;
}
const exampleCircuit = (list) => { const p = list.find((x) => x.circuits?.length); return p ? `${p.name}/${p.circuits[0].no}` : 'ADP/1'; };
const scBusIndex = (sc) => { const m = new Map(); for (const b of sc?.buses || []) m.set(b.id, b); return m; };
const keyOf = (pano, index) => `${pano}\u0000${index}`;
/** Satırın hedef nesnesi (devre satırı ya da tali panonun besleme kaydı) */
function targetOf(list, pn, row, index) {
  if (!row.virtual) return pn.circuits[index];
  const child = list.find((p) => p.name === String(row.no).replace(/^→/, ''));
  if (!child) return null;
  child.feeder = child.feeder || {};
  return child.feeder;
}
/** ends: kablonun denetlendiği pano(lar) */
function applyTo(target, r, three, ends) {
  const n0 = Math.max(1, Math.round(num(target.n, 1)));
  if (r.to.n > n0) markKg(target, ends, n0); // elle girilen kg önceki sayı içindi
  if (+target.S !== r.to.S || neutralS(target) !== r.to.SN) forgetCable(target); // katalog kaydı eski kablonundur
  target.S = r.to.S;
  if (r.to.n > 1) target.n = r.to.n; else if (target.n != null) target.n = 1;
  if (r.to.Spe !== r.to.S || pos(target.Spe)) target.Spe = r.to.Spe;
  if (r.to.SN !== r.to.S || pos(target.SN)) target.SN = r.to.SN;
  target.cable = cableLabel(target.cable, three, r.to);
}

/**
 * Proje boyutlandırması (yinelemeli). Girdi değişmez; sonuç uygulanacak değişiklikleri taşır (applyDimension).
 * @param {{list, source}} project
 * @param {{settings?, net?, power?: powerMismatches(graf) (cetvel / çizim güç farkları), sc?: (project) => scAnalyze sonucu | null, ib?: (pn, row) => A, thd?: (pn, row) => %, catalog?: (id) => kayıt,
 *          checkOnly?: boolean}} opts ib.refresh?: (project) => ib — kesit değişince yük akışını çalışma kopyasıyla yeniler; yoksa verilen akım kalır
 * @returns {{settings, rows, changes, iterations, converged, selectivity, issues, work, counts}}
 */
export function dimensionProject(project, opts = {}) {
  const st = normalizeDimSettings(opts.settings);
  const source = project?.source ?? null;
  // cetvel ile çizimdeki güç farklıysa hesap büyük güçle yapılır (devre, besleme, ana şalter, Σ%e, üst panolar); P projeye yazılmaz
  const power = opts.power || [];
  const work = structuredClone(withLargerPower(Array.isArray(project?.list) ? project.list : [], power));
  const issues = [];
  const scope = scopePanels(work, st);
  const differ = new Map(); // "pano/devre" ya da "üst/→pano" → o satırın akımını etkileyen farklar
  for (const m of power) {
    const add = (k) => differ.set(k, [...(differ.get(k) || []), m]);
    add(m.ck);
    for (let p = work.find((x) => x.name === m.pano), g = 0; p?.parent && g < 50; g++) { add(`${p.parent}/→${p.name}`); p = work.find((x) => x.name === p.parent); }
  }
  if (power.length) { issues.push({ code: 'powerMismatch', severity: 'warn', text: powerMismatchText(power) }); opts = { ...opts, differ }; }
  const free = opts.thd?.unassigned || [];
  if (free.length) issues.push({ code: 'harmUnassigned', severity: 'unchecked', text: t('HARMONIK satırı hiçbir devreye bağlanamadı: {list} — satırın adını "pano/devre no" biçiminde yazın (ör. {example})', { list: free.map((x) => x.label).join(', '), example: exampleCircuit(work) }) });
  const sysOf = earthingResolver({ list: work }, opts.net ?? null);
  opts = { ...opts, alts: altSourceMap(work, opts.net ?? null) };
  const orig = new Map();
  for (const p of work) {
    (p.circuits || []).forEach((c, i) => orig.set(keyOf(p.name, i), { S: pos(c.S), n: Math.max(1, Math.round(num(c.n, 1))), Spe: pos(c.Spe) ?? pos(c.S), SN: neutralS(c), cable: c.cable, In: num(c.In, 0) }));
  }
  const origFeeder = new Map(work.map((p) => [p.name, { S: pos(p.feeder?.S), n: Math.max(1, Math.round(num(p.feeder?.n, 1))), Spe: pos(p.feeder?.Spe) ?? pos(p.feeder?.S), SN: neutralS(p.feeder), cable: p.feeder?.cable, In: num(p.feeder?.In, 0) }]));
  const ownOf = (c) => ({ S: c?.S, n: c?.n, kgFor: structuredClone(c?.kgFor) }), own = new Map(), ownFeeder = new Map(work.map((p) => [p.name, ownOf(p.feeder)])); // kg yargısı uygulanan sonuçla (applyDimension) aynı kabloya göre verilir
  for (const p of work) (p.circuits || []).forEach((c, i) => own.set(keyOf(p.name, i), ownOf(c)));
  let rows = [], iterations = 0, converged = false, res = null, sc = null;
  const refresh = typeof opts.ib?.refresh === 'function' ? opts.ib.refresh : null, floor = new Map(), ib0 = new Map(); // floor: küçültülünce yük akışı 1,05·In'i aşan satırın en küçük toplam kesiti; ib0: özgün kesitlerle yük akışı
  const fit0 = new Set(), feedKey = new Map(); // fit0: özgün şebekeyle bütün ölçütleri sağlayan kesiti olan satırlar; feedKey: tali pano → besleme satırı
  opts = { ...opts, floor };
  let stale = false; // önceki turda kesit değişti: ilk kablonun akımı artık geçerli değildir
  for (let it = 0; it <= st.maxIter; it++) {
    const last = it === st.maxIter ? new Map(rows.map((r) => [keyOf(r.pano, r.index), r])) : null; // kararlı hale gelmedi: seçilen kablolar değiştirilmeden bir kez daha denetlenir, yargı uygulanan kesitlerindir
    if (!last) iterations = it + 1;
    if (stale && refresh) { try { opts.ib = refresh({ list: work, source }); } catch (err) { opts.ib = null; issues.push({ code: 'lf', severity: 'warn', text: t('Yük akışı seçilen kesitlerle yenilenemedi: {message}', { message: err.message }) }); } }
    try { res = computeProject(work, source); } catch (err) { issues.push({ code: 'project', severity: 'error', text: t('Pano projesi hesaplanamadı: {message}', { message: err.message }) }); return finish(); }
    sc = null;
    if (typeof opts.sc === 'function') { try { sc = opts.sc({ list: work, source }) || null; } catch (err) { issues.push({ code: 'sc', severity: 'warn', text: t('Kısa devre hesabı alınamadı: {message} — pano Ze değerleri kullanıldı', { message: err.message }) }); } }
    const scBus = scBusIndex(sc);
    rows = [];
    let changes = 0;
    for (const { p } of treeOrder(work)) {
      if (!scope.has(p.name)) continue;
      const r = res.get(p.name);
      if (!r) continue;
      r.rows.forEach((row, index) => {
        const target = targetOf(work, p, row, index);
        if (!target) return;
        let out;
        try { out = dimensionRow({ pn: p, res: r, row, target, own: row.virtual ? ownFeeder.get(String(row.no).replace(/^→/, '')) : own.get(keyOf(p.name, index)), scBus, st, sys: sysOf(p.name), childSys: row.virtual ? sysOf(String(row.no).replace(/^→/, '')).sys : null, opts, index, checkOnly: !!opts.checkOnly || !!last, list: work }); }
        catch (err) { issues.push({ code: 'row', severity: 'error', text: `${p.name}/${rowKey(row)}: ${err.message}` }); return; }
        rows.push(out);
        const p0 = last?.get(keyOf(p.name, index));
        if (last) { if (p0) Object.assign(out, { to: p0.to, evalOnly: p0.evalOnly, mode: p0.mode, governing: p0.governing, cable: p0.cable, notes: [...new Set([...p0.notes, ...out.notes])] }); return; }
        const o0 = out.virtual ? origFeeder.get(out.child) : orig.get(keyOf(p.name, index)), k = keyOf(p.name, index), tot = out.to.S * out.to.n;
        if (!it) ib0.set(k, out.ibLf);
        const stuck = ['partial', 'none'].includes(out.mode);
        if (!it && !stuck) fit0.add(k);
        if (out.virtual) feedKey.set(out.child, [k, origFeeder.get(out.child), target]);
        // küçültme bir satırı çözümsüz bıraktıysa o satır ve üstündeki beslemeler özgün kesitinden küçük seçilmez
        if (stuck && !st.onlyIncrease && fit0.has(k)) {
          const geri = (key, o, S) => { const T = o?.S * o?.n; if (S < T - 1e-9 && !(floor.get(key) >= T)) { floor.set(key, T); changes++; } };
          geri(k, o0, tot);
          for (let q = p, g = 0; q && g < 50; g++) { const f = feedKey.get(q.name); if (f) geri(f[0], f[1], f[2].S * (f[2].n || 1)); q = work.find((x) => x.name === q.parent); }
        }
        // küçültme kendi yarattığı aşımla bitmez: daha büyük kesit denenir. Özgün kabloda da aşılıyorsa bu kablonun kesiti çözmez, aranmaz
        const I0 = ib0.get(k), lim = (1.05 * out.Iset) / (out.Irms > 0 ? out.Irms / out.Ib : 1) /* harmonikli devrede denetlenen akım Irms'tir */, T0 = o0?.S * o0?.n;
        if (refresh && !out.evalOnly && !out.changed /* akım bu kesitle bulundu */ && out.criteria.c1.lfTrip && tot < T0 - 1e-9 && I0 > 0 && I0 <= lim) {
          // düşüm kesitle ters orantılıdır: I(S) ≈ I0 + b·(1/S − 1/S0); sınırı sağlayan kesitin biraz altından başlanır (adım sayısı kesit sayısıyla artmaz)
          const y = 1 / T0 + ((lim - I0) / (out.ibLf - I0)) * (1 / tot - 1 / T0);
          floor.set(k, Math.min(T0, Math.max(tot * (1 + 1e-6), 0.9 / y))); changes++;
        }
        if (out.changed) { applyTo(target, out, out.three, [p, out.virtual ? work.find((x) => x.name === out.child) : null]); changes++; }
        if (out.inChanged) { target.In = out.In; changes++; }
      });
    }
    if (last) break;
    if (!changes) { converged = true; break; }
    stale = true;
  }
  if (!converged) issues.push({ code: 'notConverged', severity: 'warn', text: t('Boyutlandırma {maxIter} yinelemede kararlı hale gelmedi — sonuç son yinelemedir', { maxIter: st.maxIter }) });
  return finish();

  function finish() {
    for (const text of new Set(rows.map((r) => r.zeNote).filter(Boolean))) issues.push({ code: 'zeMismatch', severity: 'warn', text });
    for (const p of res ? work.filter((x) => scope.has(x.name)) : []) { // ana şalterin satırı yok: projede bir kez
      const q = mainRecordState(p, res.get(p.name)?.main, opts.catalog);
      if (q && q.state !== 'ok') issues.push({ code: 'record', severity: 'warn', text: recordIssueText(q.state, `${p.name} ${lowerFirst(t('Ana şalter'))} (${q.id})`, t) });
    }
    // özgün değerlere göre değişiklikler
    const changes = [];
    for (const r of rows) {
      const o = r.virtual ? origFeeder.get(r.child) : orig.get(keyOf(r.pano, r.index));
      if (!o) continue;
      r.from = { S: o.S, n: o.n, Spe: o.Spe, SN: o.SN };
      const t = r.to;
      const ch = !r.evalOnly && (t.S !== o.S || t.n !== o.n || t.Spe !== o.Spe || t.SN !== o.SN);
      const inNew = o.In > 0 ? r.In : r.virtual ? null : pos(work.find((p) => p.name === r.pano)?.circuits?.[r.index]?.In); // otomatik In'de yalnız harmonik nedeniyle yazılan değer
      r.inChanged = !r.evalOnly && inNew != null && inNew !== o.In; // son yinelemede cihaz artık değişmez: özgün değerle karşılaştırılır
      r.changed = ch || r.inChanged;
      if (!ch && !r.busway) r.cable = o.cable ?? r.cable;
      if (r.changed) changes.push({ pano: r.pano, no: r.no, index: r.index, virtual: r.virtual, child: r.child, from: { ...o }, to: { ...t }, cable: r.cable, In: r.inChanged ? r.In : null, governing: r.governing });
    }
    // yalnız denetim (kural paketi) seçicilik özetini kullanmaz
    const selectivity = st.selectivity && !opts.checkOnly && res ? selectivitySummary(work, res, sc, rows, opts) : [];
    const counts = { rows: rows.length, changed: changes.length, bad: rows.filter((r) => !r.ok).length, unchecked: rows.filter((r) => r.status === 'unchecked').length };
    return { settings: st, rows, changes, iterations, converged, selectivity, issues, work, counts, sc: sc?.buses?.some((b) => !noSourceData(b)) ? { from: 'sc' } : null };
  }
}

/** Bara akımları kaynak verisi olmadan mı bulundu (S"kQ / trafo girilmemiş ya da yalnız OG S"kQ var) */
function noSourceData(B) { return !!(B?.noSource || B?.mvOnly); }
/** Baradaki en büyük kısa devre akımı: ağ hesabı (kaynak verisi varsa) ile pano değerinin büyüğü */
const ikMaxOf = (B, r) => Math.max(...(noSourceData(B) ? [] : [pos(B?.Ik3max) ?? 0, pos(B?.Ik1max) ?? 0]), pos(r.Ik) ?? 0) || null; // toprak arızası akımı trafo yakınında üç fazlıdan büyük olabilir
/** Akımı hesaplanamayan ek kaynak varken baranın akımı yalnız alt sınırdır: ona kadar "tam" olan çift Ik bilinmiyormuş gibi yeniden değerlendirilir, nedeni yazılır */
function pairAt(up, down, upSel, downSel, Ikmax, Un, miss) {
  const at = (Ik) => sameVerdict(evaluatePair(up, down, { Ikmax: Ik, Un }), upSel, downSel, Ik), v = at(Ikmax);
  if (v.level !== 'tam' || !miss?.length) return v;
  const q = at(null);
  return q.level === 'tam' ? q : { ...q, text: `${q.text} — ${srcMissText(miss, t)}`, textOut: `${q.textOut} — ${srcMissText(miss, tOut)}` };
}
/** Pano cetvelinin yargısı (selectivity.js) daha temkinliyse o yazılır: aynı çift her pencerede aynı sonucu verir */
const OUT = { out: true }; // cihaz etiketi belge dilinde
const SEL_RANK = { yok: 0, 'kısmi?': 1, kısmi: 1, tam: 2 };
const pairVerdict = (e, g = worseGround(e)) => (g ? { level: g.level, Is: g.Is, text: groundText(g), textOut: groundText(g, { out: true }) } : { level: e.level, Is: e.Is, text: pairText(e), textOut: pairText(e, { out: true }), ...(e.confirm?.length ? { confirm: true } : {}) });
function sameVerdict(e, up, down, Ikmax) {
  const s = e.level === 'bilinmiyor' || worseGround(e) ? null : selectivity(up, down, Ikmax);
  return s && SEL_RANK[s.level] < SEL_RANK[e.level] ? { level: s.level === 'kısmi?' ? 'kısmi' : s.level, Is: s.Is, text: levelText(s), textOut: levelTextOut(s), ...(s.confirm?.length ? { confirm: true } : {}) } : pairVerdict(e);
}
/** Seçicilik özeti (TCC bantları, IEC 60898-1 / 60947-2 modelleri): ana şalter ↔ devre, üst çıkış ↔ tali ana şalter */
export function selectivitySummary(list, res, sc, rows, opts = {}) {
  const out = [];
  const scBus = scBusIndex(sc);
  const byName = new Map(list.map((p) => [p.name, p]));
  for (const p of list) {
    const r = res.get(p.name);
    if (!r?.main) continue;
    const upSel = mainSelDevice(p, r.main, opts.catalog), upDev = tccFromLegacy(upSel);
    const B = scBus.get(`P:${p.name}`);
    const Ikmax = ikMaxOf(B, r);
    for (const row of r.rows) {
      if (!row.InUsed) continue;
      const dr = rows.find((x) => x.pano === p.name && x.no === rowKey(row) && (row.virtual || x.index === r.rows.indexOf(row))); // sıra: numarasız iki satır karışmaz
      const down = selDeviceOf({ ...row, In: dr?.In ?? row.InUsed }, { catalog: opts.catalog, In: dr?.In ?? row.InUsed });
      if (!down) continue;
      let e;
      try { e = pairAt(upDev, down, upSel, rowSelDevice({ ...row, InUsed: dr?.In ?? row.InUsed, In: dr?.In ?? row.InUsed }, 'B', opts.catalog), Ikmax, +p.U || null, B?.srcMiss); } catch { continue; }
      out.push({ pano: p.name, up: t('{name} ana şalter {v1}', { name: p.name, v1: deviceLabel(upDev) }), upOut: tOut('{name} ana şalter {v1}', { name: p.name, v1: deviceLabel(upDev, OUT) }), down: `${rowKey(row)} ${deviceLabel(down)}`, downOut: `${rowKey(row)} ${deviceLabel(down, OUT)}`, no: rowKey(row), Ikmax, ...e });
    }
    // tali pano ana şalteri ↔ üst panodaki çıkış
    const par = p.parent && byName.get(p.parent);
    if (par) {
      const rp = res.get(par.name);
      const v = rp?.rows.find((x) => x.virtual && x.no === '→' + p.name);
      if (v?.InUsed) {
        const fr = feederRow(v, p), up = selDeviceOf(fr, { catalog: opts.catalog, In: v.InUsed });
        const downSel = mainSelDevice(p, r.main, opts.catalog), down = tccFromLegacy(downSel);
        const Bp = scBus.get(`P:${p.name}`);
        const Ikc = ikMaxOf(Bp, r);
        try { const e = pairAt(up, down, rowSelDevice(fr, 'C', opts.catalog), downSel, Ikc, +p.U || null, Bp?.srcMiss); out.push({ pano: par.name, up: t('{name} → {name2} çıkışı {v1}', { name: par.name, name2: p.name, v1: deviceLabel(up) }), upOut: tOut('{name} → {name2} çıkışı {v1}', { name: par.name, name2: p.name, v1: deviceLabel(up, OUT) }), down: t('{name} ana şalter {v1}', { name: p.name, v1: deviceLabel(down) }), downOut: tOut('{name} ana şalter {v1}', { name: p.name, v1: deviceLabel(down, OUT) }), no: '→' + p.name, Ikmax: Ikc, ...e }); } catch { /* yok say */ }
      }
    }
  }
  return out;
}

/** Seçici olmayan / kısmen seçici / değerlendirilemeyen ve kabulle "tam" çiftlerin adları: [{label, list}] (özet satırları). out: belge dili */
export function selectivityNames(pairs, { out = false } = {}) {
  const T = out ? tOut : t;
  const L = [['yok', T(N_('Seçici olmayan çiftler'))], ['kısmi', T(N_('Kısmen seçici çiftler'))], ['bilinmiyor', T(N_('Seçiciliği kontrol edilemeyen çiftler'))], ['tam', T(N_('Tam seçici, ama kabuller doğrulanacak'))]];
  return L.map(([l, label]) => ({ level: l, label, list: (pairs || []).filter((p) => p.level === l && (l !== 'tam' || p.confirm)).map((p) => (out ? `${p.upOut ?? p.up} → ${p.downOut ?? p.down}` : `${p.up} → ${p.down}`)) })).filter((x) => x.list.length);
}

/**
 * Sonucu projeye uygular (özgün nesneler). Yalnız değişen satırlar; filter(pano) ile sınırlanabilir.
 * @returns {{pano, no, from, to, cable}[]}
 */
export function applyDimension(project, R, { panels = null } = {}) {
  const list = Array.isArray(project?.list) ? project.list : [];
  const done = [];
  for (const ch of R.changes || []) {
    if (panels && !panels.includes(ch.pano)) continue;
    const pn = list.find((p) => p.name === ch.pano);
    if (!pn) continue;
    let target, three;
    if (ch.virtual) { const c = list.find((p) => p.name === ch.child); if (!c) continue; c.feeder = c.feeder || {}; target = c.feeder; three = true; }
    else { target = pn.circuits?.[ch.index]; if (!target || rowKey(target, ch.index) !== String(ch.no)) continue; three = target.phase === '3F'; }
    if (target.sizeLock) continue;
    const before = { S: num(target.S, null), n: Math.max(1, Math.round(num(target.n, 1))), Spe: pos(target.Spe), SN: neutralS(target), cable: target.cable }, In = pos(target.In);
    applyTo(target, { to: ch.to }, three, [pn, ch.virtual ? list.find((p) => p.name === ch.child) : null]);
    const let0 = ch.In != null && ch.In !== In && pos(target.i2t); // elle girilen I²t değişen cihazındır
    if (let0) delete target.i2t;
    if (ch.In != null) target.In = ch.In;
    done.push({ pano: ch.pano, no: ch.no, from: before, to: { ...ch.to }, cable: target.cable, ...(ch.In != null && ch.In !== In ? { In: [In, ch.In] } : {}), ...(let0 ? { i2tOld: let0 } : {}) }); // In: değişen cihaz [önce, sonra]
  }
  return done;
}

/**
 * panel.js sizeCircuits yerine geçen işlev (setSizingEngine ile bağlanır). Dönüş biçimi aynı: [{no, from, to}].
 * to: tek kablo ise kesit (sayı), paralelde "n×S" dizgisi.
 */
export function sizePanelCircuits(pn, onlyIncrease = true, { project = null, settings = null, sc = null, ib = null, thd = null, catalog = null, net = null, power = null } = {}) {
  const proj = project?.list?.includes(pn) ? project : { list: [pn], source: project?.source ?? null };
  const R = dimensionProject(proj, { settings: { ...(settings || {}), scope: 'panel', panel: pn.name, onlyIncrease }, sc, ib, thd, catalog, net, power });
  const done = applyDimension(proj, R, { panels: [pn.name] });
  return done.map((d) => ({ no: d.no, from: d.from.S == null ? '—' : d.from.n > 1 ? `${d.from.n}×${d.from.S}` : d.from.S, to: d.to.n > 1 ? `${d.to.n}×${d.to.S}` : d.to.S }));
}

// ---------------------------------------------------------------- çıktı
const ST_TR = { ok: t('UYGUN'), bad: t('YETERSİZ'), unchecked: t('KONTROL EDİLEMEDİ'), na: '—' };
export const statusText = (s) => ST_TR[s] || s;
export const governingText = (g) => (g === 'min' ? t('en küçük kesit') : CRITERIA[g] || '—');
// Çıktı (CSV / PDF) biçimleri — çıktı dili (tOut); arayüz biçimleri yukarıda (t)
export const statusTextOut = (s) => (s === 'ok' ? tOut('UYGUN') : s === 'bad' ? tOut('YETERSİZ') : s === 'unchecked' ? tOut('KONTROL EDİLEMEDİ') : s === 'na' ? '—' : s);
export const criterionOut = (k) => (k === 'c1' ? tOut('Aşırı yük') : k === 'c2' ? tOut('Kısa devre ısıl (I²t)') : k === 'c3' ? tOut('Otomatik kesme') : k === 'c4' ? tOut('Gerilim düşümü') : null);
export const governingTextOut = (g) => (g === 'min' ? tOut('en küçük kesit') : criterionOut(g) || '—');
const ibFromOut = (r) => (r.ibSrc === 'lf' ? tOut('yük akışı') : r.ibSrc === 'panel' ? tOut('pano cetveli') : r.ibSrc === 'mode' ? tOut('işletme modu: {mode}', { mode: toOut(r.ibMode) }) : r.ibFrom);

/** Kablo hesap cetveli CSV (Ib, In, Iz, k1, k2, ΔU, Ikmin, I²t, belirleyici ölçüt) */
export function dimensionCsv(R) {
  const head = [tOut('Pano'), tOut('Devre'), tOut('Açıklama'), tcOut('topraklama', 'Sistem'), 'Ib (A)', tOut('Ib kaynağı'), 'In (A)', tOut('Cihaz'), tOut('Kesit önce'), tOut('Kesit sonra'), 'PE (mm²)', 'N (mm²)', tOut('Kablo'), 'Iz (A)', 'kθ', 'kg', '%e', 'Σ%e', tOut('Ik maks (kA)'), 'Ik1 min (kA)', 'I²t (A²s)', 'k²S² (A²s)', tOut('Kesme süresi (s)'), tOut('İzin (s)'), 'Ö1', 'Ö2', 'Ö3', 'Ö4', tOut('Belirleyici ölçüt'), tOut('Notlar')];
  const f = (v, d = 2) => (v == null || v === '' || !isFinite(+v) ? '' : localeNum(+v, numLocale(getOutLang()), d, false));
  const cfg = (o) => (o ? o.S == null ? '—' : `${o.n > 1 ? `${o.n}×` : ''}${f(o.S, 1)}` : '');
  const lines = R.rows.map((r) => {
    const c = r.criteria;
    const lt = c.c2.checks?.find((x) => x.where === 'start')?.lt;
    return [r.pano, r.no, r.desc, `${r.sys.sys}${r.sys.assumed ? tOut(' (kabul)') : ''}`, f(r.Ib, 1), ibFromOut(r), r.In ?? '', r.device, ...(r.busway ? ['', '', '', ''] : [cfg(r.from), cfg(r.to), f(r.to.Spe, 1), f(r.to.SN, 1)]), r.cable,
      f(c.c1.Iz, 1), f(c.c1.iz?.kt, 2), f(c.c1.iz?.kg, 2), f(c.c4.pctMax ?? c.c4.pct, 2), f(c.c4.cum, 2), f(r.IkmaxStart != null ? r.IkmaxStart / 1000 : null, 3), f(c.c3.Ik1 != null ? c.c3.Ik1 / 1000 : null, 3),
      f(lt?.i2t, 0), r.busway || r.to.S == null ? '' : f((r.k * r.to.S * r.to.n) ** 2, 0), c.c3.t == null ? '' : isFinite(c.c3.t) ? f(c.c3.t, 3) : '∞', f(r.tA?.t, 2),
      statusTextOut(c.c1.status), statusTextOut(c.c2.status), statusTextOut(c.c3.status), statusTextOut(c.c4.status), governingTextOut(r.governing), r.notes.join(' · ')];
  });
  return '﻿' + [head, ...lines].map((row) => csvRow(row, csvCellQ)).join('\r\n');
}

/** Rapor / komut satırı özeti */
export function summaryText(R, out = false) {
  const i18n = out ? I18N_OUT : I18N_UI;
  const c = R.counts;
  return i18n.t('{rows} satır · {changed} değişiklik · {bad} yetersiz · {unchecked} kontrol edilemedi · {iterations} yineleme{v1}', { rows: c.rows, changed: c.changed, bad: c.bad, unchecked: c.unchecked, iterations: R.iterations, v1: R.converged ? '' : i18n.tc('yakınsama', ' (kararsız)') });
}

/**
 * Kural paketi "dimension": mevcut kesitlerle (boyutlandırmadan) dört ölçüt denetimi → DIM.C1…C4 bulguları.
 * get(ctx): {project?, settings?, net?, sc?, ib?, thd?, catalog?, power?}
 */
export function dimensionPack(get = null) {
  const SEV = { c1: 'dimfail', c2: 'dimfail', c3: 'error', c4: 'dimfail' };
  return {
    id: 'dimension', name: t('Boyutlandırma ölçütleri'), version: '1', source: 'dimension',
    desc: t('Aşırı yük (I2 ≤ 1,45·Iz), kısa devre ısıl (I²t ≤ k²S²), otomatik kesme (Tablo 41.1, TCC), gerilim düşümü — mevcut kesitlerle'),
    rules: [{
      code: 'DIM', scope: 'project', severity: 'dimfail', clause: 'IEC 60364-4-41 / 4-43 / 5-52',
      title: t('Boyutlandırma ölçütleri (mevcut kesitlerle)'),
      codes: ['DIM.C1', 'DIM.C2', 'DIM.C3', 'DIM.C4', 'DIM.HARM', 'DIM.UNK'],
      check: (t, ctx) => {
        const g = typeof get === 'function' ? (get(ctx) || {}) : {};
        const project = g.project || ctx.project;
        if (!project?.list?.length) return null;
        const R = dimensionProject(project, { settings: { ...(g.settings || {}), scope: 'all' }, sc: g.sc, ib: g.ib, thd: g.thd, power: g.power, catalog: g.catalog, net: g.net !== undefined ? g.net : ctx.doc?.net ?? null, checkOnly: true });
        const out = [];
        for (const r of R.rows) {
          for (const k of ['c1', 'c2', 'c3', 'c4']) {
            const c = r.criteria[k];
            if (c.status !== 'bad') continue;
            const sev = SEV[k];
            out.push({
              code: `DIM.${k.toUpperCase()}`, severity: sev, message: `${r.pano}/${r.no}${r.desc ? ' ' + r.desc : ''}: ${CRITERIA[k]} ${i18n.t('yetersiz')} — ${c.lines.filter((l, i) => c.hot?.includes(i) || /[<>]|yok|açmıyor|denetlen/.test(l)).slice(0, 2).join('; ') || c.lines[0] || ''}`,
              clause: k === 'c1' ? DIM_CLAUSE.overload : k === 'c2' ? DIM_CLAUSE.thermal : k === 'c3' ? DIM_CLAUSE.disc : DIM_CLAUSE.vd,
              fix: i18n.t('BOYUTLANDIR komutuyla kesiti / koruma cihazını yeniden seçin'), fixCmd: 'BOYUTLANDIR',
              refs: { uids: [], panel: r.virtual ? r.pano : r.pano, circuit: r.no, ents: [] }, key: k,
            });
          }
        }
        const free = R.issues.find((i) => i.code === 'harmUnassigned');
        if (free) out.push({ code: 'DIM.HARM', severity: 'unchecked', message: free.text, clause: DIM_CLAUSE.annexE, fix: i18n.t('HARMONIK penceresinde satırın adını düzeltin'), fixCmd: 'HARMONIK', refs: { uids: [], panel: null, circuit: null, ents: [] }, key: 'harm' });
        // denetlenemeyen ölçütler tek bulguda: kural sessizce "uygun" görünmesin (nedenler satır ayrıntısında)
        const unk = R.rows.filter((r) => r.ok && r.status === 'unchecked');
        if (unk.length) out.push({ code: 'DIM.UNK', severity: 'unchecked', message: i18n.t('{n} satırda kontrol edilemeyen ölçüt var (eksik girdi ya da cihaz verisi): {list}', { n: unk.length, list: unk.slice(0, 8).map((r) => `${r.pano}/${r.no}`).join(', ') + (unk.length > 8 ? ' …' : '') }),
          clause: 'IEC 60364-4-41 / 4-43 / 5-52', fix: i18n.t('BOYUTLANDIR tablosunda satırın ayrıntısını açın ve eksik girdiyi tamamlayın'), fixCmd: 'BOYUTLANDIR', refs: { uids: [], panel: null, circuit: null, ents: [] }, key: 'unk' });
        return out;
      },
    }],
  };
}
