// FV elektrik tasarımı birleştiricisi (Dalga 2e-7): STRING tasarımı (src/pv/strings.js) + GESDC ayarları → MPPT grupları için
// string / ana DC kablosu, gPV string koruması, alt dizi koruması, birleştirici kutu, DC yük ayırıcı, DC SPD; evirici AC çıkışı
// (kesici, kablo, gerilim düşümü, AC SPD). Saf mantık, DOM yok. Belge: docs/features/pvelec.md
// Girdi: tasarım (project.ext.pvstrings.designs[i]) ve ayar (project.ext.pvelec.items[tasarım kimliği]); src/net/model.js'e dokunulmaz.
import { checkDesign, limitGaps } from './strings.js';
import { sizeCable, stringCableCurrent, SECTIONS, cableLabel, conductorTemp, ALPHA20, CABLE_REFS, fmtTR as f } from './dccable.js';
import { stringProtection, subArrayProtection, dcSwitch, combinerLayout, PROT_REFS, DC_RATINGS } from './dcprotect.js';
import { riskOutcome } from '../lightning/risk.js';
import { lpsSituation, dcSpdCheck, acSpdCheck, SPD_REFS, UP_MARGIN, NEAR_LIMIT_M, UW_SANE_KV } from './spd.js';
import { groupBeyondTable, hasTable, insulationOf, izCorrected, minSectionForIn, IZ_SECTIONS } from '../ampacity.js';
import { materialOf } from '../cabletext.js';
import { kcSimple, KM_TABLE } from '../lightning.js';
import { earthingResolver } from '../net/protection.js';
import { panelNet } from '../panel.js';

import { t, tOut, N_ } from '../i18n.js';
import { alanDenetimi, birlesik, pozitif, sinir } from '../karar.js';
export const ELEC_VERSION = 1;
export const AC_RATINGS = [6, 10, 13, 16, 20, 25, 32, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3200];
export const AC_REFS = {
  brk: t('IEC 60364-4-43 433.1: Ib ≤ In ≤ Iz′ (Ib = evirici en büyük AC akımı; üretici kesici önerisi ayrıca denetlenir)'),
  cable: 'IEC 60364-5-52 (Cu; src/ampacity.js)',
  vd: t('Tasarım ölçütü (kullanıcı sınırı); Elektrik İç Tesisleri Yönetmeliği / EDAŞ şartları ayrıca denetlenir'),
};

/** Varsayılan ayarlar (tasarım başına; tümü kullanıcı girdisidir — sayılar yalnız başlangıç değeridir) */
export const ELEC_DEFAULTS = Object.freeze({
  earthing: 'floating',
  string: Object.freeze({ L: 30, S: null, install: 'adjacent', Tamb: 70, group: 1, groupMode: 'bunch', Tcond: null }),
  main: Object.freeze({ L: null, // boş: girilmedi (0 da girilmemiş sayılır — kutu evirici yanındaysa gerçek kısa boy yazılır)
     S: null, install: 'adjacent', Tamb: 40, group: 1, groupMode: 'bunch', Tcond: null }),
  izOverride: Object.freeze({}),
  combiner: 'auto', nSub: 1,
  fuse: Object.freeze({ mode: 'auto', In: null, Un: null }),
  sub: Object.freeze({ mode: 'auto', In: null }),
  sw: Object.freeze({ Ue: null, Ie: null, integrated: true }),
  vd: Object.freeze({ string: 1, main: 1, total: 1.5 }),
  spd: Object.freeze({ lps: 'auto', sepKept: 'auto', dc: null, near: null, UwInv: null, UwMod: null, Lcable: null }),
  ac: Object.freeze({ U: 400, U0: 230, sys: 'auto', cosphi: 1, L: 20, S: null, method: 'C', Tamb: 30, group: 1, In: null, vdLimit: 1,
    cableType: 'N2XH', spd: null, spdInv: null, Lspd: null, uwCat: 'II', connection: 'AG', trafo_kVA: null, mainIn: null }),
  report: false,
});

const EPS = 1e-9;
const numv = (v) => { if (v === '' || v == null) return null; const n = typeof v === 'number' ? v : +String(v).replace(',', '.'); return Number.isFinite(n) ? n : null; };
/** Boşaltılınca varsayılana DÖNMEYEN alanlar: eksik kalır, ilgili denetim "kontrol edilemedi" olur */
const NO_DEFAULT = new Set(['L', 'U', 'Tamb', 'group', 'vdLimit', 'main', 'total', 'string']);
const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));
const pick = (src, def) => {
  const out = {};
  for (const [k, v] of Object.entries(def)) {
    const x = src?.[k];
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) out[k] = pick(x, v);
    else if (typeof v === 'number' && NO_DEFAULT.has(k) && (x === null || x === '')) out[k] = null;
    else if (x === undefined || x === '') out[k] = clone(v);
    else if (v === null) out[k] = numv(x); // boş varsayılanlı alanlar sayısaldır (SPD kayıtları ayrıca işlenir)
    else out[k] = typeof v === 'number' ? (numv(x) ?? v) : clone(x);
  }
  return out;
};

/** Ayarları kanonik biçime getirir (kopya; bilinmeyen alanlar atılır, izOverride / SPD kayıtları korunur) */
export function normalizeElec(cfg = {}) {
  const c = pick(cfg, ELEC_DEFAULTS);
  c.izOverride = {};
  for (const [k, v] of Object.entries(cfg?.izOverride || {})) { const n = numv(v); if (n > 0) c.izOverride[String(+k)] = n; }
  c.earthing = ['floating', 'neg', 'pos'].includes(cfg?.earthing) ? cfg.earthing : 'floating';
  c.combiner = ['auto', 'yes', 'none'].includes(cfg?.combiner) ? cfg.combiner : 'auto';
  c.nSub = Math.max(1, Math.round(numv(cfg?.nSub) ?? 1));
  for (const k of ['dc', 'near']) c.spd[k] = cfg?.spd?.[k] && typeof cfg.spd[k] === 'object' && cfg.spd[k].type ? clone(cfg.spd[k]) : null;
  for (const k of ['spd', 'spdInv']) c.ac[k] = cfg?.ac?.[k] && typeof cfg.ac[k] === 'object' && cfg.ac[k].type ? clone(cfg.ac[k]) : null;
  // Olabilirlik sınırı (standart değeri değildir): 100 kV / 100 kA üstü anma değeri yazım hatasıdır, girilmemiş sayılır
  for (const [o, ks] of [[c.fuse, ['Un']], [c.sw, ['Ue', 'Ie']], [c.spd.dc, ['Ucpv', 'Iscpv']], [c.spd.near, ['Ucpv', 'Iscpv']], [c.ac.spd, ['Uc']], [c.ac.spdInv, ['Uc']], [c.ac, ['mainIn']]]) for (const k of ks) if (numv(o?.[k]) > 1e5) o[k] = null;
  c.report = !!cfg?.report;
  c.sw.integrated = cfg?.sw?.integrated !== false;
  return c;
}

/**
 * Projeden YKS durumu: GESDC ayarı ("yes"/"no") önce; yoksa BOYUTLANDIR koruma ayarı (ext.dimension.prot.lps) ve
 * YILDIRIM ayırma mesafesi verisi (ext.lightning: cls, kc / iniş sayısı, km, l, dist).
 */
export function lpsFromProject(project, spdCfg = {}) {
  const prot = project?.ext?.dimension?.prot;
  const lpsUser = spdCfg.lps === 'yes' ? true : spdCfg.lps === 'no' ? false : null;
  const lps = lpsUser ?? (prot?.lps === true ? true : null);
  const lt = project?.ext?.lightning;
  let sep = null;
  if (lt && typeof lt === 'object') {
    const kc = lt.kcMode === 'table' || lt.kc === '' || lt.kc == null ? kcSimple(lt.nDown) : numv(lt.kc);
    const row = KM_TABLE.find((x) => x.key === lt.kmKey); // çizelge malzemesi seçiliyken formda görünmeyen eski elle km kullanılmaz
    const km = row ? row.km : numv(lt.km);
    sep = { cls: lt.cls, kc, km, l: lt.l, dist: lt.dist };
  }
  const sepKept = spdCfg.sepKept === 'yes' ? true : spdCfg.sepKept === 'no' ? false : null;
  const risk = riskOutcome(lt?.risk); // IEC 62305-2 (YILDIRIMRISK): YKS gerekliyse ve durum bilinmiyorsa YKS var sayılır
  return lpsSituation({ lps, sepKept, sep, risk });
}

