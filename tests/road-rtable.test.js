// road-rtable: r-tablosu veri modeli, içe aktarma, enterpolasyon (Dalga 4A). Plan §3.2 kabul ölçütleri.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FORMAT, CIE_BETA, CIE_TANG, RtableError, validateTable, parseCSV, toCSV, importTable,
  rAt, qAt, foldBeta, layoutFromLabel, luminanceTerm, q0Of, s1Of, s2Of, classifyS1, summarize, scaleToQ0, lambertTable,
} from '../src/road/rtable.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const near = (a, b, rel, msg) => assert.ok(Math.abs(a - b) <= Math.abs(b) * rel, `${msg ?? ''} ${a} ≈ ${b} (±${rel * 100}%)`);
const throwsCode = (fn, code) => assert.throws(fn, (e) => e instanceof RtableError && e.code === code, `beklenen hata ${code}`);

test('Lambert tablosu: r = (ρ/π)·cos³γ·10⁴ → q0 = ρ/π (%0,5), S1 = cos³(atan 2), S2 = 1', () => {
  for (const rho of [0.05, 0.15, 0.3, 0.8]) {
    const L = lambertTable(rho);
    // tablo değerleri tanıma uygun
    const i = CIE_TANG.indexOf(2);
    near(L.r[i][5], (rho / Math.PI) * Math.pow(5, -1.5) * 1e4, 1e-12);
    near(q0Of(L), rho / Math.PI, 0.005, `ρ=${rho} q0`);
    near(s1Of(L), Math.pow(5, -1.5), 1e-9, 'S1');
    near(s2Of(L), 1, 0.005, 'S2');
  }
});

// Bağımsız sayısal integral (bileşik Simpson) — q0Of'un kapalı biçim formülünü kullanmaz
const simpson = (fn, a, b, n = 20000) => {
  const h = (b - a) / n; let s = fn(a) + fn(b);
  for (let k = 1; k < n; k++) s += fn(a + k * h) * (k % 2 ? 4 : 2);
  return s * h / 3;
};
// Verilen q(β, t) ile CIE ızgarasında tablo kur: r = q·cos³γ·10⁴
const tableFromQ = (qFn, beta = CIE_BETA, tanGamma = CIE_TANG) => validateTable({
  format: FORMAT, olcek: 1e-4, beta: [...beta], tanGamma: [...tanGamma],
  r: tanGamma.map((tg) => beta.map((b) => qFn(b, tg) * Math.pow(1 + tg * tg, -1.5) * 1e4)),
});

test('q0: tanγ\'ya göre doğrusal (sabit olmayan) q için tam — eğim terimi sınanır', () => {
  const a = 0.05, b = 0.012;
  const tb = tableFromQ((_, tg) => a + b * tg);
  const tmax = 12;
  const num = simpson((x) => (a + b * x) * x * Math.pow(1 + x * x, -1.5), 0, tmax);
  const expected = num / (1 - 1 / Math.sqrt(1 + tmax * tmax));
  near(q0Of(tb), expected, 1e-6, 'q0 (doğrusal q)');
  // Lambert sabitinden belirgin farklı olmalı: eğim gerçekten hesaba giriyor
  assert.ok(Math.abs(q0Of(tb) - a) / a > 0.1);
  // azalan eğim de (q pozitif kaldığı sürece)
  const tb2 = tableFromQ((_, tg) => 0.2 - 0.01 * tg);
  const num2 = simpson((x) => (0.2 - 0.01 * x) * x * Math.pow(1 + x * x, -1.5), 0, tmax);
  near(q0Of(tb2), num2 / (1 - 1 / Math.sqrt(145)), 1e-6, 'q0 (azalan q)');
});

test('q0: β\'ya göre değişen q (β ve tanγ\'da doğrusal) — yamuk kuralı tam', () => {
  const a = 0.04, b = 0.01, c = 0.6;
  const tb = tableFromQ((beta, tg) => (a + b * tg) * (1 + c * beta / 180));
  const tInt = simpson((x) => (a + b * x) * x * Math.pow(1 + x * x, -1.5), 0, 12);
  const bInt = simpson((beta) => 1 + c * beta / 180, 0, 180) / 180; // = 1 + c/2
  near(q0Of(tb), tInt / (1 - 1 / Math.sqrt(145)) * bInt, 1e-6, 'q0 (β-değişken)');
  // düzgün olmayan q (t²) kaba ızgarada yaklaşık: %2 içinde
  const tb3 = tableFromQ((_, tg) => 0.02 + 0.001 * tg * tg);
  const num3 = simpson((x) => (0.02 + 0.001 * x * x) * x * Math.pow(1 + x * x, -1.5), 0, 12);
  near(q0Of(tb3), num3 / (1 - 1 / Math.sqrt(145)), 0.02, 'q0 (ikinci dereceden q)');
});

