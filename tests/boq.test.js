import { test } from 'node:test';
import assert from 'node:assert/strict';
import { examplePanel } from '../src/panel.js';
import { projectBoq, boqCsv } from '../src/boq.js';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';

test('metraj: kablo boyları tip bazında, şalt adetleri, semboller', () => {
  const a = examplePanel(); a.name = 'ADP';
  const b = examplePanel(); b.name = 'TP-1'; b.parent = 'ADP'; b.feeder = { cable: 'NYY 5x10', L: 30, S: 10, mat: 'Cu' };
  const doc = new CadDocument();
  ensureSymbolBlock(doc, 'VC_PRIZ_TOPRAKLI');
  doc.addEntities('x', [1, 2, 3].map((i) => ({ type: 'INSERT', layer: '0', name: 'VC_PRIZ_TOPRAKLI', insertionPoint: { x: i, y: 0 }, xScale: 1, yScale: 1, rotation: 0 })));
  const q = projectBoq([a, b], doc);
  const get = (item) => q.rows.find((r) => r.item === item)?.qty;
  // NYM 3x2,5: her panoda priz 25 m + klima 20 m → 2 × 45
  assert.equal(get('NYM 3x2,5'), 90);
  assert.equal(get('NYY 5x16'), 30); // ADP beslemesi
  assert.equal(get('NYY 5x10'), 30);
  assert.equal(get('Topraklı priz'), 3);
  // aydınlatma, priz, klima: her panoda 3 adet 30 mA A tipi KAK
  assert.equal(get('Kaçak akım rölesi (KAK) 30 mA A tipi 2P'), 6);
  assert.equal(get('Dağıtım panosu'), 2);
  assert.ok(boqCsv(q).includes('"Kablolar";"NYM 3x2,5";"90";"m"'));
});
