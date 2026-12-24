// Ajan elektrik araçları (src/agent/tools/elec-*.js, src/ext/agent-tools-elec.js) — ağsız.
// Kabul (Dalga 4 planı §3.4 agent-tools-elec):
//   - Her araç mevcut modül testleriyle aynı sayıları üretir (ampacity, panel, autolayout, sc60909 altın örnekleri).
//   - Şema dışı birim reddedilir.
//   - Öneri araçları belgeyi değiştirmez.
//   - Her çıktıda varsayimlar, uyarilar, kaynak_madde ve motor alanları vardır.
//   - "Ön tasarım yardımıdır" uyarısı bulunur.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { getAttr, LINYE_LAYER } from '../src/electrical.js';
import { examplePanel, computePanel, computeProject, sizeCircuits } from '../src/panel.js';
import { izTable, minSectionForIn, loopCheck } from '../src/ampacity.js';
import { voltageDrop } from '../src/calc.js';
import { planCircuits, loadItems } from '../src/autocircuit.js';
import { buildRoom } from '../src/light/room.js';
import { autoLayout, sampleGeneralType } from '../src/light/autolayout.js';
import { placeEmergency } from '../src/light/emerg-auto.js';
import { sampleEmergencyType, emergencyTypes } from '../src/light/emergency.js';
import { projectShortCircuit } from '../src/sc60909.js';
import { createToolRegistry, checkToolDef } from '../src/agent/registry.js';
import { createProposalStore, applyProposal } from '../src/agent/proposals.js';
import { makeDocView, docHash, estimateTokens } from '../src/agent/context.js';
import { executeToolCall } from '../src/agent/loop.js';
import { validate, lintSchema } from '../src/agent/schema.js';
import {
  createElecSizeTool, cableSize, CABLE_SIZE_SCHEMA, checkInput, elecMeta, ELEC_SOURCE, ELEC_BUDGET, ELEC_MAX_BYTES, sandboxOps, SRC,
} from '../src/agent/tools/elec-size.js';
import { createElecPanelTool, panelSchedule, PANEL_SCHEMA } from '../src/agent/tools/elec-panel.js';
import { createElecCircuitTools, circuitPlan, circuitPropose } from '../src/agent/tools/elec-autocircuit.js';
import { createElecLightTools, lightLayout, lightPropose, GEN_SYM, GEN_LAYER } from '../src/agent/tools/elec-light.js';
import { createElecAuditTool, electricalAudit } from '../src/agent/tools/elec-audit.js';
import { createElecScTool, shortCircuitCalc } from '../src/agent/tools/elec-sc.js';
import { addCatalog, setLang, setOutLang } from '../src/i18n.js';

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `beklenen ${b}, bulunan ${a}`);
const META_KEYS = ['varsayimlar', 'uyarilar', 'kaynak_madde', 'motor', 'not'];
function assertMeta(out, label = '') {
  for (const k of META_KEYS) assert.ok(k in out, `${label}: ${k} alanı yok`);
  for (const k of ['varsayimlar', 'uyarilar', 'kaynak_madde', 'motor']) assert.ok(Array.isArray(out[k]), `${label}: ${k} dizi değil`);
  assert.ok(out.motor.length > 0, `${label}: motor boş`);
  assert.ok(out.kaynak_madde.length > 0, `${label}: kaynak_madde boş`);
  assert.match(out.not, /Ön tasarım yardımıdır/, `${label}: ön tasarım uyarısı yok`);
}

// ---------------------------------------------------------------- fikstürler
const ins = (name, x, y, layer = 'E-PRIZ') => ({ type: 'INSERT', layer, colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 300, yScale: 300, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1 });
/** mm çizimi: 6 priz (y = 0), 4 spot (y = 2000), TP-1 pano sembolü (0, 0) */
function mkElecDoc() {
  const doc = new CadDocument();
  for (const n of ['VC_PRIZ_TOPRAKLI', 'VC_SPOT', 'VC_TALI_PANO']) ensureSymbolBlock(doc, n);
  const ents = [];
  for (let i = 0; i < 6; i++) ents.push(ins('VC_PRIZ_TOPRAKLI', 1000 + i * 1000, 0));
  for (let i = 0; i < 4; i++) ents.push(ins('VC_SPOT', 1000 + i * 1000, 2000, 'E-AYD'));
  doc.addEntities('fikstür', ents);
  doc.undoStack = []; doc.redoStack = []; doc.dirty = false;
  return doc;
}
const CIRCUIT_INPUT = { panel: 'TP-1', all: true, start: [0, 0], limits: { priz: { max_count: 4 }, aydinlatma: { max_W: 100 } }, power_W: { VC_SPOT: 40 } };
const office = () => buildRoom({ ring: [0, 0, 10, 0, 10, 8, 0, 8], def: { H: 3, wp: 0.85 } }).room;

/** Tüm araçlar, test bağımlılıklarıyla */
function allTools({ doc = null, project = null, types = [] } = {}) {
  const getDoc = () => doc, getProject = () => project;
  return [
    createElecSizeTool(), createElecPanelTool({ getProject }), ...createElecCircuitTools({ getDoc, getProject }),
    ...createElecLightTools({ getDoc, getTypes: () => types }), createElecAuditTool({ getDoc, getProject }), createElecScTool({ getProject }),
  ];
}

// ---------------------------------------------------------------- kayıt