test('Lambert: kaba ve standart dışı ızgarada da q0 %0,5 içinde', () => {
  const L = lambertTable(0.2, { beta: [0, 90, 180], tanGamma: [0, 1, 3, 6, 12] });
  near(q0Of(L), 0.2 / Math.PI, 0.005);
});

test('Lambert yüzeyinde L = ρ·E/π (analitik değişmez)', () => {
  const rho = 0.25, L = lambertTable(rho);
  const I = 5000, H = 10;
  // Eh = I·cos³γ/H²; L = q·Eh = (ρ/π)·Eh — düğümde tam, düğümler arasında doğrusal enterpolasyon hatası ≈ %1 mertebesinde
  for (const [tg, tol] of [[0.75, 1e-9], [2, 1e-9], [0.8, 0.01], [5.2, 0.02]]) {
    const Eh = I * Math.pow(1 + tg * tg, -1.5) / (H * H);
    near(luminanceTerm(L, { beta: 33, tanG: tg, intensity: I, height: H }), rho * Eh / Math.PI, tol, `tanγ=${tg}`);
  }
  near(qAt(L, 10, 0.5), rho / Math.PI, 1e-9);
  assert.throws(() => luminanceTerm(L, { beta: 0, tanG: 0, intensity: 1, height: 0 }), RtableError);
});

// Elle kurulan küçük tablo: düğüm ve doğrusallık denetimi
const T = validateTable({
  format: FORMAT, beta: [0, 10, 180], tanGamma: [0, 1, 2],
  r: [[100, 200, 300], [50, 60, 70], [10, 20, null]], olcek: 1e-4,
});

test('enterpolasyon düğümlerde birebir', () => {
  T.tanGamma.forEach((g, i) => T.beta.forEach((b, j) => {
    const v = T.r[i][j] ?? 0;
    assert.equal(rAt(T, b, g, { raw: true }), v);
    assert.ok(Math.abs(rAt(T, b, g) - v * 1e-4) < 1e-15);
  }));
});

test('enterpolasyon iki düğüm arasında doğrusal (her iki eksende)', () => {
  // β yönünde: tanγ = 0, β = 0…10
  for (const f of [0.1, 0.25, 0.5, 0.9]) {
    assert.ok(Math.abs(rAt(T, 10 * f, 0, { raw: true }) - (100 + 100 * f)) < 1e-9);
    assert.ok(Math.abs(rAt(T, 0, f, { raw: true }) - (100 - 50 * f)) < 1e-9);
  }
  // ikinci dereceden fark sıfır: eşit aralıklı üç noktada orta = uçların ortalaması
  const a = rAt(T, 4, 0.3, { raw: true }), b = rAt(T, 4, 0.5, { raw: true }), c = rAt(T, 4, 0.7, { raw: true });
  assert.ok(Math.abs(b - (a + c) / 2) < 1e-9);
  // hücre içinde ikili doğrusal: merkez = dört köşe ortalaması
  assert.ok(Math.abs(rAt(T, 5, 0.5, { raw: true }) - (100 + 200 + 50 + 60) / 4) < 1e-9);
  // boş hücre 0 sayılır
  assert.ok(Math.abs(rAt(T, 180, 2, { raw: true })) < 1e-12);
});

test('β simetrisi: −β, 360−β aynı değer', () => {
  assert.equal(foldBeta(-30), 30);
  assert.equal(foldBeta(330), 30);
  assert.equal(foldBeta(540), 180);
  assert.equal(rAt(T, -7, 0.4), rAt(T, 7, 0.4));
  assert.equal(rAt(T, 353, 0.4), rAt(T, 7, 0.4));
});

