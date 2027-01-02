// Ajan elektrik araçları — kablo kesiti + ortak yardımcılar (saf mantık, DOM yok). Ayrıntı: docs/features/agent-tools-elec.md
//
//   elec_cable_size (read)  Tek devre için kesit seçimi: Ib, In önerisi, Iz′ (IEC 60364-5-52), gerilim düşümü, TN otomatik
//                           kesme (IEC 60364-4-41). Hesap YENİDEN YAZILMAZ: tek devrelik sanal bir pano kurulur ve
//                           src/panel.js computePanel çağrılır (ampCheck → src/ampacity.js, voltageDrop → src/calc.js,
//                           loopCheck → src/ampacity.js). Böylece sayılar pano cetveliyle birebir aynıdır.
//                           Bu aracın eklediği tek adım: Iz′ ve %e için bulunan kesit otomatik kesmeyi sağlamıyorsa
//                           IZ_SECTIONS içinde otomatik kesmeyi (MCB ya da KAK ile) sağlayan ilk kesite çıkılır.
//
// Ortak sözleşme (bu birimin TÜM araçları): her çıktıda
//   varsayimlar   aracın kullandığı kabuller (varsayılan değerler, eksik girdinin yerine konan değerler)
//   uyarilar      sınır aşımları, uygunsuzluklar, doğrulanması gereken bilgiler
//   kaynak_madde  standart / yönetmelik maddeleri (madde numarası doğrulanamayanlar "doğrulanmalı" diye işaretli)
//   motor         sayıları üreten VoltCAD modülleri (dosya ve işlev)
//   not           "Ön tasarım yardımıdır" uyarısı
// alanları bulunur (elecMeta). Öneri araçlarında aynı bilgi önerinin gerekçesine (rationale) de yazılır.
//
// Birimler alan adındadır (L_m, P_kW, S_mm2 …); şemalar additionalProperties: false ile kapalıdır: şema dışı birim
// (ör. L_ft) ya da birimli dizgi ("30 m") çekirdek döngüde reddedilir; run() da aynı şemayla yeniden doğrular (checkInput).
//
// Araç açıklamaları ve şema metinleri modele gider (arayüz dizgisi değildir; cad-read.js ile aynı ilke): t() ile sarılmaz.
// Kullanıcının da görebileceği uyarı / varsayım metinleri t() ile sarılır.
import { computePanel, cableName, rowLimits, RATINGS, VD_DEFAULTS, ETA_DEFAULT } from '../../panel.js';
import { IZ_SECTIONS, insulationOf, hasTable } from '../../ampacity.js';
import { cableConflicts, materialOf } from '../../cabletext.js';
import { validate, formatErrors } from '../schema.js';
import { sandboxDoc, diffToOps } from './cad-lisp.js';
import { entityHash } from '../context.js';
import { fitRows } from './cad-read.js';
import { t, N_ } from '../../i18n.js';

/** Bu birimin araçlarının kaynak etiketi (registry source) */
export const ELEC_SOURCE = 'agent-tools-elec';
/** Elektrik araçlarının çıktı bütçesi (≈ token) */
export const ELEC_BUDGET = 4000;
export const ELEC_MAX_BYTES = 24 * 1024;
/** Ön tasarım uyarısı (Türkçe kaynak; t() çağrı anında) */
export const DISCLAIMER = N_('Ön tasarım yardımıdır: sonuçlar yetkili mühendis tarafından proje kabulleri ve yürürlükteki standart baskısıyla doğrulanmalıdır.');

/** Sayıyı d ondalığa yuvarlar (token tasarrufu); sayı değilse null */
export const rd = (v, d = 3) => (v == null || !Number.isFinite(+v) ? null : Math.round(+v * 10 ** d) / 10 ** d);
const uniq = (a) => [...new Set(a.filter((x) => typeof x === 'string' && x))];

/**
 * Ortak çıktı alanları. o: {assumptions, warnings, sources, engine} (dizgi dizileri; tekrarlar atılır)
 */
export function elecMeta(o = {}) {
  return {
    varsayimlar: uniq(o.assumptions || []),
    uyarilar: uniq(o.warnings || []),
    kaynak_madde: uniq(o.sources || []),
    motor: uniq(o.engine || []),
    not: t(DISCLAIMER),
  };
}