test('kayıt: 8 araç, tanımlar geçerli, kaynak etiketi, öneri araçları propose türünde, "apply" aracı yok', () => {
  const tools = allTools();
  assert.equal(tools.length, 8);
  const reg = createToolRegistry();
  for (const d of tools) {
    assert.deepEqual(checkToolDef(d), [], d.name);
    assert.deepEqual(lintSchema(d.input_schema, { root: true }), [], d.name);
    assert.equal(d.source, ELEC_SOURCE);
    reg.register(d);
  }
  assert.deepEqual(reg.list({ kinds: ['propose'] }).map((x) => x.name), ['elec_circuit_propose', 'elec_light_propose']);
  assert.ok(reg.list().every((x) => !/apply|uygula/i.test(x.name)));
  // sağlayıcılar kök şemada anyOf / oneOf kabul etmeyebilir: kök yalnız düz nesne
  for (const d of tools) for (const k of ['anyOf', 'oneOf', 'allOf']) assert.ok(!(k in d.input_schema), `${d.name}: kök ${k}`);
});

test('ext modülü araçları uygulama geneli kayda yükler ve kaldırabilir', async () => {
  const { agentToolRegistry } = await import('../src/agent/registry.js');
  const m = await import('../src/ext/agent-tools-elec.js');
  const names = agentToolRegistry.list({ sources: [ELEC_SOURCE] }).map((x) => x.name);
  assert.equal(names.length, 8);
  m.unregisterElecTools();
  assert.equal(agentToolRegistry.list({ sources: [ELEC_SOURCE] }).length, 0);
});

// ---------------------------------------------------------------- kablo kesiti (altın örnekler: tests/ampacity.test.js)

test('elec_cable_size: ampacity altın örnekleri (In ≤ Iz′ en küçük kesit, gruplama)', () => {
  // tests/ampacity.test.js: minSectionForIn(32, PVC C 3 yüklü) = 4; group 3 → 10
  const a = cableSize({ phase: '3F', I_A: 30, In_A: 32, L_m: 1, cable: 'NYY 5x4', method: 'C' });
  assert.equal(a.S_ampacity_mm2, minSectionForIn(32, { ins: 'PVC', method: 'C', loaded: 3 }));
  assert.equal(a.S_ampacity_mm2, 4);
  assert.equal(a.check_recommended.Iz_table_A, izTable(4, { ins: 'PVC', method: 'C', loaded: 3 }));
  const g = cableSize({ phase: '3F', I_A: 30, In_A: 32, L_m: 1, cable: 'NYY 5x4', method: 'C', group: 3 });
  assert.equal(g.S_ampacity_mm2, 10);
  assert.equal(g.check_recommended.kg, 0.7);
  // XLPE (N2XH): 16 mm² C 3 yüklü tablo 96 A
  const x = cableSize({ phase: '3F', I_A: 80, In_A: 80, L_m: 1, cable: 'N2XH 5x16', method: 'C', S_mm2: 16 });
  assert.equal(x.check_given.Iz_table_A, 96);
  assert.equal(x.insulation, 'XLPE');
  assertMeta(a, 'cable');
});

test('elec_cable_size: TN otomatik kesme altın örneği (Ze 0,3 Ω, 30 m, 2,5 mm², B16 → Zs 0,8143 Ω, Lmax 150,2 m)', () => {
  const r = cableSize({ phase: '1F', P_kW: 2, L_m: 30, S_mm2: 2.5, Ze_ohm: 0.3, In_A: 16, curve: 'B' });
  const ref = loopCheck({ Ze: 0.3, L: 30, S: 2.5, curve: 'B', In: 16 });
  near(r.check_given.loop.Zs_ohm, ref.Zs, 1e-4);
  near(r.check_given.loop.Zs_ohm, 0.8143, 1e-3);
  assert.equal(r.check_given.loop.Ia_A, 80);
  near(r.check_given.loop.Lmax_m, 150.2, 1e-3);
  assert.equal(r.check_given.loop.ok, true);
  assert.ok(r.kaynak_madde.some((s) => /60364-4-41/.test(s)));
});

test('elec_cable_size: sayılar pano cetveliyle (computePanel) ve voltageDrop ile birebir aynı', () => {
  const pn = examplePanel();
  const res = computePanel(pn);
  pn.circuits.forEach((c, i) => {
    const row = res.rows[i];
    const input = { phase: c.phase === '3F' ? '3F' : '1F', P_kW: c.P, cos_phi: c.cos, L_m: c.L, kind: c.kind, cable: c.cable, S_mm2: c.S, curve: c.curve, vd_limit_pct: row.lim, U_V: c.phase === '3F' ? 400 : 230, method: 'C', ambient_C: 30, group: 1 };
    if (c.eta) input.eta = c.eta;
    if (c.rcd) input.rcd_mA = c.rcdIdn;
    const r = cableSize(input);
    near(r.Ib_A, row.I, 1e-3);
    assert.equal(r.In_A, row.InUsed);
    near(r.check_given.vd_pct, row.pct, 1e-3);
    assert.equal(r.check_given.Iz_corrected_A, Math.round(row.IzC * 10) / 10);
    assert.equal(r.S_recommended_mm2, row.Sneed);
  });
  // tek fazlı klasik formül: %e = 200·P·L/(k·S·U²) (x = 0)
  const r = cableSize({ phase: '1F', P_kW: 2, cos_phi: 1, L_m: 25, S_mm2: 2.5, x_ohm_km: 0 });
  near(r.check_given.vd_pct, (200 * 2000 * 25) / (56 * 2.5 * 230 * 230), 1e-3);
  near(r.check_given.vd_pct, voltageDrop({ phase: 1, U: 230, P: 2, cosphi: 1, L: 25, S: 2.5, mat: 'Cu', x: 0 }).pct, 1e-3);
});

