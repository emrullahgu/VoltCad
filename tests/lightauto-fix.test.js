// lightauto inceleme düzeltmeleri: metin girişinde virgül korunur, yerleşim gerekçeleri (uc / aralik),
// doğrulama döngüsünde dolu nokta çevresine ofsetli armatür. Veriler kurgusaldır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setHost } from '../src/ext-api.js';
import { placeEmergency, placementSummary } from '../src/light/emerg-auto.js';
import { sampleEmergencyType, emergencyTypes } from '../src/light/emergency.js';
import * as LA from '../src/ext/lightauto.js';
import { CadDocument } from '../src/document.js';

const emType = (F = 200) => emergencyTypes([sampleEmergencyType(F)], {})[0];

test('parseInput: metin alanında virgül korunur, sayı alanında ondalık virgül → nokta', () => {
  assert.equal(LA.parseInput(' lamba 3, 5 arızalı ', true), 'lamba 3, 5 arızalı');
  assert.equal(LA.parseInput('Ali, Veli', true), 'Ali, Veli');
  assert.equal(LA.parseInput('2,8'), 2.8);
  assert.equal(LA.parseInput(' 3 '), 3);
  assert.equal(LA.parseInput(''), '');
  // test kaydı notu ve yapan alanı değişmeden saklanır
  setHost({ project: () => ({ ext: {} }), saveProject() {} });
  const doc = new CadDocument();
  const r = LA.addRecord(doc, { date: '2026-12-01', kind: 'aylik', by: LA.parseInput('Ali, Veli', true), note: LA.parseInput('lamba 3, 5 arızalı', true) });
  assert.equal(r.note, 'lamba 3, 5 arızalı');
  assert.equal(r.by, 'Ali, Veli');
});

test('placeEmergency: yol başına yalnızca uçtaki armatürler "uc", dolgu "aralik"', () => {
  const routes = [];
  for (let i = 0; i < 20; i++) routes.push({ pts: [[0, 10 * i], [60, 10 * i], [60, 10 * i + 5]], width: 1.5 });
  const res = placeEmergency({ routes, type: sampleEmergencyType(150), h: 2.8, maxIter: 0 });
  const by = {};
  for (const p of res.placed) by[p.reason] = (by[p.reason] || 0) + 1;
  assert.ok(by.uc <= routes.length * 2, `uc=${by.uc}`);
  assert.ok(by.aralik > by.uc, JSON.stringify(by));
  assert.match(placementSummary(res, routes), /Aralık \(S\)/);
});

test('placeEmergency: tek armatürün yetmediği vurgu noktasına ofsetli ikinci armatür konur', () => {
  const res = placeEmergency({ routes: [{ pts: [[0, 0], [10, 0]], width: 1 }], points: [{ x: 5, y: 8, kind: 'ilkyardim' }], type: emType(100), h: 2.8 });
  assert.ok(!res.findings.some((f) => f.code === 'EM.VURGU.E'), JSON.stringify(res.findings.map((f) => f.code)));
  const near = res.placed.filter((p) => Math.hypot(p.x - 5, p.y - 8) <= 2);
  assert.ok(near.length >= 2, `${near.length}`);
  assert.ok(near.some((p) => p.reason === 'duzeltme' && Math.hypot(p.x - 5, p.y - 8) > 0.05));
});
