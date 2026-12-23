// Ü5.9 ikinci bağımsız inceleme: sekmeler + yeni kayıt akışı birleştikten sonra bulunan veri kaybı / karışma yolları
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { recKey } from '../src/tabs/session.js';
import { createFileService } from '../src/platform/files.js';
import { world, sleep, line } from './_sekme-world.js';

const src = (f) => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');

test('.vcad: açılışın hemen ardından başka dosya açılırsa pano değişikliği yine kaydedilmemiş sayılır', async () => {
  const w = world();
  await w.open('A.vcad', 'C:/A.vcad'); const A = w.tabs.active; w.setProject({ list: [{ name: 'A1' }], cur: 0 });
  await w.open('B.vcad', 'C:/B.vcad'); // arada zamanlayıcı çalışmadı (çoklu açma)
  await sleep(2); await w.tabs.switchTo(A); w.tabs.projectChanged(); assert.equal(A.doc.dirty, false);
  w.project.list[0].name = 'DEĞİŞTİ'; w.tabs.projectChanged(); assert.equal(A.doc.dirty, true);
});

test('yalnız pano projesi değişen boş .vcad da kurtarma kaydına girer', async () => {
  const w = world();
  await w.open('A.vcad', 'C:/A.vcad', 0); await sleep(2); w.project.list[0].name = 'X'; w.tabs.projectChanged();
  await w.tabs.tick(); assert.ok(w.idb.m.has(recKey(w.tabs.sid, w.tabs.active.id)));
});

test('kapatma: komut iptalinde ya da açık alanda yazılan değişiklik sorulmadan atılmaz', async () => {
  let asked = 0, field = null;
  const w = world({ ask: () => { asked++; return null; }, over: { commitEdits: () => { const f = field; field = null; f?.(); } } });
  await w.open('A.dxf', 'C:/A.dxf'); const A = w.tabs.active; await w.open('B.dxf', 'C:/B.dxf'); const B = w.tabs.active;
  w.editor.tool = { cancel: () => B.doc.addEntities('x', [line(5)]) };
  assert.equal(await w.tabs.closeTab(B), false); assert.equal(asked, 1); assert.ok(w.tabs.tabs.includes(B));
  await w.tabs.switchTo(A); field = () => w.doc.addEntities('x', [line(6)]);
  assert.equal(await w.tabs.closeTab(A), false); assert.equal(asked, 2); assert.equal(A.doc.items.size, 2);
});

test('geçiş: yazılmakta olan alan kendi çizimine işlenir', async () => {
  let field = null;
  const w = world({ over: { commitEdits: () => { const f = field; field = null; f?.(); } } });
  await w.open('A.dxf', 'C:/A.dxf'); const A = w.tabs.active; await w.open('B.dxf', 'C:/B.dxf'); const B = w.tabs.active;
  field = () => w.doc.addEntities('x', [line(6)]);
  await w.tabs.switchTo(A); assert.equal(B.doc.items.size, 2); assert.equal(A.doc.items.size, 1);
  assert.match(src('ext/filetabs.js'), /thumb, commitEdits,/); assert.match(src('ext/propspalette.js'), /pal\.doc !== ed\.doc/);
});

test('kapatma sorusu açıkken dosya gelirse belge sorunun altından değişmez; Kaydet doğru çizimi yazar', async () => {
  const opt = { modal: false }; let answer = null;
  opt.ask = () => { opt.modal = true; return new Promise((r) => { answer = (k) => { opt.modal = false; r(k); }; }); };
  const w = world(opt);
  await w.open('A.dxf', 'C:/A.dxf'); const A = w.tabs.active; w.doc.addEntities('x', [line(3)]);
  let free; const { holdTabs } = await import('../src/ext-api.js'); holdTabs(new Promise((r) => { free = r; }));
  const opening = w.open('B.dxf', 'C:/B.dxf'); await sleep(5); // süren işi bekliyor
  free(); const closing = w.tabs.closeTab(A); await sleep(100);
  assert.equal(w.tabs.active, A, 'soru sürerken sekme değişmedi');
  answer('save'); assert.equal(await closing, true); assert.deepEqual(w.log.filter((x) => x.startsWith('kaydet')), ['kaydet:A.dxf']);
  await opening; assert.equal(w.app.fileName, 'B.dxf'); assert.equal(w.tabs.tabs.length, 1);
});

test('sıcak tutamaçlar ve süren sürükleme öbür çizime geçmez', async () => {
  const w = world();
  await w.open('A.dxf', 'C:/A.dxf'); w.editor.hotGrips = new Set(['1:end']); w.editor._gh = { id: 1 };
  await w.open('B.dxf', 'C:/B.dxf'); assert.ok(!w.editor.hotGrips?.size); assert.equal(w.editor._gh, null);
  assert.match(src('ext/clipboard.js'), /key: 'clipdrag', save: \(\) => \{ if \(D\) endDrag/);
});

test('masaüstü: kayıt pencereleri öbür sekmelerin dosyalarını bildirir', async () => {
  const w = world();
  await w.open('A.dxf', 'C:/A.dxf'); await w.open('B.dwg', 'C:/B.dwg'); w.app.savePath = 'C:/B.dxf'; await w.open('C.dxf', 'C:/C.dxf');
  assert.deepEqual(w.tabs.pathsElsewhere().sort(), ['C:/A.dxf', 'C:/B.dwg', 'C:/B.dxf']);
  for (const f of ['savedrawing.js', 'main.js', 'ext/dwginplace.js']) assert.match(src(f), /avoid: (EXT|registry)\.fileTabs\?\.pathsElsewhere/, f);
});

test('tarayıcı: kayıt seçicisinde başka sekmenin dosyası seçilirse yazılmaz', async () => {
  const w = world({ over: { handleOf: (st) => (st === undefined ? w.cur : st?.h) || null } });
  const file = (n) => ({ name: n, wrote: 0, async isSameEntry(o) { return o.name === n; }, async createWritable() { const f = this; return { async write() { f.wrote++; }, async close() {} }; } });
  const { registry } = await import('../src/ext-api.js');
  registry.docStates = [{ key: 'pwafiles', save: () => ({ h: w.cur }), restore: (d, st) => { w.cur = st?.h || null; } }];
  await w.open('A.dxf', null); w.cur = file('A.dxf'); await w.open('B.dxf', null); w.cur = file('B.dxf');
  let pick = file('A.dxf');
  const svc = createFileService({ caps: { fsaSave: true }, win: { showSaveFilePicker: async () => pick }, nav: {}, taken: (h) => w.tabs.handleElsewhere(h) });
  assert.equal(await svc.save({ name: 'B.dxf', data: 'x', key: 'dxf' }), null); assert.equal(pick.wrote, 0); assert.equal(svc.handleFor('dxf') || null, null);
  pick = file('B.dxf'); assert.equal((await svc.save({ name: 'B.dxf', data: 'x', key: 'dxf' })).how, 'fsa'); assert.equal(pick.wrote, 1);
});
