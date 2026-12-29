// DC sistem çalışması (DCKISADEVRE + AKUBOYUT) — proje durumunun normalleştirilmesi ve tüm hesapların tek çağrıda
// yürütülmesi. Saf mantık, DOM yok. Kalıcılık: project.ext.dcsys (.vcad ve tarayıcı proje kaydı) — src/ext/dcsys.js.
// Belge: docs/features/dcsys.md
import { dcShortCircuit, acImpedance, SC61660_REF } from './sc61660.js';
import { dcArc, DC_ARC_METHODS } from '../arcflash/dcarc.js';
import { sizeBattery, cellCount, CHEMS, CHEM_KEYS } from './battery.js';
import { upsAutonomy, upsRequired } from './ups.js';
import { ventilation } from './ventilation.js';
import { t, N_, numIn } from '../i18n.js';
import { alanDenetimi } from '../karar.js';

export const DC_STATE_VERSION = 2; // 1: pencerenin açılması örnek hesabı kaydediyor ve rapora ekliyordu
export const SOURCE_KINDS = { battery: t('Akü'), rectifier: t('Doğrultucu'), custom: t('Elle (kondansatör / motor / diğer)') };
export const IBF_BASIS = { Ik: t('Yarı kalıcı Ik (toplam)'), ip: t('Tepe ip (en kötü durum)'), manual: t('Elle') };

const numOr = (v, d = null) => (v === '' || v == null || !Number.isFinite(+v) ? d : +v);
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
let seq = 0;
const newId = () => `s${Date.now().toString(36)}${(seq++).toString(36)}`;

/** Örnek kaynak tanımları (varsayılan değerler yalnız örnektir) */
export function newSource(kind = 'battery') {
  if (kind === 'rectifier') {
    return { id: newId(), kind, name: t('Doğrultucu'), on: true, catalogId: null, UnN_V: 400, f_Hz: 50, c: 1.1, zMode: 'network',
      SkQ_MVA: 250, RXQ: 0.1, Sr_kVA: 25, uk_pct: 6, Pk_W: 600, RN_ohm: null, XN_ohm: null, Rc_ohm: 0, Xc_ohm: 0,
      RDBr_ohm: 0.02, LDBr_H: 0.002, kappa: null, tp_s: null, tau1_s: null, tau2_s: null, Ilim_A: null };
  }
  if (kind === 'custom') return { id: newId(), kind, name: t('Kondansatör / diğer'), on: true, ip_A: null, Ik_A: 0, tp_s: null, tau1_s: null, tau2_s: null };
  return { id: newId(), kind: 'battery', name: t('Akü'), on: true, catalogId: null, UnB_V: 220, cells: 104, Ri_mOhm: 0.6, Rconn_mOhm: 2, RB_ohm: null,
    RBL_ohm: 0.005, LBBr_H: 20e-6, tp_s: null, tau1_s: null };
}

export function defaultState() {
  return {
    version: DC_STATE_VERSION, report: false, usedSc: false, usedBatt: false,
    sc: { UnDC_V: 220, Rc_ohm: 0, Tk_s: 1, Icu_kA: null, sources: [newSource('battery'), newSource('rectifier')] },
    arc: { on: true, method: 'doan', basis: 'Ik', Ibf_kA: null, T_s: 0.5, D_mm: 455, gap_mm: 25, box: false, boxFactor: 3, a_mm: null, k: null, thresholdCal: 40 },
    batt: { chem: 'PbA-VRLA', Umax_V: 242, Umin_V: 187, n: null, catalogId: null, Cref_Ah: 100, table: null, T_C: 15, Tt: null, DM: 1.1, AF: 1.25,
      periods: [{ label: t('Kesici açma + sürekli yük'), A: 120, M: 1 }, { label: t('Sürekli yük'), A: 40, M: 58 }, { label: t('Sürekli + kapama'), A: 60, M: 1 }],
      random: { A: 0, M: 1 } },
    ups: { on: false, P_W: 10000, eta: 0.94, t_min: 15, chem: 'PbA-VRLA', n: 240, C_Ah: 100, strings: 1, H_h: null, k: null, AF: 1.25, Tt: null, catalogId: null, useTable: true },
    vent: { on: true, n: null, Crt_Ah: null, Igas: null, mode: 'float', chem: null },
  };
}

