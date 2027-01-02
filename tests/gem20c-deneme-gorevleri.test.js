// Deneme görevlerinde (beta) yazan sayılar: 9 × 7 m'lik dairenin aydınlatması, üç devresi, pano cetveli; gerilim düşümü ve PV dizisi örneği.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { kur, yaz, dugme, bekle, h } from './_bosdeger.js';
import { cizim } from './_senaryo.js';
import * as EL from '../src/electrical.js';
import * as AC from '../src/autocircuit.js';
import * as SY from '../src/symbols.js';
import * as PN from '../src/panel.js';
import * as ED from '../src/editor.js';
import * as CA from '../src/calc.js';
import * as PV from '../src/pv/strings.js';
import { insXY } from '../src/ocs.js';
import { noteHeight } from '../src/schemsize.js';
import { lumenCalc } from '../src/lighting.js';
import * as i18n from '../src/i18n.js';

const near = (a, b, tol, ad) => assert.ok(Math.abs(a - b) <= tol, `${ad}: ${a} (beklenen ≈ ${b})`);
const AYD = { ring: [0, 0, 5000, 0, 5000, 4000, 0, 4000], toM: 0.001, H: 2.8, wp: 0.85, susp: 0, E: 100, phi: 1500, P: 15, UF: 0.6, MF: 0.8 };

test('görev 2: salonda 20 m², ihtiyaç 2,78, 2×2 düzeninde 4 armatür, ortalama 144 lx', () => {
  const r = lumenCalc(AYD);
  assert.equal(r.A, 20); near(r.Nreq, 2.78, 0.005, 'N'); assert.deepEqual([r.n, r.nx, r.ny], [4, 2, 2]); near(r.Eavg, 144, 0.01, 'Ē');
});

/** src/main.js DEVRE komutu (main.js tarayıcısız yüklenemez) */
function devreKomutu(dep) {
  const src = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8').replace(/\r/g, ''), a = src.indexOf('app.circuitAssign = '), b = src.indexOf('\n};\n', a);
  assert.ok(a > 0 && b > a); new Function(...Object.keys(dep), src.slice(a, b + 4))(...Object.values(dep)); return dep.app.circuitAssign;
}