test('tanγ > son eksen kuralı: zero (varsayılan) / clamp / error', () => {
  assert.equal(rAt(T, 0, 2.0001), 0);
  assert.equal(rAt(T, 0, 50, { outOfRange: 'zero' }), 0);
  assert.equal(rAt(T, 5, 3, { outOfRange: 'clamp', raw: true }), rAt(T, 5, 2, { raw: true }));
  throwsCode(() => rAt(T, 0, 3, { outOfRange: 'error' }), 'E_RANGE');
  throwsCode(() => rAt(T, 0, 1, { outOfRange: 'xyz' }), 'E_OPT');
  // son eksen değerinin kendisi tablo içindedir
  assert.equal(rAt(T, 0, 2, { raw: true }), 10);
  // negatif tanγ geçersiz
  throwsCode(() => rAt(T, 0, -0.1), 'E_TANG');
  // Lambert 0…12 tablosunda 12'nin hemen ötesi 0
  const L = lambertTable(0.1);
  assert.ok(rAt(L, 0, 12) > 0);
  assert.equal(rAt(L, 0, 12.01), 0);
});

test('qAt clamp: tablo dışında q son satırdaki değerde kalır (sınırsız büyümez)', () => {
  const L = lambertTable(0.2);
  const q = 0.2 / Math.PI;
  near(qAt(L, 0, 50, { outOfRange: 'clamp' }), q, 1e-9, 'q(50) clamp');
  near(qAt(L, 0, 12, { outOfRange: 'clamp' }), q, 1e-9);
  assert.equal(qAt(L, 0, 50), 0, 'zero kuralında 0');
  throwsCode(() => qAt(L, 0, 50, { outOfRange: 'error' }), 'E_RANGE');
});

test('rAt / luminanceTerm: sayı olmayan β, şiddet ve yükseklik reddedilir', () => {
  throwsCode(() => rAt(T, NaN, 1), 'E_BETA');
  throwsCode(() => rAt(T, undefined, 1), 'E_BETA');
  throwsCode(() => rAt(T, Infinity, 1), 'E_BETA');
  throwsCode(() => rAt(T, 0, NaN), 'E_TANG');
  throwsCode(() => luminanceTerm(T, { beta: undefined, tanG: 1, intensity: 100, height: 8 }), 'E_BETA');
  throwsCode(() => luminanceTerm(T, { beta: 0, tanG: 1, intensity: NaN, height: 8 }), 'E_INTENSITY');
  throwsCode(() => luminanceTerm(T, { beta: 0, tanG: 1, intensity: -1, height: 8 }), 'E_INTENSITY');
  throwsCode(() => luminanceTerm(T, { beta: 0, tanG: 1, height: 8 }), 'E_INTENSITY');
  throwsCode(() => luminanceTerm(T, { beta: 0, tanG: 1, intensity: 1, height: Infinity }), 'E_HEIGHT');
  assert.equal(luminanceTerm(T, { beta: 0, tanG: 0, intensity: 0, height: 8 }), 0);
});

// ------------------------------------------------------------------ CSV

const csvOf = (tb, delim = ',') => toCSV(tb).replace(/,/g, delim);

test('CSV gidiş-dönüş (virgül, noktalı virgül + ondalık virgül, sekme, devrik)', () => {
  const L = lambertTable(0.2);
  const back = parseCSV(toCSV(L));
  assert.deepEqual(back.beta, L.beta);
  assert.deepEqual(back.tanGamma, L.tanGamma);
  back.r.forEach((row, i) => row.forEach((v, j) => assert.ok(Math.abs(v - L.r[i][j]) < 1e-9)));
  assert.equal(back.dogrulandi, false, 'içe aktarılan tablo doğrulanmamış sayılır');

  const semi = '# ad: Deneme\n# q0: 0,07\ntanG;0;90;180\n0;100,5;90;80\n1;50;40;\n2;1;0,5;-\n';
  const s = parseCSV(semi);
  assert.equal(s.ad, 'Deneme');
  assert.equal(s.q0Beyan, 0.07);
  assert.equal(s.r[0][0], 100.5);
  assert.equal(s.r[1][2], null);
  assert.equal(s.r[2][2], null);

  const tab = parseCSV('x\t0\t180\n0\t10\t9\n2\t5\t4\n');
  assert.deepEqual(tab.beta, [0, 180]);

  // devrik: satırlar β, sütunlar tanγ (başlık en büyüğü ≤ 12)
  const tr = parseCSV('beta\\tanG,0,1,2\n0,100,50,10\n10,200,60,20\n180,300,70,\n');
  assert.deepEqual(tr.beta, [0, 10, 180]);
  assert.deepEqual(tr.tanGamma, [0, 1, 2]);
  assert.deepEqual(tr.r, T.r);
  assert.equal(tr.uyarilar.length, 0, 'etiketten okunan düzen uyarı vermez');
});

