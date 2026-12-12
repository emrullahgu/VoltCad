// agtasarim inceleme düzeltmeleri (Dalga 3D agtasarim-fix): ağaç dışı yönlü dallar paftada, kısmi yeniden üretimde
// pafta çakışması, benzersiz pafta anahtarı, yinelenen devre numarası, AGBELGE seçiciliği projenin olduğu gibi hâlinden,
// 'append' kaynak / ayar uyarıları, grid kaynak türüne geçişte S"kQ.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setHost } from '../src/ext-api.js';
import { generateViews, existingPages, applyWizard, currentDocBundle } from '../src/ext/agtasarim.js';
import '../src/ext/netmodel.js';
import { CadDocument } from '../src/document.js';
import { buildNetModel } from '../src/net/model.js';
import { computeProject } from '../src/panel.js';
import { modePages, layoutNet, pageKey, pageKeyLegacy, PAGE_MARK_RE } from '../src/net/views.js';
import {
  buildWizardProject, wizardModel, mergeBuild, nextCircuitNo, setSourceKind, normalizeWizard, WIZ_SAMPLE,
} from '../src/net/agwizard.js';
import { buildingProject, buildingNet } from './netmodel-fixtures.js';

function setup({ project = buildingProject(), net = buildingNet() } = {}) {
  const doc = new CadDocument();
  doc.net = net;
  const msgs = [];
  const H = {
    app: { message: (m) => msgs.push(m), fileName: 'deneme.dxf' }, editor: { run() {} }, renderer: { request() {}, zoomExtents() {} },
    get doc() { return doc; }, get modelDoc() { return doc; }, toast: (m) => msgs.push(m), fmt: (v, d = 2) => (+v).toFixed(d),
    project: () => project, saveProject() {}, saveBlob() {}, renderLayers() {}, unitMm: () => 1, confirm: async () => true, setProject() {},
  };
  setHost(H);
  return { doc, project, H };
}
/** Pafta anahtarı → x aralığı (antet çerçevesi) */
function pageBoxes(doc) {
  const out = new Map();
  for (const it of doc.items.values()) {
    const e = it.e, m = String(e._vcnet ?? '');
    if (!PAGE_MARK_RE.test(m)) continue;
    const pts = e.type === 'LINE' ? [e.startPoint, e.endPoint] : e.type === 'LWPOLYLINE' ? e.vertices : [];
    const k = m.slice(3);
    const b = out.get(k) || { x0: Infinity, x1: -Infinity };
    for (const p of pts) { b.x0 = Math.min(b.x0, p.x); b.x1 = Math.max(b.x1, p.x); }
    out.set(k, b);
  }
  return out;
}
const overlap = (a, b) => a.x0 < b.x1 && b.x0 < a.x1;

test('fix: ağaç dışı yönlü besleme (yedek kaynak tali barada) her paftada çizilir', () => {
  const B = buildWizardProject({ ...WIZ_SAMPLE, backup: { ...WIZ_SAMPLE.backup, bus: 'KAT-1' } });
  const M = wizardModel(B);
  const { pages, layout } = modePages(M);
  assert.equal(pages.length, 2);
  for (const p of pages) {
    const ids = p.switches.map((s) => s.id);
    assert.equal(ids.length, M.switches.size, `${p.mode.id}: her şalter paftada`);
    for (const id of ['B:ADP/→KAT-1', 'M:KAT-1']) assert.ok(ids.includes(id), `${p.mode.id} ${id}`);
  }
  assert.ok(layout.extra.has('B:ADP/→KAT-1'), 'ADP → KAT-1 beslemesi ayrı şeritte');
  // tek beslemeli ağda ek şerit yok (davranış değişmez)
  const M0 = wizardModel(buildWizardProject(WIZ_SAMPLE));
  assert.equal(layoutNet(M0).extra.size, 0);
});