/** Öneri gerekçesi: kısa açıklama + meta (en çok 2000 karakter; öneri deposu da 2000'de keser) */
export function rationaleText(head, meta) {
  const parts = [String(head || '')];
  if (meta.varsayimlar.length) parts.push(t('Varsayımlar: {list}', { list: meta.varsayimlar.join('; ') }));
  if (meta.uyarilar.length) parts.push(t('Uyarılar: {list}', { list: meta.uyarilar.join('; ') }));
  if (meta.kaynak_madde.length) parts.push(t('Kaynak: {list}', { list: meta.kaynak_madde.join('; ') }));
  if (meta.motor.length) parts.push(t('Hesap motoru: {list}', { list: meta.motor.join(', ') }));
  parts.push(meta.not);
  const s = parts.filter(Boolean).join('\n');
  return s.length > 2000 ? s.slice(0, 1999) + '…' : s;
}

/** Girdiyi aracın şemasıyla yeniden doğrular (döngü dışı doğrudan çağrılar için savunma); uymuyorsa Error */
export function checkInput(schema, input) {
  const v = validate(schema, input ?? {});
  if (!v.ok) throw new Error(t('Girdi şemaya uymuyor:\n{errors}', { errors: formatErrors(v.errors) }));
  return input ?? {};
}

/** Satırları bütçeye sığdırır (cad-read fitRows); meta alanları başlıkta kalır */
export const fitElec = (head, rows, key = 'rows', budget = ELEC_BUDGET) => fitRows(head, rows, budget, key);

/** Belge nesnesinin UID'si (yoksa null); doc id → uid eşlemesi */
export function uidOfId(doc, id) { const u = doc?.items?.get(id)?.e?.uid; return typeof u === 'string' ? u : null; }
export const uidsOfIds = (doc, ids) => (ids || []).map((id) => uidOfId(doc, id)).filter(Boolean);
/** uid → doc id eşlemesi */
export function idIndex(doc) {
  const m = new Map();
  for (const [id, it] of doc?.items || []) if (typeof it?.e?.uid === 'string') m.set(it.e.uid, id);
  return m;
}

/**
 * Kum havuzu farkı → İşlem API v1 listesi. mutate(box) kopya belgede çalışır (asıl belge değişmez).
 * cad-lisp diffToOps'a ek olarak blok tanımı farkları da öneriye girer ({op:'block'}): sembol bloğu ekleme
 * (ensureSymbolBlock) ve öznitelik tanımı ekleme (ensureAttdefs) bu araçlarda gereklidir.
 * Sıra: katmanlar → bloklar → nesneler → değişkenler (applyOps eklenen nesnenin katmanını / bloğunu önce görür).
 */
export function sandboxOps(src, mutate) {
  const box = sandboxDoc(src);
  const extra = mutate(box);
  const base = diffToOps(src, box);
  const blocks = [];
  for (const [name, b] of box.blocks) {
    const s = src.blocks?.get(name);
    if (s && entityHash(s) === entityHash(b)) continue;
    const def = structuredClone(b);
    delete def.name;
    blocks.push({ op: 'block', name, def });
  }
  const layers = base.filter((o) => o.op === 'layer');
  const rest = base.filter((o) => o.op !== 'layer');
  return { ops: [...layers, ...blocks, ...rest], box, extra };
}

/** Kum havuzu belgesinde yeni nesne kimliği üretici (box'taki en büyük kimliğin üstünden) */
export function boxIdGen(box) {
  let n = 0;
  for (const id of box.items.keys()) if (typeof id === 'number' && id > n) n = id;
  n += 1e6;
  return () => ++n;
}

