// Ü5.9 bağımsız inceleme: veri kaybı ve çizimler arası karışma senaryoları (her test eski kodda başarısızdı)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { recKey } from '../src/tabs/session.js';
import { world, sleep, line } from './_sekme-world.js';

const rec = (w, x) => JSON.parse(w.idb.m.get(recKey(w.tabs.sid, x.id)).vcad);

test('kurtarma: olay yayımlamayan değişiklik (pafta, ölçek listesi) etkin ve arka plan çiziminde de yazılır', async () => {
  let clock = 1e6; const w = world({ over: { now: () => clock } });
  await w.open('A.dwg', 'C:/A.dwg', 1); const A = w.tabs.active; w.doc.addEntities('x', [line(3)]);
  await w.tabs.tick(); assert.equal(rec(w, A).ltscale, 1);
  w.doc.ltscale = 7; w.doc.dirty = true; clock += 61000; await w.tabs.tick();
  assert.equal(rec(w, A).ltscale, 7, 'etkin çizim');
  w.doc.ltscale = 9; w.doc.dirty = true;
  await w.open('B.dwg', 'C:/B.dwg'); await w.tabs.tick();
  assert.equal(rec(w, A).ltscale, 9, 'arka plana geçen çizim');
});

test('yeniden yükleme kaydedilmemiş değişikliği sormadan silmez; vazgeçme ve başarısızlık bir sonraki açmayı etkilemez', async () => {
  const w = world({ discard: false });
  await w.open('A.dwg', 'C:/A.dwg', 2); const A = w.tabs.active; w.doc.addEntities('x', [line(3)]);
  w.tabs.expectReload('C:/A.dwg');
  assert.equal(await w.open('A.dwg', 'C:/A.dwg', 5), false); assert.ok(w.log.includes('sor')); assert.equal(A.doc.items.size, 3);
  assert.equal(await w.open('A.dwg', 'C:/A.dwg', 5), false); assert.equal(A.doc.items.size, 3, 'eski istek kalmadı: yalnız sekmeye geçilir'); assert.ok(w.said.includes('already'));
  w.tabs.expectReload('C:/A.dwg'); w.tabs.openFailed(); // çözümleme hatası
  assert.equal(await w.open('A.dwg', 'C:/A.dwg', 5), false); assert.equal(A.doc.items.size, 3);
  w.opt.discard = true; w.tabs.expectReload('C:/A.dwg');
  assert.equal(await w.open('A.dwg', 'C:/A.dwg', 5), true); assert.equal(A.doc.items.size, 5); assert.equal(w.tabs.tabs.length, 1);
});

test('SAVEALL / kapatırken kaydet: arka plandayken diskte değişen dosyanın üzerine yazılmaz, soru bekler', async () => {
  let ready = false;
  const w = world({ ask: () => 'save', over: { fileReady: async () => { await sleep(5); return ready; } } });
  await w.open('A.dwg', 'C:/A.dwg'); const A = w.tabs.active; w.doc.addEntities('x', [line(3)]);
  await w.open('B.dwg', 'C:/B.dwg'); const B = w.tabs.active;
  assert.equal(await w.tabs.saveAll(), 0); assert.equal(w.tabs.active, A, 'soru sorulan çizim görünür'); assert.ok(A.doc.dirty);
  await w.tabs.switchTo(B); assert.equal(await w.tabs.closeTab(A), false); assert.ok(w.tabs.tabs.includes(A));
  assert.equal(w.log.filter((x) => x.startsWith('kaydet')).length, 0);
  ready = true; assert.equal(await w.tabs.closeTab(A), true); assert.ok(w.log.includes('kaydet:A.dwg'));
});

test('.vcad: pano projesi değişince çizim kaydedilmemiş sayılır; sekme değişimi / yükleme yanlış alarm vermez; DXF kaydı yetmez', async () => {
  const w = world();
  await w.open('A.vcad', 'C:/A.vcad'); const A = w.tabs.active; w.setProject({ list: [{ name: 'DOSYADAN' }], cur: 0 }); w.tabs.projectChanged(); await sleep(2);
  assert.equal(A.doc.dirty, false, 'yüklemede gelen proje değişiklik değildir');
  await w.open('B.dwg', 'C:/B.dwg'); await sleep(2); w.setProject({ list: [{ name: 'B' }], cur: 0 }); w.tabs.projectChanged(); assert.equal(w.doc.dirty, false, 'DWG projesi dosya başına saklanır');
  await w.tabs.switchTo(A); w.tabs.projectChanged(); assert.equal(A.doc.dirty, false);
  w.project.list[0].name = 'DEĞİŞTİ'; w.tabs.projectChanged(); assert.equal(A.doc.dirty, true);
  A.doc.dirty = false; w.tabs.saved(); assert.equal(A.doc.dirty, true); assert.ok(w.said.includes('project'));
  A.doc.dirty = false; w.tabs.saved({ native: true }); assert.equal(A.doc.dirty, false);
  w.tabs.projectChanged(); assert.equal(A.doc.dirty, false);
});

test('kaynak bağları: pano kaydı, .vcad kaydı ve içe aktarma sekme yöneticisine bağlı', () => {
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(main, /const savePanel = [^\n]*projectChanged/); assert.match(main, /saved: \(o\) => EXT\.fileTabs\?\.saved\?\.\(o\)/); assert.match(readFileSync(new URL('../src/savedrawing.js', import.meta.url), 'utf8'), /d\.saved\?\.\(\{ native: id === 'vcad', edited \}\)/);
  assert.match(main, /: holdTabs\(work\)/); assert.match(main, /confirmDiscard: \(p\) => confirmDiscard\(p\)/);
});

test('IFC: işçi çalışırken başka çizime geçildiyse model öbür çizime ya da yanlış birimle yazılmaz', async () => {
  const { importBytes, _internal } = await import('../src/ext/ifc.js');
  const { CadDocument } = await import('../src/document.js');
  const A = new CadDocument(), B = new CadDocument(); let cur = A;
  const H = { get modelDoc() { return cur; }, toast() {}, unitMm: () => 1 };
  _internal.setClient({ load: async () => { cur = B; return { meshes: [], summary: { storeys: [], spaces: [], counts: {} }, warnings: [] }; } });
  try { await assert.rejects(importBytes('a.ifc', new Uint8Array(4), { H }), /Başka çizim/); } finally { _internal.setClient(null); }
  assert.equal(B._ifc?.models?.length || 0, 0); assert.equal(A._ifc?.models?.length || 0, 0);
});

test('XREF: denetim sürerken sekme değişse de göreli yol kendi çiziminin klasöründe aranır', async () => {
  const { _xrefInternals } = await import('../src/ext/xref.js');
  const { setHost } = await import('../src/ext-api.js');
  const app = { filePath: 'C:/isA/ana.dwg' }, asked = [], old = globalThis.window;
  const blk = (n) => ({ name: n, entities: [], _xref: { path: '.\\' + n + '.dxf', status: 'loaded', hash: 'x' } });
  const doc = { blocks: new Map([['X1', blk('X1')], ['X2', blk('X2')]]), layouts: [], items: new Map(), layers: new Map() };
  setHost({ app, toast() {}, get modelDoc() { return doc; } });
  globalThis.window = { desktop: { openPath: async (q) => { asked.push(q.replaceAll('\\', '/')); app.filePath = 'C:/isB/baska.dwg'; return null; } } };
  try { await _xrefInternals.checkStatus(doc, { quiet: true }); } finally { globalThis.window = old; }
  assert.ok(asked.length >= 2, 'iki referans da arandı'); assert.equal(asked.filter((q) => q.includes('isB')).length, 0);
});
