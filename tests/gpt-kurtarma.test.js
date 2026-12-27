// Dış inceleme (gpt-kurtarma.md): kaybolan düzenleme, çizimler arasında karışan veri, kurtarma kayıtları, standart düzeltmeleri
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { bindTextSize } from '../src/props/current.js';
import { recKey } from '../src/tabs/session.js';
import { projectFor, projectsByName, ownerNote } from '../src/tabs/projects.js';
import { createFileIds, createRecentStore } from '../src/platform/files.js';
import { sanitizeMacro } from '../src/actrec.js';
import { importDimStyles } from '../src/dimstyle.js';
import { checkStandards, fixProblems, commitFix, parseStandard, getDimStyleTable } from '../src/standards.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { CadDocument } from '../src/document.js';
import * as blocks from '../src/ext/blocks.js';
import { macros } from '../src/ext/actrec.js';
import { layerFollows } from '../src/ext/standards.js';
import '../src/ext/compare.js';
import '../src/ext/dimstyle.js';
import { world, line, sleep, memIdb } from './_sekme-world.js';

const docStates = [...registry.docStates];
/** Sekme dünyası + gerçek modüllerin sekme durumları */
const kur = async (opt) => {
  const w = world(opt);
  registry.docStates = docStates;
  Object.assign(w.editor, { newEntityProps: () => ({ layer: '0', colorIndex: 256, lineType: '', isVisible: true }), selectionChanged() {}, run() {} });
  w.H.toast = () => {}; w.app.message = () => {};
  const inits = registry.inits; registry.inits = [];
  setHost(w.H);
  registry.inits = inits;
  await sleep(5);
  return w;
};
const rec = (w, x) => { const r = w.idb.m.get(recKey(w.tabs.sid, x.id)); return r ? JSON.parse(r.vcad) : null; };

test('yeniden yükleme: dosya okunurken yapılan düzenleme sorulmadan silinmez', async () => {
  for (const discard of [false, true]) {
    const w = await kur({ discard });
    await w.open('A.dxf', 'C:/A.dxf', 1); await sleep(5);
    const tab = w.tabs.active;
    w.tabs.expectReload('C:/A.dxf');
    assert.equal(await w.tabs.beforeOpen('C:/A.dxf'), true); // temiz çizim: sorulmadan okunmaya başlar
    w.doc.addEntities('x', [line(7)]);
    const go = w.tabs.enter({ name: 'A.dxf', path: 'C:/A.dxf' });
    if (discard) await go; else await assert.rejects(go, (e) => e.cancelled === true);
    assert.equal(w.log.filter((x) => x === 'sor').length, 1);
    assert.equal(w.tabs.active, tab); assert.equal(w.doc.items.size, 2); assert.equal(w.tabs.tabs.length, 1);
    if (!discard) { assert.equal(await w.tabs.beforeOpen('C:/A.dxf'), false, 'vazgeçilen yükleme sonraki açmayı etkilemez'); }
  }
  const w = await kur({ discard: false }); // arada düzenleme yoksa soru yok
  await w.open('A.dxf', 'C:/A.dxf', 1); await sleep(5); w.tabs.expectReload('C:/A.dxf');
  assert.equal(await w.open('A.dxf', 'C:/A.dxf', 3), true); assert.equal(w.doc.items.size, 3); assert.equal(w.log.includes('sor'), false);
});

test('arka plandaki çizimin kurtarma kaydı blok düzenleme oturumunu taşır; oturum bitince taşımaz', async () => {
  const w = await kur();
  await w.open('A.dxf', 'C:/A.dxf', 0); await sleep(5);
  const A = w.tabs.active, a = w.doc;
  a.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0, z: 0 }, entities: [line(10)] });
  const [id] = a.addEntities('i', [{ type: 'INSERT', layer: '0', name: 'B', insertionPoint: { x: 50, y: 0 }, xScale: 1, yScale: 1, rotation: 0 }]);
  assert.equal(blocks._startBedit(w.editor, 'B', a.items.get(id).e, id), true);
  await w.open('B.dxf', 'C:/B.dxf', 1); await sleep(5);
  await w.tabs.writeRec(A);
  assert.equal(rec(w, A).docExt.bedit?.name, 'B');
  assert.equal(w.H.vcadData().docExt.bedit, undefined, 'öbür çizime yazılmaz');
  await w.tabs.switchTo(A);
  assert.equal(blocks._bsave(w.editor), true);
  await w.tabs.switchTo(w.tabs.tabs[1]); await w.tabs.writeRec(A);
  assert.equal(rec(w, A).docExt.bedit, undefined);
});

