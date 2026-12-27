// Birleşme incelemesi: og ve girdi dallarının trafo seçimi / TOC denetimleri birlikte çalışır
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { setLang, setOutLang, addCatalog, _resetI18n } from '../src/i18n.js';
import { compareAlternatives, selectTransformer, sizeGenerator } from '../src/net/sources.js';
import { setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { circuitTracker, removeCircuit } from '../src/panelkeys.js';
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

const pano = (nos = ['1', '2', '3']) => {
  const pn = { name: 'DP', circuits: nos.map((no) => ({ no, desc: `d${no}` })) }, doc = new CadDocument();
  const P = { list: [pn], ext: { harmflow: { loads: { 'C:DP/1': { spec: 'a' }, 'C:DP/2': { spec: 'b' } } } } };
  doc.net = { loadConn: { 'C:DP/1': { conn: 'a' }, 'C:DP/2': { conn: 'b' } } };
  doc.vcSchemgen = { settings: { overrides: { 'DP/1': { start: 'vfd' }, 'DP/2': { start: 'dol' } } } }; doc._tray3d = { sel: { 'C:DP/1': { d: 11 }, 'C:DP/2': { d: 22 } } };
  const track = circuitTracker(() => P, pn, () => doc), sil = (i) => removeCircuit({ project: () => P, doc, pn, c: pn.circuits[i], track });
  return { pn, P, doc, sil, hal: () => structuredClone([pn.circuits.map((c) => [c.no, c.desc]), P.ext, doc.net, doc.vcSchemgen.settings.overrides, doc._tray3d.sel]) };
};

test('PANO: silinen devrenin SEMAURET yol verme seçimi de geri alınır, yinele yeniden siler', () => {
  const q = pano(), once = q.hal(); q.sil(0); const sonra = q.hal(); assert.deepEqual(Object.keys(sonra[3]), ['DP/2']);
  for (let k = 0; k < 2; k++) { q.doc.undo(); assert.deepEqual(q.hal(), once); q.doc.redo(); assert.deepEqual(q.hal(), sonra); }
});

test('PANO: numarayı o arada alan devrenin SEMAURET seçimi ve kablo çapı onunla boş numaraya geçer', () => {
  const q = pano(); q.sil(0); q.pn.circuits.push({ no: '1', desc: 'yeni' }); q.doc.vcSchemgen.settings.overrides['DP/1'] = { start: 'ss' }; q.doc._tray3d.sel['C:DP/1'] = { d: 99 };
  q.doc.undo(); const [nos, , , ov, sel] = q.hal(); assert.deepEqual(nos, [['1', 'd1'], ['2', 'd2'], ['3', 'd3'], ['4', 'yeni']]); assert.deepEqual(ov['DP/4'], { start: 'ss' }); assert.deepEqual(sel['C:DP/4'], { d: 99 }); assert.equal(ov['DP/1'], undefined);
});

test('PANO: 2. devreye 1 yazılıp eski 1 ya da kopya silinir: tek geri alma adımı, ayarlar kendi devresine döner', () => {
  for (const i of [0, 1]) {
    const q = pano(), once = q.hal(); q.pn.circuits[1].no = '1'; q.sil(i); const sonra = q.hal();
    assert.deepEqual(sonra[0], [['1', i ? 'd1' : 'd2'], ['3', 'd3']]); assert.deepEqual(sonra[1].harmflow.loads, { 'C:DP/1': { spec: i ? 'a' : 'b' } }); assert.equal(q.doc.undoStack.length, 1);
    for (let k = 0; k < 2; k++) { q.doc.undo(); assert.deepEqual(q.hal(), once, String(i)); q.doc.redo(); assert.deepEqual(q.hal(), sonra, String(i)); }
  }
});
