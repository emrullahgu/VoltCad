// FV elektrik tasarımı birleştiricisi (Dalga 2e-7): STRING tasarımı (src/pv/strings.js) + GESDC ayarları → MPPT grupları için
// string / ana DC kablosu, gPV string koruması, alt dizi koruması, birleştirici kutu, DC yük ayırıcı, DC SPD; evirici AC çıkışı
// (kesici, kablo, gerilim düşümü, AC SPD). Saf mantık, DOM yok. Belge: docs/features/pvelec.md
// Girdi: tasarım (project.ext.pvstrings.designs[i]) ve ayar (project.ext.pvelec.items[tasarım kimliği]); src/net/model.js'e dokunulmaz.
import { checkDesign } from './strings.js';
import { sizeCable, stringCableCurrent, cableLabel, CABLE_REFS, fmtTR as f } from './dccable.js';
import { stringProtection, subArrayProtection, dcSwitch, combinerLayout, PROT_REFS, DC_RATINGS } from './dcprotect.js';
import { riskOutcome } from '../lightning/risk.js';
import { lpsSituation, dcSpdCheck, acSpdCheck, SPD_REFS, UP_MARGIN, NEAR_LIMIT_M } from './spd.js';
import { izCorrected, minSectionForIn, IZ_SECTIONS } from '../ampacity.js';
import { kcSimple, KM_TABLE } from '../lightning.js';

export const ELEC_VERSION = 1;
export const AC_RATINGS = [6, 10, 13, 16, 20, 25, 32, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3200];
export const AC_REFS = {
  brk: 'IEC 60364-4-43 433.1: Ib ≤ In ≤ Iz′ (Ib = evirici en büyük AC akımı; üretici kesici önerisi ayrıca denetlenir)',
  cable: 'IEC 60364-5-52 (XLPE, Cu; src/ampacity.js)',
  vd: 'Tasarım ölçütü (kullanıcı sınırı); Elektrik İç Tesisleri Yönetmeliği / EDAŞ şartları ayrıca denetlenir',
};

/** Varsayılan ayarlar (tasarım başına; tümü kullanıcı girdisidir — sayılar yalnız başlangıç değeridir) */
export const ELEC_DEFAULTS = Object.freeze({
  earthing: 'floating',
  string: Object.freeze({ L: 30, S: null, install: 'adjacent', Tamb: 70, group: 1, groupMode: 'bunch', Tcond: null }),
  main: Object.freeze({ L: 0, S: null, install: 'adjacent', Tamb: 40, group: 1, groupMode: 'bunch', Tcond: null }),
  izOverride: Object.freeze({}),
  combiner: 'auto', nSub: 1,
  fuse: Object.freeze({ mode: 'auto', In: null, Un: null }),
  sub: Object.freeze({ mode: 'auto', In: null }),
  sw: Object.freeze({ Ue: null, Ie: null, integrated: true }),
  vd: Object.freeze({ string: 1, main: 1, total: 1.5 }),
  spd: Object.freeze({ lps: 'auto', sepKept: 'auto', dc: null, near: null, UwInv: null, UwMod: null, Lcable: null }),
  ac: Object.freeze({ U: 400, U0: 230, sys: 'TN-S', cosphi: 1, L: 20, S: null, method: 'C', Tamb: 30, group: 1, In: null, vdLimit: 1,
    cableType: 'N2XH', spd: null, spdInv: null, Lspd: null, uwCat: 'II', connection: 'AG', trafo_kVA: null, mainIn: null }),
  report: false,
});

