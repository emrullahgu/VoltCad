// Ağ etüdü sekmeleri ve canlı denetim büyük projede: önbellek, satır sayısı, yüklemede bırakma (docs/features/perf.md "Büyük proje")
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, h, El } from './_dom.js';
import { setHost, harmFlowResult, getHarmonics } from '../src/ext-api.js';
import { computeLoadFlow } from '../src/ext/loadflow.js';
import { computeHarmFlow } from '../src/ext/harmflow.js';
import { lazyRows, releaseOnLoad } from '../src/ui/studytab.js';
import { liveDelay } from '../src/ext/rules.js';
import { CadDocument } from '../src/document.js';
import { buildingProject, buildingNet } from './netmodel-fixtures.js';

installDom();
const wait = (ms) => new Promise((k) => setTimeout(k, ms));
function setup(ext = {}) {
  const doc = new CadDocument(); doc.net = buildingNet();
  const state = { project: { ...buildingProject(), ext } };
  setHost({ app: {}, editor: { run() {} }, renderer: { request() {} }, get doc() { return doc; }, get modelDoc() { return doc; }, h, $: () => null, toast() {}, fmt: (v, d = 2) => (+v).toFixed(d), project: () => state.project, saveProject() {} });
  return { doc, state };
}

test('yük akışı: etkin mod ile işletme modları dönüşümlü sorulunca yeniden çözülmez; değişiklik geçersiz kılar', () => {
  const { doc, state } = setup();
  const a = computeLoadFlow(), b = computeLoadFlow({ settings: { Uop: 95 } });
  assert.notEqual(a, b); assert.notEqual(a.L.S.totals, undefined, 'sonuç var');
  assert.equal(computeLoadFlow(), a); assert.equal(computeLoadFlow({ settings: { Uop: 95 } }), b); assert.equal(computeLoadFlow(), a);
  state.project.list[0].circuits.push({ no: '99', desc: 'Ek', P: 5, phase: '3F', S: 4, L: 10, cable: 'NYY 4x4', In: 25 });
  const c = computeLoadFlow(); assert.notEqual(c, a, 'cetvel değişti'); assert.equal(computeLoadFlow(), c);
  doc.load({ layers: [{ name: '0', colorIndex: 7 }], blocks: [], entities: [], header: {} }, 'b.dxf');
  doc.net = buildingNet();
  assert.notEqual(computeLoadFlow(), c, 'başka çizim: aynı cetvelle de yeniden hesaplanır');
});

test('harmonik ağ: taramasız istek hazır tam sonucu kullanır; profiller tarama ile aynıdır', () => {
  setup({ harmflow: { byKind: { priz: '6p' } } });
  const lone = structuredClone(getHarmonics().filter((p) => p.source === 'harmflow')); // önce taramasız
  assert.ok(lone.length > 0);
  const full = computeHarmFlow(); assert.ok(full.S.scan, 'tam sonuçta tarama var');
  assert.deepEqual(structuredClone(getHarmonics().filter((p) => p.source === 'harmflow')), lone);
  assert.equal(harmFlowResult(), full.S); assert.equal(computeHarmFlow(), full, 'taramasız istek tam sonucu silmez');
  setup({ harmflow: { byKind: { priz: '12p' } } });
  const f2 = computeHarmFlow(); assert.equal(computeHarmFlow({ scan: false }), f2);
});

test('lazyRows: ilk parça kurulur, kalan sayısı yazılır, düğme ve kaydırma hepsini sırayla ekler', () => {
  let made = 0; const items = Array.from({ length: 1050 }, (_, i) => i);
  const L = lazyRows(h, items, (i) => { made++; return i % 2 ? [h('tr', { 'data-i': i }), h('tr', { 'data-alt': i })] : h('tr', { 'data-i': i }); });
  assert.equal(made, 200); assert.equal(L.body.querySelector('[data-more]').getAttribute('data-more'), '850'); assert.match(L.body.textContent, /850/);
  L.body.querySelector('button').click(); assert.equal(made, 400);
  const e = { currentTarget: { scrollTop: 0, clientHeight: 300, scrollHeight: 9000 } };
  L.scroll(e); assert.equal(made, 400, 'üstteyken eklenmez');
  e.currentTarget.scrollTop = 8600; for (let k = 0; k < 9; k++) L.scroll(e);
  assert.equal(made, 1050); assert.equal(L.body.querySelector('[data-more]'), null);
  assert.deepEqual(L.body.querySelectorAll('[data-i]').map((x) => +x.getAttribute('data-i')), items); assert.equal(L.body.children.length, 1575);
  assert.equal(lazyRows(h, [1, 2], () => h('tr')).body.children.length, 2);
});

test('releaseOnLoad: yüklemede önbellek ve tablo bırakılır; etüt yeni projeye kendiliğinden eklenmez', async () => {
  const { doc, state } = setup({}); const el = new El('div'); document.body.append(el);
  let cleared = 0, drawn = 0; const fill = () => el.append(h('table', {}, 'eski sonuç'));
  releaseOnLoad({ key: 'deneme', panel: () => el, clear: () => { cleared++; }, render: (x) => { drawn++; x.append('yeni sonuç'); } });
  const load = async () => { doc.load({ layers: [], blocks: [], entities: [], header: {} }, 'x'); await wait(80); };
  fill(); el.className = 'hidden'; await load(); assert.equal(cleared, 1); assert.equal(el.textContent, ''); assert.equal(drawn, 0);
  el.className = ''; fill(); await load(); assert.doesNotMatch(el.textContent, /eski/); assert.equal(drawn, 0); assert.equal(state.project.ext.deneme, undefined);
  el.querySelector('button').click(); assert.equal(drawn, 1);
  state.project.ext.deneme = {}; el.replaceChildren(); fill(); await load(); assert.equal(drawn, 2); assert.equal(el.textContent, 'yeni sonuç');
});

test('canlı denetim: uzun süren denetim sık yinelenmez', () => {
  assert.equal(liveDelay(undefined), 600); assert.equal(liveDelay(40), 600); assert.equal(liveDelay(300), 600);
  assert.equal(liveDelay(1500), 6000); assert.equal(liveDelay(9000), 15000);
});
