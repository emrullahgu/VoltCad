// Pano hesap cetveli ve tek hat şeması üretimi
import { markDiagram } from './diagsym.js';
import { voltageDrop, minSection } from './calc.js';
import { izCorrected, insulationOf, minSectionForIn, loopCheck, hotFactor, METHODS, hasTable, isBuried, CMIN, MAGNETIC, groupModesOut } from './ampacity.js';
import { selectivity, band, isMccbRow, isMccbMain, rowIi, rowDevice, rowSelDevice, rowOwnDevice, rowRecordState, mainRecordState, recordMisfits, catalogRecord, rowDeviceLow, rowDeviceText, selDeviceText, mainIiOf, mainOwnDevice, mainLet, class3Icn } from './selectivity.js';
export { mainOwnDevice };
import { iiLowX, assumedIi, tripModel, tripIa, noTripI, overloadSet } from './tcc/devices.js';
import { breakingCapacity } from './catalog.js';
import { projectShortCircuit, cableLoopZ, add as zAdd, mag as zMag, feederBuswayZ, buswayLen, buswayMiss } from './sc60909.js';
import { ensureSymbolBlock } from './symbols.js';
import { panelTopology } from './netgraph.js';
import { rowRuleHits, inOutLang, cableConflictText } from './rules/panel-rows.js';
import { withSection, setSection, cableShown } from './cabletext.js';
import { panelMark, riserMark, tagDrawing } from './panelmark.js';
import { phaseDrops } from './feedvd.js';
import { rowWithstand, rowI2, reducedNeutral } from './net/withstand.js';
import { normBuswayRef, buswayDrop, buswayXKnown, buswayIz } from './net/busway.js';
import { earthingResolver, altSourceMap, altUnproven, disconnectTime, isFinalCircuit, panelProtErrors, rcdDownstream } from './net/protection.js';
import { toOut } from './i18nout.js';
import { rowKst } from './net/kst.js';
import { given, posOf, cosGiven, wrong, lvVolt, judge, verdictTextOut } from './verdict.js';
<<<<<<< HEAD
import { feedDropMiss, icnStatus, icnBadText, panelLevelIssues, loopMissText, iiAssumedText, zeMismatchText, PANEL_LEVEL, icnDevText, ik3ModeText, ik3Low, ownDevText, recordNote, mainModeNote, trafoRank, phaseDemand, worstPhase, withstandNote, loadFlowNote, mainAmp, feedBwText } from './rules/panel-level.js';
import { t, tOut, N_, numLocale, localeNum, getOutLang, getLang, tcOut, withOutLang } from './i18n.js';
=======
import { lacks, matLacks } from './readmark.js';
import { feedDropMiss, icnStatus, icnBadText, panelLevelIssues, loopMissText, iiAssumedText, zeMismatchText, PANEL_LEVEL, icnDevText, ik3ModeText, ik3Low, ownDevText, recordNote, mainModeNote, trafoRank, withstandNote, loadFlowNote, mainAmp } from './rules/panel-level.js';
import { t, tOut, N_, numLocale, localeNum, getOutLang, getLang, tcOut } from './i18n.js';
>>>>>>> 689be25f5fe4939f9147eb11e9273cee0f7d07b8
import { csvRow, csvCellQ } from './csvout.js';
import { textUnits } from './pdftext.js';
import { rowKind, rowKey, isSpareText } from './loadwords.js';

// Tercih edilen anma akımları (A) — IEC 60898-1 / IEC 60947-2 yaygın değerler
export const RATINGS = [6, 10, 13, 16, 20, 25, 32, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600];

// ---- Devre türü ve gerilim düşümü sınırları ----
// Devre türüne göre %e sınırı (pano içi, devre). Varsayılanlar Elektrik İç Tesisleri Yönetmeliği'ndeki sayaçtan sonraki
// değerlerdir (aydınlatma ve priz %1,5; motor ve diğer güç/ısıtma %3); proje şartnamesine göre değiştirilebilir.
// Kaynaktan toplam Σ%e: besleme şekline göre hazır değerler (sayaçtan: 1,5 / 3; kendi trafosunun AG çıkışından: 6,5 / 8)
// veya pano alanındaki "Σ%e sınırı" (girilmişse tüm devre türleri için o kullanılır).
// *_SRC: Türkçe kaynak (N_); KINDS / SUPPLY[].label arayüz dilindedir (t). Çıktıya (CSV, çizim) yazarken
// tOut(KINDS_SRC[k]) / tOut(SUPPLY_SRC[k]) kullanın.
export const KINDS_SRC = { aydinlatma: N_('Aydınlatma'), priz: N_('Priz'), motor: N_('Motor'), diger: N_('Diğer güç / ısıtma') };
export const SUPPLY_SRC = { sayac: N_('Sayaçtan (AG şebeke aboneliği)'), trafo: N_('Kendi trafosunun AG çıkışından') };
export const KINDS = Object.fromEntries(Object.entries(KINDS_SRC).map(([k, v]) => [k, t(v)]));
export const SUPPLY = {
  sayac: { label: t(SUPPLY_SRC.sayac), aydinlatma: 1.5, priz: 1.5, motor: 3, diger: 3 },
  trafo: { label: t(SUPPLY_SRC.trafo), aydinlatma: 6.5, priz: 6.5, motor: 8, diger: 8 },
};
export const X_DEFAULT = 0.08; // hat reaktansı x′ boşken kullanılan değer (Ω/km)
export const VD_DEFAULTS = { limitLight: 1.5, limitSocket: 1.5, limitMotor: 3, limit: 3 };
export const ETA_DEFAULT = 0.85; // motor verimi girilmemişse kabul (güvenli taraf: akımı büyütür)
export const KST_DEFAULT = 7; // motor kalkış akımı oranı Ist/In (doğrudan yol verme) girilmemişse kabul
export const RCD_TYPES = ['AC', 'A', 'F', 'B'];

/** Devre türü: c.kind; yoksa açıklamadan tahmin (13 dil, loadwords.js) */
export function kindOf(c) { return rowKind(c); }
const numOr = (v, d) => (v === '' || v == null || isNaN(+v) ? d : +v);
/** Satırın devre (%e) ve kaynaktan toplam (Σ%e) sınırları */
export function rowLimits(pn, row) {
  const kind = row.virtual ? 'besleme' : kindOf(row);
  const lim = kind === 'aydinlatma' ? numOr(pn.limitLight, VD_DEFAULTS.limitLight)
    : kind === 'priz' ? numOr(pn.limitSocket, VD_DEFAULTS.limitSocket)
      : kind === 'motor' ? numOr(pn.limitMotor, VD_DEFAULTS.limitMotor) : numOr(pn.limit, VD_DEFAULTS.limit);
  let limT = +pn.limitTotal > 0 ? +pn.limitTotal : null;
  const sup = SUPPLY[pn.supply];
  if (limT == null && sup) limT = sup[kind === 'besleme' ? 'diger' : kind];
  return { kind, lim, limT };
}
/** KAK tanımı (yoksa null) */
export const rcdOf = (c) => (c.rcd ? { IdN: +c.rcdIdn > 0 ? +c.rcdIdn : 30, type: RCD_TYPES.includes(c.rcdType) ? c.rcdType : 'A' } : null);
export const rcdLabel = (c) => { const r = rcdOf(c); return r ? `${lacks(c, 'rcdIdn') ? '?' : r.IdN} mA ${lacks(c, 'rcdType') ? '?' : r.type}` : ''; };
/** Cetvelde KAK hücresi: KAK yoksa '-', çizimden okunamadıysa '?' */
const rcdCell = (c) => (c.rcd ? rcdLabel(c) : lacks(c, 'rcd') ? '?' : '-');
/** IΔn (mA) girilmiş ve olanaklı mı: boş, eksi ya da A olarak yazılmış (0,03) değer 30 mA sayılmaz. Alan hiç yoksa (eski dosya) 30 mA etikette yazılıdır. */
const idnBad = (v) => v !== undefined && !(given(v) && +v >= 1);
/** Ana (yangın) KAK etiketi */
export const mainRcdLabel = (pn) => (+pn.mainRcd > 0 ? `${+pn.mainRcd} mA ${RCD_TYPES.includes(pn.mainRcdType) ? pn.mainRcdType : lacks(pn, 'mainRcdType') ? '?' : 'A'}` : '');

/** Elektriksel güç: motorda P mil gücüdür, Pel = P / η */
export function electricalP(c, kind = kindOf(c)) {
  const P = +c.P || 0;
  if (kind !== 'motor' || c.virtual) return { Pel: P, eta: null, etaAssumed: false };
  if (lacks(c, 'eta')) return { Pel: P, eta: null, etaAssumed: false, etaMiss: true }; // çizimden okunan motor: P yalnız alt sınır
  const e = +c.eta > 0 && +c.eta <= 1 ? +c.eta : null;
  return { Pel: P / (e ?? ETA_DEFAULT), eta: e ?? ETA_DEFAULT, etaAssumed: e == null };
}

/**
 * Motor devresi kalkış kontrolü (doğrudan yol verme): Ist = kst · Ib.
 * MCB ani açmama sınırı (IEC 60898-1: B 3·In, C 5·In, D 10·In) kalkış akımının en az 1,2 katı olmalı (asimetrik ilk tepe payı, kabul).
 * Kompakt şalterde (125 A üstü) sınır 0,8·Ii'dir; Ii girilmemişse rowDeviceLow.
 * Satırın kendi kaydı (row.ownDev: katalog / TCC) varsa sınır ondan okunur; kayıtta geçerli eğri yoksa sınır bilinmez: noTrip ve ok null.
 * MCB motoru aşırı yüke karşı korumaz: termik röle veya motor koruma şalteri (IEC 60947-4-1) gerekir.
 * Frekans çeviricili devrede kilitli rotor akımı şebekeden çekilmez: Ist = k·Ib (vfdK, girilmemişse 1; MOTORKALKIS ile aynı, net/model.js vfdOfRow kuralı).
 * IkSrc: kısa devre katkısının üst sınırı (computeProject IkMotor): kst · Ib; çeviricili motorda 3 · Ib (IEC 60909-0, KISADEVRE ile aynı kabul), yol verme akımı daha büyükse o.
 */
export function motorCheck(row) {
  const vfd = row.start === 'VFD' || (row.loadType === 'vfd' && (!row.start || row.start === 'DOL')), kRow = rowKst(row, row.eta || ETA_DEFAULT, cosGiven(row.cos) ? +row.cos : 1 /* Ib de cos φ = 1 ile bulunur: Ist = sLR·P aynı kalır */), kDol = kRow ?? KST_DEFAULT;
  const kst = vfd ? (+row.vfdK > 0 ? +row.vfdK : 1) : kDol;
  if (row.I == null) return null; // Ib bilinmiyor
  if (!vfd && lacks(row, 'kst')) return { kst: null, Ist: null, noTrip: null, ok: null, kstMiss: true, kstAssumed: false, IkSrc: kDol * row.I }; // çizimde kalkış akımı oranı yok
  const Ist = kst * row.I;
  const noTrip = !row.InUsed ? 0 : !row.ownDev && lacks(row, 'curve') && !isMccbRow(row) ? null : row.ownDev ? noTripI(tripModel(row.ownDev)) : band(rowDeviceLow(row)).magLo;
  const ok = noTrip == null ? null : noTrip >= 1.2 * Ist - 1e-9;
  return { kst, Ist, noTrip, ok, kstAssumed: !vfd && kRow == null, IkSrc: (vfd ? Math.max(3, kst) : kDol) * row.I };
}

/** Yeni pano: devresiz; besleme şekli en sıkı Σ%e sınırını veren "sayaçtan" (kayıtlı projeler kendi değerini korur) */
export function newPanel() {
  return {
    name: 'TP-1', U: 400, U1: 230, ks: 0.7, x: 0.08, ...VD_DEFAULTS, supply: 'sayac', limitTotal: '', method: 'C', ambient: 30, group: 1, groupMode: 'bunch',
    groundTemp: 20, ksoil: '', kgBuried: '', Ze: '', Ik3: '', Icn: 6, mainRcd: '', mainRcdType: 'A',
    feeder: { cable: 'NYY 5x16', L: '', S: 16, mat: 'Cu' },
    circuits: [],
  };
}

/** Örnek devreler: yalnız açık istekle eklenir (pano penceresi "Örnek devreler") */
export function exampleCircuits() {
  return [
      { no: '1', desc: tOut('Aydınlatma'), kind: 'aydinlatma', phase: 'L1', P: 0.8, cos: 0.95, L: 25, cable: 'NYM 3x1,5', S: 1.5, curve: 'B', In: 0, rcd: true, rcdIdn: 30, rcdType: 'A' },
      { no: '2', desc: tOut('Priz'), kind: 'priz', phase: 'L2', P: 2.0, cos: 0.9, L: 25, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 0, rcd: true, rcdIdn: 30, rcdType: 'A' },
      { no: '3', desc: tOut('Klima'), kind: 'diger', phase: 'L3', P: 2.5, cos: 0.85, L: 20, cable: 'NYM 3x2,5', S: 2.5, curve: 'C', In: 0, rcd: true, rcdIdn: 30, rcdType: 'A' },
      { no: '4', desc: tOut('Motor / pompa'), kind: 'motor', phase: '3F', P: 5.5, eta: 0.89, kst: 7, cos: 0.85, L: 40, cable: 'NYY 4x4', S: 4, curve: 'D', In: 0, rcd: false },
  ];
}
/** Örnek devreli, kendi trafosundan beslenen pano (gösterim ve testler) */
export const examplePanel = () => ({ ...newPanel(), supply: 'trafo', feeder: { ...newPanel().feeder, L: 30 }, circuits: exampleCircuits() });

/** Seçilmemiş açma eğrisi: ana şalter ve besleme koruması C (pencere, hesap, rapor ortak), son devre B */
export const MAIN_CURVE = 'C';
const nextRating = (I) => RATINGS.find((r) => r >= I - 1e-9) ?? null;

// ---- d2z/demand ----
// Talep katsayısı kancası (src/demand.js makePanelDemandHook, src/ext/demand.js TALEP kaydeder).
// fn(pn, rows) → {Pt, cos, k, …} | null. Kayıt yoksa ya da null dönerse (profil seçilmemiş) Pt = Pk · ks (eski davranış).
let panelDemandFn = null;
export function setPanelDemand(fn) { const prev = panelDemandFn; panelDemandFn = typeof fn === 'function' ? fn : null; return () => { if (panelDemandFn === fn) panelDemandFn = prev; }; }
function panelDemandOf(pn, rows) {
  if (!panelDemandFn) return null;
  try { const r = panelDemandFn(pn, rows); return r && Number.isFinite(r.Pt) && Number.isFinite(r.k) ? r : null; } catch (err) { console.warn('Talep katsayısı kancası', err); return null; }
}

/** Gerilim düşümü: kablo ya da (satırda geçerli `busway` varsa) bara kanalı birim boy değerleriyle */
function dropOf(c, o, S) {
  const bw = c.busway ? normBuswayRef(c.busway, c.L) : null;
  const r = voltageDrop({ ...o, S });
  if (!c.busway) return r;
  if (!bw || !(bw.L > 0)) return { ...r, R: 0, X: 0, dU: 0, pct: 0, busway: true }; // boyu ya da tipi eksik kanal: 0 alt sınırı (vdUnk); atamadan önceki kablonun düşümü değil
  const d = buswayDrop({ bw, L: bw.L, I: r.I, cos: o.cosphi, U: o.U, phase: o.phase });
  const z = feederBuswayZ({ ...c, busway: bw }), full = voltageDrop({ ...o, S: 1, k: o.L > 0 ? o.L / z.R : 1, x: o.L > 0 ? (z.X * 1000) / o.L : 0, parallel: 1 });
  const q = full.pct > 0 && d ? d.pct / full.pct : 1; // dağılmış yükte < 1
  return { ...r, R: z.R * q, X: z.X * q, dU: d.dU, pct: d.pct, busway: true };
}

// ---- topraklama sistemi ----
// Otomatik kesme koşulu sisteme göre değişir (TN 411.4, TT 411.5, IT 411.6). Pano alanı (pn.sys) yoksa ağ modeli (doc.net) ve
// üst pano belirler; ağ, setPanelNet ile bağlanır (src/ext/dimension.js).
let panelNetFn = null;
export function setPanelNet(fn) { const prev = panelNetFn; panelNetFn = typeof fn === 'function' ? fn : null; return () => { if (panelNetFn === fn) panelNetFn = prev; }; }
export function panelNet() { try { return panelNetFn?.() || null; } catch { return null; } }