test('elec_cable_size: otomatik kesme sağlanmazsa kesit büyütülür ve uyarılır; Al iletkende Iz elle girilmeli uyarısı', () => {
  // uzun hat, büyük Ze: Iz′ ve %e için 2,5 mm² yeterli olsa da otomatik kesme daha büyük kesit ister
  const r = cableSize({ phase: '1F', I_A: 10, In_A: 16, L_m: 120, Ze_ohm: 0.8, curve: 'C', vd_limit_pct: 10 });
  assert.ok(r.S_ads_mm2 > (Math.max(r.S_ampacity_mm2, r.S_vdrop_mm2)));
  assert.equal(r.S_recommended_mm2, r.S_ads_mm2);
  assert.ok(r.check_recommended.loop.ok);
  assert.ok(r.uyarilar.some((s) => /Otomatik kesme için kesit/.test(s)));
  const al = cableSize({ phase: '3F', I_A: 50, L_m: 20, material: 'Al' });
  assert.ok(al.uyarilar.some((s) => /elle girilmeli/.test(s)));
});

// ---------------------------------------------------------------- şema dışı birim

test('şema dışı birim reddedilir: alan adında birim, birimli dizgi, bilinmeyen alan; döngüde is_error, doğrudan çağrıda hata', async () => {
  const tool = createElecSizeTool();
  assert.equal(validate(tool.input_schema, { phase: '3F', P_kW: 5, L_m: 30 }).ok, true);
  assert.equal(validate(tool.input_schema, { phase: '3F', P_kW: 5, L_ft: 100 }).ok, false); // şema dışı birim (fit)
  assert.equal(validate(tool.input_schema, { phase: '3F', P_kW: 5, L_m: '30 m' }).ok, false); // birimli dizgi
  assert.equal(validate(tool.input_schema, { phase: '3F', P_hp: 5, L_m: 30 }).ok, false); // beygir gücü
  assert.equal(validate(tool.input_schema, { phase: '3F', P_kW: 5, L_m: 30, S_mm2: 7 }).ok, false); // standart dışı kesit
  assert.equal(validate(tool.input_schema, { phase: '2F', P_kW: 5, L_m: 30 }).ok, false);
  await assert.rejects(tool.run({ phase: '3F', P_kW: 5, L_ft: 100 }), /şemaya uymuyor/);
  assert.throws(() => checkInput(CABLE_SIZE_SCHEMA, { phase: '3F', L_m: 30, U_kV: 0.4 }), /şemaya uymuyor/);
  await assert.rejects(tool.run({ phase: '3F', L_m: 30 }), /P_kW ya da I_A/);
  // çekirdek döngü (executeToolCall) aynı şemayla reddeder
  const reg = createToolRegistry();
  for (const d of allTools()) reg.register(d);
  const r = await executeToolCall({ id: 'c1', name: 'elec_cable_size', input: { phase: '3F', P_kW: 5, L_m: '30 m' } }, { tools: reg });
  assert.equal(r.result.is_error, true);
  assert.match(r.result.content, /şemaya uymuyor/);
  const r2 = await executeToolCall({ id: 'c2', name: 'elec_short_circuit', input: { mode: 'chain', source: { Sr_kVA: 1000, uk_pct: 6 }, cables: [{ L_m: 10, S_mm2: 16, L_ft: 3 }] } }, { tools: reg });
  assert.equal(r2.result.is_error, true);
  const r3 = await executeToolCall({ id: 'c3', name: 'elec_light_layout', input: { ring_m: [0, 0, 10, 0, 10, 8, 0, 8], E_fc: 50 } }, { tools: reg });
  assert.equal(r3.result.is_error, true);
  // her aracın şeması kapalıdır (additionalProperties: false)
  for (const d of allTools()) assert.equal(d.input_schema.additionalProperties, false, d.name);
});

// ---------------------------------------------------------------- pano çizelgesi (altın örnekler: tests/panel.test.js, ampacity.test.js)

test('elec_panel_schedule: satırlar ve toplamlar computeProject ile aynı; Iz yetersizliği uygunsuzluk olarak döner', () => {
  const pn = examplePanel(); pn.Ze = 0.3; pn.Ik3 = 5; // kesme kapasitesi yalnız Ik3 bilinince "uygun" olabilir (Ze'den gelen Ik1 yetmez)
  pn.circuits[1].In = 32; // 2,5 mm² NYM (C, 2 yüklü: 27 A) yetersiz — tests/ampacity.test.js
  const project = { list: [pn] };
  const ref = computeProject(project.list).get('TP-1');
  const out = panelSchedule(project, { panel: 'TP-1' });
  assert.equal(out.rows.length, pn.circuits.length);
  out.rows.forEach((r, i) => {
    near(r.Ib_A, ref.rows[i].I, 1e-3);
    assert.equal(r.In_A, ref.rows[i].InUsed);
    near(r.vd_pct, ref.rows[i].pct, 1e-3);
    assert.equal(r.In_le_Iz, ref.rows[i].okIz);
  });
  assert.equal(out.rows[1].In_le_Iz, false);
  assert.ok(out.rows[1].issues?.length);
  near(out.panel.Pk_kW, ref.Pk, 1e-3);
  near(out.panel.Pt_kW, ref.Pt, 1e-3);
  assert.equal(out.panel.main_A, ref.main);
  near(out.panel.unbalance_pct, ref.unbalance, 1e-2);
  assert.equal(out.panel.Icn_kA, 6);
  assert.equal(out.panel.icn_ok, true);
  assertMeta(out, 'panel');
  assert.ok(out.kaynak_madde.some((s) => /61439/.test(s)));
});

