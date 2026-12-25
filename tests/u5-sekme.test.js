// Ü5.9 / Ü5.7 — çizim sekmeleri: saf liste mantığı, oturum kayıtları, dosya başına proje, sekme yöneticisi (gerçek CadDocument ile)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { SYSVARS } from '../src/sysvars.js';
import * as API from '../src/ext-api.js';
import { pathKey, neighbor, afterClose, moveTab, uniqueName, tabLabels, memoryPressure, tabShortcut } from '../src/tabs/model.js';
import { orphanRecords, parseSession, recKey, LEGACY } from '../src/tabs/session.js';

test('kurtarma kopyası ancak işlem tamamlanınca geçerli, kota hatasında önceki kopya korunur', async () => {
  const w = world();
  await w.open('A.vcad', null);
  const tab = w.tabs.active, key = recKey(w.tabs.sid, tab.id);
  tab.doc.dirty = true;
  const put = w.idb.put;
  w.idb.put = async () => { throw new Error('QuotaExceededError'); };
  assert.equal(await w.tabs.writeRec(tab), false);
  assert.equal(tab.rec, false);
  assert.ok(w.said.includes('recfail'));
  w.idb.put = put;
  assert.equal(await w.tabs.writeRec(tab), true);
  const saved = w.idb.m.get(key);
  tab.doc.addEntities('çiz', [line(4)]);
  w.idb.put = async () => { throw new Error('QuotaExceededError'); };
  assert.equal(await w.tabs.writeRec(tab), false);
  assert.equal(w.idb.m.get(key), saved);
  assert.equal(tab.rec, true);
});
import { projectKeys, projectFor, storeProject, readProjects, PROJECTS_KEY } from '../src/tabs/projects.js';
import { world, sleep, memStore, memIdb, line } from './_sekme-world.js';
import { APP_FIELDS } from '../src/tabs/state.js';
import { diskState, fileStamp } from '../src/platform/files.js';


test('liste mantığı: yol anahtarı, komşu, kapanış sırası, taşıma, ad, etiket', () => {
  assert.equal(pathKey('C:\\İş\\Plan.dwg'), pathKey('c:/İş/PLAN.dwg'));
  assert.notEqual(pathKey('/home/a/Plan.dwg'), pathKey('/home/a/plan.dwg'));
  const T = ['a', 'b', 'c'];
  assert.equal(neighbor(T, 'c', 1), 'a'); assert.equal(neighbor(T, 'a', -1), 'c');
  assert.equal(afterClose(T, 'b'), 'c'); assert.equal(afterClose(T, 'c'), 'b'); assert.equal(afterClose(['x'], 'x'), null);
  assert.equal(moveTab(T, 'a', 2), true); assert.deepEqual(T, ['b', 'c', 'a']); assert.equal(moveTab(T, 'a', 9), false);
  assert.equal(uniqueName('Yeni.dxf', ['yeni.DXF', 'Yeni 2.dxf']), 'Yeni 3.dxf');
  const L = tabLabels([1, 2, 3], (i) => ({ name: i < 3 ? 'plan.dwg' : 'x.dwg', path: `C:/p${i}/plan.dwg` }));
  assert.deepEqual([...L.values()], ['plan.dwg (p1)', 'plan.dwg (p2)', 'x.dwg']);
  assert.equal(memoryPressure({ items: [9e6] }), null); assert.equal(memoryPressure({ items: [1e6, 1e6] }), 'items'); assert.equal(memoryPressure({ items: [1, 1], used: 9, limit: 10 }), 'heap');
});

test('kısayollar: masaüstü Ctrl+Tab / Ctrl+F4 / Ctrl+N; tarayıcıda Alt karşılıkları; AltGr sayılmaz', () => {
  const k = (key, o = {}) => ({ key, code: '', ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...o });
  assert.equal(tabShortcut(k('Tab', { ctrlKey: true })), 'next'); assert.equal(tabShortcut(k('Tab', { ctrlKey: true, shiftKey: true })), 'prev');
  assert.equal(tabShortcut(k('F4', { ctrlKey: true })), 'close'); assert.equal(tabShortcut(k('n', { ctrlKey: true, code: 'KeyN' })), 'new');
  assert.equal(tabShortcut(k('Tab')), null); assert.equal(tabShortcut(k('PageDown', { altKey: true })), null);
  assert.equal(tabShortcut(k('PageDown', { altKey: true }), { web: true }), 'next'); assert.equal(tabShortcut(k('w', { altKey: true, code: 'KeyW' }), { web: true }), 'close');
  assert.equal(tabShortcut(k('w', { altKey: true, ctrlKey: true, code: 'KeyW' }), { web: true }), null);
  assert.equal(tabShortcut(k('n', { metaKey: true, code: 'KeyN' }), { mac: true }), 'new'); assert.equal(tabShortcut(k('n', { metaKey: true, code: 'KeyN' })), null);
});

