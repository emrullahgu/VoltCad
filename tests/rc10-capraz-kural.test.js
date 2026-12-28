// Çapraz kontrol — karşılaştırma kuralları: eşit yazılışlar, yuvarlama payı, yinelenen ve numarası değişen linye, eksik pano, kuşkulu okuma, sayılı özet cümlesi.
import test from 'node:test';
import assert from 'node:assert/strict';
import { crossCheck } from '../src/crosscheck/index.js';
import { Sheet, mk, tr } from './rc10-capraz-ortak.test.js';

const HEAD = ['No', 'Açıklama', 'Güç (kW)', 'Koruma', 'KAK (mA)', 'Kablo'];
const rowOf = (r) => [r.no, r.desc, tr(r.P), `${r.curve}${r.In}`, String(r.rcd), `${r.cores}x${tr(r.S)}`];
const board = (name, n = 8, seed = 3) => mk(name, n, seed).rows.map(rowOf);
/** Cetvel ve şema: satır [no, açıklama, güç, koruma, KAK, kablo], hücreler istenen yazılışla verilir */
function schedule(sh, name, rows, x, head = HEAD) { sh.T(`${name} YÜKLEME CETVELİ`, x, 3, { h: 1.5 }); sh.grid(x, 0, [6, 24, 12, 14, 14, 24], [head, ...rows]); }
function diagram(sh, name, rows, x, unit = ' kW') {
  sh.T(`${name} TEK HAT ŞEMASI`, x, 212, { h: 1.5 }); sh.L(x, 200, x + rows.length * 26, 200);
  rows.forEach((r, i) => { const q = x + 7 + i * 26; sh.L(q, 200, q, 176); sh.T(r[0], q, 173, { ha: 1 }); [r[3], /^\d+$/.test(r[4]) ? `${r[4]} mA` : r[4], r[5], /[A-Z]/i.test(r[2]) ? r[2] : r[2] + unit, r[1].slice(0, 11)].forEach((s, k) => s && sh.T(s, q + 0.8, 194 - k * 3)); });
}
const run = (fn) => { const sh = new Sheet(); fn(sh); return crossCheck(sh.doc); };
const pair = (a, b, name = 'DP-1') => run((sh) => { schedule(sh, name, a, 0); diagram(sh, name, b, 0); });
const copy = (rows) => rows.map((r) => [...r]);
const item = (a, field, circuit) => a.items.filter((x) => x.field === field && x.circuit === circuit);
const texts = (a) => a.conflicts.map((c) => c.message);
/** Özet cümlesi hiçbir zaman sayısız değildir ve sayılar maddelerle tutar */
function counted(a) {
  const n = a.items.filter((x) => x.outcome !== 'unknown').length, m = a.items.length - n;
  assert.equal(a.summary.compared, n); assert.equal(a.summary.unknown, m); assert.equal(a.summary.conflicts, a.conflicts.length);
  if (n) assert.ok(a.text.includes(`${n} madde karşılaştırıldı, ${m} madde karşılaştırılamadı`), a.text);
  else assert.ok(!/Çelişki yok/.test(a.text), a.text);
  if (a.items.some((x) => ['shifted', 'systematic', 'partial', 'doubtful', 'twins'].includes(x.reason))) assert.match(a.text, /okuma kuşkulu/);
  return a;
}

test('ayrı yazılan eşit değerler: çelişki yok, madde "aynı" sayılır', () => {
  const base = board('DP-1'), i = 2; // 3. linye
  const same = [
    ['P', 2, '1,2', '1200 W'], ['P', 2, '1,2', '1.2 kW'], ['P', 2, '1,20', '1,2 kW'], ['P', 2, '0,1', '0,09 kW'],
    ['In', 3, 'C16', '16A C'], ['In', 3, 'C16A', 'C 16'], ['In', 3, '1x16A', 'C16'], ['In', 3, '3x40/25 A', '3x25 A'], ['In', 3, 'C16A-6kA', 'C16'],
    ['section', 5, '3x2,5', '3x2.5 mm²'], ['section', 5, '3x2,5 NYM', 'NYM 3x2,5'], ['section', 5, '3x2,5', '2x2,5+2,5'], ['section', 5, '3x2,5', '2x2,5+TT'], ['section', 5, '3G2,5', '3x2,5'],
    ['rcd', 4, '30', '0,03 A'], ['rcd', 4, '30', '4x25A 30mA'], ['rcd', 4, '300', '300mA'],
  ];
  for (const [f, k, x, y] of same) {
    const a = copy(base), b = copy(base);
    a[i][k] = x; b[i][k] = y;
    const q = counted(pair(a, b));
    assert.deepEqual(texts(q), [], `${x} ~ ${y}`);
    assert.deepEqual(item(q, f, '3').map((z) => z.outcome), ['same'], `${x} ~ ${y}`);
  }
});