// ---- ağdaki öbür kaynaklar ----
// Aşağıdaki zincir hesabı tek trafoyu tanır. Ağ modelinde ikinci trafo, jeneratör ya da kuplaj varsa en büyük akım zincirdekinden
// büyük, jeneratörlü modda en küçük akım çok küçük olabilir: KISADEVRE zarfı setPanelSc ile alınır (src/ext/dimension.js).
// fn(list, src) → Map(pano adı → {Ik3max, ipmax, Ik1min [A], mode: Ik3max'ı belirleyen işletme modu, unk: kaynak verisi eksik mod var (Ik3max yalnız üst sınır), srcOk: Ik1min'i kendi moduyla bulunmuş kaynaklar, conv: ek kaynaklar yalnız evirici ise akımları}) | null (tek kaynak)
let panelScFn = null;
export function setPanelSc(fn) { const prev = panelScFn; panelScFn = typeof fn === 'function' ? fn : null; return () => { if (panelScFn === fn) panelScFn = prev; }; }
// Bara kanalının düzeltme ayarları (project.ext.busway.settings: Ta, kH, kM; src/ext/busbar.js): Iz = In·kT·kH·kM her yerde aynıdır (net/busway.js buswayIz)
let panelBwFn = null;
export function setPanelBusway(fn) { const prev = panelBwFn; panelBwFn = typeof fn === 'function' ? fn : null; return () => { if (panelBwFn === fn) panelBwFn = prev; }; }
export const panelBusIz = (bw) => buswayIz(bw, panelBwFn?.());
// ---- en elverişsiz işletme modunun giriş akımı ----
// Bir trafo devre dışı, kuplaj kapalıyken pano komşu baranın yükünü de taşır: YUKAKISI modlarının en büyüğü setPanelLoad ile alınır (src/ext/loadflow.js).
// fn(list, src, sonuçlar) → Map(pano adı → {I [A], mode, unk: [{k, list}]}) (src/net/loadflow.js panelNetLoad; ek kaynak / kuplaj yoksa boş Map, yalnız .ib: panelLineLoad) | null
let panelLoadFn = null;
export function setPanelLoad(fn) { const prev = panelLoadFn; panelLoadFn = typeof fn === 'function' ? fn : null; return () => { if (panelLoadFn === fn) panelLoadFn = prev; }; }
const LOAD_FAIL = { get: () => ({ I: 0, mode: '', unk: [{ k: 'calc' }] }) };
function panelLoadOf(list, src, res) { try { return panelLoadFn?.(list, src, res) || null; } catch (err) { console.warn('Pano mod akımı', err); return LOAD_FAIL; } }
/**
 * Yük akışında düşen gerilimle bulunan akım 1,05·In'i (en düşük geleneksel açmama akımı, IEC 60947-2) aşıyorsa Ib ≤ In kanıtlanmış sayılmaz: satırda ve
 * panoda ILf [A] (PNL.INLF, PNL.MAINLF "kontrol edilemedi"; BOYUTLANDIR ölçüt 1 ile aynı kural). Ib tasarım akımı olarak kalır. ib: dal ya da ana şalter ("M:pano") → akım;
 * ib.fail: çözülemeyen modlar → r.lfMiss (yalnız not, sonucu değiştirmez: panel-level.js loadFlowNote). Hiç akım yoksa 'src' de yazılır
 */
function lineLoad(list, res, ib) {
  if (!ib) return;
  const fail = (ib.fail || []).filter((x) => x.k !== 'src' || !ib.size);
  const over = (I, In) => (In > 0 && I > 1.05 * In ? I : null);
  for (const pn of list) {
    const r = res.get(pn.name);
    for (const row of r.rows) { const I = row.warnIn ? null : over(ib.get(`B:${pn.name}/${rowKey(row)}`), row.IrUsed ?? row.InUsed); if (I) row.ILf = I; }
    r.mainILf = r.warnMain ? null : over(ib.get(`M:${pn.name}`), r.mainIr ?? r.main);
    if (fail.length && !r.netLoad?.unk.some((u) => u.k === 'calc') && r.rows.some((x) => !x.spare && !x.warnIn && x.InUsed > 0)) r.lfMiss = fail;
  }
}
const SC_FAIL = { get: () => ({ unk: true }) }; // ağ hesabı yapılamadı: öbür kaynakların akımı bilinmiyor (null "tek kaynak" demektir)
function panelScOf(list, src) { if (!panelScFn) return null; try { return panelScFn(list, src) || null; } catch (err) { console.warn('Ağ kısa devre kancası', err); const n = panelNet(); return n?.sources?.length || n?.couplings?.length ? SC_FAIL : null; } }

/** Yedek devre (yük beklenmez): c.spare ya da açıklaması yalnız "Yedek", "Yedek 3", "Yedek devre", "Yedek linye", "Rezerv" olan yüksüz satır */
export const isSpare = (c) => !c.virtual && !(+c.P > 0) && (c.spare === true || /^\s*(yedek|spare|rezerve?|bo[şŞ])(\s+(devres?i?|circuit|l[iİ]nye(s[iİ])?|hatt?[ıi]?|[çÇ][ıI]k[ıI][şŞ][ıi]?|sort[iİ](s[iİ])?))?(\s*-?\s*\d+)?\s*$/i.test(String(c.desc || '')) || isSpareText(c.desc));

/** Satırın / beslemenin yalıtımı ve sıcak iletken payı (döngü empedansı) */
const hotOf = (f) => hotFactor(f?.ins || insulationOf(f?.cable));
/** Besleme / devre kablosunun kesit, boy, PE ve reaktans girdisi empedans hesabına uygun mu */
<<<<<<< HEAD
const zInputs = (f, x) => (f?.busway ? !buswayMiss(f) : given(f?.L) && +f.L >= 0 && posOf(f?.S) != null && !wrong(f?.Spe) && !wrong(x));
=======
const zInputs = (f, x) => (f?.busway ? buswayXKnown(f.busway) : !matLacks(f) && given(f?.L) && +f.L >= 0 && posOf(f?.S) != null && !wrong(f?.Spe) && !wrong(x));
>>>>>>> 689be25f5fe4939f9147eb11e9273cee0f7d07b8

/**
 * Otomatik kesme denetimi. Dönüş {loop, miss}: miss, denetimin neden yapılamadığı ('DEV' | 'L' | 'Ze' | 'RA' | 'In' | 'II' | 'S' | 'U' | 'TTZ' | 'ITKAK' | 'SRC'; çizimden okunamayan alan: 'RCD' | 'MAT') ya da null.
 * Eksik hat boyuyla (L = 0 alt sınırı) bile sağlanmıyorsa sonuç kesindir ve loop döner.
 * dev: satırın kendi cihaz kaydı (katalog / TCC); Ia o zaman BOYUTLANDIR ile aynı kuralla ondan bulunur (tripIa).
 */
function rowLoop(pn, c, In, np, dev = null) {
  const sys = pn.sys || 'TN-S';
  const own = rcdOf(c);
  if (sys === 'TT') {
    const main = +pn.mainRcd > 0 ? { IdN: +pn.mainRcd } : null;
    const r = own || main;
    if (r && (own ? c.rcdIdn === undefined || idnBad(c.rcdIdn) : idnBad(pn.mainRcd))) return { loop: null, miss: 'IDN' };
    if (r) { // 411.5.3: RA·IΔn ≤ 50 V — hat boyu ve Ze gerekmez
      const Ra = posOf(pn.Ra);
      if (Ra == null) return { loop: null, miss: 'RA' };
      const V = (Ra * r.IdN) / 1000, ok = V <= 50 + 1e-9;
      return { loop: { tt: true, sys, Ra, IdN: r.IdN, main: !own, V, Ulim: 50, Zs: null, Ia: null, Ik: null, Ikmin: null, Lmax: null, ok, okRcd: ok, viaRcd: false, okAny: ok }, miss: null };
    }
    if (lacks(c, 'rcd') || lacks(pn, 'mainRcd')) return { loop: null, miss: 'RCD' };
  }
  const Ze = posOf(pn.Ze);
  if (Ze == null) return { loop: null, miss: 'Ze' };
  if (!In) return { loop: null, miss: 'In' };
  const U0 = lvVolt(pn.U1) ? +pn.U1 : null;
  if (U0 == null) return { loop: null, miss: 'U' };
  const mccb = isMccbRow({ ...c, InUsed: In });
  if (mccb && !c.tcc && given(c.Ii) && rowIi({ ...c, InUsed: In }) == null) return { loop: null, miss: 'II' };
  if (!dev && !mccb && c.curve !== undefined && !Object.hasOwn(MAGNETIC, c.curve) /* üst sınırı bilinmeyen eğri B sayılmaz */) return { loop: null, miss: 'CURVE' };
  const L = posOf(c.L);
  const bw = feederBuswayZ(c, { loop: true }); // bara kanalı: döngü direnci k·S = 2,4·L/R eşdeğeriyle
  if (!c.busway && posOf(c.S) == null) return { loop: null, miss: 'S' };
  const Ulim = sys === 'IT' ? (pn.itNeutral ? U0 : posOf(pn.U) ?? Math.sqrt(3) * U0) / 2 : U0; // IT ikinci arıza: 2·Ia·Zs ≤ U (nötr dağıtılıyorsa U0)
  const rcd = sys === 'TN-C' || sys === 'IT' ? null : own; // PEN'li bölümde KAK kesme sağlamaz (411.4.5)
  // TT'de kaynağın metal döngüsünden türetilen Ze, topraklayıcı dirençlerini içermez: yalnız alt sınırdır
  // (elle girilen Ze, RA'dan küçükse de aynı: TT döngüsü RA'yı içermek zorundadır)
  const ttLow = sys === 'TT' && (!!pn.zeMetal || Ze < (posOf(pn.Ra) ?? 0));
  const tMax = dev ? disconnectTime(sys, U0, { final: isFinalCircuit(c, In), itSeparate: !!pn.itSeparate }).t : null, Ia = dev ? tripIa(tripModel(dev), tMax) ?? Infinity : null; // eğrisi olmayan cihaz kesmez sayılır; KAK da kesmiyorsa sonuç bilinmez (DEV)
  const base = { Ze: Ze + (ttLow ? posOf(pn.Ra) ?? 0 : 0), curve: c.curve || 'B', In, U0, rcd, Ulim, ...(dev ? { Ia } : mccb ? { Ia: band(rowDevice({ ...c, InUsed: In })).magHi } : {}) };
  const loop = bw?.R > 0 && L ? loopCheck({ ...base, L, S: (2.4 * L) / bw.R, k: 1, x: (bw.X * 500) / L })
    : loopCheck({ ...base, L: c.busway ? 0 : L ?? 0, S: (posOf(c.S) ?? 1.5) * np, Spe: +c.Spe ? +c.Spe * np : undefined, k: (c.mat || 'Cu') === 'Al' ? 35 : 56, x: numOr(c.x ?? pn.x, 0.08), n: np, c: hotOf(c) });
  loop.sys = sys;
  if (dev) loop.t = tMax;
  if (dev && !loop.okAny && !tripModel(dev).ok) return { loop: null, miss: 'DEV' };
<<<<<<< HEAD
  if (loop.okAny && c.inLow) return { loop: null, miss: 'In' }; // tali panonun eksik yüküyle seçilen şalter yalnız alt sınırdır: büyüğünün açma akımı da büyür
  if (loop.okAny && L == null) return { loop: null, miss: 'L' };
  if (loop.okAny && c.busway && !bw) return { loop: null, miss: 'bwR' };
=======
  if (!loop.okAny && lacks(c, 'rcd') && sys !== 'TN-C') return { loop: null, miss: 'RCD' };
  if (loop.okAny && L == null) return { loop: null, miss: 'L' };
  if (loop.okAny && !(bw?.R > 0) && matLacks(c)) return { loop: null, miss: 'MAT' };
>>>>>>> 689be25f5fe4939f9147eb11e9273cee0f7d07b8
  if (loop.okAny && bw?.R > 0 && !buswayXKnown(c.busway)) return { loop: null, miss: 'bwX' };
  if (loop.okAny && ttLow) return { loop: null, miss: 'TTZ' };
  if (!loop.okAny && sys === 'IT' && own) return { loop: null, miss: 'ITKAK' };
  if (loop.ok && !loop.okRcd && pn.altSrc) return { loop: null, miss: 'SRC' }; // jeneratör / KGK beslemesinde Ik1 daha küçüktür: aşırı akımla kesme kanıtlanmış sayılmaz
  return { loop, miss: null };
}

/**
 * Devre ve pano sonuçları.
 * Eksik girdi yerine 0 / 1 konmuş gibi yargı verilmez: satırda missing (eksik girdi kodları), loopMiss (otomatik kesmenin neden
 * denetlenemediği) dolar; bilinmeyen I ve pct null döner. Eksik cos φ'de cos φ = 1 alt sınırıyla bile sağlanmayan koşul kesin uygunsuzluktur.
 */