test('elec_panel_schedule: öneriler projenin kopyasında (sizeCircuits ile aynı), proje değişmez; özet kipi; çok panolu proje', () => {
  const pn = examplePanel(); pn.circuits[1].In = 32;
  const project = { list: [pn] };
  const before = JSON.stringify(project);
  const out = panelSchedule(project, { panel: 'TP-1', suggest: ['size', 'balance'], rows: false });
  assert.equal(JSON.stringify(project), before, 'proje değişmemeli');
  const ref = sizeCircuits(structuredClone(pn));
  assert.deepEqual(out.suggestions.size.map((x) => ({ no: x.no, from: x.S_from_mm2, to: x.S_to_mm2 })), ref.map((x) => ({ no: String(x.no), from: x.from, to: x.to })));
  assert.deepEqual(out.suggestions.size.find((x) => x.no === '2'), { no: '2', S_from_mm2: 2.5, S_to_mm2: 4, cable: 'NYM 3x4' });
  assert.equal(out.rows, undefined);
  // çok panolu: tali pano talebi üst panoya yansır (tests/panel.test.js ile aynı kurulum)
  const ana = examplePanel(); ana.name = 'ADP'; ana.circuits = [];
  const tali = examplePanel(); tali.name = 'TP-1'; tali.parent = 'ADP';
  const sum = panelSchedule({ list: [ana, tali] }, {});
  assert.equal(sum.panels.length, 2);
  const ref2 = computeProject([ana, tali]);
  near(sum.panels[0].Pk_kW, ref2.get('ADP').Pk, 1e-3);
  near(sum.panels[1].cum_vd_pct, ref2.get('TP-1').cumFeed, 1e-3);
  assert.throws(() => panelSchedule({ list: [] }, {}), /Pano projesi yok/);
  assert.throws(() => panelSchedule({ list: [pn] }, { panel: 'YOK' }), /bulunamadı/);
  assert.equal(validate(PANEL_SCHEMA, { panel: 'TP-1', suggest: ['apply'] }).ok, false);
});

// ---------------------------------------------------------------- otomatik devre

test('elec_circuit_plan: planCircuits ile aynı gruplama; UID döner; çizim değişmez', () => {
  const doc = mkElecDoc();
  const h0 = docHash(doc);
  const out = circuitPlan(doc, { list: [examplePanel()] }, CIRCUIT_INPUT);
  // bağımsız referans: aynı güç ve sınırlarla planCircuits
  const power = new Map([['VC_PRIZ_TOPRAKLI', 300], ['VC_SPOT', 40]]);
  const { items } = loadItems(doc, [...doc.order], power);
  const ref = planCircuits(items, [0, 0], { limits: { priz: { maxCount: 4 }, aydinlatma: { maxW: 100 } } });
  assert.deepEqual(out.circuits.map((c) => c.symbols), ref.map((c) => c.n));
  assert.deepEqual(out.circuits.map((c) => c.W), ref.map((c) => c.W));
  assert.deepEqual(out.circuits.map((c) => c.uids), ref.map((c) => c.ids.map((id) => doc.items.get(id).e.uid)));
  assert.deepEqual(out.circuits.map((c) => c.no), ['5', '6', '7', '8']); // examplePanel 1–4 dolu → ilk boş 5
  assert.equal(out.circuits[0].route_m, out.circuits[0].route_length * 0.001);
  assert.ok(out.varsayimlar.some((s) => /300 W/.test(s)), 'priz gücü proje kabulü varsayım olarak bildirilir');
  assertMeta(out, 'circuit_plan');
  assert.equal(docHash(doc), h0);
  // sınır verilmeyen kategori uyarılır
  const u = circuitPlan(doc, { list: [] }, { panel: 'TP-9', all: true, start: [0, 0], power_W: { VC_SPOT: 40 } });
  assert.ok(u.uyarilar.some((s) => /sınırı verilmedi/.test(s)));
  assert.ok(u.uyarilar.some((s) => /pano projesinde yok/.test(s)));
  assert.equal(u.circuits[0].no, '1');
  // gücü bilinmeyen sembol: uyarı, dağıtılmaz
  const m = circuitPlan(doc, { list: [] }, { panel: 'TP-1', all: true, start: [0, 0] });
  assert.ok(m.missing_power?.some((x) => x.key === 'VC_SPOT'));
  assert.throws(() => circuitPlan(doc, { list: [] }, { panel: 'TP-1', uids: ['yokyokyok'] }), /Bulunamayan UID/);
  assert.throws(() => circuitPlan(doc, { list: [] }, { panel: 'TP-1', all: true, power_W: { VC_SPOT: 40 } }), /Pano noktası yok/);
});