// ---------------------------------------------------------------- kaynak maddeler (Türkçe kaynak; t() çağrı anında)
// Madde numaraları kod tabanındaki modüllerin başlık açıklamalarıyla aynıdır. Doğrulanamayanlar "doğrulanmalı" diye işaretlidir.
export const SRC = Object.freeze({
  iz: N_('IEC 60364-5-52 Ek B, Tablo B.52.2–B.52.5 ve B.52.10/B.52.12 (Iz, bakır iletken)'),
  izCorr: N_('IEC 60364-5-52 Tablo B.52.14 (hava sıcaklığı), B.52.15 (toprak sıcaklığı), B.52.17 (gruplama)'),
  overload: N_('IEC 60364-4-43 madde 433.1: Ib ≤ In ≤ Iz, I2 ≤ 1,45·Iz'),
  vd: N_('Elektrik İç Tesisleri Yönetmeliği gerilim düşümü sınırları (sayaçtan sonra aydınlatma/priz %1,5, motor/diğer %3) — proje şartnamesiyle doğrulanmalı'),
  vdIec: N_('IEC 60364-5-52 madde 525 ve Ek G (gerilim düşümü; tavsiye niteliğinde)'),
  adsTN: N_('IEC 60364-4-41 madde 411.4.4: Zs·Ia ≤ U0 (TN sistemde otomatik kesme)'),
  adsRcd: N_('IEC 60364-4-41 madde 411.4.5: KAK ile otomatik kesme (TN-S)'),
  mcb: N_('IEC 60898-1 (MCB ani açma bölgesi B 3–5·In, C 5–10·In, D 10–20·In)'),
  cmin: N_('IEC 60909-0 Tablo 1: cmin = 0,90 (AG +%10 tolerans, en küçük kısa devre akımı)'),
  sc: N_('IEC 60909-0:2016 madde 7.2 (I"k3 = c·Un/(√3·|Zk|)) ve 8.1 (κ, ip) — madde numaraları baskıya göre doğrulanmalı'),
  scTable1: N_('IEC 60909-0 Tablo 1: AG cmax 1,05 (+%6 tolerans) / 1,10 (+%10 tolerans), cmin 0,95 / 0,90'),
  thermal: N_('IEC 60364-4-43 madde 434.5.2 ve Tablo 43A: S ≥ I·√t / k (k: Cu-PVC 115, Cu-XLPE 143, Al-PVC 76, Al-XLPE 94)'),
  icn: N_('IEC 60898-1 Icn / IEC 60947-2 Icu: koruma elemanının kesme kapasitesi baradaki en büyük kısa devre akımından küçük olmamalı'),
  assembly: N_('IEC 61439-1 madde 5.3 (Icw, Ipk, Icc anma kısa devre akımları) ve madde 10.11 (kısa devre dayanımı tasarım doğrulaması) — madde numaraları doğrulanmalı'),
  assembly2: N_('IEC 61439-2 (güç anahtarlama ve kontrol düzeni panoları): pano anma değerleri üreticinin tasarım doğrulamasıyla verilir'),
  light: N_('EN 12464-1:2021 madde 4.3 (Em, Uo = Emin/Em) ve madde 5 / Ek (hesap ızgarası, kenar bandı)'),
  lumen: N_('CIE 40 / CIE 52 lümen yöntemi: N = Ē·A/(Φ·UF·MF)'),
  shr: N_('SHR_max üretici değeridir (armatür ışık dağılımı); varsayılan 1,5 proje kabulüdür'),
  em1838: N_('EN 1838:2013 madde 4.1 (vurgu noktaları), 4.2 (kaçış yolu), 4.3 (anti-panik alanı)'),
  em50172: N_('EN 50172 (acil aydınlatma sistemleri: çalışma süresi, test ve kayıt) — Türkiye yangın yönetmeliği profiliyle doğrulanmalı'),
});
/** Kaynak madde metinleri (arayüz dili) */
export const srcs = (...keys) => keys.map((k) => (SRC[k] ? t(SRC[k]) : k));

// ---------------------------------------------------------------- elec_cable_size

export const METHOD_KEYS = ['A1', 'B1', 'B2', 'C', 'E', 'F', 'D1', 'D2'];
export const KIND_KEYS = ['aydinlatma', 'priz', 'motor', 'diger'];
export const GROUP_MODE_KEYS = ['bunch', 'layer', 'tray', 'ladder'];

