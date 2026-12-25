// En küçük XLSX yazıcı/okuyucu ve CSV (src/xlsx.js) + rapor XLSX çıktısı
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { unzipSync, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { writeXlsx, readWorkbook, toCsv, parseCsv, colName, cellRef, sheetName, xmlEscape, autoWidths, LIMITS } from '../src/xlsx.js';
import { readXlsx, parseXml } from '../src/catalog-import.js';
import { parseVform, buildReport, reportsXlsx, SOURCES } from '../src/reports.js';
import { examplePanel } from '../src/panel.js';

test('sütun adları ve hücre başvuruları', () => {
  assert.deepEqual([0, 25, 26, 51, 52, 701, 702, 16383].map(colName), ['A', 'Z', 'AA', 'AZ', 'BA', 'ZZ', 'AAA', 'XFD']);
  assert.equal(cellRef(0, 0), 'A1');
  assert.equal(cellRef(9, 27), 'AB10');
  const taken = new Set();
  assert.equal(sheetName('Pano: TP-1 [ana]/yedek?', taken), 'Pano  TP-1  ana  yedek'.replace(/\s+/g, ' '));
  assert.equal(sheetName('', taken), 'Sayfa');
  assert.equal(sheetName('sayfa', taken), 'sayfa (2)', 'büyük/küçük harf duyarsız teklik');
  assert.equal(sheetName('x'.repeat(40), taken).length, LIMITS.sheetName);
  assert.equal(xmlEscape('a<b>&"c"\u0001'), 'a&lt;b&gt;&amp;&quot;c&quot;');
  assert.deepEqual(autoWidths([['ab', 1.23456789], ['abcdef']]), [8, 8]);
});

test('XLSX zip yapısı: gerekli parçalar, içerik türleri, ilişkiler, paylaşılan dizgiler, stiller', () => {
  const bytes = writeXlsx([
    { name: 'Liste', rows: [['Ad', 'Miktar', 'Var'], ['Kablo <NYY>', 12.5, true], ['Buat', 3, false], [], ['Kablo <NYY>', -1e-7, null]], widths: [20, 10], autoFilter: true },
    { name: 'İkinci', rows: [['Şehir'], ['İzmir']], header: 1, styles: { 1: 2 } },
  ], { title: 'Deneme', date: new Date('2026-11-30T10:00:00Z') });
  assert.equal(bytes[0], 0x50); assert.equal(bytes[1], 0x4b, 'PK zip imzası');
  const files = unzipSync(bytes);
  const names = Object.keys(files).sort();
  assert.deepEqual(names, ['[Content_Types].xml', '_rels/.rels', 'docProps/app.xml', 'docProps/core.xml', 'xl/_rels/workbook.xml.rels', 'xl/sharedStrings.xml', 'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml'].sort());
  const txt = (p) => strFromU8(files[p]);
  for (const p of names) { assert.ok(txt(p).startsWith('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'), p); assert.ok(parseXml(txt(p)).children.length >= 1, p); }
  const ct = txt('[Content_Types].xml');
  assert.match(ct, /PartName="\/xl\/workbook.xml" ContentType="application\/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main\+xml"/);
  assert.match(ct, /PartName="\/xl\/worksheets\/sheet2.xml"/);
  assert.match(ct, /sharedStrings\+xml/);
  assert.match(txt('_rels/.rels'), /Target="xl\/workbook.xml"/);
  const rels = txt('xl/_rels/workbook.xml.rels');
  assert.match(rels, /Id="rId1"[^>]*Target="worksheets\/sheet1.xml"/);
  assert.match(rels, /Target="styles.xml"/);
  assert.match(rels, /Target="sharedStrings.xml"/);
  const wb = txt('xl/workbook.xml');
  assert.match(wb, /<sheet name="Liste" sheetId="1" r:id="rId1"\/><sheet name="İkinci" sheetId="2" r:id="rId2"\/>/);
  const sst = txt('xl/sharedStrings.xml');
  assert.match(sst, /count="8" uniqueCount="7"/, 'yinelenen dizgi bir kez (iki sayfa ortak tablo)');
  assert.match(sst, /<t>Kablo &lt;NYY&gt;<\/t>/);
  const s1 = txt('xl/worksheets/sheet1.xml');
  assert.match(s1, /<dimension ref="A1:C5"\/>/);
  assert.match(s1, /<c r="A1" s="1" t="s"><v>0<\/v><\/c>/, 'başlık kalın');
  assert.match(s1, /<c r="B2"><v>12.5<\/v><\/c>/, 'sayı hücresi');
  assert.match(s1, /<c r="B5"><v>-1e-7<\/v><\/c>/);
  assert.match(s1, /<c r="C2" t="b"><v>1<\/v><\/c>/);
  assert.match(s1, /<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"\/>/);
  assert.match(s1, /<col min="1" max="1" width="20.00" customWidth="1"\/>/);
  assert.match(s1, /<autoFilter ref="A1:C5"\/>/);
  assert.doesNotMatch(s1, /<row r="4">/, 'boş satır yazılmaz');
  assert.match(txt('xl/worksheets/sheet2.xml'), /<c r="A2" s="2" t="s">/, 'satır stili');
  assert.match(txt('xl/styles.xml'), /<cellXfs count="4">/);
  assert.match(txt('docProps/core.xml'), /<dc:title>Deneme<\/dc:title>.*2026-11-30T10:00:00Z/);
});

test('XLSX gidiş-dönüş: readXlsx / readWorkbook (paylaşılan dizgiler + sayfa XML)', () => {
  const rows = [['Rev.', 'Tarih', 'Açıklama'], ['A', '01.10.2026', 'İlk çıkış; "teslim"'], ['B', 45000, 'Değişiklik\nikinci satır']];
  const bytes = writeXlsx([{ name: 'Revizyonlar', rows }, { name: 'Boş', rows: [] }, { name: 'Sayılar', rows: [[1, 2.5, -3]] }]);
  const one = readXlsx(bytes);
  assert.deepEqual(one.sheets, ['Revizyonlar', 'Boş', 'Sayılar']);
  assert.deepEqual(one.rows, rows);
  const wb = readWorkbook(bytes);
  assert.equal(wb.sheets.length, 3);
  assert.deepEqual(wb.sheets[1].rows, []);
  assert.deepEqual(wb.sheets[2].rows, [[1, 2.5, -3]]);
  assert.throws(() => readWorkbook(new Uint8Array([1, 2, 3])), /XLSX okunamadı/);
});

test('CSV: Türkçe Excel (; ve ondalık virgül, BOM), tırnaklama ve geri okuma', () => {
  const rows = [['a;b', 'x"y', 1.5, -2, '', null, 'çok\nsatır'], [' boşluk', 'son']];
  const csv = toCsv(rows);
  assert.ok(csv.startsWith('﻿'));
  assert.equal(csv.split('\r\n')[0], '﻿"a;b";"x""y";1,5;-2;;;"çok\nsatır"');
  assert.deepEqual(parseCsv(csv), [['a;b', 'x"y', '1,5', '-2', '', '', 'çok\nsatır'], [' boşluk', 'son']]);
  assert.equal(toCsv([[1.5, 'a,b']], { sep: ',', bom: false }), '1.5,"a,b"');
  assert.deepEqual(parseCsv('a,b\n1,2\n'), [['a', 'b'], ['1', '2']], 'ayırıcı kestirimi');
  assert.deepEqual(parseCsv('a\tb\r\nc\td'), [['a', 'b'], ['c', 'd']]);
});

test('rapor XLSX: rapor başına sayfa, grup satırı stili, sayılar sayı, notlar', () => {
  const vf = (id) => parseVform(fs.readFileSync(new URL(`../forms/${id}.vform`, import.meta.url), 'utf8'), { sources: SOURCES }).form;
  const ctx = { project: { list: [examplePanel()] }, revisions: [{ rev: 'A', date: '01.10.2026', desc: 'İlk' }] };
  const reps = [buildReport(vf('pano-cetveli'), ctx), buildReport(vf('revizyon-listesi'), ctx), buildReport(vf('kablo-listesi'), ctx)];
  const bytes = reportsXlsx(reps, { title: 'Proje' });
  const wb = readWorkbook(bytes);
  assert.deepEqual(wb.sheets.map((s) => s.name), ['PANO CETVELLERİ', 'REVİZYON LİSTESİ', 'KABLO LİSTESİ']);
  const p = wb.sheets[0].rows;
  assert.equal(p[0][4], 'Pel (kW)');
  assert.equal(p[1][0], 'Pano TP-1 (4)');
  assert.equal(p[2][4], 0.8);
  assert.equal(p[2][6], 3.7, 'görünen hassasiyete yuvarlanır');
  assert.equal(p[6][1], 'Ara toplam');
  assert.equal(p[6][4], 11.48);
  assert.match(p.at(-1)[0], /^Not: Değerler pano cetveli/);
  assert.deepEqual(wb.sheets[1].rows[1].slice(0, 3), ['A', '01.10.2026', 'İlk']);
  assert.match(wb.sheets[2].rows.at(-1)[0], /şema ağı modülü/, 'yer tutucu notu');
  const s1 = strFromU8(unzipSync(bytes)['xl/worksheets/sheet1.xml']);
  assert.match(s1, /<c r="A2" s="2" t="s">/, 'grup satırı stili');
  assert.match(s1, /<c r="B7" s="1" t="s">/, 'ara toplam kalın');
  assert.doesNotMatch(s1, /<autoFilter/, 'gruplu raporda süzgeç yok');
  assert.match(strFromU8(unzipSync(bytes)['xl/worksheets/sheet2.xml']), /<autoFilter ref="A1:G2"\/>/);
});