/**
 * Evirici AC tarafının topraklama sistemi. 'auto': projeden (kök panolar, ağ modeli); proje belirtmiyorsa TN-S. Elle seçilen sistem korunur,
 * projedekinden farklıysa proj dolu döner: TT'den TN-C-S'ye geçen ya da TT olduğu hâlde GESDC'de TN-S kalmış projede denetim eksik kalmasın.
 * @returns {{sys: string, proj: string|null, Ra: number|null}} proj: seçimle çelişen proje sistemi; Ra: kök panonun RA değeri (en büyüğü)
 */
export function acSystem(ac, project, net = panelNet()) {
  const list = Array.isArray(project?.list) ? project.list.filter((p) => p?.name) : [], names = new Set(list.map((p) => p.name)), of = earthingResolver({ list }, net);
  const roots = list.filter((p) => !p.parent || !names.has(p.parent)), q = roots.map((p) => of(p.name)), S = [...new Set(q.filter((x) => !x.assumed).map((x) => x.sys))];
  const known = q.length && S.length === 1 && q.every((x) => !x.assumed) ? S[0] : null, own = ac?.sys && ac.sys !== 'auto' ? ac.sys : null;
  const Ra = roots.map((p) => pozitif(p.Ra)).filter((v) => v != null);
  return { sys: own ?? known ?? 'TN-S', proj: own && known && known !== own ? known : null, Ra: Ra.length === roots.length && Ra.length ? Math.max(...Ra) : null };
}

/** Bu aralığın dışındaki evirici AC gerilimi birim hatası sayılır (program ölçütü, standart değeri değildir) */
export const VAC_MIN = 100, VAC_MAX = 1500;

/** AC kısmı: evirici başına akım, kesici, kablo, gerilim düşümü; toplam ve SPD */
export function acSide(inv = {}, nInv = 1, ac = ELEC_DEFAULTS.ac, sit = {}) {
  // Gerilim önce evirici kaydından (Vac: üç fazlıda hat, tek fazlıda faz gerilimi); ayar yalnız kayıtta yoksa kullanılır
  const Uset = pozitif(ac.U) ?? 400, U0set = pozitif(ac.U0) ?? 230, VacRec = pozitif(inv.Vac_V), cos = Math.min(1, Math.max(0.1, numv(ac.cosphi) ?? 1));
  const ph = inv.phases === 1 ? 1 : 3;
  const Pnom = pozitif(inv.Pac_nom_W), Pmax = pozitif(inv.Pac_max_W);
  const P = Math.max(Pnom ?? 0, Pmax ?? 0); // anma gücünden küçük "en büyük güç" olanaksızdır (W / kW): büyük olan alınır
  const U = ph === 3 ? VacRec ?? Uset : Uset;
  // faz-toprak gerilimi U ile tutarlı olmalı (400 V'ta anma 230 V korunur; 800 V'ta 462 V)
  const U0 = ph === 1 ? VacRec ?? U0set : Math.abs(U / Math.sqrt(3) - U0set) <= 1 ? U0set : U / Math.sqrt(3);
  const Vac = ph === 1 ? U0 : U;
  const Irec = pozitif(inv.Iac_max_A);
  const Iac = Irec ?? (P > 0 ? (ph === 1 ? P / (Vac * cos) : P / (Math.sqrt(3) * Vac * cos)) : null);
  const notes = [];
  if (VacRec == null) notes.push(t('Evirici kaydında AC gerilimi yok: {v} V alındı (GESDC ayarı)', { v: f(Vac, 0) }));
  if (Pnom != null && Pmax != null && Pmax < Pnom) notes.push(t('Evirici en büyük AC gücü ({v} W) anma gücünden ({v2} W) küçük: anma gücü kullanıldı — birimi denetleyin', { v: f(Pmax, 0), v2: f(Pnom, 0) }));
  // Akım, güç ve gerilim birbirini tutmalı: I ≥ P/(√3·U). Tutmuyorsa biri yanlış birimdedir (V / kV, A / kA, W / kW); hiçbir AC sonucu onaylanmaz
  const Ip = Pnom != null ? Pnom / ((ph === 1 ? 1 : Math.sqrt(3)) * Vac) : null;
  const bad = ph === 3 && VacRec == null && pozitif(ac.U) == null ? t('evirici AC gerilimi girilmemiş') : Vac < VAC_MIN || Vac > VAC_MAX ? t('evirici AC gerilimi {v} V olanaksız — birimi (V / kV) denetleyin', { v: f(Vac) })
    : Irec != null && Ip != null && Irec < 0.9 * Ip ? t('evirici en büyük AC akımı {v} A, {P} kW ve {U} V ile bağdaşmıyor (en az {v2} A olmalı) — değerleri ve birimlerini denetleyin', { v: f(Irec), P: f(Pnom / 1000), U: f(Vac, 0), v2: f(Ip, 1) }) : null;
  // boş ortam sıcaklığı / devre sayısı varsayılanla doldurulmaz
  const gap = [numv(ac.Tamb) == null && t('ortam sıcaklığı'), !(numv(ac.group) >= 1 && Number.isInteger(numv(ac.group))) && t('gruplanan devre sayısı'), groupBeyondTable(numv(ac.group)) && t('kg (demette > 20 devre)'),
    numv(ac.cosphi) != null && !(numv(ac.cosphi) > 0 && numv(ac.cosphi) <= 1) && 'cos φ'].filter(Boolean); // küçük cos φ ΔU'yu olduğundan küçük gösterir
  if (Irec == null && Iac != null) notes.push(t('Evirici en büyük AC akımı verisi yok: I = P/({v}·cosφ) = {Iac} A alındı', { v: ph === 1 ? 'U0' : '√3·U', Iac: f(Iac) }));
  const In = numv(ac.In) ?? (Iac != null ? AC_RATINGS.find((x) => x >= Iac - EPS) ?? null : null);
  // akım taşıma ve işletme sıcaklığı yazılan kablonun yalıtımıyla; alüminyum ve 60 °C kauçuk kablonun tablosu yok
  const type = ac.cableType || 'N2XH', ins = insulationOf(type), noTab = !hasTable(ins) || materialOf(type) === 'Al', thMax = ins === 'PVC' ? 70 : 90;
  const o = { ins, method: ac.method || 'C', ambient: numv(ac.Tamb) ?? 30, group: numv(ac.group) ?? 1, loaded: ph === 1 ? 2 : 3 };
  const L = pozitif(ac.L), lim = pozitif(ac.vdLimit);
  // Gerilim düşümü iletkenin işletme sıcaklığındaki dirençle (XLPE 90 °C, PVC 70 °C; θ = Ta + (θmaks − Ta)·(I/Iz′)²), 20 °C direnciyle değil
  const drop = (S) => {
    const iz = S != null && !noTab ? izCorrected(S, o) : null, theta = iz && Iac != null ? conductorTemp(Iac, iz.IzC, o.ambient, thMax) : null;
    const R = S > 0 && L != null && theta != null ? (L / (56 * S)) * (1 + ALPHA20 * (theta - 20)) : null;
    return { iz, theta, R, vd: !gap.length && Iac != null && R != null ? (ph === 1 ? (100 * 2 * Iac * R * cos) / U0 : (100 * Math.sqrt(3) * Iac * R * cos) / U) : null };
  };
  let S = numv(ac.S), auto = false, vdNone = false; // vdNone: gerilim düşümü sınırını hiçbir tablo kesiti sağlamıyor
  if (S == null && In != null && !noTab) {
    S = minSectionForIn(In, o); auto = true;
    if (S != null && Iac != null && !bad && !gap.length && lim != null && lim <= 100) { // akımı ve gerilim düşümü sınırını birlikte sağlayan en küçük kesit
      const Si = S, Sv = L != null ? IZ_SECTIONS.find((x) => x >= Si && drop(x).vd <= lim + EPS) : null;
      if (L == null) notes.push(t('AC kablo boyu girilmedi: otomatik kesit {S} mm² yalnız akıma göre seçildi', { S: f(Si) }));
      else if (Sv == null) vdNone = notes.push(t('AC kesiti {S} mm² akıma göre seçildi: %{lim} gerilim düşümü sınırını {max} mm² bile sağlamıyor', { S: f(Si), lim: f(lim), max: f(IZ_SECTIONS.at(-1)) })) > 0;
      else if (Sv > Si) notes.push(t('AC kesiti {S} mm²: gerilim düşümü belirledi (akım için {Si} mm² yeterdi, ΔU %{vd} > %{lim})', { S: f(Sv), Si: f(Si), vd: f(drop(Si).vd), lim: f(lim) }));
      else notes.push(t('AC kesiti {S} mm²: akım belirledi (gerilim düşümü sınırı da sağlanıyor)', { S: f(Si) }));
      S = Sv ?? Si;
    }
  }
  const { iz, theta, R, vd } = drop(S);
  const Itot = Iac != null ? Iac * nInv : null;
  const mainIn = pozitif(ac.mainIn) ?? (Itot != null ? AC_RATINGS.find((x) => x >= Itot - EPS) ?? null : null);
  const spd = acSpdCheck({ spd: ac.spd, spdInv: ac.spdInv, U0, sys: ac.sys, lps: sit.lps, uwCat: ac.uwCat, L: pozitif(ac.Lspd) ?? L });
  const loss = !gap.length && Iac != null && R != null ? (ph === 1 ? 2 : 3) * Iac * Iac * R : null;
  // verim hesabının kayıp eğrisi anma gücüne göredir (oran ∝ P/P_anma): en büyük akımdaki kayıp anma gücüne indirgenir
  const lossPct = loss != null && P > 0 ? (100 * loss * (Pnom ?? P)) / (P * P) : null;
  const label = S != null ? `${type} ${ph === 1 ? '3' : '5'}×${f(S)} mm²` : '—';
  return { ph, P, Iac, In, S, auto, vdNone, iz, L, theta, vd, loss, lossPct, noTab: noTab ? type : null, Itot, mainIn, spd, label, notes, bad, gap, U, U0, Pac_W: P > 0 ? P * nInv : null };
}

