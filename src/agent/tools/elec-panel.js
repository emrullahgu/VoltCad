// Ajan elektrik araçları — pano çizelgesi (saf mantık, DOM yok). Ayrıntı: docs/features/agent-tools-elec.md
//
//   elec_panel_schedule (read)  Pano projesinin hesap cetveli: her pano için toplamlar (kurulu / talep gücü, akım, ana
//                               şalter, faz dengesizliği, besleme %e, kaynaktan Σ%e, Ze, kısa devre) ve devre satırları
//                               (Ib, In, Iz′, %e, Zs, otomatik kesme, uygunsuzluklar). Hesap src/panel.js computeProject'tir
//                               (tali pano talebi, Σ%e birikimi, Ze türetme, IEC 60909 kaynak zinciri); bu araç yalnız okur.
//                               suggest: 'size' (sizeCircuits) ve 'balance' (balancePhases) pano projesinin KOPYASINDA
//                               çalışır; değişiklik listesi öneri olarak döner, projeye yazılmaz.
// Kesme kapasitesi denetimi (Icn ≥ Ik, IEC 60364-4-43 434.5.1): pano alanındaki Icn [kA] ile baradaki en büyük kısa devre akımı
// (girilen Ik3 ya da IEC 60909 kaynak zincirinden I"k3) karşılaştırılır; yalnız Ze varsa U0/Ze alt sınırdır (Ik_low_A): uygunsuzluğu gösterebilir, "uygun" kanıtı olamaz. Pano gövdesinin anma kısa devre dayanımı (IEC 61439 Icw / Icc)
// üretici tasarım doğrulamasıdır; VoltCAD bunu hesaplamaz, yalnız hatırlatır.
import { rowKey } from '../../loadwords.js';
import { selDeviceText } from '../../selectivity.js';
import { icnStatus, loopMissText, withstandNote, loadFlowNote } from '../../rules/panel-level.js';
import { scheduleDrift, driftFor, driftNote } from '../../autocircuit.js';
import { unitToMeter } from '../../calc.js';
import { known, computeProject, computePanel, panelStatus, rowIb, rowIssues, rowStatus, sizeCircuits, balancePhases, panelIk, KINDS_SRC } from '../../panel.js';
import { ELEC_SOURCE, ELEC_MAX_BYTES, ELEC_BUDGET, elecMeta, srcs, rd, checkInput, fitElec } from './elec-size.js';
import { t } from '../../i18n.js';
import { lineLabel } from '../../cabletext.js';

export const PANEL_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    panel: { type: 'string', maxLength: 120, description: 'Pano adı (ör. "TP-1"); verilmezse tüm panoların özeti (satırsız)' },
    rows: { type: 'boolean', description: 'Devre satırlarını da döndür (varsayılan: panel verilmişse true)' },
    only_issues: { type: 'boolean', description: 'Yalnız uygunsuzluğu olan satırlar' },
    offset: { type: 'integer', minimum: 0, maximum: 100000, description: 'Satır sayfalama başlangıcı' },
    suggest: { type: 'array', items: { type: 'string', enum: ['size', 'balance'] }, uniqueItems: true, maxItems: 2, description: 'size: Iz′ ve %e için kesit büyütme önerisi; balance: tek fazlı devrelerin faz dengeleme önerisi (yalnız panel verildiğinde; projeye yazılmaz)' },
  },
};

