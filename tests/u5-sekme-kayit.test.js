// Ü5.9 + Ü2.5: çizim sekmeleri ile kayıt akışı birlikte — hiçbir çizimin yolu, biçimi ya da disk özeti başka çizimde kullanılmaz.
// Gerçek belge, gerçek sekme yöneticisi, gerçek createSaver ve gerçek yazıcılar; sahte disk ve pencere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createSaver } from '../src/savedrawing.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDxf } from '../src/dxfwriter.js';
import { registry, holdTabs, tabsHeld } from '../src/ext-api.js';
import { recKey } from '../src/tabs/session.js';
import { world, sleep, line } from './_sekme-world.js';

const enc = (s) => new TextEncoder().encode(s);
const h = (tag, at = {}, ...kids) => ({ tag, ...at, kids: kids.flat().filter((x) => x != null), append(...a) { this.kids.push(...a.flat().filter((x) => x != null)); }, addEventListener() {} });
const walk = (e) => (typeof e === 'string' ? [] : [e, ...e.kids.flatMap(walk)]);
const text = (e) => (typeof e === 'string' ? e : e.kids.map(text).join(' '));

/** Sekmeler + kaydedici: src/main.js'teki bağlantının aynısı */
function rig({ answers = [], pick = (o) => 'C:/is/' + o.defaultName, slow = 0 } = {}) {
  const w = world({ ask: () => w.saver.askUnsaved().then((r) => r?.k ?? null) });
  registry.fileTabs = w.tabs;
  const saves = [], toasts = [], dialogs = [], disk = {};
  const openDlg = (build) => new Promise((res) => {
    const f = h('form'); build(f, res, () => {}); dialogs.push(text(f));
    const a = answers.shift(), b = a && walk(f).find((x) => x.tag === 'button' && text(x).trim() === a);
    if (a && !b) throw new Error(`"${a}" yok: ${text(f)}`);
    if (b) b.onclick(); else res(null);
  });
  w.saver = createSaver({
    get doc() { return w.doc; }, app: w.app, EXT: registry, h, openDlg, toast: (m) => toasts.push(m), writeDxf2004, writeDxf,
    desktop: { async saveFile(o) { saves.push(o); if (slow) await sleep(slow); const p = o.path || pick(o); if (p) disk[p] = o.data; return p; } },
    vcadPack: () => ({ data: JSON.stringify(w.doc.toNative({})), mime: 'application/json' }),
    getSysvar: (_n, d) => d, setSysvar() {}, runSaveHandlers: async () => false, savePathNeedsRewrite: () => false, updateTitle() {},
    hold: (p) => holdTabs(p, { hard: true }), saved: (o) => registry.fileTabs.saved(o),
  });
  w.H.tabCore.save = () => w.saver.save();
  const open = async (name, path, data = path) => { const rec = w.saver.readDisk(path, enc(data)); if (!(await w.open(name, path))) return false; w.saver.adoptDisk(rec); return true; };
  const neu = () => { const r = w.neu(); w.saver.watch(w.doc); w.saver.markNew(); return r; };
  const edit = () => { w.doc.addEntities('x', [line(9)]); };
  return Object.assign(w, { openFile: open, newFile: neu, edit, saves, toasts, dialogs, disk, answers });
}

test('kayıt durumu çizim başına: yol, biçim ve disk özeti sekmeler arasında karışmaz', async () => {
  const w = rig();
  await w.openFile('A.dxf', 'C:/A.dxf', 'a-içeriği'); const A = w.tabs.active; w.edit();
  assert.equal(await w.saver.save({ saveAs: true, format: 'dxfr12', path: 'C:/A12.dxf', quiet: true }), true);
  await w.openFile('B.vcad', 'C:/B.vcad', 'b-içeriği'); const B = w.tabs.active; w.edit();
  assert.equal(w.saver.state.bound, null, 'B, A\'nın dosyasına bağlı değil');
  assert.equal(await w.saver.save(), true);
  assert.equal(w.saves.at(-1).path, 'C:/B.vcad'); assert.ok(w.saves.at(-1).expect, 'B kendi özetini gönderir');
  const sumB = (await w.saves.at(-1).expect).sha256;
  await w.tabs.switchTo(A); w.edit();
  assert.equal(await w.saver.save(), true);
  const s = w.saves.at(-1);
  assert.equal(s.path, 'C:/A12.dxf'); assert.match(s.data, /AC1009/, 'A R12 kalır'); assert.notEqual(s.expect.sha256, sumB);
  assert.equal(B.doc.dirty, false); assert.equal(A.doc.dirty, false);
});