test('CSV düzeni başlık etiketinden okunur; sezgisel kural yalnız belirsiz etikette ve uyarıyla', () => {
  assert.equal(layoutFromLabel('tanγ\\β'), false);
  assert.equal(layoutFromLabel('tanG\\beta'), false);
  assert.equal(layoutFromLabel('β\\tanγ'), true);
  assert.equal(layoutFromLabel('Beta/TanG'), true);
  assert.equal(layoutFromLabel('tanG'), false);
  assert.equal(layoutFromLabel('beta'), true);
  assert.equal(layoutFromLabel('x'), null);
  assert.equal(layoutFromLabel(''), null);
  // normal düzen, β sütunları ≤ 12°: etiket sayesinde devrilmez
  const csv = 'tanG,0,5,10\n0,100,90,80\n1,50,45,40\n2,10,9,8\n3,5,4,3\n';
  const n = parseCSV(csv);
  assert.deepEqual(n.beta, [0, 5, 10]);
  assert.deepEqual(n.tanGamma, [0, 1, 2, 3]);
  assert.equal(n.uyarilar.length, 0);
  // devrik etiket, başlık > 12 olsa da devrik okunur
  const d = parseCSV('beta\\tanG,0,6,12,20\n0,100,50,10,1\n180,90,40,9,1\n');
  assert.deepEqual(d.beta, [0, 180]);
  assert.deepEqual(d.tanGamma, [0, 6, 12, 20]);
  // belirsiz etiket: sezgisel kural + uyarı (summarize'da da görünür)
  const h = parseCSV('x,0,5,10\n0,100,90,80\n1,50,45,40\n2,10,9,8\n');
  assert.deepEqual(h.tanGamma, [0, 5, 10]);
  assert.equal(h.uyarilar.length, 1);
  assert.ok(summarize(h).uyarilar.includes(h.uyarilar[0]));
  const h2 = parseCSV('x,0,90,180\n0,100,90,80\n1,50,45,40\n');
  assert.deepEqual(h2.beta, [0, 90, 180]);
  assert.equal(h2.uyarilar.length, 1);
  // opts.transposed etiketi ezer, uyarı yok
  const o = parseCSV(csv, { transposed: true });
  assert.deepEqual(o.beta, [0, 1, 2, 3]);
  assert.equal(o.uyarilar.length, 0);
});

