// FOTOMETRİ / ARMATURTIPI eklentisi (src/ext/photometry.js): sahte ana makineyle çoklu tip hesap akışı, eski proje
// verisinin taşınması, armatür başına geçersiz kılma ve DXF XDATA alanı. Veriler sentetiktir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import '../src/ext/photometry.js';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { entityXdataItems } from '../src/dxfcompat.js';
import { parseLdt } from '../src/photometry.js';
import { prepareScene, eHoriz } from '../src/light/illum.js';
import { ldtText, iesText, G19, C24 } from './photometry-fixtures.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const isoText = (I = 1000) => ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map(() => I / 10)], flux: 10000 });
const beamText = () => iesText({ lm: -1, v: [0, 5, 10, 11, 90, 180], hz: [0], cd: [[1000, 1000, 1000, 0, 0, 0]] });

/** DOM'suz sahte öğe ağacı */
function el(tag, attrs = {}, ...kids) {
  const o = { tag, attrs, kids: kids.flat().filter((k) => k != null), value: attrs.value ?? '', checked: !!attrs.checked, files: [],
    append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); }, replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, click() {} };
  return o;
}
const text = (n) => (n == null ? '' : typeof n === 'string' || typeof n === 'number' ? String(n) : (n.kids || []).map(text).join(''));
function find(n, pred, out = []) { if (n && typeof n === 'object') { if (pred(n)) out.push(n); for (const k of n.kids || []) find(k, pred, out); } return out; }
const button = (root, label) => find(root, (n) => n.tag === 'button' && text(n).includes(label))[0];

function setup(projectExt = {}) {
  const doc = new CadDocument();
  ensureSymbolBlock(doc, 'VC_ARMATUR_PANEL'); ensureSymbolBlock(doc, 'VC_SPOT');
  const project = { ext: projectExt };
  const msgs = [], dialogs = [];
  const ed = { doc, sel: new Set(), ucs: { a: 0 }, run(n) { const a = registry.commands[String(n).toUpperCase()] || n; registry.actions[a]?.(this, H.app); } };
  const H = {
    app: { inLayout: false, message: (m) => msgs.push(m) }, editor: ed, get doc() { return doc; }, get modelDoc() { return doc; },
    h: el, toast: (m) => msgs.push(m), fmt: (v, d = 2) => (Number.isFinite(+v) ? (+v).toFixed(d) : '—'), renderLayers() {},
    openDlg: (build) => new Promise((resolve) => { const f = el('form'); dialogs.push(f); build(f, resolve, () => {}); }),
    project: () => project, saveProject() {}, unitMm: () => 1,
  };
  ed.app = H.app;
  setHost(H);
  return { doc, ed, H, project, msgs, dialogs };
}
const ins = (name, x, y, extra = {}) => ({ type: 'INSERT', layer: 'E-AYDINLATMA', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 600, yScale: 600, zScale: 600, rotation: 0, ...extra });

test('komut adları: FOTOMETRİ ve ARMATURTIPI (Türkçe takma adlar + LUMTYPE), menü ve DXF XDATA alanı', () => {
  for (const c of ['FOTOMETRI', 'FOTOMETRİ', 'PHOTOMETRY']) assert.equal(registry.commands[c], 'photometry');
  for (const c of ['ARMATURTIPI', 'ARMATÜRTİPİ', 'ARMTIP', 'LUMTYPE']) assert.equal(registry.commands[c], 'lumtype');
  assert.ok(registry.menu.some((m) => m.kbd === 'ARMATURTIPI'));
  const f = registry.xdataFields.find((x) => x.key === '_illum');
  assert.ok(f);
  const e = { type: 'INSERT', _illum: { t: 'B', z: 3.1, tilt: 10, junk: 1 } };
  const s = f.get(e);
  assert.equal(s, JSON.stringify({ t: 'B', z: 3.1, tilt: 10 }));
  const back = { type: 'INSERT' }; f.set(back, s);
  assert.deepEqual(back._illum, { t: 'B', z: 3.1, tilt: 10 });
  assert.equal(f.get({ type: 'LINE', _illum: { z: 1 } }), undefined);
  // DXF 2004 VOLTCAD XDATA öğelerinde yer alır
  const items = entityXdataItems(new CadDocument(), e, new Map());
  assert.ok(items.some(([c, v]) => c === 1000 && v === '_illum'));
});

