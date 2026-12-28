// Ü4.6 PUBLISH: gerçek ayrıştırıcı yolu (parseDrawing + CadDocument.load) ve diyalog eklentisi (src/ext/publish.js) — sahte ana
// makine ve sahte masaüstü köprüsüyle. DXF'ler testte üretilir (writeDxf2004 + elle eklenen gruplar).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing } from '../src/parsecore.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { registry, setHost } from '../src/ext-api.js';
import { primAlpha } from '../src/pdf.js';
import { sheetsForDoc, pageSpec, serializeList } from '../src/plot/publish.js';
import { scanDxfPlotProps, alphaToPercent } from '../src/plot/layerprops.js';
import { buildXrefContent } from '../src/xref.js';
import { runPublish } from '../src/ext/publish.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/dxfpass.js';
import '../src/ext/xref.js'; // dış referanslar PUBLISH'e registry.resolveXrefsOf ile verilir
import { makeTestFont } from './_ttf-fixture.js';

let libP = null;
const lib = () => (libP ||= LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/'));
const bufOf = (text) => { const b = Buffer.from(text, 'latin1'); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const parseCad = async (name, buffer) => ({ db: parseDrawing(await lib(), { Dwg_File_Type, Dwg_Object_Type }, name, buffer) });
const line = (layer, y, extra = {}) => ({ type: 'LINE', layer, startPoint: { x: 0, y, z: 0 }, endPoint: { x: 100, y, z: 0 }, ...extra });

/** VoltCAD DXF'ine katman (290, AcCmTransparency) ve nesne (440) grupları ekler: layers {AD: {plot, tr}}, tr440 {katman: değer} */
function patchDxf(text, { layers = {}, tr440 = {} }) {
  const L = String(text).replace(/\r\n/g, '\n').split('\n'), recs = [];
  for (let i = 0; i + 1 < L.length; i += 2) { const c = +L[i]; if (c === 0) recs.push([]); recs.at(-1).push([c, L[i + 1]]); }
  let sec = '';
  const out = [];
  for (const r of recs) {
    const ty = r[0][1], v = (c) => r.find((p) => p[0] === c)?.[1];
    if (ty === 'SECTION') sec = v(2);
    if (ty === 'APPID' && !out.some((o) => o[0][1] === 'APPID')) { const n = r.map((p) => (p[0] === 2 ? [2, 'AcCmTransparency'] : p[0] === 5 ? [5, 'FFF1'] : p)); out.push(n); }
    if (ty === 'LAYER' && layers[v(2)]) { const o = layers[v(2)]; if (o.plot === false) r.push([290, '0']); if (o.tr != null) r.push([1001, 'AcCmTransparency'], [1071, String(o.tr)]); }
    if (sec === 'ENTITIES' && ty === 'LINE' && tr440[v(8)] != null) r.splice(r.findIndex((p) => p[0] === 8) + 1, 0, [440, String(tr440[v(8)])]);
    out.push(r);
  }
  return out.flat().map(([c, x]) => `${c}\n${x}`).join('\n') + '\n';
}
function dxfOf(entities, layers) {
  const d = new CadDocument();
  for (const n of layers) d.addLayer(n, '#ff0000');
  d.addEntities('x', entities);
  return String(writeDxf2004(d));
}

test('DXF → parseDrawing → load: 290=0, katman saydamlığı, nesne 440 PUBLISH\'e ulaşır; 290 yazılmamış katman çizdirilir', async () => {
  const src = patchDxf(dxfOf([line('DUVAR', 0), line('VPORT', 10), line('CAM', 20), line('YARI', 30), line('BLOKTAN', 40)], ['DUVAR', 'VPORT', 'CAM', 'YARI', 'BLOKTAN']),
    { layers: { VPORT: { plot: false }, CAM: { tr: 0x02000000 | 127 } }, tr440: { YARI: 0x02000000 | 64, BLOKTAN: 0x01000000 } });
  const { db } = await parseCad('t.dxf', bufOf(src));
  const doc = new CadDocument(); doc.load(db, 't.dxf');
  assert.equal(doc.layers.get('VPORT').plot, false);
  assert.equal(doc.layers.get('DUVAR').plot, undefined, 'VoltCAD DXF\'i 290 yazmaz: varsayılan çizdirilir');
  assert.equal(doc.layers.get('CAM').transparency, 50);
  const by = new Map([...doc.items.values()].map((it) => [it.e.layer, it.e]));
  assert.equal(+primAlpha(by.get('YARI'), doc.layers.get('YARI')).toFixed(3), 0.251);
  assert.equal(primAlpha(by.get('BLOKTAN'), doc.layers.get('BLOKTAN')), 1);
  assert.equal(primAlpha(by.get('CAM'), doc.layers.get('CAM')), 0.5);
  const spec = pageSpec(sheetsForDoc(doc, { includeModel: true })[0], doc);
  assert.deepEqual(['VPORT', 'DUVAR', 'CAM', 'YARI'].map((n) => spec.opts.skipLayer(n)), [true, false, false, false]);
  // dış referans içeriği de aynı alanları taşır
  const xl = Object.fromEntries(buildXrefContent(db, 'X').layers.map((l) => [l.name, l.props]));
  assert.equal(xl['X|VPORT'].plot, false); assert.equal(xl['X|CAM'].transparency, 50);
});

test('scanDxfPlotProps: bölüm / alt sınıf / uygulama grubu sınırları, CRLF, bozuk ve ikili dosya', () => {
  const enc = (rows) => new Uint8Array(Buffer.from(rows.map(([c, v]) => `${c}\r\n${v}\r\n`).join(''), 'latin1'));
  const s = scanDxfPlotProps(enc([
    [0, 'SECTION'], [2, 'ENTITIES'],
    [0, 'LINE'], [5, '00a1'], [102, '{ACAD_REACTORS'], [330, '5'], [102, '}'], [100, 'AcDbEntity'], [8, '0'], [440, '33554687'], [100, 'AcDbLine'], [440, '7'],
    [0, 'MESH'], [5, 'A2'], [100, 'AcDbEntity'], [100, 'AcDbX'], [440, '33554442'],
    [0, 'LINE'], [5, 'A3'], [100, 'AcDbEntity'], [1001, 'APP'], [440, '33554442'],
    [0, 'ENDSEC'], [0, 'EOF']]));
  assert.deepEqual([...s.ents], [['A1', 33554687]]);
  assert.equal(scanDxfPlotProps(new Uint8Array(Buffer.from('AutoCAD Binary DXF\r\n\x1a\0'))), null);
  assert.equal(scanDxfPlotProps(enc([[0, 'SECTION'], [2, 'TABLES'], ['x', 'bozuk']])).layers.size, 0);
  assert.deepEqual([alphaToPercent(0x02000000 | 127), alphaToPercent(0x02000000), alphaToPercent(0), alphaToPercent(0x01000000)], [50, 90, 0, 0]);
});

// ---------------------------------------------------------------- eklenti

const el = (tag, attrs, ...kids) => {
  const n = { tag, attrs: attrs || {}, kids: kids.flat().filter((x) => x != null), textContent: '', ...(attrs || {}), append(...x) { this.kids.push(...x.flat()); }, replaceChildren(...x) { this.kids = x; } };
  return n;
};
const walk = (n, f, out = []) => { if (n && typeof n === 'object') { if (f(n)) out.push(n); for (const k of n.kids || []) walk(k, f, out); } return out; };
const textOf = (n) => (typeof n === 'object' ? (n.kids || []).map(textOf).join('') + (n.textContent || '') : String(n));
const btn = (f, label) => walk(f, (n) => n.tag === 'button' && textOf(n) === label)[0];
const rows = (f) => walk(f, (n) => n.tag === 'tbody')[0].kids.map((r) => walk(r, (n) => n.type === 'text')[0].value);

function setup({ files = {}, fonts = null } = {}) {
  const doc = new CadDocument(); doc.name = 'A.dxf'; doc.uid = 'uA';
  const project = {}, msgs = [], saved = [];
  let form = null;
  const H = {
    app: { fileName: 'A.dxf', filePath: 'C:\\A\\A.dxf', parseCad, message: (m) => msgs.push(m) }, modelDoc: doc, doc, h: el, project: () => project, saveProject() {},
    toast: (m) => msgs.push(m), editor: { sel: new Set() }, $: () => null,
    saveBlob: async (name, blob) => { saved.push([name, Buffer.from(typeof blob === 'string' ? blob : await blob.arrayBuffer()).toString('latin1')]); return name; },
    openDlg: async (build) => { form = el('form'); build(form, () => {}, () => {}); },
  };
  let pick = null;
  const reads = [];
  globalThis.window = { desktop: {
    openFile: async () => pick, openPath: async (p) => { reads.push(p); return files[p] ? { name: p.split('\\').pop(), path: p, data: bufOf(files[p]) } : null; },
    ...(fonts ? { call: async (ns, m, p) => (m === 'list' ? fonts.map(({ bytes, ...x }) => x) : { bytes: fonts.find((x) => x.id === p.id).bytes }) } : {}),
  } };
  setHost(H);
  return { doc, H, project, msgs, saved, files, reads, setPick: (p) => { pick = p; }, open: async () => { await registry.actions.publish(); for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); return form; } };
}
const layout = (name) => ({ name, tab: 1, min: { x: 0, y: 0 }, max: { x: 297, y: 210 }, entities: [], viewports: [] });
const fileSheet = (file) => ({ id: 'x', src: 'file', file, layout: null, label: 'Ek', include: true, setup: {} });
const pdfHas = async (s, name) => s.includes(Buffer.from(name, 'utf16le').swap16().toString('hex').toUpperCase());

test('diyalog: başka çizim açılınca liste ve PDF bilgileri taşınmaz; aynı çizimde korunur, yeni pafta eklenir', async () => {
  const x = setup();
  x.doc.layouts = [layout('L1')];
  let f = await x.open();
  const metaIn = (form, i) => walk(form, (n) => n.maxlength === '500')[i];
  metaIn(f, 0).oninput({ target: { value: 'A başlığı' } });
  btn(f, 'Kapat').onclick();
  x.doc.layouts.push(layout('L2'));
  f = await x.open();
  assert.deepEqual(rows(f), ['A-L1', 'A-L2']); assert.equal(metaIn(f, 0).value, 'A başlığı');
  btn(f, 'Kapat').onclick();
  x.doc.uid = 'uB'; x.doc.name = 'B.dxf'; x.H.app.fileName = 'B.dxf'; x.H.app.filePath = 'C:\\A\\B.dxf';
  x.doc.layouts = [layout('L1'), layout('L2'), layout('L3')];
  f = await x.open();
  assert.deepEqual(rows(f), ['B-L1', 'B-L2', 'B-L3']); assert.equal(metaIn(f, 0).value, '');
});

test('ek çizim her yayında diskten okunur; okunamazsa eldeki kopya uyarıyla basılır; genel yükleme kancaları çalışmaz', async () => {
  const P = 'D:\\B\\ek.dxf';
  const x = setup({ files: { [P]: dxfOf([line('ESKI', 0)], ['ESKI']) } });
  let hook = 0; const fn = () => { hook++; }; registry.loadHooks.push(fn);
  try {
    let r = await runPublish([fileSheet(P)]);
    assert.equal(r.pages, 1); assert.ok(await pdfHas(x.saved.at(-1)[1], 'ek / ESKI'));
    x.files[P] = dxfOf([line('YENI', 0)], ['YENI']);
    r = await runPublish([fileSheet(P)]);
    assert.ok(await pdfHas(x.saved.at(-1)[1], 'ek / YENI')); assert.ok(!(await pdfHas(x.saved.at(-1)[1], 'ek / ESKI')));
    assert.deepEqual(r.stale, []);
    delete x.files[P];
    r = await runPublish([fileSheet(P)]);
    assert.deepEqual([r.pages, r.stale], [1, ['ek']]);
    assert.equal(hook, 0);
    assert.ok(registry.loadHooks.includes(fn), 'kanca listesi geri konur');
  } finally { registry.loadHooks.splice(registry.loadHooks.indexOf(fn), 1); }
});

test('ek çizimin dış referansı kendi klasöründen yüklenir; bulunamayan sonuçta bildirilir', async () => {
  const xref = (name, path) => { const d = new CadDocument(); d.addLayer('ANA', '#ff0000'); d.blocks.set(name, { name, basePoint: { x: 0, y: 0, z: 0 }, entities: [], _xref: { path, pathType: 'relative', file: path, overlay: false, status: 'unresolved', found: null } });
    d.addEntities('x', [line('ANA', 0), { type: 'INSERT', layer: 'ANA', name, insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]); return String(writeDxf2004(d)); };
  const P = 'E:\\proje\\host.dxf', R = 'E:\\proje\\zemin.dxf';
  const x = setup({ files: { [P]: xref('ZEMIN', 'zemin.dxf'), [R]: dxfOf([line('KOLON', 5)], ['KOLON']) } });
  let r = await runPublish([fileSheet(P)]);
  assert.deepEqual(r.xrefs, []);
  assert.ok(await pdfHas(x.saved.at(-1)[1], 'host / ZEMIN|KOLON'), 'dış referans içeriği basıldı');
  delete x.files[R]; // çizim aynı, referans dosyası gitti: önbellek kullanılmaz
  r = await runPublish([fileSheet(P)]);
  assert.deepEqual(r.xrefs, ['host: ZEMIN']);
});

test('web: aynı adlı iki farklı dosya ayrı çizim olarak yayınlanır', async () => {
  const x = setup();
  delete globalThis.window.desktop.openPath;
  const f = await x.open();
  const add = async (text) => { x.setPick({ name: 'plan.dxf', path: null, data: bufOf(text) }); await btn(f, 'Çizim ekle…').onclick(); };
  await add(dxfOf([line('BIR', 0)], ['BIR']));
  await add(dxfOf([line('IKI', 0)], ['IKI']));
  assert.deepEqual(rows(f), ['A-Model', 'plan-Model', 'plan-Model']);
  await btn(f, 'Yayınla').onclick({ currentTarget: {} });
  const s = x.saved.at(-1)[1];
  assert.ok(await pdfHas(s, 'plan / BIR')); assert.ok(await pdfHas(s, 'plan (2) / IKI'));
});

test('otomatik yazı tipi çizimdeki karakterlere göre; seçilen yazı tipinde olmayanlar bildirilir; "Otomatik" tercihi siler', async () => {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const text = (s) => ({ type: 'TEXT', layer: '0', text: s, startPoint: { x: 0, y: 0 }, endPoint: { x: 0, y: 0 }, textHeight: 40, rotation: 0 });
  const x = setup({ fonts: [{ id: 'f0', file: 'segoeui.ttf', name: 'segoeui', rank: 4, bytes: new Uint8Array(20) }, { id: 'f1', file: 'msyh.ttc', name: 'msyh', rank: 13, bytes: makeTestFont() }] });
  x.doc.addEntities('x', [text('Ж中漢')]);
  const warn = console.warn; console.warn = () => {};
  try {
    const cur = serializeList(sheetsForDoc(x.doc));
    const r = await runPublish(cur);
    assert.equal(r.font, 'VoltTest'); assert.equal(r.missing, '漢');
    const f = await x.open();
    const sel = walk(f, (n) => n.tag === 'select' && textOf(n).startsWith('Otomatiksegoeui'))[0];
    await sel.onchange({ target: { value: 'f1' } });
    assert.equal(store.get('vc.publish.font'), 'sys:msyh.ttc');
    await sel.onchange({ target: { value: '' } });
    assert.equal(store.has('vc.publish.font'), false);
  } finally { console.warn = warn; delete globalThis.localStorage; }
});

test('DSD yükleme çıktı türünü ve yer imlerini diyaloğa uygular', async () => {
  const x = setup();
  const f = await x.open();
  x.setPick({ name: 'l.dsd', path: null, data: bufOf('[DWF6Sheet:S]\r\nDWG=C:\\A\\A.dxf\r\nLayout=Model\r\n[Target]\r\nType=5\r\n[PdfOptions]\r\nCreateBookmarks=FALSE\r\n') });
  await btn(f, 'Liste yükle (DSD)…').onclick();
  assert.deepEqual(rows(f), ['S']);
  const radios = walk(f, (n) => n.type === 'radio');
  assert.deepEqual(radios.map((r) => r.checked), [false, true]);
  await btn(f, 'Listeyi kaydet (DSD)…').onclick();
  assert.match(x.saved.at(-1)[1], /Type=5/); assert.match(x.saved.at(-1)[1], /CreateBookmarks=FALSE/);
});

test('sonu eksik (yarım) ek çizim yayınlanınca sonuçta bildirilir', async () => {
  const P = 'D:\\B\\yarim.dxf', full = dxfOf([line('A', 0), line('A', 5)], ['A']);
  const x = setup({ files: { [P]: full } });
  assert.deepEqual((await runPublish([fileSheet(P)])).loss, []);
  x.files[P] = full.slice(0, full.lastIndexOf('EOF'));
  const r = await runPublish([fileSheet(P)]);
  assert.equal(r.pages, 1); assert.match(r.loss[0], /yarim\.dxf: .*yarım/);
});