test('kurtarma: yalnız sahipsiz kayıtlar; canlı pencerenin ve kendi oturumun kaydı listelenmez; eski tek kayıt okunur', async () => {
  const idb = memIdb();
  idb.m.set(LEGACY, { name: 'eski.dxf', time: 5, dxf: 'x' }).set(recKey('ben', 1), { time: 9, vcad: '{}' }).set(recKey('canli', 1), { time: 9, vcad: '{}' }).set(recKey('olu', 1), { time: 7, vcad: '{}' }).set('lisp-lib', []).set(recKey('olu', 2), { time: 8 });
  const locks = { query: async () => ({ held: [{ name: 'voltcad-window-canli' }], pending: [] }) };
  assert.deepEqual((await orphanRecords(idb, { sid: 'ben', locks })).map((r) => r.key), [recKey('olu', 1), LEGACY]);
  assert.deepEqual((await orphanRecords(idb, { sid: 'ben', now: 1000 })).map((r) => r.key), [LEGACY], 'kilit API yoksa taze kayıt başka pencerenin sayılır');
  assert.deepEqual(parseSession('{bozuk'), { files: [], active: null });
  assert.deepEqual(parseSession('{"files":[{"path":"a"},{"x":1},null],"active":"a"}'), { files: [{ path: 'a', name: '' }], active: 'a' });
});

test('pano projesi dosya başına: iki yol, boş proje yazılmaz, yer kalmayınca hiçbir kayıt silinmez ve yazılmadığı söylenir, .vcad saklanmaz', () => {
  const s = memStore(), P = (n) => ({ list: [{ name: n }], cur: 0 });
  assert.deepEqual(projectKeys({ fileName: 'a.vcad', filePath: 'C:/a.vcad' }), []);
  const k = projectKeys({ fileName: 'a.dwg', filePath: 'C:/a.dwg', savePath: 'C:/a_rev.dxf' });
  assert.equal(k.length, 2);
  storeProject(s, k, P('A'));
  storeProject(s, projectKeys({ fileName: 'b.dwg', filePath: 'C:/b.dwg' }), P('boş'), { blank: JSON.stringify(P('boş')) });
  assert.equal(projectFor(s, [pathKey('c:\\A_REV.dxf')]).list[0].name, 'A');
  assert.equal(projectFor(s, [pathKey('C:/b.dwg')]), null); assert.equal(readProjects(s).owner, pathKey('C:/b.dwg'));
  const small = memStore(230);
  const yazildi = []; for (let i = 0; i < 8; i++) yazildi.push(storeProject(small, ['k' + i], P('p' + i), { now: i }));
  assert.equal(yazildi[0], true); assert.equal(yazildi[7], false, 'yazılamayan kayıt bildirilir');
  yazildi.forEach((ok, i) => assert.equal(projectFor(small, ['k' + i])?.list[0].name ?? null, ok ? 'p' + i : null)); assert.ok(small.getItem(PROJECTS_KEY).length <= 230);
  for (let i = 0; i < 80; i++) assert.equal(storeProject(s, ['d' + i], P('d' + i), { now: i }), true);
  assert.equal(projectFor(s, ['d0']).list[0].name, 'd0', '60 dosyadan sonra da ilk kayıt durur');
});

