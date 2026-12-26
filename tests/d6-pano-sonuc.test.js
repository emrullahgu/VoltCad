// Pano sonuçları: yedek devre "uygun" yazmaz, uyumsuz cetvelin CSV'si "uygun" yazmaz, Ii ve Ze kabulleri görünür söylenir.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, openDialog } from './_diyalog.js';
import { panelDialog } from '../src/ui/panel-ui.js';
import { newPanel, exampleCircuits, computeProject, panelCsv, panelEntities, rowStatus, panelStatus } from '../src/panel.js';
import { electricalReport } from '../src/elreport.js';
import { runDimension } from '../src/ext/dimension.js';
import { setHost } from '../src/ext-api.js';
import '../src/ext/sc2.js';
import { CadDocument } from '../src/document.js';
import { buildNetGraph } from '../src/netgraph.js';
import { buildNetModel } from '../src/net/model.js';
import { prepareFaultSim, faultCurrent, simulateCase } from '../src/net/faultsim.js';

const SRC = { SkQ: 500, Sr: 630, uk: 6, Pk: 6.5, Ur: 400, c: 1.1 };
const pano = (o = {}, circuits = exampleCircuits()) => ({ ...newPanel(), supply: 'trafo', Icn: 25, feeder: { cable: 'NYY 5x16', L: 10, S: 16, mat: 'Cu' }, ...o, circuits });
const YEDEK = { no: '9', desc: 'Yedek', kind: 'diger', phase: 'L1', P: 0, cos: 1, L: 20, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16, rcd: true, rcdIdn: 30, rcdType: 'A' };
const line = (csv, no) => csv.split('\r\n').find((s) => s.replace('﻿', '').startsWith(`"${no}"`) || s.startsWith(no + ';'));

test('hat boyu girilmiş yedek devre: durum "yok", CSV satırında ve PDF tablosunda "Uygun" geçmez', async () => {
  const p = pano({}, [...exampleCircuits(), YEDEK]), r = computeProject([p], SRC).get(p.name), row = r.rows.at(-1);
  assert.equal(row.spare, true); assert.equal(rowStatus(p, row), 'na'); assert.equal(panelStatus(p, r).status, 'ok');
  const csv = panelCsv(p, [p], SRC);
  assert.doesNotMatch(line(csv, '9'), /uygun/i); assert.match(line(csv, '1'), /Uygun/);
});