test('açılan dosyanın özeti yeni sekmeye yazılır, önceki çizime değil', async () => {
  const w = rig();
  await w.openFile('A.dxf', 'C:/A.dxf'); const A = w.tabs.active;
  await w.openFile('B.dxf', 'C:/B.dxf');
  assert.deepEqual(w.saver.state.known.map((x) => x.path), ['C:/B.dxf']);
  await w.tabs.switchTo(A); assert.deepEqual(w.saver.state.known.map((x) => x.path), ['C:/A.dxf']);
});

test('ikinci yeni çizim de adlandırılmamıştır: ilk kayıtta ad sorulur; "yeni" işareti öbür sekmeye geçmez', async () => {
  const w = rig({ pick: () => 'C:/is/iki.dxf' });
  await w.openFile('A.dxf', 'C:/A.dxf'); const A = w.tabs.active; w.edit();
  w.newFile(); const N = w.tabs.active; w.edit();
  assert.equal(w.saver.isUntitled(), true);
  await w.tabs.switchTo(A); assert.equal(w.saver.isUntitled(), false);
  await w.tabs.switchTo(N); assert.equal(await w.saver.save(), true);
  assert.equal(w.saves.at(-1).path ?? null, null, 'pencere açılır'); assert.equal(w.app.savePath, 'C:/is/iki.dxf');
  assert.equal(w.saver.isUntitled(), false); assert.equal(A.doc.dirty, true);
});

test('kayıt sürerken sekme değişmez; bitince doğru çizim temiz olur', async () => {
  const w = rig({ slow: 40 });
  await w.openFile('B.vcad', 'C:/B.vcad'); const B = w.tabs.active;
  await w.openFile('A.vcad', 'C:/A.vcad'); const A = w.tabs.active; w.edit();
  const job = w.saver.save(); await sleep(1);
  assert.equal(tabsHeld().hard, 1);
  const sw = w.tabs.switchTo(B);
  assert.equal(await job, true); await sw;
  assert.equal(A.doc.dirty, false); assert.equal(w.saves.length, 1); assert.equal(w.saves[0].path, 'C:/A.vcad');
});

test('başka sekmede açık dosyanın üzerine kaydedilmez', async () => {
  const w = rig();
  await w.openFile('A.dxf', 'C:/A.dxf'); await w.openFile('B.dxf', 'C:/B.dxf'); w.edit();
  assert.equal(await w.saver.save({ saveAs: true, format: 'dxf2004', path: 'c:\\a.dxf', quiet: true }), false);
  assert.equal(w.saves.length, 0); assert.match(w.toasts.at(-1), /başka bir sekmede açık/); assert.equal(w.doc.dirty, true);
});