test('elec_circuit_propose: belge değişmez (karma, geri al yığını); öneri dryRun\'dan geçer; onayla tek adım, geri al başlangıca döner', async () => {
  const doc = mkElecDoc();
  const h0 = docHash(doc), u0 = doc.undoStack.length;
  const p = circuitPropose(doc, { list: [examplePanel()] }, CIRCUIT_INPUT);
  assert.equal(docHash(doc), h0);
  assert.equal(doc.undoStack.length, u0);
  assert.ok(p.ops.length > 0);
  assert.equal(p.ops[0].op, 'layer'); // katman ve bloklar nesnelerden önce
  assert.ok(p.ops.some((o) => o.op === 'block'), 'öznitelik tanımları blok farkı olarak öneride');
  assert.match(p.rationale, /Ön tasarım yardımıdır/);
  assertMeta(p, 'circuit_propose');
  // çekirdek döngüyle: öneri açılır, belge değişmez
  const reg = createToolRegistry();
  for (const d of allTools({ doc, project: { list: [examplePanel()] } })) reg.register(d);
  const proposals = createProposalStore();
  const view = makeDocView(doc);
  const r = await executeToolCall({ id: 'c1', name: 'elec_circuit_propose', input: CIRCUIT_INPUT }, { tools: reg, proposals, doc, view, turn: 1, verifyHash: true });
  assert.ok(!r.result.is_error, r.result.content);
  assert.ok(!r.violation);
  assert.equal(docHash(doc), h0);
  assert.equal(doc.undoStack.length, u0);
  const body = JSON.parse(r.result.content);
  assert.equal(body.status, 'pending_user_approval');
  // kullanıcı onayı: tam bir geri alma adımı; semboller PANO/DEVRE/GUC taşır, linye çizilir
  const ap = applyProposal(proposals, body.proposal_id, doc, { approved: true });
  assert.ok(ap.ok, JSON.stringify(ap.errors));
  assert.equal(doc.undoStack.length, u0 + 1);
  const syms = [...doc.items.values()].map((it) => it.e).filter((e) => e.type === 'INSERT' && e.name === 'VC_PRIZ_TOPRAKLI');
  assert.ok(syms.every((e) => getAttr(e, 'PANO') === 'TP-1' && getAttr(e, 'DEVRE') && getAttr(e, 'GUC') === '300'));
  assert.ok([...doc.items.values()].some((it) => it.e.layer === LINYE_LAYER));
  doc.undo();
  assert.equal(docHash(doc), h0);
});

// ---------------------------------------------------------------- aydınlatma (altın örnek: tests/lightauto.test.js)

test('elec_light_layout genel: 10×8 m ofis, 500 lx — autoLayout ile aynı armatür sayısı, Em, U0 (3000/4000/5000 lm)', () => {
  for (const F of [3000, 4000, 5000]) {
    const out = lightLayout(null, { ring_m: [0, 0, 10, 0, 10, 8, 0, 8], H_m: 3, wp_m: 0.85, E_lx: 500, U0_min: 0.6, MF: 0.8, flux_lm: F });
    const ref = autoLayout(office(), { type: sampleGeneralType(F), E: 500, U0min: 0.6, MF: 0.8 });
    assert.equal(out.n, ref.n);
    assert.equal(out.nx, ref.nx); assert.equal(out.ny, ref.ny);
    near(out.Em_lx, ref.verify.Em, 1e-3);
    near(out.U0, ref.verify.U0, 2e-3);
    assert.equal(out.ok, true);
    assert.ok(out.Em_lx >= 500 && out.U0 >= 0.6);
    assert.equal(out.luminaires.length, ref.points.length);
    assert.equal(out.sample, true);
    assert.ok(out.uyarilar.some((s) => /Kurgusal örnek/.test(s)));
    assertMeta(out, 'light');
  }
});

test('elec_light_layout acil: placeEmergency ile aynı yerleşim; EN 1838 kaynak maddesi', () => {
  const input = { mode: 'emergency', routes: [{ pts_m: [[0, 0], [20, 0], [20, 10]], width_m: 2 }], points: [{ x_m: 20, y_m: 10, kind: 'cikis' }], mount_h_m: 2.8, flux_lm: 200 };
  const out = lightLayout(null, input);
  const T = emergencyTypes([sampleEmergencyType(200)], {})[0];
  const ref = placeEmergency({ routes: [{ pts: [[0, 0], [20, 0], [20, 10]], width: 2, label: '' }], points: [{ x: 20, y: 10, kind: 'cikis', label: '' }], areas: [], type: T, h: 2.8, MF: 0.8 });
  assert.equal(out.placed, ref.placed.length);
  assert.equal(out.ok, ref.ok);
  near(out.luminaires[0].x_m, ref.placed[0].x, 1e-3);
  assert.ok(out.kaynak_madde.some((s) => /EN 1838/.test(s)));
  assertMeta(out, 'emergency');
  assert.throws(() => lightLayout(null, { mode: 'emergency' }), /gerekli/);
});