const LOAD_MISS = ['U', 'P', 'load', 'guc', 'cos', 'phase', 'eta'];
/** Çizimdeki sembollerin gücü tam okunamadı (electrical.js syncPanel): P alt sınırdır; P sonradan elle değiştirildiyse geçersizdir */
const powerGap = (c) => c._gucEksik != null && +c._gucEksik === (+c.P || 0);
/** Gücü girilmemiş ya da çizimden eksik okunmuş devreler (yedek devre hariç): pano güç toplamı yalnız alt sınırdır */
export const noPower = (pn) => (pn?.circuits || []).filter((c) => !isSpare(c) && (!(+c.P > 0) || powerGap(c)));
/** Satırın şebeke tarafı güç katsayısı: sürücününki (pfIn) motorunkinden düşükse hattın ve kaynağın kVA'sı onunla büyür (net/model.js vfdOfRow kuralı) */
export const supplyCos = (c) => (+c.pfIn > 0 && +c.pfIn < +c.cos && (c.start === 'VFD' || (c.loadType === 'vfd' && (!c.start || c.start === 'DOL'))) ? +c.pfIn : c.cos);
export function computePanel(pn, virtual = []) {
  const rows = [...pn.circuits, ...virtual].map(({ devRec = null, ...c }) => { // devRec: tali pano çıkışının {catalogId, tcc} kaydı (metraj iki kez saymasın diye satıra yazılmaz)
    c.cos = supplyCos(c);
<<<<<<< HEAD
    if (c.busway) c.L = buswayLen(c) ?? c.L;
    const three = c.phase === '3F';
=======
    const noPhase = lacks(c, 'phase'), three = c.phase === '3F' || noPhase; // okunamayan faz: üç fazlı akım alt sınırdır
>>>>>>> 689be25f5fe4939f9147eb11e9273cee0f7d07b8
    const { kind, lim, limT } = rowLimits(pn, c);
    const pe = electricalP(c, kind);
    const np = Math.max(1, Math.round(+c.n || 1)); // paralel kablo sayısı (d2w/dimension; yoksa 1 — eski sonuçlar aynı)
    const vdIn = { phase: three ? 3 : 1, U: three ? pn.U : pn.U1, P: pe.Pel, cosphi: cosGiven(c.cos) ? +c.cos : 1, L: +c.L || 0, mat: c.mat || 'Cu', x: numOr(c.x ?? pn.x, 0.08), parallel: np };
    const r = dropOf(c, vdIn, +c.S || 1.5);
    if (c.loadMode && +c.Imax > r.I) { vdIn.I = +c.Imax; const m = dropOf(c, vdIn, +c.S || 1.5); r.pct = m.pct; r.dU = m.dU; } // başka panonun yükünü de taşıyan işletme modu: %e de o modun akımıyla (BOYUTLANDIR ile aynı)
    const spare = isSpare(c);
    const missing = [];
    if (!lvVolt(vdIn.U) || (+pn.U > 0 && !lvVolt(pn.U))) missing.push('U');
    if (!spare && !(+c.P > 0)) missing.push(c.virtual ? 'load' : 'P');
    else if (c.incomplete) missing.push('load');
    else if (c.netUnk) missing.push('net'); // yük tam, ama beslemeden işletme modunda geçen akım bilinmiyor (kuplaj): üst panonun yük toplamını eksik yapmaz
    else if (powerGap(c)) missing.push('guc');
    if (!spare && !cosGiven(c.cos)) missing.push('cos');
    if (noPhase && !spare) missing.push('phase');
    if (pe.etaMiss && !spare) missing.push('eta');
    const loadUnk = missing.length > 0; // Ib yalnız alt sınır
    // hesaba giren ama kullanılamayan değerler: eksi PE kesiti / reaktans empedansı küçültür
    const zBad = !c.busway && (wrong(c.x ?? pn.x) || wrong(c.Spe));
    if (!c.busway && wrong(c.x ?? pn.x)) missing.push('x');
    if (!c.busway && wrong(c.Spe)) missing.push('Spe');
    if (c.rcd && idnBad(c.rcdIdn)) missing.push('IDN');
<<<<<<< HEAD
    const bwNoX = !!c.busway && !buswayXKnown(c.busway), bwNoR = !!c.busway && !feederBuswayZ(c); // reaktanssız ya da dirençsiz ΔU ve Zs yalnız alt sınırdır
    if (bwNoR) missing.push('bwR'); else if (bwNoX) missing.push('bwX');
    const vdUnk = loadUnk || zBad || bwNoX || bwNoR || (!spare && !(+c.L > 0)) || (!c.busway && !(+c.S > 0));
=======
    const bwNoX = !!r.busway && !buswayXKnown(c.busway); // reaktanssız ΔU ve Zs yalnız alt sınırdır
    if (bwNoX) missing.push('bwX');
    // çizimden okunamayan alanlar (readmark.js): varsayılanla yargı verilmez
    const noMat = !c.busway && matLacks(c), noIn = !(+c.In > 0) && lacks(c, 'In');
    if (noIn) missing.push('In');
    if (noMat) missing.push('mat');
    if (lacks(c, 'rcd') && !c.virtual && !spare && kind === 'priz') missing.push('rcd');
    if ((lacks(c, 'desc') || lacks(c, 'kind')) && !c.kind && !c.virtual && !spare && !kindFromText(c.desc)) missing.push('kind'); // tür ne seçildi ne açıklamadan anlaşılıyor
    const vdUnk = loadUnk || zBad || bwNoX || noMat || (!spare && !(+c.L > 0)) || (!c.busway && !(+c.S > 0));
>>>>>>> 689be25f5fe4939f9147eb11e9273cee0f7d07b8
    if (!(lim > 0)) missing.push('lim');
    const sug = loadUnk || noIn ? null : nextRating(r.I);
    const In = +c.In || sug;
<<<<<<< HEAD
    const dc = { ...c, ...devRec, kind, InUsed: In }, rs = rowRecordState(dc, null, In || catalogRecord(dc.catalogId)?.electrical?.In?.[0] || 1) /* In henüz bilinmese de kaydın Icn'i geçerlidir */, rcn = rs?.state === 'ok' ? breakingCapacity(rs.rec) : null, icn = rcn ?? posOf(c.Icn) /* kayıttan yazılmış ya da elle girilmiş değer */;
    if (!(+c.In > 0)) dc.i2t = null; // I²t tek bir şalterindir: In otomatikken yükle birlikte şalter de değişir
    if (c.ecl) dc.icn3 = class3Icn(c.ecl, icn > 0 ? icn : pn.Icn);
    const ownDev = rowOwnDevice(dc), Ir = overloadSet(ownDev) /* ayarlı şalterde aşırı yük sınırı gövde anma akımı değil Ir'dir */, amp = ampCheck(pn, c, three ? 3 : 2, Ir ?? In);
    let { loop, miss } = rowLoop(pn, dc, In, np, ownDev);
    if (zBad && loop && !loop.tt) { loop = null; miss = 'Z'; }
    const warnIn = !!In && (Ir ?? In) < Math.max(r.I, +c.Imax || 0) - 1e-9;
    const pctBad = !zBad && !missing.includes('U') && lim > 0 && (c.busway || +c.S > 0) && r.pct > lim + 1e-9;
=======
    const dc = { ...c, ...devRec, kind, InUsed: In }, ownDev = rowOwnDevice(dc), Ir = overloadSet(ownDev) /* ayarlı şalterde aşırı yük sınırı gövde anma akımı değil Ir'dir */, amp = ampCheck(pn, c, three ? 3 : 2, Ir ?? In), rs = rowRecordState(dc, null, In || 1); // In henüz bilinmese de kaydın Icn'i geçerlidir
    if (noPhase && amp.okIz === false) amp.okIz = null; // iki yüklü damarda Iz daha büyüktür
    let { loop, miss } = rowLoop(pn, dc, In, np, ownDev);
    if (zBad && loop && !loop.tt) { loop = null; miss = 'Z'; }
    const warnIn = !!In && !lacks(pn, three ? 'U' : 'U1') && (Ir ?? In) < Math.max(r.I, +c.Imax || 0) - 1e-9;
    const pctBad = !zBad && !missing.includes('U') && !missing.includes('load') && !missing.includes('net') && lim > 0 && (c.busway || +c.S > 0) && r.pct > lim + 1e-9;
>>>>>>> 689be25f5fe4939f9147eb11e9273cee0f7d07b8
    const Se = minSection(vdIn, lim);
    const row = { ...c, ...(dc.i2t !== c.i2t ? { i2t: null } : {}), kind, lim, limT, spare, missing, Pel: pe.Pel, eta: pe.eta, etaAssumed: pe.etaAssumed, I: loadUnk && !warnIn ? null : r.I, pct: pctBad || !vdUnk ? r.pct : null, dU: pctBad || !vdUnk ? r.dU : null, ...(r.busway ? { R: r.R, X: r.X } : {}), sug, InUsed: In, ...(Ir ? { IrUsed: Ir } : {}), warnIn, ...amp, loop, loopMiss: spare && !(+c.L > 0) ? null : miss, sys: pn.sys || 'TN-S', Se: loadUnk && !pctBad ? null : Se, Sneed: Math.max(amp.Sin || 0, Se || 0) || null };
    if (zBad || missing.includes('U')) { delete row.pctMax; delete row.pctPh; } // geçersiz x / PE, gerilim: %e gibi en yüklü faz da denetlenemez
    if (In && isMccbRow(row)) { row.mccb = true; row.IiUsed = rowDevice(row).Ii; row.IiAssumed = rowIi(row) == null; }
    if (ownDev) {
      row.ownDev = ownDev;
      const x = ownDev.device.settings?.Ii;
      row.IiUsed = x > 0 ? x * ownDev.device.In : null; row.IiAssumed = assumedIi(ownDev)?.[1] === 10;
    }
    if (rs && rs.state !== 'ok' && !dc.tcc) row.recIssue = { id: rs.id, state: rs.state };
    const misfit = recordMisfits(dc, { three, In: Ir ?? In, Ib: r.I }); if (misfit.length) row.recMisfit = misfit;
    if (icn > 0) { row.icnRec = icn; if (rcn == null) row.icnTyped = true; }
    if (dc.icn3) row.icn3 = dc.icn3;
    if (kind === 'motor' && !c.virtual && In && row.I != null) row.motor = motorCheck(row);
    return row;
  });
  rows.forEach((r, i) => { if (!r.virtual && !String(r.no ?? '')) r.noKey = rowKey(r, i); });
  const phases = { L1: 0, L2: 0, L3: 0 }, phS = { L1: 0, L2: 0, L3: 0 }, phQ = { L1: 0, L2: 0, L3: 0 }; // kW, kVA (akım kVA ile orantılıdır) ve kvar (yalnız faz düşümü)
  let Pk = 0, S = 0;
  for (const r of rows) {
    const P = +r.Pel || 0;
    const Sr = P / Math.max(0.05, cosGiven(r.cos) ? +r.cos : 1); // olanaksız cos φ (14) akımı küçültmez: boş gibi 1, toplam alt sınırdır
    const Qr = Math.sqrt(Math.max(0, Sr * Sr - P * P));
    Pk += P; S += Sr;
    if (r.ph) for (const k of Object.keys(phases)) { phases[k] += P * (r.ph[k] || 0); phS[k] += Sr * (r.phS?.[k] ?? r.ph[k] ?? 0); phQ[k] += r.phQ ? Sr * (r.phQ[k] || 0) : Qr * (r.ph[k] || 0); } // tali pano: gerçek faz payları
    else if (r.phase === '3F') for (const k of Object.keys(phases)) { phases[k] += P / 3; phS[k] += Sr / 3; phQ[k] += Qr / 3; }
    else if (phases[r.phase] !== undefined) { phases[r.phase] += P; phS[r.phase] += Sr; phQ[r.phase] += Qr; }
  }
  let cos = S ? Pk / S : 1;
  const dm = panelDemandOf(pn, rows); // talep profili (src/demand.js); yoksa null → Pt = Pk · ks (eski yol)
  if (dm && dm.cos > 0) cos = dm.cos;
  const ks = posOf(pn.ks) ?? 1; // boş ya da geçersiz eşzamanlılık: 1 (güvenli taraf; çıktıda kullanılan değer yazılır)
  const ksMiss = !dm && lacks(pn, 'ks') && Pk > 0; // çizimde okunamadı: talep en az en büyük devre kadardır, toplam yalnız alt sınır
  const Pt = dm ? dm.Pt : ksMiss ? Math.max(...rows.map((r) => +r.Pel || 0)) : Pk * ks;
  const noU = Pt > 0 && !(lvVolt(pn.U) && lvVolt(pn.U1)); // gerilim girilmemiş: akım ve düşüm bilinmiyor (0 ya da sonsuz değil)
  const It = noU ? null : Pt ? (Pt * 1000) / (Math.sqrt(3) * pn.U * cos) : 0;
  const vals = Object.values(phases), avg = (vals[0] + vals[1] + vals[2]) / 3;
  const unbalance = avg ? ((Math.max(...vals) - Math.min(...vals)) / avg) * 100 : 0;
  // en yüklü faz akımı (talep uygulanmış, faz gerilimi): fazın kendi görünür gücüyle — ortalama cosφ, düşük cosφ'li fazı az gösterir
  const sv = Object.values(phS), kS = S ? Pt / cos / S : 0;
  const Imax = noU ? null : Pt ? (Math.max(...sv) * kS * 1000) / pn.U1 : 0;
  const feedIn = { phase: 3, U: pn.U, P: Pt, cosphi: cos, L: (pn.feeder.busway ? buswayLen(pn.feeder) : +pn.feeder.L) || 0, mat: pn.feeder.mat || 'Cu', x: numOr(pn.x, X_DEFAULT), parallel: Math.max(1, Math.round(+pn.feeder.n || 1)) }, feed = dropOf(pn.feeder, feedIn, +pn.feeder.S || 1);
  // en yüklü fazdaki düşüm (dengesiz yük + nötr akımı); feed.pct dengeli yük değeridir
  // bir fazda farklı cosφ'li yükler: kVA'lar vektörel toplanır (P ve Q ayrı); aynı cosφ'de sv ile özdeştir
  const svT = Object.values(phQ).map((q, i) => { const v = Math.hypot(vals[i], q); return Math.abs(v - sv[i]) <= 1e-9 * sv[i] ? sv[i] : v; });
  // yükü eksik panoda dengesizlik kanıt değildir (eksik yük fazları dengeleyebilir): yalnız dengeli değer alt sınırdır
  const incomplete = rows.filter((r) => r.missing.some((m) => LOAD_MISS.includes(m))).map((r) => rowKey(r));
  const phI = Pk > 0 && It > 0 && !incomplete.length ? { I: svT.map((v) => (3 * It * v) / S), cos: svT.map((v, i) => (v ? vals[i] / v : 1)) } : null; // faz akımları: BOYUTLANDIR denediği kesitte aynı düşümü bulur
  feed.phI = phI;
  const pcts = phI ? phaseDrops({ ...phI, R: feed.R, X: feed.X, U0: pn.U / Math.sqrt(3) }) : [0, 0, 0].fill(It > 0 ? feed.pct : 0);
  feed.ph = { L1: pcts[0], L2: pcts[1], L3: pcts[2] };
  if (pn.netLoad?.I > Math.max(It, Imax) + 1e-9) { // yukarıdaki virtual satırla aynı kural: Σ%e de modun akımıyla
    const m = dropOf(pn.feeder, { ...feedIn, I: pn.netLoad.I }, +pn.feeder.S || 1);
    feed.pct = m.pct; feed.dU = m.dU; for (const k of Object.keys(feed.ph)) feed.ph[k] = Math.max(feed.ph[k], m.pct);
  }
  feed.pctMax = Math.max(feed.pct, ...Object.values(feed.ph));
  if (noU) feed.pct = feed.pctMax = NaN;
  // kesit girilmemiş: 1 mm² varsayımıyla düşüm uydurulmaz (alt sınır 0; Σ%e "kontrol edilemedi" — cumUnk)
  else if (!pn.feeder?.busway && posOf(pn.feeder?.S) == null) { feed.pct = feed.pctMax = 0; feed.ph = { L1: 0, L2: 0, L3: 0 }; }
  // ks tek devrenin kendi akımını azaltmaz: ana şalter, herhangi bir fazdaki en büyük tek devre akımından küçük seçilmez
  let big = null, bigCb = null;
  for (const r of rows) {
    const Ib = rowIb(r);
    if (Ib != null && !(Ib <= (big?.I ?? 0))) big = { I: Ib, no: rowKey(r) };
    const In = r.IrUsed ?? r.InUsed; if (In > (bigCb?.In ?? 0)) bigCb = { In, no: rowKey(r) };
  }
  const Iload = Math.max(It, Imax), Iown = Math.max(Iload, big?.I ?? 0), nl = pn.netLoad || null;
  const Ineed = Math.max(Iown, nl?.I ?? 0);
  const mainAuto = noU ? null : nextRating(Ineed);
  const mainMiss = lacks(pn, 'mainIn');
  const main = +pn.mainIn > 0 ? +pn.mainIn : mainMiss ? null : mainAuto;
  const mainIr = main ? overloadSet(mainOwnDevice(pn, main)) : null, mainSet = mainIr ?? main; // ayarlı ana şalterde de aşırı yük sınırı Ir'dir (devre satırlarıyla aynı kural)
  const feedAmp = main ? ampCheck(pn, pn.feeder, 3, mainSet) : {};
<<<<<<< HEAD
  if ((nl?.unk.length || incomplete.length) && !(+pn.mainIn > 0) && feedAmp.okIz) feedAmp.okIz = null; // ana şalter alt sınır akımla önerildi: In ≤ Iz′ kanıtlanmadı
  const res = { rows, incomplete, ...(noU ? { noU } : {}), ks, phases, phS, phQ, Sk: S, Pk, Pt, cos, It, Imax, unbalance, feed, main, mainAuto, ...(mainIr ? { mainIr } : {}), feedAmp, IbMax: big, warnMain: !!main && mainSet < Ineed - 1e-9, warnMainBy: main && mainSet >= Iload - 1e-9 && mainSet < Iown - 1e-9 ? 'circuit' : main && mainSet >= Iown - 1e-9 && mainSet < Ineed - 1e-9 ? 'mode' : null, warnMainCb: main && bigCb && mainSet < bigCb.In - 1e-9 ? bigCb : null };
=======
  const incomplete = rows.filter((r) => r.missing.some((m) => LOAD_MISS.includes(m))).map((r) => String(r.no));
  if ((nl?.unk.length || incomplete.length || ksMiss) && !(+pn.mainIn > 0) && feedAmp.okIz) feedAmp.okIz = null; // ana şalter alt sınır akımla önerildi: In ≤ Iz′ kanıtlanmadı
  const res = { rows, incomplete, ...(noU ? { noU } : {}), ks: ksMiss ? null : ks, ...(ksMiss ? { ksMiss } : {}), ...(mainMiss ? { mainMiss } : {}), phases, phS, phQ, Sk: S, Pk, Pt, cos, It, Imax, unbalance, feed, main, mainAuto, ...(mainIr ? { mainIr } : {}), feedAmp, IbMax: big, warnMain: !!main && mainSet < Ineed - 1e-9, warnMainBy: main && mainSet >= Iload - 1e-9 && mainSet < Iown - 1e-9 ? 'circuit' : main && mainSet >= Iown - 1e-9 && mainSet < Ineed - 1e-9 ? 'mode' : null, warnMainCb: main && bigCb && mainSet < bigCb.In - 1e-9 ? bigCb : null };
>>>>>>> 689be25f5fe4939f9147eb11e9273cee0f7d07b8
  if (dm) res.demand = dm;
  if (nl) res.netLoad = { ...nl, over: nl.I > Iown + 1e-9 };
  const ms = mainRecordState(pn, main), mi = ms?.state === 'ok' ? breakingCapacity(ms.rec) : null;
  if (ms && ms.state !== 'ok') res.mainRecIssue = { id: ms.id, state: ms.state };
  const mm = recordMisfits({ catalogId: pn.mainCatalogId }, { three: true }); if (mm.length) res.mainMisfit = mm;
  // kesme kapasitesi kaydında en düşük olan cihaz (kA); pano Icn değerinden küçükse denetim onunla yapılır (icnStatus)
  for (const q of [...(mi > 0 ? [{ icn: mi, no: null }] : []), ...rows.filter((r) => r.icnRec > 0).map((r) => ({ icn: r.icnRec, no: rowKey(r), ...(r.icnTyped ? { typed: true } : {}) }))]) { (res.icnDevs ||= []).push(q); if (!(res.icnDev?.icn <= q.icn)) res.icnDev = q; }
  if (posOf(pn.Ze) != null) res.Ik1min = (CMIN * (+pn.U1 || 230)) / +pn.Ze;
  applySelectivity(pn, res);
  applyWithstand(pn, res);
  return res;
}