const EPS = 1e-9;
const numv = (v) => { if (v === '' || v == null) return null; const n = typeof v === 'number' ? v : +String(v).replace(',', '.'); return Number.isFinite(n) ? n : null; };
const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));
const pick = (src, def) => {
  const out = {};
  for (const [k, v] of Object.entries(def)) {
    const x = src?.[k];
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) out[k] = pick(x, v);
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
    const km = numv(lt.km) ?? KM_TABLE.find((x) => x.key === lt.kmKey)?.km ?? null;
    sep = { cls: lt.cls, kc, km, l: lt.l, dist: lt.dist };
  }
  const sepKept = spdCfg.sepKept === 'yes' ? true : spdCfg.sepKept === 'no' ? false : null;
  const risk = riskOutcome(lt?.risk); // IEC 62305-2 (YILDIRIMRISK): YKS gerekliyse ve durum bilinmiyorsa YKS var sayılır
  return lpsSituation({ lps, sepKept, sep, risk });
}

/** AC kısmı: evirici başına akım, kesici, kablo, gerilim düşümü; toplam ve SPD */
export function acSide(inv = {}, nInv = 1, ac = ELEC_DEFAULTS.ac, sit = {}) {
  const U = numv(ac.U) ?? 400, U0 = numv(ac.U0) ?? 230, cos = Math.min(1, Math.max(0.1, numv(ac.cosphi) ?? 1));
  const ph = inv.phases === 1 ? 1 : 3;
  const P = numv(inv.Pac_max_W) ?? numv(inv.Pac_nom_W) ?? 0;
  const Vac = numv(inv.Vac_V) ?? (ph === 1 ? U0 : U);
  const Iac = numv(inv.Iac_max_A) ?? (P > 0 ? (ph === 1 ? P / (Vac * cos) : P / (Math.sqrt(3) * Vac * cos)) : null);
  const notes = [];
  if (numv(inv.Iac_max_A) == null && Iac != null) notes.push(`Evirici en büyük AC akımı verisi yok: I = P/(${ph === 1 ? 'U0' : '√3·U'}·cosφ) = ${f(Iac)} A alındı`);
  const In = numv(ac.In) ?? (Iac != null ? AC_RATINGS.find((x) => x >= Iac - EPS) ?? null : null);
  const o = { ins: 'XLPE', method: ac.method || 'C', ambient: numv(ac.Tamb) ?? 30, group: numv(ac.group) ?? 1, loaded: ph === 1 ? 2 : 3 };
  let S = numv(ac.S), auto = false;
  if (S == null && In != null) { S = minSectionForIn(In, o); auto = true; }
  const iz = S != null ? izCorrected(S, o) : null;
  const L = numv(ac.L) ?? 0;
  const R = S > 0 ? L / (56 * S) : null;
  const vd = Iac != null && R != null ? (ph === 1 ? (100 * 2 * Iac * R * cos) / U0 : (100 * Math.sqrt(3) * Iac * R * cos) / U) : null;
  const Itot = Iac != null ? Iac * nInv : null;
  const mainIn = numv(ac.mainIn) ?? (Itot != null ? AC_RATINGS.find((x) => x >= Itot - EPS) ?? null : null);
  const spd = acSpdCheck({ spd: ac.spd, spdInv: ac.spdInv, U0, sys: ac.sys, lps: sit.lps, uwCat: ac.uwCat, L: numv(ac.Lspd) ?? L });
  const loss = Iac != null && R != null ? (ph === 1 ? 2 : 3) * Iac * Iac * R : null;
  const label = S != null ? `${ac.cableType || 'N2XH'} ${ph === 1 ? '3' : '5'}×${f(S)} mm²` : '—';
  return { ph, P, Iac, In, S, auto, iz, L, vd, loss, Itot, mainIn, spd, label, notes, U, U0, Pac_W: P * nInv };
}

const tagOf = (g, many) => (many ? `MPPT ${g.mppt + 1}: ` : '');

/**
 * Tasarım + ayar → FV elektrik sonucu.
 * @param {object} design STRING tasarımı · @param {object} cfg GESDC ayarı · @param {{sit?: object, project?: object}} env
 * @returns {{ok, errors, groups, ac, checks, totals, notes, sit, design, cfg, strings}}
 */
