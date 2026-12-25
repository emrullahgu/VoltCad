// Güvenlik gerileme sınamaları: CSV / TSV formül koruması (docs/features/guvenlik-sertlestirme.md § Kötü niyetli dosya)
import test from 'node:test';
import assert from 'node:assert/strict';
import { csvGuard, csvUnguard } from '../src/csvout.js';
import { toCsv as xToCsv, parseCsv as xParse } from '../src/xlsx.js';
import { toTsv, parseTsv } from '../src/ui/grid.js';

test('CSV koruması kayıpsız: özgün metin kesme işaretiyle başlasa da gidiş dönüşte değişmez', () => {
  for (const s of ["'=F(1)", "''=SUM(A1)", "'-F2", "'tırnak", "''", "'"]) {
    assert.equal(csvUnguard(csvGuard(s)), s, s);
    assert.deepEqual(xParse(xToCsv([['a', s]])), [['a', s]], s);
    assert.deepEqual(parseTsv(toTsv([['a', s]])), [['a', s]], s);
  }
  assert.equal(csvUnguard("'=F(1)"), '=F(1)');
});
test('CSV koruması: uzun boşluklu metin dışa aktarmayı dondurmaz, sayılar değişmez', () => {
  const t0 = Date.now();
  csvGuard('-5' + ' '.repeat(6000) + 'x'); csvGuard('-' + '5'.repeat(1e5) + 'x');
  assert.ok(Date.now() - t0 < 1000, `${Date.now() - t0} ms`);
  for (const s of ['-12,5  ', '+3 % ', '-1,2E+3 ', '- 5', '-1 234,5 °', '--']) assert.equal(csvGuard(s), s);
});
test('Pano, ATTOUT ve SCADA: dışarı istek / komut içeren formül etkisizleşir, cihaz etiketi aynen kalır', async () => {
  const { scadaCsv } = await import('../src/plc.js');
  const evil = ['=HYPERLINK("http://x";"a")', '=WEBSERVICE (A1)', "=cmd|'/C calc'!A0", '=cmd|x!1', "='file:///C:/gizli.ods'#$S.A1", '@SUM(1)', '\u200b=IMPORTXML(A1)'];
  const label = ['=A1+B2-K1', '-M1 Pompa (yedek)', '+24V besleme (S7)', '-Q1', '-5,2', '-B1 RTD (Pt100)'];
  for (const s of evil) { assert.equal(toTsv([['a', s]]).includes("'" + s.slice(0, 4)), true, s); assert.deepEqual(parseTsv(toTsv([['a', s]])), [['a', s]], s); }
  for (const s of label) assert.equal(toTsv([[s]]), s);
  const row = { symbol: 'M1', address: '%I0.0', dataType: 'BOOL', comment: label[1], device: '-M1', dir: 'I', kind: 'DI' };
  const sc = scadaCsv({ stations: [] }, [row, { ...row, comment: evil[0] }], { all: true });
  assert.ok(sc.includes(',-M1 Pompa (yedek),'), sc); assert.ok(sc.includes(',"\'=HYPERLINK('), sc);
});
test('Tablo dışa aktarma (CSV) ve pano: çizimdeki formül metni etkisizleşir, geri alınca özgün metin döner', async () => {
  const M = await import('../src/table/model.js');
  const T = M.newTable(2, 2);
  M.setText(T, 0, 0, "'=cmd|x!A0"); M.setText(T, 0, 1, '-Q1'); M.setText(T, 1, 0, 'düz'); M.setText(T, 1, 1, '-5,2');
  const csv = M.toCsv(T);
  for (const c of csv.trim().split(/\r\n|;/)) assert.ok(!/^[=@+]|^-Q/.test(c), c);
  assert.deepEqual(M.parseGrid(csv), M.toGrid(T));
  assert.equal(M.clipCell('=WEBSERVICE(A1)'), "'=WEBSERVICE(A1)");
  assert.deepEqual(M.parseGrid(`${M.clipCell('=WEBSERVICE(A1)')}\t${M.clipCell('-Q1')}`, '\t'), [['=WEBSERVICE(A1)', '-Q1']]);
});
test('CSV Excel\'de açılıp XLSX kaydedilince koruma öneki çizime yazılmaz; gerçek kesme işareti korunur', async () => {
  const { diffTable } = await import('../src/xlsprofile.js'), { writeXlsx, readWorkbook } = await import('../src/xlsx.js');
  const vals = ['-M1 Pompa (yedek)', "'=F(1)", '-Q1 Fan (ana)'];
  const src = { editable: true, match: [['ad']], columns: [{ key: 'ad', label: 'ad', readOnly: true }, { key: 'acik', label: 'acik' }], rows: vals.map((v, i) => ({ key: i, ad: `-P${i}`, acik: v })) };
  const cells = [['ad', 'acik'], ...src.rows.map((r) => [csvGuard(r.ad), r.acik === "'=F(1)" ? r.acik : csvGuard(r.acik)])]; // Excel, CSV'deki ' işaretini metin sayar
  cells[3][1] = "'-Q1 Fan (yeni)";
  const d = diffTable(src, readWorkbook(writeXlsx([{ name: 'V', rows: cells }])).sheets[0].rows);
  assert.equal(d.matched, 3); assert.equal(d.readOnlyChanged, 0);
  assert.deepEqual(d.edits.map((e) => [e.key, e.value]), [[2, '-Q1 Fan (yeni)']]);
});