/** Pano toplamları (modele dönen) */
export function panelTotals(pn, r) {
  // En büyük kısa devre akımı: girilen Ik3 (panelIk) ile IEC 60909 kaynak zincirinden I"k3 (r.sc / r.Ik3 [kA]);
  // src/rules/panel.js PNL.ICN ve elec_short_circuit ile aynı denetim (zincir I"k3 genelde U0/Ze'den çok büyüktür)
  const Ik = Math.max(panelIk(r.ik3UpOld ? { ...pn, Ik3: '' } : pn, r.ZeIk ?? r.Ze ?? (pn.Ze === '' || pn.Ze == null ? null : +pn.Ze)) ?? 0, r.sc?.Ik3 ?? 0, (+r.Ik3 || 0) * 1000) || null;
  const Icn = +pn.Icn > 0 ? Math.min(+pn.Icn, r.icnDev?.icn ?? Infinity) : null; // kaydı daha düşük cihaz varsa o
  // yalnız Ze'den gelen Ik1, üç faz akımından küçük olabilir: aşıyorsa kesin uygunsuz, aşmıyorsa Ik3 bilinmeden "uygun" denemez
  const icn = icnStatus(pn, r), icnOk = icn.why === 'unit' || icn.why === 'upper' || Icn == null ? null : Ik == null ? icn.ok : Ik / 1000 > Icn + 1e-9 ? false : icn.ok;
  return {
    name: pn.name, parent: pn.parent || null, supply: r.supply || pn.supply || null, circuits: (pn.circuits || []).length,
    Pk_kW: rd(r.Pk, 3), Pt_kW: rd(r.Pt, 3), demand_factor: r.demand ? rd(r.demand.k, 3) : rd(r.ks, 3), cos_phi: rd(r.cos, 3),
    It_A: rd(r.It, 1), Imax_phase_A: rd(r.Imax, 1), main_A: r.main ?? null, ...(r.mainIr ? { main_Ir_A: rd(r.mainIr, 1) } : {}), main_auto_A: r.mainAuto ?? null, main_low: !!r.warnMain, ...(r.netLoad?.over ? { worst_mode: r.netLoad.mode, worst_mode_A: rd(r.netLoad.I, 1) } : {}),
    phases_kW: { L1: rd(r.phases.L1, 3), L2: rd(r.phases.L2, 3), L3: rd(r.phases.L3, 3) }, unbalance_pct: rd(r.unbalance, 1),
    feeder: { cable: lineLabel(pn.feeder), L_m: rd(pn.feeder?.L === '' ? null : pn.feeder?.L, 2), vd_pct: rd(known(r, r.feed?.pct), 3) }, cum_vd_pct: rd(known(r, r.cumFeed), 3),
    Ze_ohm: rd(r.Ze, 4), Ze_from: r.zeFrom || (pn.Ze !== '' && pn.Ze != null ? 'elle' : null), Ik1min_A: rd(r.Ik1min, 0),
    Ik3_kA: r.IkNet ? rd(r.IkNet, 2) : r.sc ? rd(r.sc.Ik3 / 1000, 2) : (+pn.Ik3 > 0 && !r.ik3UpOld ? +pn.Ik3 : null), ip_kA: r.IkNet ? rd(r.ipNet, 2) : r.sc ? rd(r.sc.ip / 1000, 2) : null,
    Ik_max_A: rd(Ik, 0), ...(Ik == null && r.IkLow > 0 ? { Ik_low_A: rd(r.IkLow, 0) } : {}), Icn_kA: Icn, icn_ok: icnOk,
  };
}

/** Devre satırı (modele dönen) */
export function scheduleRow(pn, r) {
  const issues = rowIssues(pn, r);
  return {
    no: String(r.no), desc: r.desc || '', kind: r.virtual ? 'tali' : r.kind, phase: r.phase, P_kW: rd(r.P, 3), P_el_kW: rd(r.Pel, 3), cos_phi: rd(r.cos, 3),
    Ib_A: rd(rowIb(r), 2), In_A: r.InUsed ?? null, ...(r.IrUsed ? { Ir_A: rd(r.IrUsed, 1) } : {}), ...(r.mccb ? { curve: null, device: 'MCCB', Ii_A: r.IiUsed, Ii_assumed: r.IiAssumed } : { curve: r.curve || 'B' }), ...(r.ownDev ? { device_record: selDeviceText(r.ownDev), Ia_A: Number.isFinite(r.loop?.Ia) ? rd(r.loop.Ia, 0) : null } : {}), rcd: r.rcd ? `${+r.rcdIdn || 30} mA ${r.rcdType || 'A'}` : null,
    cable: lineLabel(r), S_mm2: r.busway ? null : +r.S || null, L_m: rd(r.L, 2), vd_pct: rd(r.pct, 3), ...(r.pctMax ? { vd_worst_phase_pct: rd(r.pctMax, 3) } : {}), vd_limit_pct: r.lim ?? null, cum_vd_pct: rd(r.cum, 3), ...(r.cumPhase ? { cum_vd_worst_phase_pct: rd(r.cumMax, 3), worst_phase: r.cumPhase } : {}), cum_limit_pct: r.limT ?? null,
    Iz_A: rd(r.IzC, 1), ...(r.IzH != null ? { Iz_h_A: rd(r.IzH, 1) } : {}), In_le_Iz: r.okIz ?? null, ...(r.loop ? { Zs_ohm: rd(r.loop.Zs, 4), ads_ok: r.loop.okAny } : { ads_ok: null, ...(r.loopMiss ? { ads_unchecked: loopMissText(r.loopMiss, t, r.altMiss) } : {}) }), verdict: rowStatus(pn, r, issues), ...(r.wst ? { cable_sc_withstand: r.wst.status } : {}),
    ...(issues.length ? { issues: issues.map((i) => (i.unk ? `(${t('kontrol edilemedi')}) ${i.text}` : i.warn ? `(${t('uyarı')}) ${i.text}` : i.text)) } : {}),
    ...(r.virtual ? { virtual: true } : {}),
  };
}