// ---------------- yönetici ----------------
test('geçiş: belge, geri alma yığını, görünüm, seçim, katman, yol, pafta ve proje her sekmenin kendisinindir', async () => {
  const w = world();
  assert.equal(w.tabs.visible().length, 0, 'boş başlangıç sekmesi gösterilmez');
  await w.open('A.dwg', 'C:/x/A.dwg', 2);
  assert.equal(w.tabs.tabs.length, 1, 'boş sekme yeniden kullanılır');
  const A = w.tabs.active;
  w.renderer.view = { cx: 5, cy: 6, s: 7 }; w.renderer.selection.add([...w.doc.items.keys()][0]);
  w.editor.currentLayer = 'E-PANO'; w.app.savePath = 'C:/x/A_rev.dxf'; w.app.inLayout = true; w.app.layoutIndex = 0; w.renderer.layout = { name: 'L1' }; w.plot.window = [0, 0, 9, 9]; w.setProject({ list: [{ name: 'PANO-A' }], cur: 0 });
  w.doc.addEntities('ekle', [line(50)]);
  await w.open('B.dxf', 'C:/x/B.dxf', 1);
  const B = w.tabs.active;
  assert.notEqual(A.doc, B.doc); assert.equal(w.doc, B.doc);
  assert.equal(w.app.savePath, null); assert.equal(w.app.inLayout, false); assert.equal(w.renderer.layout, null); assert.equal(w.editor.currentLayer, '0');
  assert.equal(w.renderer.selection.size, 0); assert.equal(w.project.list[0].name, 'P0'); assert.equal(w.plot.window, null);
  assert.equal(w.doc.undoStack.length, 0);
  assert.ok(A.doc.dirty && !B.doc.dirty && w.tabs.anyDirty());
  assert.equal(await w.tabs.step(-1), true);
  assert.equal(w.doc, A.doc); assert.deepEqual(w.renderer.view, { cx: 5, cy: 6, s: 7 }); assert.equal(w.renderer.selection.size, 1);
  assert.equal(w.app.savePath, 'C:/x/A_rev.dxf'); assert.equal(w.app.fileName, 'A.dwg'); assert.equal(w.app.inLayout, true); assert.equal(w.renderer.layout.name, 'L1'); assert.equal(w.editor.currentLayer, 'E-PANO');
  assert.equal(w.project.list[0].name, 'PANO-A'); assert.deepEqual(w.plot.window, [0, 0, 9, 9]);
  w.doc.undo(); assert.equal(A.doc.items.size, 2); assert.equal(B.doc.items.size, 1);
});

test('aynı dosya ikinci kez açılmaz; dışarıda değişen dosya aynı sekmede yeniden yüklenir', async () => {
  const w = world();
  await w.open('A.dwg', 'C:\\x\\A.dwg'); const A = w.tabs.active;
  await w.open('B.dwg', 'C:/x/B.dwg');
  assert.equal(await w.open('A.dwg', 'c:/X/a.dwg'), false); assert.equal(w.tabs.active, A); assert.ok(w.said.includes('already'));
  w.tabs.expectReload('C:/x/A.dwg');
  assert.equal(await w.open('A.dwg', 'C:/x/A.dwg', 4), true); assert.equal(w.tabs.active, A); assert.equal(w.doc.items.size, 4); assert.equal(w.tabs.tabs.length, 2);
});

test('NEW: yeni sekme ve benzersiz ad; başarısız açma önceki çizime döner', async () => {
  const w = world();
  w.neu(); w.doc.addEntities('x', [line(1)]); w.neu();
  assert.equal(w.tabs.tabs.length, 2); assert.equal(w.app.fileName, 'Yeni 2.dxf');
  const cur = w.tabs.active;
  await w.tabs.enter({ name: 'bozuk.dwg', path: 'C:/bozuk.dwg' });
  assert.equal(w.tabs.tabs.length, 3); w.tabs.openFailed();
  assert.equal(w.tabs.tabs.length, 2); assert.equal(w.tabs.active, cur); assert.equal(w.app.fileName, 'Yeni 2.dxf');
  w.tabs.openFailed(); assert.equal(w.tabs.tabs.length, 2, 'çözümleme hatasında (enter çağrılmadı) hiçbir sekme kapanmaz');
});

test('süren komut iptal edilir; bitmeyen iş ve açık pencere geçişi engeller; kayıt beklenir', async () => {
  const w = world();
  await w.open('A.dwg', 'C:/A.dwg'); const A = w.tabs.active; await w.open('B.dwg', 'C:/B.dwg'); const B = w.tabs.active;
  let ended = null; w.editor.tool = { name: 'line', cancel: () => { ended = w.doc; } };
  await w.tabs.switchTo(A); assert.equal(ended, B.doc, 'komut kendi çizimi etkinken biter'); assert.equal(w.editor.tool, null);
  let free; API.holdTabs(new Promise((r) => { free = r; }));
  assert.equal(await w.tabs.switchTo(B), false); assert.ok(w.said.includes('busy')); assert.equal(w.tabs.active, A); free(); await sleep(1);
  w.opt.modal = true; assert.equal(await w.tabs.switchTo(B), false); assert.equal(await w.tabs.closeTab(A), false); w.opt.modal = false;
  let done; API.holdTabs(new Promise((r) => { done = r; }), { hard: true });
  const p = w.tabs.switchTo(B); await sleep(40); assert.equal(w.tabs.active, A, 'kayıt sürerken geçilmez'); done(); assert.equal(await p, true); assert.equal(w.tabs.active, B);
});