test('çizimle saklanan makro yalnız kendi çizimine ve onun arka plan kurtarma kaydına yazılır', async () => {
  const w = await kur(), hook = registry.nativeHooks.find((k) => k.key === 'actrec');
  const m = sanitizeMacro({ name: 'M1', script: 'LINE\n0,0\n1,0\n\n', inDrawing: true });
  await w.open('A.dxf', 'C:/A.dxf', 1); const A = w.tabs.active;
  hook.load(w.doc, { sysvars: {}, macros: [m] });
  assert.ok(macros().some((x) => x.id === m.id), 'kitaplığa da girer');
  const names = (n) => (n.docExt.actrec?.macros || []).map((x) => x.name);
  assert.deepEqual(names(w.H.vcadData()), ['M1']);
  w.doc.dirty = true;
  await w.open('B.dxf', 'C:/B.dxf', 1); await sleep(5);
  assert.deepEqual(names(w.H.vcadData()), []);
  await w.tabs.writeRec(A); assert.deepEqual(names(rec(w, A)), ['M1']);
  macros().splice(0); // kitaplıktan silinse de çizimdeki kalır
  await w.tabs.writeRec(A); assert.deepEqual(names(rec(w, A)), ['M1']);
});

test('arka plandaki çizimin karşılaştırma ayarları kurtarma kaydında kalır', async () => {
  const w = await kur(), hook = registry.nativeHooks.find((k) => k.key === 'compare');
  await w.open('A.dxf', 'C:/A.dxf', 1); const A = w.tabs.active;
  hook.load(w.doc, { v: 1, opts: { reverse: true }, last: null, clouds: ['u1'] }); w.doc.dirty = true;
  await w.open('B.dxf', 'C:/B.dxf', 1);
  await w.tabs.writeRec(A);
  assert.deepEqual(rec(w, A).docExt.compare?.clouds, ['u1']);
  assert.equal(w.H.vcadData().docExt.compare, undefined);
});

test('boş çizimde yalnız TEXTSIZE değişse de kurtarma kaydı yazılır; dokunulmamışta yazılmaz', async () => {
  for (const yol of ['tick', 'flush']) {
    const w = await kur(); bindTextSize(w.app);
    await w.open('bos.vcad', 'C:/bos.vcad', 0); w.app.textHeight = null; await sleep(5);
    w.doc.dirty = true; await w.tabs[yol](); assert.equal(rec(w, w.tabs.active), null, 'dokunulmamış');
    w.app.textHeight = 7; w.doc.dirty = true;
    await w.tabs[yol](); assert.ok(rec(w, w.tabs.active), yol);
  }
});

test('.sv$: arka plandaki kaydedilmemiş çizim de kendi içeriği ve yoluyla yazılır; değişmedikçe yinelenmez', async () => {
  const { _test } = await import('../src/ext/savesafe.js');
  docStates.push(...registry.docStates.filter((x) => x.key === 'savesafe' && !docStates.includes(x)));
  const w = await kur(), yaz = [], old = globalThis.window, F = registry.fileTabs;
  globalThis.window = { desktop: { call: async (_n, ad, v) => { if (ad === 'write') yaz.push(v); return { file: v?.key + '.sv$' }; } } };
  registry.fileTabs = w.tabs;
  const bekle = async () => { for (let i = 0; i < 100 && _test.S.writing; i++) await sleep(5); };
  try {
    await w.open('A.dxf', 'C:/A.dxf', 1); await sleep(5);
    const A = w.tabs.active; w.doc.addEntities('x', [line(5)]); _test.tick(); assert.equal(yaz.length, 0, 'süre dolmadı');
    await w.open('B.dxf', 'C:/B.dxf', 5); await sleep(5);
    A.modules.get('savesafe').dirtySince = 1;
    _test.tick(); await bekle();
    assert.equal(yaz.length, 1); assert.equal(yaz[0].path, 'C:/A.dxf'); assert.equal(yaz[0].name, 'A.dxf');
    assert.equal(JSON.parse(new TextDecoder().decode(yaz[0].bytes)).entities.length, 2);
    A.modules.get('savesafe').lastWrite = 1; _test.tick(); await bekle(); assert.equal(yaz.length, 1);
    w.doc.addEntities('x', [line(6)]); yaz.length = 0;
    await _test.flushAll(); assert.deepEqual(yaz.map((x) => x.path).sort(), ['C:/A.dxf', 'C:/B.dxf']);
  } finally { registry.fileTabs = F; if (old === undefined) delete globalThis.window; else globalThis.window = old; }
});

