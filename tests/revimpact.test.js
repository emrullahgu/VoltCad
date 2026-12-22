// Revizyon etki raporu (src/revimpact.js, src/revimpactreport.js): pano / devre farkı, kablo değişiklikleri, yük toplamları,
// metraj-keşif farkı (fiyatlı), yeni uygunsuzluklar, alan → hesap eşlemesi, katman kuralları, PDF ve CSV.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { newPanel } from '../src/panel.js';
import {
  revisionImpact, hasChanges, impactSummary, impactCsv, foldLayer, CALCS, CALC_IDS, FIELD_CALCS, PANEL_CALCS, panelSummary,
} from '../src/revimpact.js';
import { buildRevImpactPdf } from '../src/revimpactreport.js';
import { registry } from '../src/ext-api.js';

const clone = (o) => JSON.parse(JSON.stringify(o));
const line = (x, y, layer = '0') => ({ type: 'LINE', layer, startPoint: { x, y, z: 0 }, endPoint: { x: x + 10, y, z: 0 } });
function docWith(ents, layers = []) {
  const d = new CadDocument();
  for (const L of layers) d.addLayer(L, '#ffffff');
  if (ents.length) d.addEntities('t', ents);
  return d;
}
const redoIds = (imp) => imp.redo.map((r) => r.id);
const reasonsOf = (imp, id) => imp.redo.find((r) => r.id === id)?.reasons || [];

test('fark yoksa: değişiklik yok, yeniden yapılacak hesap yok', () => {
  const p = newPanel();
  const d1 = docWith([line(0, 0)]), d2 = docWith([line(0, 0)]);
  const imp = revisionImpact({ old: { doc: d1, project: { list: [p] } }, new: { doc: d2, project: { list: [clone(p)] } } });
  assert.equal(hasChanges(imp), false);
  assert.deepEqual(imp.redo, []);
  assert.equal(imp.panels.length, 0);
  assert.equal(imp.cables.length, 0);
  assert.equal(imp.loads.dPt, 0);
  assert.match(impactSummary(imp), /fark bulunmadı/);
});

test('devre gücü ve kablo değişince: kablo listesi, yük farkı ve gerekçeli hesap listesi', () => {
  const a = newPanel(), b = clone(a);
  b.circuits[1].P = 3.5; b.circuits[1].cable = 'NYM 3x4'; b.circuits[1].S = 4;
  const imp = revisionImpact({ old: { project: { list: [a] } }, new: { project: { list: [b] } } });
  assert.equal(imp.panels.length, 1);
  assert.equal(imp.panels[0].kind, 'modified');
  assert.equal(imp.cables.length, 1);
  assert.deepEqual([imp.cables[0].panel, imp.cables[0].circuit, imp.cables[0].dir, imp.cables[0].Sfrom, imp.cables[0].Sto], ['TP-1', '2', 'up', 2.5, 4]);
  assert.ok(imp.loads.dPinst > 1.4 && imp.loads.dPinst < 1.6, `ΔPk ≈ 1,5 kW, bulunan ${imp.loads.dPinst}`);
  assert.ok(imp.loads.dPt > 0);
  for (const id of ['demand', 'vd', 'iz', 'prot', 'loop', 'boq', 'cost', 'singleline', 'report']) assert.ok(redoIds(imp).includes(id), `${id} listede olmalı`);
  assert.ok(!redoIds(imp).includes('lighting'), 'aydınlatma hesabı gerekmez');
  assert.ok(!redoIds(imp).includes('sheets'), 'çizim yokken pafta gerekçesi yok');
  assert.ok(reasonsOf(imp, 'vd').some((r) => r.panel === 'TP-1' && r.circuit === '2'));
  // katalog sırası korunur
  const idx = redoIds(imp).map((id) => CALC_IDS.indexOf(id));
  assert.deepEqual(idx, [...idx].sort((x, y) => x - y));
  // devre sonuç özeti: akım arttı
  const c = imp.panels[0].circuits.find((x) => x.no === '2');
  assert.ok(c.after.I > c.before.I);
});