/**
 * Çok panolu proje: her panonun tali panoları (parent = üst pano adı) üst panoya 3F çıkış devresi olarak eklenir
 * (P = tali panonun talep gücü). Kaynaktan itibaren toplam gerilim düşümü: Σ%e = üst panonun Σ%e'si + besleme %e (+ devre %e).
 * @returns {Map<string, object>} pano adı → sonuç (rows içinde virtual: true satırlar tali pano çıkışlarıdır)
 */
export function computeProject(list, src = null) {
  const scMap = projectShortCircuit(src, list);
  const topo = panelTopology(list);
  // sonuçlar pano adıyla tutulur: aynı adlı iki pano birbirinin yerine geçerdi, bu yüzden hesap yapılmaz
  if (topo.duplicates.length) throw new Error(t('Aynı adlı birden çok pano: {list}. Her panoya farklı bir ad verin.', { list: topo.duplicates.join(', ') }));
  // besleme ağacı: src/netgraph.js (aynı kurallar)
  const byName = topo.byName;
  const memo = new Map(), busy = new Set(), effs = new Map();
  // besleme şekli (sayaç / trafo) kaynağa bağlı: kök panonun değeri tali panolara geçer
  const supplyOf = (pn, depth = 0) => { const par = pn.parent && byName.get(pn.parent); return par && depth < 50 ? supplyOf(par, depth + 1) : pn.supply || ''; };
  // etkin Ze: girilmişse o; değilse
  //  - tali panoda: üst panonun Ze'si + besleme kablosunun faz-PE döngü direnci (c: hotOf; PE kesiti feeder.Spe ya da faz kesiti)
  //  - kök panoda: kaynak/trafo tanımlıysa IEC 60909 faz-PE döngüsü (Dyn, Z(0)T = Z(1)T) + besleme kablosu döngüsü
  const zeMemo = new Map();
  const sysOf = earthingResolver({ list }, panelNet()), alts = altSourceMap(list, panelNet());
  // IT bölümü TN / TT panodan ancak ayırma trafosuyla beslenir: Ze ve Σ%e bu trafonun üzerinden türetilemez
  const sepOf = (pn) => { const par = pn.parent && byName.get(pn.parent); return !!par && (sysOf(pn.name).sys === 'IT') !== (sysOf(par.name).sys === 'IT'); };
  const srcLoop = scMap?.source?.loop || null;
  const netSc = panelScOf(list, src);
  const zeOf = (pn, depth = 0) => {
    if (zeMemo.has(pn.name)) return zeMemo.get(pn.name);
    let z = null, derived = false, metal = false, lack = null, from = pn.Ze !== '' && pn.Ze != null && !isNaN(+pn.Ze) ? 'elle' : null;
    const f0 = pn.feeder || {}, fOk = zInputs(f0, pn.x); // boyu / kesiti eksik beslemede türetilen Ze yalnız alt sınırdır: kullanılmaz
    const typed = from ? posOf(pn.Ze) : null; // 0 ya da eksi döngü empedansı olamaz: denetim yapılmaz, sessizce türetilmez
    if (!from || typed != null) {
      const par = pn.parent && byName.get(pn.parent);
      const up = par && depth < 50 && !sepOf(pn) ? zeOf(par, depth + 1) : null, zp = up?.net ?? up?.z ?? null;
      if (zp != null) metal = !!up.metal;
      const f = pn.feeder || {};
      const bwLoop = feederBuswayZ(f, { loop: true }); // d3b/busbar-fix: bara kanalı beslemesi faz-PE döngüsü
      if (!fOk) { z = null; if (zp != null || up?.lack || (!par && srcLoop)) lack = { pano: pn.name, ...(f0.busway ? { bw: buswayMiss(f0) } : {}), L: f0.busway ? buswayLen(f0) == null : !(given(f0.L) && +f0.L >= 0), S: !f0.busway && posOf(f0.S) == null }; } // kaynak verisi var, yalnız bu besleme eksik
      else if (zp == null && up?.lack) lack = up.lack;
      else if (zp != null && bwLoop) { z = zp + zMag(bwLoop); derived = true; from = 'üst pano'; }
      else if (zp != null) {
        z = zp + zMag(cableLoopZ({ L: f.L, S: f.S, Spe: f.Spe, mat: f.mat, x: numOr(pn.x, 0.08), n: f.n, c: hotOf(f) })); derived = true; from = 'üst pano';
      } else if (!par && srcLoop) {
        z = zMag(zAdd(srcLoop, bwLoop || cableLoopZ({ L: f.L, S: f.S, Spe: f.Spe, mat: f.mat, x: numOr(pn.x, 0.08), n: f.n, c: hotOf(f) }))); derived = true; metal = true; from = 'IEC 60909';
      }
    }
    // girilen Ze, ağdan hesaplanandan belirgin küçükse otomatik kesmede büyük olan kullanılır ve uyuşmazlık söylenir (BOYUTLANDIR ile aynı kural);
    // IT'de Ze ikinci arıza döngüsüdür, ağ değeriyle karşılaştırılmaz
    let net = null;
    if (typed != null) {
      if (z != null && z - typed > 0.05 * z && sysOf(pn.name).sys !== 'IT') net = z; else metal = false;
      z = typed; derived = false; from = 'elle';
    }
    const r = { z, net, derived, from, metal, lack: z == null ? lack : null, bad: from === 'elle' ? z == null : !!(pn.parent && byName.has(pn.parent) && !(depth >= 50) && zeOf(byName.get(pn.parent), depth + 1).bad) };
    zeMemo.set(pn.name, r);
    return r;
  };
<<<<<<< HEAD
  const ikChainOk = (pn, depth = 0) => { const f = pn.feeder || {}, par = pn.parent && byName.get(pn.parent); return (f.busway ? !!feederBuswayZ(f) : (posOf(f.S) != null && !wrong(f.L) && !wrong(pn.x))) && (!par || depth >= 50 || ikChainOk(par, depth + 1)); };
  const ikUp = (pn, depth = 0) => { const f = pn.feeder || {}, par = pn.parent && byName.get(pn.parent); return (f.busway ? buswayMiss(f) : given(f.L) ? null : 'L') || (par && depth < 50 ? ikUp(par, depth + 1) : null); }; // zincirde boyu ('L') ya da X′'ü ('X') eksik besleme: Ik3 yalnız üst sınır
=======
  const ikChainOk = (pn, depth = 0) => { const f = pn.feeder || {}, par = pn.parent && byName.get(pn.parent); return (!!f.busway || (!matLacks(f) && posOf(f.S) != null && !wrong(f.L) && !wrong(pn.x))) && (!par || depth >= 50 || ikChainOk(par, depth + 1)); };
  const ikLenOk = (pn, depth = 0) => { const f = pn.feeder || {}, par = pn.parent && byName.get(pn.parent); return (!!f.busway || given(f.L)) && (!par || depth >= 50 || ikLenOk(par, depth + 1)); };
>>>>>>> 689be25f5fe4939f9147eb11e9273cee0f7d07b8
  let loads = null;
  const calc = (pn) => {
    if (memo.has(pn.name)) return memo.get(pn.name);
    if (busy.has(pn.name)) throw new Error(t('Pano besleme döngüsü: {name}', { name: pn.name }));
    busy.add(pn.name);
    const kids = topo.kids(pn);
<<<<<<< HEAD
    const virtual = kids.map((c) => { const r = calc(c); return { no: '→' + c.name, desc: tOut('{name} besleme', { name: c.name }), phase: '3F', ...(r.incomplete.length ? { incomplete: true } : {}), ...(r.netLoad?.unk.length ? { netUnk: r.netLoad.unk } : {}), P: +r.Pt.toFixed(3), cos: +r.cos.toFixed(3), L: c.feeder.L, S: c.feeder.S, cable: c.feeder.cable, ...(c.feeder.ins ? { ins: c.feeder.ins } : {}), mat: c.feeder.mat || 'Cu', x: c.x, ...(c.feeder.Spe ? { Spe: c.feeder.Spe } : {}), ...(c.feeder.SN ? { SN: c.feeder.SN } : {}), ...(c.feeder.i2t && +c.feeder.In > 0 ? { i2t: c.feeder.i2t } : {}), ...(c.feeder.ecl ? { ecl: c.feeder.ecl } : {}), ...(c.feeder.Icn ? { Icn: c.feeder.Icn } : {}), ph: r.Pk > 0 ? Object.fromEntries(Object.entries(r.phases).map(([k, v]) => [k, v / r.Pk])) : null, phS: r.Sk > 0 ? Object.fromEntries(Object.entries(r.phS).map(([k, v]) => [k, v / r.Sk])) : null, phI: r.feed.phI, ...(r.feed.pctMax > r.feed.pct + 5e-4 ? { pctMax: r.feed.pctMax, pctPh: ['L1', 'L2', 'L3'].find((k) => r.feed.ph[k] === r.feed.pctMax) } : {}), ...(r.Sk > 0 ? { phQ: Object.fromEntries(Object.entries(r.phQ).map(([k, v]) => [k, v / r.Sk])) } : {}), Imax: Math.max(r.It, r.Imax, r.netLoad?.I ?? 0), ...(r.netLoad?.I > Math.max(r.It, r.Imax) + 1e-9 ? { loadMode: r.netLoad.mode } : {}), curve: c.feeder.curve || MAIN_CURVE, In: +c.feeder.In || r.main || 0, ...(c.feeder.devKind ? { devKind: c.feeder.devKind } : {}), ...(given(c.feeder.Ii) ? { Ii: c.feeder.Ii } : {}), ...(c.feeder.catalogId || c.feeder.tcc ? { devRec: { catalogId: c.feeder.catalogId, tcc: c.feeder.tcc } } : {}), rcd: false, virtual: true, ...(r.incomplete.length && !(+c.feeder.In || +c.mainIn) ? { inLow: true } : {}), ...(c.feeder.busway ? { busway: c.feeder.busway } : {}), method: c.feeder.method, Iz: c.feeder.Iz, ...(+c.feeder.n > 1 ? { n: Math.round(+c.feeder.n) } : {}) }; });
=======
    const virtual = kids.map((c) => { const r = calc(c); return { no: '→' + c.name, desc: tOut('{name} besleme', { name: c.name }), phase: '3F', ...(r.incomplete.length || r.ksMiss ? { incomplete: true } : {}), ...(r.netLoad?.unk.length ? { netUnk: r.netLoad.unk } : {}), P: +r.Pt.toFixed(3), cos: +r.cos.toFixed(3), L: c.feeder.L, S: c.feeder.S, cable: c.feeder.cable, ...(c.feeder.ins ? { ins: c.feeder.ins } : {}), mat: c.feeder.mat || (matLacks(c.feeder) ? '' : 'Cu'), x: c.x, ...(c.feeder.Spe ? { Spe: c.feeder.Spe } : {}), ph: r.Pk > 0 ? Object.fromEntries(Object.entries(r.phases).map(([k, v]) => [k, v / r.Pk])) : null, phS: r.Sk > 0 ? Object.fromEntries(Object.entries(r.phS).map(([k, v]) => [k, v / r.Sk])) : null, ...(r.Sk > 0 ? { phQ: Object.fromEntries(Object.entries(r.phQ).map(([k, v]) => [k, v / r.Sk])) } : {}), Imax: Math.max(r.It, r.Imax, r.netLoad?.I ?? 0), ...(r.netLoad?.I > Math.max(r.It, r.Imax) + 1e-9 ? { loadMode: r.netLoad.mode } : {}), curve: c.feeder.curve || (lacks(c.feeder, 'curve') ? '' : MAIN_CURVE), In: +c.feeder.In || (lacks(c.feeder, 'In') || (r.mainMiss && !given(c.feeder.In)) ? '' : r.main || 0), ...(c.feeder.read || r.mainMiss ? { read: { lack: [...(c.feeder.read?.lack || []), ...(r.mainMiss ? ['In'] : [])] } } : {}), ...(c.feeder.devKind ? { devKind: c.feeder.devKind } : {}), ...(given(c.feeder.Ii) ? { Ii: c.feeder.Ii } : {}), ...(c.feeder.catalogId || c.feeder.tcc ? { devRec: { catalogId: c.feeder.catalogId, tcc: c.feeder.tcc } } : {}), rcd: false, virtual: true, ...(c.feeder.busway ? { busway: c.feeder.busway } : {}), method: c.feeder.method, Iz: c.feeder.Iz, ...(+c.feeder.n > 1 ? { n: Math.round(+c.feeder.n) } : {}) }; });
>>>>>>> 689be25f5fe4939f9147eb11e9273cee0f7d07b8
    let ze = zeOf(pn);
    const sc = scMap?.get(pn.name)?.sc || null;
    // beslemenin kesiti ya da empedans girdisi geçersizse zincirden gelen Ik3 küçük kalabilir: kullanılmaz (boy eksikse Ik3 büyük çıkar, güvenli taraf)
    let ik3Auto = !(+pn.Ik3 > 0) && sc && ikChainOk(pn);
    const eff = { ...pn };
    const earth = sysOf(pn.name);
    // ağdaki en elverişsiz mod (ör. yalnız jeneratör): döngü empedansı zincirdekinden büyükse otomatik kesmede o geçerlidir
    const nk = netSc?.get(pn.name) || null, zn = nk?.Ik1min > 0 && earth.sys !== 'IT' ? (CMIN * (+pn.U1 || 230)) / nk.Ik1min : null;
    if (zn != null && ze.z != null && zn > (ze.derived ? 1 + 1e-6 : 1.05) * (ze.net ?? ze.z)) { if (ze.derived) { eff.ZeIk = ze.z; ze = { ...ze, z: zn, from: 'IEC 60909', mode: nk.modeMin || '?' }; } else ze = { ...ze, net: zn }; }
    const alts0 = alts.get(pn.name), zAlt = alts0?.length && ze.z != null && zn > (ze.net ?? ze.z) ? zn : null; // başka kaynak besleyebiliyorsa %5 payı tanınmaz (yalnız uyuşmazlık uyarısı içindir)
    if (ze.derived) eff.Ze = ze.z; else if (ze.net != null) { eff.Ze = ze.net; eff.ZeIk = ze.z; } // ZeIk: en büyük akım denetimleri (kesme kapasitesi, seçicilik) girilen küçük değerle
    if (zAlt) { eff.ZeIk ??= ze.z; eff.Ze = zAlt; }
    const alt = altUnproven(alts0, nk?.srcOk, earth.sys, nk?.srcWhy);
    eff.sys = earth.sys; eff.zeMetal = ze.metal; eff.altSrc = alt.length > 0; eff.altAny = !!alts0?.length;
    eff.supply = supplyOf(pn);
    eff.netLoad = loads?.get(pn.name) || null;
    if (ik3Auto) eff.Ik3 = +(sc.Ik3 / 1000).toFixed(3); else if (sc && ikChainOk(pn)) eff.Ik3Net = sc.Ik3 / 1000; // elle girilen Ik3 zincirdekinden küçükse seçicilik büyüğüyle değerlendirilir (panelIk)
    // kaynak verisi eksikse ağın Ik3'ü (kaynak empedansı 0) yalnız üst sınırdır: panoya girilen Ik3'ün yerine geçip kesin uygunsuzluk vermez
    const bound = !!nk?.unk && !ik3Auto && +pn.Ik3 > 0 && !(nk.Ik3max > 0 && nk.Ik3max / 1000 <= +pn.Icn);
    const netMax = !bound ? nk?.Ik3max : nk.conv != null ? Math.max(+pn.Ik3 * 1000 + nk.conv, nk.convIsl || 0) : null;
    let ikNet = netMax > 0 && +eff.Ik3 > 0 && netMax / 1000 > (ik3Auto ? 1 + 1e-6 : 1.05) * +eff.Ik3 ? +(netMax / 1000).toFixed(3) : null;
    if (ikNet) eff.Ik3 = ikNet;
    // kaynak verisi girilmemiş mod: zincirdeki Ik3 yalnız alt sınırdır; Icn'i aşmıyorsa uygunluk kanıtı değildir
    let res = computePanel(eff, virtual), ikUnk = false;
    // %5 payı yalnız elle girilen değerle hesap arasındaki uyuşmazlık içindir: ağdaki akım Icn'i aşıyorsa pay tanınmaz (nk.unk: üst sınır kanıt değildir)
    if (!ikNet && !ik3Auto && netMax / 1000 > +eff.Ik3 && (bound || !nk?.unk) && icnStatus(pn, { ...res, Ik3: +eff.Ik3 }).ok && icnStatus(pn, { ...res, Ik3: netMax / 1000 }).ok === false) {
      eff.Ik3 = ikNet = +(netMax / 1000).toFixed(3); res = computePanel(eff, virtual);
    }
    const miss = nk?.srcMiss?.length ? nk.srcMiss : null; // akımı hesaplanamayan ek kaynak: girilen ya da hesaplanan Ik3 onu kapsamaz, yalnız alt sınırdır
    const ikLow = nk?.unk && ikNet ? (ik3Auto ? sc.Ik3 / 1000 : +pn.Ik3) : +eff.Ik3; // verisi eksik kaynakla bulunan ağ akımı üst sınırdır, alt sınır sayılmaz
    if (miss && ikLow > 0) { eff.IkMin = +(ikLow * 1000).toFixed(0); res = computePanel(eff, virtual); } // seçicilik de alt sınır akımla "tam" yazılmaz
    if ((miss || (nk?.unk && (ik3Auto || (bound && nk.conv == null)))) && icnStatus(pn, { ...res, Ik3: +eff.Ik3 || null }).ok !== false) {
      const own = nk.unk && ik3Auto ? +(sc.Ik3 / 1000).toFixed(3) : null; // eksik veriyle bulunan üst sınır (ör. 245 kA) kesin sonucu örtmesin: proje kaynağı tek başına Icn'i aşıyorsa uygunsuzdur
      if (own && icnStatus(pn, { ...res, Ik3: own }).ok === false) { eff.Ik3 = own; ikNet = null; } else { ikUnk = true; ik3Auto = false; eff.Ik3 = ''; }
      res = computePanel(eff, virtual);
    }
    res.rootFeed = !(pn.parent && byName.has(pn.parent)); // beslemesi üst panoda satır olarak denetlenmiyor
    if (!res.rootFeed) res.feedLim = numOr(byName.get(pn.parent).limit, VD_DEFAULTS.limit); // beslemenin sınırı üst panonunkidir (rowLimits)
    if (!res.rootFeed) res.upSys = sysOf(pn.parent).sys; // besleme hattının PEN denetimi
    res.itRoot = earth.sys === 'IT' && (res.rootFeed || sysOf(pn.parent).sys !== 'IT'); // IT bölümünün başladığı pano: yalıtım izleme burada aranır
    if (+pn.mainRcd > 0) res.rcdDown = rcdDownstream(pn.name, list, sysOf); // ana KAK tipi tali panoların devrelerine göre de denetlenir
    res.Ze = ze.z; res.zeNet = ze.net; res.zeDerived = ze.derived; res.zeFrom = ze.from; if (ze.mode) res.zeMode = ze.mode; res.zeBad = ze.bad; res.zeLack = ze.lack ?? null; res.zeMetal = ze.metal; res.sys = earth.sys; res.sysAssumed = !!earth.assumed; res.sc = sc; res.supply = eff.supply;
    res.Ik1min = ze.z > 0 ? (CMIN * (+pn.U1 || 230)) / (zAlt ?? ze.net ?? ze.z) : null; res.ik3Auto = !!ik3Auto || !!ikNet; res.Ik3 = +eff.Ik3 || null;
    if (ikNet) { res.IkNet = ikNet; if (nk.mode && !bound) res.ik3Mode = nk.mode; res.ipNet = nk.ipmax > 0 && !bound ? +(nk.ipmax / 1000).toFixed(3) : null; }
    // elle girilen Ik3 zincirde hesaplanandan küçükse Icn, hesaplanan değere de yetmedikçe "uygun" değildir (icnStatus why 'net')
    if (!ik3Auto && !ikNet && res.Ik3 > 0 && sc?.Ik3 / 1000 > (1 + 1e-6) * res.Ik3 && ikChainOk(pn)) res.ik3Net = sc.Ik3 / 1000;
    if (ikUnk) res.IkUnk = true;
    if (ik3Auto && !ikNet && ikUp(pn)) res.ik3Upper = ikUp(pn);
    // ağdan gelen akım da yolundaki kablonun boyu eksikse üst sınırdır; bilinen Ik3 (girilen ya da eksiksiz zincir) tek başına Icn'i aşıyorsa uygunsuzluk kesindir
    else if (ikNet && nk.missing?.length && icnStatus(pn, { ...res, Ik3: ik3Auto ? (ikUp(pn) ? null : sc.Ik3 / 1000) : +pn.Ik3 }).ok !== false) res.ik3Upper = 'L';
    if (miss) { res.srcMiss = miss; res.IkMin = eff.IkMin ?? null; if (ikUnk && +pn.Ik3 > 0) res.ik3Typed = +pn.Ik3; }
    if (nk?.unk) res.netSrcUnk = true; // panoya Ik3 girmek yetmez: ağ zarfı proje kaynağının verisini ister (icnWhy)
    if (alt.length) { res.altSrc = alt.map((s) => s.name); res.altMiss = alt; for (const r of res.rows) if (r.loopMiss === 'SRC') r.altMiss = alt; }
    if (ze.metal && ze.derived && srcLoop) { const a = [...(posOf(src?.SkQ) == null ? ['SkQ'] : []), ...(posOf(src?.Pk) == null ? ['Pk'] : [])]; if (a.length) res.srcAssume = a; } // girilmemiş kaynak verisi: Ze olduğundan küçük çıkabilir
    res.ZeIk = eff.ZeIk ?? ze.z; // en büyük akımın döngüsü (ağdaki en küçük akım değil)
    busy.delete(pn.name);
    memo.set(pn.name, res); effs.set(pn.name, eff);
    return res;
  };
  for (const p of list) calc(p);
  loads = panelLoadOf(list, src, memo);
  if (loads && loads.size !== 0) { memo.clear(); for (const p of list) calc(p); } // ana şalter değişince üst panonun çıkışı ve seçicilik de değişir
  memo.scSource = scMap?.source || null;
  sourceLoad(topo, src, memo, loads?.trafo || []);
  // kümülatif gerilim düşümü (yukarıdan aşağı)
  const cum = (pn, depth = 0) => {
    const r = memo.get(pn.name);
    if (r.cumFeed != null) return r.cumFeed;
    const par = pn.parent && byName.get(pn.parent);
    r.cumFeed = (par && depth < 50 ? cum(par, depth + 1) : 0) + r.feed.pct;
    const up = par ? memo.get(par.name)?.cumPh : null;
    r.cumPh = Object.fromEntries(['L1', 'L2', 'L3'].map((k) => [k, (up?.[k] || 0) + Math.max(0, r.feed.ph ? r.feed.ph[k] : r.feed.pct)]));
    r.cumFeedMax = Math.max(r.cumFeed, ...Object.values(r.cumPh));
    // besleme boyu ya da yükü eksikse Σ%e yalnız alt sınırdır: aşıyorsa kesin uygunsuz, aşmıyorsa denetlenemedi
    const upUnk = par ? memo.get(par.name)?.cumUnk : null;
    r.cumUnk = upUnk || (r.incomplete.length || r.ksMiss ? 'load' : feedDropMiss(pn)) || (sepOf(pn) ? 'sep' : r.netLoad?.unk.length ? 'net' : null);
    if (r.cumUnk === 'net') r.cumNet = upUnk ? memo.get(par.name).cumNet : r.netLoad.unk;
    for (const row of r.rows) {
      const pct = row.pct ?? 0, sum = r.cumFeed + pct;
      // tali pano beslemesinin kendi düşümü de dengesizdir: toplam faz faz alınır (BOYUTLANDIR ölçüt 4 ile aynı)
      const own = row.virtual ? memo.get(String(row.no).slice(1))?.feed?.ph : null, phSum = own ? Object.keys(r.cumPh).map((k) => [k, r.cumPh[k] + Math.max(0, own[k])]) : [];
      const max = Math.max(sum, ...(own ? phSum.map((x) => x[1]) : [(r.cumPh[row.phase] ?? r.cumFeedMax) + pct])); // faz dengesizliğiyle
      const over = row.limT > 0 && max > row.limT + 1e-9;
      const unk = !row.spare && (row.pct == null || !!r.cumUnk);
      const phs = Object.keys(r.cumPh), k = phSum.find((x) => x[1] === max)?.[0] ?? (r.cumPh[row.phase] != null ? row.phase : phs.reduce((a, b) => (r.cumPh[b] > r.cumPh[a] ? b : a)));
      row.cum = unk && !over ? null : sum;
      row.cumMax = unk && !over ? null : max;
      row.cumPhase = row.cumMax > sum + 5e-4 ? k : null; // sınırla karşılaştırılan (belirleyici) faz; null: dengeli değer belirler
      if (row.cum == null && r.cumUnk === 'net' && row.pct != null) row.cumLow = sum; // yalnız alt sınır: yük akışı penceresindeki karşılaştırma sütunu
      row.cumMiss = unk && !over && row.limT > 0 ? r.cumUnk || 'pct' : null;
    }
    return r.cumFeed;
  };
  for (const p of list) cum(p);
  lineLoad(list, memo, loads?.ib);
  // Ik3 zinciri motorsuzdur: aynı kaynaktaki 3 fazlı motorların katkısının üst sınırı Σ c·kst·IrM (empedanslar yok sayılır) [kA]
  let mot = 0;
  for (const p of list) for (const r of memo.get(p.name).rows) if (r.motor && r.phase === '3F') mot += r.motor.IkSrc;
  for (const p of list) { const r = memo.get(p.name); r.IkMotor = r.ik3Auto && mot > 0 ? ((+src?.c || 1.1) * mot) / 1000 : 0; }
  // tali pano ana şalteri ↔ üst panodaki çıkış cihazı
  for (const p of list) {
    const par = p.parent && byName.get(p.parent);
    if (!par) continue;
    const rp = memo.get(par.name), rc = memo.get(p.name);
    const v = rp.rows.find((x) => x.virtual && x.no === '→' + p.name);
    if (v) sameFeederIz(p, rc, v);
    if (!v?.InUsed || !rc.main || lacks(v, 'curve') || lacks(p, 'mainCurve')) continue;
    const up = rowSelDevice(feederRow(v, p), 'C');
    rc.mainSel = selAt(up, mainSelDevice(p, rc.main), rc.IkMin ? null : panelIk(rc.ik3Auto || rc.IkUnk ? { ...p, Ik3: rc.Ik3 } : { ...p, Ik3Net: rc.ik3Net }, rc.ZeIk), panelIkLow(p, rc.ZeIk), rc.IkMin, +p.U || null);
    rc.mainSelUp = t('{name} çıkışı {dev}', { name: par.name, dev: up.parametric ? selDeviceText(up) : rowDeviceText(v, 'C') });
  }
  for (const p of list) applyWithstand(effs.get(p.name), memo.get(p.name), memo.get(p.name).IkMotor, byName); // motor katkısı ve besleme satırının cihazı ancak burada bilinir
  return memo;
}