test('görev 3 ve 4: DEVRE ile üç devre; denetim, güçler, ana şalter, faz dengesi', async () => {
  const R = cizim(), { doc, ed } = R; doc.units = 4;
  const pn = PN.newPanel(); pn.feeder.L = 10; assert.deepEqual([pn.name, pn.circuits.length, pn.supply, PN.SUPPLY.sayac.label], ['TP-1', 0, 'sayac', 'Sayaçtan (AG şebeke aboneliği)']);
  const project = { list: [pn], cur: 0, source: null, ext: {} }, H = kur({ doc, project });
  const koy = (name, pts, s = 400) => pts.map(([x, y]) => { SY.ensureSymbolBlock(doc, name); return doc.addEntities('s', [{ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: s, yScale: s, zScale: s, rotation: 0 }])[0]; });
  const panel = koy('VC_ARMATUR_PANEL', lumenCalc(AYD).points, 600); EL.writePower(doc, panel.map((id) => doc.items.get(id).e), 15);
  const isik = [...panel, ...koy('VC_SPOT', [[7000, 2000], [2000, 5500], [5000, 5500], [7500, 5500]])], [pano] = koy('VC_TALI_PANO', [[8500, 6700]]);
  const priz2 = koy('VC_PRIZ_TOPRAKLI', [[200, 1000], [200, 3000], [4800, 1000], [4800, 3000], [5200, 1000], [8800, 1000], [8800, 3000]]);
  const priz3 = [...koy('VC_PRIZ_TOPRAKLI', [[200, 5000], [200, 6500], [3800, 6500]]), ...koy('VC_PRIZ_ETANJ', [[5800, 6500]])];
  const panelByName = (n) => project.list.find((p) => p.name === n), sorular = [];
  ed.ask = async (_, soru) => { sorular.push(soru); return [8600, 6750]; }; // pano sembolünün boş yarısı
  const ata = devreKomutu({ ...EL, ...AC, app: R.app, editor: ed, doc, h, i18n, t: i18n.t, fmt: ED.fmt, toast: H.toast, openDlg: H.openDlg, unitToMeter: CA.unitToMeter, insXY, noteHeight,
    panelProject: project, panelData: pn, panelByName, savePanel() {}, symPower: {}, saveSymPower() {}, renderLayers() {}, newEntityId: ED.newId, noLoadSymbol: () => '' });
  for (const [no, ids, guc] of [['1', isik, { LED: 15, Spot: 10 }], ['2', priz2, { Topraklı: 300 }], ['3', priz3, { Topraklı: 300, Etanj: 300 }]]) {
    ed.sel.clear(); for (const id of ids) ed.sel.add(id); const bitti = ata(); await bekle();
    const et = H.form.querySelectorAll('label').filter((l) => /güç \[W\/adet\]/.test(l.textContent)), alan = (l) => l.parentNode.children[l.parentNode.children.indexOf(l) + 1];
    assert.equal(et.length, Object.keys(guc).length);
    for (const l of et) { const k = Object.keys(guc).find((x) => l.textContent.startsWith(x)); assert.ok(k, l.textContent); if (k === 'LED') assert.equal(alan(l).value, '15', 'AYD gücü hazır gelir'); yaz(alan(l), String(guc[k])); }
    dugme(H.form, /^Ata$/).click(); await bitti;
    assert.ok(pn.circuits.some((c) => String(c.no) === no), JSON.stringify(H.toasts));
  }
  assert.equal(sorular.length, 1, 'pano yeri yalnız ilk devrede sorulur'); assert.equal(EL.getAttr(doc.items.get(pano).e, 'PANO'), 'TP-1');
  const yazi = doc.order.map((id) => doc.items.get(id)?.e).filter((e) => e?._circuitLabel).map((e) => e.text); for (const n of [1, 2, 3]) assert.ok(yazi.some((x) => x.startsWith(`TP-1/${n}`)), yazi.join());
  const A = AC.auditInstallation(doc, project, { unitM: 0.001 });
  assert.equal(A.unassigned.count, 0); assert.equal(A.total, 0, JSON.stringify(A.badRows)); assert.equal(A.uncheckedRows.length, 4, JSON.stringify(A.uncheckedRows));
  assert.deepEqual(EL.syncPanel(pn, doc, 0.001).changes, []);
  assert.deepEqual(pn.circuits.map((c) => c.P), [0.1, 2.1, 1.2]);
  const faz = pn.circuits.map((c) => c.phase); assert.equal(new Set(faz).size, 3); PN.balancePhases(pn); assert.deepEqual(pn.circuits.map((c) => c.phase), faz);
  const r = PN.computePanel(pn);
  near(r.unbalance, 176.5, 0.05, 'dengesizlik'); near(r.rows.find((x) => String(x.no) === '2').I, 10.1, 0.05, 'I2'); assert.equal(r.main, 13);
  assert.equal(r.rows.find((x) => String(x.no) === '2').sel.level, 'yok'); assert.ok(!PN.panelStatus(pn, r).ok);
});

test('görev 5: 3 kW, 30 m, 230 V: 2,5 mm² %2,43, 4 mm² %1,52, önerilen 6 mm²', () => {
  const o = { phase: 1, U: 230, P: 3, cosphi: 1, L: 30, mat: 'Cu', parallel: 1 };
  near(CA.voltageDrop({ ...o, S: 2.5 }).pct, 2.43, 0.005, '2,5'); near(CA.voltageDrop({ ...o, S: 4 }).pct, 1.52, 0.005, '4'); assert.equal(CA.minSection(o, 1.5), 6);
});

test('görev 8: 550 Wp modül −10 °C\'de 54,7 V, Ns 5–19; Ns 21 1100 V sınırını aşar', () => {
  const list = JSON.parse(fs.readFileSync(new URL('../data/catalog/generic/pv-ornek.json', import.meta.url), 'utf8')), al = (id) => (list.items || list.products || list).find((x) => x.id === id).pv;
  const D = (ns) => PV.checkDesign({ id: 'x', module: al('gen-pv-mod-ornek-550'), inverter: al('gen-pv-inv-ornek-10k'), site: { Tmin: -10, TambMax: 40, G: 1000 }, config: { ns, np: 1, nInv: 1 } });
  const L = D(10).limits; near(L.vocTmin, 54.7, 0.05, 'Voc'); assert.deepEqual([L.nMin, L.nMax], [5, 19]);
  assert.equal(D(21).ok, false); assert.match(PV.designVerdict(D(21)).text ?? PV.designVerdict(D(21)), /UYGUN DEĞİL/);
});