export function analyzePvElec(design = {}, cfg = {}, env = {}) {
  const c = normalizeElec(cfg);
  const sit = env.sit || lpsFromProject(env.project, c.spd);
  let r;
  try { r = checkDesign(design); } catch (err) { return { ok: false, errors: [String(err?.message || err)], groups: [], checks: [], notes: [], cfg: c, sit }; }
  if (!r.limits?.ok || r.errors?.length || !r.totals) return { ok: false, errors: r.errors?.length ? r.errors : r.limits?.errors || ['STRING tasarımı hesaplanamadı'], groups: [], checks: [], notes: r.notes || [], cfg: c, sit, strings: r };
  const d = r.design, L = r.limits, mod = d.module, inv = d.inverter;
  const iscMax = L.iscMax;
  const nInv = d.config.nInv;
  const used = d.config.mppts.map((m, i) => ({ ...m, mppt: i })).filter((m) => m.ns > 0 && m.np > 0);
  const many = used.length > 1;
  const checks = [], groups = [], notes = [];
  const add = (code, ok, severity, message, clause, g = null, extra = {}) => checks.push({ code, ok, severity: ok === true ? 'ok' : ok === null ? 'unchecked' : severity, message, clause, mppt: g?.mppt ?? null, ...extra });
  const stopt = { install: c.string.install, Tamb: c.string.Tamb, group: c.string.group, groupMode: c.string.groupMode, izOverride: c.izOverride, Tcond: c.string.Tcond };
  const mnopt = { install: c.main.install, Tamb: c.main.Tamb, group: c.main.group, groupMode: c.main.groupMode, izOverride: c.izOverride, Tcond: c.main.Tcond };
  // STRING boyutlandırma hataları (Voc,maks, ISC, giriş sayısı, MPPT sayısı …) elektrik kararına taşınır; kablo / koruma
  // hesapları yine yapılır. Ayrı kod (PVE.STRING): "pv" kural paketinde STRING paketiyle çift bulgu üretmez.
  // PV.INPUTS hariç: giriş sayısı aşımını GESDC birleştirici kutu ile çözer (gerekirse PVE.BOX.NEED aşağıda).
  for (const k of r.checks || []) {
    if (k.ok === false && k.severity === 'error' && k.code !== 'PV.INPUTS') add('PVE.STRING', false, 'error', `STRING denetimi (${k.code}): ${k.message}`, k.clause, k.mppt != null ? { mppt: k.mppt } : null, { src: k.code });
  }
  let lossW = 0, boxes = 0, fuses = 0, strLen = 0, mainLen = 0;
  for (const m of used) {
    const g = { mppt: m.mppt, ns: m.ns, np: m.np };
    const tag = tagOf(g, many);
    g.vocMax = m.ns * L.vocTmin;
    g.Ump = m.ns * mod.Vmp_V;
    g.Imp = mod.Imp_A;
    g.iscMax = iscMax;
    g.npRev = d.parallelGroup ?? m.np;
    // string koruması (STRING'deki "string sigortası öngörüldü" işareti, GESDC modu "otomatik" iken sigortayı zorlar)
    const fuseMode = c.fuse.mode === 'auto' && d.stringFuse ? 'fuse' : c.fuse.mode;
    g.fuse = stringProtection({ mod, np: g.npRev, nFused: m.np, iscMax, revFactor: d.opts.revFactor, mode: fuseMode, In: c.fuse.In, Un: c.fuse.Un, vocMax: g.vocMax, earthing: c.earthing });
    for (const k of g.fuse.checks) {
      if (k.code === 'PVE.FUSE.NEED') add(k.code, k.ok, k.severity, k.ok === null
        ? `${tag}(Np − 1)·ISC MAX = (${g.npRev} − 1) × ${f(iscMax)} A = ${f(k.value)} A; modülün I_MOD_MAX_OCPR değeri yok — string koruması gereksinimi belirlenemedi`
        : `${tag}(Np − 1)·ISC MAX = (${g.npRev} − 1) × ${f(iscMax)} A = ${f(k.value)} A > I_MOD_MAX_OCPR ${f(k.limit)} A: string aşırı akım koruması (gPV) gerekli, ayarda "sigorta yok" seçili`, k.clause, g);
      else if (k.code === 'PVE.FUSE.WIN') add(k.code, k.ok, k.severity, k.value == null
        ? `${tag}gPV anma aralığında (${f(g.fuse.win.lo, 1)} < In < ${f(g.fuse.win.hi, 1)} A${g.fuse.win.ocpr != null ? `, In ≤ ${f(g.fuse.win.ocpr, 0)} A` : ''}) standart değer yok — modül / koruma düzenini değiştirin`
        : `${tag}gPV In = ${f(k.value, 0)} A ${k.ok ? '' : 'DEĞİL: '}${f(g.fuse.win.lo, 1)} < In < ${f(g.fuse.win.hi, 1)} A${g.fuse.win.ocpr != null ? ` ve In ≤ I_MOD_MAX_OCPR ${f(g.fuse.win.ocpr, 0)} A` : ''}`, k.clause, g);
      else if (k.code === 'PVE.FUSE.UN') add(k.code, k.ok, k.severity, `${tag}Sigorta anma gerilimi ${f(k.value, 0)} V ${k.ok ? '≥' : '<'} Voc,maks ${f(k.limit, 0)} V`, k.clause, g);
    }
    // string kablosu
    g.strCurrent = stringCableCurrent({ iscMax, np: g.npRev, protectedIn: g.fuse.provided ? g.fuse.In : null });
    g.strCable = sizeCable({ ...stopt, Ireq: g.strCurrent.Ireq, Iop: g.Imp, L: c.string.L, U: g.Ump, vdLimit: c.vd.string, S: c.string.S });
    const sc = g.strCable;
    if (sc.iz) {
      add('PVE.STR.IZ', sc.okIz, 'error', `${tag}String kablosu ${cableLabel(sc.S)}: Iz′ = ${f(sc.iz.Iz, 0)} × ${f(sc.iz.kt)} × ${f(sc.iz.kg)} = ${f(sc.iz.IzC, 1)} A ${sc.okIz ? '≥' : '<'} gerekli ${f(sc.Ireq, 2)} A (${g.strCurrent.basis})`, CABLE_REFS.iz, g);
      add('PVE.STR.VD', sc.okVd, 'warning', `${tag}String kablosu ΔU = 2 × ${f(sc.L, 1)} m × ${f(g.Imp)} A × R′(${f(sc.theta, 0)} °C) = ${f(sc.drop.dU)} V → %${f(sc.drop.pct)} ${sc.okVd ? '≤' : '>'} %${f(c.vd.string)}`, CABLE_REFS.vd, g);
    } else add('PVE.STR.IZ', false, 'error', `${tag}String kablosu: ${sc.notes.join('; ')}`, CABLE_REFS.iz, g);
    // birleştirici kutu
    const inputs = numv(Array.isArray(inv.inputsPerMppt) ? inv.inputsPerMppt[Math.min(m.mppt, inv.inputsPerMppt.length - 1)] : inv.inputsPerMppt);
    g.combinerUsed = c.combiner === 'yes' || (c.combiner === 'auto' && (inputs > 0 ? m.np > inputs : g.fuse.provided && m.np > 2));
    g.layout = combinerLayout({ np: m.np, nSub: g.combinerUsed ? c.nSub : 1, fuse: g.fuse, earthing: c.earthing });
    if (c.combiner === 'none' && inputs > 0 && m.np > inputs) add('PVE.BOX.NEED', false, 'warning', `${tag}${m.np} string, MPPT başına ${inputs} giriş: birleştirici kutu (ya da Y bağlantı) gerekir`, PROT_REFS.box, g);
    // ana DC (alt dizi) kablosu
    g.mainCable = null; g.sub = null;
    if (g.combinerUsed && c.main.L > 0) {
      const spb = Math.max(...g.layout.inputs);
      g.spb = spb;
      const base = spb * iscMax, iop = spb * g.Imp;
      const nSub = g.layout.boxes;
      let mc = sizeCable({ ...mnopt, Ireq: base, Iop: iop, L: c.main.L, U: g.Ump, vdLimit: c.vd.main, S: c.main.S });
      let sub = subArrayProtection({ nSub, iscMaxSa: base, iscSa: spb * mod.Isc_A, IzC: mc.iz?.IzC, mode: c.sub.mode, In: c.sub.In });
      if (sub.provided && sub.In > base + EPS) mc = sizeCable({ ...mnopt, Ireq: sub.In, Iop: iop, L: c.main.L, U: g.Ump, vdLimit: c.vd.main, S: c.main.S });
      else if (!sub.provided && sub.Irev > base + EPS && c.main.S == null && c.sub.mode === 'none') {
        mc = sizeCable({ ...mnopt, Ireq: sub.Irev, Iop: iop, L: c.main.L, U: g.Ump, vdLimit: c.vd.main, S: null });
        sub = subArrayProtection({ nSub, iscMaxSa: base, iscSa: spb * mod.Isc_A, IzC: mc.iz?.IzC, mode: 'none' });
      }
      g.mainCable = mc; g.sub = sub;
      const basis = sub.provided ? `In alt dizi ${f(sub.In, 0)} A` : nSub > 1 && sub.Irev > base ? `(n_alt − 1)·ISC MAX,alt = ${f(sub.Irev)} A` : `${spb} × ISC MAX`;
      if (mc.iz) {
        add('PVE.MAIN.IZ', mc.okIz, 'error', `${tag}Ana DC kablosu ${cableLabel(mc.S)}: Iz′ = ${f(mc.iz.IzC, 1)} A ${mc.okIz ? '≥' : '<'} gerekli ${f(mc.Ireq, 2)} A (${basis})`, CABLE_REFS.iz, g);
        add('PVE.MAIN.VD', mc.okVd, 'warning', `${tag}Ana DC kablosu ΔU = 2 × ${f(mc.L, 1)} m × ${f(iop)} A × R′(${f(mc.theta, 0)} °C) = ${f(mc.drop.dU)} V → %${f(mc.drop.pct)} ${mc.okVd ? '≤' : '>'} %${f(c.vd.main)}`, CABLE_REFS.vd, g);
      } else add('PVE.MAIN.IZ', false, 'error', `${tag}Ana DC kablosu: ${mc.notes.join('; ')}`, CABLE_REFS.iz, g);
      for (const k of sub.checks) {
        if (k.code === 'PVE.SUB.NEED') add(k.code, false, 'warning', `${tag}${nSub} alt dizi paralel: (n − 1)·ISC MAX,alt = ${f(k.value)} A > ana kablo Iz′ ${f(k.limit, 1)} A — alt dizi koruması gerekli`, k.clause, g);
        else if (k.code === 'PVE.SUB.WIN') add(k.code, k.ok, 'error', k.value == null ? `${tag}Alt dizi koruması için ${f(sub.lo, 1)} … ${f(sub.hi, 1)} A aralığında standart değer yok` : `${tag}Alt dizi koruması In = ${f(k.value, 0)} A ${k.ok ? '' : 'DEĞİL: '}${f(sub.lo, 1)} ≤ In ≤ ${f(sub.hi, 1)} A (ISC MAX,alt … min(2,4·ISC,alt, Iz′))`, k.clause, g);
        else if (k.code === 'PVE.SUB.INFO') add(k.code, k.ok, 'info', `${tag}${nSub} alt dizi paralel: ikiden fazla paralel alt dizide koruma düzenini standart metniyle doğrulayın`, k.clause, g);
      }
      mainLen += c.main.L * 2 * nSub * nInv;
    } else if (c.main.L > 0 && !g.combinerUsed) notes.push(`${tag}Birleştirici kutu yok: ana DC kablosu uzunluğu kullanılmadı (stringler doğrudan eviriciye)`);
    // toplam gerilim düşümü
    g.vdTotal = (sc.drop?.pct ?? 0) + (g.mainCable?.drop?.pct ?? 0);
    add('PVE.VD.TOTAL', g.vdTotal <= c.vd.total + EPS, 'warning', `${tag}DC toplam gerilim düşümü %${f(g.vdTotal)} ${g.vdTotal <= c.vd.total + EPS ? '≤' : '>'} %${f(c.vd.total)}`, CABLE_REFS.vd, g);
    // DC yük ayırıcı (evirici girişi; kutu varsa kutu çıkışı da)
    g.sw = dcSwitch({ vocMax: g.vocMax, iMax: m.np * iscMax, Ue: c.sw.Ue, Ie: c.sw.Ie, where: c.sw.integrated ? 'evirici (entegre)' : 'evirici girişi' });
    g.swBox = g.combinerUsed ? dcSwitch({ vocMax: g.vocMax, iMax: (g.spb ?? m.np) * iscMax, where: 'birleştirici kutu çıkışı' }) : null;
    for (const k of g.sw.checks) add(k.code, k.ok, k.severity, `${tag}DC yük ayırıcı ${k.code === 'PVE.SW.UE' ? `Ue = ${f(k.value, 0)} V ${k.ok ? '≥' : '<'} Voc,maks ${f(k.limit, 0)} V` : `Ie = ${f(k.value, 1)} A ${k.ok ? '≥' : '<'} Np·ISC MAX ${f(k.limit, 2)} A`}`, k.clause, g);
    if (!c.sw.integrated && c.sw.Ue == null && c.sw.Ie == null) add('PVE.SW.DATA', null, 'unchecked', `${tag}Evirici girişindeki DC yük ayırıcının Ue / Ie değerleri girilmedi (gereken: Ue ≥ ${f(g.vocMax, 0)} V, Ie ≥ ${f(m.np * iscMax, 1)} A)`, PROT_REFS.sw, g);
    // DC SPD
    const Lc = numv(c.spd.Lcable) ?? (c.string.L + (g.combinerUsed ? c.main.L : 0));
    g.spd = dcSpdCheck({ vocMax: g.vocMax, iscMax: m.np * iscMax, iscMaxNear: (g.combinerUsed ? (g.spb ?? m.np) : 1) * iscMax, spd: c.spd.dc, spdNear: c.spd.near, UwInv: c.spd.UwInv, UwMod: c.spd.UwMod, Lcable: Lc, sit });
    g.spdLcable = Lc;
    for (const k of g.spd.checks) {
      const w = k.where === 'near' ? 'modül / kutu tarafı SPD' : 'evirici girişi DC SPD';
      const msg = {
        'PVE.SPD.MISSING': `${tag}DC SPD tanımlı değil — gereken Tip ${g.spd.req.type} (${g.spd.req.reason}); Ucpv ≥ ${f(g.vocMax, 0)} V, Iscpv ≥ ${f(m.np * iscMax, 1)} A`,
        'PVE.SPD.TYPE': `${tag}${w}: Tip ${k.value} — gereken Tip 1 (ya da 1+2): ${g.spd.req.reason}`,
        'PVE.SPD.UCPV': k.value == null ? `${tag}${w}: Ucpv girilmedi (gereken ≥ ${f(k.limit, 0)} V)` : `${tag}${w}: Ucpv = ${f(k.value, 0)} V ${k.ok ? '≥' : '<'} Voc,maks ${f(k.limit, 0)} V`,
        'PVE.SPD.ISCPV': k.value == null ? `${tag}${w}: Iscpv girilmedi (gereken ≥ ${f(k.limit, 1)} A)` : `${tag}${w}: Iscpv = ${f(k.value, 1)} A ${k.ok ? '≥' : '<'} ISC MAX toplamı ${f(k.limit, 1)} A`,
        'PVE.SPD.UP': k.limit == null ? `${tag}${w}: korunan donanımın darbe dayanım gerilimi Uw girilmedi — Up ≤ ${f(UP_MARGIN)}·Uw denetlenemedi` : k.value == null ? `${tag}${w}: Up girilmedi (gereken Up,etkin ≤ ${f(k.limit)} kV)` : `${tag}${w}: Up,etkin = ${f(k.value)} kV ${k.ok ? '≤' : '>'} ${f(UP_MARGIN)}·Uw = ${f(k.limit)} kV`,
        'PVE.SPD.LEAD': `${tag}${w}: bağlantı iletkenleri ${f(k.value)} m > ${f(k.limit)} m`,
        'PVE.SPD.NEAR': k.ok === null ? `${tag}Evirici SPD'si ile modüller arası kablo uzunluğu bilinmiyor — ${NEAR_LIMIT_M} m kuralı denetlenemedi` : `${tag}Evirici SPD'si ile modüller arası kablo ${f(k.value, 1)} m > ${NEAR_LIMIT_M} m: modül / birleştirici kutu tarafında ek DC SPD gerekli`,
      }[k.code];
      add(k.code, k.ok, k.severity, msg, k.clause, g, { where: k.where });
    }
    // kayıplar (STC işletme akımı): string kabloları + ana kablolar, evirici sayısı kadar
    const pStr = (sc.drop?.P ?? 0) * m.np;
    const pMain = (g.mainCable?.drop?.P ?? 0) * (g.mainCable ? g.layout.boxes : 0);
    g.loss_W = (pStr + pMain) * nInv;
    g.Pdc_W = m.ns * m.np * mod.Pmax_W * nInv;
    lossW += g.loss_W;
    if (g.combinerUsed) { boxes += g.layout.boxes * nInv; fuses += g.layout.fuses.reduce((a, b) => a + b, 0) * nInv; }
    else if (g.fuse.provided) fuses += g.fuse.count * nInv;
    strLen += c.string.L * 2 * m.np * nInv;
    groups.push(g);
  }
  // AC tarafı
  const ac = acSide(inv, nInv, c.ac, sit);
  if (ac.Iac == null) add('PVE.AC.BRK', null, 'unchecked', 'Evirici AC gücü / akımı yok — AC kesici ve kablo seçilemedi', AC_REFS.brk);
  else {
    add('PVE.AC.BRK', ac.In != null && ac.In >= ac.Iac - EPS, 'error', ac.In == null ? `Evirici AC akımı ${f(ac.Iac, 1)} A için standart kesici değeri yok` : `Evirici çıkış kesicisi In = ${f(ac.In, 0)} A ${ac.In >= ac.Iac - EPS ? '≥' : '<'} Ib = ${f(ac.Iac, 1)} A`, AC_REFS.brk);
    if (ac.iz) add('PVE.AC.CABLE', ac.iz.IzC >= (ac.In ?? 0) - EPS, 'error', `Evirici AC kablosu ${ac.label}: Iz′ = ${f(ac.iz.IzC, 1)} A ${ac.iz.IzC >= (ac.In ?? 0) - EPS ? '≥' : '<'} In ${f(ac.In, 0)} A`, AC_REFS.cable);
    else add('PVE.AC.CABLE', false, 'error', `Evirici AC kablosu: In = ${f(ac.In, 0)} A için ${IZ_SECTIONS[IZ_SECTIONS.length - 1]} mm²'ye kadar uygun kesit bulunamadı`, AC_REFS.cable);
    if (ac.vd != null) add('PVE.AC.VD', ac.vd <= c.ac.vdLimit + EPS, 'warning', `Evirici AC kablosu ΔU = %${f(ac.vd)} ${ac.vd <= c.ac.vdLimit + EPS ? '≤' : '>'} %${f(c.ac.vdLimit)} (L = ${f(ac.L, 1)} m)`, AC_REFS.vd);
  }
  for (const k of ac.spd.checks) {
    const w = k.where === 'inv' ? 'evirici AC çıkışı SPD' : 'bağlantı panosu AC SPD';
    const msg = {
      'PVE.AC.SPD.MISSING': `Bağlantı (ana dağıtım) panosunda AC SPD tanımlı değil${sit.lps === true ? ' — yapıda YKS var: Tip 1 (ya da 1+2) gerekir' : ''}`,
      'PVE.AC.SPD.TYPE': `${w}: Tip ${k.value} — yapıda YKS var, Tip 1 (ya da 1+2) gerekir`,
      'PVE.AC.SPD.UC': k.value == null ? `${w}: Uc girilmedi (gereken ≥ ${f(k.limit, 0)} V)` : `${w}: Uc = ${f(k.value, 0)} V ${k.ok ? '≥' : '<'} ${f(k.limit, 0)} V (${c.ac.sys})`,
      'PVE.AC.SPD.UP': k.value == null ? `${w}: Up girilmedi — Up,etkin ≤ Uw = ${f(k.limit)} kV denetlenemedi` : `${w}: Up,etkin = ${f(k.value)} kV ${k.ok ? '≤' : '>'} Uw = ${f(k.limit)} kV`,
      'PVE.AC.SPD.LEAD': `${w}: bağlantı iletkenleri ${f(k.value)} m > ${f(k.limit)} m`,
      'PVE.AC.SPD.NEAR': `Evirici ile bağlantı panosu SPD'si arası ${f(k.value, 1)} m > ${NEAR_LIMIT_M} m: evirici AC uçlarında ek SPD (Tip 2) gerekli`,
    }[k.code];
    add(k.code, k.ok, k.severity, msg, k.clause, null, { where: k.where });
  }
  // veri doğrulama bilgisi
  const unverified = groups.some((g) => g.strCable.iz && !g.strCable.iz.verified) || groups.some((g) => g.mainCable?.iz && !g.mainCable.iz.verified);
  if (unverified) add('PVE.DATA', false, 'info', 'Kablo akım taşıma değerleri gösterge veriden (data/pv/cable-en50618.json, doğrulanmamış) alındı — seçilen kablonun veri sayfasıyla doğrulayın ya da GESDC\'de Iz değerini girin', CABLE_REFS.table);
  if (sit.source && sit.lps !== false) notes.push(`YKS durumu: ${sit.lps === true ? 'var' : 'bilinmiyor'} (${sit.source})${sit.s != null ? `; ayırma mesafesi s = ${f(sit.s)} m${sit.dist != null ? `, mevcut ${f(sit.dist)} m` : ''}` : ''}`);
  notes.push(...ac.notes);
  const Pdc = r.totals.Pdc_W;
  const fails = checks.filter((k) => k.ok === false && k.severity === 'error');
  return {
    ok: !fails.length, errors: [], groups, ac, checks, notes, sit, design: d, cfg: c, strings: r,
    totals: { loss_W: lossW, loss_pct: Pdc > 0 ? (100 * lossW) / Pdc : null, Pdc_W: Pdc, boxes, fuses, strLen_m: strLen, mainLen_m: mainLen, nInv, Pac_W: ac.Pac_W },
  };
}

/** En ağır durum: 'error' | 'warning' | 'unchecked' | 'info' | 'ok' */
export function elecWorst(res) {
  if (!res || res.errors?.length) return 'error';
  const bad = (res.checks || []).filter((k) => k.ok !== true);
  for (const s of ['error', 'warning', 'unchecked', 'info']) if (bad.some((k) => k.severity === s)) return s;
  return 'ok';
}

export { PROT_REFS, CABLE_REFS, SPD_REFS, DC_RATINGS };