/** Ağ modelinin ek kaynakları: {ad: bağlı bara (pano) adı, küçük harf} */
const netSources = (kinds) => (panelNet()?.sources || []).filter((s) => kinds.includes(s?.kind)).map((s) => ({ ...s, ad: String(s.bus ?? '').replace(/^P:/, '').toLocaleLowerCase('tr-TR') }));
const lowName = (p) => String(p.name).toLocaleLowerCase('tr-TR');
/**
 * Trafoların toplam yüklenmesi (res.trafo = {Sr, S, P, names, unk, phase?, S1?, P1?}, kVA / kW; phase: üç faz toplamından ağır yüklü faz), beslediği kök panolara yazılır. Aynı barada birleşen trafolar (paralel, kapalı
 * kuplaj) tek kümedir: ΣP > ΣSr kesin aşırı yüktür; payın trafolar arasında dağılımı yalnız YUKAKISI ile bulunur. Kümede gücü bilinmeyen kaynak varsa
 * (AG şebeke bağlantısı, Sr girilmemiş trafo) unk: bilinen gücün aşılması kesin aşırı yük değildir, denetlenemez. Panolar arası eşzamanlılık uygulanmaz.
 * modes: işletme modlarının trafo yükleri (loadflow.js panelNetLoad .trafo); en elverişsizi res.trafoMode'a yazılır.
 */
function sourceLoad(topo, src, memo, modes) {
  const srcs = netSources(['grid', 'mvtrafo', 'trafo']).filter((s) => s.role !== 'backup').map((s) => ({ ...s, ad: s.ad.replace(/^n:/, '') })); // ek bara: N:ad
  const treeOf = new Map(), rootAd = new Set(topo.roots.map(lowName)), walk = (p, r, depth = 0) => { treeOf.set(lowName(p), r); if (depth < 50) for (const c of topo.kids(p)) walk(c, r, depth + 1); };
  for (const p of topo.roots) walk(p, lowName(p));
  const up = new Map(), find = (k) => { while (up.has(k)) k = up.get(k); return k; }, join = (a, b) => { a = find(a); b = find(b); if (a !== b) up.set(a, b); };
  const bus = (ad) => `b:${treeOf.get(ad) ?? ad}`, busOf = (v) => bus(String(v ?? '').replace(/^[PN]:/, '').toLocaleLowerCase('tr-TR')), PROJ = 's:';
  // kök panonun ana şalterini devralan kaynak (src/net/model.js buildNetModel ile aynı kural): proje trafosu o panoyu beslemez
  const taken = new Set();
  for (const s of srcs) if (rootAd.has(s.ad) && !taken.has(s.ad) && (s.sw?.id ? s.sw.id.toLocaleLowerCase('tr-TR') === `m:${s.ad}` : rootAd.size - taken.size > 1)) taken.add(s.ad);
  for (const ad of rootAd) if (!taken.has(ad)) join(bus(ad), PROJ);
  for (const c of panelNet()?.couplings || []) if (c?.normal === 'closed') join(busOf(c.a), busOf(c.b));
  const loaded = topo.roots.filter((p) => memo.get(p.name)?.Pt > 0), Sp = posOf(src?.Sr);
  const put = (roots, Sr, unk) => {
    const sum = (f) => roots.reduce((s, p) => s + f(memo.get(p.name)), 0);
    const trafo = { Sr, S: sum((r) => r.Pt / Math.max(0.05, r.cos || 1)), P: sum((r) => r.Pt), names: roots.map((p) => p.name), unk };
    Object.assign(trafo, worstPhase(roots.map((p) => phaseDemand(memo.get(p.name))).reduce((a, x) => a.map((v, i) => v + x[i])), trafo.S));
    for (const p of roots) memo.get(p.name).trafo = trafo;
  };
  for (const g of new Set(loaded.map((p) => find(bus(lowName(p)))))) {
    const roots = loaded.filter((p) => find(bus(lowName(p))) === g), Srs = srcs.filter((s) => find(bus(s.ad)) === g).map((s) => (s.kind === 'grid' ? null : posOf(s.params?.Sr))), proj = find(PROJ) === g;
    if (proj) Srs.push(Sp);
    const known = Srs.filter((x) => x != null);
    if (known.length) put(roots, known.reduce((a, x) => a + +x, 0), known.length < Srs.length);
  }
  for (const m of modes) for (const name of m.names) { const r = memo.get(name); if (r && trafoRank(m) > trafoRank(r.trafoMode)) r.trafoMode = m; }
}