test('elec_light_propose: polyline odaya armatür önerisi; belge değişmez; ops geçerli; m → çizim birimi', () => {
  const doc = new CadDocument(); doc.units = 4; // mm
  doc.addEntities('oda', [{ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [{ x: 0, y: 0 }, { x: 10000, y: 0 }, { x: 10000, y: 8000 }, { x: 0, y: 8000 }] }]);
  doc.undoStack = [];
  const uid = [...doc.items.values()][0].e.uid;
  const h0 = docHash(doc);
  const lay = lightLayout(doc, { polyline_uid: uid, E_lx: 500, flux_lm: 4000 });
  const ref = autoLayout(office(), { type: sampleGeneralType(4000), E: 500, U0min: 0.6, MF: 0.8 });
  assert.equal(lay.n, ref.n);
  near(lay.luminaires[0].x, lay.luminaires[0].x_m * 1000, 1e-6);
  const p = lightPropose(doc, { polyline_uid: uid, E_lx: 500, flux_lm: 4000 });
  assert.equal(docHash(doc), h0);
  assert.equal(doc.undoStack.length, 0);
  const adds = p.ops.filter((o) => o.op === 'add');
  assert.equal(adds.length, ref.n);
  assert.ok(adds.every((o) => o.entity.type === 'INSERT' && o.entity.name === GEN_SYM && o.entity.layer === GEN_LAYER && o.entity._lauto === 'g'));
  assert.ok(p.ops.some((o) => o.op === 'block' && o.name === GEN_SYM));
  const dr = makeDocView(doc).dryRun(structuredClone(p.ops));
  assert.ok(dr.ok, JSON.stringify(dr.errors));
  assertMeta(p, 'light_propose');
  assert.throws(() => lightPropose(null, { ring_m: [0, 0, 1, 0, 1, 1] }), /Açık belge yok/);
});

// ---------------------------------------------------------------- denetim

test('elec_audit: atanmamış semboller ve cetvel uygunsuzluğu; bulgular UID taşır (belge kimliği değil)', () => {
  const doc = mkElecDoc();
  const pn = examplePanel(); pn.circuits[1].In = 32;
  const h0 = docHash(doc);
  const out = electricalAudit(doc, { list: [pn] }, {});
  assert.equal(out.counts.unassigned, 10);
  assert.equal(out.counts.bad_rows, 1);
  const un = out.findings.find((f) => f.section === 'unassigned');
  const allUids = new Set([...doc.items.values()].map((it) => it.e.uid));
  assert.ok(un.uids.length > 0 && un.uids.every((u) => allUids.has(u)));
  assert.equal(un.uids.length, 10); // varsayılan sınır 20: hepsi döner, uids_total yok
  assert.equal(un.uids_total, undefined);
  assert.equal(docHash(doc), h0);
});

test('elec_audit: bölüm süzgeci ve UID sınırı', () => {
  const doc = mkElecDoc();
  const out = electricalAudit(doc, { list: [] }, { sections: ['unassigned'], max_uids: 3 });
  assert.equal(out.findings.length, 1);
  assert.equal(out.findings[0].uids.length, 3);
  assert.equal(out.findings[0].uids_total, 10);
  assert.ok(out.uyarilar.some((s) => /Pano projesi yok/.test(s)));
  assertMeta(out, 'audit');
  assert.throws(() => electricalAudit(null, null, {}), /Açık belge yok/);
});

// ---------------------------------------------------------------- kısa devre (altın örnek: tests/sc60909.test.js)

test('elec_short_circuit chain: 1000 kVA, uk %6, Pk 10 kW, S"kQ 500 MVA → AG barası ≈ 25,3 kA; zincir projectShortCircuit ile aynı', () => {
  const out = shortCircuitCalc(null, { mode: 'chain', source: { SkQ_MVA: 500, Sr_kVA: 1000, uk_pct: 6, Pk_kW: 10, Un_V: 400, c: 1.1 }, cables: [{ label: 'ADP', L_m: 20, S_mm2: 240 }, { label: 'TP-1', L_m: 40, S_mm2: 16 }] });
  const ref = projectShortCircuit({ SkQ: 500, Sr: 1000, uk: 6, Pk: 10, Ur: 400, c: 1.1 }, [{ name: 'ADP', feeder: { L: 20, S: 240, mat: 'Cu' }, x: 0.08 }, { name: 'TP-1', parent: 'ADP', feeder: { L: 40, S: 16, mat: 'Cu' }, x: 0.08 }]);
  near(out.nodes[0].Ik3_kA * 1000, 25305, 1e-3);
  near(out.nodes[0].Ik3_kA, ref.source.bus.Ik3 / 1000, 1e-4);
  near(out.nodes[1].Ik3_kA, ref.get('ADP').sc.Ik3 / 1000, 1e-4);
  near(out.nodes[2].Ik3_kA, ref.get('TP-1').sc.Ik3 / 1000, 1e-4);
  near(out.nodes[2].kappa, ref.get('TP-1').sc.kappa, 1e-3);
  assert.ok(out.nodes[0].Ik3_kA > out.nodes[1].Ik3_kA && out.nodes[1].Ik3_kA > out.nodes[2].Ik3_kA);
  assertMeta(out, 'sc');
});

test('elec_short_circuit: ısıl dayanım (S ≥ I·√t/k) ve kesme kapasitesi; project kipi pano cetveliyle aynı', () => {
  const out = shortCircuitCalc(null, { mode: 'chain', source: { SkQ_MVA: 500, Sr_kVA: 1000, uk_pct: 6, Pk_kW: 10 }, cables: [{ label: 'A', L_m: 20, S_mm2: 240 }, { label: 'B', L_m: 40, S_mm2: 16, Icn_kA: 4.5 }], t_s: 0.1 });
  const b = out.nodes.find((n) => n.node === 'B');
  const upIk = out.nodes.find((n) => n.node === 'A').Ik3_kA;
  near(b.thermal.S_min_mm2, (upIk * 1000 * Math.sqrt(0.1)) / 115, 1e-3);
  assert.equal(b.thermal.ok, false);
  assert.equal(b.icn_ok, false);
  assert.ok(out.uyarilar.some((s) => /ısıl dayanımı yetersiz/.test(s)));
  assert.ok(out.kaynak_madde.some((s) => /434\.5\.2/.test(s)));
  // project kipi: computeProject ile aynı Ze ve I"k1min
  const pn = examplePanel(); pn.Ze = '';
  const project = { list: [pn], source: { SkQ: 500, Sr: 630, uk: 4, Pk: 6.5, Ur: 400, c: 1.1 } };
  const ref = computeProject(project.list, project.source).get('TP-1');
  const p = shortCircuitCalc(project, {});
  const row = p.nodes.find((n) => n.node === 'TP-1');
  near(row.Ik3_kA, ref.sc.Ik3 / 1000, 1e-4);
  near(row.Ze_ohm, ref.Ze, 1e-3);
  near(row.Ik1min_A, ref.Ik1min, 1e-3);
  assert.throws(() => shortCircuitCalc(null, { mode: 'chain' }), /source/);
  assert.throws(() => shortCircuitCalc(null, {}), /Pano projesi yok/);
});