// kaynak kimliği ve adlar (arayüz diline bağlı) sayılmaz
const bare = (o) => JSON.stringify(o, (k, v) => (k === 'id' || k === 'name' || k === 'label' ? undefined : v));
const SC_PART = ['sc', 'arc'], BATT_PART = ['batt', 'ups', 'vent'];
const isExample = (st, part) => { const d = defaultState(); return part.every((k) => bare(st[k]) === bare(d[k])); };
/** Kısa devre / akü alanlarının hepsi programın örnek değerinde: projeye ait veri girilmemiştir */
export const scIsExample = (st) => isExample(st, SC_PART);
export const battIsExample = (st) => isExample(st, BATT_PART);
// eski kayıtta kullanıcının değiştirdiği ad da veridir; program adları arayüz dilinde ya da kaynak dilinde yazılıdır
const OWN_NAMES = [N_('Akü'), N_('Doğrultucu'), N_('Kesici açma + sürekli yük'), N_('Sürekli yük'), N_('Sürekli + kapama')].flatMap((s) => [s, t(s)]);
const unnamed = (list) => list.every((x) => OWN_NAMES.includes(x.name ?? x.label));

/** Kalıcı durumu tamamlar/düzeltir (yerinde değil; yeni nesne) */
export function normalizeState(raw) {
  const d = defaultState();
  const r = obj(raw);
  // usedSc / usedBatt: ilgili çalışma rapora eklenir (pencerelerdeki kutu); report: en az biri
  const out = { version: DC_STATE_VERSION, report: false, usedSc: !!r.usedSc, usedBatt: !!r.usedBatt };
  out.sc = { ...d.sc, ...obj(r.sc) };
  out.sc.sources = Array.isArray(r.sc?.sources) ? r.sc.sources.filter((s) => s && typeof s === 'object').map((s) => {
    const kind = SOURCE_KINDS[s.kind] ? s.kind : 'battery';
    return { ...newSource(kind), ...s, kind, id: s.id || newId() };
  }) : d.sc.sources;
  out.arc = { ...d.arc, ...obj(r.arc) };
  if (!['doan', 'stokes', 'both'].includes(out.arc.method)) out.arc.method = 'doan';
  if (!IBF_BASIS[out.arc.basis]) out.arc.basis = 'Ik';
  out.batt = { ...d.batt, ...obj(r.batt) };
  if (!CHEM_KEYS.includes(out.batt.chem)) out.batt.chem = 'PbA-VRLA';
  out.batt.periods = Array.isArray(r.batt?.periods) ? r.batt.periods.filter((x) => x && typeof x === 'object').map((x) => ({ label: String(x.label ?? ''), A: x.A ?? null, M: x.M ?? null })) /* boş akım 0 A sayılmaz: sizeBattery periyodu adıyla ister */ : d.batt.periods;
  out.batt.random = r.batt && 'random' in r.batt ? (r.batt.random && typeof r.batt.random === 'object' ? { A: r.batt.random.A ?? 0, M: 'M' in r.batt.random ? r.batt.random.M : 1 } : null) : d.batt.random;
  out.ups = { ...d.ups, ...obj(r.ups) };
  if (!CHEM_KEYS.includes(out.ups.chem)) out.ups.chem = 'PbA-VRLA';
  out.vent = { ...d.vent, ...obj(r.vent) };
  if (!(r.version >= 2)) { // eski kayıtta "used" yalnız pencerenin açıldığını söyler: örnekte kalan çalışma kullanıcının değildir
    out.usedSc &&= r.report !== false && !(scIsExample(out) && unnamed(out.sc.sources));
    out.usedBatt &&= r.report !== false && !(battIsExample(out) && unnamed(out.batt.periods));
  }
  out.report = out.usedSc || out.usedBatt;
  return out;
}

/**
 * Boşalma tablosu metni → [[t_dk, I_A], …]. Her satır "t;I", "t I", "t<TAB>I" ya da "t, I" (virgül + boşluk ayırıcı);
 * ondalık virgül desteklenir ("1,5;620"). Ayırıcı çevresindeki boşluklar boş sütun üretmez.
 */
export function parseDischargeTable(text) {
  return String(text || '').split(/\r\n|\r|\n/).map((l) => l.trim()).filter(Boolean)
    .map((l) => l.split(/\s*[;\t]\s*|\s*,\s+|\s+/).filter((x) => x !== '').map((x) => +x.replace(',', '.')))
    .filter((r) => r.length >= 2 && r[0] > 0 && r[1] > 0).map((r) => [r[0], r[1]]);
}

// ---------------------------------------------------------------- katalog kaydını alanlara uygulama

