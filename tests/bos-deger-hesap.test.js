// Boş bırakılan sayı alanı 0 değildir: kayıplar, motor kalkışı, bölge yayılımı, GES, ışık sahneleri (sahte DOM, gerçek pencere kodu)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kur, yaz, bekle } from './_bosdeger.js';
import { registry } from '../src/ext-api.js';
import { newPanel, exampleCircuits } from '../src/panel.js';
import '../src/ext/losses.js';
import '../src/ext/atex.js';
import '../src/ext/pvlayout.js';
import { stateOf, renderTab } from '../src/ext/scenes.js';
import { CadDocument } from '../src/document.js';
import '../src/ext/motorstart.js';

const pano = () => { const p = newPanel(); p.name = 'P1'; p.circuits = exampleCircuits(); return p; };
const uyari = (H, re) => assert.ok(H.toasts.some(([m, e]) => e && re.test(m)), JSON.stringify(H.toasts));

test('KAYIPRAPOR: yük profilinde boş saat / oran 0 olmaz', async () => {
  const project = { list: [pano()], cur: 0, source: null, ext: { losses: { mode: 'profile' } } }, H = kur({ project });
  registry.actions.lossreport(H.editor); await bekle();
  const td = () => H.form.querySelectorAll('td').map((x) => x.children[0]).filter((x) => x?.tagName === 'INPUT' && x.getAttribute('min') === '0');
  yaz(td()[0], ''); yaz(td()[1], '');
  const p = project.ext.losses.profile;
  assert.deepEqual([p[0].h, p[0].f], [3000, 1]); assert.equal(td()[0].value, '3000'); uyari(H, /değer girin/);
  yaz(td()[1], '0'); assert.equal(p[0].f, 0);
});

test('EXBOLGE: boş yayılım mesafesi 0 m olmaz; tahmin kaydı korunur', async () => {
  const project = { list: [], ext: { atex: { sources: [{ id: 'S1', kind: 'area', pts: [[0, 0], [9, 0], [9, 9]], zones: [{ zone: '2', r_m: 1.5, est: { verified: false } }] }] } } }, H = kur({ project });
  registry.actions.atex_zone(H.editor, {}); await bekle();
  const r = () => H.form.querySelectorAll('input').find((x) => x.getAttribute('data-ex') === 'S1-r0'), z = () => project.ext.atex.sources[0].zones[0];
  yaz(r(), ''); assert.equal(z().r_m, 1.5); assert.ok(z().est); assert.equal(String(r().value), '1.5');
  yaz(r(), '0'); assert.equal(z().r_m, 0);
});

test('GUNES: boş enlem 0° sayılmaz', async () => {
  const project = { list: [], ext: {} }, H = kur({ project });
  registry.actions.pvsun(H.editor, H.app); await bekle();
  const k = (n) => H.form.querySelectorAll('input').find((x) => x.getAttribute('data-k') === n);
  const once = H.form.textContent; assert.match(once, /Yükselti/);
  yaz(k('lat'), '', 'input');
  assert.doesNotMatch(H.form.textContent, /Yükselti/); assert.match(H.form.textContent, /değer girin/);
  yaz(k('lat'), '0', 'input'); assert.match(H.form.textContent, /Yükselti/);
});

test('MOTORKALKIS: sıralı kalkışta boş zaman 0 s olmaz', async () => {
  const project = { list: [pano()], cur: 0, source: null, ext: {} }, H = kur({ project });
  const el = H.h('div'); document.body.append(el);
  const tab = registry.tabs.find((x) => x.key === 'motorstart'); tab.render(el);
  const st = Object.values(project.ext).find((x) => x?.sequence); st.sequence.steps.push({ t: 5, motors: [] }); tab.render(el);
  const t = () => el.querySelectorAll('input').find((x) => x.getAttribute('style') === 'width:52px' && x.value === '5');
  yaz(t(), ''); assert.equal(st.sequence.steps[0].t, 5); uyari(H, /değer girin/);
  yaz(t(), '0'); assert.equal(st.sequence.steps[0].t, 0);
});

test('GESYERLES: silinen kablo payı 0 olmaz; 0 yazılabilir', async () => {
  const doc = new CadDocument(), project = { list: [], ext: {} }, H = kur({ project, doc });
  const [id] = doc.addEntities('t', [{ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [[0, 0], [30000, 0], [30000, 20000], [0, 20000]].map(([x, y]) => ({ x, y, bulge: 0 })) }]);
  H.editor.sel.add(id); registry.actions.pvlayout(H.editor, H.app); await bekle();
  const a = H.form.querySelectorAll('input').find((x) => x.getAttribute('data-k') === 'slack'), L = project.ext.pvlayout.layouts[0], once = L.cab.slack;
  assert.ok(once > 0);
  yaz(a, '', 'input'); assert.equal(L.cab.slack, once); a.fire('change'); assert.equal(+a.value, +(once * 100).toFixed(2)); uyari(H, /değer girin/);
  yaz(a, '0', 'input'); assert.equal(L.cab.slack, 0);
});
test('DALI: boş akım rezervi 0 olmaz; sahne seviyesi silinirken sahne kararmaz', () => {
  const doc = new CadDocument(), H = kur({ doc }), el = H.h('div'); document.body.append(el);
  const st = stateOf(doc);
  st.studies.push({ id: 'C1', name: 'x', groups: [{ id: 'g1', name: 'G', src: 'manual', n: 1, uids: [] }], scenes: [{ id: 's1', name: 'S', levels: { g1: 0.6 } }], activeScene: 's1', lums: [], ring: [], params: {}, issues: [] });
  st.active = 'C1'; renderTab(el);
  const sev = el.querySelectorAll('input').find((x) => x.getAttribute('type') === 'number' && x.value === '60');
  if (sev) { const S = stateOf(doc).studies[0].scenes[0]; yaz(sev, '', 'input'); assert.equal(S.levels.g1, 0.6); sev.fire('change'); assert.equal(sev.value, '60'); yaz(sev, '0', 'input'); assert.equal(S.levels.g1, 0); }
  const rez = () => el.querySelectorAll('input').find((x) => x.getAttribute('max') === '90'), D = () => stateOf(doc).dali;
  const once = D().reservePct; assert.ok(once > 0, String(once));
  yaz(rez(), ''); assert.equal(D().reservePct, once); yaz(rez(), '0'); assert.equal(D().reservePct, 0);
  assert.ok(sev, 'seviye alanı bulunamadı');
});