test('bozuk CSV reddedilir: eksik satır, eksik hücre, metin hücre, negatif değer', () => {
  const L = lambertTable(0.2);
  const lines = toCSV(L).trim().split('\n');
  const hdrIdx = lines.findIndex((l) => l.startsWith('tanG'));
  // eksik satır (tanγ = 1.5 satırı düşürüldü)
  const dropRow = lines.filter((l) => !l.startsWith('1.5,')).join('\n');
  throwsCode(() => parseCSV(dropRow), 'E_MISSING_ROW');
  // ilk satır (tanγ = 0) düşürüldü
  const dropFirst = lines.filter((_, k) => k !== hdrIdx + 1).join('\n');
  throwsCode(() => parseCSV(dropFirst), 'E_TANG0');
  // eksik sütun (β = 45) düşürüldü
  const col = L.beta.indexOf(45) + 1;
  const dropCol = lines.map((l) => (l.startsWith('#') ? l : l.split(',').filter((_, k) => k !== col).join(','))).join('\n');
  throwsCode(() => parseCSV(dropCol), 'E_MISSING_COL');
  const missingOfErr = (fn) => { try { fn(); } catch (e) { return e; } return null; };
  // son satır (tanγ = 12) düşürüldü
  const dropLast = lines.filter((l) => !l.startsWith('12,')).join('\n');
  let e = missingOfErr(() => parseCSV(dropLast));
  assert.equal(e?.code, 'E_MISSING_ROW');
  assert.deepEqual(e.missing, [12]);
  assert.match(e.message, /12/);
  // son sütun (β = 180) düşürüldü
  const colEnd = L.beta.indexOf(180) + 1;
  const dropColEnd = lines.map((l) => (l.startsWith('#') ? l : l.split(',').filter((_, k) => k !== colEnd).join(','))).join('\n');
  e = missingOfErr(() => parseCSV(dropColEnd));
  assert.equal(e?.code, 'E_MISSING_COL');
  assert.deepEqual(e.missing, [180]);
  // üç iç satır (1.5, 2.5, 3.5) düşürüldü
  const drop3 = lines.filter((l) => !/^(1\.5|2\.5|3\.5),/.test(l)).join('\n');
  e = missingOfErr(() => parseCSV(drop3));
  assert.equal(e?.code, 'E_MISSING_ROW');
  assert.deepEqual(e.missing, [1.5, 2.5, 3.5]);
  // kesilmiş tablo (tanγ ≤ 6) da reddedilir; bilerek kesilmişse allowSubsetAxes ile kabul
  const cut = lines.filter((l) => { const m = /^([\d.]+),/.exec(l); return !m || Number(m[1]) <= 6; }).join('\n');
  throwsCode(() => parseCSV(cut), 'E_MISSING_ROW');
  assert.equal(parseCSV(cut, { allowSubsetAxes: true }).tanGamma.at(-1), 6);
  throwsCode(() => importTable(JSON.stringify({ ...L, tanGamma: L.tanGamma.slice(0, -1), r: L.r.slice(0, -1) })), 'E_MISSING_ROW');
  // eksik hücre
  const shortRow = lines.map((l, k) => (k === hdrIdx + 3 ? l.split(',').slice(0, -2).join(',') : l)).join('\n');
  throwsCode(() => parseCSV(shortRow), 'E_ROW_LEN');
  // metin hücre
  throwsCode(() => parseCSV('t,0,180\n0,10,abc\n1,5,4\n'), 'E_CELL');
  throwsCode(() => parseCSV('t,0,180\n0,10,1.2.3\n1,5,4\n'), 'E_CELL');
  // negatif
  throwsCode(() => parseCSV('t,0,180\n0,10,9\n1,-5,4\n'), 'E_NEG');
  // eksen hataları
  throwsCode(() => parseCSV('t,0,180\n0,10,9\nx,5,4\n'), 'E_AXIS_NUM');
  throwsCode(() => parseCSV('t,0,180\n0,10,9\n0,5,4\n'), 'E_AXIS_ORDER');
  throwsCode(() => parseCSV('t,0,x\n0,10,9\n1,5,4\n'), 'E_CSV_HEAD');
  throwsCode(() => parseCSV('t,0,180\n0,10,9\n'), 'E_CSV_SHORT');
  throwsCode(() => parseCSV('t,0,180\n0,0,9\n1,5,4\n'), 'E_R00');
});