/**
 * Katalog kaydı seçildiğinde kaydın değerlerini hedef alanlara yazar (yerinde). Örnek varsayılanlarla önceden dolu alanlar
 * (ör. UnB_V 220, Ri 0,6 mΩ, Sr 25 kVA, KGK C 100 Ah) aksi hâlde resolve* içindeki "yalnız boşsa kayıttan" kuralı yüzünden
 * kayıt değerini hiç almazdı. Kayıttan gelebilen her alan kayıtla değişir: kayıtta olmayan değer boşaltılır, yoksa önceki
 * cihazın değeri (ör. akım sınırı) yeni kayıtta kalır ve akımı küçük gösterir. target: 'battery' | 'rectifier' (kısa devre kaynağı),
 * 'batt' (akü boyutlandırma), 'ups' (KGK). Dönüş: değiştirilen alan adları.
 */
export function applyCatalogRecord(o, rec, target) {
  const changed = [];
  if (!o || !rec || typeof rec !== 'object') return changed;
  const d = obj(rec.dc);
  const pos = (v) => (Number.isFinite(+v) && +v > 0 ? +v : null);
  const nn = (v) => (v != null && v !== '' && Number.isFinite(+v) && +v >= 0 ? +v : null);
  const set = (k, v) => { if ((o[k] ?? null) !== v) { o[k] = v; changed.push(k); } };
  if (target === 'battery' && rec.kind === 'BATTERY') {
    let Ri = pos(d.Ri_mOhm);
    if (Ri == null && pos(d.Isc_A) && pos(d.Vnom_V)) Ri = (d.Vnom_V / d.Isc_A) * 1000;
    set('Ri_mOhm', Ri);
    // RB doğrudan girilmişse kayıt Ri'si hiç kullanılmazdı: RB = n · Ri + bağlantılar yeniden hesaplansın
    if (o.RB_ohm != null && o.RB_ohm !== '') { o.RB_ohm = null; changed.push('RB_ohm'); }
    const cells = pos(o.cells);
    set('UnB_V', cells && pos(d.Vnom_V) ? +(cells * d.Vnom_V).toFixed(6) : null);
  } else if (target === 'rectifier' && rec.kind === 'RECTIFIER') {
    set('UnN_V', pos(d.Uac_V)); set('Sr_kVA', pos(d.Sr_kVA)); set('uk_pct', pos(d.uk_pct));
    // eski trafonun yük kaybı yeni cihaza taşınmaz: kayıtta Pk yoksa 0 (RT = 0 → tepe akım güvenli yönde)
    set('Pk_W', pos(d.Pk_W) ?? 0);
    set('RDBr_ohm', nn(d.RD_mOhm) != null ? d.RD_mOhm / 1000 : null);
    set('LDBr_H', nn(d.LD_mH) != null ? d.LD_mH / 1000 : null);
    set('Ilim_A', pos(d.Ilim_A));
  } else if ((target === 'batt' || target === 'ups') && rec.kind === 'BATTERY') {
    if (d.chem && CHEMS[d.chem]) set('chem', d.chem);
    // elle girilen tablo kaydın tablosunun önüne geçer: yeni kayıtta önceki akünün tablosu kalmasın
    if (target === 'batt') { set('table', null); set('tableVend_V', null); set('Cref_Ah', pos(d.C_Ah)); }
    if (target === 'ups') { set('C_Ah', pos(d.C_Ah)); set('H_h', pos(d.Crt_h)); }
  }
  return changed;
}

/**
 * "— elle —" seçilince: değerler düzenlenmek üzere alanlarda kalır, ama kayıttan gelen akım sınırı silinir (sınırlama yalnız
 * o cihazın özelliğidir; silinmesi akımı büyütür, güvenli yön). Elle değiştirilmiş sınıra dokunulmaz.
 */
export function releaseCatalogRecord(o, rec, target) {
  if (target !== 'rectifier' || rec?.kind !== 'RECTIFIER' || o?.Ilim_A == null || o.Ilim_A !== rec.dc?.Ilim_A) return [];
  o.Ilim_A = null;
  return ['Ilim_A'];
}

// ---------------------------------------------------------------- kaynak çözümleme (katalog + elle)

/**
 * Akü kaynağının hesap girdileri: RB = (hücre/blok sayısı · Ri + bağlantılar) ya da doğrudan RB; katalog kaydı (BATTERY)
 * Ri / Isc / anma gerilimini tamamlar.
 */