test('devre eklenip kaldırılınca ve pano beslemesi değişince', () => {
  const a = newPanel(), b = clone(a);
  b.circuits.splice(0, 1); // 1 kalktı
  b.circuits.push({ no: '5', desc: 'Fırın', kind: 'diger', phase: 'L1', P: 3, cos: 1, L: 15, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 0, rcd: true });
  b.feeder = { ...b.feeder, cable: 'NYY 5x25', S: 25 };
  const imp = revisionImpact({ old: { project: { list: [a] } }, new: { project: { list: [b] } } });
  const p = imp.panels[0];
  assert.equal(p.rows.added.length, 1);
  assert.equal(p.rows.deleted.length, 1);
  assert.equal(String(p.rows.deleted[0].no), '1');
  const feed = imp.cables.find((c) => c.feeder);
  assert.ok(feed, 'besleme kablosu değişikliği listede');
  assert.equal(feed.dir, 'up');
  for (const id of ['panel', 'balance', 'sel', 'sc']) assert.ok(redoIds(imp).includes(id), id);
  assert.ok(reasonsOf(imp, 'panel').some((r) => /devre eklendi/.test(r.text)));
  assert.ok(reasonsOf(imp, 'panel').some((r) => /devre kaldırıldı/.test(r.text)));
});

test('pano eklendi / kaldırıldı ve tali pano yalnız sonuç farkı', () => {
  const a = newPanel(), b = clone(a);
  const sub = newPanel(); sub.name = 'TP-2'; sub.parent = 'TP-1';
  const imp = revisionImpact({ old: { project: { list: [a] } }, new: { project: { list: [b, sub] } } });
  assert.ok(imp.panels.some((p) => p.name === 'TP-2' && p.kind === 'added'));
  assert.equal(imp.loads.after.panels, 2);
  // tali panonun beslemesi üst panoya yük ekler: üst pano satırları aynı, sonuç değişti
  const top = imp.panels.find((p) => p.name === 'TP-1');
  assert.ok(top, 'üst pano sonuç farkıyla listede');
  assert.ok(top.after.Pt > top.before.Pt);
});

test('yük artınca kesiti yetersiz kalan devre (eskiden uygundu)', () => {
  const a = newPanel(), b = clone(a);
  b.circuits[1].P = 9; // 2,5 mm² için çok büyük
  const imp = revisionImpact({ old: { project: { list: [a] } }, new: { project: { list: [b] } } });
  assert.ok(imp.undersized.some((u) => u.circuit === '2' && u.Sneed > u.S));
  assert.ok(reasonsOf(imp, 'iz').some((r) => /yetersiz/.test(r.text)));
  assert.ok(imp.findings.added.length > 0, 'yeni uygunsuzluk çıkmalı');
  assert.ok(reasonsOf(imp, 'report').some((r) => /Yeni uygunsuzluk/.test(r.text)));
});

test('giderilen uygunsuzluk ters yönde görünür', () => {
  const a = newPanel(), b = clone(a);
  a.circuits[1].P = 9;
  const imp = revisionImpact({ old: { project: { list: [a] } }, new: { project: { list: [b] } } });
  assert.ok(imp.findings.resolved.length > 0);
  assert.equal(imp.undersized.length, 0);
});