let runStale = () => false;
/** Yerleşimin eskidiğini (true), çizimdeki çıktısının silinip taşındığını ('drawn') ya da arazisinin onay beklediğini ('wait') söyleyen işlev (kayıt, proje); src/ext/pvlayout.js verir (iz çizime bakar, bu modül bakmaz) */
export const setRunStale = (fn) => { runStale = fn; };
let layoutDiff = () => [];
/** STRING tasarımı ile çizimdeki / kayıttaki yerleşimin farklarını veren işlev (tasarım kimliği, proje) → [{text, open}]; src/ext/pvlayout.js verir */
export const setLayoutDiff = (fn) => { layoutDiff = fn; };
/** Çizime işlenen yerleşimlerde (GESYERLES) bu tasarımın en uzun string hattı [m] (tek kutup, iniş ve yüzde pay dahil); yerleşim yoksa ya da bir hattın boyu bilinmiyorsa (drawnRunGap) null */
export function drawnStringRun(project, designId) {
  return drawnRunGap(project, designId) ? null : longestRun(drawnStrings(project, designId).map((s) => s.longest));
}
const drawnLayouts = (project, designId) => (project?.ext?.pvlayout?.layouts || []).filter((x) => x?.strings?.source === 'design' && x.strings.designId === designId && x.last?.strings);
const drawnStrings = (project, designId) => drawnLayouts(project, designId).map((x) => x.last.strings);
const longestRun = (list) => { const v = list.map(pozitif).filter((x) => x != null); return v.length ? Math.max(...v) : null; };

/**
 * Kablo güzergâhı arazi verisi dışından geçen yerleşim varsa {gap: planda ölçülen boy [m], min: en uzun hattın bilinen alt sınırı [m]};
 * yoksa null. Arazi üzerindeki boy plandakinden kısa olamaz: alt sınır yalnız "yetmiyor" sonucunu kesinleştirir.
 * Yerleştirmeden sonra girdisi değişen yerleşim varsa {stale: true, gap: 0, min: null}: eski boylar alt sınır bile değildir.
 * Arazi yüzeyi onay bekliyorsa {wait: true, …}: boylar taslaktır.
 */
export function drawnRunGap(project, designId) {
  const st = drawnLayouts(project, designId).map((x) => runStale(x, project));
  for (const [v, k] of [[true, 'stale'], ['drawn', 'stale'], ['wait', 'wait']]) if (st.includes(v)) return { [k]: true, gap: 0, min: null, ...(v === 'drawn' ? { drawn: true } : {}) };
  const all = drawnStrings(project, designId), gap = all.reduce((a, s) => a + (s.gap > 0 ? s.gap : 0), 0);
  return gap > 0 ? { gap, min: longestRun(all.flatMap((s) => [s.longest, s.longestPlan])) } : null;
}

/** Çizimdeki hattın string kablosu payı: birleştirici kutu varsa kutudan eviriciye giden ana DC boyu düşülür */
const stringPart = (run, combinerUsed, mainL) => run - (combinerUsed && mainL > 0 ? mainL : 0);

/** Gerilim düşümü sınırının aşılması her zaman uygunsuzluktur; kesit elle girilmiş olsa da (ürün kararı, rc.8) */
const VD_SEV = 'error';
/** Otomatik DC kesitinde gerilim düşümü sınırını hiçbir tablo kesiti sağlamıyor (AC tarafında vdNone) */
const noVd = (c) => c.auto && c.sVd == null && c.okVd === false;
const noVdText = (yok) => (yok ? t(' — bu sınırı sağlayan tablo kesiti yok: hattı kısaltın, gerilimi yükseltin ya da kesiti elle girin') : '');
/**
 * Otomatik DC kesitleri toplam gerilim düşümü sınırına göre: string + ana kablo sınırı aşıyorsa sınırı sağlayan en az bakırlı kesit çifti seçilir.
 * Elle girilmiş kesite dokunulmaz; kendi sınırını ya da akımı sağlamayan ve gerilim düşümü bilinmeyen kabloda büyütme yapılmaz.
 * @param {Function} strOf (en küçük kesit) → string kablosu   @param {Function|null} mainOf (en küçük kesit) → {mc, sub}; kutu yoksa null
 * @param {{str:number, main:number}} len bakır karşılaştırması için toplam boylar
 * @returns {{sc, mc, sub, grown: Array, none: boolean}} grown: [ana mı, eski, yeni]; none: sınırı hiçbir tablo kesiti sağlamıyor
 */
function fitTotal(strOf, mainOf, totMax, len) {
  const sc = strOf(), m = mainOf?.() ?? { mc: null, sub: null }, base = { sc, ...m, grown: [], none: false };
  const good = (x) => x.okIz !== false && x.okVd === true && x.drop?.pct != null;
  if (totMax == null || !good(sc) || (m.mc && !good(m.mc)) || sc.drop.pct + (m.mc?.drop.pct ?? 0) <= totMax + EPS) return base;
  const bigger = (x, of) => [x, ...(x.auto ? SECTIONS.filter((S) => S > x.S + EPS).map(of) : [])].filter((y) => good(y.mc ?? y));
  let best = null;
  for (const a of bigger(sc, strOf)) for (const b of m.mc ? bigger(m.mc, mainOf).map((y) => (y === m.mc ? m : y)) : [m]) {
    if (a.drop.pct + (b.mc?.drop.pct ?? 0) > totMax + EPS) continue;
    const cu = a.S * len.str + (b.mc ? b.mc.S * len.main : 0);
    if (!best || cu < best.cu - EPS) best = { cu, a, b };
  }
  if (!best) return { ...base, none: sc.auto && (!m.mc || m.mc.auto) };
  const { a, b } = best;
  return { sc: a, ...b, none: false, grown: [...(a.S > sc.S ? [[false, sc.S, a.S]] : []), ...(b.mc && b.mc.S > m.mc.S ? [[true, m.mc.S, b.mc.S]] : [])] };
}
/** Sınırı string Voc,maks olan denetimler */
const VOC_CODES = new Set(['PVE.FUSE.UN', 'PVE.SW.UE', 'PVE.SPD.UCPV']);
/** Kablo sonucundaki eksik girdiler: akım taşıma iletisinin eki ve gerilim düşümünü engelleyen girdi */
const gapText = (c) => (c.okIz === null && c.gap?.length ? t(' — kontrol edilemedi: {v} girilmemiş', { v: c.gap.join(', ') }) : '');
const vdLack = (c) => [...(c.vdGap || []), ...(c.gap || [])].join(', ') || t('gerilim düşümü sınırı');
const tagOf = (g, many) => (many ? `MPPT ${g.mppt + 1}: ` : '');

/**
 * Tasarım + ayar → FV elektrik sonucu.
 * @param {object} design STRING tasarımı · @param {object} cfg GESDC ayarı · @param {{sit?: object, project?: object}} env
 * @returns {{ok, errors, groups, ac, checks, totals, notes, sit, design, cfg, strings}}
 */
