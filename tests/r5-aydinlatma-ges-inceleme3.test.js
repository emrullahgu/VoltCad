// Üçüncü inceleme bulguları: AYDINLATMA ızgarasının hızı ve ince odalar, yük CSV'sinde binlik ayraç / tırnak, GESTEST ve
// GESRAPOR etiketlerinin arayüz dili, acil denetim iletisinde yinelenen tür adı, blok içindeki armatürlerin sayımı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { lumenCalc, gridLayout, MAX_LUM } from '../src/lighting.js';
import { parseLoadCsv } from '../src/pv/selfuse.js';
import { splitCsvLine, parseWeatherCsv } from '../src/pv/weather.js';
import { summaryLine, toFindings } from '../src/light/emergency.js';
import { addCatalog, setLang, setOutLang } from '../src/i18n.js';
import '../src/ext/pvcomm.js';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';
import { budget } from './_env.js';

const O = { toM: 1, H: 3, wp: 0.85, susp: 0, E: 500, P: 36, UF: 0.6, MF: 0.8 };
const inside = (x, y, r) => { let c = false; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > y) !== (r[j + 1] > y) && x < ((r[j] - r[i]) * (y - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) c = !c; return c; };

test('AYDINLATMA: Φ yazılırken ("4" → "4000") diyalog donmaz; tek odada aşırı armatür sayısı sonuç yerine uyarıdır', () => {
  const ring = [0, 0, 50, 0, 50, 40, 0, 40], t0 = performance.now();
  for (const phi of [4, 40, 400, 4000]) {
    const r = lumenCalc({ ...O, ring, phi }), N = Math.ceil((500 * 2000) / (phi * 0.6 * 0.8));
    assert.equal(r.N, N);
    if (N > MAX_LUM) { assert.equal(r.bad, 'çok'); assert.equal(r.points.length, 0); } else { assert.equal(r.bad, null); assert.ok(r.n >= N && r.Eavg >= 500); }
  }
  assert.ok(performance.now() - t0 < budget(1500), `${performance.now() - t0} ms`); // önceki sürüm: yalnız 400 lm için ≈ 5 s, 4 lm için dakikalar
});

test('ızgara: satır sayımı kaba kuvvetle aynı sonucu verir (en az armatür, aralık oranı ≤ 1,67)', () => {
  for (const [ring, N] of [[[0, 0, 10, 0, 10, 3, 4, 3, 4, 8, 0, 8], 13], [[0, 0, 12, 1, 9, 9, 3, 7], 21], [[0, 0, 8, 0, 8, 5, 0, 5], 7]]) {
    const xs = ring.filter((_, i) => !(i % 2)), ys = ring.filter((_, i) => i % 2);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    let best = Infinity, at = null;
    for (let nx = 1; nx <= 3 * N + 4; nx++) for (let ny = 1; ny <= 3 * N + 4 && nx * ny <= 2 * (3 * N + 4); ny++) {
      const sx = (x1 - x0) / nx, sy = (y1 - y0) / ny; let n = 0;
      for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) if (inside(x0 + sx * (i + 0.5), y0 + sy * (j + 0.5), ring)) n++;
      if (n < N) continue;
      const q = Math.max(sx / sy, sy / sx), s = n + (q > 1.67 ? 1000 : 0) + (q - 1) * 0.1;
      if (s < best) { best = s; at = [nx, ny, n]; }
      break;
    }
    const g = gridLayout(ring, [x0, y0, x1, y1], N);
    assert.deepEqual([g.nx, g.ny, g.points.length], at);
  }
});

test('ızgara: dış ölçüsünün küçük bölümünü dolduran koridorda (eğik, ince L) armatür sayısı 0 çıkmaz', () => {
  for (const ring of [[0, 0, 1.5, 0, 41.5, 40, 40, 40], [0, 0, 100, 0, 100, 1, 1, 1, 1, 100, 0, 100], [0, 0, 60, 60, 59, 61, -1, 1]]) {
    const r = lumenCalc({ ...O, ring, phi: 3000 });
    assert.ok(r.n >= r.N && r.Eavg >= 500, `${r.n} / ${r.N}`);
    assert.ok(r.points.every(([x, y]) => inside(x, y, ring)));
  }
});

test('yük CSV: tamsayı binlik ayraç sütun düzeyinde tanınır ("987", "1.234"); üç ondalıklı sayaç değeri bozulmaz', () => {
  const day = (f, head = 'Saat;kWh', s = ';') => parseLoadCsv(`${head}\n${Array.from({ length: 24 }, (_, i) => `${i}${s}${f(i)}`).join('\n')}`);
  const near = (r, v) => assert.ok(Math.abs(r.annual_kWh - v) < 1e-6 * v, `${r.annual_kWh} / ${v}`);
  const a = day((i) => (i < 12 ? '987' : '1.234')); near(a, 12 * (987 + 1234) * 365); assert.ok(a.warnings.some((w) => /binlik/.test(w)));
  near(day((i) => (i < 12 ? '1,234' : '1,234.5')), 12 * (1234 + 1234.5) * 365);
  const d = day((i) => (i < 12 ? '0.987' : '1.234')); near(d, 12 * (0.987 + 1.234) * 365); assert.deepEqual(d.warnings, []);
  near(day((i) => (i < 12 ? '0' : '1,234')), 12 * 1.234 * 365); // gece 0 kanıt sayılmaz
  near(day((i) => (i < 12 ? '12' : '1.25')), 12 * (12 + 1.25) * 365);
  const u = day(() => '1.234'); near(u, 24 * 1.234 * 365); assert.ok(u.warnings.some((w) => /üç hane/.test(w)));
});

