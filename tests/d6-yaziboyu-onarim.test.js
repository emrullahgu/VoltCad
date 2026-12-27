// AYD mahal türü seçimi ve eski çizimlerdeki baş aşağı devre numarasının HIJYEN ile (yalnız istenince) düzeltilmesi
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CadDocument } from '../src/document.js';
import { runHygiene, commitHygiene, reportRows, HYGIENE_DEFAULTS } from '../src/hygiene.js';
import { ensureAttdefs, setAttr, uprightAttr } from '../src/electrical.js';
import { LUX_PRESETS, luxPresetIndex } from '../src/lighting.js';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing } from '../src/parsecore.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { dxfToDwgR2000 } from '../src/dwg/r2000.js';
import { hygieneCsv } from '../src/hygiene.js';
import { addCatalog, setOutLang, getOutLang, setLang } from '../src/i18n.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/dxfpass.js';

const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-9, `${m}: ${a} / ${b}`);
const KAPALI = { audit: false, degenerate: false, emptyText: false, overkill: false, gaps: false, joinPlines: false, purge: false };

/** Eski sürümün yazdığı gibi: yazı açısı = sembol açısı, tanım noktasından başlar */
function eski(rotation, metin = '12') {
  const doc = new CadDocument(); doc.addLayer('KILIT'); doc.layers.get('KILIT').locked = true;
  doc.blocks.set('VC_PRIZ', { name: 'VC_PRIZ', basePoint: { x: 0, y: 0 }, entities: [] }); ensureAttdefs(doc, 'VC_PRIZ');
  const c = Math.cos(rotation), s = Math.sin(rotation), x = 100 + 2 * (0.45 * c - 0.35 * s), y = 50 + 2 * (0.45 * s + 0.35 * c);
  const ins = (layer) => ({ type: 'INSERT', layer, colorIndex: 256, name: 'VC_PRIZ', insertionPoint: { x: 100, y: 50, z: 0 }, xScale: 2, yScale: 2, zScale: 2, rotation,
    attribs: [{ type: 'ATTRIB', layer, colorIndex: 256, tag: 'DEVRE', text: metin, startPoint: { x, y }, endPoint: { x, y }, textHeight: 0.56, rotation, xScale: 1, halign: 0, valign: 0, flags: 0 }] });
  const ids = doc.addEntities('x', [ins('0'), ins('KILIT')]);
  return { doc, ids, ins };
}

test('HIJYEN: baş aşağı devre numarası yalnız istenince, aynı yerde okunur yapılır ve geri alınır', () => {
  assert.equal(HYGIENE_DEFAULTS.uprightAttrs, false);
  const { doc, ids, ins } = eski(Math.PI), once = structuredClone(doc.items.get(ids[0]).e);
  assert.equal(commitHygiene(doc, runHygiene(doc, KAPALI)), null, 'istenmeden değişmez');
  assert.deepEqual(reportRows(runHygiene(doc, {}).report).filter((r) => r.fix === 'upright'), []);
  const r = runHygiene(doc, { ...KAPALI, uprightAttrs: true });
  assert.equal(reportRows(r.report).find((x) => x.fix === 'upright').count, 1); assert.equal(r.report.locked, 1);
  assert.deepEqual(doc.items.get(ids[0]).e, once, 'önizleme çizimi değiştirmez');
  assert.ok(commitHygiene(doc, r));
  const a = doc.items.get(ids[0]).e.attribs[0];
  near(a.rotation, 0, 'açı'); assert.equal(a.text, '12');
  // Elle: tanım noktası (0,45; 0,35) × 2, 180° → (99,1; 49,3). Yazı kutusu 2 × 0,56 × 0,8 = 0,896 geniş, sola ve aşağı uzanır → sağ üst köşe (99,1; 49,3)
  near(a.endPoint.x, 99.1, 'x'); near(a.endPoint.y, 49.3, 'y'); near(a.startPoint.x, 99.1 - 0.896, 'sol'); near(a.startPoint.y, 49.3 - 0.56, 'alt');
  // bugün yazılan etiketle aynı
  const yeni = { ...ins('0'), attribs: [] }; setAttr(doc, yeni, 'DEVRE', '12'); const n = yeni.attribs[0];
  for (const k of ['halign', 'valign']) assert.equal(a[k], n[k]);
  for (const k of ['startPoint', 'endPoint']) { near(a[k].x, n[k].x, k); near(a[k].y, n[k].y, k); }
  near(doc.items.get(ids[1]).e.attribs[0].rotation, Math.PI, 'kilitli katman');
  assert.equal(commitHygiene(doc, runHygiene(doc, { ...KAPALI, uprightAttrs: true })), null, 'ikinci kez değişmez');
  doc.undo(); assert.deepEqual(doc.items.get(ids[0]).e.attribs, once.attribs);
});