// ---------------------------------------------------------------- tarayıcı: aynı adlı iki dosya
const tutamak = (n) => ({ n, isSameEntry: async (o) => o?.n === n });
const kimlik = () => { const idb = memIdb(); return createFileIds({ get: () => idb.get('k'), put: (l) => idb.put('k', l) }); };

test('dosya kimliği: tutamak ayırır ve kalıcıdır; tutamaksız dosya içerikle tanınır, indirilen kopya kimliği sürdürür', async () => {
  const ids = kimlik(), ac = (h, d) => ids.open({ name: 'floor.dxf', handle: h, data: d });
  const w = await ac(tutamak('W'), 'bir'), e = await ac(tutamak('E'), 'bir');
  assert.notEqual(w.id, e.id); assert.deepEqual(e.others, [w.id]);
  assert.equal((await ac(tutamak('W'), 'değişti')).id, w.id);
  const x = await ac(null, 'iki'); assert.deepEqual(x.others, []); assert.notEqual(x.id, w.id);
  assert.equal((await ac(null, 'iki')).id, x.id); assert.notEqual((await ac(null, 'üç')).id, x.id);
  assert.equal(await ids.saved({ id: x.id, name: 'floor.dxf', data: 'dört' }), x.id); assert.equal((await ac(null, 'dört')).id, x.id);
  assert.equal(await ids.saved({ id: x.id, name: 'floor.dxf', handle: tutamak('E'), data: 'x' }), e.id, 'başka dosyaya yazıldı');
  // depo okunamıyorsa kayıtların üzerine yazılmaz, kimlik yine ayrıdır
  let yazildi = 0; const bozuk = createFileIds({ get: async () => { throw new Error('kapalı'); }, put: async () => { yazildi++; } });
  const warn = console.warn; console.warn = () => {};
  try { assert.ok((await bozuk.open({ name: 'a.dxf', data: 'x' })).id); assert.equal(yazildi, 0); } finally { console.warn = warn; }
});

test('dosya kimliği: yanıt vermeyen tarayıcı deposu açmayı ve kaydetmeyi durdurmaz', { timeout: 5000 }, async () => {
  const warn = console.warn, asili = () => new Promise(() => {}); console.warn = () => {};
  try {
    for (const kv of [{ get: asili, put: asili }, { get: async () => [], put: asili }]) {
      const ids = createFileIds({ ...kv, wait: 20 }), r = await ids.open({ name: 'a.dxf', data: 'x' });
      assert.ok(r.id); assert.equal(await ids.saved({ id: r.id, name: 'a.dxf', data: 'y' }), r.id);
    }
  } finally { console.warn = warn; }
});

