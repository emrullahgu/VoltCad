// Katalog eklentisi (src/ext/catalog.js): sahte ana makineyle komutlar, proje katmanı kalıcılığı, akıllı nesneler,
// sembol katalog kimliği (geri al, .vcad, DXF 2004 gidiş-dönüş), içe aktarma penceresi, kütüphane, rapor bölümü
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { examplePanel } from '../src/panel.js';
import { normalizeLibredwg } from '../src/normalize.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { memoryLibrary, CATALOG_XKEY } from '../src/catalog.js';
import '../src/ext/dxfcompat.js'; // VOLTCAD XDATA yazıcısı + geri yükleme
import { S, loadGeneric, initLibrary, flushLibrary, lookup, syncProjectLayer, applyToProject, assignSelected, placeSelected, syncAll, commitImport, importFlow, checkCatalog, sourceText } from '../src/ext/catalog.js';

const GEN = Object.fromEntries(fs.readdirSync('data/catalog/generic').map((f) => [f, JSON.parse(fs.readFileSync(`data/catalog/generic/${f}`, 'utf8'))]));
const ins = (name, x, y, extra = {}) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, ...extra });

function fakeH() {
  const node = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat().filter((k) => k != null), replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } });
  return node;
}
function find(n, pred) {
  if (!n || typeof n !== 'object') return null;
  if (pred(n)) return n;
  for (const k of n.kids || n.items || []) { const r = find(k, pred); if (r) return r; }
  return null;
}
const textOf = (n) => (n == null ? '' : typeof n === 'string' ? n : (n.kids || []).map(textOf).join(''));

async function setup() {
  const doc = new CadDocument();
  ensureSymbolBlock(doc, 'VC_MCB');
  ensureSymbolBlock(doc, 'VC_TRAFO');
  doc.addEntities('x', [ins('VC_MCB', 0, 0), ins('VC_MCB', 10, 0), ins('VC_TRAFO', 20, 0)]);
  const project = { list: [examplePanel()], cur: 0, source: { SkQ: '', Sr: '', uk: '', Pk: '', Ur: 400, c: 1.1 } };
  const msgs = [], toasts = [], saved = [];
  let saves = 0;
  const h = fakeH();
  const ed = {
    doc, sel: new Set(), tool: null, app: { message: (m, bad) => msgs.push([m, !!bad]), activeSymbol: null },
    run(name) { if (String(name).startsWith('symbol:')) this.tool = { name: 'symbol', block: name.slice(7) }; else { const n = registry.commands[String(name).toUpperCase()] || name; registry.actions[n]?.(this, {}); } },
    selectionChanged() {},
  };
  const H = {
    app: ed.app, editor: ed, renderer: { request() {} }, get doc() { return doc; }, get modelDoc() { return doc; }, h, $: () => ({ classList: { add() {}, remove() {} } }),
    toast: (m, bad) => toasts.push([m, !!bad]), fmt: String, saveBlob: (...a) => saved.push(a),
    project: () => H._project, saveProject: () => { saves++; },
    autoClick: null,
    openDlg: (build) => new Promise((resolve) => {
      const f = { items: [], append(...x) { this.items.push(...x.flat().filter((k) => k != null)); } };
      build(f, resolve, () => {});
      H.lastDlg = f;
      if (H.autoClick) { const b = find({ kids: f.items }, (n) => n.tag === 'button' && textOf(n) === H.autoClick); if (b) { b.attrs.onclick(); return; } }
      resolve(null);
    }),
  };
  H._project = project;
  S.pdRef = null; S.sel = null; S.armed = null; S.panelEl = null;
  for (const l of ['project', 'user', 'generic']) S.store.layers[l].clear();
  setHost(H);
  await loadGeneric(GEN);
  await initLibrary(memoryLibrary());
  return { doc, project, ed, H, msgs, toasts, saved, saves: () => saves };
}