/** Öneriler: projenin KOPYASINDA sizeCircuits / balancePhases (proje değişmez) */
export function panelSuggestions(pn, kinds = []) {
  const out = {};
  if (kinds.includes('size')) {
    const c = structuredClone(pn);
    const ch = sizeCircuits(c, true);
    out.size = ch.map((x) => ({ no: String(x.no), S_from_mm2: x.from, S_to_mm2: x.to, cable: c.circuits.find((r, i) => rowKey(r, i) === String(x.no))?.cable || '' }));
  }
  if (kinds.includes('balance')) {
    const c = structuredClone(pn);
    const before = new Map(c.circuits.map((r) => [String(r.no), r.phase]));
    balancePhases(c);
    const after = computePanel(c);
    out.balance = {
      changes: c.circuits.filter((r) => before.get(String(r.no)) !== r.phase).map((r) => ({ no: String(r.no), from: before.get(String(r.no)), to: r.phase })),
      unbalance_after_pct: rd(after.unbalance, 1),
    };
  }
  return out;
}

/** elec_panel_schedule çekirdeği. project: {list, source}; input: araç girdisi; doc: model belgesi (cetvel çizimle uyumsuzsa sonuç PANO gibi "uygun" olmaz) */
export function panelSchedule(project, input = {}, doc = null) {
  const list = Array.isArray(project?.list) ? project.list : [];
  if (!list.length) throw new Error(t('Pano projesi yok (PANO komutuyla pano tanımlayın)'));
  const assumptions = [], warnings = [];
  const sources = srcs('iz', 'izCorr', 'overload', 'vd', 'adsTN', 'icn', 'assembly', 'assembly2');
  const engine = ['src/panel.js computeProject / computePanel / rowIssues', 'src/rules/panel-rows.js', 'src/sc60909.js projectShortCircuit', 'src/selectivity.js'];
  const res = computeProject(list, project.source || null);
  if (project.source && +project.source.Sr > 0) sources.push(...srcs('sc', 'scTable1'));
  const drift = doc?.items && doc.order ? scheduleDrift(doc, list, { unitM: unitToMeter(doc.units) }) : [];
  const verdictOf = (pn, row) => { const s = rowStatus(pn, row); return s === 'ok' && driftFor(drift, list, pn).length ? 'unchecked' : s; }; // rapor ve PANO ile aynı kural
  const totalsOf = (pn) => {
    const tot = panelTotals(pn, res.get(pn.name)), q = panelStatus(pn, res.get(pn.name)), note = driftNote(driftFor(drift, list, pn), t);
    tot.status = q.status === 'ok' && note ? 'unchecked' : q.status; // PANO penceresindeki genel sonuç
    for (const x of q.level) if (x.code !== 'PNL.ICN' || !x.bad) warnings.push(`${pn.name}: ${x.bad ? '' : `(${t('kontrol edilemedi')}) `}${x.text}`);
    if (note) warnings.push(`${pn.name}: (${t('kontrol edilemedi')}) ${note}`);
    for (const s of [withstandNote(res.get(pn.name), t), loadFlowNote(res.get(pn.name), t)]) if (s) warnings.push(`${pn.name}: ${s}`);
    if (tot.icn_ok === false) warnings.push(t('{name}: baradaki kısa devre akımı {Ik} kA > koruma elemanı kesme kapasitesi {Icn} kA', { name: pn.name, Ik: rd((tot.Ik_max_A ?? tot.Ik_low_A) / 1000, 2), Icn: tot.Icn_kA }));
    if (tot.icn_ok == null) assumptions.push(t('{name}: Ik3 ya da Icn bilinmiyor / geçersiz: kesme kapasitesi kontrol edilemedi', { name: pn.name }));
    if (tot.main_low) warnings.push(t('{name}: ana şalter talep akımının altında', { name: pn.name }));
    return tot;
  };
  if (!input.panel) {
    const panels = list.map((pn) => {
      const r = res.get(pn.name);
      const st = r.rows.map((row) => verdictOf(pn, row));
      return { ...totalsOf(pn), bad_rows: st.filter((x) => x === 'bad').length, unchecked_rows: st.filter((x) => x === 'unchecked').length };
    });
    warnings.push(t('Pano gövdesinin kısa devre dayanımı (IEC 61439 Icw / Icc) üretici tasarım doğrulamasıyla belgelenmelidir; VoltCAD hesaplamaz'));
    return fitElec({ panel_count: list.length, ...elecMeta({ assumptions, warnings, sources, engine }) }, panels, 'panels', ELEC_BUDGET);
  }
  const pn = list.find((p) => p.name === input.panel);
  if (!pn) throw new Error(t('Pano bulunamadı: {name}. Mevcut panolar: {list}', { name: input.panel, list: list.map((p) => p.name).slice(0, 30).join(', ') }));
  const r = res.get(pn.name);
  const totals = totalsOf(pn);
  if (r.demand) assumptions.push(t('Talep katsayısı profili: {name}', { name: r.demand.profileName || '' }));
  else assumptions.push(t('Eşzamanlılık katsayısı ks = {ks} (pano alanı)', { ks: r.ks }));
  if (r.rows.some((x) => x.etaAssumed)) assumptions.push(t('Verimi girilmemiş motorlarda η = 0,85 alındı'));
  if (r.rows.some((x) => x.motor?.kstAssumed)) assumptions.push(t('Kalkış akımı oranı girilmemiş motorlarda kst = 7 alındı'));
  if (r.rows.some((x) => x.needIz)) warnings.push(t('Bazı satırlarda Iz tablo dışı (Al iletken / kauçuk yalıtım): elle girilmeli'));
  warnings.push(t('Pano gövdesinin kısa devre dayanımı (IEC 61439 Icw / Icc) üretici tasarım doğrulamasıyla belgelenmelidir; VoltCAD hesaplamaz'));
  let rows = r.rows.map((x) => ({ ...scheduleRow(pn, x), verdict: verdictOf(pn, x) }));
  const bad = rows.filter((x) => x.verdict === 'bad').length, unk = rows.filter((x) => x.verdict === 'unchecked').length;
  if (unk) warnings.push(t('{name}: {n} devrede en az bir koşul kontrol edilemedi (eksik girdi) — uygun sayılmaz', { name: pn.name, n: unk }));
  if (bad) warnings.push(t('{name}: {n} devrede uygunsuzluk var', { name: pn.name, n: bad }));
  if (input.only_issues) rows = rows.filter((x) => x.issues?.length || x.verdict === 'unchecked');
  const offset = Math.max(0, Math.floor(input.offset ?? 0));
  const head = { panel: totals, kinds: Object.fromEntries(Object.entries(KINDS_SRC).map(([k, v]) => [k, t(v)])), total_rows: rows.length, offset };
  if (Array.isArray(input.suggest) && input.suggest.length) head.suggestions = panelSuggestions(pn, input.suggest);
  if (head.suggestions?.size?.length) engine.push('src/panel.js sizeCircuits (d2w/dimension motoru bağlıysa o)');
  if (head.suggestions?.balance) engine.push('src/panel.js balancePhases');
  if (head.suggestions) assumptions.push(t('Öneriler projenin kopyasında hesaplandı; pano cetveli değişmedi (PANO komutuyla uygulanır)'));
  if (input.rows === false) return { ...head, ...elecMeta({ assumptions, warnings, sources, engine }) };
  return fitElec({ ...head, ...elecMeta({ assumptions, warnings, sources, engine }) }, rows.slice(offset), 'rows', ELEC_BUDGET);
}