export function analyzePvElec(design = {}, cfg = {}, env = {}) {
  const c = normalizeElec(cfg);
  const sit = env.sit || lpsFromProject(env.project, c.spd), as = acSystem(c.ac, env.project);
  c.ac.sys = as.proj === 'IT' ? 'IT' : as.sys; // proje IT ise Uc hat gerilimine göre aranır (elverişsiz olan)
  let r;
  try { r = checkDesign(design); } catch (err) { return { ok: false, errors: [String(err?.message || err)], groups: [], checks: [], notes: [], cfg: c, sit }; }
  if (!r.limits?.ok || r.errors?.length || !r.totals) return { ok: false, errors: r.errors?.length ? r.errors : r.limits?.errors || [t('STRING tasarımı hesaplanamadı')], groups: [], checks: [], notes: r.notes || [], cfg: c, sit, strings: r };
  const d = r.design, L = r.limits, mod = d.module, inv = d.inverter;
  const iscMax = L.iscMax;
  const nInv = d.config.nInv;
  const used = d.config.mppts.map((m, i) => ({ ...m, mppt: i })).filter((m) => m.ns > 0 && m.np > 0);
  const many = used.length > 1;
  const checks = [], groups = [], notes = [];
  // Voc,maks'a göre verilen "uygun"lar, Voc,maks eksik veriyle (en düşük sıcaklık, βVoc) hesaplandıysa geçersizdir
  const vocGap = limitGaps(L).voc;
  const add = (code, ok0, severity, message0, clause, g = null, extra = {}) => {
    const blind = ok0 === true && vocGap.length > 0 && VOC_CODES.has(code);
    const ok = blind ? null : ok0, message = blind ? message0 + t(' — kontrol edilemedi: {v} girilmemiş', { v: vocGap.join(', ') }) : message0;
    pushCheck(code, ok, severity, message, clause, g, extra);
  };
  const pushCheck = (code, ok, severity, message, clause, g, extra) => checks.push({ code, ok, severity: ok === true ? 'ok' : ok === null ? 'unchecked' : severity, message, clause, mppt: g?.mppt ?? null, ...extra });
  const stopt = { install: c.string.install, Tamb: c.string.Tamb, group: c.string.group, groupMode: c.string.groupMode, izOverride: c.izOverride, Tcond: c.string.Tcond };
  const mnopt = { install: c.main.install, Tamb: c.main.Tamb, group: c.main.group, groupMode: c.main.groupMode, izOverride: c.izOverride, Tcond: c.main.Tcond };
  // STRING boyutlandırma hataları (Voc,maks, ISC, giriş sayısı, MPPT sayısı …) elektrik kararına taşınır; kablo / koruma
  // hesapları yine yapılır. Ayrı kod (PVE.STRING): "pv" kural paketinde STRING paketiyle çift bulgu üretmez.
  // PV.REV hariç: string koruması gereksinimini GESDC kendi sigorta ayarıyla denetler (PVE.FUSE.NEED).
  // PV.INPUTS hariç: giriş sayısı aşımını GESDC birleştirici kutu ile çözer (gerekirse PVE.BOX.NEED aşağıda).
  for (const k of r.checks || []) {
    if (k.ok === false && k.severity === 'error' && k.code !== 'PV.INPUTS' && k.code !== 'PV.REV') add('PVE.STRING', false, 'error', t('STRING denetimi ({code}): {message}', { code: k.code, message: k.message }), k.clause, k.mppt != null ? { mppt: k.mppt } : null, { src: k.code });
    else if (k.ok === null && !(k.code === 'PV.INPUTS' && c.combiner === 'yes')) add('PVE.STRING', null, 'unchecked', t('STRING denetimi ({code}): {message}', { code: k.code, message: k.message }), k.clause, k.mppt != null ? { mppt: k.mppt } : null, { src: k.code });
  }
  // yerleşimdeki modül, sayı ya da stringler başka: bu hesap yalnız STRING'deki değerler içindir
  for (const x of layoutDiff(design.id, env.project)) add('PVE.LAYOUT', x.open ? null : false, 'warning', x.text, '');
  const open = drawnRunGap(env.project, design.id), run = open ? null : longestRun(drawnStrings(env.project, design.id).map((x) => x.longest)), runMin = run ?? open?.min ?? null;
  // çizimdeki en uzun hat bilinmiyorsa girilen boyla bulunan "uygun" kesin değildir
  const openText = open?.drawn ? t(' — kontrol edilemedi: çizimdeki modül ya da string hatları yerleştirmeden sonra silinmiş, taşınmış ya da çoğaltılmış (GESYERLES ile yeniden yerleştirin)') : open?.stale ? t(' — kontrol edilemedi: çizimdeki string hatları eski yerleşime ait, girdiler yerleştirmeden sonra değişti (GESYERLES ile yeniden yerleştirin)') : open?.wait ? t(' — kontrol edilemedi: arazi yüzeyi onay bekliyor, çizimdeki string hatlarının boyu taslaktır (GESARAZI)') : open ? t(' — kontrol edilemedi: çizimdeki en uzun string hattı bilinmiyor, kablo güzergâhının {gap} m bölümü arazi verisi dışında (GESYERLES)', { gap: f(open.gap, 1) }) : '';
  let lossUnknown = false; // bir kablo boyu bile bilinmiyorsa toplam kayıp yazılmaz
  let lossW = 0, lossDrawn = 0, boxes = 0, fuses = 0, strLen = 0, mainLen = 0;
  for (const m of used) {
    const g = { mppt: m.mppt, ns: m.ns, np: m.np };
    const tag = tagOf(g, many);
    g.vocMax = m.ns * L.vocTmin;
    g.Ump = m.ns * mod.Vmp_V;
    g.Imp = mod.Imp_A;
    g.iscMax = iscMax;
    g.npRev = Math.max(m.np, d.parallelGroup ?? 0); // checkDesign (PV.REV) ile aynı
    // string koruması (STRING'deki "string sigortası öngörüldü" işareti, GESDC modu "otomatik" iken sigortayı zorlar)
    const fuseMode = c.fuse.mode === 'auto' && d.stringFuse ? 'fuse' : c.fuse.mode;
    g.fuse = stringProtection({ mod, np: g.npRev, nFused: m.np, iscMax, revFactor: d.opts.revFactor, mode: fuseMode, In: c.fuse.In, Un: c.fuse.Un, vocMax: g.vocMax, earthing: c.earthing });
    for (const k of g.fuse.checks) {
      if (k.code === 'PVE.FUSE.NEED') add(k.code, k.ok, k.severity, k.ok === null
        ? t('{tag}(Np − 1)·ISC MAX = ({npRev} − 1) × {iscMax} A = {value} A; modülün I_MOD_MAX_OCPR değeri yok — string koruması gereksinimi belirlenemedi', { tag, npRev: g.npRev, iscMax: f(iscMax), value: f(k.value) })
        : t('{tag}(Np − 1)·ISC MAX = ({npRev} − 1) × {iscMax} A = {value} A > I_MOD_MAX_OCPR {limit} A: string aşırı akım koruması (gPV) gerekli, ayarda "sigorta yok" seçili', { tag, npRev: g.npRev, iscMax: f(iscMax), value: f(k.value), limit: f(k.limit) }), k.clause, g);
      else if (k.code === 'PVE.FUSE.WIN') add(k.code, k.ok, k.severity, k.value == null
        ? t('{tag}gPV anma aralığında ({lo} < In < {hi} A{v}) standart değer yok — modül / koruma düzenini değiştirin', { tag, lo: f(g.fuse.win.lo, 1), hi: f(g.fuse.win.hi, 1), v: g.fuse.win.ocpr != null ? `, In ≤ ${f(g.fuse.win.ocpr, 0)} A` : '' })
        : t('{tag}gPV In = {value} A {v}{lo} < In < {hi} A{v2}', { tag, value: f(k.value, 0), v: k.ok ? '' : t('DEĞİL: '), lo: f(g.fuse.win.lo, 1), hi: f(g.fuse.win.hi, 1), v2: g.fuse.win.ocpr != null ? t(' ve In ≤ I_MOD_MAX_OCPR {ocpr} A', { ocpr: f(g.fuse.win.ocpr, 0) }) : '' }), k.clause, g);
      else if (k.code === 'PVE.FUSE.UN') add(k.code, k.ok, k.severity, k.value == null ? t('{tag}Sigorta anma gerilimi girilmedi (gereken Un ≥ {limit} V)', { tag, limit: f(k.limit, 0) }) : t('{tag}Sigorta anma gerilimi {value} V {v} Voc,maks {limit} V', { tag, value: f(k.value, 0), v: k.ok ? '≥' : '<', limit: f(k.limit, 0) }), k.clause, g);
    }
    // birleştirici kutu gereksinimi (kablo boyu karşılaştırması için önce belirlenir)
    const inputs = numv(Array.isArray(inv.inputsPerMppt) ? inv.inputsPerMppt[Math.min(m.mppt, inv.inputsPerMppt.length - 1)] : inv.inputsPerMppt);
    g.combinerUsed = c.combiner === 'yes' || (c.combiner === 'auto' && (inputs > 0 ? m.np > inputs : g.fuse.provided && m.np > 2));
    // string kablosu
    g.strCurrent = stringCableCurrent({ iscMax, np: g.npRev, protectedIn: g.fuse.provided ? g.fuse.In : null });
    const strOf = (minS) => sizeCable({ ...stopt, Ireq: g.strCurrent.Ireq, Iop: g.Imp, L: c.string.L, U: g.Ump, vdLimit: c.vd.string, S: c.string.S, minS });
    g.layout = combinerLayout({ np: m.np, nSub: g.combinerUsed ? c.nSub : 1, fuse: g.fuse, earthing: c.earthing });
    // ana DC (alt dizi) kablosu ve koruması; string kablosuyla birlikte seçilir: otomatik kesitler toplam gerilim düşümü sınırını da sağlar
    const spb = Math.max(...g.layout.inputs), base = spb * iscMax, iop = spb * g.Imp, nSub = g.layout.boxes;
    const mainOf = (minS) => {
      const size = (Ireq) => sizeCable({ ...mnopt, Ireq, Iop: iop, L: c.main.L, U: g.Ump, vdLimit: c.vd.main, S: c.main.S, minS });
      const guard = (mc, mode, In) => subArrayProtection({ nSub, iscMaxSa: base, iscSa: spb * mod.Isc_A, IzC: mc.iz?.IzC, mode, In });
      let mc = size(base), sub = guard(mc, c.sub.mode, c.sub.In);
      if (sub.provided && sub.In > base + EPS) { mc = size(sub.In); sub = guard(mc, 'yes', sub.In); } // In ≤ Iz′ seçilen kesitle
      else if (!sub.provided && sub.Irev > base + EPS && c.main.S == null && c.sub.mode === 'none') { mc = size(sub.Irev); sub = guard(mc, 'none'); }
      return { mc, sub };
    };
    const totMax = c.vd.total <= 100 ? c.vd.total : null; // null da null kalır; %100 üstü sınır sayılmaz
    const best = fitTotal(strOf, g.combinerUsed ? mainOf : null, totMax, { str: m.np * (c.string.L ?? 0), main: nSub * (c.main.L ?? 0) });
    g.strCable = best.sc;
    if (best.grown.length) notes.push(t('{tag}Kablo kesiti, DC toplam gerilim düşümü sınırı (%{total}) için büyütüldü: {list}', { tag, total: f(totMax), list: best.grown.map(([main, a, b]) => `${main ? t('Ana DC kablosu') : t('String kablosu')} ${f(a)} → ${f(b)} mm²`).join(', ') }));
    const sc = g.strCable;
    // Çizimdeki en uzun hat girilen boydan uzunsa gerilim düşümü çizimdeki boyla da sağlanmalıdır (kutu varsa ana DC payı düşülür)
    const rest = runMin == null || sc.L == null || (g.combinerUsed && !(c.main.L > 0)) ? null : stringPart(runMin, g.combinerUsed, c.main.L);
    g.drawnL = rest != null && rest > sc.L + 0.05 ? rest : null;
    const pctDrawn = g.drawnL && sc.drop?.pct != null ? (sc.drop.pct * g.drawnL) / sc.L : null;
    const drawnText = pctDrawn == null ? '' : t(' — çizimdeki {L} m ile %{pct}', { L: f(g.drawnL, 1), pct: f(pctDrawn) });
    if (sc.iz) {
      add('PVE.STR.IZ', sc.okIz, 'error', t('{tag}String kablosu {cable}: Iz′ = {Iz} × {kt} × {kg} = {IzC} A {op} gerekli {Ireq} A ({basis})', { tag, cable: cableLabel(sc.S), Iz: f(sc.iz.Iz, 0), kt: f(sc.iz.kt), kg: f(sc.iz.kg), IzC: f(sc.iz.IzC, 1), op: sc.okIz !== false ? '≥' : '<', Ireq: f(sc.Ireq, 2), basis: g.strCurrent.basis }) + gapText(sc), CABLE_REFS.iz, g);
      const okVd = sc.okVd && pctDrawn > c.vd.string + EPS ? false : sc.okVd, blind = okVd === true && !!open;
      add('PVE.STR.VD', blind ? null : okVd, VD_SEV, okVd === null ? t('{tag}String kablosu gerilim düşümü kontrol edilemedi: {v} girilmedi', { tag, v: vdLack(sc) }) : t('{tag}String kablosu ΔU = 2 × {L} m × {I} A × R′({theta} °C) = {dU} V → %{pct} {op} %{limit}', { tag, L: f(sc.L, 1), I: f(g.Imp), theta: f(sc.theta, 0), dU: f(sc.drop.dU), pct: f(sc.drop.pct), op: sc.okVd ? '≤' : '>', limit: f(c.vd.string) }) + drawnText + noVdText(noVd(sc)) + (blind ? openText : ''), CABLE_REFS.vd, g);
    } else add('PVE.STR.IZ', false, 'error', t('{tag}String kablosu: {notes}', { tag, notes: sc.notes.join('; ') }), CABLE_REFS.iz, g);
    // birleştirici kutu
    if (c.combiner === 'none' && inputs > 0 && m.np > inputs) add('PVE.BOX.NEED', false, 'error', t('{tag}{np} string, MPPT başına {inputs} giriş: birleştirici kutu (ya da Y bağlantı) gerekir', { tag, np: m.np, inputs }), PROT_REFS.box, g);

    // ana DC (alt dizi) kablosu
    g.mainCable = null; g.sub = null;
    if (g.combinerUsed) {
      g.spb = spb;
      const { mc, sub } = best;
      g.mainCable = mc; g.sub = sub;
      const basis = sub.provided ? t('In alt dizi {In} A', { In: f(sub.In, 0) }) : nSub > 1 && sub.Irev > base ? t('(n_alt − 1)·ISC MAX,alt = {Irev} A', { Irev: f(sub.Irev) }) : `${spb} × ISC MAX`;
      if (mc.iz) {
        add('PVE.MAIN.IZ', mc.okIz, 'error', t('{tag}Ana DC kablosu {S}: Iz′ = {IzC} A {v} gerekli {Ireq} A ({basis})', { tag, S: cableLabel(mc.S), IzC: f(mc.iz.IzC, 1), v: mc.okIz !== false ? '≥' : '<', Ireq: f(mc.Ireq, 2), basis }) + gapText(mc), CABLE_REFS.iz, g);
        const okVd = mc.okVd;
        add('PVE.MAIN.VD', okVd, VD_SEV, okVd === null ? t('{tag}Ana DC kablosu (birleştirici kutu → evirici) gerilim düşümü kontrol edilemedi: {v} girilmedi', { tag, v: vdLack(mc) }) : t('{tag}Ana DC kablosu ΔU = 2 × {L} m × {iop} A × R′({theta} °C) = {dU} V → %{pct} {v} %{main}', { tag, L: f(mc.L, 1), iop: f(iop), theta: f(mc.theta, 0), dU: f(mc.drop.dU), pct: f(mc.drop.pct), v: mc.okVd ? '≤' : '>', main: f(c.vd.main) }) + noVdText(noVd(mc)), CABLE_REFS.vd, g);
      } else add('PVE.MAIN.IZ', false, 'error', t('{tag}Ana DC kablosu: {notes}', { tag, notes: mc.notes.join('; ') }), CABLE_REFS.iz, g);
      for (const k of sub.checks) {
        if (k.code === 'PVE.SUB.NEED') add(k.code, false, 'error', t('{tag}{nSub} alt dizi paralel: (n − 1)·ISC MAX,alt = {value} A > ana kablo Iz′ {limit} A — alt dizi koruması gerekli', { tag, nSub, value: f(k.value), limit: f(k.limit, 1) }), k.clause, g);
        else if (k.code === 'PVE.SUB.WIN') add(k.code, k.ok, 'error', k.value == null ? t('{tag}Alt dizi koruması için {lo} … {hi} A aralığında standart değer yok', { tag, lo: f(sub.lo, 1), hi: f(sub.hi, 1) }) : t('{tag}Alt dizi koruması In = {value} A {v}{lo} ≤ In ≤ {hi} A (ISC MAX,alt … min(2,4·ISC,alt, Iz′))', { tag, value: f(k.value, 0), v: k.ok ? '' : t('DEĞİL: '), lo: f(sub.lo, 1), hi: f(sub.hi, 1) }), k.clause, g);
        else if (k.code === 'PVE.SUB.INFO') add(k.code, k.ok, 'info', t('{tag}{nSub} alt dizi paralel: ikiden fazla paralel alt dizide koruma düzenini standart metniyle doğrulayın', { tag, nSub }), k.clause, g);
      }
      mainLen += (mc.L ?? 0) * 2 * nSub * nInv;
    } else if (c.main.L > 0 && !g.combinerUsed) notes.push(t('{tag}Birleştirici kutu yok: ana DC kablosu uzunluğu kullanılmadı (stringler doğrudan eviriciye)', { tag }));
    // toplam gerilim düşümü
    // bilinen parça tek başına sınırı aşıyorsa uygunsuzdur; bir parça bilinmiyorsa toplam da bilinmez (eksik parça 0 sayılmaz)
    const parts = [sc.drop?.pct ?? null, ...(g.mainCable ? [g.mainCable.drop?.pct ?? null] : [])];
    const known = parts.reduce((a, x) => a + (x ?? 0), 0), partial = parts.some((x) => x == null);
    g.vdTotal = partial ? null : known;
    g.vdDrawn = partial || pctDrawn == null ? null : known - sc.drop.pct + pctDrawn; // çizimdeki uzun boyla
    const okTot0 = partial && sinir(known, '≤', totMax) !== false ? null : sinir(known, '≤', totMax);
    const okTot = okTot0 && pctDrawn != null && known - sc.drop.pct + pctDrawn > totMax + EPS ? false : okTot0;
    if (g.vdTotal == null || totMax == null) add('PVE.VD.TOTAL', okTot, VD_SEV, okTot === null ? t('{tag}DC toplam gerilim düşümü kontrol edilemedi: {v} girilmedi', { tag, v: partial ? vdLack(sc.drop?.pct == null ? sc : g.mainCable) : t('gerilim düşümü sınırı') }) : t('{tag}DC toplam gerilim düşümü: bilinen parça tek başına %{known} > %{total}', { tag, known: f(known), total: f(c.vd.total) }), CABLE_REFS.vd, g);
    else add('PVE.VD.TOTAL', okTot && open ? null : okTot, VD_SEV, t('{tag}DC toplam gerilim düşümü %{vdTotal} {v} %{total}', { tag, vdTotal: f(g.vdTotal), v: okTot0 ? '≤' : '>', total: f(c.vd.total) }) + (pctDrawn == null ? '' : t(' — çizimdeki {L} m ile %{pct}', { L: f(g.drawnL, 1), pct: f(known - sc.drop.pct + pctDrawn) })) + noVdText(best.none) + (okTot && open ? openText : ''), CABLE_REFS.vd, g);
    // çizimdeki boyla sınır aşılıyorsa ayardaki kısa boya dayanarak "uygun (uyarılarla)" denmez
    const over = pctDrawn != null && (pctDrawn > c.vd.string + EPS || (totMax != null && known - sc.drop.pct + pctDrawn > totMax + EPS));
    if (sc.iz && g.drawnL) add('PVE.STR.LEN', false, over ? 'error' : 'warning', t('{tag}String kablosu boyu ayarda {L} m, çizimdeki en uzun string hattı {run} m (GESYERLES): gerilim düşümü çizimdeki boyla değerlendirildi; kesit, kayıp ve kablo toplamı {L} m ile hesaplandı. GESDC\'de boyu düzeltin', { tag, L: f(sc.L, 1), run: f(g.drawnL, 1) }) + (open ? t(' — hattın arazi verisi dışındaki bölümü planda ölçüldü, gerçek boy daha uzun olabilir') : ''), CABLE_REFS.vd, g);
    // DC yük ayırıcı (evirici girişi; kutu varsa kutu çıkışı da)
    g.sw = dcSwitch({ vocMax: g.vocMax, iMax: m.np * iscMax, Ue: c.sw.Ue, Ie: c.sw.Ie, where: c.sw.integrated ? t('evirici (entegre)') : t('evirici girişi') });
    g.swBox = g.combinerUsed ? dcSwitch({ vocMax: g.vocMax, iMax: (g.spb ?? m.np) * iscMax, where: t('birleştirici kutu çıkışı') }) : null;
    for (const k of g.sw.checks) add(k.code, k.ok, k.severity, t('{tag}DC yük ayırıcı {v}', { tag, v: k.code === 'PVE.SW.UE' ? `Ue = ${f(k.value, 0)} V ${k.ok ? '≥' : '<'} Voc,maks ${f(k.limit, 0)} V` : `Ie = ${f(k.value, 1)} A ${k.ok ? '≥' : '<'} Np·ISC MAX ${f(k.limit, 2)} A` }), k.clause, g);
    if (!c.sw.integrated && (c.sw.Ue == null || c.sw.Ie == null)) add('PVE.SW.DATA', null, 'unchecked', t('{tag}Evirici girişindeki DC yük ayırıcının Ue / Ie değerleri girilmedi (gereken: Ue ≥ {vocMax} V, Ie ≥ {v} A)', { tag, vocMax: f(g.vocMax, 0), v: f(m.np * iscMax, 1) }), PROT_REFS.sw, g);
    // DC SPD
    let Lc = pozitif(c.spd.Lcable) ?? (c.string.L > 0 && (!g.combinerUsed || c.main.L > 0) ? (g.drawnL ?? c.string.L) + (g.combinerUsed ? c.main.L : 0) : null);
    if (open && pozitif(c.spd.Lcable) == null && !(Lc > NEAR_LIMIT_M)) Lc = null; // alt sınır 10 m'yi aşmıyor: gerçek boy aşabilir
    g.spd = dcSpdCheck({ vocMax: g.vocMax, iscMax: m.np * iscMax, iscMaxNear: (g.combinerUsed ? (g.spb ?? m.np) : 1) * iscMax, spd: c.spd.dc, spdNear: c.spd.near, UwInv: c.spd.UwInv, UwMod: c.spd.UwMod, Lcable: Lc, sit });
    g.spdLcable = Lc;
    for (const k of g.spd.checks) {
      const w = k.where === 'near' ? t('modül / kutu tarafı SPD') : t('evirici girişi DC SPD');
      const msg = {
        'PVE.SPD.MISSING': t('{tag}DC SPD tanımlı değil — gereken Tip {type} ({reason}); Ucpv ≥ {vocMax} V, Iscpv ≥ {v} A', { tag, type: g.spd.req.type, reason: g.spd.req.reason, vocMax: f(g.vocMax, 0), v: f(m.np * iscMax, 1) }),
        'PVE.SPD.TYPE': k.ok === null ? t('{tag}{w}: Tip {value} — yapıda dış yıldırımlık (YKS) olup olmadığı girilmedi, tipin yeterliliği kontrol edilemedi', { tag, w, value: k.value }) : t('{tag}{w}: Tip {value} — gereken Tip 1 (ya da 1+2): {reason}', { tag, w, value: k.value, reason: g.spd.req.reason }),
        'PVE.SPD.UCPV': k.value == null ? t('{tag}{w}: Ucpv girilmedi (gereken ≥ {limit} V)', { tag, w, limit: f(k.limit, 0) }) : `${tag}${w}: Ucpv = ${f(k.value, 0)} V ${k.ok ? '≥' : '<'} Voc,maks ${f(k.limit, 0)} V`,
        'PVE.SPD.ISCPV': k.value == null ? t('{tag}{w}: Iscpv girilmedi (gereken ≥ {limit} A)', { tag, w, limit: f(k.limit, 1) }) : t('{tag}{w}: Iscpv = {value} A {v} ISC MAX toplamı {limit} A', { tag, w, value: f(k.value, 1), v: k.ok ? '≥' : '<', limit: f(k.limit, 1) }),
        'PVE.SPD.UP': k.limit == null ? numv(k.where === 'near' ? c.spd.UwMod : c.spd.UwInv) > UW_SANE_KV ? t('{tag}{w}: Uw = {v} kV olanaksız — birimi (V / kV) denetleyin; Up kontrol edilemedi', { tag, w, v: f(numv(k.where === 'near' ? c.spd.UwMod : c.spd.UwInv)) }) : t('{tag}{w}: korunan donanımın darbe dayanım gerilimi Uw girilmedi — Up ≤ {UP_MARGIN}·Uw kontrol edilemedi', { tag, w, UP_MARGIN: f(UP_MARGIN) }) : k.value == null ? t('{tag}{w}: Up girilmedi (gereken Up,etkin ≤ {limit} kV)', { tag, w, limit: f(k.limit) }) : k.ok === null ? t('{tag}{w}: SPD bağlantı iletkeni boyu girilmedi — Up,etkin ≤ {limit} kV kontrol edilemedi', { tag, w, limit: f(k.limit) }) : `${tag}${w}: Up,etkin = ${f(k.value)} kV ${k.ok ? '≤' : '>'} ${f(UP_MARGIN)}·Uw = ${f(k.limit)} kV`,
        'PVE.SPD.LEAD': t('{tag}{w}: bağlantı iletkenleri {value} m > {limit} m', { tag, w, value: f(k.value), limit: f(k.limit) }),
        'PVE.SPD.NEAR': k.ok === null ? t('{tag}Evirici SPD\'si ile modüller arası kablo uzunluğu bilinmiyor — {NEAR_LIMIT_M} m kuralı kontrol edilemedi', { tag, NEAR_LIMIT_M }) : t('{tag}Evirici SPD\'si ile modüller arası kablo {value} m > {NEAR_LIMIT_M} m: modül / birleştirici kutu tarafında ek DC SPD gerekli', { tag, value: f(k.value, 1), NEAR_LIMIT_M }),
      }[k.code];
      add(k.code, k.ok, k.severity, msg, k.clause, g, { where: k.where });
    }
    // kayıplar (STC işletme akımı): string kabloları + ana kablolar, evirici sayısı kadar
    if (sc.drop?.P == null || (g.mainCable && g.mainCable.drop?.P == null)) lossUnknown = true;
    const pStr = (sc.drop?.P ?? 0) * m.np;
    // her kutunun ana kablosu kendi string sayısının akımıyla (7 string / 3 kutu → 3/2/2)
    const pMain = g.mainCable ? g.layout.inputs.reduce((a, n) => a + (sizeCable({ ...mnopt, Ireq: n * iscMax, Iop: n * g.Imp, L: c.main.L, U: g.Ump, vdLimit: c.vd.main, S: g.mainCable.S }).drop?.P ?? 0), 0) : 0;
    g.mainLoss_W = g.mainCable?.drop?.P == null ? null : pMain;
    g.loss_W = (pStr + pMain) * nInv;
    g.Pdc_W = mod.Pmax_W > 0 ? m.ns * m.np * mod.Pmax_W * nInv : null;
    lossW += g.loss_W;
    lossDrawn += g.drawnL ? g.loss_W + pStr * nInv * (g.drawnL / sc.L - 1) : g.loss_W;
    if (g.combinerUsed) { boxes += g.layout.boxes * nInv; fuses += g.layout.fuses.reduce((a, b) => a + b, 0) * nInv; }
    else if (g.fuse.provided) fuses += g.fuse.count * nInv;
    strLen += (sc.L ?? 0) * 2 * m.np * nInv;
    groups.push(g);
  }
  // yazılmış ama kullanılamayan (eksi, 0, olanaksız) değer "otomatik" / "girilmedi" sayılıp onaylanmaz
  const SEC = { acik: true, bos: true }, kutu = groups.some((g) => g.combinerUsed);
  for (const [code, ...a] of [
    ['PVE.STR.IZ', c.string.Tamb, t('Ortam sıcaklığı [°C]'), -60, 120, SEC], ['PVE.FUSE.WIN', cfg?.fuse?.In, t('Sigorta In [A]'), 0, 1e4, SEC], ['PVE.FUSE.UN', cfg?.fuse?.Un, t('Sigorta anma gerilimi [V]'), 0, 1e5, SEC],
    ...(kutu ? [['PVE.MAIN.IZ', c.main.Tamb, t('Ana DC ortam [°C]'), -60, 120, SEC], ['PVE.BOX.NEED', cfg?.nSub, t('MPPT başına kutu (alt dizi) sayısı'), 1, 1000, { tam: true }], ['PVE.SUB.WIN', cfg?.sub?.In, t('Alt dizi In [A]'), 0, 1e4, SEC]] : []),
    ['PVE.SPD.UP', cfg?.spd?.UwInv, t('Evirici DC Uw [kV]'), 0, 1e6, SEC], ['PVE.SPD.UP', cfg?.spd?.UwMod, t('Modül Uw [kV]'), 0, 1e6, SEC], ['PVE.SPD.NEAR', cfg?.spd?.Lcable, t('SPD – modül kablo boyu [m]'), 0, 1e5, SEC],
    ['PVE.AC.SPD.NEAR', cfg?.ac?.Lspd, t('Evirici – pano SPD arası [m]'), 0, 1e5, SEC], ...(c.ac.connection === 'OG' ? [['PVE.AC.TRAFO', cfg?.ac?.trafo_kVA ?? null, t('Trafo gücü [kVA]'), 0, 1e6, { acik: true }]] : []),
  ]) for (const m of alanDenetimi([a])) add(code, null, 'unchecked', m, '');
  // AC tarafı
  const ac = acSide(inv, nInv, c.ac, sit);
  const noTabText = ac.noTab ? t('Evirici AC kablosu kontrol edilemedi: {v} için akım taşıma tablosu yok (alüminyum ya da 60 °C kauçuk yalıtımlı) — bakır PVC ya da XLPE kablo seçin', { v: ac.noTab }) : '';
  if (ac.Iac == null) add('PVE.AC.BRK', null, 'unchecked', t('Evirici AC gücü / akımı yok — AC kesici ve kablo seçilemedi'), AC_REFS.brk);
  else if (ac.bad) for (const [code, ref] of [['PVE.AC.BRK', AC_REFS.brk], ['PVE.AC.CABLE', AC_REFS.cable], ['PVE.AC.VD', AC_REFS.vd]]) add(code, null, 'unchecked', t('Evirici AC tarafı kontrol edilemedi: {v}', { v: ac.bad }), ref);
  else {
    if (ac.mainIn != null && ac.mainIn < ac.Itot - EPS) add('PVE.AC.BRK', false, 'error', t('Ana kesici In = {In} A < ΣIb = {Itot} A', { In: f(ac.mainIn, 0), Itot: f(ac.Itot, 1) }), AC_REFS.brk, null, { where: 'main' });
    add('PVE.AC.BRK', ac.In != null && ac.In >= ac.Iac - EPS, 'error', ac.In == null ? t('Evirici AC akımı {Iac} A için standart kesici değeri yok', { Iac: f(ac.Iac, 1) }) : t('Evirici çıkış kesicisi In = {In} A {v} Ib = {Iac} A', { In: f(ac.In, 0), v: ac.In >= ac.Iac - EPS ? '≥' : '<', Iac: f(ac.Iac, 1) }), AC_REFS.brk);
    if (ac.In == null) add('PVE.AC.CABLE', null, 'unchecked', t('Evirici AC kablosu kontrol edilemedi: kesici anma akımı belirlenemedi'), AC_REFS.cable);
    else if (ac.noTab) add('PVE.AC.CABLE', null, 'unchecked', noTabText, AC_REFS.cable);
    else if (ac.gap.length) add('PVE.AC.CABLE', null, 'unchecked', t('Evirici AC kablosu kontrol edilemedi: {v} girilmemiş', { v: ac.gap.join(', ') }), AC_REFS.cable);
    else if (ac.iz) add('PVE.AC.CABLE', ac.iz.IzC >= ac.In - EPS, 'error', t('Evirici AC kablosu {label}: Iz′ = {IzC} A {op} In {In} A', { label: ac.label, IzC: f(ac.iz.IzC, 1), op: ac.iz.IzC >= (ac.In ?? 0) - EPS ? '≥' : '<', In: f(ac.In, 0) }), AC_REFS.cable);
    else add('PVE.AC.CABLE', false, 'error', t('Evirici AC kablosu: In = {In} A için {IZ_SECTIONS} mm²\'ye kadar uygun kesit bulunamadı', { In: f(ac.In, 0), IZ_SECTIONS: IZ_SECTIONS[IZ_SECTIONS.length - 1] }), AC_REFS.cable);
    if (ac.noTab) add('PVE.AC.VD', null, 'unchecked', noTabText, AC_REFS.vd);
    else if (ac.vd == null || !(c.ac.vdLimit != null && c.ac.vdLimit <= 100)) add('PVE.AC.VD', null, 'unchecked', t('Evirici AC kablosu gerilim düşümü kontrol edilemedi: {v} girilmedi', { v: ac.L == null ? t('kablo uzunluğu') : ac.gap.length ? ac.gap.join(', ') : !(c.ac.vdLimit != null && c.ac.vdLimit <= 100) ? t('gerilim düşümü sınırı') : t('kesit') }), AC_REFS.vd);
    else add('PVE.AC.VD', ac.vd <= c.ac.vdLimit + EPS, VD_SEV, t('Evirici AC kablosu ΔU = %{vd} {op} %{limit} (L = {L} m, {U} V, θ = {theta} °C)', { vd: f(ac.vd), op: ac.vd <= c.ac.vdLimit + EPS ? '≤' : '>', limit: f(c.ac.vdLimit), L: f(ac.L, 1), U: f(ac.ph === 1 ? ac.U0 : ac.U, 0), theta: f(ac.theta, 0) }) + noVdText(ac.vdNone), AC_REFS.vd);
  }
  // OG bağlantı: girilen trafo gücü bütün eviricilerin AC gücünü sürekli taşımalıdır (evirici ya da adet değişince eski trafo onaylanmaz)
  const Sn = c.ac.connection === 'OG' ? pozitif(c.ac.trafo_kVA) : null, Sinv = ac.Pac_W != null && !ac.bad ? ac.Pac_W / 1000 / Math.min(1, pozitif(c.ac.cosphi) ?? 1) : null;
  if (Sn != null) add('PVE.AC.TRAFO', sinir(Sinv, '≤', Sn), 'error', t('Trafo gücü {Sn} kVA, eviricilerin toplam AC gücü {S} kVA (birden çok trafo varsa toplam güçlerini girin)', { Sn: f(Sn, 0), S: f(Sinv, 0) }), '');
  for (const k of ac.spd.checks) {
    const w = k.where === 'inv' ? t('evirici AC çıkışı SPD') : t('bağlantı panosu AC SPD');
    const msg = {
      'PVE.AC.SPD.MISSING': t('Bağlantı (ana dağıtım) panosunda AC SPD tanımlı değil{v}', { v: sit.lps === true ? t(' — yapıda YKS var: Tip 1 (ya da 1+2) gerekir') : '' }),
      'PVE.AC.SPD.TYPE': k.ok === null ? t('{w}: Tip {value} — yapıda dış yıldırımlık (YKS) olup olmadığı girilmedi, tipin yeterliliği kontrol edilemedi', { w, value: k.value }) : t('{w}: Tip {value} — yapıda YKS var, Tip 1 (ya da 1+2) gerekir', { w, value: k.value }),
      'PVE.AC.SPD.UC': k.value == null ? t('{w}: Uc girilmedi (gereken ≥ {limit} V)', { w, limit: f(k.limit, 0) }) : `${w}: Uc = ${f(k.value, 0)} V ${k.ok ? '≥' : '<'} ${f(k.limit, 0)} V (${c.ac.sys})`,
      'PVE.AC.SPD.UP': k.value == null ? t('{w}: Up girilmedi — Up,etkin ≤ Uw = {limit} kV kontrol edilemedi', { w, limit: f(k.limit) }) : k.ok === null ? t('{tag}{w}: SPD bağlantı iletkeni boyu girilmedi — Up,etkin ≤ {limit} kV kontrol edilemedi', { tag: '', w, limit: f(k.limit) }) : `${w}: Up,etkin = ${f(k.value)} kV ${k.ok ? '≤' : '>'} Uw = ${f(k.limit)} kV`,
      'PVE.AC.SPD.LEAD': t('{w}: bağlantı iletkenleri {value} m > {limit} m', { w, value: f(k.value), limit: f(k.limit) }),
      'PVE.AC.SPD.NEAR': k.ok === null ? t('Evirici ile bağlantı panosu SPD\'si arası uzunluk girilmedi: {NEAR_LIMIT_M} m kuralı kontrol edilemedi', { NEAR_LIMIT_M }) : t('Evirici ile bağlantı panosu SPD\'si arası {value} m > {NEAR_LIMIT_M} m: evirici AC uçlarında ek SPD (Tip 2) gerekli', { value: f(k.value, 1), NEAR_LIMIT_M }),
    }[k.code];
    // Uc alt sınırı evirici geriliminden gelir: gerilim olanaksızsa "uygun" denmez
    const blind = ac.bad && k.code === 'PVE.AC.SPD.UC' && k.ok === true;
    add(k.code, blind ? null : k.ok, k.severity, blind ? `${msg} — ${ac.bad}` : msg, k.clause, null, { where: k.where });
  }
  // veri doğrulama bilgisi
  const unverified = groups.some((g) => g.strCable.iz && !g.strCable.iz.verified) || groups.some((g) => g.mainCable?.iz && !g.mainCable.iz.verified);
  if (unverified) add('PVE.DATA', false, 'info', t('Kablo akım taşıma değerleri gösterge veriden (doğrulanmamış) alındı — seçilen kablonun veri sayfasıyla doğrulayın ya da GESDC\'de Iz değerini girin'), CABLE_REFS.table);
  if (sit.source && sit.lps !== false) notes.push(t(sit.lps === true ? N_('YKS durumu: var ({source}){v2}') : N_('YKS durumu: bilinmiyor ({source}){v2}'), { source: sit.source, v2: sit.s != null ? t('; ayırma mesafesi s = {s} m{v}', { s: f(sit.s), v: sit.dist != null ? t(', mevcut {dist} m', { dist: f(sit.dist) }) : '' }) : '' }));
  notes.push(...ac.notes);
  const Pdc = r.totals.Pdc_W;
  // uyarı düzeyindeki uygunsuzluk "uyarılarla" gösterilir; denetlenemeyen ölçüt varken "uygun" denmez
  const ok = birlesik(checks.map((k) => (k.ok === false && k.severity !== 'error' ? true : k.ok)));
  return {
    ok, errors: [], groups, ac, checks, notes, sit, design: d, cfg: c, strings: r,
    totals: { loss_W: lossUnknown ? null : lossW, loss_pct: Pdc > 0 && !lossUnknown ? (100 * lossW) / Pdc : null, Pdc_W: Pdc, boxes, fuses, runOpen: open, drawnRun: Pdc > 0 && groups.some((g) => g.drawnL) ? { set: c.string.L, run: Math.max(...groups.map((g) => g.drawnL || 0)), loss_pct: lossUnknown ? null : (100 * lossDrawn) / Pdc } : null, drawnStr_m: run == null ? null : Math.max(...groups.map((g) => stringPart(run, g.combinerUsed, c.main.L))), strLen_m: strLen, mainLen_m: mainLen, nInv, Pac_W: ac.Pac_W },
  };
}