test('kapatma: vazgeç / kaydetme / kaydet; kayıttan vazgeçilirse çizim açık kalır; son sekmeden sonra boş belge', async () => {
  let ans = null;
  const w = world({ ask: () => ans });
  await w.open('A.dwg', 'C:/A.dwg'); const A = w.tabs.active; w.doc.addEntities('x', [line(3)]);
  await w.open('B.dwg', 'C:/B.dwg'); const B = w.tabs.active;
  assert.equal(await w.tabs.closeTab(A), false); assert.equal(w.tabs.active, A, 'sorulan çizim görünür'); assert.equal(w.tabs.tabs.length, 2);
  ans = 'save'; w.opt.saveOk = false; assert.equal(await w.tabs.closeTab(A), false); assert.ok(A.doc.dirty);
  w.opt.saveOk = true; assert.equal(await w.tabs.closeTab(A), true); assert.equal(w.tabs.active, B); assert.equal(A.closed, true);
  assert.equal(await w.tabs.closeActive(), true); assert.equal(w.tabs.visible().length, 0); assert.equal(w.app.fileName, null); assert.equal(w.doc.items.size, 0);
  assert.equal(await w.tabs.closeActive(), true); assert.equal(w.tabs.tabs.length, 1);
});

test('modül durumu (registerDocState): eski belge etkinken saklanır, yeni sekmede sıfırlanır, kapanınca bırakılır; hatalı modül geçişi durdurmaz', async () => {
  const w = world(); let S = 'boş'; const gone = [], seen = [];
  API.registerDocState({ key: 'hatali', save() { throw new Error('x'); }, restore() { throw new Error('y'); } });
  API.registerDocState({ key: 'm', save: (d) => { seen.push(d === w.doc); return S; }, restore: (d, st) => { S = st ?? 'boş'; }, forget: (st) => gone.push(st) });
  const warn = console.warn; console.warn = () => {};
  try {
    await w.open('A.dwg', 'C:/A.dwg'); S = 'A verisi'; const A = w.tabs.active;
    await w.open('B.dwg', 'C:/B.dwg'); assert.equal(S, 'boş'); S = 'B verisi';
    await w.tabs.switchTo(A); assert.equal(S, 'A verisi');
    await w.tabs.closeTab(A); assert.equal(S, 'B verisi'); assert.deepEqual(gone, ['A verisi']); assert.ok(seen.every(Boolean));
  } finally { console.warn = warn; API.registry.docStates = []; }
});

test('kurtarma kaydı: her kirli çizim kendi verisiyle; kaydedince / kapanınca silinir', async () => {
  let clock = 1e6; const w = world({ ask: () => 'discard', over: { now: () => clock } });
  await w.open('A.dwg', 'C:/A.dwg', 1); const A = w.tabs.active; w.doc.addEntities('x', [line(3)]);
  await w.open('B.dwg', 'C:/B.dwg', 5); const B = w.tabs.active; w.doc.addEntities('x', [line(3)]);
  await w.tabs.tick(); await w.tabs.tick();
  const recs = [...w.idb.m.values()]; assert.deepEqual(recs.map((r) => [r.name, JSON.parse(r.vcad).entities.length]).sort(), [['A.dwg', 2], ['B.dwg', 6]]);
  const t0 = recs[0].time; await w.tabs.tick(); assert.equal([...w.idb.m.values()][0].time, t0, 'değişmeyen çizim yeniden yazılmaz');
  w.doc.addEntities('y', [line(9)]); await w.tabs.tick(); assert.equal(JSON.parse(w.idb.m.get(recKey(w.tabs.sid, B.id)).vcad).entities.length, 6, 'etkin çizim dakikada bir');
  clock += 61000; await w.tabs.tick(); assert.equal(JSON.parse(w.idb.m.get(recKey(w.tabs.sid, B.id)).vcad).entities.length, 7);
  w.doc.dirty = false; w.tabs.saved(); await sleep(1); assert.equal(w.idb.m.has(recKey(w.tabs.sid, B.id)), false);
  await w.tabs.closeTab(A); await sleep(1); assert.equal(w.idb.m.size, 0);
});

test('DWG / DXF projesi dosyayla geri gelir; başka çizimin son projesi yeni açılana taşınmaz', async () => {
  const w = world(); await sleep(1);
  await w.open('A.dwg', 'C:/A.dwg'); w.setProject({ list: [{ name: 'PANO-A' }], cur: 0 });
  await w.tabs.closeActive(); await w.open('B.dwg', 'C:/B.dwg'); assert.equal(w.project.list[0].name, 'P0');
  await w.open('A.dwg', 'C:/A.dwg'); assert.equal(w.project.list[0].name, 'PANO-A');
});

