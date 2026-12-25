// CSV çıktısının ortak kuralları: ayırıcı/ondalık belge diline göre, formül koruması, gidiş-dönüş, büyük tablo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { csvGuard, csvUnguard, csvRow, csvSep } from '../src/csvout.js';
import { setOutLang, LANGS } from '../src/i18n.js';
import { toCsv as pToCsv, parseCsv as pParse, csvNum } from '../src/prices.js';
import { toCsv as xToCsv, parseCsv as xParse } from '../src/xlsx.js';
import { parseCsv as tParse, selectivityCsv } from '../src/tcc/tables.js';
import { boqCsv } from '../src/boq.js';
import { precheckCsv } from '../src/precheck.js';
import { bomCsv } from '../src/cabinet.js';

/** VoltCAD ayrıştırıcılarından bağımsız RFC 4180 okuyucu */
function rfc(text, sep) {
  const out = [[]]; let c = '', i = 0; const s = text.replace(/^\ufeff/, '');
  while (i < s.length) {
    if (s[i] === '"' && c === '') { i++; for (;;) { if (s[i] === '"' && s[i + 1] === '"') { c += '"'; i += 2; } else if (s[i] === '"') { i++; break; } else c += s[i++]; } assert.ok(i >= s.length || s[i] === sep || s[i] === '\r', 'tırnaktan sonra ayraç'); continue; }
    if (s[i] === sep) { out.at(-1).push(c); c = ''; i++; } else if (s[i] === '\r') { out.at(-1).push(c); c = ''; out.push([]); i += 2; } else c += s[i++];
  }
  if (c || out.at(-1).length) out.at(-1).push(c); else out.pop();
  return out;
}
const withLang = (l, fn) => { setOutLang(l); try { return fn(); } finally { setOutLang(null); } };
const live = (c) => /^[\s]*[=+\-@]/.test(c) && !/^\s*[+-]?[\d.,]+\s*%?$/.test(c) && !/^\s*[-+]+\s*$/.test(c);

test('formül koruması: çalışabilecek metin, sayı ve IEC 81346 etiketleri', () => {
  for (const s of ['=1+1', '+A1', '-F2', '=A1+K1-F2', '@SUM(A1)', '\t=1', '\r=1', '  =1', '\uff1d1+1', '=HYPERLINK("http://x";"y")', '-2+3+cmd|\' /C calc\'!A0', '-1+1', '+90 212 555-A']) {
    assert.equal(csvGuard(s), "'" + s); assert.equal(csvUnguard(csvGuard(s)), s);
  }
  for (const s of ['-12,5', '-12.5', '+3 %', '-1.234,50', '1e-5', '-1,2E+3', '-', '—', 'F2', '', "'tırnak", "5'lik"]) { assert.equal(csvGuard(s), s); assert.equal(csvUnguard(s), s); }
});

test('ayırıcı ve ondalık belge dilinden; bağımsız okuyucuda sütunlar kaymaz', () => {
  for (const { code } of LANGS) withLang(code, () => {
    const dot = ['en', 'zh-CN', 'ja', 'ko', 'ar'].includes(code);
    assert.equal(csvSep(), dot ? ',' : ';', code);
    for (const f of [pToCsv, xToCsv]) {
      const rows = rfc(f([['a;b', 'c,d', 'e"f', 'g\r\nh', -1.5], ['=1+1', '-F2', csvNum(1234567.891), '', 0.25]]), csvSep());
      assert.deepEqual(rows, [['a;b', 'c,d', 'e"f', 'g\r\nh', dot ? '-1.5' : '-1,5'], ["'=1+1", "'-F2", dot ? '1234567.89' : '1234567,89', '', dot ? '0.25' : '0,25']], code);
    }
  });
});

test('görünmez yön işaretli ve satır başlı CSV metinleri bağımsız okuyucuda güvenli kalır', () => {
  const row = ['\u200f=1+1', '\u200b@SUM(A1)', '\n+X', '\u061c-F2', '\tA', "'-12,5", 'İş لوحة Щит 电缆'];
  for (const lang of ['tr', 'en']) withLang(lang, () => {
    const csv = xToCsv([row]);
    assert.deepEqual(rfc(csv, csvSep())[0], [...row.slice(0, 5).map((v) => "'" + v), ...row.slice(5)]);
    assert.deepEqual(xParse(csv), [row]);
  });
});

test('gidiş-dönüş: içe aktarma koruma işaretini geri alır', () => {
  const rows = [['Etiket', 'Ad'], ['-F2', '=A1+K1'], ['@x', 'düz']];
  for (const l of ['tr', 'en']) withLang(l, () => {
    assert.deepEqual(pParse(pToCsv(rows)), rows); assert.deepEqual(xParse(xToCsv(rows)), rows); assert.deepEqual(tParse(pToCsv(rows)).rows, rows);
    assert.deepEqual(tParse(selectivityCsv([{ up: '-Q1', down: '-F2', Is_kA: 1.5, source: 'a;b', date: '2026' }])).rows[1], ['-Q1', '-F2', l === 'tr' ? '1,5' : '1.5', '', 'a;b', '2026']);
  });
});

test('metraj / ön kontrol / pano BOM: kötü metin formül olarak çıkmaz, boş liste geçerli', () => {
  const evil = '=cmd|\' /C calc\'!A0';
  for (const l of ['tr', 'en', 'ar', 'ru']) withLang(l, () => {
    const files = [boqCsv({ rows: [{ grp: evil, item: '-F2', qty: 1234.5678, unit: 'm', note: '+x' }], notes: [evil] }),
      precheckCsv({ items: [{ cat: 'x', code: 'C', severity: 'error', message: evil, refs: { panel: '-A1' }, fix: '@y' }] })];
    for (const f of files) { const R = rfc(f, csvSep()); assert.ok(R.length > 1); assert.equal(R.flat().filter(live).length, 0, JSON.stringify(R)); }
    assert.ok(rfc(files[0], csvSep())[1].includes(csvSep() === ';' ? '1234,568' : '1234.568'));
    assert.equal(rfc(boqCsv({ rows: [], notes: [] }), csvSep())[0].length, 5);
  });
  assert.equal(typeof bomCsv, 'function');
});

test('binlerce satır: doğru sayıda satır, makul süre', () => {
  const rows = Array.from({ length: 50000 }, (_, i) => [i, `Kablo ${i}`, i / 7, '-F' + i]);
  const t0 = Date.now(), out = xToCsv(rows);
  assert.equal(xParse(out).length, 50000); assert.ok(Date.now() - t0 < 5000);
  assert.equal(csvRow(['a', 'b']), 'a;b');
});
