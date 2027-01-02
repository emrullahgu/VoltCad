// gem20c: yeni kullanıcının yolu — sembol öğesi sembol paletini açar, PLOT'ta seçilen ölçek geçerlidir, AYD gücü sembole yazılır, panonun boş içi de panodur.
import { test } from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { kur, yaz, dugme, bekle, h } from './_bosdeger.js';
import { cizim } from './_senaryo.js';
import { CadDocument } from '../src/document.js';
import { resolveCommand, fmt } from '../src/editor.js';
import { MENUS, RIBBON } from '../src/ui/menu/spec.js';
import { cmdOf } from '../src/ui/menu/model.js';
import { menuModel } from '../src/ext/menus.js';
import { plotDialog } from '../src/ext/plot.js';
import { cmdLayout } from '../src/ext/lightauto.js';
import * as EL from '../src/electrical.js';
import * as SY from '../src/symbols.js';
import { t, tOut, fmtNumOut } from '../src/i18n.js';

test('"sembol" yazan her menü ve şerit öğesi sembol paletini, Tasarım Merkezi kendi paletini açar', () => {
  const m = menuModel(), sym = [], dc = [];
  const add = (c, label, yer) => { const k = resolveCommand(c); if (/^(elektrik )?semboller/i.test(label)) sym.push([yer, k]); if (k === 'adcenter') dc.push([yer, label]); };
  m.each((c, it, path) => add(c, Array.isArray(it) ? it[1] : m.label(c), path.join(' > ')));
  for (const r of m.ribbon()) for (const p of r.panels) for (const i of p.items) add(i.cmd, i.label, `${r.id}/${p.id}`);
  assert.ok(sym.length >= 4, JSON.stringify(sym)); assert.ok(dc.length >= 3);
  for (const [yer, k] of sym) assert.equal(k, 'palet:symbols', yer);
  for (const [yer, l] of dc) assert.equal(l, 'Tasarım Merkezi', yer);
  const elec = MENUS.find((x) => x.id === 'elec').items.flatMap((x) => x.items || []).map(cmdOf);
  assert.ok(elec.includes('SEMBOLLER')); assert.ok(RIBBON.find((x) => x.id === 'elec').panels.some((p) => p.items.some((i) => cmdOf(i) === 'SEMBOLLER')));
});

test('PLOT: "Kâğıda sığdır" açıkken listeden seçilen ölçek geçerlidir; yazılmamış özel ölçek sığdırmayı kapatmaz', async () => {
  const doc = new CadDocument(); doc.addEntities('t', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 9000, y: 0 } }]);
  const ac = async () => { let s = null; const H = kur({ doc }); plotDialog(H, { mode: 'setup', onResult: (x) => { s = x; } }); await bekle();
    const f = H.form, sig = f.querySelectorAll('label').find((x) => /Kâğıda sığdır/.test(x.textContent)).querySelector('input'), olcek = f.querySelectorAll('select').find((x) => x.options.some((o) => o.value === 'custom'));
    return { f, sig, olcek, tamam: () => { dugme(f, /^Tamam$/).click(); return s; } }; };
  let w = await ac(); assert.equal(w.sig.checked, true);
  const o = w.olcek.options.find((x) => x.textContent === '1:50'); assert.ok(o);
  yaz(w.olcek, o.value); assert.equal(w.sig.checked, false); assert.match(w.f.textContent, /Ölçek 1:50/); assert.equal(w.tamam().scale, 50);
  w = await ac(); yaz(w.olcek, 'custom'); assert.equal(w.sig.checked, true);
  const oz = w.olcek.parentNode.querySelector('input'); yaz(oz, '1:75', 'input'); assert.equal(w.sig.checked, false); assert.equal(w.tamam().scale, 75);
  w = await ac(); yaz(w.sig, ''); w.sig.checked = true; w.sig.fire('change'); assert.equal(w.tamam().scale, 'fit', 'yeniden sığdırma seçilebilir');
});

