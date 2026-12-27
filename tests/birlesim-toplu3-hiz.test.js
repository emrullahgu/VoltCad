// Toplu birleştirme 3 incelemesi: saklanan etüt sonucu başka çizimde ya da girdi değişince kullanılmaz; ertelenen kural
// denetiminin eski hükmü işaretsiz görünmez (docs/features/perf.md "Büyük proje", docs/features/rules.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, h, El } from './_dom.js';
import { setHost, setSysvar, registry } from '../src/ext-api.js';
import { computeLoadFlow } from '../src/ext/loadflow.js';
import { computeHarmFlow } from '../src/ext/harmflow.js';
import { computeGridConn } from '../src/ext/gridconn.js';
import * as CAT from '../src/ext/catalog.js';
import { R, runCheck, cancelSchedule, summaryText, exportCsv, schedule } from '../src/ext/rules.js';
import '../src/ext/messages.js';
import { setOutLang } from '../src/i18n.js';
import { CadDocument } from '../src/document.js';
import { buildingProject, buildingNet } from './netmodel-fixtures.js';

installDom();
const saved = [];
function setup(ext = {}) {
  const doc = new CadDocument(); doc.net = buildingNet();
  const state = { project: { ...buildingProject(), ext } };
  setHost({ app: {}, editor: { run() {} }, renderer: { request() {} }, get doc() { return doc; }, get modelDoc() { return doc; }, h, $: () => null, toast() {}, fmt: (v, d = 2) => (+v).toFixed(d), project: () => state.project, saveProject() {}, saveBlob: (n, x) => saved.push(x) });
  return { doc, state };
}
const line = (x) => ({ type: 'LINE', layer: '0', startPoint: { x, y: 0 }, endPoint: { x: x + 10, y: 0 } });
const cableRec = (R20) => ({ id: 'deneme:nyy-4x4', kind: 'cable', name: 'Deneme NYY 4x4', manufacturer: 'Deneme', source: 'deneme', electrical: { S_mm2: 4, cores: 4, R20_ohm_km: R20 } });

test('yük akışı önbelleği: katalog kaydı değişince eski kablo direnciyle hesaplanmış sonuç kullanılmaz', () => {
  setup();
  const a = computeLoadFlow();
  assert.equal(computeLoadFlow(), a);
  CAT.S.loading = true; // kütüphaneye yazmadan
  try { assert.deepEqual(CAT.S.store.load('user', [cableRec(4.7)]).errors, []); } finally { CAT.S.loading = false; }
  const b = computeLoadFlow();
  assert.notEqual(b, a, 'katalog değişti');
  const { state } = setup({ catalog: { items: [] } });
  const c = computeLoadFlow();
  state.project.ext.catalog = { items: [cableRec(4.61)] };
  assert.notEqual(computeLoadFlow(), c, 'proje kataloğu değişti');
});

test('GES bağlantısı önbelleği: katalog kaydı değişince eski "uygun" kalmaz; çıktı dili ayrı sonuçtur', () => {
  const { doc, state } = setup();
  doc.net.sources.push({ id: 'PVX', kind: 'pv', name: 'GES', bus: 'ADP-A', role: 'normal', params: { Un: 400, Sr: 60, cos: 1 } });
  const rec = cableRec(0.5); for (const p of state.project.list) { if (p.feeder) p.feeder.cableCatalogId = rec.id; for (const c of p.circuits || []) c.cableCatalogId = rec.id; }
  const put = (r) => { CAT.S.loading = true; try { assert.deepEqual(CAT.S.store.load('user', [r]).errors, []); } finally { CAT.S.loading = false; } };
  const oku = () => { const g = computeGridConn({ settings: { pcc: 'P:ADP-A' } }), c = g.A.checks.find((x) => x.kind === 'voltageRise'); return { g, ok: c.ok, v: [...(g.A.buses.values?.() ?? g.A.buses)].find((x) => x.name === 'ADP-A').rise }; };
  put(rec); const a = oku(); assert.equal(a.ok, true); assert.equal(oku().g, a.g, 'girdi aynı: saklanan sonuç');
  put(cableRec(8)); const b = oku();
  assert.notEqual(b.g, a.g); assert.equal(b.ok, false); assert.ok(b.v > 8 * a.v, `${a.v} → ${b.v}`); // R20 16 kat: gerilim yükselmesi R ile orantılı (kaynağın payı sabit)
  try { setOutLang('en'); assert.notEqual(oku().g, b.g); } finally { setOutLang(null); }
});

