// Dördüncü inceleme bulguları: olanaksız armatür sayısı, yük / iklim CSV'sinde binlik ayraç, tırnak ve ayraç seçimi,
// belirsiz "1.234" değerinin sorulması, GESTEST / GESRAPOR etiketlerinin dili, acil denetim iletisinde yinelenen tür adı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { lumenCalc, MAX_LUM } from '../src/lighting.js';
import { parseLoadCsv } from '../src/pv/selfuse.js';
import { splitCsvLine, parseWeatherCsv } from '../src/pv/weather.js';
import { summaryLine, toFindings } from '../src/light/emergency.js';
import { addCatalog, setLang, setOutLang } from '../src/i18n.js';
import '../src/ext/pvcomm.js';
import '../src/ext/pvelec.js';
import { yieldStore } from '../src/ext/pvyield.js';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';

const day = (f, head = 'Saat;kWh', s = ';', o = {}) => parseLoadCsv(`${head}\n${Array.from({ length: 24 }, (_, i) => `${i}${s}${f(i)}`).join('\n')}`, o);
const near = (a, v) => assert.ok(Math.abs(a - v) <= 1e-9 * Math.abs(v) + 1e-9, `${a} / ${v}`);

test('AYDINLATMA: tek odada MAX_LUM üstü armatür hesaplanmaz, hata verir (Φ yarım yazılmış)', () => {
  // N = E·A/(Φ·UF·MF) = 500·100/(5·0,6·0,8) = 20 833 > 20 000
  const r = lumenCalc({ ring: [0, 0, 10, 0, 10, 10, 0, 10], toM: 1, H: 3, wp: 0.85, susp: 0, E: 500, phi: 5, P: 36, UF: 0.6, MF: 0.8 });
  assert.equal(MAX_LUM, 20000);
  assert.equal(r.errors.length, 1); assert.equal(r.N, null); assert.equal(r.points.length, 0);
});

test('yük CSV: binlik ayraç yalnız kesin kanıtla binlik sayılır', () => {
  let r = day((i) => (i < 12 ? '1,234' : '1,234.5')); near(r.annual_kWh, 12 * (1234 + 1234.5) * 365); assert.ok(r.warnings.some((w) => /binlik ayraç sayıldı/.test(w)));
  r = day((i) => (i < 12 ? '987,5' : '1.234')); near(r.annual_kWh, 12 * (987.5 + 1234) * 365); // öbür işaret ondalık → nokta binlik
  r = day((i) => (i < 12 ? '1.234' : '1.234.567')); near(r.annual_kWh, 12 * (1234 + 1234567) * 365);
  // ondalık olduğu kesin: sorulmaz, uyarılmaz
  for (const [a, b, va, vb] of [['0.987', '1.234', 0.987, 1.234], ['0,000', '1,234', 0, 1.234], ['12', '1.25', 12, 1.25], ['12.5', '1.234', 12.5, 1.234], ['1234', '1.234', 1234, 1.234]]) {
    r = day((i) => (i < 12 ? a : b)); near(r.annual_kWh, 12 * (va + vb) * 365); assert.equal(r.ambiguous, null, `${a} ${b}`); assert.deepEqual(r.warnings, []);
  }
});

test('yük CSV: "987" / "12" ile "1.234" gerçekten belirsiz — sessizce seçilmez, ambiguous döner; kullanıcı seçimi uygulanır', () => {
  for (const [a, v] of [['987', 987], ['12', 12]]) {
    const f = (i) => (i < 12 ? a : '1.234'), r = day(f);
    assert.deepEqual(r.ambiguous, { sep: '.', sample: '1.234' }); assert.ok(r.warnings.some((w) => /belirsiz/.test(w)));
    near(day(f, undefined, ';', { thousands: '.' }).annual_kWh, 12 * (v + 1234) * 365);
    const d = day(f, undefined, ';', { thousands: false }); near(d.annual_kWh, 12 * (v + 1.234) * 365); assert.equal(d.ambiguous, null); assert.deepEqual(d.warnings, []);
  }
  assert.ok(day(() => '1.234').ambiguous);
});

test('GESVERIM: belirsiz yük dosyası kayıtlı yükü değiştirmez; pencerede seçilen okuma saklanır', async () => {
  const node = (tag, attrs, ...kids) => { const o = { tag, attrs: attrs || {}, style: {}, kids: [], append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); }, replaceChildren(...k) { this.kids = []; this.append(...k); } }; o.append(...kids); return o; };
  const find = (n, act) => { if (typeof n !== 'object') return null; if (n.attrs?.['data-act'] === act) return n; for (const k of n.kids || []) { const r = find(k, act); if (r) return r; } return null; };
  const doc = new CadDocument(), project = { list: [], ext: {} }, toasts = [];
  let root;
  setHost({ editor: { doc, sel: new Set() }, app: { message() {} }, doc, modelDoc: doc, h: node, $: () => null, project: () => project, saveProject() {}, unitMm: () => 1, toast: (m, bad) => toasts.push([m, bad]), fmt: String, openDlg: (b) => { root = node('form'); b(root, () => {}, () => {}); return Promise.resolve(null); } });
  const text = `Saat;kWh\n${Array.from({ length: 24 }, (_, i) => `${i};${i < 12 ? '987' : '1.234'}`).join('\n')}`;
  const old = globalThis.window;
  globalThis.window = { desktop: { openFile: async () => ({ name: 'yuk.csv', data: text }) } };
  try {
    registry.actions.pvyield();
    for (const [act, kWh] of [['askth', 12 * (987 + 1234) * 365], ['askdec', 12 * (987 + 1.234) * 365]]) {
      const prev = yieldStore().self.load;
      await find(root, 'loadcsv').attrs.onclick();
      assert.equal(yieldStore().self.load, prev); // seçilene kadar değişmez
      find(root, act).attrs.onclick();
      near(yieldStore().self.load.annual_kWh, kWh); assert.equal(yieldStore().self.load.name, 'yuk.csv');
      assert.equal(find(root, act), null);
    }
  } finally { if (old === undefined) delete globalThis.window; else globalThis.window = old; }
});