test('çizim katman kuralları: aydınlatma, topraklama, linye; pafta gerekçesi', () => {
  const d1 = docWith([line(0, 0, 'E-AYDINLATMA')], ['E-AYDINLATMA', 'E-TOPRAKLAMA', 'E-LINYE']);
  const d2 = docWith([line(0, 0, 'E-AYDINLATMA'), line(0, 50, 'E-AYDINLATMA'), line(0, 90, 'E-TOPRAKLAMA'), line(0, 120, 'E-LINYE')], ['E-AYDINLATMA', 'E-TOPRAKLAMA', 'E-LINYE']);
  const imp = revisionImpact({ old: { doc: d1 }, new: { doc: d2 } });
  assert.equal(imp.drawing.total, 3);
  assert.equal(imp.drawing.stats.added, 3);
  for (const id of ['lighting', 'earthing', 'panel', 'vd', 'sheets']) assert.ok(redoIds(imp).includes(id), id);
  assert.ok(imp.drawing.layers.some((L) => L.layer === 'E-TOPRAKLAMA' && L.added === 1));
  assert.equal(foldLayer('e-aydınlatma'), 'E-AYDINLATMA');
});

test('metraj farkı fiyatla tutara çevrilir (hazır fiyat haritası)', () => {
  const a = newPanel(), b = clone(a);
  b.circuits[0].L = 50; // 25 → 50 m NYM 3x1,5
  const key = 'Kablolar|NYM 3x1,5';
  const prices = new Map([[key, { price: 10, poz: 'T-1' }]]);
  const imp = revisionImpact({ old: { project: { list: [a] } }, new: { project: { list: [b] } }, prices });
  const row = imp.boq.rows.find((r) => r.key === key);
  assert.ok(row, `metraj satırı ${key}`);
  assert.equal(row.dQty, 25);
  assert.equal(row.dAmt, 250);
  assert.equal(imp.boq.totals.d, 250);
  assert.ok(reasonsOf(imp, 'cost').length);
  assert.match(imp.summary, /keşif \+250/);
});

test('hesap kataloğu ve eşlemeler tutarlı', () => {
  for (const m of [FIELD_CALCS, PANEL_CALCS]) for (const [k, ids] of Object.entries(m)) for (const id of ids) assert.ok(CALC_IDS.includes(id), `${k} → ${id} katalogda yok`);
  assert.equal(new Set(CALC_IDS).size, CALCS.length);
  assert.equal(panelSummary(null), null);
});

test('hatalı pano projesi (besleme döngüsü) uyarı verir, çökmez', () => {
  const a = newPanel(), b = newPanel();
  a.name = 'A'; b.name = 'B'; a.parent = 'B'; b.parent = 'A';
  const imp = revisionImpact({ old: { project: { list: [newPanel()] } }, new: { project: { list: [a, b] } } });
  assert.ok(imp.warnings.some((w) => /pano hesabı yapılamadı/.test(w)));
});

test('CSV ve PDF', async () => {
  const a = newPanel(), b = clone(a);
  b.circuits[1].cable = 'NYM 3x4'; b.circuits[1].S = 4;
  const imp = revisionImpact({ old: { doc: docWith([line(0, 0)]), project: { list: [a] } }, new: { doc: docWith([line(0, 0), line(5, 5)]), project: { list: [b] } } });
  const csv = impactCsv(imp);
  assert.ok(csv.startsWith('\ufeff'));
  assert.match(csv, /Yeniden yapılacak/);
  assert.match(csv, /NYM 3x2,5 → NYM 3x4/);
  const pdf = await buildRevImpactPdf(imp, { old: 'Rev 0', new: 'Rev 1', project: 'Deneme' });
  assert.ok(pdf instanceof Uint8Array && pdf.length > 2000);
  assert.equal(new TextDecoder().decode(pdf.slice(0, 5)), '%PDF-');
  const empty = await buildRevImpactPdf(revisionImpact({}), {});
  assert.equal(new TextDecoder().decode(empty.slice(0, 5)), '%PDF-');
});

test('REVETKI komutları kayıtlı', async () => {
  await import('../src/ext/revimpact.js');
  for (const c of ['REVIMPACT', 'REVETKI', 'REVIZYONETKI']) assert.equal(registry.commands[c], 'revimpact');
  assert.equal(registry.commands.REVETKIPDF, 'revimpactpdf');
  assert.equal(typeof registry.actions.revimpact, 'function');
});
