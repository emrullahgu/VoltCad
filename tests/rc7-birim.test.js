// Reaktif güç birimi her yerde "kvar" (IEC 80000-6 / IEC 60027-1); Rusça belgede kaynak kodda yazılan birimler de Kiril.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { unitText, unitTable } from '../src/birimru.js';
import { parseInvoiceText } from '../src/reactivepenalty.js';

const files = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : /\.(js|json|md)$/.test(e.name) ? [path.join(d, e.name)] : []));
test('kVAr yazımı kaynakta, çevirilerde ve yardımda yok', () => {
  const bad = [...files('src'), ...files('docs/features')].filter((f) => /(?<![A-Za-z])[kM]?VAr(?![A-Za-z(])/.test(fs.readFileSync(f, 'utf8').replace(/QkVAr/g, '')));
  assert.deepEqual(bad, []);
});
test('fatura tablosu iki başlık yazımıyla da okunur', () => {
  const rows = (u) => parseInvoiceText(`Dönem;Aktif kWh;Endüktif ${u};Kapasitif ${u}\nOcak;1000;200;50`).rows;
  assert.deepEqual(rows('kvarh'), rows('kVArh')); assert.equal(rows('kvarh')[0].Wri, 200);
});
test('Rusça: sayı + birim ve başlık birimi çevrilir, kullanıcı metni ve başka diller değişmez', () => {
  const u = (s, h) => unitText(s, 'ru', h);
  assert.equal(u('12,5 kW'), '12,5 кВт'); assert.equal(u('3 A / 5 A'), '3 А / 5 А'); assert.equal(u('8,2 W/m²'), '8,2 Вт/м²'); assert.equal(u('100 kW · 40 kvar'), '100 кВт · 40 квар');
  for (const s of ['Pompa 5 kW', 'C16 A', 'NYY 4x16 mm²', 'L1', 'A', 'TIP A', '24V DC', '3P 16 A', '-F1']) assert.equal(u(s), s);
  assert.equal(u('P kW', true), 'P кВт'); assert.equal(u('Q kvar', true), 'Q квар'); assert.equal(u('Ip [kA]', true), 'Ip [кА]'); assert.equal(u('I1 / I2 / I3 A', true), 'I1 / I2 / I3 А'); assert.equal(u('kWh', true), 'кВт·ч');
  for (const s of ['Класс A', 'A', 'L1', 'Панель', 'cos φ', 'PV', 'Тип [A2]']) assert.equal(u(s, true), s);
  assert.equal(unitText('12,5 kW', 'tr'), '12,5 kW');
  const [c, r] = unitTable([{ t: 'P kW', w: 1 }], [['5 kW'], { cells: ['Motor 5 kW'], bold: true }], 'ru');
  assert.equal(c[0].t, 'P кВт'); assert.deepEqual(r, [['5 кВт'], { cells: ['Motor 5 kW'], bold: true }]);
});
