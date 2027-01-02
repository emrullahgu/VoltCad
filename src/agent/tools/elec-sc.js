// Ajan elektrik araçları — kısa devre (saf mantık, DOM yok). Ayrıntı: docs/features/agent-tools-elec.md
//
//   elec_short_circuit (read)  IEC 60909-0 empedans yöntemiyle AG kısa devre akımları. İki kip:
//     'project'  pano projesinin kaynağı (şebeke + trafo) ve besleme zinciri: src/panel.js computeProject (içinde
//                src/sc60909.js projectShortCircuit; Ze türetme ve I"k1min aynı kurallarla) — pano cetveliyle aynı sayılar.
//     'chain'    verilen kaynak + kablo zinciri: zincir geçici bir pano listesine çevrilip aynı computeProject çağrılır.
//   Her düğümde: I"k3, ip, κ, R/X, Ze (faz-PE döngü), I"k1min; isteğe bağlı kesme kapasitesi (Icn ≥ Ik) ve kablonun ısıl
//   dayanımı (adyabatik: S ≥ I·√t / k, src/calc.js thermalCheck, k: K_THERMAL; t < 0,1 s: üretici I²t verisi gerekir, yargı yok). Isıl denetimde kablonun başındaki
//   (üst baradaki) I"k3 kullanılır: kablo boyunca en büyük akım oradadır (güvenli taraf).
import { computeProject } from '../../panel.js';
import { insulationOf, IZ_SECTIONS } from '../../ampacity.js';
import { thermalCheck } from '../../calc.js';
import { ELEC_SOURCE, ELEC_MAX_BYTES, ELEC_BUDGET, elecMeta, srcs, rd, checkInput, fitElec } from './elec-size.js';
import { t } from '../../i18n.js';

export const SC_MAX_NODES = 50;
const SOURCE = {
  type: 'object', additionalProperties: false, required: ['Sr_kVA', 'uk_pct'],
  properties: {
    Sr_kVA: { type: 'number', exclusiveMinimum: 0, maximum: 100000, description: 'Trafo anma gücü [kVA]' },
    uk_pct: { type: 'number', exclusiveMinimum: 0, maximum: 30, description: 'Trafo kısa devre gerilimi ukr [%]' },
    Pk_kW: { type: 'number', minimum: 0, maximum: 1000, description: 'Trafo yük kayıpları PkrT [kW] (verilmezse RT = 0)' },
    SkQ_MVA: { type: 'number', minimum: 0, maximum: 100000, description: 'OG şebeke kısa devre gücü S"kQ [MVA] (verilmezse sonsuz şebeke)' },
    Un_V: { type: 'number', minimum: 100, maximum: 1000, description: 'AG anma gerilimi [V] (varsayılan 400)' },
    c: { type: 'number', enum: [1.05, 1.1], description: 'Gerilim katsayısı cmax (IEC 60909-0 Tablo 1; varsayılan 1,10)' },
  },
};
const CABLE = {
  type: 'object', additionalProperties: false, required: ['L_m', 'S_mm2'],
  properties: {
    label: { type: 'string', maxLength: 60 },
    L_m: { type: 'number', minimum: 0, maximum: 100000 },
    S_mm2: { type: 'number', enum: IZ_SECTIONS },
    S_pe_mm2: { type: 'number', enum: IZ_SECTIONS, description: 'PE kesiti (verilmezse faz kesiti)' },
    material: { type: 'string', enum: ['Cu', 'Al'] },
    insulation: { type: 'string', enum: ['PVC', 'XLPE'], description: 'Isıl denetim ve döngü direnci için (varsayılan PVC)' },
    parallel: { type: 'integer', minimum: 1, maximum: 12 },
    x_ohm_km: { type: 'number', minimum: 0, maximum: 2, description: 'Reaktans [Ω/km] (varsayılan 0,08)' },
    Icn_kA: { type: 'number', exclusiveMinimum: 0, maximum: 200, description: 'Bu kablonun sonundaki baradaki koruma elemanının kesme kapasitesi [kA]' },
  },
};
export const SC_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    mode: { type: 'string', enum: ['project', 'chain'], description: 'project: pano projesinin kaynağı ve besleme zinciri (varsayılan); chain: verilen kaynak + kablo zinciri' },
    source: SOURCE,
    cables: { type: 'array', items: CABLE, maxItems: SC_MAX_NODES, description: 'chain: kaynaktan başlayarak sırayla kablolar' },
    t_s: { type: 'number', exclusiveMinimum: 0, maximum: 5, description: 'Kısa devre süresi (koruma açma süresi) [s]; verilirse kabloların ısıl dayanımı denetlenir; 0,1 s altında üretici I²t verisi gerektiğinden sonuç null (kontrol edilemedi)' },
    panel: { type: 'string', maxLength: 120, description: 'project: yalnız bu pano' },
  },
};

const kKey = (mat, ins) => `${mat === 'Al' ? 'Al' : 'Cu'}-${ins === 'XLPE' ? 'XLPE' : 'PVC'}`;
const srcOf = (s) => ({ SkQ: s.SkQ_MVA, Sr: s.Sr_kVA, uk: s.uk_pct, Pk: s.Pk_kW, Ur: s.Un_V || 400, c: s.c || 1.1 });