test('CSV: tırnak içindeki ayraç alanı bölmez ("1,234.5" 1 kWh sayılmaz)', () => {
  assert.deepEqual(splitCsvLine('a, "1,234.5" ,"x ""y"""', ','), ['a', '1,234.5', 'x "y"']);
  const r = parseLoadCsv(`Hour,kWh\n${Array.from({ length: 24 }, (_, i) => `${i},"${i < 12 ? '987.5' : '1,234.5'}"`).join('\n')}`);
  assert.ok(Math.abs(r.annual_kWh - 12 * (987.5 + 1234.5) * 365) < 1e-3, String(r.annual_kWh));
  const w = parseWeatherCsv(`time,ghi,temp_air\n${Array.from({ length: 24 }, (_, i) => `2023-06-01 ${String(i).padStart(2, '0')}:00,"${i * 10},5","20,5"`).join('\n')}`, { lat: 39, lon: 32, tz: 3 });
  assert.equal(w.ghi[10], 100.5); assert.equal(w.tAir[10], 20.5);
  // ayraç ; ve her sütun ondalık virgüllü: virgül sayısı ayracı geçse de ayraç ; kalır
  const q = parseWeatherCsv(`ghi;dni;dhi;temp_air\n${Array.from({ length: 24 }, (_, i) => `${i * 10},5;${i},5;${i},5;20,5`).join('\n')}`, { lat: 39, lon: 32, tz: 3 });
  assert.equal(q.ghi[10], 100.5); assert.equal(q.tAir[10], 20.5);
});

test('ACILDENETIM: adsız alanın iletisinde tür adı yinelenmez; kullanıcının adı tırnakla korunur', () => {
  const c = [{ key: 'emin', ok: false, value: 0, limit: 1, label: 'x' }, { key: 'bant', ok: false }, { key: 'oran', ok: false }];
  const r = { kind: 'route', label: 'Kaçış yolu #130', width: 1.2, length: 5, Emin: 0, bandMin: 0, ratio: 1, checks: c };
  assert.match(summaryLine(r), /^Kaçış yolu #130 \(/);
  assert.match(summaryLine({ ...r, label: 'Koridor #2' }), /^Kaçış yolu Koridor #2 \(/);
  assert.match(toFindings([r])[0].message, /^Kaçış yolu #130:/);
  assert.match(toFindings([{ ...r, label: 'Koridor' }])[0].message, /^Kaçış yolu "Koridor":/);
});

test('GESTEST: künye, kutup, sonuç ve test adları arayüz dilinde', () => {
  const texts = [];
  const node = (tag, attrs, ...kids) => { const o = { attrs: attrs || {}, style: {}, kids: [], append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); }, replaceChildren(...k) { this.kids = []; this.append(...k); } }; o.append(...kids); return o; };
  const walk = (n) => { if (typeof n !== 'object') { texts.push(String(n)); return; } if (n.attrs?.title) texts.push(n.attrs.title); (n.kids || []).forEach(walk); };
  const doc = new CadDocument(), root = node('form');
  const project = { list: [], ext: { pvstrings: { v: 1, cur: 'a', designs: [{ id: 'a', name: 'A', module: { ...MOD }, inverter: { ...INV }, site: { ...SITE }, config: { ns: 18, np: 1, nInv: 1 } }] } } };
  const ed = { doc, sel: new Set() };
  setHost({ editor: ed, app: { message() {} }, doc, modelDoc: doc, h: node, $: () => null, project: () => project, saveProject() {}, unitMm: () => 1, toast() {}, fmt: String, openDlg: (b) => { b(root, () => {}, () => {}); return Promise.resolve(null); } });
  addCatalog('en', { 'Müşteri': 'Customer', 'doğru': 'correct', 'uygun değil': 'non-compliant', 'Kutup (polarite) testi': 'Polarity test', 'ikisinin büyüğü (Ns · Voc,STC · 1,25 ve Ns · Voc(Tmin))': 'greater of the two' });
  try { setLang('en', { persist: false }); setOutLang('en'); registry.actions[registry.commands.GESTEST](ed, {}); } finally { setLang('tr', { persist: false }); setOutLang(null); }
  walk(root);
  for (const s of ['Customer', 'correct', 'non-compliant', 'Polarity test', 'greater of the two']) assert.ok(texts.includes(s), s);
  for (const s of ['Müşteri', 'doğru', 'uygun değil', 'Kutup (polarite) testi']) assert.ok(!texts.includes(s), s);
});
