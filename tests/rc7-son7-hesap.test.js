// rc.7 son deneme (pano, hesap, genel): "Tüm kesitler yeterli", olanaksız cos φ, boş pano, sonuç rengi ve küçük düzeltmeler
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setup, openDialog, openTab, change } from './_diyalog.js';
import { getHost } from '../src/ext-api.js';
import { newPanel, exampleCircuits, computeProject, panelEntities, panelCsv } from '../src/panel.js';
import { projectBoq } from '../src/boq.js';
import { costQuantities } from '../src/boqcost.js';
import { readCatalogFile, mapRows } from '../src/catalog-import.js';
import { openCable, thermState } from '../src/ext/thermeq.js';
import { boxMax } from '../src/ui/numinput.js';
import { panelDialog } from '../src/ui/panel-ui.js';

const boyut = async (pn, src = null) => {
  const H = setup([pn]); H.project().source = src; const said = [], f = await openDialog(H, panelDialog); H.toast = (m) => said.push(m);
  f.querySelectorAll('button').find((b) => b.textContent === 'Kesitleri boyutlandır').click(); return said.join(' ');
};
test('Kesitleri boyutlandır: Σ%e, otomatik kesme ya da pano koşulu sağlanmıyorsa "Tüm kesitler yeterli" demez', async () => {
  const c = { ...exampleCircuits()[1], P: 1, L: 10, S: 2.5 }, mk = (f, o = {}) => ({ ...newPanel(), supply: 'trafo', Ze: 0.2, Ik3: 5, ...o, feeder: { ...newPanel().feeder, ...f }, circuits: [{ ...c }] });
  for (const p of [mk({ L: '' }), mk({ L: 5 }, { limitTotal: 0.1 }), mk({ L: 5 }, { Ze: '' }), mk({ L: 5 }, { Icn: 3 })]) { const s = await boyut(p); assert.match(s, /Kesit değiştirilmedi/); assert.doesNotMatch(s, /Tüm kesitler/); }
  assert.match(await boyut(mk({ L: 5 })), /Tüm kesitler yeterli/);
});

test('olanaksız cos φ: akım küçülmez, ortalama yazılmaz, ileti "girilmedi" demez; pencere, cetvel ve CSV aynı', async () => {
  const mk = (cos) => ({ ...newPanel(), name: 'TP', supply: 'trafo', Ze: 0.2, Ik3: 5, feeder: { ...newPanel().feeder, L: 5 }, circuits: exampleCircuits().slice(0, 3).map((c, i) => (i === 2 ? { ...c, cos } : c)) });
  const bir = computeProject([mk(1)]).get('TP'), kotu = computeProject([mk(14)]).get('TP');
  assert.equal(kotu.It, bir.It); assert.ok(kotu.cos <= 1); assert.notEqual(kotu.feedAmp.okIz, true);
  const p = mk(14), f = await openDialog(setup([p]), panelDialog), s = f.querySelector('.result').textContent;
  assert.match(s, /cos φ\(ort\) \?/); assert.match(s, /Talep akımı ≥ /); assert.match(s, /cos φ 0 ile 1 arasında/); assert.doesNotMatch(s, /girilmedi: cos φ/);
  const E = panelEntities(getHost().modelDoc, p, [0, 0], 2.5, [p], null).entities.map((e) => e.text || '').join('\n'); assert.match(E, /cos φ \(ort\.\): \?/); assert.match(E, /Talep akımı: ≥ /);
  assert.match(panelCsv(p, [p]), /Talep akımı \(A\)"?;"?≥ /);
});

test('METRAJ ve MALIYET: hiç dokunulmamış boş pano sayılmaz ve söylenir; adı ya da alanı değişen pano sayılır', () => {
  const q = (p) => [projectBoq([p]).rows.length, costQuantities([p]).rows.length ?? Object.keys(costQuantities([p]).rows).length];
  assert.deepEqual(q(newPanel()), [0, 0]); assert.ok(projectBoq([newPanel()]).notes.some((n) => /boş pano \(TP-1\)/.test(n))); assert.ok(costQuantities([newPanel()]).notes.some((n) => /boş pano \(TP-1\)/.test(n)));
  for (const x of [{ name: 'ADP' }, { mainIn: 40 }, { circuits: exampleCircuits() }]) assert.ok(q({ ...newPanel(), ...x }).every((n) => n > 0), JSON.stringify(x));
});

test('sonuç rengi her pencerede: "ok" / "bad" / "warn" sınıfı kapsayıcıya bağlı değildir; OGKABLO aşımı sözle yazar', async () => {
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  for (const [k, v] of [['ok', 'ok'], ['bad', 'danger'], ['warn', 'warn']]) assert.match(css, new RegExp(`:where\\(\\.${k}\\) \\{ color: var\\(--${v}\\)`));
  const ac = async (I) => { const H = setup([]); H.project().ext = {}; thermState().studies[0].Iload = I; return (await openDialog(H, openCable)).textContent; };
  assert.match(await ac(700), /700 A > [\d.]+ A — UYGUN DEĞİL/); assert.match(await ac(100), /100 A ≤ [\d.]+ A — UYGUN/);
});

test('KATALOG CSV: ondalığı virgül olan dosyada In = 1.600 binliktir; 0.030 ondalık kalır', () => {
  const F = readCatalogFile('k.csv', 'marka;parca no;tur;In [A];kutup;Icu [kA]\nT;AC1600;acb;1.600;3;50\nT;AC2;acb;1.600/2.500;3;50\nT;AC800;acb;800;3;50\nT;K;acb;0.500;3;50'), R = mapRows(F.rows, { delimiter: F.delimiter }).records;
  assert.deepEqual(R.map((r) => r.electrical.In), [[1600], [1600, 2500], [800], [0.5]]);
});

test('sayı kutuları: güzergâh payı ve yük yüzdeleri 1.600 binliğini dışlar', () => { for (const k of ['extra', 'minLoad', 'maxLoad']) assert.ok(boxMax(k) > 0 && boxMax(k) < 1600, k); });

test('TALEP: aralık dışı değerle hesap yapılmaz, eski değer kalır ve söylenir', async () => {
  await import('../src/ext/demand.js'); const p = { ...newPanel(), circuits: exampleCircuits() }, H = setup([p]); H.project().ext = {};
  const said = []; H.toast = (m) => said.push(String(m)); const el = await openTab('demand');
  const kutu = el.querySelector('[data-k="buildingFactor"]'); await change(kutu, '5'); assert.equal(kutu.value, '1'); assert.match(said.join(), /"5" kabul edilmedi/); assert.notEqual(H.project().ext.demand?.buildingFactor, 5);
});
