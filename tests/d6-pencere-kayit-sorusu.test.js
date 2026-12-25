// Yalnız bir pencere açmak kayıt sorusu doğurmaz: UGR tablosu ve ikinci panonun yerleşim pencereleri
import test from 'node:test';
import assert from 'node:assert/strict';
import * as API from '../src/ext-api.js';
import { projectSig } from '../src/tabs/projects.js';
import { newPanel } from '../src/panel.js';
import { addFile } from '../src/light/phfile.js';
import { ldtText, C24, G19 } from './photometry-fixtures.js';
import { setup, openDialog, change } from './_diyalog.js';

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const run = async (H, k) => { await openDialog(H, () => { API.registry.actions[k](H.editor, H.app); }); await sleep(300); };
const pano = (name) => ({ ...newPanel(), name });

test('UGR tablosu: fotometri tipi olan projede yalnız açmak değişiklik değildir, tip ya da sınır seçmek değişikliktir', async () => {
  await import('../src/ext/ugr.js');
  const H = setup([pano('P1')]), lib = { params: {}, runs: [], calc: {}, types: [] };
  lib.types.push({ id: 'A', hash: addFile(lib, 'a.ldt', ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map((g) => (g <= 90 ? 300 * Math.cos((g * Math.PI) / 180) + 50 : 0))], flux: 4000 })), phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0.6, emitW: 0.6 });
  H.project().ext = { photometry: lib };
  const once = projectSig(H.project());
  H.saveProject = () => API.projectSaved();
  await run(H, 'ugrtable');
  assert.match(H.open.textContent, /1000 lm/, 'tablo kuruldu');
  assert.equal(projectSig(H.project()), once);
  await change(H.open.querySelectorAll('input').at(-1), '3000');
  assert.notEqual(projectSig(H.project()), once);
});

for (const [k, key] of [['cabinet', 'cabinet'], ['cabviews', 'cabviews'], ['cabcheck', 'cabinet'], ['cabnc', 'cabviews']]) {
  test(`${k}: birinci panonun ayarı varken ikinci pano yalnız açılınca değişiklik sayılmaz, ayarı değişince sayılır`, async () => {
    for (const m of ['cabinet', 'cabviews', 'cabcheck']) await import(`../src/ext/${m}.js`);
    const H = setup([pano('E1')]);
    H.saveProject = () => API.projectSaved();
    await run(H, k);
    const st = H.project().ext[key];
    if (key === 'cabinet') st.panels.E1.mode = 'manual'; else { st.view.angle = 3; await sleep(1050); (st.panels.E1 ||= { holes: [], cuts: [] }).holes.push({ face: 'top', x: 1, y: 1, d: 20 }); }
    // dosyadan açılmış gibi: nesneler yeniden kurulur
    const H2 = setup([JSON.parse(JSON.stringify(H.project().list[0])), pano('E2')]);
    H2.project().ext = JSON.parse(JSON.stringify(H.project().ext));
    H2.project().cur = 1; H2.saveProject = () => API.projectSaved();
    const once = projectSig(H2.project());
    await run(H2, k);
    const sel = H2.open.querySelectorAll('select').find((s) => s.getAttribute('data-k') === 'panel');
    await change(sel, 'E2'); await sleep(300);
    assert.equal(projectSig(H2.project()), once);
    const p = H2.project().ext[key].panels.E2;
    if (p) { (p.holes ? p.holes : (p.extra ||= [])).push({ name: 'x', modules: 2, qty: 1 }); assert.notEqual(projectSig(H2.project()), once); }
    else assert.equal(k, 'cabviews');
  });
}

test('iki pano da başlangıçtayken: yerleşim, sanal kablolama, ısıl hesap ve bara durumunu açmak değişiklik değildir', async () => {
  const { cabinetOf } = await import('../src/ext/cabinet.js'), { stateOf } = await import('../src/ext/vwire.js');
  const { thermalState } = await import('../src/ext/thermal.js'), { busbarState } = await import('../src/ext/busbar.js');
  for (const [of, set] of [[cabinetOf, { mode: 'manual' }], [stateOf, { enabled: false }], [(p) => thermalState(p.name).st, { src: 'manual' }], [(p) => busbarState(p.name, true), { span: 777 }]]) {
    const H = setup([pano('F1'), pano('F2')]), once = projectSig(H.project()), [a, b] = H.project().list;
    of(a); await sleep(1050); of(b);
    assert.equal(projectSig(H.project()), once);
    Object.assign(of(a), set);
    assert.notEqual(projectSig(H.project()), once);
  }
});