test('komutlar, sekme ve XDATA alanı kayıtlı', () => {
  for (const c of ['CATALOG', 'KATALOG', 'CATIMPORT', 'KATALOGAL', 'CATEXPORT', 'KATALOGVER', 'CATASSIGN', 'KATALOGATA', 'CATINFO', 'KATALOGBILGI', 'CATPLACE', 'KATALOGYERLESTIR', 'CATSYNC', 'KATALOGESITLE', 'CATCHECK', 'KATALOGDENETLE']) assert.ok(registry.commands[c], c);
  for (const a of ['catalog', 'catimport', 'catexport', 'catassign', 'catinfo', 'catplace', 'catsync', 'catcheck']) assert.ok(registry.actions[a], a);
  assert.ok(registry.tabs.some((t) => t.key === 'catalog' && t.label === 'Katalog'));
  assert.ok(registry.xdataFields.some((f) => f.key === CATALOG_XKEY));
});

test('akıllı nesneler: trafo → kaynak, cihaz/kablo → devre, kayıt projeye gömülür ve proje verisine yazılır', async () => {
  const { project, saves } = await setup();
  assert.ok(S.store.size('generic') >= 80);
  const ch = applyToProject('gen-trafo-oil-1000kva', { type: 'source' });
  assert.deepEqual([project.source.Sr, project.source.uk, project.source.Pk, project.source.catalogId], [1000, 6, 10.5, 'gen-trafo-oil-1000kva']);
  assert.ok(ch.length >= 4);
  const pn = project.list[0];
  applyToProject('gen-mcb-1p-c-6ka', { type: 'circuit', panel: pn.name, index: 0 });
  applyToProject('gen-cable-n2xh-4', { type: 'circuit', panel: pn.name, index: 0 });
  applyToProject('gen-mccb-160-3p-tm-36ka', { type: 'main', panel: pn.name });
  applyToProject('gen-cable-nyy-50', { type: 'feeder', panel: pn.name });
  assert.deepEqual([pn.circuits[0].curve, pn.circuits[0].cable, pn.mainKind, pn.feeder.cable], ['C', 'N2XH 3x4', 'MCCB', 'NYY 5x50']);
  assert.ok(saves() >= 4);
  // gömülen kayıtlar pano projesinin eklenti verisinde (.vcad "panels" ve tarayıcı deposu)
  const ids = project.ext.catalog.items.map((r) => r.id).sort();
  assert.deepEqual(ids, ['gen-cable-n2xh-4', 'gen-cable-nyy-50', 'gen-mcb-1p-c-6ka', 'gen-mccb-160-3p-tm-36ka', 'gen-trafo-oil-1000kva']);
  assert.equal(project.ext.catalog.schema, 'voltcad.catalog/1');
  assert.throws(() => applyToProject('yok', { type: 'source' }), /Katalogda yok/);
  assert.throws(() => applyToProject('gen-cable-nyy-50', { type: 'main', panel: pn.name }), /ana şalter/);
  assert.throws(() => applyToProject('gen-mcb-1p-c-6ka', { type: 'main', panel: 'YOK' }), /Pano yok/);
});

test('proje değişince (.vcad açıldı) proje katmanı yeniden yüklenir; jenerik kütüphanede olmayan gömülü kayıt kullanılabilir', async () => {
  const { H } = await setup();
  const own = { id: 'proj-kurgusal-trafo', kind: 'TRAFO', description: 'Kurgusal proje trafosu', electrical: { Sr_kVA: 800, uk_pct: 5.5, Pk_W: 9000, P0_W: 700, Ur_lv_V: 400 }, source: { type: 'user', ref: 'etiket (kurgusal)' } };
  H._project = { list: [examplePanel()], cur: 0, source: { catalogId: 'proj-kurgusal-trafo', Sr: 630, uk: 4 }, ext: { catalog: { schema: 'voltcad.catalog/1', items: [own] } } };
  assert.equal(lookup('proj-kurgusal-trafo').electrical.uk_pct, 5.5);
  assert.equal(S.store.layerOf('proj-kurgusal-trafo'), 'project');
  const r = syncAll();
  assert.match(r.text, /güncellendi/);
  assert.deepEqual([H._project.source.Sr, H._project.source.uk, H._project.source.Pk], [800, 5.5, 9]);
  // eski projeye dön: proje katmanı boşalır
  H._project = { list: [examplePanel()], cur: 0 };
  syncProjectLayer();
  assert.equal(S.store.size('project'), 0);
  assert.equal(lookup('proj-kurgusal-trafo'), null);
});