test('okunur, gizli, elle hizalanmış ya da başka etiketli yazıya dokunulmaz', () => {
  const a = eski(Math.PI).ins('0').attribs[0];
  assert.ok(uprightAttr(a)); assert.ok(uprightAttr({ ...a, rotation: -Math.PI / 2 }));
  for (const d of [{ rotation: 0 }, { rotation: Math.PI / 2 }, { flags: 1 }, { halign: 1 }, { valign: 2 }, { generationFlag: 4 }, { tag: 'ANTET' }, { text: '' }, { textHeight: NaN }, { startPoint: null }]) assert.equal(uprightAttr({ ...a, ...d }), null, JSON.stringify(d));
});

test('AYD: 500 lx hedefte listenin ilk 500 lx türü seçili gelir; seçilen tür hatırlanır', () => {
  const at = LUX_PRESETS.map(([, v], i) => (v === 500 ? i : -1)).filter((i) => i >= 0);
  assert.ok(at.length > 1); assert.equal(luxPresetIndex(500), at[0]);
  assert.equal(luxPresetIndex(500, LUX_PRESETS[at.at(-1)][0]), at.at(-1));
  assert.equal(LUX_PRESETS[luxPresetIndex(100, LUX_PRESETS[at[0]][0])][1], 100, 'hedef değiştiyse tür hedefe uyar');
  assert.equal(LUX_PRESETS[luxPresetIndex(437)][1], 0, 'listede olmayan hedef: özel değer');
  const ozel = LUX_PRESETS.findIndex(([, v]) => !v); assert.equal(luxPresetIndex(500, LUX_PRESETS[ozel][0]), ozel, 'seçilen özel değer de hatırlanır');
  const s = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(s, /selected: i === luxPresetIndex\(st\.E, st\.room\)/); assert.doesNotMatch(s, /selected: v === st\.E/);
});

test('HIJYEN: DXF ve DWG dosyasından açılan eski çizimde de düzeltilir, yeniden kaydedilip açılınca kalır', async () => {
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)));
  const ac = (b, n) => { const d = new CadDocument(); d.load(parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, n, new Uint8Array(b).slice().buffer), n); return d; };
  const yazi = (d) => [...d.items.values()].filter((i) => i.e.type === 'INSERT').map((i) => i.e.attribs[0].text), s = writeDxf2004(eski(Math.PI).doc), enc = (x) => new TextEncoder().encode(x);
  for (const [n, b] of [['a.dxf', enc(s)], ['a.dwg', dxfToDwgR2000(s).bytes]]) {
    const d = ac(b, n), once = structuredClone(yazi(d)); assert.equal(typeof once[0], 'object');
    assert.ok(commitHygiene(d, runHygiene(d, { ...KAPALI, uprightAttrs: true })), n);
    for (const a of [yazi(d)[0], yazi(ac(enc(writeDxf2004(d)), 'b.dxf'))[0]]) { // elle hesap: yukarıdaki kutu
      near(a.rotation, 0, n); assert.equal(a.text, '12'); assert.deepEqual([a.halign, a.valign], [2, 3]);
      near(a.endPoint.x, 99.1, n); near(a.endPoint.y, 49.3, n); near(a.startPoint.x, 99.1 - 0.896, n); near(a.startPoint.y, 49.3 - 0.56, n);
    }
    near(yazi(d)[1].rotation, Math.PI, 'kilitli katman');
    assert.equal(commitHygiene(d, runHygiene(d, { ...KAPALI, uprightAttrs: true })), null, 'ikinci kez değişmez');
    d.undo(); assert.deepEqual(yazi(d), once); d.redo(); near(yazi(d)[0].rotation, 0, 'yinele');
  }
});

test('HIJYEN: sembolü açık, yazısı kilitli katmandaysa ya da yazı görünmezse dokunulmaz', () => {
  for (const ek of [{ layer: 'KILIT' }, { isVisible: false }]) {
    const { doc, ids } = eski(Math.PI); Object.assign(doc.items.get(ids[0]).e.attribs[0], ek);
    assert.equal(commitHygiene(doc, runHygiene(doc, { ...KAPALI, uprightAttrs: true })), null, JSON.stringify(ek));
  }
});

test('HIJYEN CSV açıklamaları çıktı dilinde (arayüz dilinde değil)', () => {
  const R = new URL('../src/locales/en/', import.meta.url), eskiDil = getOutLang();
  for (const f of fs.readdirSync(R)) addCatalog('en', JSON.parse(fs.readFileSync(new URL(f, R), 'utf8')));
  const doc = new CadDocument(), L = (a, b) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: a[0], y: a[1], z: 0 }, endPoint: { x: b[0], y: b[1], z: 0 } });
  doc.addEntities('x', [L([0, 0], [10, 0]), L([10.001, 0], [10.001, 5]), L([NaN, 0], [1, 1])]);
  setLang('tr', { persist: false }); setOutLang('en', { persist: false });
  try {
    const csv = hygieneCsv(runHygiene(doc, { ...KAPALI, audit: true, gaps: true }).report);
    assert.doesNotMatch(csv, /birim|sonlu/); assert.match(csv, / units/); assert.match(csv, /coordinate/);
  } finally { setOutLang(eskiDil, { persist: false }); }
});