/** Aynı besleme kablosu iki yerde denetlenir (tali panonun besleme satırı, üst panonun çıkış satırı): ortam koşulu farklıysa küçük Iz′ ikisinde de geçerlidir */
function sameFeederIz(p, rc, v) {
  const a = rc.feedAmp, IzP = v.IzC;
  if (a?.IzC == null || IzP == null) return;
  const open = (x) => !!(x.kgMissing || x.kgOut || x.izMiss?.length), F = ['kgMissing', 'kgOut', 'izMiss'], miss = [a, v].find(open), flags = miss && Object.fromEntries(F.map((k) => [k, miss[k]]));
  const close = () => { if (flags) for (const x of [a, v]) if (!open(x)) { Object.assign(x, flags); if (x.okIz) x.okIz = null; } }; // bir ucun düzeltme girdisi eksikse küçük Iz′ de yalnız üst sınırdır
  if (a.IzC === IzP) return close();
  if (a.IzC < IzP) { const q = ampCheck(p, p.feeder, 3, v.IrUsed ?? v.InUsed); Object.assign(v, q); v.Sneed = Math.max(q.Sin || 0, v.Se || 0) || null; } else {
    for (const k of ['Iz', 'IzC', 'kt', 'kg', 'ksoil', 'method', 'kgMissing', 'kgOut', 'izMiss']) a[k] = v[k];
    a.okIz = rc.main ? judge((rc.mainIr ?? rc.main) <= IzP + 1e-9, open(v)) : null;
  }
  close();
}

/** Tali pano çıkışının satırı, besleme kaydının katalog ve TCC alanlarıyla (metraj satırlarında iki kez sayılmasın diye cetvel satırına yazılmaz) */
export const feederRow = (v, pn) => ({ ...v, catalogId: pn.feeder?.catalogId, tcc: pn.feeder?.tcc });
/** Seçicilik görünümlerinin (PANO, BOYUTLANDIR, TCC, ARIZASIM) ortak ana şalter cihazı: katalog kaydı, yoksa mainDeviceSel */
export const mainSelDevice = (pn, In, catalog = null) => mainOwnDevice(pn, In, catalog) || mainDeviceSel(pn, In);
/** Ana şalter cihaz tanımı */
export const mainDevice = (pn, In) => ({ ...mainLet(pn, mainOwnDevice(pn, In) ? undefined : null /* tür ya da eğri değişmişse kaydın Icn'i bu şalterin değildir */), ...(isMccbMain(pn, In) ? { kind: 'MCCB', In, Ii: mainIiOf(pn, In) ?? 10 * In } : { kind: 'MCB', curve: pn.mainCurve || MAIN_CURVE, In }) });
/** Üst cihaz olarak seçicilik: kompakt şalterde (elle seçilmiş ya da 125 A üstü) Ii girilmemişse güvenli taraf (rowDeviceLow ile aynı kural) */
export const mainDeviceLow = (pn, In) => { const d = mainDevice(pn, In); return d.kind === 'MCB' || mainIiOf(pn, In) != null ? d : { ...d, Ii: iiLowX(pn.mainCurve || MAIN_CURVE) * In }; };
/** Seçicilik görünümlerinin ortak ana şalter cihazı (rowDeviceSel ile aynı kural): Ii girilmemişse IiLo…Ii kabul aralığıyla */
export const mainDeviceSel = (pn, In) => { const d = mainDevice(pn, In); return d.kind === 'MCB' || mainIiOf(pn, In) != null ? d : { ...d, IiLo: mainDeviceLow(pn, In).Ii }; };
/** Yalnız Ze'den bulunan Ik1 = U0/Ze (A): en büyük kısa devre akımının alt sınırıdır; "uygun" kanıtı olamaz, yalnız uygunsuzluğu gösterir */
export const panelIkLow = (pn, Ze) => (Ze != null && +Ze > 0 ? (pn.U1 || 230) / +Ze : null);
/** Pano baralarındaki en büyük kısa devre akımı (A): Ik3 biliniyorsa o ile U0/Ze'nin büyüğü; Ik3 bilinmiyorsa null (panelIkLow yalnız alt sınır) */
export function panelIk(pn, Ze) {
  return +pn.Ik3 > 0 ? Math.max(+pn.Ik3 * 1000, +pn.Ik3Net > +pn.Ik3 * (1 + 1e-6) ? pn.Ik3Net * 1000 : 0, panelIkLow(pn, Ze) ?? 0) : null;
}
/** Panonun Ik'siyle seçicilik; Ik3 bilinmiyorsa "tam" denmez, alt sınır Is'yi aşıyorsa kısmi olduğu kesindir */
function selAt(up, dn, Ik, ze, min, Un) {
  const low = Math.max(ze ?? 0, min ?? 0);
  const s = selectivity(up, dn, Ik, { Un });
  return Ik == null && low > s.Is && s.level === 'kısmi?' && s.reason !== 'Ik' ? { ...s, level: 'kısmi', Ik: low, ikLow: min >= low ? 'min' : 'Ze' } : s;
}
/** BOYUTLANDIR ile ortak iki denetim (src/net/withstand.js): kablonun kısa devre dayanımı row.wst (IEC 60364-4-43 434.5.2) ve I2 ≤ 1,45·Iz′ row.i2 (433.1); yedekte yok. mot: motor katkısının üst sınırı (kA) */
function applyWithstand(pn, res, mot = 0, kids = null) {
  const Z = pn.ZeIk ?? pn.Ze, Ze = Z === '' || Z == null ? null : +Z;
  const Ik = pn.IkMin ? null : panelIk(pn, Ze), IkLow = Math.max(panelIkLow(pn, Ze) ?? 0, pn.IkMin ?? 0) || null;
  const redN = reducedNeutral(pn, kids);
  for (const r of res.rows) if (!r.spare) {
    const kid = r.virtual ? kids?.get(String(r.no).slice(1)) : null, row = kid ? feederRow(r, kid) : r;
    r.wst = rowWithstand({ pn, row, Ik, IkLow, IkTop: Ik && mot > 0 ? Ik + mot * 1000 : null, src: !!pn.IkMin, redN }); r.i2 = rowI2(row);
  }
}
/** Her devre için ana şaltere göre seçicilik */
function applySelectivity(pn, res) {
  const Z = pn.ZeIk ?? pn.Ze, Ze = Z === '' || Z == null ? null : +Z;
  res.IkLow = panelIkLow(pn, Ze);
  if (!res.main) return;
  const up = mainSelDevice(pn, res.main);
  const Ik = pn.IkMin ? null : panelIk(pn, Ze); // IkMin: akımı hesaplanmayan kaynak ya da işletme modu var, bilinen Ik3 yalnız alt sınır
  res.Ik = Ik;
  if (lacks(pn, 'mainCurve')) return; // ana şalterin eğrisi çizimde okunamadı: seçicilik bilinmiyor
  for (const r of res.rows) if (r.InUsed && !lacks(r, 'curve')) {
    const dn = rowSelDevice(r), s = selAt(up, dn, Ik, res.IkLow, pn.IkMin, +pn.U || null);
    r.sel = up.parametric || dn.parametric ? { ...s, devs: [up, dn] } : s; // kendi kaydı kullanılan cihaz metinde adıyla yazılır
  }
}

/** Iz′ neden hesaplanamadı (t: arayüz çevirmeni, raporda tOut) */
export function izWhy({ mat, ins, method, S }, t) {
  if ((mat || 'Cu') !== 'Cu') return t('Al iletken');
  if (!hasTable(ins)) return t('60 °C kauçuk yalıtım (H05RN/H07RN): IEC 60364-5-52 tablosu yok');
  if (!(+S > 0)) return t('kesit girilmemiş');
  return t('{method} yönteminde {s} mm² için tablo değeri yok', { method, s: S });
}

/**
 * Iz kontrolü: Ib ≤ In ≤ Iz' (MCB/kompakt şalterde I2 ≤ 1,45·In olduğundan I2 ≤ 1,45·Iz koşulu da sağlanır).
 * Gruplama katsayısı bilinmiyorsa (kgMissing / kgOut) IzC üst sınırdır: okIz ancak false ya da null olabilir.
 */
export function ampCheck(pn, c, loaded, In) {
  const r = ampCheckN(pn, c, loaded, In);
  // saklanan 1,5 paralel kablo hesapta yuvarlanır (2): bu sayıyla bulunan Iz′ "uygun" kanıtı değildir
  if (c.busway || !(+c.n > 0) || Number.isInteger(+c.n)) return r;
  return { ...r, izMiss: [...(r.izMiss || []), 'n'], okIz: judge(r.okIz, true) };
}
function ampCheckN(pn, c, loaded, In) {
  const ins = c.ins || insulationOf(c.cable);
  const method = c.method || pn.method || 'C';
  if (c.busway) { const q = panelBusIz(c.busway); return { ins, method, Iz: q.In, IzC: q.Iz, kt: q.k, kg: 1, izMiss: q.miss, okIz: In && q.Iz ? judge(In <= q.Iz + 1e-9, q.miss.length > 0) : null, Sin: null, izManual: true, needIz: false, needIzWhy: '' }; } // eski kablonun Iz'si değil: In·kT·kH·kM
  const o = { ins, method, loaded, ambient: pn.ambient, ground: c.groundTemp ?? pn.groundTemp, group: c.group || pn.group, groupMode: pn.groupMode, kgBuried: c.kgBuried || pn.kgBuried, ksoil: c.ksoil || pn.ksoil };
  if ((c.mat || 'Cu') !== 'Cu' || +c.Iz > 0 || !hasTable(ins)) {
    const IzC = +c.Iz > 0 ? +c.Iz : null;
    return { ins, method, Iz: IzC, IzC, kt: 1, kg: 1, okIz: IzC == null || !In ? null : In <= IzC + 1e-9, Sin: null, izManual: true, needIz: IzC == null, needIzWhy: IzC == null ? izWhy({ mat: c.mat, ins, method, S: c.S }, t) : '' };
  }
  const noMat = matLacks(c), noMethod = !c.method && lacks(pn, 'method');
  if (noMat || noMethod) return { ins, method: noMethod ? '' : method, Iz: null, IzC: null, kt: 1, kg: 1, okIz: null, Sin: null, izMiss: [...(noMat ? ['mat'] : []), ...(noMethod ? ['method'] : [])], buried: false, needIz: false, needIzWhy: '' };
  const np = Math.max(1, Math.round(+c.n || 1));
  if (np > 1) { // paralel kablolar (d2w/dimension): Iz' = n·Iz·kθ·kg, gruplamada her kablo ayrı devre
    o.group = given(o.group) || o.group == null ? (+o.group || 1) + np - 1 : o.group;
    const q = izCorrected(+c.S, o);
    return { ins, method, Iz: q?.Iz ?? null, IzC: q ? q.IzC * np : null, kt: q?.kt, kg: q?.kg, ksoil: q?.ksoil, kgMissing: !!q?.kgMissing, kgOut: !!q?.kgOut, izMiss: q?.izMiss || [], buried: isBuried(method), okIz: q && In ? judge(In <= q.IzC * np + 1e-9, q.izUnk) : null, Sin: In ? minSectionForIn(In / np, o) : null, needIz: !q, needIzWhy: q ? '' : izWhy({ ins, method, S: c.S }, t), parallel: np };
  }
  const r = izCorrected(+c.S, o);
  return { ins, method, Iz: r?.Iz ?? null, IzC: r?.IzC ?? null, kt: r?.kt, kg: r?.kg, ksoil: r?.ksoil, kgMissing: !!r?.kgMissing, kgOut: !!r?.kgOut, izMiss: r?.izMiss || [], buried: isBuried(method), okIz: r && In ? judge(In <= r.IzC + 1e-9, r.izUnk) : null, Sin: In ? minSectionForIn(In, o) : null, needIz: !r, needIzWhy: r ? '' : izWhy({ ins, method, S: c.S }, t) };
}

/** Kablo adını kesite göre güncelle (NYM/NYY/N2XH/H05/H07 kalıbı) */
export function cableName(c) {
  // tanınan her adda ("NHXMH 3x2,5", "NAYY 4x95+50", "YVV 5x16") kesit yenilenir, damar sayısı ve tip kodu korunur
  const w = c.cable && +c.S > 0 ? withSection(c.cable, { S: +c.S, Spe: +c.Spe || null, three: c.phase === '3F' }) : null;
  if (w) return w;
  if (c.cable && !/^(NYM|NYY|H05|H07|N2X|NA2X)/i.test(c.cable)) return c.cable;
  const core = c.phase === '3F' ? '5x' : '3x';
  const base = (c.cable || '').split(' ')[0] || (c.phase === '3F' ? 'NYY' : 'NYM');
  return `${base} ${core}${String(c.S).replace('.', ',')}`;
}

// ---- d2w/dimension: boyutlandırma motoru (src/net/dimension.js) setSizingEngine ile bağlanır; bağlı değilse ya da
// motor dizi döndürmezse aşağıdaki eski yol çalışır (sonuçlar aynı).
let sizingEngine = null;
export function setSizingEngine(fn) { sizingEngine = typeof fn === 'function' ? fn : null; }
/** Her devrenin kesitini Iz (In ≤ Iz') ve gerilim düşümü sınırını birlikte sağlayan en küçük standart kesite getirir; değişenleri döndürür */
export function sizeCircuits(pn, onlyIncrease = true) {
  if (sizingEngine) { const r = sizingEngine(pn, onlyIncrease); if (Array.isArray(r)) return r; }
  const res = computePanel(pn);
  const changed = [];
  res.rows.forEach((r, i) => {
    const c = pn.circuits[i];
    if (!r.Sneed || r.izManual) return;
    if (onlyIncrease && r.Sneed <= +c.S) return;
    if (r.Sneed !== +c.S) { changed.push({ no: rowKey(c, i), from: +c.S, to: r.Sneed }); setSection(c, r.Sneed); c.cable = cableName(c); }
  });
  return changed;
}
export { METHODS };

/**
 * Tek fazlı devreleri en az yüklü faza dağıtır (büyükten küçüğe). Dengesizlik azalmıyorsa hiçbir devrenin fazı değişmez.
 * @param {{L1, L2, L3}} base devre satırı olmayan yükler (tali panolar), kW
 */
export function balancePhases(pn, base = {}) {
  const load = { L1: +base.L1 || 0, L2: +base.L2 || 0, L3: +base.L3 || 0 };
  const pel = (c) => electricalP(c).Pel; // motorda P mil gücüdür
  for (const c of pn.circuits) if (c.phase === '3F') { const p = pel(c) / 3; load.L1 += p; load.L2 += p; load.L3 += p; }
  const spread = (q) => Math.max(...Object.values(q)) - Math.min(...Object.values(q));
  const old = { ...load }, plan = new Map();
  for (const c of pn.circuits) if (old[c.phase] !== undefined) old[c.phase] += pel(c);
  const singles = pn.circuits.filter((c) => c.phase !== '3F').sort((a, b) => pel(b) - pel(a));
  for (const c of singles) {
    const ph = Object.keys(load).sort((a, b) => load[a] - load[b])[0];
    plan.set(c, ph); load[ph] += pel(c);
  }
  // fazı seçilmemiş devre varsa dağıtım her durumda uygulanır
  if (spread(load) < spread(old) - 1e-9 || singles.some((c) => !(c.phase in old))) for (const [c, ph] of plan) c.phase = ph;
  return pn;
}

/** Korumanın seçildiği akım: tali panoda en yüklü faz (cetvel, CSV, rapor ortak) */
export const rowIb = (c) => (c.I == null ? null : Math.max(c.I, c.Imax || 0));
/** Besleme %e / Σ%e yalnız hesaplanabildiyse; eksik boyda 0 yazılmaz ('—') */
/** Yükü eksik panoda akımlar yalnız alt sınır, ortalama cos φ bilinmez (pencere, cetvel, rapor, CSV) */
export const lowI = (res, s) => ((res?.incomplete?.length || res?.ksMiss) && s !== '—' ? `≥ ${s}` : s);
export const cosAvg = (res, f) => (res?.incomplete?.length ? '?' : f(res.cos, 3));
export const known = (res, v) => (res?.cumUnk ? null : v);
/** En yüklü fazın düşümü fazıyla ("0,22 L1"); yük dengeliyse yalnız değer: üst panonun besleme satırıyla aynı sayı */
export const rowPctText = (c, f) => (c.pctMax ? `${f(c.pctMax)} ${c.pctPh}` : f(c.pct));
export const feedPctText = (res, f, sum) => { const [bal, max, ph] = sum ? [res.cumFeed ?? res.feed.pct, res.cumFeedMax, res.cumPh] : [res.feed.pct, res.feed.pctMax, res.feed.ph]; return known(res, max) > bal + 5e-4 ? `${f(max)} ${Object.keys(ph).find((k) => ph[k] === max)}` : f(known(res, bal)); };
export const f = (v, d = 2) => (given(v) ? localeNum(+v, numLocale(getOutLang()), d) : '—');