export const CABLE_SIZE_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['phase', 'L_m'],
  properties: {
    phase: { type: 'string', enum: ['1F', '3F'], description: '1F: faz-nötr (230 V), 3F: üç fazlı (400 V)' },
    P_kW: { type: 'number', minimum: 0, maximum: 100000, description: 'Güç [kW]. Motorda mil gücü (eta ile elektriksel güce çevrilir).' },
    I_A: { type: 'number', exclusiveMinimum: 0, maximum: 100000, description: 'Yük akımı Ib [A] (P_kW yerine; elektriksel)' },
    cos_phi: { type: 'number', minimum: 0.05, maximum: 1, description: 'Güç katsayısı (varsayılan 0,9)' },
    L_m: { type: 'number', minimum: 0, maximum: 100000, description: 'Hat boyu [m]' },
    U_V: { type: 'number', minimum: 50, maximum: 1000, description: 'Gerilim [V]: 1F faz-nötr (varsayılan 230), 3F faz-faz (varsayılan 400)' },
    kind: { type: 'string', enum: KIND_KEYS, description: 'Devre türü: gerilim düşümü sınırını belirler (varsayılan diger)' },
    eta: { type: 'number', exclusiveMinimum: 0, maximum: 1, description: 'Motor verimi (yalnız kind=motor ve P_kW ile)' },
    material: { type: 'string', enum: ['Cu', 'Al'] },
    cable: { type: 'string', maxLength: 60, description: 'Kablo tipi adı, ör. "NYM 3x2,5", "NYY 5x16", "N2XH 5x25" (yalıtım sınıfı buradan çıkarılır)' },
    insulation: { type: 'string', enum: ['PVC', 'XLPE'], description: 'Yalıtım (cable verilmezse; varsayılan PVC)' },
    method: { type: 'string', enum: METHOD_KEYS, description: 'IEC 60364-5-52 döşeme yöntemi (varsayılan C)' },
    ambient_C: { type: 'number', minimum: -10, maximum: 80, description: 'Hava sıcaklığı [°C] (varsayılan 30)' },
    ground_C: { type: 'number', minimum: 0, maximum: 80, description: 'Toprak sıcaklığı [°C] (D1/D2; varsayılan 20)' },
    group: { type: 'integer', minimum: 1, maximum: 100, description: 'Aynı güzergâhtaki devre sayısı (gruplama)' },
    group_mode: { type: 'string', enum: GROUP_MODE_KEYS, description: 'bunch: demet/boru; layer: duvarda tek sıra; tray: delikli tava; ladder: merdiven tava' },
    S_mm2: { type: 'number', enum: IZ_SECTIONS, description: 'Denetlenecek mevcut kesit [mm²] (verilmezse yalnız öneri)' },
    In_A: { type: 'number', enum: RATINGS, description: 'Koruma anma akımı [A] (verilmezse Ib üstündeki ilk standart değer)' },
    curve: { type: 'string', enum: ['B', 'C', 'D'], description: 'MCB eğrisi (varsayılan B; motorda D önerilir)' },
    Ze_ohm: { type: 'number', minimum: 0, maximum: 100, description: 'Devre başındaki (pano) faz-PE döngü empedansı Ze [Ω]; verilirse otomatik kesme denetlenir' },
    rcd_mA: { type: 'number', enum: [10, 30, 100, 300, 500], description: 'Devre KAK duyarlılığı IΔn [mA] (yoksa KAK yok)' },
    vd_limit_pct: { type: 'number', minimum: 0.1, maximum: 20, description: 'Devre gerilim düşümü sınırı [%] (verilmezse türe göre proje varsayılanı)' },
    parallel: { type: 'integer', minimum: 1, maximum: 12, description: 'Paralel kablo sayısı' },
    x_ohm_km: { type: 'number', minimum: 0, maximum: 2, description: 'Kablo reaktansı [Ω/km] (varsayılan 0,08)' },
  },
};