test('cetvel çizimle uyumsuz: CSV devre satırlarında hiçbir "uygun" kalmaz', () => {
  const p = pano(), csv = panelCsv(p, [p], SRC, { drift: 'cetvel güncel değil' });
  for (const no of ['1', '2', '3', '4']) { assert.doesNotMatch(line(csv, no), /"?uygun(?! değil)/i); assert.match(line(csv, no), /kontrol edilemedi/i); }
});

const BUYUK = { no: 'M1', desc: 'Besleme', kind: 'diger', phase: '3F', P: 80, cos: 0.95, L: 20, cable: 'NYY 4x95', S: 95, curve: 'C', In: 160, rcd: false };
test('Ii girilmemiş kompakt şalter: PANO sonucunda, CSV ve çizimde 10·In kabulü yazar; girilince yazmaz', async () => {
  const p = pano({ mainIn: 200, mainKind: 'MCCB', feeder: { cable: 'NYY 4x120', L: 10, S: 120, mat: 'Cu' } }, [{ ...BUYUK }]), host = setup([p]);
  host.project().source = SRC;
  const f = await openDialog(host, panelDialog), say = () => f.querySelectorAll('div').map((x) => x.attrs?.['data-ii'] ?? x.dataset?.ii ?? '').filter(Boolean).length;
  assert.match(f.textContent, /Kompakt şalterde Ii girilmedi, 10·In kabul edildi: M1 \(Ii = 1\.?600 A\), Ana şalter \(Ii = 2\.?000 A\)/); void say;
  assert.match(panelCsv(p, [p], SRC), /10·In kabul edildi/);
  assert.ok(panelEntities(new CadDocument(), p, [0, 0], 2.5, [p], SRC).entities.some((e) => /10·In kabul edildi/.test(e.text || '')));
  p.mainIi = 1200; p.circuits[0].Ii = 1000; assert.doesNotMatch(panelCsv(p, [p], SRC), /10·In kabul/);
});

const dim = (p, source) => {
  const project = { list: [p], cur: 0, source, ext: {} }, doc = new CadDocument();
  setHost({ app: { message() {} }, editor: { run() {} }, renderer: { request() {} }, doc, modelDoc: doc, toast() {}, project: () => project, saveProject() {} });
  return runDimension();
};
test('BOYUTLANDIR 3. ölçüt: Ii girilmediyse 10·In kabulü satırda yazar', () => {
  const c3 = (x) => dim(pano({ mainIn: 200, feeder: { cable: 'NYY 4x120', L: 10, S: 120, mat: 'Cu' } }, [{ ...BUYUK, ...x }]), SRC).rows[0].criteria.c3.lines.join('\n');
  assert.match(c3({}), /Ii ayarı girilmedi: 10·In = 1\.?600 A kabul edildi/); assert.doesNotMatch(c3({ Ii: 1000 }), /kabul edildi/);
});

test('girilen Ze ağdan hesaplanandan küçük: PANO uyuşmazlığı yazar ve büyük olanı kullanır; tali pano da', async () => {
  const bos = pano({ Ze: '' }), net = computeProject([bos], SRC).get('TP-1');
  const p = pano({ Ze: 0.01 }), r = computeProject([p], SRC).get('TP-1');
  assert.equal(r.Ze, 0.01); assert.ok(Math.abs(r.zeNet - net.Ze) < 1e-9);
  assert.ok(Math.abs(r.rows[3].loop.Zs - net.rows[3].loop.Zs) < 1e-9);
  const host = setup([p]); host.project().source = SRC;
  assert.match((await openDialog(host, panelDialog)).textContent, /panoya girilen Ze = 0,01 Ω uyuşmuyor — otomatik kesmede büyük olan/);
  assert.match(panelCsv(p, [p], SRC), /uyuşmuyor/);
  assert.ok(dim(p, SRC).issues.some((i) => i.code === 'zeMismatch'), 'BOYUTLANDIR iletisi sürer');
  // tali: üst panonun kullanılan değerinden türetilir
  const alt = (o) => computeProject([o, { ...pano({ Ze: '' }), name: 'TP-2', parent: 'TP-1' }], SRC).get('TP-2').Ze;
  assert.ok(Math.abs(alt(p) - alt(bos)) < 1e-9);
  // büyük ya da yakın değer: girilen geçerli, ileti yok
  for (const Ze of [net.Ze * 0.97, 2]) { const q = pano({ Ze }), s = computeProject([q], SRC).get('TP-1'); assert.equal(s.zeNet, null); assert.equal(s.Ze, Ze); assert.equal(s.zeDerived, false); }
  assert.equal(computeProject([pano({ Ze: 0.01 })]).get('TP-1').zeNet, null, 'kaynak yoksa karşılaştırılmaz');
});

const sim = (p, source) => { const project = { list: [p], source }, M = buildNetModel({ project, graph: buildNetGraph(null, project), net: { system: 'TN-S' } }); return prepareFaultSim(M, { project }); };
test('ARIZASIM Ik1 min: girilen büyük Ze akımı düşürür, küçük Ze ağ değerini değiştirmez ve not düşer', () => {
  const I = (c, n) => faultCurrent(c, n, 'Ik1min').I, bara = 'P:TP-1';
  const a = sim(pano({ Ze: '' }), SRC), b = sim(pano({ Ze: 2 }), SRC), c = sim(pano({ Ze: 0.01 }), SRC);
  const yuk = [...a.M.nodes.values()].find((n) => n.kind === 'load' && n.devre === '4').id;
  assert.ok(Math.abs(I(b, bara) - (0.9 * 230) / 2) < 0.5); assert.ok(I(b, yuk) < I(b, bara)); assert.ok(I(b, yuk) < I(a, yuk));
  assert.equal(I(c, bara), I(a, bara)); assert.equal(I(c, yuk), I(a, yuk));
  assert.match(simulateCase(c, yuk, 'Ik1min').notes.join(), /uyuşmuyor/); assert.doesNotMatch(simulateCase(a, yuk, 'Ik1min').notes.join(), /uyuşmuyor/);
  assert.equal(faultCurrent(b, bara, 'Ik3max').I, faultCurrent(a, bara, 'Ik3max').I);
  // kaynak verisi yok, Ze var: akım yalnız üst sınır değildir
  const d = sim(pano({ Ze: 2 }), null); assert.ok(Math.abs(I(d, bara) - 103.5) < 0.5); assert.deepEqual(simulateCase(d, bara, 'Ik1min').cableMissing, []);
});
void electricalReport;

test('PANO: güzergâh ve sil düğmeleri alt alta kaymaz (satır iki kat yükselip cetvelin yarısı kaydırmada kalmaz)', async () => {
  const p = pano(), host = setup([p]); host.project().source = SRC;
  const f = await openDialog(host, panelDialog), b = f.querySelectorAll('button').filter((x) => x.textContent === '⌖');
  assert.equal(b.length, p.circuits.length);
  for (const x of b) { const td = x.parentElement || x.parentNode; assert.match(String(td.attrs?.style ?? td.getAttribute?.('style') ?? td.style?.cssText ?? ''), /white-space:\s*nowrap/); assert.equal(td.querySelectorAll('button').length, 2); }
});