// ---------------------------------------------------------------- ortak sözleşme

test('her aracın çıktısında varsayimlar / uyarilar / kaynak_madde / motor / not; "Ön tasarım yardımıdır"; bütçe aşılmaz', async () => {
  const doc = mkElecDoc();
  const pn = examplePanel();
  const project = { list: [pn], source: { SkQ: 500, Sr: 630, uk: 4, Pk: 6.5, Ur: 400, c: 1.1 } };
  const calls = {
    elec_cable_size: { phase: '3F', P_kW: 5.5, L_m: 40, kind: 'motor' },
    elec_panel_schedule: { panel: 'TP-1' },
    elec_circuit_plan: CIRCUIT_INPUT,
    elec_circuit_propose: CIRCUIT_INPUT,
    elec_light_layout: { ring_m: [0, 0, 10, 0, 10, 8, 0, 8] },
    elec_light_propose: { ring_m: [0, 0, 10000, 0, 10000, 8000, 0, 8000].map((v) => v / 1000) },
    elec_audit: {},
    elec_short_circuit: {},
  };
  for (const d of allTools({ doc, project })) {
    const out = await d.run(structuredClone(calls[d.name]), { view: makeDocView(doc) });
    assertMeta(out, d.name);
    const json = JSON.stringify(out);
    if (d.kind === 'read') {
      assert.ok(estimateTokens(json) <= ELEC_BUDGET + 50, `${d.name}: ${estimateTokens(json)} token`);
      assert.ok(Buffer.byteLength(json) <= ELEC_MAX_BYTES * 1.5, `${d.name}: ${Buffer.byteLength(json)} bayt`);
    } else assert.match(out.rationale, /Ön tasarım yardımıdır/);
  }
  // elecMeta tekrarları atar
  assert.deepEqual(elecMeta({ assumptions: ['a', 'a', 'b'], engine: ['x'] }).varsayimlar, ['a', 'b']);
  assert.ok(Object.keys(SRC).length >= 10);
});

test('büyük pano: satırlar token bütçesine sığar, truncated ve offset ile devam', () => {
  const pn = examplePanel();
  for (let i = 0; i < 300; i++) pn.circuits.push({ no: `X${i}`, desc: `Priz grubu ${i}`, kind: 'priz', phase: ['L1', 'L2', 'L3'][i % 3], P: 1.5, cos: 0.9, L: 20 + (i % 30), cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16, rcd: true, rcdIdn: 30, rcdType: 'A' });
  const out = panelSchedule({ list: [pn] }, { panel: 'TP-1' });
  assert.equal(out.truncated, true);
  assert.ok(out.returned < 304);
  assert.ok(estimateTokens(JSON.stringify(out)) <= ELEC_BUDGET);
  const next = panelSchedule({ list: [pn] }, { panel: 'TP-1', offset: out.returned });
  assert.equal(next.offset, out.returned);
  assert.equal(next.rows[0].no, String(pn.circuits[out.returned].no));
});

test('sandboxOps: kopyada değişiklik, asıl belge değişmez; katman → blok → nesne sırası', () => {
  const doc = new CadDocument();
  doc.addEntities('x', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 0, z: 0 } }]);
  const h0 = docHash(doc);
  const { ops } = sandboxOps(doc, (box) => {
    box.addLayer('YENI', '#ff0000');
    ensureSymbolBlock(box, 'VC_SPOT');
    box._applyChanges([{ id: 999999, before: null, after: { type: 'INSERT', layer: 'YENI', name: 'VC_SPOT', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 } }], 'after');
  });
  assert.equal(docHash(doc), h0);
  assert.deepEqual(ops.map((o) => o.op), ['layer', 'block', 'add']);
  assert.ok(makeDocView(doc).dryRun(ops).ok);
});

// ---------------------------------------------------------------- inceleme düzeltmeleri (agent-tools-elec)

/** Kaynak (trafo) + ADP (240 mm², 20 m) + TP-1 (ADP'den, 16 mm², 15 m, Icn 6 kA) */
function chainProject() {
  const adp = examplePanel(); adp.name = 'ADP'; adp.Ze = ''; adp.Ik3 = ''; adp.Icn = 50; adp.feeder = { cable: 'NYY', L: 20, S: 240, mat: 'Cu' };
  const tp = examplePanel(); tp.parent = 'ADP'; tp.Ze = ''; tp.Ik3 = ''; tp.Icn = 6; tp.feeder = { cable: 'NYY', L: 15, S: 16, mat: 'Cu' };
  return { list: [adp, tp], source: { SkQ: 500, Sr: 1000, uk: 6, Pk: 10, Ur: 400, c: 1.1 } };
}