test('hata iletileri yer tutucuları doldurulmuş, satır bilgili', () => {
  try { parseCSV('t,0,180\n0,10,9\n1,-5,4\n'); assert.fail('hata bekleniyordu'); } catch (e) {
    assert.match(e.message, /satır 3/);
    assert.doesNotMatch(e.message, /\{/);
    assert.equal(e.line, 3);
  }
});

test('validateTable: alan, biçim, ölçek, q0 denetimi', () => {
  throwsCode(() => validateTable(null), 'E_TYPE');
  throwsCode(() => validateTable({ beta: [0, 1] }), 'E_FIELDS');
  throwsCode(() => validateTable({ format: 'x/2', beta: [0, 1], tanGamma: [0, 1], r: [[1, 1], [1, 1]] }), 'E_FORMAT');
  throwsCode(() => validateTable({ beta: [0, 1], tanGamma: [0, 1], r: [[1, 1]] }), 'E_ROWS');
  throwsCode(() => validateTable({ beta: [0, 200], tanGamma: [0, 1], r: [[1, 1], [1, 1]] }), 'E_AXIS_RANGE');
  throwsCode(() => validateTable({ beta: [0, 1], tanGamma: [0, 1], r: [[1, '2'], [1, 1]] }), 'E_CELL');
  throwsCode(() => validateTable({ beta: [0, 1], tanGamma: [0, 1], r: [[1, NaN], [1, 1]] }), 'E_CELL');
  throwsCode(() => validateTable({ beta: [0, 1], tanGamma: [0, 1], r: [[1, 1], [1, 1]], olcek: 0 }), 'E_SCALE');
  throwsCode(() => validateTable({ beta: [0, 1], tanGamma: [0, 1], r: [[1, 1], [1, 1]], q0Beyan: -1 }), 'E_Q0');
  const ok = validateTable({ beta: [0, 1], tanGamma: [0, 1], r: [[1, 1], [1, 1]] });
  assert.equal(ok.format, FORMAT);
  assert.equal(ok.olcek, 1e-4);
  assert.equal(ok.dogrulandi, false);
});

test('importTable: JSON ve CSV; JSON içe aktarımı doğrulandı bayrağını sıfırlar', () => {
  const L = lambertTable(0.3);
  const j = importTable(JSON.stringify(L), { fileName: 'r.json' });
  assert.equal(j.dogrulandi, false);
  assert.deepEqual(j.r, L.r);
  const c = importTable('﻿' + toCSV(L), { fileName: 'r.csv' });
  assert.deepEqual(c.beta, L.beta);
  throwsCode(() => importTable('{bozuk', { fileName: 'x.json' }), 'E_JSON');
});

test('özet, sınıflandırma ve q0 ölçekleme', () => {
  assert.equal(classifyS1(0.3), 'R1');
  assert.equal(classifyS1(0.6), 'R2');
  assert.equal(classifyS1(1.1), 'R3');
  assert.equal(classifyS1(1.5), 'R4');
  assert.equal(classifyS1(0.3, 'C'), 'C1');
  assert.equal(classifyS1(0.5, 'C'), 'C2');
  assert.equal(classifyS1(NaN), null);
  throwsCode(() => classifyS1(1, 'Z'), 'E_OPT');

  const L = lambertTable(0.2);
  const s = summarize({ ...L, dogrulandi: false });
  near(s.q0, 0.2 / Math.PI, 0.005);
  assert.ok(Math.abs(s.q0Fark) < 0.005);
  assert.ok(s.uyarilar.some((u) => /doğrulanmadı/.test(u)));

  const sc = scaleToQ0(L, 0.07);
  near(q0Of(sc), 0.07, 1e-9);
  near(s1Of(sc), s1Of(L), 1e-12, 'S1 ölçekten bağımsız');
  near(s2Of(sc), s2Of(L), 1e-9, 'S2 ölçekten bağımsız');
});

test('şema dosyası geçerli JSON ve modelle aynı alanlar', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(here, '..', 'src', 'road', 'rtable-schema.json'), 'utf8'));
  assert.equal(schema.properties.format.const, FORMAT);
  const keys = Object.keys(validateTable(lambertTable(0.1))).sort();
  assert.deepEqual(Object.keys(schema.properties).sort(), keys);
  for (const k of schema.required) assert.ok(keys.includes(k));
});

test('depoda r-tablosu değeri dağıtılmaz (yalnız şema)', () => {
  const dir = path.join(here, '..', 'src', 'road');
  const files = fs.readdirSync(dir).filter((f) => /rtable/i.test(f));
  for (const f of files) {
    if (!f.endsWith('.json')) continue;
    const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    assert.ok(!Array.isArray(j.r), `${f} tablo verisi içermemeli`);
  }
  assert.equal(CIE_BETA.length, 20);
  assert.equal(CIE_TANG.length, 29);
});

// Kullanıcı kendi lisanslı R3 tablosunu yerelde verirse (VOLTCAD_RTABLE_R3=<csv|json yolu>), q0/S1/S2 TEDAŞ
// Çizelge 7 değerleriyle karşılaştırılır. Beklenen değerler VOLTCAD_RTABLE_R3_REF=<json> ile verilir:
// {"q0":…, "S1":…, "S2":…, "tol":0.05}. Telif nedeniyle ne tablo ne çizelge depoda yer alır.
const R3 = process.env.VOLTCAD_RTABLE_R3;
const R3_REF = process.env.VOLTCAD_RTABLE_R3_REF;
test('kullanıcı R3 tablosu: q0/S1/S2 TEDAŞ Çizelge 7 ile', { skip: !(R3 && fs.existsSync(R3)) && 'R3 tablosu verilmedi (VOLTCAD_RTABLE_R3)' }, () => {
  const tb = importTable(fs.readFileSync(R3, 'utf8'), { fileName: R3 });
  const s = summarize(tb);
  assert.equal(s.sinifR, 'R3', `S1=${s.s1}`);
  if (R3_REF && fs.existsSync(R3_REF)) {
    const ref = JSON.parse(fs.readFileSync(R3_REF, 'utf8'));
    const tol = ref.tol ?? 0.05;
    if (ref.q0 != null) near(s.q0, ref.q0, tol, 'q0');
    if (ref.S1 != null) near(s.s1, ref.S1, tol, 'S1');
    if (ref.S2 != null) near(s.s2, ref.S2, tol, 'S2');
  }
});