export function resolveBattery(s, lookup = () => null) {
  const rec = s.catalogId ? lookup(s.catalogId) : null;
  const d = rec?.kind === 'BATTERY' ? rec.dc || {} : {};
  const cells = numOr(s.cells) ?? null;
  let Ri = numOr(s.Ri_mOhm);
  if (!(Ri > 0) && d.Ri_mOhm > 0) Ri = d.Ri_mOhm;
  if (!(Ri > 0) && d.Isc_A > 0 && d.Vnom_V > 0) Ri = (d.Vnom_V / d.Isc_A) * 1000;
  let RB = numOr(s.RB_ohm);
  let RBsrc = 'girdi';
  if (!(RB > 0) && cells > 0 && Ri > 0) { RB = (cells * Ri + numOr(s.Rconn_mOhm, 0)) / 1000; RBsrc = `${cells} · ${Ri} mΩ + ${numOr(s.Rconn_mOhm, 0)} mΩ`; }
  let Un = numOr(s.UnB_V);
  if (!(Un > 0) && cells > 0 && d.Vnom_V > 0) Un = cells * d.Vnom_V;
  return { kind: 'battery', name: s.name, UnB_V: Un, RB_ohm: RB, RBL_ohm: numOr(s.RBL_ohm, 0), LBBr_H: numOr(s.LBBr_H, 0), tp_s: numOr(s.tp_s), tau1_s: numOr(s.tau1_s), RBsrc, rec };
}

/** Doğrultucu kaynağının hesap girdileri: AC empedansı doğrudan (zMode 'direct') ya da şebeke + trafo verisinden */
export function resolveRectifier(s, lookup = () => null) {
  const rec = s.catalogId ? lookup(s.catalogId) : null;
  const d = rec?.kind === 'RECTIFIER' ? rec.dc || {} : {};
  const U = numOr(s.UnN_V, d.Uac_V ?? null);
  let RN = numOr(s.RN_ohm), XN = numOr(s.XN_ohm), z = null;
  if (s.zMode !== 'direct') {
    z = acImpedance({ Ur_V: U, SkQ_MVA: s.SkQ_MVA, RXQ: s.RXQ, c: s.c, Sr_kVA: numOr(s.Sr_kVA, d.Sr_kVA ?? null), uk_pct: numOr(s.uk_pct, d.uk_pct ?? null), Pk_W: s.Pk_W, Rc_ohm: s.Rc_ohm, Xc_ohm: s.Xc_ohm });
    RN = z.ok ? z.RN : null; XN = z.ok ? z.XN : null; // hata: 'direct' kipinden kalan eski değerler kullanılmaz
  }
  return {
    kind: 'rectifier', name: s.name, UnN_V: U, RN_ohm: RN, XN_ohm: XN, z,
    RDBr_ohm: numOr(s.RDBr_ohm, d.RD_mOhm != null ? d.RD_mOhm / 1000 : 0), LDBr_H: numOr(s.LDBr_H, d.LD_mH != null ? d.LD_mH / 1000 : 0),
    c: numOr(s.c, 1.1), f_Hz: numOr(s.f_Hz, 50), kappa: numOr(s.kappa), tp_s: numOr(s.tp_s), tau1_s: numOr(s.tau1_s), tau2_s: numOr(s.tau2_s),
    Ilim_A: numOr(s.Ilim_A, d.Ilim_A ?? null), rec,
  };
}

const BOS = { bos: true }, ARTI = { acik: true, bos: true };
/** Kaynak alanlarının girdi hataları (yalnız seçili kipte görünen alanlar; boş alan katalogdan, tipik değerden ya da 0'dan gelir) */
function sourceErrors(s) {
  const tau = [[s.tp_s, 'tp [s]', 0, 1e3, ARTI], [s.tau1_s, 'τ1 [s]', 0, 1e3, ARTI], [s.tau2_s, 'τ2 [s]', 0, 1e3, ARTI]];
  if (s.kind === 'battery') return alanDenetimi([[s.cells, t('Seri hücre/blok sayısı'), 0, 1e4, ARTI], [s.UnB_V, t('Anma gerilimi UnB [V]'), 0, 1e4, BOS], [s.Ri_mOhm, t('Hücre/blok iç direnci Ri [mΩ]'), 0, 1e4, BOS], [s.RBL_ohm, t('Akü dalı iletken direnci RBL [Ω]'), 0, 100, BOS], [s.Rconn_mOhm, t('Hücre bağlantıları toplamı [mΩ]'), 0, 1e6, BOS], [s.RB_ohm, t('RB doğrudan [Ω]'), 0, 1e3, ARTI], ...tau.slice(0, 2)]);
  if (s.kind !== 'rectifier') return [];
  const ag = s.zMode === 'direct' ? [] : [[s.SkQ_MVA, t('Şebeke S"kQ [MVA]'), 0, 1e6, ARTI], [s.RXQ, t('Şebeke R/X'), 0, 10], [s.Sr_kVA, t('Trafo Sr [kVA]'), 0, 1e6, ARTI], [s.uk_pct, t('Trafo uk [%]'), 0, 100, ARTI],
    [s.Pk_W, t('Trafo Pk [W]'), 0, 1e7, BOS], [s.Rc_ohm, t('Komütasyon bobini R [Ω]'), 0, 1e3, BOS], [s.Xc_ohm, t('Komütasyon bobini X [Ω]'), 0, 1e3, BOS]];
  return alanDenetimi([...ag, [s.UnN_V, t('AC anma gerilimi UnN [V]'), 0, 1e5, BOS], [s.RDBr_ohm, t('DC dalı RDBr [Ω]'), 0, 100, BOS], [s.LDBr_H, t('DC dalı LDBr [H]'), 0, 100, BOS], [s.c, t('Gerilim çarpanı c'), 0.5, 2], [s.f_Hz, t('Frekans [Hz]'), 0, 1000, { acik: true }], [s.kappa, t('κD (Şekil 8) [-]'), 0, 10, ARTI], [s.Ilim_A, t('Akım sınırı Ilim [A]'), 0, 1e6, ARTI], ...tau]);
}
export function resolveSource(s, lookup) {
  if (s.kind === 'battery') return resolveBattery(s, lookup);
  if (s.kind === 'rectifier') return resolveRectifier(s, lookup);
  return { kind: 'custom', name: s.name, ip_A: numOr(s.ip_A), Ik_A: s.Ik_A === undefined ? 0 : numOr(s.Ik_A, NaN), tp_s: numOr(s.tp_s), tau1_s: numOr(s.tau1_s), tau2_s: numOr(s.tau2_s) };
}