test('sembol eklemeleri: CATASSIGN tek geri alma adımı, .vcad ve DXF 2004 gidiş-dönüşünde catalogId korunur', async () => {
  const { doc, ed, msgs } = await setup();
  const ids = doc.order.slice(0, 2);
  assignSelected(ed, 'gen-mcb-1p-c-6ka');
  assert.match(msgs.at(-1)[0], /sembolleri/); // seçim yok
  for (const id of ids) ed.sel.add(id);
  assert.equal(assignSelected(ed, 'gen-mcb-1p-c-6ka'), 2);
  assert.deepEqual(ids.map((id) => doc.items.get(id).e.catalogId), ['gen-mcb-1p-c-6ka', 'gen-mcb-1p-c-6ka']);
  assert.equal(S.store.layerOf('gen-mcb-1p-c-6ka'), 'project');
  doc.undo();
  assert.deepEqual(ids.map((id) => doc.items.get(id).e.catalogId), [undefined, undefined]);
  doc.redo();
  assert.equal(doc.items.get(ids[0]).e.catalogId, 'gen-mcb-1p-c-6ka');
  assert.equal(assignSelected(ed, 'gen-mcb-1p-c-6ka'), 0); // zaten atanmış: yeni adım yok
  // CATINFO
  ed.run('CATINFO');
  assert.match(msgs.at(-1)[0], /gen-mcb-1p-c-6ka: Jenerik MCB/);
  // .vcad
  const d2 = new CadDocument();
  d2.loadNative(JSON.parse(JSON.stringify(doc.toNative())), 'p.vcad');
  assert.equal([...d2.items.values()].filter((it) => it.e.catalogId === 'gen-mcb-1p-c-6ka').length, 2);
  // DXF 2004 → libredwg geri okuma
  const txt = writeDxf2004(doc);
  assert.ok(txt.includes(CATALOG_XKEY) && txt.includes('gen-mcb-1p-c-6ka'));
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  const raw = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const d3 = new CadDocument();
  d3.load({ header: raw.header, layers: raw.tables.LAYER.entries, ltypes: raw.tables.LTYPE.entries, blocks: raw.tables.BLOCK_RECORD.entries, entities: raw.entities }, 'geri.dxf');
  const back = [...d3.items.values()].map((it) => it.e).filter((e) => e.type === 'INSERT');
  assert.equal(back.length, 3);
  assert.deepEqual(back.map((e) => e.catalogId ?? null), ['gen-mcb-1p-c-6ka', 'gen-mcb-1p-c-6ka', null]);
});

test('CATPLACE: sembol aracı silahlanır, eklenen INSERT kimliği alır; araç değişince bırakılır', async () => {
  const { doc, ed, msgs } = await setup();
  assert.equal(placeSelected(ed, 'gen-cable-nyy-16'), false); // kablonun sembolü yok
  assert.match(msgs.at(-1)[0], /sembol yok/);
  assert.equal(placeSelected(ed, 'gen-rccb-2p-typea'), true);
  assert.equal(ed.tool.block, 'VC_KAK');
  ensureSymbolBlock(doc, 'VC_KAK');
  doc.addEntities('Sembol', [ins('VC_KAK', 5, 5), ins('VC_MCB', 6, 6)]);
  const added = doc.order.slice(-2).map((id) => doc.items.get(id).e);
  assert.deepEqual(added.map((e) => e.catalogId ?? null), ['gen-rccb-2p-typea', null]);
  doc.addEntities('Sembol', [ins('VC_KAK', 7, 7)]);
  assert.equal(doc.items.get(doc.order.at(-1)).e.catalogId, 'gen-rccb-2p-typea');
  ed.tool = { name: 'line' }; // başka araç
  doc.addEntities('Sembol', [ins('VC_KAK', 8, 8)]);
  assert.equal(doc.items.get(doc.order.at(-1)).e.catalogId, undefined);
  assert.equal(S.armed, null);
});

