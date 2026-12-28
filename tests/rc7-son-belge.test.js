// rc.7 paket denemesi, belgeler: çıktı dili arayüzden farklıyken rapor metinleri, sayı biçimi, yerel saat, şema güncelliği
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setLang, setOutLang, addCatalog, withOutLang } from '../src/i18n.js';
import { dateTimeOut } from '../src/i18nout.js';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';
import { analyzePvElec } from '../src/pv/elecdesign.js';
import { trReportModel } from '../src/pv/trreport.js';
import { buildPvSld, sldDrift } from '../src/pv/sld.js';
import { CadDocument } from '../src/document.js';

for (const l of ['en', 'ja']) for (const f of fs.readdirSync(`src/locales/${l}`)) if (f.endsWith('.json') && f[0] !== '_') addCatalog(l, JSON.parse(fs.readFileSync(`src/locales/${l}/${f}`, 'utf8')));
const dilde = (ui, out, fn) => { setLang(ui, { persist: false }); setOutLang(out); try { return fn(); } finally { setLang('tr', { persist: false }); setOutLang('tr'); } };
const TASARIM = (o = {}) => ({ id: 'a', name: 'A', moduleId: 'gen-pv-mod-ornek-550', moduleLabel: 'M550', inverterId: 'gen-pv-inv-ornek-50k', inverterLabel: 'E50', module: { ...MOD }, inverter: { ...INV }, site: { ...SITE }, opts: {}, config: { ns: 12, np: 2, mpptsUsed: 2, nInv: 1 }, ...o });
const AYAR = { string: { L: 40 }, main: { L: 20 }, ac: { L: 30 } };
const hesap = (o) => analyzePvElec(TASARIM(o), AYAR, {});

test('GESRAPOR: çıktı dili İngilizceyken denetim, kabul ve kontrol listesi metinleri İngilizce; modül adıyla yazılır', () => {
  dilde('tr', 'en', () => {
    const r = hesap(), m = trReportModel({ res: r, meta: {}, checklist: {} }), sec = (id) => m.sections.find((s) => s.id === id).blocks;
    const L = [...sec('string').at(-1).rows.flat(), ...sec('koruma').at(-1).rows.flat(), ...sec('kabul').map((b) => b.text), ...sec('kontrol').at(-1).rows.map((x) => x[1]), sec('kontrol')[0].text, ...m.checklist.map((c) => c.label)];
    assert.ok(L.length > 60);
    assert.deepEqual(L.filter((s) => /[ğşıİ]|\b(maks|evirici|uygun|modül|kablo|girilmedi|Kabul)\b/.test(String(s))), []);
    assert.equal(sec('modul')[0].rows[0][1], 'M550'); assert.equal(sec('evirici')[0].rows[0][1], 'E50');
    assert.doesNotMatch(JSON.stringify(sec('kontrol').at(-1).rows), /doğrulanmalı/);
  });
});

test('FV tek hat şeması başka çıktı dilinde çizilmişse hesap aynıyken eski sayılmaz; tasarım değişince sayılır', () => {
  const d = new CadDocument(); d.addEntities('x', withOutLang('tr', () => buildPvSld(hesap())).ents);
  for (const o of ['tr', 'en', 'ja']) assert.equal(dilde('tr', o, () => sldDrift(d, hesap())), false, o);
  for (const o of ['tr', 'en']) assert.equal(dilde('tr', o, () => sldDrift(d, hesap({ config: { ns: 11, np: 2, mpptsUsed: 2, nInv: 1 } }))), true, o);
});

test('RAPOR verim bölümü: sayılar belge dilinde, hesap zamanı yerel saat', async () => {
  const { reportSection } = await import('../src/ext/pvyield.js'), at = '2026-12-27T23:25:00.000Z';
  const yaz = (o) => { const L = []; dilde('tr', o, () => reportSection({ heading() {}, para() {}, kv: (r) => L.push(...r.map((x) => x[1])) }, { summary: { at, fp: '', E_grid: 224270, Yf: 1699, PR: 0.897, H_poa: 1895, system: 'S', weather: 'W', complete: true, missing: [] }, issues: [] })); return L.join('|'); };
  assert.match(yaz('en'), /224\.27 MWh.*1,699 kWh\/kWp.*89\.7%.*1,895/); assert.match(yaz('tr'), /224,27 MWh.*1\.699 kWh/);
  const y = new Date(at), saat = `${String(y.getHours()).padStart(2, '0')}:${String(y.getMinutes()).padStart(2, '0')}`; assert.ok(yaz('tr').includes(saat)); assert.equal(dateTimeOut(at).endsWith(saat), true);
});

test('AYDRAPOR: arayüz Türkçe, çıktı İngilizceyken kural profili adları ve ızgara maddesi İngilizce', async () => {
  const { assembleModel, buildLightReport } = await import('../src/light/lightreport.js'), L = [];
  const { PdfDoc } = await import('../src/pdfdoc.js'), P = PdfDoc.prototype, { table, kv } = P;
  P.table = function (c, r, ...x) { L.push(...r.map((q) => (q.cells || q).join('|'))); return table.call(this, c, r, ...x); }; P.kv = function (r, ...x) { L.push(...r.map((q) => q.join('|'))); return kv.call(this, r, ...x); };
  setLang('tr', { persist: false }); setOutLang('en');
  try {
    const M = assembleModel({ photometry: { runs: [], types: [], params: {}, calc: {} }, rooms: {}, toM: 0.001 });
    await buildLightReport(M);
  } finally { setOutLang('tr'); Object.assign(P, { table, kv }); }
  const s = L.join('\n'); assert.match(s, /fictitious|fictional/i); assert.doesNotMatch(s, /görev profili|ızgara|baskısında/);
});
