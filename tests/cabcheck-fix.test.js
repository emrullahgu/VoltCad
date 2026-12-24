// Pano denetimleri (Dalga 3C "cabcheck") inceleme düzeltmeleri: derinlik ↔ kapı çakışması yinelenmez, otomatik muhafaza
// seçimi ön montaj açıklığını (clearance.f) hesaba katar, RCBO devresinde ısıl hesap ayrı KAK satırı açmaz.
// Katalog kayıtları KURGUSALDIR (test-…).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeCabinet, depthCheck, manualEnclosure, devicesFromPanel } from '../src/cabinet.js';
import { panelLosses, fillDefaults } from '../src/thermal.js';
import { examplePanel, computePanel } from '../src/panel.js';

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `beklenen ${b}, bulunan ${a}`);

test('yetersiz muhafaza derinliği: tek PANO.DERINLIK, cihaz başına PANO.CAKISMA (KAPI) yinelemesi yok', () => {
  const pn = examplePanel();
  const res = computePanel(pn);
  const A = analyzeCabinet({ pn, res, cab: { mode: 'manual', enclosure: { W: 600, H: 800, D: 120 } } });
  const dep = A.findings.filter((f) => f.code === 'PANO.DERINLIK');
  assert.equal(dep.length, 1);
  assert.ok(!A.findings.some((f) => f.code === 'PANO.CAKISMA' && f.data?.kind === 'KAPI'));
  // aşan cihazlar DERINLIK bulgusunda listelenir; ham 2,5B sonuçları korunur
  const kapi = A.clashes25.filter((c) => c.kind === 'KAPI');
  assert.ok(kapi.length > 0);
  assert.deepEqual(dep[0].data.keys, kapi.map((c) => c.a));
  assert.match(dep[0].message, /kapı arkasına sığmayan/);
});

test('depthCheck ön montaj açıklığını (clearance.f > kapı boşluğu) içerir; tümüyle eski formülle uyumlu', () => {
  const e = manualEnclosure({ W: 400, H: 500, D: 250 });
  // 20 + 7,5 + 70 + max(25, 200) = 297,5
  const d = depthCheck(e, [{ tag: '-K1', mount: 'rail', d: 70, clearance: { f: 200 } }, { tag: '-F1', mount: 'rail', d: 80 }], { plateOffset: 20, doorGap: 25, railH: 7.5 });
  near(d.need, 297.5); assert.equal(d.ok, false); assert.equal(d.gov, '-K1'); near(d.dmax, 87.5);
  // açıklık kapı boşluğundan küçükse eski sonuç: 20 + 87,5 + 25
  near(depthCheck(e, [{ mount: 'rail', d: 80, clearance: { f: 10 } }]).need, 132.5);
});

test('otomatik seçim: clearance.f büyük cihazda kendi PANO.CAKISMA bulgusunu üreten muhafaza seçilmez', () => {
  const pn = examplePanel();
  const res = computePanel(pn);
  const rec = { id: 'test-k1', kind: 'OTHER', mech: { W: 45, H: 90, D: 70, clearance: { f: 200 }, mountOn: ['TH35'] } };
  const A = analyzeCabinet({ pn, res, lookup: (id) => (id === rec.id ? rec : null), cab: { extra: [{ catalogId: 'test-k1', tag: '-K1' }] } });
  assert.ok(A.enc.D >= 290, `seçilen derinlik ${A.enc.D}`);
  assert.ok(!A.findings.some((f) => f.code === 'PANO.CAKISMA' || f.code === 'PANO.DERINLIK'));
  assert.ok(A.selection.tried.some((t) => /derinlik/.test(t.reason || '')));
});

test('RCBO devresi: ısıl hesapta ayrı KAK satırı yok (pano yerleşimiyle tutarlı)', () => {
  const REC = {
    'test-rcbo': { id: 'test-rcbo', kind: 'RCBO', losses: { Pv_W_per_pole_at_In: 3 }, mech: { module: { count: 2 } } },
    'test-rccb': { id: 'test-rccb', kind: 'RCD', losses: { Pv_W_per_pole_at_In: 2 }, mech: { module: { count: 2 } } },
  };
  const lookup = (id) => REC[id] || null;
  const pn = examplePanel();
  const c0 = pn.circuits.find((c) => c.phase !== '3F') || pn.circuits[0];
  c0.catalogId = 'test-rcbo'; c0.rcd = true; c0.rcdCatalogId = 'test-rccb';
  const res = computePanel(pn);
  const row = res.rows.find((r) => r.catalogId === 'test-rcbo');
  assert.ok(row && row.rcd);
  const L = panelLosses(pn, res, fillDefaults({ Lw: 0, LwFeed: 0 }), 65, { lookup });
  const id = String(row.no);
  assert.ok(!L.rows.some((r) => r.key === 'r:' + id), 'ayrı KAK satırı olmamalı');
  const dev = L.rows.find((r) => r.key === 'c:' + id);
  assert.match(dev.PpoleSrc, /katalog test-rcbo/);
  assert.equal(dev.poles, row.phase === '3F' ? 3 : 2); // eski (ayrı KAK yok) kutup sayısı
  // pano yerleşimi de ayrı KAK koymuyor
  const devs = devicesFromPanel(pn, res, { lookup: (x) => (REC[x] ? REC[x] : null) });
  assert.ok(!devs.some((d) => d.key === 'r:' + id));
  // RCBO olmayan devrede ayrı KAK satırı sürer
  c0.catalogId = null;
  const L2 = panelLosses(pn, computePanel(pn), fillDefaults({ Lw: 0, LwFeed: 0 }), 65, { lookup });
  assert.ok(L2.rows.some((r) => r.key === 'r:' + id && r.poles === 2));
});