/** Kontrol edilemeyen ölçütün adı: kod önekine göre ilk eşleşen */
const CODE_NAMES = [['PVE.STR.IZ', N_('string kablosu akım taşıma')], ['PVE.STR.VD', N_('string kablosu gerilim düşümü')], ['PVE.MAIN.IZ', N_('ana DC kablosu akım taşıma')], ['PVE.MAIN.VD', N_('ana DC kablosu gerilim düşümü')],
  ['PVE.VD.TOTAL', N_('DC toplam gerilim düşümü')], ['PVE.FUSE', N_('string sigortası')], ['PVE.SUB', N_('alt dizi koruması')], ['PVE.SW', N_('DC yük ayırıcı')], ['PVE.SPD', N_('DC aşırı gerilim koruması')],
  ['PVE.AC.SPD', N_('AC aşırı gerilim koruması')], ['PVE.AC.TRAFO', N_('trafo gücü')], ['PVE.AC', N_('evirici AC çıkışı')], ['PVE.LAYOUT', N_('yerleşim ile STRING farkı')], ['PV', N_('STRING denetimi')]];
/** Genel karar metni (ekran; out: çizim / rapor dili) */
export function elecVerdict(res, { out = false } = {}) {
  const T = out ? tOut : t;
  if (res.ok === false) return T(N_('UYGUN DEĞİL'));
  if (res.ok == null) return T(N_('Uygunluk kontrol edilemedi — eksik girdi ya da kontrol edilemeyen ölçüt: {v}'), { v: [...new Set((res.checks || []).filter((k) => k.ok == null).map((k) => { const c = k.src || k.code, n = CODE_NAMES.find(([p]) => c.startsWith(p)); return n ? `${T(n[1])} (${c})` : c; }))].join(', ') });
  return elecWorst(res) === 'ok' ? T(N_('DC / AC tasarımı uygun')) : T(N_('Uygun (uyarılarla)'));
}

/** En ağır durum: 'error' | 'warning' | 'unchecked' | 'info' | 'ok' */
export function elecWorst(res) {
  if (!res || res.errors?.length) return 'error';
  const bad = (res.checks || []).filter((k) => k.ok !== true);
  for (const s of ['error', 'warning', 'unchecked', 'info']) if (bad.some((k) => k.severity === s)) return s;
  return 'ok';
}

export { PROT_REFS, CABLE_REFS, SPD_REFS, DC_RATINGS };