test('elec_panel_schedule: kesme kapasitesi IEC 60909 zincirinden I"k3 ile denetlenir (U0/Ze değil); elec_short_circuit ile aynı sonuç', () => {
  const project = chainProject();
  const ref = computeProject(project.list, project.source).get('TP-1');
  assert.ok(ref.sc.Ik3 / 1000 > 6, 'fikstür: zincir I"k3 > Icn');
  assert.ok(230 / ref.Ze / 1000 < 6, 'fikstür: U0/Ze < Icn (eski hatalı denetim geçerdi)');
  const out = panelSchedule(project, { panel: 'TP-1', rows: false });
  near(out.panel.Ik_max_A, ref.sc.Ik3, 1);
  assert.equal(out.panel.icn_ok, false);
  assert.ok(out.uyarilar.some((s) => /TP-1: baradaki kısa devre akımı .* > koruma elemanı kesme kapasitesi 6 kA/.test(s)));
  const sum = panelSchedule(project, {});
  assert.equal(sum.panels.find((p) => p.name === 'TP-1').icn_ok, false);
  const sc = shortCircuitCalc(project, { panel: 'TP-1' });
  assert.equal(sc.nodes.find((n) => n.node === 'TP-1').icn_ok, false);
});

test('elec_short_circuit: project kipinde olmayan pano adı hata verir (sessizce yalnız trafo barası dönmez)', () => {
  assert.throws(() => shortCircuitCalc(chainProject(), { panel: 'TP-9' }), /Pano bulunamadı: TP-9/);
});

test('elec_circuit_plan / propose: ctx.view seçimi boşsa editör seçimine (getSelection) düşülür', async () => {
  const doc = mkElecDoc();
  const spots = [...doc.items.values()].filter((it) => it.e.name === 'VC_SPOT').map((it) => it.e.uid);
  const tools = createElecCircuitTools({ getDoc: () => doc, getProject: () => ({ list: [examplePanel()] }), getSelection: () => spots });
  const ctx = { view: { selection: () => [] } };
  const input = { panel: 'TP-1', start: [0, 0], power_W: { VC_SPOT: 40 } };
  const plan = await tools.find((x) => x.name === 'elec_circuit_plan').run(input, ctx);
  assert.deepEqual(plan.circuits.flatMap((c) => c.uids).sort(), [...spots].sort());
  const prop = await tools.find((x) => x.name === 'elec_circuit_propose').run(input, ctx);
  assert.ok(prop.ops.length > 0);
  // ctx.view seçimi doluysa o kullanılır
  const one = await tools.find((x) => x.name === 'elec_circuit_plan').run(input, { view: { selection: () => [spots[0]] } });
  assert.deepEqual(one.circuits.flatMap((c) => c.uids), [spots[0]]);
});

test('elec_cable_size: 3F + Ze verildiğinde otomatik kesme (Zs, Lmax) pano cetveliyle aynı (U0 = 230 V)', () => {
  const pn = examplePanel(); pn.Ze = 0.35;
  const res = computePanel(pn);
  let n = 0;
  pn.circuits.forEach((c, i) => {
    const row = res.rows[i];
    if (!row.loop) return;
    const three = c.phase === '3F';
    const input = { phase: three ? '3F' : '1F', P_kW: c.P, cos_phi: c.cos, L_m: c.L, kind: c.kind, cable: c.cable, S_mm2: c.S, curve: c.curve, vd_limit_pct: row.lim, U_V: three ? 400 : 230, method: 'C', ambient_C: 30, group: 1, Ze_ohm: 0.35 };
    if (c.eta) input.eta = c.eta;
    if (c.rcd) input.rcd_mA = c.rcdIdn;
    const r = cableSize(input);
    assert.equal(r.check_given.loop.Zs_ohm, Math.round(row.loop.Zs * 1e4) / 1e4);
    assert.equal(r.check_given.loop.Lmax_m, Math.round(row.loop.Lmax * 10) / 10);
    assert.equal(r.check_given.loop.Ik1min_A, Math.round(row.loop.Ikmin * 10) / 10);
    if (three) n++;
  });
  assert.ok(n > 0, 'fikstürde 3F devre olmalı');
});

test('elec_light_propose acil: oda anti-panik etiketi çizime çıktı dilinde yazılır (arayüz dili değil)', () => {
  const doc = new CadDocument(); doc.units = 4;
  doc.addEntities('oda', [{ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [{ x: 0, y: 0 }, { x: 10000, y: 0 }, { x: 10000, y: 8000 }, { x: 0, y: 8000 }] }]);
  doc.undoStack = [];
  const uid = [...doc.items.values()][0].e.uid;
  addCatalog('en', { oda: 'room' });
  setLang('en', { persist: false }); setOutLang('tr');
  try {
    const p = lightPropose(doc, { mode: 'emergency', polyline_uid: uid, mount_h_m: 2.8, flux_lm: 200 });
    const names = p.ops.filter((o) => o.op === 'add' && o.entity?._acil?.ad).map((o) => o.entity._acil.ad);
    const grid = names.filter((s) => /ızgara/.test(s));
    assert.ok(grid.length > 0, 'anti-panik ızgara armatürü eklenmeli');
    assert.ok(grid.every((s) => s.startsWith('oda: ')), grid.join(' | '));
    assert.ok(!names.some((s) => /room/.test(s)), names.join(' | '));
  } finally { setOutLang(null); setLang('tr', { persist: false }); }
});