/** src/main.js içindeki AYD penceresi (main.js tarayıcısız yüklenemez) */
function aydPencere(dep) {
  const src = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8').replace(/\r/g, ''), a = src.indexOf('app.lightDialog = '), b = src.indexOf('\n};\n', a);
  assert.ok(a > 0 && b > a); new Function(...Object.keys(dep), src.slice(a, b + 4))(...Object.values(dep)); return dep.app.lightDialog;
}
const AYD = ['textSpot', 'textBox', 'LUX_PRESETS', 'luxPresetIndex', 'lumenCalc', 'unitToMeter'];
async function ayd(P) {
  const doc = new CadDocument(); doc.units = 4;
  const H = kur({ doc }), mods = await Promise.all(['../src/calc.js', '../src/lighting.js', '../src/light/textspot.js'].map((f) => import(f))), dep = {};
  for (const k of AYD) { dep[k] = mods.map((m) => m[k]).find((x) => x !== undefined); }
  return { doc, H, dep, P };
}

test('AYD: girilen armatür gücü sembole yazılır, tek adımda geri alınır; güç boşsa yazılmaz', async () => {
  for (const [P, beklenen] of [[15, '15'], [null, null], [0, null]]) {
    const { doc, H, dep } = await ayd(P);
    for (const [k, v] of Object.entries(dep)) assert.ok(v !== undefined, k);
    const st = { room: 'Özel değer', H: 2.8, wp: 0.85, susp: 0, E: 100, phi: 1500, P, UF: 0.6, MF: 0.8, size: 0.6, sym: 'VC_ARMATUR_PANEL' };
    const ac = aydPencere({ app: H.app, openDlg: H.openDlg, doc, h, t, tOut, fmt, fmtNumOut, lightState: st, toast: H.toast, EXT: {}, boxMax: () => undefined, symText: (x) => x, localStorage: { setItem() {} }, renderLayers() {}, confirmDialog: async () => true, ...SY, ...EL, ...dep });
    ac([0, 0, 5000, 0, 5000, 4000, 0, 4000]); dugme(H.form, /yerleştir/).click(); await bekle();
    const L = doc.order.map((id) => doc.items.get(id).e).filter((e) => e.type === 'INSERT');
    assert.equal(L.length, 4, JSON.stringify(H.toasts)); for (const e of L) { assert.equal(EL.getAttr(e, 'GUC'), beklenen); assert.equal(EL.getAttr(e, 'DEVRE'), null); }
    doc.undo(); assert.equal(doc.items.size, 0);
  }
});

test('ARMYERLES: girilen armatür gücü sembole yazılır; örnek tipin gücü yazılmaz', () => {
  for (const [P, beklenen] of [[24, '24'], ['', null]]) {
    const R = cizim(); R.doc.units = 4;
    const ids = R.doc.addEntities('oda', [{ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [[0, 0], [6000, 0], [6000, 4000], [0, 4000]].map(([x, y]) => ({ x, y })) }]);
    const r = cmdLayout(R.ed, ids, { place: true, P, E: 300 }); assert.ok(r.placed > 0, JSON.stringify(r.rows.map((x) => x.err)));
    for (const e of R.all('INSERT')) assert.equal(EL.getAttr(e, 'GUC'), beklenen);
  }
});

test('pano sembolünün boş yarısına tıklamak da panoyu seçer; dışı ve kilitli katman seçmez', () => {
  const R = cizim(), { doc, ed } = R; SY.ensureSymbolBlock(doc, 'VC_TALI_PANO'); doc.addLayer('K');
  const [id] = doc.addEntities('p', [{ type: 'INSERT', layer: 'K', colorIndex: 256, name: 'VC_TALI_PANO', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 400, yScale: 400, zScale: 400, rotation: 0 }]);
  const bos = [120, 60]; assert.equal(ed.hitTest(...bos, ed.tol(10)), null, 'boş yarı çizgiye uzak');
  assert.equal(EL.panelAt(ed, bos), id); assert.equal(EL.panelAt(ed, [-120, -40]), id); assert.equal(EL.panelAt(ed, [400, 300]), null);
  doc.layers.get('K').locked = true; assert.equal(EL.panelAt(ed, bos), null);
});