test('onActiveDoc: yalnız etkin belgenin olayları; sekme değişince switch bilgisi; yoksa modelDoc.on', async () => {
  const w = world(), ev = [];
  await w.open('A.dwg', 'C:/A.dwg'); const A = w.doc; await w.open('B.dwg', 'C:/B.dwg');
  API.onActiveDoc((k, i, d) => ev.push([k, !!i?.switch, d === w.doc]), w.H);
  A.addEntities('arka', [line(1)]); assert.equal(ev.length, 0);
  w.doc.addEntities('ön', [line(1)]); await w.tabs.step(1);
  assert.deepEqual(ev, [['change', false, true], ['load', true, true]]);
  const d = new CadDocument(), got = []; API.onActiveDoc((k) => got.push(k), { modelDoc: d }); d.emit('change'); assert.deepEqual(got, ['change']);
});

test('app alanları: yeni sekmede tanımsız varsayılan alan silinir (önceki çizimin değeri sızmaz)', async () => {
  const w = world(); await w.open('A.dwg', 'C:/A.dwg');
  for (const k of Object.keys(APP_FIELDS)) w.app[k] ??= 'A:' + k;
  w.app.dwgSaved = { path: 'C:/A.dwg' };
  await w.open('B.dwg', 'C:/B.dwg');
  for (const [k, v] of Object.entries(APP_FIELDS)) if (!['fileName', 'filePath', 'savePath'].includes(k)) assert.deepEqual(w.app[k], v, k);
});

test('Ü5.7 diskState: açtıktan sonra değişen / silinen dosya; izin yoksa engellemez', async () => {
  const f = (t, s) => ({ lastModified: t, size: s }), h = (x) => ({ getFile: async () => { if (x instanceof Error) throw x; return x; } });
  const st = fileStamp(f(1, 10));
  assert.equal(await diskState(h(f(1, 10)), st), 'same'); assert.equal(await diskState(h(f(2, 10)), st), 'changed');
  assert.equal(await diskState(h(Object.assign(new Error(), { name: 'NotFoundError' })), st), 'missing'); assert.equal(await diskState(h(Object.assign(new Error(), { name: 'NotAllowedError' })), st), 'same');
});

test('kaynak bağları: yenileme / dil değişimi bütün sekmelere bakar; kurulu uygulama tek pencerede açar; masaüstü çoklu seçim', async () => {
  const { readFileSync } = await import('node:fs');
  const rd = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
  assert.match(rd('src/ext/pwa.js'), /registry\.fileTabs\?\.anyDirty\(\)/); assert.match(rd('src/ext/language.js'), /registry\.fileTabs\?\.anyDirty\(\)/);
  const m = JSON.parse(rd('public/manifest.webmanifest'));
  assert.ok(m.file_handlers.every((f) => f.launch_type === 'single-client')); assert.ok(m.launch_handler.client_mode.includes('focus-existing'));
  assert.match(rd('electron/main.cjs'), /multi \? \['openFile', 'multiSelections'\]/); assert.match(rd('src/main.js'), /openFile\(undefined, \{ multi: !!EXT\.fileTabs \}\)/);
});

test('NEW: yüklenemeyen şablon yarım sekme bırakmaz; başlangıç sekmesi boş belgeyle yenilenir, diğer sekmeler kalır', async () => {
  const w = world(), first = w.doc;
  assert.equal(w.tabs.enterNew(), true); w.doc.addLayer('YARIM'); w.tabs.openFailed();
  assert.equal(w.tabs.tabs.length, 1); assert.notEqual(w.doc, first); assert.ok(!w.doc.layers.has('YARIM'));
  await w.open('A.dwg', 'C:/A.dwg'); const A = w.tabs.active;
  assert.equal(w.tabs.enterNew(), true); w.tabs.openFailed();
  assert.equal(w.tabs.tabs.length, 1); assert.equal(w.tabs.active, A); assert.equal(w.doc.items.size, 1);
});

test('kurtarma kaydının zamanı içeriğin alındığı andır (büyük çizimde metin üretimi uzun sürer)', async () => {
  let clock = 1000;
  const w = world({ over: { now: () => clock } });
  await w.open('A.dwg', 'C:/a.dwg', 900); w.doc.addEntities('y', [line(9)]);
  const p = w.tabs.writeRec(w.tabs.active); clock = 9000; await p;
  assert.equal(w.idb.m.get(recKey(w.tabs.sid, w.tabs.active.id)).time, 1000);
});