/** Düğüm satırı (modele dönen) */
function nodeRow(name, r, extra = {}) {
  const sc = r.IkNet ? null : r.sc; // ağda başka kaynak varsa zincirin R, X, κ değeri baraya ait değildir
  return {
    node: name, Ik3_kA: r.IkNet ? rd(r.IkNet, 3) : sc ? rd(sc.Ik3 / 1000, 3) : null, ip_kA: r.IkNet ? rd(r.ipNet, 3) : sc ? rd(sc.ip / 1000, 3) : null, kappa: sc ? rd(sc.kappa, 3) : null,
    R_mohm: sc ? rd(sc.R * 1000, 3) : null, X_mohm: sc ? rd(sc.X * 1000, 3) : null, Ze_ohm: rd(r.Ze, 4), Ik1min_A: rd(r.Ik1min, 0), ...extra,
  };
}

/** Isıl dayanım denetimi: Ik [A] üst baradan */
function thermal(Ik, t_s, S, n, mat, ins) {
  const r = thermalCheck({ Ika: Ik / 1000, t: t_s, key: kKey(mat, ins), S, n });
  return { k: r.k, S_min_mm2: rd(r.Smin, 2), ok: r.ok, ...(r.ok == null ? { S_min_is_rough: true } : {}) };
}