// ---------------------------------------------------------------- çalışmalar

/** DC kısa devre + DC ark */
export function runShortCircuit(st, { lookup = () => null } = {}) {
  const S = normalizeState(st);
  const sources = S.sc.sources.filter((s) => s.on !== false).map((s) => ({ ...resolveSource(s, lookup), id: s.id, girdi: sourceErrors(s) }));
  const sc = dcShortCircuit({ sources, UnDC_V: numOr(S.sc.UnDC_V), Rc_ohm: numOr(S.sc.Rc_ohm, 0), Tk_s: numOr(S.sc.Tk_s, 1) });
  // geçersiz Rc 0 sayılmaz (toplam alt sınır bile olmazdı); geçersiz Tk ile Ith verilmez
  const rcHata = alanDenetimi([[S.sc.Rc_ohm, t('Ortak dal direnci Rc [Ω]'), 0, 1e3, BOS]]);
  if (rcHata.length) { sc.ok = false; sc.total = { ok: false, errors: rcHata }; }
  else if (sc.total.ok && alanDenetimi([[S.sc.Tk_s, 'Tk', 0, 100, { acik: true }]]).length) sc.total.Ith = sc.total.joule = null;
  const issues = [];
  const add = (code, severity, text, data = {}) => issues.push({ code, severity, text, data });
  for (const e of sc.errors) add('DC.SC.INPUT', 'error', e);
  for (const e of alanDenetimi([[S.sc.Rc_ohm, t('Ortak dal direnci Rc [Ω]'), 0, 1e3, BOS], [S.sc.Tk_s, t('Joule integrali süresi Tk [s]'), 0, 100, { acik: true }], [S.sc.Icu_kA, t('Koruma DC kesme kapasitesi [kA]'), 0, 1000, ARTI]])) add('DC.SC.INPUT', 'error', e);
  const girdiArk = S.arc.on ? alanDenetimi([[S.arc.T_s, t('Ark süresi T [s]'), 0, 60, BOS], ...(S.arc.box && S.arc.method !== 'stokes' ? [[S.arc.boxFactor, t('Muhafaza çarpanı'), 1, 20]] : [])]) : [];
  for (const e of girdiArk) add('DC.ARC.INPUT', 'warning', e);
  if (S.arc.on) for (const e of alanDenetimi([[S.arc.thresholdCal, t('Kullanıcı eşiği [cal/cm²]'), 0, 1e4, ARTI]])) add('DC.ARC.INPUT', 'warning', e);
  for (const w of sc.warnings) add('DC.SC.APPROX', 'info', w);
  for (const w of sc.total.notes || []) add('DC.SC.RC', 'warning', w); // Rc kabulleri: pencerede ve raporda
  let arc = null;
  const T = sc.total;
  const Icu = numOr(S.sc.Icu_kA);
  const eksik = (T?.missing || []).join(', ');
  if (T?.ok && T.incomplete) add('DC.SC.PARTIAL', 'unchecked', t('Toplam kısa devre akımı eksik, sonuçlar en az değerdir: {list} hesaba katılamadı', { list: eksik }));
  if (!T?.ok && Icu > 0) add('DC.SC.ICU', 'unchecked', t('Kesme kapasitesi KONTROL EDİLEMEDİ: toplam kısa devre akımı hesaplanamadı'));
  if (T?.ok && Icu > 0) {
    if (T.Ik / 1000 > Icu) add('DC.SC.ICU', 'error', t('Yarı kalıcı kısa devre akımı Ik = {Ik} kA > koruma cihazı DC kesme kapasitesi {Icu} kA', { Ik: numIn(t, (T.Ik / 1000), 2), Icu: numIn(t, Icu) }), { Ik: T.Ik, Icu });
    else if (T.incomplete) add('DC.SC.ICU', 'unchecked', t('Kesme kapasitesi KONTROL EDİLEMEDİ: Ik en az {Ik} kA, eksik kaynak: {list}', { Ik: numIn(t, (T.Ik / 1000), 2), list: eksik }), { Ik: T.Ik, Icu });
    else if (T.IkMax / 1000 > Icu) add('DC.SC.ICU', 'warning', t('Kesme kapasitesi KONTROL EDİLEMEDİ: Ik = {Ik} kA ≤ {Icu} kA, ancak ortak dal direnci kabulleriyle gerçek Ik {IkMax} kA\'ya kadar çıkabilir (ip = {ip} kA)', { Ik: numIn(t, (T.Ik / 1000), 2), Icu: numIn(t, Icu), IkMax: numIn(t, (T.IkMax / 1000), 2), ip: numIn(t, (T.ip / 1000), 2) }), { Ik: T.Ik, IkMax: T.IkMax, Icu });
    else if (T.ip / 1000 > Icu) add('DC.SC.IP', 'warning', t('Tepe akım ip = {ip} kA, kesme kapasitesi {Icu} kA\'yı aşıyor (Ik uygun) — cihazın DC tepe dayanımını üretici verisiyle denetleyin', { ip: numIn(t, (T.ip / 1000), 2), Icu: numIn(t, Icu) }), { ip: T.ip, Icu });
  }
  if (S.arc.on && !girdiArk.length) {
    const basis = S.arc.basis;
    const Ibf_kA = basis === 'manual' ? numOr(S.arc.Ibf_kA) : T?.ok ? (basis === 'ip' ? T.ip : T.Ik) / 1000 : null;
    if (!(Ibf_kA > 0)) add('DC.ARC.INPUT', 'warning', t('DC ark: Ibf yok (kısa devre hesaplanamadı ya da elle girilmedi)'));
    else {
      arc = dcArc({ method: S.arc.method, Vsys_V: numOr(S.sc.UnDC_V), Ibf_kA, T_s: numOr(S.arc.T_s), D_mm: numOr(S.arc.D_mm), gap_mm: numOr(S.arc.gap_mm),
        box: !!S.arc.box, boxFactor: numOr(S.arc.boxFactor, 3), a_mm: S.arc.a_mm, k: S.arc.k });
      arc.Ibf_kA = Ibf_kA; arc.basis = basis;
      arc.incomplete = basis !== 'manual' && !!T.incomplete; // Ibf alt sınır: enerji ve sınır da "en az"
      if (arc.ok && arc.method === 'both' && !arc.stokes.ok) add('DC.ARC.INPUT', 'warning', `${DC_ARC_METHODS.stokes}: ${arc.stokes.errors.join('; ')}`);
      if (arc.ok && arc.incomplete) add('DC.ARC.PARTIAL', 'unchecked', t('DC ark enerjisi ve sınırı en az değerdir: Ibf eksik kaynaklarla hesaplandı ({list})', { list: eksik }));
      if (arc.ok && arc.incomplete) add('DC.ARC.TIME', 'unchecked', t('DC arkta en az değer yalnız girilen ark süresi içindir: gerçek akımda açma süresi başkaysa enerji daha küçük ya da daha büyük olabilir'));
      if (!arc.ok) add('DC.ARC.INPUT', 'warning', t('DC ark hesaplanamadı: {errors}', { errors: (arc.main?.errors || []).join('; ') }));
      else {
        const thr = numOr(S.arc.thresholdCal);
        if (thr > 0 && arc.main.E_cal > thr) add('DC.ARC.THRESH', 'warning', t('DC olay enerjisi {E_cal} cal/cm² > kullanıcı eşiği {thr} cal/cm² (yaygın uygulama — standart hükmü değildir)', { E_cal: numIn(t, arc.main.E_cal, 1), thr: numIn(t, thr) }), { E_cal: arc.main.E_cal });
        for (const w of [...(arc.doan?.warnings || []), ...(arc.stokes?.warnings || [])]) add('DC.ARC.NOTE', 'info', w);
      }
    }
  }
  return { state: S, sources, sc, arc, issues, ref: SC61660_REF };
}