/** deps: {getProject: () => {list, source}, getDoc?: () => model belgesi} */
export function createElecPanelTool(deps = {}) {
  return {
    name: 'elec_panel_schedule', title: t('Pano cetveli'), kind: 'read', source: ELEC_SOURCE, maxResultBytes: ELEC_MAX_BYTES, timeoutMs: 20000,
    description: 'VoltCAD pano projesinin hesap cetvelini döndürür. panel verilmezse tüm panoların toplamları (kurulu/talep gücü, akım, ana şalter, faz dengesizliği, besleme %e, kaynaktan Σ%e, Ze, kısa devre, kesme kapasitesi denetimi, uygunsuz satır sayısı). panel verilirse o panonun devre satırları: Ib, In, eğri, KAK, kablo, kesit, boy, %e ve sınırı, Σ%e, Iz′, Zs ve otomatik kesme, uygunsuzluklar (issues). suggest ile kesit büyütme (size) ve faz dengeleme (balance) önerileri pano kopyasında hesaplanır; proje değişmez. Sayılar PANO cetveliyle aynıdır; kendin hesaplama.',
    input_schema: PANEL_SCHEMA,
    run: async (input) => panelSchedule(deps.getProject?.() || null, checkInput(PANEL_SCHEMA, input), deps.getDoc?.() || null),
  };
}