test('içe aktarma penceresi (CSV sütun eşleme) → kullanıcı kütüphanesi → IndexedDB yerine bellek deposu; yeniden yükleme', async () => {
  const { H } = await setup();
  const lib = S.lib;
  const csv = 'Üretici;Parça no;Açıklama;In [A];Icn [kA]\nKurgusal;K-C10;Kurgusal MCB C10;10;6\nKurgusal;K-B16;Kurgusal MCB B16;16;10\n';
  H.autoClick = 'İçe aktar';
  const r = await importFlow({ name: 'kurgusal.csv', data: new TextEncoder().encode(csv).buffer });
  assert.deepEqual(r.added, ['user-kurgusal-k-c10', 'user-kurgusal-k-b16']);
  assert.equal(lookup('user-kurgusal-k-b16').trip.params.curve, 'B');
  assert.equal(lookup('user-kurgusal-k-b16').source.ref, 'kurgusal.csv');
  await flushLibrary();
  const saved = await lib.load();
  assert.deepEqual(saved.items.map((x) => x.id), ['user-kurgusal-k-c10', 'user-kurgusal-k-b16']);
  // yeni oturum: kütüphane depodan geri gelir
  S.store.clear('user');
  await initLibrary(lib);
  assert.equal(S.store.size('user'), 2);
  // JSON paketi önizleme penceresi → proje katmanı
  H.autoClick = 'İçe aktar';
  const pkg = { schema: 'voltcad.catalog/1', items: [{ id: 'kurgusal-pano', kind: 'ENCLOSURE', description: 'Kurgusal pano gövdesi', mech: { W: 600, H: 1800, D: 400 }, source: { type: 'user' } }] };
  const r2 = await importFlow({ name: 'p.json', data: new TextEncoder().encode(JSON.stringify(pkg)).buffer });
  assert.deepEqual(r2.added, ['kurgusal-pano']);
  assert.equal(S.store.layerOf('kurgusal-pano'), 'user');
  const r3 = commitImport(pkg.items, 'project', 'rename');
  assert.deepEqual(r3.added, ['kurgusal-pano']);
  assert.ok(H._project.ext.catalog.items.some((x) => x.id === 'kurgusal-pano'));
});

test('denetim, eşitleme raporu, rapor bölümü, sekme çizimi', async () => {
  const { doc, ed, H, project } = await setup();
  project.list[0].circuits[0].catalogId = 'kayip-kayit';
  doc.addEntities('x', [ins('VC_MCB', 30, 0, { catalogId: 'baska-kayip' })]);
  const c = checkCatalog();
  assert.deepEqual(c.missing.sort(), ['baska-kayip', 'kayip-kayit']);
  const s = syncAll();
  assert.equal(s.missing.length, 1);
  assert.equal(s.insMissing, 1);
  // rapor bölümü
  applyToProject('gen-trafo-oil-400kva', { type: 'source' });
  const D = { out: [], heading(t) { this.out.push(['h', t]); }, kv(rows) { this.out.push(['kv', rows]); }, para(t) { this.out.push(['p', t]); } };
  for (const fn of registry.reportSections) fn(D, {});
  const kv = D.out.find((x) => x[0] === 'kv' && x[1].some((r) => r[0] === 'gen-trafo-oil-400kva'));
  assert.ok(kv, JSON.stringify(D.out));
  assert.match(kv[1].find((r) => r[0] === 'gen-trafo-oil-400kva')[1], /jenerik, tipik değer/);
  assert.equal(kv[1].find((r) => r[0] === 'kayip-kayit')[1], 'katalogda yok');
  assert.match(sourceText({ source: { type: 'import', ref: 'liste.csv', date: '2026-11-30' } }), /içe aktarılmış — liste.csv \(2026-11-30\)/);
  // sekme: arama, seçim, ayrıntı ve eylem düğmeleri
  const el = { kids: [], replaceChildren(...k) { this.kids = k; }, isConnected: true };
  const tab = registry.tabs.find((t) => t.key === 'catalog');
  S.q.text = '630kva';
  S.sel = 'gen-trafo-oil-630kva';
  tab.render(el);
  assert.ok(find(el, (n) => n.tag === 'td' && textOf(n).includes('Jenerik yağlı dağıtım trafosu 630 kVA')));
  const btn = find(el, (n) => n.tag === 'button' && textOf(n) === 'Kaynağa (trafo) uygula');
  assert.ok(btn);
  btn.attrs.onclick();
  assert.equal(project.source.Sr, 630);
  S.q.text = ''; S.sel = 'gen-cable-nym-2p5';
  tab.render(el);
  assert.ok(find(el, (n) => n.tag === 'button' && textOf(n) === 'Devre kablosu'));
  assert.ok(find(el, (n) => n.tag === 'button' && textOf(n) === 'Pano besleme kablosu'));
  assert.ok(!find(el, (n) => n.tag === 'button' && textOf(n) === 'Sembolle yerleştir'));
  void ed; void H;
});