test('gerçekten ayrı değer "aynı" sayılmaz', () => {
  const base = board('DP-1'), i = 2;
  for (const [f, k, x, y] of [['P', 2, '1,2', '1,3 kW'], ['P', 2, '0,1', '0,2 kW'], ['P', 2, '2', '1,8 kW'], ['P', 2, '1200', '1,2 kW'], ['In', 3, 'C16', 'C20'], ['In', 3, '3x40/25 A', '3x40 A'], ['curve', 3, 'B16', 'C16'], ['section', 5, '3x2,5', '3x4'], ['section', 5, '3x2,5', '5x2,5'], ['rcd', 4, '30', '300 mA']]) {
    const a = copy(base), b = copy(base);
    a[i][k] = x; b[i][k] = y;
    const q = counted(pair(a, b)), got = item(q, f, '3').map((z) => z.outcome);
    assert.ok(!got.includes('same'), `${x} / ${y}: ${got}`);
    // gövde akımı olabilecek sayı (3x40/25 ↔ 3x40): karşılaştırılamaz, ne aynı ne çelişki
    assert.deepEqual(got, [y === '3x40 A' ? 'unknown' : 'conflict'], `${x} / ${y}`);
    assert.ok(q.conflicts.every((c) => c.circuit === '3'), texts(q).join('\n'));
  }
});

test('yinelenen numara: hangi satır olduğu seçilmez', () => {
  const a = board('DP-1'), b = copy(a);
  a[4][0] = '4'; // 5. linye de 4 yazılmış
  const q = counted(pair(a, b));
  assert.ok(q.items.some((x) => x.reason === 'duplicate' && x.circuit === '4') || q.conflicts.some((c) => c.field === 'no' && c.circuit === '5'), q.text);
  assert.ok(q.conflicts.every((c) => ['no', 'circuit'].includes(c.field)), texts(q).join('\n'));
});

test('bir yerde numarası değişen linye: tek çelişki, değerleri karıştırılmaz', () => {
  const a = board('DP-1'), b = copy(a);
  b[4][0] = '15';
  const q = counted(pair(a, b));
  assert.equal(q.conflicts.length, 1, texts(q).join('\n'));
  assert.equal(q.conflicts[0].field, 'no');
  assert.match(q.conflicts[0].message, /15/);
});

test('bir belgede bir sıra kayan numaralar: kuşkulu denir, linye linye çelişki sıralanmaz', () => {
  const a = board('DP-1', 9), b = copy(a);
  b.forEach((r, i) => { r[0] = String(i + 2); });
  const q = counted(pair(a, b));
  assert.ok(q.conflicts.every((c) => ['circuit', 'no'].includes(c.field)), texts(q).join('\n'));
  assert.ok(q.items.some((x) => x.reason === 'shifted'), q.text);
  assert.ok(!/Çelişki yok/.test(q.text) || /okuma kuşkulu/.test(q.text));
});

test('iki linyenin değerleri gerçekten yer değiştirmişse bildirilir', () => {
  const a = board('DP-1'), b = copy(a);
  a[1][3] = 'C32'; b[1][3] = 'C25'; a[2][3] = 'C25'; b[2][3] = 'C32';
  assert.deepEqual(counted(pair(a, b)).conflicts.map((c) => `${c.field} ${c.circuit}`).sort(), ['In 2', 'In 3']);
});

test('bütün pano öteki belgede yoksa söylenir; öbür panolar karşılaştırılır', () => {
  const one = board('DP-1'), two = board('DP-2', 6, 5);
  const q = counted(run((sh) => { schedule(sh, 'DP-1', one, 0); schedule(sh, 'DP-2', two, 200); diagram(sh, 'DP-1', one, 0); }));
  assert.deepEqual(q.conflicts.filter((c) => c.board !== 'DP-2'), []);
  assert.ok(q.items.some((x) => x.board === 'DP-2' && (x.outcome === 'conflict' || x.reason === 'absent')), JSON.stringify(q.items.filter((x) => x.board === 'DP-2').slice(0, 3)));
  assert.ok(!q.items.some((x) => x.board === 'DP-2' && x.outcome === 'same'));
});

test('belgenin yarısı okunmamışsa tek tek "eksik linye" denmez', () => {
  const a = board('DP-1', 12), b = a.slice(0, 6);
  const q = counted(pair(a, b));
  assert.deepEqual(texts(q), []);
  assert.ok(q.items.filter((x) => x.reason === 'partial').length >= 6);
  const one = counted(pair(a, a.slice(0, 11))); // tek eksik linye bildirilir
  assert.deepEqual(one.conflicts.map((c) => `${c.field} ${c.circuit}`), ['circuit 12']);
});

test('bir sütun baştan sona ayrıysa sütun kuşkuludur, sekiz çelişki değildir', () => {
  const a = board('DP-1', 10), b = copy(a);
  b.forEach((r) => { r[2] = tr(+r[2].replace(',', '.') * 0.6); }); // talep gücü yazılmış
  const q = counted(pair(a, b));
  assert.deepEqual(texts(q), []);
  assert.ok(q.items.filter((x) => x.reason === 'systematic').length >= 8);
});

test('imkânsız sütun (birimi yanlış) okunamadı sayılır', () => {
  const a = board('DP-1', 8), b = copy(a);
  a.forEach((r) => { r[2] = String(Math.round(+r[2].replace(',', '.') * 1000)); }); // başlık kW, değerler W
  const q = counted(pair(a, b));
  assert.deepEqual(texts(q), []);
  assert.ok(!q.items.some((x) => x.field === 'P' && x.outcome === 'same'));
});

test('ortak bilgi yoksa ya da çizim boşsa "çelişki yok" denmez', () => {
  counted(run(() => {}));
  counted(run((sh) => schedule(sh, 'DP-1', board('DP-1'), 0)));
  counted(run((sh) => { schedule(sh, 'DP-1', board('DP-1'), 0); diagram(sh, 'DP-7', board('DP-7', 6, 9), 0); }));
});