test('fix: kısmi yeniden üretim ve yeni mod mevcut paftaların üstüne çizilmez', () => {
  const { doc } = setup();
  const net = buildingNet();
  net.modes = [{ id: 'NORMAL', name: 'Normal', sw: { 'Q:G1': 'open' } }, { id: 'KUPLAJ', name: 'Kuplaj', sw: { 'M:ADP-B': 'open', 'Q:K1': 'closed', 'Q:G1': 'open' } }];
  doc.net = net;
  assert.ok(generateViews({}, { apply: true }).ok);
  let bx = pageBoxes(doc);
  assert.ok(!overlap(bx.get('NORMAL'), bx.get('KUPLAJ')));
  assert.ok(generateViews({ modes: ['KUPLAJ'] }, { apply: true }).ok);
  bx = pageBoxes(doc);
  assert.deepEqual([...bx.keys()].sort(), ['KUPLAJ', 'NORMAL']);
  assert.ok(!overlap(bx.get('NORMAL'), bx.get('KUPLAJ')), 'yenilenen KUPLAJ NORMAL üstünde değil');
  net.modes.push({ id: 'M3', name: 'Üçüncü', sw: {} });
  doc.net = net;
  assert.ok(generateViews({ modes: ['M3'] }, { apply: true }).ok);
  bx = pageBoxes(doc);
  for (const [a, b] of [['M3', 'NORMAL'], ['M3', 'KUPLAJ'], ['NORMAL', 'KUPLAJ']]) assert.ok(!overlap(bx.get(a), bx.get(b)), `${a} / ${b}`);
});

test('fix: Türkçe karakterli mod kimlikleri farklı pafta anahtarı alır; yalnız seçilen mod yenilenir', () => {
  assert.notEqual(pageKey('EM-GÜÇ'), pageKey('EM-GÖÇ'));
  assert.equal(pageKey('EM-G1'), 'EM-G1', 'güvenli kimlik değişmez');
  for (const k of [pageKey('EM-GÜÇ'), pageKey('x'.repeat(60)), pageKey('ç'.repeat(60))]) assert.ok(PAGE_MARK_RE.test(`pg:${k}`), k);
  assert.notEqual(pageKey('x'.repeat(60)), pageKey('x'.repeat(61)));
  assert.equal(pageKeyLegacy('EM-GÜÇ'), pageKeyLegacy('EM-GÖÇ'));
  const { doc } = setup();
  const net = buildingNet();
  net.modes = [{ id: 'EM-GÜÇ', name: 'Güç', sw: {} }, { id: 'EM-GÖÇ', name: 'Göç', sw: { 'Q:G1': 'open' } }];
  doc.net = net;
  assert.ok(generateViews({}, { apply: true }).ok);
  const ex = existingPages(doc);
  assert.equal(ex.size, 2);
  const nGoc = ex.get(pageKey('EM-GÖÇ')).length;
  const r = generateViews({ modes: ['EM-GÜÇ'] }, { apply: true });
  assert.ok(r.ok);
  assert.equal(existingPages(doc).get(pageKey('EM-GÖÇ')).length, nGoc, 'EM-GÖÇ paftası silinmedi');
  assert.equal(r.removed, ex.get(pageKey('EM-GÜÇ')).length);
});

test('fix: yinelenen devre numarası hata verir; yeni devre numarası benzersiz', () => {
  const B = buildWizardProject({ main: { name: 'ADP', circuits: [{ no: '1', kind: 'priz', P: 2 }, { no: '3', kind: 'priz', P: 2 }, { no: '3', kind: 'priz', P: 3 }] } });
  assert.ok(B.issues.some((i) => i.code === 'dupCircuit' && i.severity === 'error' && /ADP/.test(i.text)));
  const Bf = buildWizardProject({ ...WIZ_SAMPLE, feeders: [{ name: 'T1', circuits: [{ no: '2', P: 1 }, { no: '2', P: 1 }] }] });
  assert.ok(Bf.issues.some((i) => i.code === 'dupCircuit' && /T1/.test(i.text)));
  assert.ok(!buildWizardProject(WIZ_SAMPLE).issues.some((i) => i.code === 'dupCircuit'));
  setup();
  assert.throws(() => applyWizard({ main: { name: 'ADP', circuits: [{ no: '1', P: 1 }, { no: '1', P: 2 }] } }, { draw: false }), /devre numarası/);
  assert.equal(nextCircuitNo([{ no: '1' }, { no: '3' }]), '4');
  assert.equal(nextCircuitNo([]), '1');
  assert.equal(nextCircuitNo([{ no: 'A' }, { no: '1' }]), '2');
});