test('CSV: tırnak içindeki ayraç alanı bölmez; ; ya da sekme her satırdaysa ayraçtır', () => {
  assert.deepEqual(splitCsvLine('a, "1,234.5" ,"x ""y""",5" boru,z', ','), ['a', '1,234.5', 'x "y"', '5" boru', 'z']);
  const r = parseLoadCsv(`Hour,kWh\n${Array.from({ length: 24 }, (_, i) => `${i},"${i < 12 ? '987.5' : '1,234.5'}"`).join('\n')}`);
  near(r.annual_kWh, 12 * (987.5 + 1234.5) * 365);
  const p2 = (i) => String(i).padStart(2, '0'), o = { lat: 39, lon: 32, tz: 3 };
  for (const d of ['2023-06-01', '01.06.2023']) { // noktalı tarih ondalık nokta sayılmaz
    const w = parseWeatherCsv(`time,ghi,temp_air\n${Array.from({ length: 24 }, (_, i) => `${d} ${p2(i)}:00,"${i * 10},5","20,5"`).join('\n')}`, o);
    assert.equal(w.ghi[10], 100.5); assert.equal(w.tAir[10], 20.5);
  }
  const q = parseWeatherCsv(`ghi;dni;dhi;temp_air\n${Array.from({ length: 24 }, (_, i) => `${i * 10},5;${i},5;${i},5;20,5`).join('\n')}`, o);
  assert.equal(q.ghi[10], 100.5); assert.equal(q.tAir[10], 20.5);
});

test('ACILDENETIM: adsız alanın iletisinde tür adı yinelenmez; kullanıcının adı tırnakla korunur', () => {
  const c = [{ key: 'emin', ok: false, value: 0, limit: 1, label: 'x' }, { key: 'bant', ok: false }, { key: 'oran', ok: false }];
  const r = { kind: 'route', label: 'Kaçış yolu #130', width: 1.2, length: 5, Emin: 0, bandMin: 0, ratio: 1, checks: c };
  assert.match(summaryLine(r), /^Kaçış yolu #130 \(/);
  assert.match(summaryLine({ ...r, label: 'Koridor #2' }), /^Kaçış yolu Koridor #2 \(/);
  assert.match(toFindings([r])[0].message, /^Kaçış yolu #130:/);
  assert.match(toFindings([{ ...r, label: 'Koridor' }])[0].message, /^Kaçış yolu "Koridor":/);
  // çekirdek alanı kalmayan alan: kısa etiket + "kontrol edilemedi"
  assert.match(summaryLine({ kind: 'antipanic', label: 'Anti-panik alanı #7', unchecked: true, ok: null, checks: [{ ok: null }] }), /^Anti-panik #7: .*kontrol edilemedi/);
});

test('GESTEST / GESRAPOR: künye, kutup, sonuç ve test adları arayüz dilinde', () => {
  const texts = [];
  const node = (tag, attrs, ...kids) => { const o = { attrs: attrs || {}, style: {}, kids: [], append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); }, replaceChildren(...k) { this.kids = []; this.append(...k); } }; o.append(...kids); return o; };
  const walk = (n) => { if (typeof n !== 'object') { texts.push(String(n)); return; } if (n.attrs?.title) texts.push(n.attrs.title); (n.kids || []).forEach(walk); };
  const doc = new CadDocument(), project = { list: [], ext: { pvstrings: { v: 1, cur: 'a', designs: [{ id: 'a', name: 'A', module: { ...MOD }, inverter: { ...INV }, site: { ...SITE }, config: { ns: 18, np: 1, nInv: 1 } }] } } };
  const ed = { doc, sel: new Set() };
  let root;
  setHost({ editor: ed, app: { message() {} }, doc, modelDoc: doc, h: node, $: () => null, project: () => project, saveProject() {}, unitMm: () => 1, toast() {}, fmt: String, openDlg: (b) => { root = node('form'); b(root, () => {}, () => {}); return Promise.resolve(null); } });
  addCatalog('en', { 'Müşteri': 'Customer', 'doğru': 'correct', 'uygun değil': 'non-compliant', 'Kutup (polarite) testi': 'Polarity test', 'Proje müellifi': 'Designer' });
  try { setLang('en', { persist: false }); setOutLang('en'); for (const c of ['GESTEST', 'GESRAPOR']) { registry.actions[registry.commands[c]](ed, {}); walk(root); } } finally { setLang('tr', { persist: false }); setOutLang(null); }
  for (const s of ['Customer', 'correct', 'non-compliant', 'Polarity test', 'Designer']) assert.ok(texts.includes(s), s);
  for (const s of ['Müşteri', 'doğru', 'uygun değil', 'Kutup (polarite) testi', 'Proje müellifi']) assert.ok(!texts.includes(s), s);
});