test('FOTOMETRİ: iki armatür tipi, blok eşlemesi, öznitelikle yükseklik — sonuç 3B çekirdekle aynı, rapor kaydı tip dökümlü', async () => {
  const { doc, ed, project, dialogs } = setup();
  const ids = doc.addEntities('armatür', [
    ins('VC_ARMATUR_PANEL', 1000, 1000), ins('VC_ARMATUR_PANEL', 3000, 1000),
    ins('VC_SPOT', 2000, 3000, { attribs: [{ type: 'ATTRIB', tag: 'MONTAJ_Z', text: '3,5' }] }),
    { type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }] },
  ]);
  ed.sel = new Set(ids);
  ed.run('FOTOMETRI');
  const dlg = dialogs.at(-1);
  assert.ok(text(dlg).includes('3 armatür seçildi'));
  // tipleri veri katmanından ekle (dosya seçici yerine; aynı yol: addFile + tip kaydı)
  const S = project.ext.photometry;
  const { addFile } = await import('../src/light/phfile.js');
  S.types.push({ id: 'A', hash: addFile(S, 'iso.ldt', isoText()), phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0, emitW: 0 });
  S.types.push({ id: 'B', hash: addFile(S, 'spot.ies', beamText()), phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0, emitW: 0 });
  S.blockMap = { VC_ARMATUR_PANEL: { type: 'A' }, VC_SPOT: { type: 'B' } };
  Object.assign(S.params, { Hm: 2.8, wp: 0.8, MF: 0.8, spacing: 1, measure: 'Eh', values: true, contours: true, levels: '' });
  button(dlg, 'Hesapla').attrs.onclick();
  const out = text(dlg);
  assert.ok(/3 armatür \(A ×2, B ×1\)/.test(out), out);
  assert.ok(out.includes('Montaj Z = 2.80–3.50'), out);
  button(dlg, 'Çizime yaz').attrs.onclick();
  const run = S.runs.at(-1);
  assert.equal(run.nLum, 3); assert.equal(run.types.length, 2); assert.equal(run.h, null); assert.equal(run.hText, '2.00–2.70');
  // bağımsız hesap: aynı örnekler 3B çekirdekte
  const tA = { id: 'A', ph: parseLdt(isoText()) };
  const { parseIesEx } = await import('../src/light/phfile.js');
  const tB = { id: 'B', ph: parseIesEx(beamText()) };
  const scene = prepareScene([{ x: 1, y: 1, z: 2.8, typeId: 'A' }, { x: 3, y: 1, z: 2.8, typeId: 'A' }, { x: 2, y: 3, z: 3.5, typeId: 'B' }], [tA, tB], { MF: 0.8 });
  let sum = 0, mn = Infinity;
  for (const x of [0.5, 1.5, 2.5, 3.5]) for (const y of [0.5, 1.5, 2.5, 3.5]) { const E = eHoriz(scene, [x, y, 0.8]); sum += E; mn = Math.min(mn, E); }
  near(run.Eavg, sum / 16, 1e-9); near(run.Emin, mn, 1e-9);
  assert.equal(run.n, 16);
  assert.ok([...doc.layers.keys()].includes('E-AYD-HESAP'));
  assert.ok(run.contours > 0);
});

test('Dalga 1 projesi: tek dosya kaydı (lum) tip "A"ya taşınır, kullanıcı Φ korunur; ARMATURTIPI armatür başına değer yazar ve geri alınır', () => {
  const { doc, ed, project, dialogs } = setup({ photometry: { lum: { name: 'eski.ldt', text: isoText() }, params: { phi: '5000' }, runs: [], calc: {} } });
  const ids = doc.addEntities('armatür', [ins('VC_SPOT', 0, 0), ins('VC_SPOT', 2000, 0)]);
  ed.sel = new Set(ids);
  ed.run('ARMATURTIPI');
  const S = project.ext.photometry;
  assert.equal(S.lum, undefined);
  assert.equal(S.types.length, 1); assert.equal(S.types[0].id, 'A'); assert.equal(S.types[0].phi, '5000');
  assert.equal(Object.keys(S.files).length, 1);
  const dlg = dialogs.at(-1);
  const inputs = find(dlg, (n) => n.tag === 'input' && n.attrs.type === 'text');
  inputs[0].value = '3,2'; inputs[1].value = '20';
  button(dlg, 'Uygula').attrs.onclick();
  for (const id of ids) assert.deepEqual(doc.items.get(id).e._illum, { z: 3.2, tilt: 20 });
  doc.undo();
  for (const id of ids) assert.equal(doc.items.get(id).e._illum, undefined);
  doc.redo();
  // FOTOMETRİ: armatür değerleri kullanılır (z 3,2; eğim 20°)
  doc.addEntities('alan', [{ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [{ x: -1000, y: -1000 }, { x: 3000, y: -1000 }, { x: 3000, y: 1000 }, { x: -1000, y: 1000 }] }]);
  ed.sel = new Set([...doc.items.keys()]);
  ed.run('FOTOMETRI');
  const d2 = dialogs.at(-1);
  button(d2, 'Hesapla').attrs.onclick();
  assert.ok(text(d2).includes('Montaj Z = 3.20'), text(d2));
  // akı ölçeği: 5000 / 10000 → 500 cd izotrop; tek nokta denetimi
  // eski kayıtta ışık yayan alan dosyadan gelir (580 × 580 mm): yakın noktalarda alt kaynaklara bölünür
  const tA = { id: 'A', ph: parseLdt(isoText()), fluxScale: 0.5, emitL: 0.58, emitW: 0.58 };
  const D = Math.PI / 180;
  const sc = prepareScene([{ x: 0, y: 0, z: 3.2, tilt: 20 * D, typeId: 'A' }, { x: 2, y: 0, z: 3.2, tilt: 20 * D, typeId: 'A' }], [tA], { MF: 0.8 });
  button(d2, 'Çizime yaz').attrs.onclick();
  const run = project.ext.photometry.runs.at(-1);
  assert.equal(run.n, 32);
  let sum = 0;
  for (let i = 0; i < 8; i++) for (let j = 0; j < 4; j++) sum += eHoriz(sc, [-1 + 0.25 + 0.5 * i, -1 + 0.25 + 0.5 * j, 0.85]);
  near(run.Eavg, sum / 32, 1e-9);
  near(run.phi, 5000, 1e-9); near(run.h, 3.2 - 0.85, 1e-12);
});
