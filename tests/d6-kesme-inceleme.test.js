// d6-kesme incelemesi: kendi kaydı olan cihazla motor kalkışı, birimi yanlış ya da boş pano alanı ve Icn'i kullanan öbür görünümler.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newPanel, computeProject, rowIssues, rowStatus } from '../src/panel.js';
import { setDeviceCatalog } from '../src/selectivity.js';
import { newTccDevice } from '../src/tcc/devices.js';
import { icnStatus } from '../src/rules/panel-level.js';
import { rowFindings } from '../src/rules/report.js';
import { withOutLang, addCatalog } from '../src/i18n.js';
import { shortCircuitCalc } from '../src/agent/tools/elec-sc.js';
import { assessDg } from '../src/net/dergen.js';
import { plantModel } from './gridconn-fixtures.js';
import { FIELD_CALCS, PANEL_CALCS } from '../src/revimpact.js';

const row = (o) => ({ no: '1', desc: 'D', kind: 'diger', phase: '3F', P: 5, cos: 0.9, L: 20, cable: 'NYY 4x16', S: 16, curve: 'B', In: 16, ...o });
const pano = (o, ...circuits) => Object.assign(newPanel(), { name: 'ADP', Icn: 25, mainIn: 63, mainKind: 'MCB', circuits, feeder: { cable: 'NYY 4x120', L: 10, S: 120, mat: 'Cu' } }, o);
const recs = { b16: { id: 'b16', kind: 'MCB', electrical: { In: [16, 20], Icn_kA: 6 }, trip: { kind: 'MCB', params: { curve: 'B' } } } };
const bound = (fn) => { const off = setDeviceCatalog((id) => recs[id] || null); try { return fn(); } finally { off(); } };
const motor = (o) => row({ kind: 'motor', P: 5.5, eta: 0.85, cos: 0.85, kst: 7, In: 20, ...o });
const first = (p) => { const r = computeProject([p]).get('ADP'); return { r, x: r.rows[0], text: rowIssues(p, r.rows[0]).map((i) => i.text).join('\n') }; };

test('motor kalkışı: katalog kaydı MCB ise öneri "D eğrisi", kompakt şalter ayarı (Ii) değil', () => bound(() => {
  // Elle: Ist = 7 · 10,99 = 77 A; B20 → 3 · 20 = 60 A < 1,2 · 77 = 92 A
  const { x, text } = first(pano({ Ze: 0.2 }, motor({ catalogId: 'b16' })));
  assert.equal(x.motor.ok, false); assert.match(text, /B20 ani açmama sınırı 60 A.*D eğrisi/); assert.doesNotMatch(text, /Ii ayarını/);
}));

test('motor kalkışı: cihaz kaydında eğri yoksa "uygun değil" değil "kontrol edilemedi" (KAK otomatik kesmeyi sağlasa da)', () => {
  const p = pano({ Ze: 0.2 }, motor({ curve: 'D', rcd: true, rcdIdn: 30, tcc: newTccDevice('FUSE', { In: 20 }) }));
  const { x, text } = first(p);
  assert.equal(x.loop.viaRcd, true); assert.equal(x.motor.ok, null); near(x.motor.Ist, 76.9);
  assert.equal(rowStatus(p, x), 'unchecked'); assert.match(text, /Motor kalkışı kontrol edilemedi: cihaz kaydında geçerli açma eğrisi yok/); assert.doesNotMatch(text, /sınırı 0 A/);
});
const near = (a, b, e = 0.1) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);

test('kesme kapasitesi: pano Icn alanı A olarak yazılmışsa bir devrenin kaydı onu "uygun" yapmaz', () => bound(() => {
  // Elle: Ik3 5 kA; pano 10000 (A yazılmış) → birim hatası; devre 1 kaydı 6 kA ≥ 5, ama kaydı olmayan devre 2'nin Icn'i bilinmiyor
  const p = pano({ Ze: 0.2, Ik3: 5, Icn: 10000 }, row({ catalogId: 'b16' }), row({ no: '2' }));
  assert.deepEqual([icnStatus(p, first(p).r).ok, icnStatus(p, first(p).r).why], [null, 'unit']);
  // kayıttaki 6 kA < 8 kA ise sonuç kesindir
  p.Ik3 = 8; assert.equal(icnStatus(p, first(p).r).ok, false);
}));

