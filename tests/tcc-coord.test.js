import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { newTccDevice } from '../src/tcc/devices.js';
import { evaluatePair, suggestSettings, applySuggestion, studyPairs, pairText } from '../src/tcc/coord.js';
import { parseCsv, toNumber, parseSelectivityTable, lookupSelectivity, mergeTable, selectivityCsv, parseCurveCsv, parseGateCsv } from '../src/tcc/tables.js';
import { selectivity, levelText } from '../src/selectivity.js';

const mcb = (curve, In) => newTccDevice('MCB-60898', { curve, In });

test('çift değerlendirme: eski seçicilik sonuçlarıyla tutarlı (MCB / MCCB)', () => {
  let r = evaluatePair(mcb('C', 63), mcb('B', 16), { Ikmax: 250 });
  assert.equal(r.level, 'tam');
  r = evaluatePair(mcb('C', 63), mcb('B', 16), { Ikmax: 3000 });
  assert.equal(r.level, 'kısmi'); assert.ok(Math.abs(r.Is - 315) < 0.5); // üst cihaz 5·In
  assert.ok(r.below80); // çakışma ani bölgede: üretici tablosu gerekir
  assert.equal(evaluatePair(mcb('C', 25), mcb('C', 16), { Ikmax: 500 }).level, 'yok');
  const tm = newTccDevice('TM-60947', { In: 160, settings: { Ir: 1, Ii: 6.25 } }); // Ii = 1000 A
  assert.equal(evaluatePair(tm, mcb('C', 32), { Ikmax: 600 }).level, 'tam');
  assert.equal(evaluatePair(tm, mcb('C', 32), { Ikmax: 2000 }).level, 'kısmi');
  assert.match(pairText(r), /kısmi seçici: Is = 315 A/);
});

test('ETU üstte: S gecikmesi ve ani açma kapalıyken tam seçicilik; Ik min uyarısı', () => {
  const up = newTccDevice('ETU-LSIG', { In: 1000, settings: { Ir: 0.9, tr: 12, Isd: 5, tsd: 0.3, Ii: null } });
  const dn = newTccDevice('TM-60947', { In: 250, settings: { Ir: 1, Ii: 10 } });
  const r = evaluatePair(up, dn, { Ikmax: 16000, Ikmin: 1800 });
  assert.equal(r.level, 'tam', JSON.stringify(r.intervals));
  assert.ok(r.warnings.some((w) => /Ik min/.test(w)));
  up.device.settings.Ii = 3; // 3 kA ani açma: TM'nin ani bölgesinin altında
  assert.equal(evaluatePair(up, dn, { Ikmax: 16000 }).level, 'yok');
});

test('ayar önerileri: kilit ve uygulama', () => {
  const up = newTccDevice('ETU-LSIG', { In: 1000, settings: { Ir: 0.9, tr: 12, Isd: 5, tsd: 0.1, Ii: 4 } });
  const dn = newTccDevice('TM-60947', { In: 250, settings: { Ir: 1, Ii: 10 } });
  const o = { Ikmax: 16000 };
  const base = evaluatePair(up, dn, o);
  assert.notEqual(base.level, 'tam');
  const s = suggestSettings(up, dn, o);
  assert.ok(s.items.length > 0);
  const best = s.items[0];
  assert.ok(['tam', 'kısmi'].includes(best.level));
  assert.ok(best.text.length > 10);
  const target = best.dev === up.id ? up : dn;
  assert.ok(applySuggestion(target, best));
  const after = evaluatePair(up, dn, o);
  assert.equal(after.level, best.level);
  // kilitli cihazlar için öneri yok
  const up2 = newTccDevice('ETU-LSIG', { In: 1000, settings: { Ir: 0.9, tr: 12, Isd: 5, tsd: 0.1, Ii: 4 } });
  const dn2 = newTccDevice('TM-60947', { In: 250, settings: { Ir: 1, Ii: 10 } });
  up2.locked = true; dn2.locked = true;
  assert.equal(suggestSettings(up2, dn2, o).items.length, 0);
  assert.equal(applySuggestion(up2, best), false);
});