const FIT_MIN = 0.5, WRAP_AT = 0.65; // en küçük genişlik çarpanı; bundan çok daralacak hücre yazısı iki satıra bölünür
/** Yazı eni, güvenli tarafta (Arial / Helvetica harf enleri ÷ 0,716 em büyük harf yüksekliği; harf sınıfına göre üst değer) */
const chW = (c) => (/[\u1100-\u11ff\u2e80-\ud7af\uf900-\ufaff\uff00-\uff60…—]/.test(c) ? 1.4 : /[WMmw%@]/.test(c) ? 1.32 : /[iıjltfrI.,:;'′|!()[\]\/ -]/.test(c) ? 0.47 : /\p{Lu}/u.test(c) ? 1.09 : 0.79);
const textW = (s, th) => { let w = 0; for (const c of s) w += chW(c); return w * th; };
const shorten = (s, th, avail) => {
  if (textW(s, th) <= avail) return s;
  const ch = [...s];
  while (ch.length > 1 && textW(`${ch.join('').trimEnd()}…`, th) > avail) ch.pop();
  return `${ch.join('').trimEnd()}…`;
};
/** Daraltmakla sığmayan hücre yazısı boşluktan iki satıra bölünür (ikinci satır da sığmazsa fit kısaltır) */
const twoLines = (s, th, avail) => {
  if (textW(s, th) * WRAP_AT <= avail) return [s];
  const w = s.trim().split(/\s+/);
  let k = 1;
  while (k < w.length && textW(w.slice(0, k + 1).join(' '), th) * WRAP_AT <= avail) k++;
  return k < w.length ? [w.slice(0, k).join(' '), w.slice(k).join(' ')] : [s];
};

/** Cetvelin altındaki özet satırları (çıktı dili) */
function panelSummary(pn, res, drift = '') {
  const sum = [
    tOut('Kurulu güç: {pk} kW   {demand}   Talep gücü: {pt} kW   cos φ (ort.): {cos}', { pk: f(res.Pk), demand: res.demand ? tOut('Talep katsayısı ({profile}): {k}', { profile: res.demand.profileName, k: f(res.demand.k, 3) }) : tOut('Eşzamanlılık: {ks}', { ks: f(res.ks) }), pt: f(res.Pt), cos: res.incomplete.length ? '?' : f(res.cos) }),
    tOut('Talep akımı: {it} A (dengeli)   En yüklü faz: {imax} A   Ana şalter: 3x{main} A', { it: lowI(res, f(res.It, 1)), imax: lowI(res, f(res.Imax, 1)), main: mainAmp(res, f) ?? '?' }),
    tOut('Faz yükleri (kurulu): L1={l1} kW  L2={l2} kW  L3={l3} kW   Dengesizlik: %{u}', { l1: f(res.phases.L1), l2: f(res.phases.L2), l3: f(res.phases.L3), u: f(res.unbalance, 1) }),
    tOut('Besleme: {cable}, L={l} m, %e={pct} (talep gücü ile)', { cable: cableShown(pn.feeder, tOut), l: f(pn.feeder.L, 1), pct: feedPctText(res, f) }) + (res.cumFeed != null ? tOut(', kaynaktan Σ%e={cum}', { cum: feedPctText(res, f, true) }) + (pn.parent ? tOut(' (üst pano {name})', { name: pn.parent }) : '') : ''),
  ];
  sum.push(panelStatusLine(pn, res, drift) + (sysText(res) ? `   ${tOut('Şebeke')}: ${sysText(res)}` : ''));
  for (const s of [mainModeNote(res, f, tOut), recordNote(res, tOut), iiAssumedText(pn, res, f, tOut), ...scopeLines(pn, res, drift)]) if (s) sum.push(s);
  return sum;
}
/** Tek hat işareti (panelmark.js): özette yazan her şey (şebeke sistemi, faz yükleri, gerilim, notlar) işarete girer; Türkçe üretilir, belge dilini değiştirmek çizimi eski yapmaz */
export const panelMarkOf = (pn, res, driftKeys = []) => panelMark(pn, res, panelStatus(pn, res), driftKeys, withOutLang('tr', () => JSON.stringify([pn.U, pn.U1, ...panelSummary(pn, res)])));

/**
 * Tek hat şeması + cetvel varlıklarını üretir.
 * @param {number[]} at sol-üst köşe (çizim koordinatı)
 * @param {number} h yazı yüksekliği (çizim birimi)
 */
export function panelEntities(doc, pn, at, h, list = null, src = null, { drift = '', driftKeys = [] } = {}) { // drift: autocircuit.js driftNote (cetvel çizimle uyumsuz), driftKeys: panelmark.js
  const res = list ? computeProject(list, src).get(pn.name) : computePanel(pn);
  ensureSymbolBlock(doc, 'VC_MCB'); ensureSymbolBlock(doc, 'VC_KAK');
  const LY = 'E-TEK-HAT', LT = 'E-CETVEL';
  if (!doc.layers.has(LY)) doc.addLayer(LY, '#ffffff');
  if (!doc.layers.has(LT)) doc.addLayer(LT, '#00ffff');
  const E = [];
  const line = (x1, y1, x2, y2, layer = LY, extra = {}) => E.push({ type: 'LINE', layer, colorIndex: 256, startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 }, ...extra });
  const text = (s, x, y, th = h, rot = 0, ha = 0, va = 0, layer = LY, color = 256) => E.push({ type: 'TEXT', layer, colorIndex: color, text: String(s), startPoint: { x, y }, endPoint: { x, y }, textHeight: th, rotation: rot, xScale: 1, halign: ha, valign: va });
  const sym = (name, x, y, size, rot = 0) => E.push({ type: 'INSERT', layer: LY, colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: size, yScale: size, zScale: size, rotation: rot, columnCount: 1, rowCount: 1 });
  /** son yazıyı ayrılan boya sığdırır: önce genişlik çarpanı (en az FIT_MIN), yetmezse "…" ile kısaltma; komşu sütuna taşmaz (tam metin veride kalır) */
  const fit = (avail) => { const e = E[E.length - 1]; e.text = shorten(e.text, e.textHeight, avail / FIT_MIN); const w = textW(e.text, e.textHeight); if (w > avail) e.xScale = Math.floor(avail / w * 1000) / 1000; };

  const [x0, y0] = at;
  const n = Math.max(1, res.rows.length); // tali pano çıkışları (virtual satırlar) da baraya bağlanır
  const sp = h * 9, sz = h * 5;
  const busY = y0 - h * 22;
  const busX0 = x0 + h * 4, busX1 = busX0 + sp * (n + 0.5);
  const feedX = busX0 + sp * 0.25 + (sp * (n - 1)) / 2;
  // başlık
  text(tOut('{name} TEK HAT ŞEMASI', { name: pn.name }), x0, y0, h * 1.6, 0, 0, 0, LY, 2);
  // besleme
  line(feedX, y0 - h * 3, feedX, y0 - h * 8);
  text(`${cableShown(pn.feeder, tOut)}  L=${f(pn.feeder.L, 1)} m  %e=${feedPctText(res, f)}`, feedX + h, y0 - h * 5.5, h * 0.9);
  sym('VC_MCB', feedX, y0 - h * 8 - sz / 2, sz);
  text(tOut('ANA ŞALTER 3x{a} A', { a: mainAmp(res, f) ?? '?' }) + (mainRcdLabel(pn) ? tOut('  +  KAK 4P {rcd}', { rcd: mainRcdLabel(pn) }) : ''), feedX + h * 1.5, y0 - h * 10.5, h);
  let fy = y0 - h * 8 - sz;
  if (mainRcdLabel(pn)) { line(feedX, fy, feedX, fy - h); sym('VC_KAK', feedX, fy - h - sz / 2, sz); fy -= h + sz; }
  line(feedX, fy, feedX, busY);
  // bara
  line(busX0, busY, busX1, busY, LY, { lineweight: 13 });
  line(busX0, busY - h * 0.35, busX1, busY - h * 0.35);
  const busTxt = `L1-L2-L3-N-PE  ${pn.U}/${pn.U1} V  50 Hz`;
  // az çıkışlı panoda yazı besleme hattına sığmaz: hattın sağına konur
  text(busTxt, busX0 + busTxt.length * h * 0.65 > feedX ? feedX + h : busX0, busY + h * 0.6, h * 0.9);
  // devreler: tüm devreler ortak alt hizada biter
  const topDrop = h * 1.5, rcdH = sz + h;
  const yEnd = busY - topDrop - rcdH - sz - h * 22;
  res.rows.forEach((c, i) => {
    const x = busX0 + sp * (i + 0.75);
    let y = busY;
    line(x, y, x, y - topDrop); y -= topDrop;
    if (c.rcd) { sym('VC_KAK', x, y - sz / 2, sz); text(rcdLabel(c), x + h * 2.1, y - sz / 2, h * 0.75, 0, 0, 2); y -= sz; line(x, y, x, y - h); y -= h; }
    else { line(x, y, x, y - rcdH); y -= rcdH; }
    sym('VC_MCB', x, y - sz / 2, sz); y -= sz;
    line(x, y, x, yEnd);
    const lbl = [`${rowDeviceText(c)} A`, cableShown(c, tOut), `L=${f(c.L, 1)} m  %e=${rowPctText(c, f)}`, `${f(c.P)} kW  ${c.phase}`, c.desc];
    lbl.forEach((s, k) => { text(s, x - h * 0.6 - k * h * 1.4, y - h * 0.8, h * 0.85, Math.PI / 2, 2, 0); fit(y - h * 0.8 - yEnd); });
    text(rowKey(c), x, yEnd - h * 0.6, h, 0, 1, 3);
  });
  // cetvel
  const cols = [[tOut('No'), 3], [tOut('Açıklama'), 14], [tOut('Faz'), 3.5], ['P (kW)', 5], ['cos φ', 4], ['I (A)', 5], [tOut('Koruma'), 6], [tOut('KAK'), 6], [tOut('Kablo'), 11], ['L (m)', 4.5], ['%e', 4.5], ["Iz' (A)", 5]];
  const tw = cols.reduce((s, c) => s + c[1], 0) * h;
  const rowH = h * 1.8;
  let ty = yEnd - h * 6;
  const tx0 = x0;
  const hline = (y) => line(tx0, y, tx0 + tw, y, LT);
  text(tOut('{name} PANO HESAP CETVELİ', { name: pn.name }), tx0, ty + h * 1.2, h * 1.3, 0, 0, 0, LT, 2);
<<<<<<< HEAD
  const rowsData = [cols.map((c) => c[0]), ...res.rows.map((c) => [c.virtual ? '→' : rowKey(c), c.desc, c.phase, f(c.P), f(c.cos), f(rowIb(c), 1), rowDeviceText(c), c.rcd ? rcdLabel(c) : '-', cableShown(c, tOut), f(c.L, 1), rowPctText(c, f), c.IzC == null ? '-' : f(c.IzC, 1) + (c.okIz === false ? ' !' : c.okIz == null ? ' ?' : '')])];
=======
  const rowsData = [cols.map((c) => c[0]), ...res.rows.map((c) => [c.virtual ? '→' : c.no, c.desc, c.phase, f(c.P), f(c.cos), f(rowIb(c), 1), rowDeviceText(c), rcdCell(c), cableShown(c, tOut), f(c.L, 1), f(c.pct), c.IzC == null ? '-' : f(c.IzC, 1) + (c.okIz === false ? ' !' : c.okIz == null ? ' ?' : '')])];
>>>>>>> 689be25f5fe4939f9147eb11e9273cee0f7d07b8
  const top = ty;
  hline(ty);
  for (const r of rowsData) {
    let cx = tx0;
    const cells = r.map((s, k) => twoLines(String(s ?? ''), h * 0.85, (cols[k][1] - 0.6) * h));
    const rh = cells.some((c) => c.length > 1) ? rowH + h * 1.3 : rowH; // iki satıra bölünen açıklama
    cells.forEach((ls, k) => {
      ls.forEach((s, j) => { text(s, cx + h * 0.4, ty - rh + h * 0.5 + (rh - rowH) * (ls.length > 1 ? 1 - j : 0.5), h * 0.85, 0, 0, 0, LT); fit((cols[k][1] - 0.6) * h); });
      cx += cols[k][1] * h;
    });
    ty -= rh; hline(ty);
  }
  let cx = tx0;
  for (let k = 0; k <= cols.length; k++) { line(cx, top, cx, ty, LT); if (k < cols.length) cx += cols[k][1] * h; }
  // özet
  const sum = panelSummary(pn, res, drift);
  wrapLines(sum, (tw / (h * 0.9)) * 718).forEach((s, i) => text(s, tx0, ty - h * 2 - i * h * 1.7, h * 0.9, 0, 0, 0, LT));
  if (list) tagDrawing(E, at, h, panelMarkOf(pn, res, driftKeys), E[0]);
  return { entities: markDiagram(E), res };
}

export function panelCsv(pn, list = null, src = null, { drift = '' } = {}) {
  // CSV sayısı: çıktı dilinin ondalığı, binliksiz (öbür dışa aktarımlarla aynı)
  const f = (v, d = 2) => (given(v) ? localeNum(+v, numLocale(getOutLang()), d, false) : '—');
  const res = list ? computeProject(list, src).get(pn.name) : computePanel(pn);
  const head = [tOut('No'), tOut('Açıklama'), tOut('Tür'), tOut('Faz'), 'P (kW)', 'η', 'Pel (kW)', 'cos φ', 'I (A)', tOut('Koruma'), tOut('KAK'), tOut('Kablo'), tOut('Kesit (mm²)'), 'L (m)', '%e', tOut('%e sınırı'), "Iz' (A)", 'In ≤ Iz\'', 'Zs (Ω)', tOut('Otomatik kesme'), tOut('Σ%e kaynaktan'), tOut('Σ%e sınırı'), tOut('Sonuç'), tOut('Notlar')];
  // cetvel çizimle uyumsuzsa sağlanan koşul da denetlenmiş sayılmaz; yedek devrede sonuç yazılmaz
  const yes = (c, s) => (drift ? verdictTextOut(null) : c.spare ? '—' : s);
  const rows = res.rows.map((c) => [rowKey(c), c.desc, c.virtual ? tOut('tali pano') : KINDS_SRC[c.kind] ? tOut(KINDS_SRC[c.kind]) : '', c.phase, f(c.P), c.eta ? f(c.eta, 3) + (c.etaAssumed ? tOut(' (kabul)') : '') : '', f(c.Pel), f(c.cos), f(rowIb(c), 1), c.mccb || c.IrUsed ? rowDeviceText(c) : `${c.curve || 'B'}${c.InUsed ?? ''}`, rcdLabel(c), cableShown(c, tOut), c.busway ? '' : f(c.S), f(c.L, 1), f(c.pctMax ?? c.pct), f(c.lim, 1), c.IzC == null ? (c.needIz ? tOut('ELLE GİRİLMELİ') : '') : f(c.IzC, 1), c.okIz == null ? (c.spare ? '' : verdictTextOut(null)) : c.okIz ? yes(c, tOut('UYGUN')) : tOut('YETERSİZ'), c.loop?.Zs != null ? f(c.loop.Zs, 3) : '', c.loopMiss ? verdictTextOut(null) : c.loop ? (c.loop.tt ? c.loop.ok ? yes(c, `${tOut('UYGUN (KAK)')} (TT)`) : `${tOut('YETERSİZ')} (TT)` : c.loop.ok ? yes(c, c.mccb ? tOut('UYGUN (MCCB)') : tOut('UYGUN (MCB)')) : c.loop.viaRcd ? yes(c, tOut('UYGUN (KAK)')) : tOut('YETERSİZ')) : '', c.cum == null ? '' : f(c.cumMax ?? c.cum), c.limT == null ? '' : f(c.limT, 1), rowStatusText(drift && rowStatus(pn, c) === 'ok' ? 'unchecked' : rowStatus(pn, c), tOut), rowWhy(pn, c)]);
  rows.push([]);
  rows.push([panelStatusLine(pn, res, drift)]);
  for (const s of [mainModeNote(res, f, tOut), ownDevText(res, f, tOut), recordNote(res, tOut), iiAssumedText(pn, res, f, tOut), ...scopeLines(pn, res, drift), zeMismatchText(pn, res, (v) => f(v, 4), tOut)]) if (s) rows.push([s]);
  if (sysText(res)) rows.push([tOut('Şebeke'), sysText(res)]);
  rows.push([tOut('Üst pano'), pn.parent || '—'], [tOut('Kaynaktan Σ%e (pano girişi)'), res.cumFeed == null ? '' : f(known(res, res.cumFeed))], [tOut('Kurulu güç (kW)'), f(res.Pk)], [tOut('Eşzamanlılık'), res.demand ? tOut('{k} (talep profili: {profile})', { k: f(res.demand.k, 3), profile: res.demand.profileName }) : f(res.ks)], [tOut('Talep gücü (kW)'), f(res.Pt)], [tOut('Talep akımı (A)'), lowI(res, f(res.It, 1))], [tOut('Ana şalter (A)'), mainAmp(res, f) ?? ''],
    ['L1 / L2 / L3 (kW)', `${f(res.phases.L1)} / ${f(res.phases.L2)} / ${f(res.phases.L3)}`], [tOut('Dengesizlik (%)'), f(res.unbalance, 1)],
    [tOut('Döşeme / ortam / gruplama'), `${pn.method || 'C'} / ${isBuried(pn.method) ? tOut('toprak {t}', { t: f(pn.groundTemp ?? 20) }) : f(pn.ambient ?? 30)} °C / ${tOut('{n} devre ({mode})', { n: pn.group || 1, mode: groupModesOut()[pn.groupMode] || groupModesOut().bunch })}`], [tOut('Ik3 panoda / Icn (kA)'), `${ik3Low(res) != null ? `≥ ${f(ik3Low(res), 3)}` : res.ik3Auto && res.Ik3 > 0 ? `${f(res.Ik3, 3)} (IEC 60909)${ik3ModeText(res, tOut)}` : pn.Ik3 ? f(pn.Ik3, 3) : '-'} / ${pn.Icn ? f(icnStatus(pn, res).icn ?? pn.Icn, 3) + icnDevText(pn, res, tOut) : '-'}`], ['Ze (Ω)', res.Ze != null ? `${f(res.Ze, 3)}${res.zeDerived ? ` (${res.zeFrom === 'üst pano' ? tOut('Üst pano') : res.zeFrom})${ik3ModeText({ ik3Mode: res.zeMode }, tOut)}` : ''}` : pn.Ze === '' || pn.Ze == null ? tOut('girilmedi') : f(pn.Ze, 3)], [tOut('I"k1min panoda (kA)'), res.Ik1min ? f(res.Ik1min / 1000, 3) : ''], [tOut('Ana KAK'), mainRcdLabel(pn) || '—'], [tOut('Besleme şekli'), (SUPPLY_SRC[res.supply || pn.supply] ? tOut(SUPPLY_SRC[res.supply || pn.supply]) : tOut('belirtilmedi'))],
    [tOut('Iz kaynağı'), tOut('IEC 60364-5-52 Tablo B.52.2–B.52.5 (A1–D2), B.52.10 / B.52.12 (E, F), Cu; kθ B.52.14 (hava) / B.52.15 (toprak), kg B.52.17')]);
  return '﻿' + [head, ...rows].map((r) => csvRow(r, csvCellQ)).join('\r\n');
}

/** Proje panolarından kolon (dağıtım ağacı) şeması: kutular + besleme hatları ve etiketleri */
export function riserEntities(doc, list, at, h, src = null) {
  const res = computeProject(list, src);
  const LY = 'E-KOLON';
  if (!doc.layers.has(LY)) doc.addLayer(LY, '#ffbf00');
  const E = [];
  const line = (x1, y1, x2, y2) => E.push({ type: 'LINE', layer: LY, colorIndex: 256, startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 } });
  const text = (s, x, y, th = h, ha = 0, rot = 0) => E.push({ type: 'TEXT', layer: LY, colorIndex: 256, text: String(s), startPoint: { x, y }, endPoint: { x, y }, textHeight: th, rotation: rot, xScale: 1, halign: ha, valign: ha ? 2 : 0 });
  const BW = h * 30, BH = h * 7, GX = h * 8, GY = h * 20;
  const topo = panelTopology(list); // src/netgraph.js
  const kids = topo.kids;
  const roots = topo.roots;
  // yaprak sayısına göre yatay yerleşim
  const width = new Map();
  const W = (p) => { if (width.has(p.name)) return width.get(p.name); const k = kids(p); const w = k.length ? k.reduce((s, c) => s + W(c), 0) + GX * (k.length - 1) : BW; width.set(p.name, Math.max(w, BW)); return width.get(p.name); };
  const place = (p, x0, y) => {
    const w = W(p), cx = x0 + w / 2, r = res.get(p.name);
    // kutu
    const bx = cx - BW / 2;
    line(bx, y, bx + BW, y); line(bx + BW, y, bx + BW, y - BH); line(bx + BW, y - BH, bx, y - BH); line(bx, y - BH, bx, y);
    text(p.name, cx, y - BH * 0.3, h * 1.4, 1);
    text(`Pk=${f(r.Pk)} kW  Pt=${f(r.Pt)} kW`, cx, y - BH * 0.58, h * 0.85, 1);
    text(tOut('Ana şalter 3x{a} A', { a: mainAmp(r, f) ?? '?' }) + `   Σ%e=${feedPctText(r, f, true)}${r.Ik3 ? `   Ik3=${f(r.Ik3)} kA` : ''}`, cx, y - BH * 0.82, h * 0.85, 1);
    const k = kids(p);
    if (!k.length) return;
    const busY = y - BH - GY * 0.35;
    line(cx, y - BH, cx, busY);
    let x = x0;
    const cxs = [];
    for (const c of k) { const cw = W(c); cxs.push(x + cw / 2); x += cw + GX; }
    if (cxs.length > 1) line(cxs[0], busY, cxs[cxs.length - 1], busY);
    k.forEach((c, i) => {
      const ccx = cxs[i], top = y - BH - GY;
      line(ccx, busY, ccx, top);
      const rc = res.get(c.name);
      const lbl = [`${cableShown(c.feeder, tOut)}`, `L=${f(c.feeder.L, 1)} m  %e=${feedPctText(rc, f)}`];
      lbl.forEach((s, j) => text(s, ccx + h * 0.8, busY - h * (1.6 + j * 1.3), h * 0.8));
    });
    x = x0;
    k.forEach((c) => { const cw = W(c); place(c, x, y - BH - GY); x += cw + GX; });
  };
  text(tOut('KOLON ŞEMASI'), at[0], at[1] + h * 3, h * 2);
  // kaynak
  let x = at[0];
  for (const r0 of roots) {
    const w = W(r0), cx = x + w / 2;
    text(`${tcOut('elektrik', 'Kaynak')} → ${cableShown(r0.feeder, tOut)}  L=${f(r0.feeder.L, 1)} m  %e=${feedPctText(res.get(r0.name), f)}`, cx + h * 0.8, at[1] - h * 1.5, h * 0.8);
    line(cx, at[1], cx, at[1] - h * 4);
    place(r0, x, at[1] - h * 4);
    x += w + GX * 2;
  }
  tagDrawing(E, at, h, riserMark(list, res), E[0]);
  return { entities: E, res };
}