test('yük akışı ve harmonik önbelleği: çıktı dili ve başka çizim nesnesi ayrı sonuçtur', () => {
  setup();
  const a = computeLoadFlow(), ha = computeHarmFlow();
  try { setOutLang('en'); assert.notEqual(computeLoadFlow(), a); assert.notEqual(computeHarmFlow(), ha); } finally { setOutLang(null); }
  const other = new CadDocument(); other.net = buildingNet();
  const h1 = computeHarmFlow();
  assert.equal(computeHarmFlow(), h1);
  assert.notEqual(computeHarmFlow({ doc: other }), h1, 'aynı cetvel ve ağ, başka çizim');
  const l1 = computeLoadFlow();
  setup(); // yükleme olayı olmadan başka belge
  assert.notEqual(computeLoadFlow(), l1);
});

test('harmonik ağ önbelleği: HARMONIK penceresindeki spektrum girdisi değişince yeniden hesaplanır', () => {
  const { state } = setup({ harmonics: { loads: [{ name: 'A', I1: 100 }] } });
  computeHarmFlow(); const a = computeHarmFlow();
  assert.equal(computeHarmFlow(), a);
  state.project.ext.harmonics = { ...structuredClone(state.project.ext.harmonics), loads: [{ name: 'A', I1: 250 }] };
  assert.notEqual(computeHarmFlow(), a);
  assert.notEqual(computeHarmFlow({ scan: false }), a);
});

test('ertelenen kural denetimi: değişiklikten sonra eski hüküm işaretli; yeniden denetim işareti kaldırır', () => {
  const { doc } = setup();
  const el = new El('div'); document.body.append(el);
  const tab = registry.tabs.find((x) => x.key === 'messages');
  try {
    runCheck({ quiet: true }); tab.render(el);
    assert.equal(R.stale, false); assert.equal(el.querySelector('[data-stale]'), null);
    const before = summaryText();
    R.stats = { ...R.stats, ms: 9000 }; // 15 sn ertelenir
    doc.commit('çizgi', [{ before: null, after: line(0) }]);
    assert.equal(R.stale, true);
    assert.ok(el.querySelector('[data-stale]'), 'palette görünür işaret');
    assert.match(summaryText(), /eski/); assert.ok(summaryText().includes(before));
    assert.doesNotMatch(el.textContent, /Açık bulgu yok\./, 'temiz hükmü verilmez');
    runCheck({ quiet: true });
    assert.equal(R.stale, false); assert.equal(el.querySelector('[data-stale]'), null); assert.equal(summaryText(), before);
    // canlı kip kapalıyken de: denetim hiç gelmeyecektir
    setSysvar('RULELIVE', 0);
    doc.commit('çizgi', [{ before: null, after: line(50) }]);
    assert.equal(R.stale, true); assert.ok(el.querySelector('[data-stale]'));
    runCheck({ quiet: true }); assert.equal(schedule(), false); assert.equal(R.stale, true, 'proje girdisi değişti (calcInputChanged)');
    doc.undo(); assert.equal(R.stale, true);
    exportCsv(); assert.equal(R.stale, false, 'CSV güncel denetimden yazılır');
    // yeni çizim: henüz denetlenmedi
    doc.load({ layers: [{ name: '0', colorIndex: 7 }], blocks: [], entities: [], header: {} }, 'b.dxf');
    assert.equal(R.stale, true); assert.match(el.textContent, /Henüz denetlenmedi/);
    assert.doesNotMatch(summaryText(), /^açık bulgu yok$/);
  } finally { cancelSchedule(); setSysvar('RULELIVE', 1); cancelSchedule(); }
});

test('başarısız yeniden denetim eski hükmü güncel göstermez', () => {
  const { doc } = setup();
  runCheck({ quiet: true });
  doc.commit('çizgi', [{ before: null, after: line(0) }]);
  const items = doc.items, err = console.error; console.error = () => {};
  try { Object.defineProperty(doc, 'items', { configurable: true, get() { throw new Error('bozuk'); } }); runCheck({ quiet: true }); } finally { console.error = err; Object.defineProperty(doc, 'items', { configurable: true, writable: true, value: items }); }
  assert.equal(R.stale, true); cancelSchedule();
});