test('kesme kapasitesi: anma akımı henüz bulunamayan devrenin (cos φ boş, In oto) kaydı da sayılır', () => bound(() => {
  const p = pano({ Ze: 0.2, Ik3: 8, Icn: 10 }, row({ catalogId: 'b16', In: 0, cos: '' }));
  const { r } = first(p); assert.ok(!r.rows[0].InUsed); assert.equal(icnStatus(p, r).ok, false);
  p.circuits[0].catalogId = 'yok'; assert.equal(first(p).x.recIssue?.state, 'missing');
}));

test('kesme kapasitesi: asistanın kısa devre aracı ve GESBAGLANTI, PANO ile aynı değeri karşılaştırır', () => bound(() => {
  // Elle: devrenin kaydı 6 kA; Ik3 8 kA > 6 kA (pano alanı 25 kA)
  const p = pano({ Ze: 0.2, Ik3: 8, Icn: 25 }, row({ catalogId: 'b16' }));
  const n = shortCircuitCalc({ list: [p], source: null }, {}).nodes.find((x) => x.node === 'ADP');
  assert.equal(n.Icn_kA, 6); assert.equal(n.icn_ok, false);
  const { project, M } = plantModel(), ges = project.list.find((x) => x.name === 'GES-P');
  ges.Icn = 100; ges.circuits = [row({ catalogId: 'b16' })];
  const get = () => assessDg({ M, panelRes: computeProject(project.list, project.source) }).sc.buses.find((x) => x.panel === 'GES-P');
  const g = get(); recs.b16.electrical.Icn_kA = (g.Ik3a + g.Ik3b) / 2 / 1000; // sınırda: üretimsiz uygun, üretimle değil
  try { const b = get(); assert.equal(b.Icn, recs.b16.electrical.Icn_kA); assert.equal(b.okBefore, true); assert.equal(b.okAfter, false); } finally { recs.b16.electrical.Icn_kA = 6; }
}));

test('hesap raporu: K eğrisinin katı belge diliyle yazılır (14,4), cihaz adı da belge dilindedir', async () => {
  const { electricalReport } = await import('../src/elreport.js'), { PdfDoc } = await import('../src/pdfdoc.js');
  const said = [];
  class Doc extends PdfDoc { constructor(...a) { super(...a); return new Proxy(this, { get: (d, k) => { const v = d[k]; return typeof v !== 'function' ? v : (...q) => { said.push(...q.flat().filter((x) => typeof x === 'string')); return v.apply(d, q); }; } }); } }
  await electricalReport([pano({ Ze: 0.2 }, row({ curve: 'K' }))], { project: 'P' }, null, { Doc });
  assert.match(said.join('\n'), /Ia = 14,4 · 16 = 230 A/);
  // Elle: TM 20 A, Ii = 3 · 20 = 60 A → 0,8 · 60 = 48 A < 92 A
  const d = newTccDevice('TM-60947', { In: 20, settings: { Ir: 1, Ii: 3 } }); d.parametric.assumedIi = [3, 3];
  const p = pano({ Ze: 0.2 }, motor({ tcc: d }));
  addCatalog('en', { '(kabul)': '(assumed)' });
  const s = withOutLang('en', () => rowFindings(p, first(p).x).map((x) => x.message).join('\n'));
  assert.match(s, /48 A/); assert.doesNotMatch(s, /\(kabul\)/);
});

test('revizyon etkisi: katalog kaydı ya da TCC eğrisi değişen devrede otomatik kesme, motor ve kısa devre yeniden yapılır', () => {
  for (const k of ['catalogId', 'tcc']) for (const c of ['loop', 'motor', 'sel', 'sc']) assert.ok(FIELD_CALCS[k]?.includes(c), `${k} ${c}`);
  for (const c of ['sel', 'sc']) assert.ok(PANEL_CALCS.mainCatalogId?.includes(c), c);
});