/** Girdiden tek devrelik sanal pano (computePanel girdisi) */
export function cablePanel(input) {
  const three = input.phase === '3F';
  const U = +input.U_V > 0 ? +input.U_V : three ? 400 : 230;
  const cos = +input.cos_phi > 0 ? +input.cos_phi : 0.9;
  const kind = KIND_KEYS.includes(input.kind) ? input.kind : 'diger';
  const ins = input.cable ? insulationOf(input.cable) : input.insulation || 'PVC';
  let P = +input.P_kW || 0, eta = input.eta;
  if (!(P > 0) && +input.I_A > 0) { P = (three ? Math.sqrt(3) * U * +input.I_A * cos : U * +input.I_A * cos) / 1000; eta = 1; }
  const lim = +input.vd_limit_pct > 0 ? +input.vd_limit_pct : null;
  const c = {
    no: '1', desc: '', kind, phase: three ? '3F' : 'L1', P, cos, L: +input.L_m || 0, cable: input.cable || '', ins, S: +input.S_mm2 || 1.5,
    mat: input.material || materialOf(input.cable) || 'Cu', curve: input.curve || 'B', In: +input.In_A || 0,
    rcd: +input.rcd_mA > 0, rcdIdn: +input.rcd_mA || 30, rcdType: 'A',
    ...(kind === 'motor' ? { eta: +eta > 0 ? +eta : '' } : {}),
    ...(+input.parallel > 1 ? { n: Math.floor(+input.parallel) } : {}),
  };
  // 400/230 V anma gerilimleri (IEC 60038) PANO newPanel ile aynı (U1 = 230 V; 400/√3 = 230,9 V yuvarlanmaz)
  const pn = {
    name: 'AJAN', U: three ? U : (U === 230 ? 400 : U * Math.sqrt(3)), U1: three ? (U === 400 ? 230 : U / Math.sqrt(3)) : U, ks: 1, x: input.x_ohm_km ?? 0.08,
    limitLight: lim ?? VD_DEFAULTS.limitLight, limitSocket: lim ?? VD_DEFAULTS.limitSocket, limitMotor: lim ?? VD_DEFAULTS.limitMotor, limit: lim ?? VD_DEFAULTS.limit,
    supply: '', limitTotal: '', method: input.method || 'C', ambient: input.ambient_C ?? 30, group: input.group ?? 1, groupMode: input.group_mode || 'bunch',
    groundTemp: input.ground_C ?? 20, ksoil: '', kgBuried: '', Ze: input.Ze_ohm ?? '', Ik3: '', Icn: 6, mainRcd: '',
    feeder: { cable: '', L: 0, S: 300, mat: 'Cu' }, circuits: [c],
  };
  return { pn, c, U, cos, kind, ins };
}

const rowAt = (pn, S) => { const p = structuredClone(pn); p.circuits[0].S = S; return computePanel(p).rows[0]; };

/** Önerilen kesitin kablo adı: yalıtıma ve iletkene uymuyorsa null (Al için ad önerilmez) */
function nameFor({ cable, phase, S, ins, mat }) {
  const name = cableName({ cable: cable || (ins === 'XLPE' ? 'N2XH' : ''), phase, S }), q = { cable: name, phase, S, mat };
  return insulationOf(name) === ins && /[0-9]/.test(name) && !cableConflicts(q).length && (cable || mat === 'Cu') ? name : null;
}

/** Satırın denetim özeti (modele dönen) */
function checkOf(r) {
  return {
    S_mm2: +r.S, Iz_table_A: rd(r.Iz, 1), Iz_corrected_A: rd(r.IzC, 1), kt: rd(r.kt, 3), kg: rd(r.kg, 3), In_le_Iz: r.okIz,
    vd_V: rd(r.dU, 2), vd_pct: rd(r.pct, 3), vd_limit_pct: r.lim, vd_ok: r.pct == null ? null : (r.pctMax ?? r.pct) <= r.lim + 1e-9,
    ...(r.loop ? { loop: { Zs_ohm: rd(r.loop.Zs, 4), Ia_A: rd(r.loop.Ia, 1), Ik1min_A: rd(r.loop.Ikmin, 1), mcb_ok: r.loop.ok, rcd_ok: r.loop.okRcd, ok: r.loop.okAny, Lmax_m: rd(r.loop.Lmax, 1) } } : {}),
  };
}