test('tarayıcı: aynı adlı iki DXF pano projesini paylaşmaz; sekme değişse, kapanıp açılsa da', async () => {
  const ids = kimlik(); let acilan = null, etkin = null; const sorular = [];
  let yanit = null;
  const over = { fileIdOf: (st) => (st === undefined ? etkin : st), openingId: async () => acilan, askProject: async (n, r) => { sorular.push(r.p.list[0].name); return r.p.list[0].name === yanit; } };
  const w = await kur({ over });
  registry.docStates = [{ key: 'pwafiles', save: () => etkin, restore: (_d, st) => { etkin = st || null; } }];
  const ac = async (h, veri) => { acilan = await ids.open({ name: 'floor.dxf', handle: h, data: veri }); const id = acilan.id; await w.tabs.enter({ name: 'floor.dxf' }); etkin = id; w.load('floor.dxf', null, 1); acilan = null; await sleep(5); return w.tabs.active; };
  const ad = () => w.project.list[0].name;
  await ac(tutamak('W'), 'w'); const W = w.tabs.active; w.setProject({ list: [{ name: 'A' }], cur: 0 }); w.tabs.projectChanged();
  const E = await ac(tutamak('E'), 'e'); assert.equal(ad(), 'P0'); assert.equal(sorular.length, 0, 'başka dosya olduğu biliniyor');
  w.setProject({ list: [{ name: 'B' }], cur: 0 }); w.tabs.projectChanged();
  await w.tabs.closeTab(E); assert.equal(w.tabs.active, W); assert.equal(ad(), 'A');
  await ac(tutamak('E'), 'e'); assert.equal(ad(), 'B');
  // kimliği tanınmayan dosya: aynı adlı kayıt sorulmadan kullanılmaz; yanıt bir kez sorulur
  await ac(null, 'yeni içerik'); assert.deepEqual(sorular.slice(0, 2), ['B', 'A']); assert.equal(ad(), 'P0');
  const n = sorular.length; await ac(null, 'yeni içerik'); assert.equal(sorular.length, n);
  yanit = 'B'; await ac(null, 'başka içerik'); assert.equal(sorular.at(-1), 'B'); assert.equal(ad(), 'B');
  w.setProject({ list: [{ name: 'C' }], cur: 0 }); w.tabs.projectChanged(); w.tabs.keepProject();
  await ac(tutamak('E'), 'e'); assert.equal(ad(), 'B', 'ödünç alınan veri ayrı kopyadır');
});

test('eski sürümün yalnız adla sakladığı proje silinmez, adaydır; sahiplik notunda kimlik görünmez', () => {
  const m = new Map(), s = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
  s.setItem('voltcad.panels.byfile', JSON.stringify({ owner: 'ad:kat.dxf#ab12', v: 2, map: { 'ad:kat.dxf': { t: 5, p: { list: [{ name: 'ESKİ' }] } }, 'ad:kat.dxf#zz': { t: 9, p: { list: [{ name: 'Z' }] } }, 'ad:kat.dxf2.dxf': { t: 9, p: { list: [{ name: 'Y' }] } } } }));
  assert.deepEqual(projectsByName(s, 'KAT.dxf', ['zz']).map((r) => r.p.list[0].name), ['ESKİ']);
  assert.equal(projectsByName(s, 'KAT.dxf').length, 2); assert.equal(projectFor(s, ['ad:kat.dxf']).list[0].name, 'ESKİ');
  assert.match(ownerNote('ad:kat.dxf#ab12'), /"kat\.dxf"/);
});

test('son dosyalar: aynı adlı başka çizimin yerel kopyası silinmez; aynı dosyanın kopyası yenilenir', async () => {
  let v = { consent: true, list: [] }; const m = new Map();
  const rs = createRecentStore({ meta: { get: () => v, set: (x) => { v = x; } }, blobs: { put: async (k, d) => m.set(k, d), get: async (k) => m.get(k), del: async (k) => m.delete(k), clear: async () => m.clear() }, now: () => 1 });
  await rs.remember('floor.dxf', 'batı', 'w'); await rs.remember('floor.dxf', 'doğu', Promise.resolve('e'));
  assert.equal(rs.list().length, 2); assert.equal(m.size, 2);
  await rs.remember('floor.dxf', 'doğu2', 'e'); assert.equal(rs.list().length, 2); assert.equal(m.size, 2);
  const son = await rs.load(rs.list()[0].key); assert.equal(new TextDecoder().decode(son.data), 'doğu2'); assert.equal(son.id, 'e');
});

// ---------------------------------------------------------------- standartlar
const g140 = (txt, ad) => { const L = txt.split(/\r?\n/).map((x) => x.trim()), i = L.findIndex((x, k) => x === ad && L[k - 1] === '2' && L.slice(Math.max(0, k - 12), k).includes('AcDbDimStyleTableRecord')); const j = L.findIndex((x, k) => k > i && x === '140' && (k - i) % 2 === 1); return i < 0 ? null : Number(L[j + 1]); };

