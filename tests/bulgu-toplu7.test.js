// Birleşme incelemesi: og ve girdi dallarının trafo seçimi / TOC denetimleri birlikte çalışır
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { setLang, setOutLang, addCatalog, _resetI18n } from '../src/i18n.js';
import { compareAlternatives, selectTransformer, sizeGenerator } from '../src/net/sources.js';
import { setHost } from '../src/ext-api.js';
import { reportSection, genLoadsFromPanels } from '../src/ext/losses.js';

const alt = { name: 'A', Sr: 630, P0: 0.6, Pk: 6.5, price: 9000 }, cap = { price: 2, years: 20, rate: 5, T: 8760, LLF: 0.3, Sload: 500 };

test('TOC: eksik alan ile aralık dışı alan ayrı bildirilir; hatalı seçimde güç boş (null) kalır', () => {
  const e = compareAlternatives([{ ...alt, P0: '', Pk: 6500000 }], cap).rows[0].error;
  assert.match(e, /geçersiz: P0; Pk: > 0 … 10\.000 aralığında olmalı \(girilen "6500000"\)/);
  assert.equal(selectTransformer({ loadKVA: 500, reserve: '' }).Sr, null);
});

test('kayıp raporu: seçeneğin hata maddeleri belge diline tek tek çevrilir', () => {
  const dir = new URL('../src/locales/en/', import.meta.url);
  _resetI18n();
  for (const f of readdirSync(dir)) if (f.endsWith('.json') && !f.startsWith('_')) addCatalog('en', JSON.parse(readFileSync(new URL(f, dir), 'utf8')));
  setLang('tr', { persist: false }); setOutLang('en');
  const ext = { losses: { report: true, price: 2, sel: { load: 'manual', loadKVA: 500 }, alternatives: [{ ...alt, P0: 1e6, Pk: 1e6 }] } };
  setHost({ app: {}, editor: {}, toast() {}, saveProject() {}, h: () => ({}), $: () => null, project: () => ({ list: [], source: {}, ext }), doc: { order: [], items: new Map(), layers: new Map() }, unitMm: () => 1000 });
  const out = [], D = { heading() {}, para() {}, kv() {}, svg() {}, image() {}, space() {}, table: (c, r) => out.push(...r.map((x) => JSON.stringify(x))) };
  try {
    reportSection(D, { list: [], res: new Map(), src: {}, issues: [], findings: [] });
    const row = out.find((x) => x.includes('1000000')); assert.ok(row, out.join('\n'));
    assert.doesNotMatch(row, /aralığında|girilen/);
  } finally { _resetI18n(); }
});

test('panolardan jeneratör yükü: tek devredeki olanaksız cos φ (80) kVA ortalamasında kaybolmaz', () => {
  const c = (no, P, cos) => ({ no, kind: 'priz', P, cos, phase: '3F' }), al = (cos) => genLoadsFromPanels([{ name: 'P', ks: 1, circuits: [c(1, 100, 0.8), c(2, 10, cos)] }]);
  assert.equal(al(1)[0].cos, 0.8148); // 110 / (100/0,8 + 10/1) = 110/135
  assert.equal(sizeGenerator({ loads: al(1) }).ok, true);
  const r = sizeGenerator({ loads: al(80) }); assert.equal(r.ok, false); assert.match(r.errors.join(), /cos φ.*80/); // ortalama 110/125,125 = 0,88 olurdu
});
