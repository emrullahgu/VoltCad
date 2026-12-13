// Formül motoru işlev vektörlerini (tests/formula-vectors.js) bir hesap tablosu programında doğrulamak için yardımcı.
//   node tools/formula-vectors.mjs yaz <çıktı.xlsx>          vektörleri ÖNBELLEKSİZ formül olarak yazar (program
//                                                            yeniden hesaplamak zorunda kalır); sayfa A1:E8 test verisi
//   node tools/formula-vectors.mjs karsilastir <sonuç.json>  programın G sütunu sonuçlarını vektörler ve motorla karşılaştırır
// Excel (Windows) için sonuç dosyası: tools/formula-excel-check.ps1. Ayrıntı: docs/features/formula.md "Doğrulama".
import { writeFileSync, readFileSync } from 'node:fs';
import { VECTORS } from '../tests/formula-vectors.js';
import { SHEET, FCOL, evalOnSheet, plain } from '../tests/formula-fixture.js';
import { parse, toText } from '../src/formula/parser.js';
import { writeXlsx } from '../src/xlsx.js';

const [cmd, file] = process.argv.slice(2);
if (cmd === 'yaz' && file) {
  const rows = [];
  for (let i = 0; i < Math.max(VECTORS.length, SHEET.length); i++) {
    const row = [];
    for (let c = 0; c < FCOL; c++) row.push(SHEET[i]?.[c] ?? null);
    if (i < VECTORS.length) row.push({ f: toText(parse(VECTORS[i][0]), { xlsx: true }), v: null });
    rows.push(row);
  }
  writeFileSync(file, writeXlsx([{ name: 'Vektorler', rows, header: 0 }]));
  console.log(`${VECTORS.length} vektör yazıldı: ${file}`);
} else if (cmd === 'karsilastir' && file) {
  // sonuç: [{n: "1.5"} | {s: "metin"} | {b: true} | {e: "-2146826281"} | {z: 1}] (Excel Value2 hata kodları)
  const EM = { '-2146826281': '#DIV/0!', '-2146826246': '#N/A', '-2146826259': '#NAME?', '-2146826288': '#NULL!', '-2146826252': '#NUM!', '-2146826265': '#REF!', '-2146826273': '#VALUE!' };
  const res = JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
  const conv = (x) => (x.e != null ? { error: EM[x.e] || x.e } : x.b != null ? x.b : x.n != null ? Number(x.n) : x.z ? null : x.s);
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b) || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(a)));
  let bad = 0;
  VECTORS.forEach(([f, exp], i) => {
    const got = conv(res[i] || {});
    const mine = plain(evalOnSheet(f, i));
    if (!eq(got, exp) || !eq(mine, got)) { bad++; console.log(`${i + 1}: ${f} | program: ${JSON.stringify(got)} | vektör: ${JSON.stringify(exp)} | motor: ${JSON.stringify(mine)}`); }
  });
  console.log(`${VECTORS.length} vektör, ${bad} uyuşmazlık`);
  process.exitCode = bad ? 1 : 0;
} else {
  console.log('kullanım: node tools/formula-vectors.mjs yaz <çıktı.xlsx> | karsilastir <sonuç.json>');
  process.exitCode = 2;
}