test('SAVEALL: bütün sekmeler kendi yoluna; komutun tek tanımı var', async () => {
  const w = rig();
  await w.openFile('A.vcad', 'C:/A.vcad'); w.edit(); await w.openFile('B.vcad', 'C:/B.vcad'); w.edit(); await w.openFile('C.vcad', 'C:/C.vcad'); const C = w.tabs.active;
  assert.equal(await w.tabs.saveAll(), 2);
  assert.deepEqual(w.saves.map((s) => s.path), ['C:/A.vcad', 'C:/B.vcad']); assert.equal(w.tabs.active, C); assert.equal(w.tabs.anyDirty(), false);
  const dir = new URL('../src/ext/', import.meta.url), src = readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n');
  assert.equal(src.match(/(registerCommand|def)\(\['SAVEALL'/g).length, 1);
  assert.ok(/registry\.saveAllDrawings = /.test(readFileSync(new URL('filetabs.js', dir), 'utf8')));
});

test('kapanış: her kaydedilmemiş çizim sorulur; Vazgeç hepsini bırakır, Kaydetme kurtarma kaydını siler', async () => {
  const w = rig();
  await w.openFile('A.vcad', 'C:/A.vcad'); const A = w.tabs.active; w.edit(); await w.tabs.writeRec(A);
  assert.equal(w.tabs.asksOnClose(), false, 'tek ve görünen çizim: işletim sistemi penceresi yeter');
  await w.openFile('B.vcad', 'C:/B.vcad'); const B = w.tabs.active;
  assert.equal(w.tabs.asksOnClose(), true, 'görünmeyen kaydedilmemiş çizim');
  w.edit();
  w.answers.push('Kaydet'); // B'de yanıt yok → vazgeç
  assert.equal(await w.tabs.confirmQuit(), false);
  assert.equal(w.dialogs.length, 2); assert.equal(A.doc.dirty, false); assert.equal(B.doc.dirty, true); assert.equal(w.tabs.active, B);
  await w.tabs.switchTo(A); w.edit(); await w.tabs.writeRec(A); assert.ok(w.idb.m.has(recKey(w.tabs.sid, A.id)));
  w.answers.push('Hayır, kaydetme', 'Kaydet');
  assert.equal(await w.tabs.confirmQuit(), true);
  assert.equal(w.tabs.anyDirty(), false, 'kaydetme denen çizim yeniden sorulmaz'); assert.equal(A.doc.dirty, true, 'ama içeriği durur');
  assert.equal(w.idb.m.has(recKey(w.tabs.sid, A.id)), false); assert.equal(w.tabs.tabs.length, 2);
  await w.tabs.switchTo(A); w.edit(); assert.equal(w.tabs.anyDirty(), true, 'yeniden değişirse yine sorulur');
});

test('CLOSE: Kaydet / Kaydetme / Vazgeç; başarısız kayıt çizimi kapatmaz', async () => {
  let ok = false;
  const w = rig({ pick: () => (ok ? 'C:/is/yeni.dxf' : null) });
  await w.openFile('A.dxf', 'C:/A.dxf'); w.newFile(); const N = w.tabs.active; w.edit();
  w.answers.push('Vazgeç'); assert.equal(await w.tabs.closeTab(N), false);
  w.answers.push('Kaydet'); assert.equal(await w.tabs.closeTab(N), false); assert.ok(w.tabs.tabs.includes(N), 'kayıt penceresinden vazgeçildi');
  ok = true; w.answers.push('Kaydet'); assert.equal(await w.tabs.closeTab(N), true); assert.equal(w.app.filePath, 'C:/A.dxf');
});

test('resim araması çizimin kendi klasöründe yapılır; sekme değişince yarım kalan arama dönüşte sürer', async () => {
  const { createImageLoader } = await import('../src/raster/store.js');
  const { rasterState } = await import('../src/raster/state.js');
  const mk = () => ({ blocks: new Map(), items: new Map(), layouts: [] });
  const A = mk(), B = mk(), hosts = []; let cur = A, path = 'C:/isA/a.dxf', go = null;
  const L = createImageLoader({ io: { read: async (q) => { hosts.push(q.host); cur = B; path = 'C:/isB/b.dxf'; await sleep(1); return null; } }, dirs: () => new Promise((r) => { go = () => r([]); }), docOf: (b) => (cur.blocks === b ? cur : null), hostOf: () => path });
  try {
    for (const p of ['1.png', '2.png', '3.png', '4.png', '5.png']) rasterState(A.blocks).files.set(p, { path: p, st: 'want' });
    let job = L.kick(A.blocks); await sleep(5); cur = B; go(); await job;
    assert.equal(hosts.length, 0, 'başka sekmedeyken aranmaz'); assert.equal(rasterState(A.blocks).files.get('1.png').st, 'want');
    cur = A; job = L.resume(A); await sleep(5); go(); await job;
    assert.deepEqual([...new Set(hosts)], ['C:/isA/a.dxf']); assert.equal(rasterState(A.blocks).files.get('5.png').st, 'missing');
  } finally { L.dispose(); }
});

test('kaynak bağları: palet, şerit ve araç paleti sekme değişimini izler', () => {
  const src = (f) => readFileSync(new URL('../src/ext/' + f, import.meta.url), 'utf8');
  assert.match(src('menus.js'), /onActiveDoc\(\(_k, info\) => \{ if \(info\?\.switch\)/); assert.match(src('menus.js'), /if \(H\(\)\.editor\.doc !== doc\) return;/);
  assert.match(src('layerpalette.js'), /if \(doc === mdoc\(\)\) done\(v\)/); assert.match(src('palettes.js'), /key: 'toolpalette', save: \(\) => \{[^\n]*toolProps\?\.end\(\)/);
  const dir = new URL('../src/ext/', import.meta.url);
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.js'))) assert.doesNotMatch(src(f), /modelDoc\??\.on(\?\.)?\(/, `${f}: onActiveDoc kullanın`);
});
