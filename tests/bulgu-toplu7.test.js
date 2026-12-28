// Birleşme incelemesi: og ve girdi dallarının trafo seçimi / TOC denetimleri birlikte çalışır
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { setLang, setOutLang, addCatalog, _resetI18n } from '../src/i18n.js';
import { compareAlternatives, selectTransformer, sizeGenerator } from '../src/net/sources.js';
import { setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { circuitTracker, removeCircuit, removePanel, dropDocData } from '../src/panelkeys.js';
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
  const b = sizeGenerator({ loads: al('') }); assert.equal(b.ok, false); assert.match(b.errors.join(), /cos φ: değer girilmedi/); // pano da bu devreyi "kontrol edilemedi" sayar
});

const pano = (nos = ['1', '2', '3']) => {
  const pn = { name: 'DP', circuits: nos.map((no) => ({ no, desc: `d${no}` })) }, doc = new CadDocument();
  const P = { list: [pn], ext: { harmflow: { loads: { 'C:DP/1': { spec: 'a' }, 'C:DP/2': { spec: 'b' } } } } };
  doc.net = { loadConn: { 'C:DP/1': { conn: 'a' }, 'C:DP/2': { conn: 'b' } } };
  doc.vcSchemgen = { settings: { overrides: { 'DP/1': { start: 'vfd' }, 'DP/2': { start: 'dol' } } } }; doc._tray3d = { sel: { 'C:DP/1': { d: 11 }, 'C:DP/2': { d: 22 } } };
  const track = circuitTracker(() => P, pn, () => doc), sil = (i) => removeCircuit({ project: () => P, doc, pn, c: pn.circuits[i], track });
  return { pn, P, doc, sil, track, hal: () => structuredClone([pn.circuits.map((c) => [c.no, c.desc]), P.ext, doc.net, doc.vcSchemgen.settings.overrides, doc._tray3d.sel]) };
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

test('PANO: numarası henüz yinelenen devre silinince öbür devrenin ayarı silinmez, kendi ayarı kalmaz', () => {
  // d1 → 4 (d4 ile yinelenir), d2 → 1; d2 silinir: satırda "1" yazar ama ayarları hâlâ 2'dedir
  const q = pano(['1', '2', '3', '4']), once = q.hal(); q.pn.circuits[0].no = '4'; q.pn.circuits[1].no = '1'; q.sil(1);
  assert.deepEqual(q.P.ext.harmflow.loads, { 'C:DP/1': { spec: 'a' } }); assert.deepEqual(q.doc.net.loadConn, { 'C:DP/1': { conn: 'a' } });
  assert.deepEqual(q.doc.vcSchemgen.settings.overrides, { 'DP/1': { start: 'vfd' } }); assert.deepEqual(q.doc._tray3d.sel, { 'C:DP/1': { d: 11 } });
  q.doc.undo(); assert.deepEqual(q.hal().slice(1), once.slice(1));
});

test('PANO: yalnız hesap ayarı taşıyan numara değişikliği de geri alınır; eski adım geri alınınca iki devre birleşmez', () => {
  const P = { list: [{ name: 'DP', circuits: [{ no: '1' }, { no: '2' }] }], ext: { harmflow: { loads: { 'C:DP/1': { s: 1 }, 'C:DP/2': { s: 2 } } } } }, [pn] = P.list, doc = new CadDocument();
  doc.vcSchemgen = { settings: { overrides: { 'DP/1': { start: 'vfd' } } } };
  const track = circuitTracker(() => P, pn, () => doc), hal = () => structuredClone([pn.circuits, P.ext]), once = hal();
  pn.circuits[0].no = '4'; track(); pn.circuits[1].no = '1'; track(); const son = hal(), n = doc.undoStack.length;
  for (let i = 0; i < n; i++) doc.undo(); assert.deepEqual(hal(), once);
  for (let i = 0; i < n; i++) doc.redo(); assert.deepEqual(hal(), son);
});

test('PANO: rastgele sil / numara değiştir dizileri bütünüyle geri alınır ve yinelenir', () => {
  let x = 7; const ri = (n) => { x = (x * 1103515245 + 12345) & 0x7fffffff; return Math.floor((x / 0x7fffffff) * n); };
  for (let s = 0, m = 0; m < 200; s++) {
    const q = pano(['1', '2', '3', '4']), track = q.track, ops = [];
    for (const no of ['3', '4']) q.P.ext.harmflow.loads[`C:DP/${no}`] = { spec: no }; // kaydı olmayan devrenin numarası adım üretmez
    const once = q.hal();
    for (let k = 0; k < 4; k++) { const i = ri(q.pn.circuits.length); if (!ri(3) && q.pn.circuits.length > 1) { ops.push(`sil ${i}`); q.sil(i); } else { const v = String(1 + ri(6)); ops.push(`${i} → ${v}`); q.pn.circuits[i].no = v; track(); } }
    if (new Set(q.pn.circuits.map((c) => c.no)).size !== q.pn.circuits.length) continue; // yinelenen numarayla biten dizide son değişiklik adım değildir
    m++; const son = q.hal(), u = q.doc.undoStack.length;
    for (let k = 0; k < u; k++) q.doc.undo(); assert.deepEqual(q.hal().slice(1), once.slice(1), ops.join(', '));
    for (let k = 0; k < u; k++) q.doc.redo(); assert.deepEqual(q.hal(), son, ops.join(', '));
  }
});

test('PANO: silinen pano ve "Sıfırla" sonrası aynı adlı yeni pano eski SEMAURET / tava seçimini almaz, geri al yerine koyar', () => {
  const q = pano(), once = q.hal(), ek = { name: 'X', circuits: [{ no: '1' }] }, S = q.doc.vcSchemgen.settings; q.P.list.push(ek); S.overrides['X/1'] = { start: 'ss' };
  removePanel({ project: () => q.P, doc: q.doc, pn: q.pn }); assert.deepEqual(S.overrides, { 'X/1': { start: 'ss' } }); assert.deepEqual(q.doc._tray3d.sel, {}); assert.ok(q.doc.net.loadConn['C:DP/1']);
  S.overrides['X/1'] = { start: 'dol' }; q.doc.undo(); assert.deepEqual(S.overrides, { ...once[3], 'X/1': { start: 'dol' } }); assert.deepEqual(q.doc._tray3d.sel, once[4]);
  const net = q.doc.net, geri = dropDocData(q.doc, [q.pn, ek], true); assert.deepEqual([S.overrides, q.doc._tray3d.sel, q.doc.net.loadConn], [{}, {}, {}]);
  geri(false); assert.equal(q.doc.net, net); assert.deepEqual(q.doc._tray3d.sel, once[4]); assert.ok(S.overrides['DP/1']);
});