test('CHECKSTANDARDS ölçü stili düzeltmesi dosyaya yazılan tabloyu değiştirir; geri alınır, .vcad turunda kalır', () => {
  const doc = new CadDocument();
  importDimStyles(doc, [{ name: 'Office', DIMTXT: 5 }, { name: 'ESKI', DIMTXT: 2, DIMTIH: 1 }]);
  const [id] = doc.addEntities('x', [{ type: 'DIMENSION', layer: '0', _native: true, _kind: 'linear', _dimTxt: 2.5, styleName: 'ESKI' }]);
  const std = parseStandard({ dimStyles: [{ name: 'Office', DIMTXT: 2.5 }] });
  const dims = () => checkStandards(doc, std).problems.filter((p) => p.kind === 'dimstyle');
  assert.deepEqual(dims().map((p) => p.name), ['Office', 'ESKI']);
  assert.equal(g140(writeDxf2004(doc), 'Office'), 5);
  const n = doc.undoStack.length;
  commitFix(doc, fixProblems(doc, std, dims().map((problem) => ({ problem, target: 'Office' }))));
  assert.equal(doc.undoStack.length, n + 1);
  assert.equal(dims().length, 0); assert.equal(g140(writeDxf2004(doc), 'Office'), 2.5); assert.equal(g140(writeDxf2004(doc), 'ESKI'), null);
  assert.equal(doc.items.get(id).e.styleName, 'Office', 'VoltCAD ölçüsü silinen stile bağlı kalmaz');
  const d2 = new CadDocument(); d2.loadNative(JSON.parse(JSON.stringify(doc.toNative())), 'x.vcad');
  assert.equal(getDimStyleTable(d2).get('OFFICE').DIMTXT, 2.5); assert.equal(checkStandards(d2, std).stats.dimstyle.checked > 0, true);
  doc.undo(); assert.equal(doc._dimStyles.tbl.Office.DIMTXT, 5); assert.equal(doc._dimStyles.tbl.ESKI.DIMTIH, 1); assert.equal(doc.items.get(id).e.styleName, 'ESKI');
  doc.redo(); assert.equal(doc._dimStyles.tbl.Office.DIMTXT, 2.5); assert.equal(doc._dimStyles.tbl.ESKI, undefined);
});

test('yok sayılan standart sorunu, standart başka değer isteyince yeniden açılır', () => {
  const doc = new CadDocument(); doc.addLayer('Wires', '#ff0000');
  const bak = (color, ignored = []) => checkStandards(doc, parseStandard({ layers: [{ name: 'Wires', color }, { name: '0' }] }), { ignored }).problems.find((p) => p.name === 'Wires');
  const k = bak(2).key;
  assert.equal(bak(2, [k]).ignored, true); assert.equal(bak(3, [k]).ignored, false);
});

test('LAYTRANS geri alınınca geçerli katman da döner; sonradan seçilen katman kalır', () => {
  const doc = new CadDocument(); doc.addLayer('PRIZ', '#ffffff'); doc.addLayer('X', '#ffffff');
  const ed = { currentLayer: 'PRIZ' }, inits = registry.inits; registry.inits = []; setHost({ modelDoc: doc, editor: ed }); registry.inits = inits;
  const std = parseStandard({ layers: [{ name: 'E-PRIZ' }, { name: 'X' }], layerMap: [{ from: 'PRIZ', to: 'E-PRIZ' }] });
  const back = layerFollows(ed, doc, () => {}), p = checkStandards(doc, std).problems.find((x) => x.name === 'PRIZ');
  commitFix(doc, fixProblems(doc, std, [{ problem: p }]), { onRestore: back });
  ed.currentLayer = 'E-PRIZ'; back.done();
  doc.undo(); assert.equal(ed.currentLayer, 'PRIZ');
  doc.redo(); assert.equal(ed.currentLayer, 'E-PRIZ');
  ed.currentLayer = 'X'; doc.undo(); assert.equal(ed.currentLayer, 'X');
});