/** Akü boyutlandırma + KGK özerkliği + havalandırma */
export function runBattery(st, { lookup = () => null } = {}) {
  const S = normalizeState(st);
  const B = S.batt;
  const issues = [];
  const add = (code, severity, text, data = {}) => issues.push({ code, severity, text, data });
  const rec = B.catalogId ? lookup(B.catalogId) : null;
  const d = rec?.kind === 'BATTERY' ? rec.dc || {} : {};
  const chem = d.chem && CHEMS[d.chem] ? d.chem : B.chem;
  const table = Array.isArray(B.table) && B.table.length >= 2 ? B.table : d.discharge?.length >= 2 ? d.discharge : null;
  const tableVend = !table ? undefined : table === B.table ? numOr(B.tableVend_V) : numOr(d.Vend_V);
  const Cref = table === B.table ? numOr(B.Cref_Ah, 100) : numOr(d.C_Ah, numOr(B.Cref_Ah, 100));
  const sizes = Array.isArray(B.sizes) ? B.sizes : [];
  const girdi = alanDenetimi([[B.n, t('Hücre sayısı n'), 1, 1e4, BOS], [B.T_C, t('En düşük elektrolit sıcaklığı [°C]'), -60, 80, BOS], [B.Tt, t('Sıcaklık çarpanı Tt'), 0, 100, ARTI]]);
  const batt = sizeBattery({ chem, periods: B.periods, random: B.random && B.random.A !== '' && +B.random.A !== 0 ? B.random : null, table, Cref_Ah: Cref, Href_h: d.Crt_h ?? null,
    T_C: B.T_C, Tt: B.Tt, DM: B.DM, AF: B.AF, sizes, Umax_V: B.Umax_V, Umin_V: B.Umin_V, n: B.n, tableVend_V: tableVend });
  girdi.push(...(table && table === B.table ? alanDenetimi([[B.tableVend_V, t('Tablonun bitiş gerilimi [V/hücre]'), 0, 100, ARTI]]) : []));
  if (girdi.length) { batt.ok = false; batt.errors.push(...girdi); }
  batt.catalog = rec ? { id: rec.id, description: rec.description } : null;
  if (!batt.ok) for (const e of batt.errors) add('DC.BAT.INPUT', 'error', e);
  else {
    const cw = batt.cells?.warnings || []; // gerilim sınırı bulguları rapora da yazılır (info yazılmaz)
    for (const w of batt.warnings) add(cw.includes(w) ? 'DC.BAT.CELL' : 'DC.BAT.NOTE', cw.includes(w) ? 'warning' : 'info', w);
    for (const e of batt.cells?.errors || []) add('DC.BAT.CELL', 'error', e);
    if (numOr(B.T_C) == null && !(numOr(B.Tt) > 0)) add('DC.BAT.TEMP', 'warning', t('En düşük elektrolit sıcaklığı girilmedi: 25 °C alındı. Daha soğuk ortamda gereken kapasite daha büyüktür'));
    for (const w of batt.unverified) add('DC.BAT.TABLE', 'unchecked', w);
    // yalnız kesin bilinen alt sınır yetersizlik kararı verir; "≤" / "≥" ile kalan aralık kontrol edilemedi
    const secili = rec && d.C_Ah > 0, alt = batt.sinir ? batt.Cmin ?? 0 : batt.C;
    if (secili && alt <= d.C_Ah + 1e-9 && batt.sinir && !(batt.Cmax != null && batt.Cmax <= d.C_Ah + 1e-9)) add('DC.BAT.SIZE', 'unchecked', t('Seçili akünün ({C_Ah} Ah) yeterliliği KONTROL EDİLEMEDİ: gereken kapasite {sinir} {C} Ah', { C_Ah: numIn(t, d.C_Ah), sinir: batt.sinir, C: numIn(t, batt.C, 1) }), { C: batt.C, sel: d.C_Ah });
    if (secili && alt > d.C_Ah + 1e-9) add('DC.BAT.SIZE', 'error', t('Seçili akü {C_Ah} Ah < gereken {C} Ah ({std})', { C_Ah: numIn(t, d.C_Ah), C: numIn(t, batt.C, 1), std: batt.std }), { C: batt.C, sel: d.C_Ah });
  }
  let ups = null;
  if (S.ups.on) {
    const U = S.ups;
    const urec = U.catalogId ? lookup(U.catalogId) : null;
    const ud = urec?.kind === 'BATTERY' ? urec.dc || {} : {};
    const uchem = ud.chem && CHEMS[ud.chem] ? ud.chem : U.chem;
    const common = { P_W: U.P_W, eta: U.eta, chem: uchem, n: U.n, strings: U.strings, H_h: numOr(U.H_h, ud.Crt_h ?? null), k: U.k, AF: numOr(U.AF) == null && (U.AF == null || U.AF === '') ? CHEMS[uchem].AF : U.AF, Tt: U.Tt, Vend: ud.Vend_V ?? null };
    const useTab = U.useTable !== false && ud.power?.length >= 2;
    const aut = upsAutonomy({ ...common, C_Ah: numOr(U.C_Ah, ud.C_Ah ?? null), table: useTab ? ud.power : null });
    const req = upsRequired({ ...common, t_min: U.t_min });
    ups = { autonomy: aut, required: req, catalog: urec ? { id: urec.id, description: urec.description } : null };
    if (!aut.ok && aut.t_max > 0 && numOr(U.t_min) >= aut.t_max) add('DC.UPS.TIME', 'error', t('KGK yedekleme süresi en çok {t_max} dk < istenen {t_min2} dk', { t_max: aut.t_max, t_min2: numIn(t, U.t_min) }), { t: aut.t_max });
    else if (!aut.ok) add('DC.UPS.INPUT', 'warning', t('KGK yedekleme süresi hesaplanamadı: {errors}', { errors: aut.errors.join('; ') }));
    else if (aut.sinir && numOr(U.t_min) > aut.t_min) add('DC.UPS.TIME', 'unchecked', t('KGK yedekleme süresi KONTROL EDİLEMEDİ: süre en az {t_min} dk, istenen {t_min2} dk sabit güç tablosunun dışında', { t_min: numIn(t, aut.t_min, 1), t_min2: numIn(t, U.t_min) }), { t: aut.t_min });
    else if (numOr(U.t_min) > 0 && aut.t_min < U.t_min) add('DC.UPS.TIME', 'error', t('KGK yedekleme süresi {t_min} dk < istenen {t_min2} dk', { t_min: numIn(t, aut.t_min, 1), t_min2: numIn(t, U.t_min) }), { t: aut.t_min });
    if (aut.method === 'table') {
      if (numOr(ud.Vend_V) > 0) add('DC.UPS.NOTE', 'info', t('Sabit güç tablosu {v} V/hücre bitiş gerilimi içindir: süre, KGK\'nın DC alt sınırı en çok {U} V ise geçerlidir', { v: numIn(t, ud.Vend_V), U: +(aut.n * ud.Vend_V).toFixed(1) }));
      else add('DC.UPS.TABLE', 'unchecked', t('Sabit güç tablosunun bitiş gerilimi bilinmiyor: yedekleme süresinin KGK DC alt sınırına uygunluğu KONTROL EDİLEMEDİ'));
    }
    if (U.AF == null || U.AF === '') add('DC.UPS.NOTE', 'info', t('KGK yaşlanma çarpanı AF girilmedi: tipik {v} alındı', { v: CHEMS[uchem].AF }));
    for (const e of req.ok ? [] : req.errors.filter((x) => !(aut.errors || []).includes(x))) add('DC.UPS.INPUT', 'warning', t('KGK yedekleme süresi istenen süreyle karşılaştırılamadı: {errors}', { errors: e }));
    for (const w of [...(aut.warnings || []), ...(req.warnings || [])]) add('DC.UPS.NOTE', 'info', w);
  }
  let vent = null;
  if (S.vent.on) {
    const n = numOr(S.vent.n, batt.cells?.n ?? null);
    const C = numOr(S.vent.Crt_Ah, batt.ok ? (batt.pick ?? (rec && d.C_Ah > 0 ? d.C_Ah : batt.Cmax != null ? Math.ceil(batt.C) : null)) : null); // "en az" kapasite gaz çıkışını küçük gösterirdi
    vent = ventilation({ n, Crt_Ah: C, Igas: S.vent.Igas, mode: S.vent.mode, chem: S.vent.chem || chem });
    if (!vent.ok && batt.ok && numOr(S.vent.Crt_Ah) == null && C == null) vent.errors.unshift(t('akü kapasitesinin yalnız alt sınırı biliniyor — Crt girin'));
    if (!vent.ok) add('DC.VENT.INPUT', 'warning', t('Havalandırma hesaplanamadı: {errors}', { errors: vent.errors.join('; ') }));
  }
  return { state: S, batt, ups, vent, issues };
}

/** Hücre sayısı yardımcı (arayüz) */
export { cellCount };