/** elec_short_circuit çekirdeği */
export function shortCircuitCalc(project, input = {}) {
  const assumptions = [], warnings = [];
  const sources = srcs('sc', 'scTable1', 'cmin');
  const engine = ['src/sc60909.js projectShortCircuit / networkZ / transformerZ / shortCircuit / sourceLoopZ / cableLoopZ', 'src/panel.js computeProject'];
  const mode = input.mode || (input.cables?.length ? 'chain' : 'project');
  if (input.t_s != null) { sources.push(...srcs('thermal')); engine.push('src/calc.js thermalCheck / K_THERMAL'); }
  assumptions.push(t('Uzak-jeneratör kısa devresi; motor katkısı ve evirici kaynaklar dahil değil'));
  assumptions.push(t('Dyn trafo, Z(0)T = Z(1)T (en küçük faz-PE akımı için güvenli taraf); kablo dirençleri en büyük akımda 20 °C, döngüde sıcak iletken payı c = 1,2 (PVC, ~70 °C) / 1,28 (XLPE, 90 °C)'));
  let list, src;
  if (mode === 'chain') {
    if (!input.source) throw new Error(t('chain modunda source (trafo) gerekli'));
    if (!input.cables?.length) assumptions.push(t('Kablo verilmedi: yalnız trafo AG barası'));
    src = srcOf(input.source);
    const U = src.Ur;
    list = (input.cables || []).map((c, i) => ({
      name: c.label || `N${i + 1}`, ...(i ? { parent: input.cables[i - 1].label || `N${i}` } : {}), U, U1: U / Math.sqrt(3), ks: 1, x: c.x_ohm_km ?? 0.08,
      feeder: { cable: '', ins: c.insulation || 'PVC', L: c.L_m, S: c.S_mm2, Spe: c.S_pe_mm2 || '', mat: c.material || 'Cu', n: c.parallel || 1 }, circuits: [], Ze: '', Ik3: '', Icn: c.Icn_kA || '',
    }));
    const names = list.map((p) => p.name);
    if (new Set(names).size !== names.length) throw new Error(t('Kablo etiketleri benzersiz olmalı'));
  } else {
    list = Array.isArray(project?.list) ? project.list : [];
    src = project?.source || null;
    if (!list.length) throw new Error(t('Pano projesi yok: chain modunda source ve cables verin'));
    if (input.source) { src = srcOf(input.source); assumptions.push(t('Kaynak girdiden alındı (pano projesindeki kaynak yerine)')); }
    if (!src || !(+src.Sr > 0)) warnings.push(t('Pano projesinde kaynak (trafo) tanımlı değil: I"k3 yalnız elle girilen değerlerden; Ze girilmişse I"k1min hesaplanır'));
  }
  if (src && !(+src.SkQ > 0)) assumptions.push(t('OG şebeke sonsuz güçlü alındı (S"kQ verilmedi): akımlar üst sınırdır'));
  if (src && !(+src.Pk > 0)) assumptions.push(t('Trafo yük kayıpları verilmedi: RT = 0 (R/X küçük, κ büyük)'));
  if (src && (input.source ? input.source.c == null : !src.c)) assumptions.push(t('cmax = 1,10 alındı'));
  const res = computeProject(list, src && +src.Sr > 0 ? src : null);
  const rows = [];
  const scs = res.scSource || null;
  if (scs?.bus) rows.push({ node: t('trafo AG barası'), Ik3_kA: rd(scs.bus.Ik3 / 1000, 3), ip_kA: rd(scs.bus.ip / 1000, 3), kappa: rd(scs.bus.kappa, 3), R_mohm: rd(scs.bus.R * 1000, 3), X_mohm: rd(scs.bus.X * 1000, 3), Ze_ohm: scs.loop ? rd(Math.hypot(scs.loop.R, scs.loop.X), 4) : null, Ik1min_A: rd(scs.Ik1minBus, 0), Ir_A: scs.T ? rd(scs.T.Ir, 1) : null });
  const byName = new Map(list.map((p) => [p.name, p]));
  if (input.panel && !byName.has(input.panel)) throw new Error(t('Pano bulunamadı: {name}. Mevcut panolar: {list}', { name: input.panel, list: list.map((p) => p.name).slice(0, 30).join(', ') }));
  for (const pn of list) {
    if (input.panel && pn.name !== input.panel) continue;
    const r = res.get(pn.name);
    const extra = {};
    if (pn.parent) extra.parent = pn.parent;
    const Ik = r.IkNet ? r.IkNet * 1000 : r.sc ? r.sc.Ik3 : (+pn.Ik3 > 0 && !r.ik3UpOld ? +pn.Ik3 * 1000 : null);
    const Icn = +pn.Icn > 0 ? Math.min(+pn.Icn, r.icnDev?.icn ?? Infinity) : null; // kaydı daha düşük cihaz varsa o (elec-panel.js ile aynı)
    if (Icn != null && Ik != null) {
      extra.Icn_kA = Icn; extra.icn_ok = Ik / 1000 > Icn + 1e-9 ? (r.ik3Upper ? null : false) : r.IkUnk ? null : true; // IkUnk: kaynak verisi eksik mod var, akım yalnız alt sınır
      if (extra.icn_ok === false) warnings.push(t('{name}: I"k3 {Ik} kA > kesme kapasitesi {Icn} kA', { name: pn.name, Ik: rd(Ik / 1000, 2), Icn }));
    }
    if (input.t_s != null) {
      const rp = pn.parent ? res.get(pn.parent) : null, up = pn.parent ? (rp?.IkNet ? rp.IkNet * 1000 : rp?.sc?.Ik3) : scs?.bus?.Ik3;
      const f = pn.feeder || {};
      if (up > 0 && +f.S > 0) {
        const ins = f.ins || insulationOf(f.cable);
        const th = thermal(up, input.t_s, +f.S, +f.n, f.mat, ins);
        if (rp?.IkUnk && th.ok) th.ok = null; // üst baranın akımı yalnız alt sınır: dayanım kanıtlanmış değil
        extra.thermal = { Ik_upstream_kA: rd(up / 1000, 3), ...th };
        if (th.ok === false) warnings.push(t('{name}: besleme kablosu {S} mm² ısıl dayanımı yetersiz (en az {Smin} mm², t = {t} s)', { name: pn.name, S: +f.S, Smin: th.S_min_mm2, t: input.t_s }));
      }
    }
    rows.push(nodeRow(pn.name, r, extra));
    if (pn.parent && !byName.has(pn.parent)) warnings.push(t('{name}: üst pano "{parent}" projede yok', { name: pn.name, parent: pn.parent }));
  }
  if (rows.some((x) => x.thermal && x.thermal.ok == null)) warnings.push(t('Kısa devre ısıl dayanımı kontrol edilemedi: t < 0,1 s için koruma cihazının üretici I²t verisi gerekir (IEC 60364-4-43 434.5.2)'));
  if (input.t_s != null) assumptions.push(t('Isıl denetimde kablonun başındaki (üst bara) I"k3 kullanıldı; adyabatik ısınma, 0,1 s ≤ t ≤ 5 s'));
  const head = { mode, ...(src && +src.Sr > 0 ? { source: { Sr_kVA: +src.Sr, uk_pct: +src.uk, Pk_kW: +src.Pk || 0, SkQ_MVA: +src.SkQ || null, Un_V: +src.Ur || 400, c: +src.c || 1.1 } } : {}), ...elecMeta({ assumptions, warnings, sources, engine }) };
  return fitElec(head, rows, 'nodes', ELEC_BUDGET);
}

/** deps: {getProject} */
export function createElecScTool(deps = {}) {
  return {
    name: 'elec_short_circuit', title: t('Kısa devre'), kind: 'read', source: ELEC_SOURCE, maxResultBytes: ELEC_MAX_BYTES, timeoutMs: 20000,
    description: 'IEC 60909-0 empedans yöntemiyle AG kısa devre akımları: her düğümde I"k3, darbe akımı ip, κ, R/X, faz-PE döngü empedansı Ze ve en küçük faz-PE akımı I"k1min. mode "project": pano projesinin kaynağı ve besleme zinciri (PANO cetveliyle aynı sayılar). mode "chain": verilen trafo (source) ve sırayla kablolar (cables). t_s verilirse kabloların ısıl dayanımı (S ≥ I·√t/k; t < 0,1 s ise ok null, kontrol edilemedi), Icn verilirse kesme kapasitesi denetlenir. Çizimi değiştirmez.',
    input_schema: SC_SCHEMA,
    run: async (input) => shortCircuitCalc(deps.getProject?.() || null, checkInput(SC_SCHEMA, input)),
  };
}