/** elec_cable_size çekirdeği (araçtan bağımsız sınanır). Dönüş: modele dönen sonuç (meta dahil) */
export function cableSize(input) {
  if (!(+input.P_kW > 0) && !(+input.I_A > 0)) throw new Error(t('P_kW ya da I_A verilmeli (sıfırdan büyük)'));
  const { pn, c, U, cos, kind, ins } = cablePanel(input);
  const assumptions = [], warnings = [];
  if (input.U_V == null) assumptions.push(t('Gerilim {U} V alındı', { U }));
  if (input.cos_phi == null) assumptions.push(t('cos φ = 0,9 alındı'));
  if (input.method == null) assumptions.push(t('Döşeme yöntemi C alındı (duvara doğrudan)'));
  if (input.ambient_C == null && !['D1', 'D2'].includes(pn.method)) assumptions.push(t('Hava sıcaklığı 30 °C alındı'));
  if (input.group == null) assumptions.push(t('Gruplama yok (tek devre) alındı'));
  if (input.cable == null && input.insulation == null) assumptions.push(t('Yalıtım PVC (70 °C) alındı'));
  if (input.material == null && !materialOf(input.cable)) assumptions.push(t('Bakır iletken alındı'));
  if (input.vd_limit_pct == null) {
    const L0 = rowLimits(pn, c);
    assumptions.push(t('Gerilim düşümü sınırı %{lim} alındı (devre türü: {kind}; proje kabulü)', { lim: L0.lim, kind }));
  }
  if (kind === 'motor' && c.eta === '') assumptions.push(t('Motor verimi η = {eta} alındı', { eta: ETA_DEFAULT }));
  if (!(+input.P_kW > 0) && +input.I_A > 0) assumptions.push(t('Güç akımdan hesaplandı (P = {P} kW)', { P: rd(c.P, 3) }));
  assumptions.push(t('İletkenlik k = 56 (Cu) / 35 (Al) m/(Ω·mm²); otomatik kesmede sıcak iletken payı c = 1,2 (PVC, ~70 °C) / 1,28 (XLPE, 90 °C); PE kesiti faz kesitine eşit'));
  const engine = ['src/panel.js computePanel', 'src/ampacity.js izCorrected / minSectionForIn / loopCheck', 'src/calc.js voltageDrop / minSection'];
  const sources = srcs('iz', 'izCorr', 'overload', 'vd', 'vdIec');

  const manual = (c.mat !== 'Cu') || !hasTable(ins);
  const r0 = rowAt(pn, c.S);
  if (r0.mccb) assumptions.push(t('125 A üstü koruma kompakt şalterdir (IEC 60947-2): ani açma Ia = 1,2·Ii, Ii = 10·In kabul edildi'));
  else if (input.curve == null) assumptions.push(t('MCB eğrisi B alındı'));
  if (manual) warnings.push(r0.needIzWhy ? t('Iz tablo dışı: {why} — Iz elle girilmeli (VoltCAD tablosu yalnız bakır PVC/XLPE)', { why: r0.needIzWhy }) : t('Iz tablo dışı — elle girilmeli'));
  if (r0.kgMissing) warnings.push(t('Gömülü gruplamada katsayı (B.52.18/B.52.19) elle girilmeli; kg = 1 ile Iz′ yalnız üst sınırdır, In ≤ Iz′ doğrulanamadı'));
  if (r0.warnIn) warnings.push(t('In ({In} A) < Ib ({Ib} A): koruma yük akımının altında', { In: r0.InUsed, Ib: rd(r0.I, 1) }));
  if (!r0.InUsed) warnings.push(t('Ib ({Ib} A) standart anma akımlarının üstünde', { Ib: rd(r0.I, 1) }));
  if (kind === 'motor') warnings.push(t('MCB motoru aşırı yüke karşı korumaz: termik röle ya da motor koruma şalteri (IEC 60947-4-1) gerekir'));
  const Sin = r0.Sin ?? null, Se = r0.Se ?? null;
  let Srec = r0.noSize || manual || Sin == null ? null : r0.Sneed || null; // ölçütlerden birini hiçbir kesit sağlamıyorsa, anma akımı ya da tablo Iz'si yoksa öneri yok
  if (Se == null) warnings.push(t('Gerilim düşümü sınırı 300 mm²\'de de sağlanamıyor: paralel kablo ya da daha yüksek gerilim düşünülmeli'));
  if (!manual && Sin == null && r0.InUsed) warnings.push(t('In ≤ Iz′ hiçbir tablo kesitinde sağlanamıyor (yöntem / gruplama koşullarında)'));
  // otomatik kesme: önerilen kesit sağlamıyorsa IZ_SECTIONS'ta sağlayan ilk kesit
  let Sads = null, adsChecked = false;
  if (+pn.Ze > 0 && r0.InUsed && +c.L > 0) {
    adsChecked = true;
    sources.push(...srcs('adsTN', 'mcb', 'cmin'));
    if (c.rcd) sources.push(...srcs('adsRcd'));
    // cetvelin kendi denetimi (reaktans ve paralel kablo dahil): öneri ile check_recommended çelişemez
    for (const S of IZ_SECTIONS) if (rowAt(pn, S).loop?.okAny) { Sads = S; break; }
    if (Sads == null) warnings.push(t('Otomatik kesme 300 mm²\'de de sağlanamıyor: Ze çok büyük ya da hat çok uzun — KAK ya da başka önlem gerekir'));
  } else assumptions.push(+c.L > 0 ? t('Ze verilmedi ya da 0: otomatik kesme (IEC 60364-4-41) kontrol edilemedi') : t('Hat boyu 0: gerilim düşümü ve otomatik kesme kontrol edilemedi'));
  if (Srec != null && Sads != null && Sads > Srec) { warnings.push(t('Otomatik kesme için kesit {from} → {to} mm²\'ye büyütüldü', { from: Srec, to: Sads })); Srec = Sads; }
  const rec = Srec != null ? rowAt(pn, Srec) : null;
  if (rec?.kgOut) warnings.push(t('Demetteki devre sayısı B.52.17 tablosunun dışında (> 20): In ≤ Iz′ doğrulanamadı'));
  if (rec?.loop && !rec.loop.okAny) warnings.push(t('Önerilen {S} mm² kesitte otomatik kesme sağlanmıyor', { S: Srec }));
  const out = {
    Ib_A: rd(r0.I, 2), In_A: r0.InUsed ?? null, In_auto_A: r0.sug ?? null, ...(r0.mccb ? { curve: null, device: 'MCCB', Ii_A: r0.IiUsed } : { curve: c.curve }), P_el_kW: rd(r0.Pel, 3), U_V: U, cos_phi: cos,
    insulation: ins, method: pn.method,
    S_ampacity_mm2: Sin, S_vdrop_mm2: Se, S_ads_mm2: adsChecked ? Sads : undefined, S_recommended_mm2: Srec,
    cable_name: Srec != null ? nameFor({ cable: input.cable, phase: c.phase, S: Srec, ins, mat: c.mat }) : null,
    ...(input.S_mm2 != null ? { check_given: checkOf(r0) } : {}),
    ...(rec ? { check_recommended: checkOf(rec) } : {}),
  };
  if (input.S_mm2 != null) {
    const g = checkOf(r0);
    if (g.In_le_Iz === false) warnings.push(t('Verilen {S} mm² kesitte In > Iz′ (aşırı yük koruması sağlanmıyor)', { S: input.S_mm2 }));
    if (g.vd_ok === false) warnings.push(t('Verilen {S} mm² kesitte gerilim düşümü %{pct} > %{lim}', { S: input.S_mm2, pct: rd(g.vd_pct, 2), lim: g.vd_limit_pct }));
    if (g.loop && !g.loop.ok) warnings.push(t('Verilen {S} mm² kesitte otomatik kesme sağlanmıyor (Zs = {Zs} Ω)', { S: input.S_mm2, Zs: g.loop.Zs_ohm }));
  }
  if (out.S_ads_mm2 === undefined) delete out.S_ads_mm2;
  return { ...out, ...elecMeta({ assumptions, warnings, sources, engine }) };
}

export function createElecSizeTool() {
  return {
    name: 'elec_cable_size', title: t('Kablo kesiti'), kind: 'read', source: ELEC_SOURCE, maxResultBytes: ELEC_MAX_BYTES, timeoutMs: 10000,
    description: 'Tek bir AG devresi için kablo kesiti seçer ve denetler: yük akımı Ib, koruma In önerisi, IEC 60364-5-52 akım taşıma kapasitesi Iz′ (sıcaklık ve gruplama düzeltmeli, bakır PVC/XLPE), gerilim düşümü (%), Ze verilirse TN otomatik kesme (IEC 60364-4-41, MCB ya da KAK). Sayılar VoltCAD pano cetveliyle (panel.js computePanel) aynıdır; kendin hesaplama, bu çıktıyı kullan. Birimler alan adındadır (L_m metre, P_kW kilovat). Çizimi değiştirmez. Çıktıdaki varsayimlar/uyarilar/kaynak_madde alanlarını kullanıcıya aktar; sonuç ön tasarım yardımıdır.',
    input_schema: CABLE_SIZE_SCHEMA,
    run: async (input) => cableSize(checkInput(CABLE_SIZE_SCHEMA, input)),
  };
}