test('üretici seçicilik tablosu (CSV satır ve matris biçimi)', () => {
  const csv = 'up_id;down_id;Is_kA;Icu_backup_kA;kaynak;tarih\r\nQA;QB;4,5;;örnek;2026-01-01\r\nQA;QC;T;;örnek;\r\nQX;QY;;25;kaskad;\r\n';
  const t = parseSelectivityTable(csv);
  assert.equal(t.errors.length, 0); assert.equal(t.rows.length, 3);
  assert.equal(t.rows[0].Is_kA, 4.5); assert.equal(t.rows[1].total, true); assert.equal(t.rows[2].backup_kA, 25);
  const m = parseSelectivityTable('alt\\üst,QA,QZ\nQB,3.2,T\nQC,-,6\n', { source: 'matris' });
  assert.equal(m.format, 'matrix'); assert.equal(m.rows.length, 3);
  assert.deepEqual(m.rows.map((r) => [r.up, r.down, r.total ? 'T' : r.Is_kA]), [['QA', 'QB', 3.2], ['QZ', 'QB', 'T'], ['QZ', 'QC', 6]]);
  const all = mergeTable(t.rows, [{ up: 'qa', down: 'qb', Is_kA: 5, total: false }]);
  assert.equal(all.length, 3); assert.equal(lookupSelectivity(all, { name: 'QA' }, { name: 'QB' }).Is_kA, 5);
  assert.match(selectivityCsv(t.rows), /QA;QC;T/);
  // değerlendirmede tablo eğrinin yerine geçer
  const up = mcb('C', 63), dn = mcb('B', 16);
  up.name = 'QA'; dn.name = 'QB';
  const r = evaluatePair(up, dn, { Ikmax: 3000, table: t.rows });
  assert.equal(r.basis, 'tablo'); assert.equal(r.level, 'tam'); assert.equal(r.Is, 4500);
  assert.equal(evaluatePair(up, dn, { Ikmax: 6000, table: t.rows }).level, 'kısmi');
  // dağıtılan kurgusal örnek dosyası okunabilir
  const ex = parseSelectivityTable(readFileSync(new URL('../data/tcc/ornek-secicilik-kurgusal.csv', import.meta.url), 'utf8'));
  assert.equal(ex.errors.length, 0); assert.ok(ex.rows.every((x) => /KURGUSAL/.test(x.source)));
});

test('CSV yardımcıları: sayı, eğri ve kapı tablosu', () => {
  assert.equal(toNumber('1.234,5'), 1234.5); assert.equal(toNumber('0,08'), 0.08); assert.equal(toNumber('x'), null);
  assert.equal(parseCsv('a\tb\n1\t2').delim, '\t');
  const c = parseCurveCsv(readFileSync(new URL('../data/tcc/ornek-sigorta-egrisi-kurgusal.csv', import.meta.url), 'utf8'));
  assert.equal(c.min.length, 6); assert.equal(c.max.length, 6); assert.equal(c.errors.length, 0);
  const d = parseCurveCsv('100,10\n200,1\n50,100');
  assert.deepEqual(d.max, [[50, 100], [100, 10], [200, 1]]);
  assert.equal(parseCurveCsv('I (×In);t\n2;100\n10;0,1').unit, 'xIn');
  const g = parseGateCsv('In;Imin10;Imax5;Imin01;Imax01\n100;300;650;1000;1800\n');
  assert.deepEqual(g.rows[0], { In: 100, Imin10: 300, Imax5: 650, Imin01: 1000, Imax01: 1800 });
  assert.equal(parseGateCsv(readFileSync(new URL('../data/tcc/sigorta-kapi-sablon.csv', import.meta.url), 'utf8')).rows.length, 0);
});

test('selectivity.js uyarlaması: eski çağrılar aynı, yeni cihazlar TCC paketine gider', () => {
  const s = selectivity({ kind: 'MCB', curve: 'C', In: 63 }, { kind: 'MCB', curve: 'B', In: 16 }, 250);
  assert.equal(s.tcc, undefined); assert.equal(s.level, 'tam'); assert.equal(s.Is, 315);
  const e = selectivity({ kind: 'ETU', In: 400, settings: { Ir: 1, tr: 10, Isd: 6, tsd: 0.2, Ii: null } }, { kind: 'MCB', curve: 'C', In: 32 }, 5000);
  assert.equal(e.tcc, true); assert.equal(e.level, 'tam'); assert.match(levelText(e), /tam seçici/);
  const u = selectivity({ kind: 'MCB', curve: 'C', In: 63, catalogId: 'U1' }, { kind: 'MCB', curve: 'B', In: 16, catalogId: 'D1' }, 3000, { table: [{ up: 'U1', down: 'D1', Is_kA: 4, total: false }] });
  assert.equal(u.tcc, true); assert.equal(u.basis, 'tablo'); assert.equal(u.level, 'tam');
  assert.equal(selectivity({ kind: 'ETU', In: 400 }, { kind: 'MCB', curve: 'C', In: 16 }).level, 'kısmi?');
});

test('çalışma çiftleri: ardışık + seçilmiş', () => {
  const a = mcb('C', 63), b = mcb('C', 32), c = mcb('B', 10);
  const p = studyPairs({ devices: [a, b, c], extraPairs: [{ up: a.id, down: c.id }, { up: a.id, down: b.id }] });
  assert.equal(p.length, 3); assert.equal(p[2].auto, false);
});