test('fix: AGBELGE seçicilik çiftleri projenin olduğu gibi hâlinden (BOYUTLANDIR kopyası değil)', () => {
  const project = buildingProject();
  // ADP-A/1: 10 kW 3F, elle In 16 A (Ib ≈ 16,9 A — BOYUTLANDIR artırırdı)
  const S = setup({ project });
  const res = computeProject(project.list, project.source);
  const row = res.get('ADP-A').rows.find((r) => String(r.no) === '1');
  assert.equal(row.InUsed, 16);
  const before = JSON.stringify(project.list);
  const B = currentDocBundle();
  assert.equal(JSON.stringify(project.list), before, 'proje değişmez');
  const line = B.selectivity.split('\r\n').find((l) => l.startsWith('"ADP-A";"ADP-A ana şalter') && /;"1 /.test(l));
  assert.ok(line, B.selectivity);
  assert.match(line, /;"1 B16 \(/, 'alt cihaz pano cetvelindeki In = 16 A');
  assert.ok(S.doc);
});

test('fix: append — mevcut kaynak / şebeke / proje ayarları korunur ve uyarılır', () => {
  const B = buildWizardProject({ ...WIZ_SAMPLE, source: { ...WIZ_SAMPLE.source, Sr: 630, SkQmin: 300, RX: 0.2 } });
  const target = { list: [], source: { SkQ: 500, Sr: 1000, uk: 6, Ur: 400 } };
  const net = { version: 1, system: 'TN-S', grid: { earthing: 'TN-S', params: { SkQmin: 200 } } };
  const m = mergeBuild(target, net, B, { mode: 'append' });
  assert.ok(m.ok);
  assert.equal(m.project.source.Sr, 1000, 'mevcut kaynak korunur');
  assert.ok(m.errors.some((t) => /Sr 1000/.test(t) && /Sr 630/.test(t)), m.errors.join(' | '));
  assert.equal(m.net.grid.params.SkQmin, 200, 'mevcut SkQmin korunur');
  assert.equal(m.net.grid.params.RX, 0.2, 'boş RX sihirbazdan');
  assert.ok(m.errors.some((t) => /SkQmin/.test(t)));
  // applyWizard append: vdRef / normProfile mevcut değer korunur
  const project = { list: [], source: { SkQ: 500, Sr: 1000, uk: 6, Ur: 400 }, ext: { loadflow: { vdRef: 'mv' }, dimension: { dim: { normProfile: 'IEC' } } } };
  setup({ project, net: null });
  const r = applyWizard({ ...WIZ_SAMPLE, backup: { on: false } }, { mode: 'append', draw: false, dim: false });
  assert.equal(project.ext.loadflow.vdRef, 'mv');
  assert.equal(project.ext.dimension.dim.normProfile, 'IEC');
  assert.equal(project.source.Sr, 1000);
  assert.ok(r.warnings.some((t) => /ΔU referansı/.test(t)) && r.warnings.some((t) => /Norm profili/.test(t)) && r.warnings.some((t) => /Sr 1000/.test(t)), r.warnings.join(' | '));
  // replace: ayarlar sihirbazdan yazılır
  const p2 = { list: [], source: {}, ext: { loadflow: { vdRef: 'mv' } } };
  setup({ project: p2, net: null });
  applyWizard({ ...WIZ_SAMPLE, backup: { on: false } }, { mode: 'replace', draw: false, dim: false });
  assert.equal(p2.ext.loadflow.vdRef, 'lv');
});

test('fix: kaynak türü grid olunca OG S"kQ taşınmaz', () => {
  const W = normalizeWizard(WIZ_SAMPLE);
  assert.equal(W.source.SkQmax, 500);
  const G = normalizeWizard(setSourceKind(W, 'grid'));
  assert.equal(G.source.kind, 'grid');
  assert.equal(G.source.SkQmax, null);
  assert.equal(G.source.SkQmin, null);
  assert.ok(buildWizardProject(G).issues.some((i) => i.code === 'noSkQ'));
  // geri dönüş: varsayılan OG değeri
  const T = normalizeWizard(setSourceKind(G, 'mvtrafo'));
  assert.equal(T.source.SkQmax, 500);
  // grid içinde girilen değer korunur; aynı türe yeniden seçim değiştirmez
  const G2 = normalizeWizard(setSourceKind(normalizeWizard(WIZ_SAMPLE), 'grid'));
  G2.source.SkQmax = 20;
  assert.equal(normalizeWizard(setSourceKind(G2, 'grid')).source.SkQmax, 20);
  // mvtrafo → trafo geçişi S"kQ'ya dokunmaz (trafo zaten sonsuz OG kabul eder)
  const W2 = normalizeWizard(WIZ_SAMPLE);
  assert.equal(normalizeWizard(setSourceKind(setSourceKind(W2, 'trafo'), 'mvtrafo')).source.SkQmax, 500);
});

test('fix: yerleşim modelden bağımsız: tek kaynaklı bina ağı değişmez (ek şerit yok)', () => {
  const M = buildNetModel({ project: buildingProject(), net: buildingNet() });
  const L = layoutNet(M);
  assert.equal(L.extra.size, 0);
});