// ---- Satır uygunsuzlukları (cetvel, rapor, tesisat denetimi ortak) ----
const nf = (v, d = 2) => (v == null || v === '' || !isFinite(+v) ? '?' : localeNum(+v, numLocale(), d));
/**
 * @returns {{kind:string, text:string, warn?:boolean, unk?:boolean}[]} warn: true olanlar uyarıdır (uygunsuzluk sayılmaz); unk: true olanlar denetlenemeyen koşuldur
 */
export function rowIssues(pn, row) {
  // denetimler kural paketine taşındı (src/rules/panel-rows.js); bu işlev bağdaştırıcıdır — çıktı aynıdır
  return rowRuleHits(rowRuleContext(pn, row)).map(({ rule, text }) => ({ kind: rule.kind, ...(rule.warn ? { warn: true } : {}), ...(rule.unk ? { unk: true } : {}), text }));
}
/** Uygunsuzluk (denetim yapıldı, sağlanmadı) */
export const isBadIssue = (i) => !i.warn && !i.unk;
/**
 * Satırın genel sonucu: 'bad' (uygun değil) | 'unchecked' (en az bir denetim yapılamadı) | 'ok' | 'na' (yüksüz yedek devre: hat boyu girilmiş olsa da denetlenen yük yoktur, "uygun" denmez).
 * @param {object} row computePanel / computeProject satırı
 */
export function rowStatus(pn, row, issues = rowIssues(pn, row)) {
  if (issues.some(isBadIssue)) return 'bad';
  if (issues.some((i) => i.unk)) return 'unchecked';
  if (row.spare && !(+row.L > 0)) return 'na';
  if (row.loopMiss || row.cumMiss || row.okIz == null || (!row.spare && (row.I == null || row.pct == null))) return 'unchecked';
  return row.spare ? 'na' : 'ok';
}
/**
 * Panonun genel sonucu (çizim, CSV ve pano penceresi ortak). status: 'bad' | 'unchecked' | 'ok' | 'empty' (devre yok) | 'spare' (yalnız yüksüz yedek devre: hat boyu girilmiş olsa da denetlenen yük yok).
 * "ok" yalnız her satır denetimi ve pano düzeyi denetimi yapılıp sağlandıysa döner.
 * @returns {{status, bad: string[], unk: string[], level: {code, text, bad: boolean}[]}} bad / unk: devre numaraları
 */
export function panelStatus(pn, res, out = false) {
  const st = res.rows.map((r) => [rowKey(r), rowStatus(pn, r)]);
  const pick = (k) => st.filter((x) => x[1] === k).map((x) => x[0]);
  const T = out ? tOut : t, n = out ? f : nf;
  const level = panelLevelIssues(pn, res, n, T, (c) => (out ? inOutLang(() => cableConflictText(c)) : cableConflictText(c)))
    .filter((q) => PANEL_LEVEL[q.code].severity !== 'warning').map((q) => ({ ...q, bad: PANEL_LEVEL[q.code].severity === 'error', ...(q.code === 'PNL.ICNUNK' && icnStatus(pn, res).why === 'upper' ? { code: 'PNL.ICN' } : {}) })); // üst sınır akım Icn'i aşıyor: aynı denetim, sonucu "kontrol edilemedi"
  if (icnStatus(pn, res).ok === false) level.push({ code: 'PNL.ICN', bad: true, text: icnBadText(pn, res, n, T) });
  if (res.feedAmp?.okIz === false) level.push({ code: 'PNL.FEEDIZ', bad: true, text: feedBwText(pn, res, n, T) ?? T(N_('Besleme kablosu Iz′ {iz} A < ana şalter {main} A'), { iz: n(res.feedAmp.IzC, 1), main: mainAmp(res, n) }) });
  if (st.length) for (const q of panelProtErrors(pn, { sys: res.sys, root: res.itRoot ?? res.rootFeed !== false, down: res.rcdDown, up: res.upSys ?? (res.rootFeed ?? !pn.parent ? '' : null) })) level.push({ code: q.code, bad: !q.unk, text: out ? toOut(q.text) : q.text });
  const bad = pick('bad'), unk = pick('unchecked');
  const status = !st.length ? 'empty' : bad.length || level.some((q) => q.bad) ? 'bad' : unk.length || level.length ? 'unchecked' : res.rows.every((r) => r.spare) ? 'spare' : 'ok';
  return { status, bad, unk, level };
}
/** Çizim ve CSV için tek satırlık sonuç (çıktı dili); drift: cetvelin çizimle uyumsuzluk notu, doluysa sonuç "uygun" olamaz */
function panelStatusLine(pn, res, drift = '') {
  const q = panelStatus(pn, res, true);
  if (q.status === 'empty') return tOut('Denetim: yapılmadı (devre yok)') + (drift ? ` — ${drift}` : '');
  if (q.status === 'spare') return tOut('Denetim: yapılmadı (yalnız yedek devre)') + (drift ? ` — ${drift}` : '');
  if (q.status === 'ok' && !drift) { return [tOut('Denetim: UYGUN'), withstandNote(res, tOut), loadFlowNote(res, tOut)].filter(Boolean).join(' — '); }
  const part = (label, nos, bad) => { const w = [...(nos.length ? [tOut('devre {no}', { no: nos.join(', ') })] : []), ...q.level.filter((x) => x.bad === bad).map((x) => x.text), ...(!bad && drift ? [drift] : [])]; return w.length ? `${label} — ${w.join('; ')}` : ''; };
  return tOut('Denetim: {v}', { v: [part(tOut('UYGUN DEĞİL'), q.bad, true), part(tOut('KONTROL EDİLEMEDİ'), q.unk, false)].filter(Boolean).join('.  ') });
}
/** Sonuç satırı "UYGUN" değilse dayanım ve yük akışı notları ayrı satırdır (UYGUN satırı kapsam dışını kendi içinde yazar) */
const scopeLines = (pn, res, drift) => (panelStatus(pn, res).status === 'ok' && !drift ? [] : [withstandNote(res, tOut), loadFlowNote(res, tOut)]);
/** Kesme kuralının dayandığı topraklama sistemi; proje belirtmiyorsa kabul olduğu yazılır (T: arayüz t, çıktı tOut) */
export const sysText = (res, T = tOut) => (res.sys ? `${res.sys}${res.sysAssumed ? ` (${T('kabul')})` : ''}` : '');
/** Cetvelin altındaki satırlar tablo genişliğini aşınca bölünür: uzun denetim satırı antetin üstüne binmesin. max: 1/1000 yazı boyu */
function wrapLines(list, max) {
  return list.flatMap((s) => {
    const out = [];
    for (const w of String(s).split(' ')) { const q = out.length ? `${out.at(-1)} ${w}` : w; if (out.length && textUnits(q) > max) out.push('    ' + w); else if (out.length) out[out.length - 1] = q; else out.push(w); }
    return out;
  });
}
/** Satırın denetlenememe nedeni (CSV; çıktı dili) */
function rowWhy(pn, row) {
  const w = inOutLang(() => rowRuleHits(rowRuleContext(pn, row, true))).filter((h) => !h.rule.warn || h.rule.unk).map((h) => h.text);
  if (row.loopMiss && row.loopMiss !== 'L') w.push(tOut('Otomatik kesme kontrol edilemedi: {list}', { list: loopMissText(row.loopMiss, tOut, row.altMiss) }));
  return w.join('; ');
}
/** Satır sonucu, kapsamıyla: dayanımı kanıtlanamayan "uygun" satırda kapsam dışı kalan denetim yazılır */
export const rowVerdictText = (s, row, T = t) => (s === 'ok' && row.wst?.status === 'unchecked' ? T(N_('Uygun (kısa devre dayanımı kontrol edilemedi)')) : rowStatusText(s, T));
export const rowStatusText = (s, T = t) => (s === 'ok' ? T(N_('Uygun')) : s === 'bad' ? T(N_('Uygun değil')) : s === 'na' ? '—' : T(N_('Kontrol edilemedi')));
/** Kural motoru için satır bağlamı (src/rules/panel.js); out: PDF raporu — sayı biçimi ve adlar çıktı dilinde */
export function rowRuleContext(pn, row, out = false) {
  const L = row.lim != null || row.limT !== undefined ? { lim: row.lim, limT: row.limT } : rowLimits(pn, row);
  return { pn, row, lim: L.lim ?? +pn.limit, limT: L.limT ?? (+pn.limitTotal > 0 ? +pn.limitTotal : null), EPS: 1e-9, kindOf, rcdOf, rcdLabel,
    ...(out ? { nf: f, KINDS: Object.fromEntries(Object.entries(KINDS_SRC).map(([k, v]) => [k, tOut(v)])), lang: getOutLang(), izWhy: row.needIzWhy ? izWhy(row, tOut) : '' } : { nf, KINDS, lang: getLang(), izWhy: row.needIzWhy }) };
}
