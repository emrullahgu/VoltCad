// Ü2.5: kayıt akışı (src/savefmt.js, src/savedrawing.js, src/ext/filecmds.js) — gerçek belge ve gerçek yazıcılar, sahte pencere / disk
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CadDocument } from '../src/document.js';
import { Editor, resolveCommand } from '../src/editor.js';
import { registry as EXT, setHost, getSysvar, setSysvar, runSaveHandlers, savePathNeedsRewrite } from '../src/ext-api.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDxf } from '../src/dxfwriter.js';
import { encodeVcad } from '../src/vcadfile.js';
import { createSaver } from '../src/savedrawing.js';
import { FORMATS, defaultName, typedPath, normSaveFormat, acName, dxfVersion, dwgPrefix, r12Report, lossLines } from '../src/savefmt.js';
import { matchKeyword, keywordConflicts } from '../src/prompt.js';
import { CommandEngine } from '../src/cmdengine.js';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing } from '../src/parsecore.js';

const EXT_DIR = new URL('../src/ext/', import.meta.url);
for (const f of fs.readdirSync(EXT_DIR).filter((x) => x.endsWith('.js')).sort()) await import(new URL(f, EXT_DIR));

const LINE = (x = 10) => ({ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x, y: 0, z: 0 } });

/** Sahte öğe: yalnız akışın kullandığı kadar */
function h(tag, attrs = {}, ...kids) {
  const e = { tag, on: {}, kids: [], ...attrs, attrs };
  for (const k of kids.flat()) if (k != null) e.kids.push(k);
  e.addEventListener = (n, f) => { e.on[n] = f; };
  e.append = (...a) => e.kids.push(...a.flat().filter((x) => x != null));
  e.replaceChildren = (...a) => { e.kids = a.flat(); };
  if (tag === 'select') e.value = (e.kids.find((k) => k.selected) || e.kids[0])?.value;
  return e;
}
const walk = (e) => (typeof e === 'string' ? [] : [e, ...e.kids.flatMap(walk)]);
const textOf = (e) => (typeof e === 'string' ? e : (e.textContent || '') + e.kids.map(textOf).join(' '));

/** answers: her pencere için düğme metni ya da (form) => void */
function mk({ desktop = true, disk = {}, answers = [], dialogPath = (o) => 'C:/is/' + o.defaultName, fileName = null, filePath = null, onSave = null, platform = null } = {}) {
  const doc = new CadDocument();
  const A = { doc, disk, answers, saves: [], toasts: [], dialogs: [], titles: 0, recent: [] };
  A.app = { fileName, filePath, savePath: null, version: '', message: (m, e) => A.toasts.push([m, !!e]), prompt() {}, onTool() {}, aliases: {}, doc };
  const openDlg = (build) => new Promise((resolve) => {
    const f = h('form'); build(f, resolve, () => {});
    A.dialogs.push(textOf(f));
    const a = A.answers.shift();
    if (a == null) { resolve(null); return; }
    if (typeof a === 'function') { a(f, resolve); return; }
    const b = walk(f).find((x) => x.tag === 'button' && textOf(x).trim() === a);
    assert.ok(b, `"${a}" düğmesi yok: ${textOf(f)}`);
    b.onclick();
  });
  const D = desktop ? {
    async saveFile(o) {
      A.saves.push(o);
      if (onSave) { const r = await onSave(A, o); if (r !== undefined) return r; }
      const p = o.path || dialogPath(o);
      if (!p) return null;
      if (/\.dwg$/i.test(p)) throw new Error('DWG adına DXF yazılamaz');
      disk[p] = o.data;
      return p;
    },
    async openPath(p) { return disk[p] != null ? { name: p, data: disk[p], path: p } : null; },
  } : null;
  const EX = desktop ? EXT : Object.assign(Object.create(EXT), { filePlatform: platform });
  A.saver = createSaver({ doc, app: A.app, desktop: D, EXT: EX, h, openDlg, toast: (m, e) => A.toasts.push([m, !!e]), 
    writeDxf2004, writeDxf, vcadPack: () => encodeVcad(doc.toNative({ app: 'VoltCAD' })), platformSave: (o) => platform.save(o), download: (n, d) => { disk[n] = d; },
    getSysvar, setSysvar, runSaveHandlers, savePathNeedsRewrite, updateTitle: () => { A.titles++; }, pushRecent: (p) => A.recent.push(p), untitled: (n) => n === 'Yeni çizim.dxf' });
  A.draw = (x) => { doc.addEntities('çizgi', [LINE(x)]); };
  A.last = () => A.toasts.at(-1)[0];
  A.host = { app: A.app, get doc() { return doc; }, get modelDoc() { return doc; }, h, openDlg, toast: A.app.message, confirm: async () => true };
  setHost(A.host);
  return A;
}
beforeEach(() => { setSysvar('SAVEFORMAT', 'DXF2004'); setSysvar('DWGSAVENOTICE', 1); setSysvar('FILEDIA', 1); setSysvar('DWGCTRLS', 0); setSysvar('ISAVEBAK', 1); });

test('saf mantık: adlar, sürümler, yollar, SAVEFORMAT', () => {
  assert.equal(defaultName('pano.dwg', 'dxf2004'), 'pano_rev.dxf');
  assert.equal(defaultName('pano_rev.dxf', 'dxf2004'), 'pano_rev.dxf');
  assert.equal(defaultName('Yeni çizim.dxf', 'dxf2004', { untitled: true }), 'Yeni çizim.dxf');
  assert.equal(defaultName('pano.vcad', 'dxf2004'), 'pano.dxf');
  assert.equal(defaultName('pano_rev.dxf', 'vcad'), 'pano.vcad');
  assert.equal(defaultName('kat.1.dwg', 'dxf2004'), 'kat.1_rev.dxf');
  assert.equal(acName('AC1032'), '2018');
  assert.equal(typedPath('"C:\\is\\a.dwg"', 'dxf2004'), 'C:\\is\\a.dxf', '.dwg adına DXF yazılmaz');
  assert.equal(typedPath('kat.1', 'vcad', 'C:\\is'), 'C:\\is\\kat.1.vcad');
  assert.equal(typedPath('  ', 'vcad'), null);
  assert.equal(dwgPrefix({ filePath: 'C:\\is\\a.dwg' }), 'C:\\is\\');
  assert.equal(normSaveFormat('r12'), 'DXFR12'); assert.equal(normSaveFormat(25), 'DXF2004');
  assert.throws(() => normSaveFormat('DWG2000'), /DXF2018, .*DXF2004, DXFR12, VCAD/);
  assert.equal(normSaveFormat(65), 'DXF2018'); assert.equal(normSaveFormat('2010'), 'DXF2010'); assert.equal(normSaveFormat('dxf2007'), 'DXF2007');
  assert.throws(() => setSysvar('SAVEFORMAT', '2000'), 'DWG varsayılan olamaz');
});

test('DWG çizimde Ctrl+S: ilk kayıtta açıklama, DXF kopyası, kaynak DWG aynen; sonra aynı DXF, sorusuz', async () => {
  const A = mk({ fileName: 'pano.dwg', filePath: 'C:/is/pano.dwg', disk: { 'C:/is/pano.dwg': 'KAYNAK' }, answers: ['DXF 2004 olarak kaydet'] });
  A.draw();
  assert.match(A.saver.describe(), /yeni dosya, ad sorulur — DXF 2004/);
  assert.equal(await A.saver.save(), true);
  assert.match(A.dialogs[0], /bir DWG dosyasıdır.*dokunulmaz/);
  assert.equal(A.saves[0].path, null, 'ad penceresi açılır'); assert.equal(A.saves[0].defaultName, 'pano_rev.dxf');
  assert.equal(A.disk['C:/is/pano.dwg'], 'KAYNAK');
  assert.equal(dxfVersion(A.disk['C:/is/pano_rev.dxf']), 'AC1018');
  assert.match(A.last(), /Kaydedildi: C:\/is\/pano_rev\.dxf — biçim: DXF 2004\. Özgün pano\.dwg değiştirilmedi/);
  assert.equal(A.app.fileName, 'pano_rev.dxf'); assert.equal(A.doc.dirty, false); assert.deepEqual(A.recent, ['C:/is/pano_rev.dxf']);
  A.draw(20);
  assert.equal(await A.saver.save(), true);
  assert.equal(A.saves.length, 2); assert.equal(A.saves[1].path, 'C:/is/pano_rev.dxf'); assert.equal(A.dialogs.length, 1);
});

test('DWG açıklaması: vazgeçilirse yazılmaz; "bir daha gösterme" DWGSAVENOTICE = 0 yapar', async () => {
  const A = mk({ fileName: 'a.dwg', filePath: 'C:/a.dwg', answers: ['Vazgeç', (f) => { walk(f).find((x) => x.type === 'checkbox').checked = true; walk(f).find((x) => textOf(x).trim() === 'DXF 2004 olarak kaydet' && x.tag === 'button').onclick(); }] });
  A.draw();
  assert.equal(await A.saver.save(), false); assert.equal(A.saves.length, 0); assert.equal(A.doc.dirty, true);
  assert.equal(await A.saver.save(), true); assert.equal(getSysvar('DWGSAVENOTICE'), 0);
});

test('DWGSAVEBACK sonrası Ctrl+S eski DXF yoluna sessizce yazmaz', () => {
  const A = mk({ fileName: 'a.dwg', filePath: 'C:/a.dwg' });
  A.app.savePath = 'C:/a_rev.dxf';
  A.app.dwgSaved = { path: 'C:/a.dwg', savePath: 'C:/a_rev.dxf' };
  const g = A.saver.target();
  assert.equal(g.kind, 'ask'); assert.equal(g.path, null); assert.equal(g.dwg, true);
});

test('.vcad açılan çizim Ctrl+S ile aynı .vcad dosyasına kayıpsız yazılır', async () => {
  const A = mk({ fileName: 'p.vcad', filePath: 'C:/p.vcad' });
  A.draw();
  assert.equal(await A.saver.save(), true);
  assert.equal(A.saves[0].path, 'C:/p.vcad'); assert.equal(JSON.parse(A.disk['C:/p.vcad']).format, 'voltcad'); assert.equal(A.dialogs.length, 0);
});

test('R12 kaydından sonra Ctrl+S yine R12 yazar; kayıp yazmadan önce sorulur', async () => {
  const A = mk({ fileName: 'Yeni çizim.dxf', answers: ['Vazgeç', 'DXF R12 olarak kaydet'] });
  A.doc.addEntities('x', [LINE(), { type: 'XLINE', layer: '0', firstPoint: { x: 0, y: 0 }, unitDirection: { x: 1, y: 0 } }]);
  assert.equal(await A.saver.save({ saveAs: true, format: 'dxfr12' }), false);
  assert.match(A.dialogs[0], /Yazılmayan nesneler: XLINE×1/); assert.equal(A.saves.length, 0);
  assert.equal(await A.saver.save({ saveAs: true, format: 'dxfr12' }), true);
  assert.equal(A.toasts.at(-1)[1], true, 'kayıp uyarı olarak gösterilir'); assert.match(A.last(), /XLINE×1/);
  A.draw(5);
  assert.equal(await A.saver.save(), true);
  assert.equal(dxfVersion(A.saves.at(-1).data), 'AC1009'); assert.equal(A.dialogs.length, 2, 'kabul edilen kayıp yeniden sorulmaz');
});

test('açılan DXF: kaynak yamasıyla aynı sürüm ve kayıpsızsa aynı dosyaya sorusuz (.bak ile); sürüm değişecekse sorulur', async () => {
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const s0 = new CadDocument(); s0.addEntities('x', [LINE(3)]);
  // R2018 kaynağı: yama özgün sürümü korur, iletideki sürüm de dosyadakidir
  const buf = Buffer.from(writeDxf2004(s0).replace('AC1018', 'AC1032'), 'utf8');
  const A = mk({ fileName: 'k.dxf', filePath: 'C:/k.dxf', answers: [] });
  const db = parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, 'k.dxf', buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
  A.doc.load(db, 'k.dxf'); A.app.version = db.version || '';
  A.draw(33);
  assert.equal(await A.saver.save(), true, A.dialogs.join('|') + JSON.stringify(A.toasts));
  assert.equal(A.dialogs.length, 0); assert.equal(A.saves[0].path, 'C:/k.dxf'); assert.equal(A.saves[0].backup, true);
  assert.match(A.last(), /biçim: DXF 2018\./); assert.equal(dxfVersion(A.disk['C:/k.dxf']), 'AC1032');
  // R12 kaynağı: DXF 2004 yazılacağı söylenir; "Vazgeç" dosyaya dokunmaz
  const B = mk({ fileName: 'r.dxf', filePath: 'C:/r.dxf', disk: { 'C:/r.dxf': 'ESKI' }, answers: ['Vazgeç'] });
  B.app.version = 'AC1009'; B.draw();
  assert.equal(await B.saver.save(), false);
  assert.match(B.dialogs[0], /üzerine DXF 2004 biçiminde yazılacak \(dosyanın şimdiki sürümü: R12\)/); assert.equal(B.disk['C:/r.dxf'], 'ESKI');
  assert.equal(await B.saver.save({ quiet: true }), false, 'betikten QSAVE de sormadan sürüm değiştirmez'); assert.equal(B.disk['C:/r.dxf'], 'ESKI');
});

test('başarısız kayıt: çizim "değişti" kalır, başka ad önerilir; .dwg adına DXF yazılmaz', async () => {
  const A = mk({ fileName: 'p.vcad', filePath: 'C:/p.vcad', answers: ['Farklı kaydet…'], onSave: (B, o) => { if (o.path) throw new Error('EACCES'); } });
  A.draw();
  assert.equal(await A.saver.save(), true); assert.equal(A.app.savePath, 'C:/is/p.vcad'); assert.match(A.dialogs[0], /EACCES/);
  const B = mk({ fileName: 'Yeni çizim.dxf', dialogPath: () => 'C:/x.dwg' }); B.draw();
  assert.equal(await B.saver.save(), false); assert.equal(B.doc.dirty, true); assert.equal(B.app.savePath, null); assert.equal(B.toasts.at(-1)[1], true);
  const C = mk({ fileName: 'Yeni çizim.dxf', dialogPath: () => 'C:/x.txt' }); C.draw();
  assert.equal(await C.saver.save(), false); assert.equal(C.doc.dirty, true); assert.match(C.last(), /uzantısı \.dxf değil/);
});

test('kayıt sürerken düzenleme: kaydedilmemiş kalır; aynı anda ikinci kayıt başlamaz', async () => {
  let second;
  const A = mk({ fileName: 'Yeni çizim.dxf', onSave: async (B) => { second = await B.saver.save(); B.draw(77); } });
  A.draw();
  assert.equal(await A.saver.save(), false); assert.equal(second, false); assert.equal(A.doc.dirty, true); assert.match(A.last(), /dosyada YOK/);
});

test('Farklı kaydet: yalnız yazılabilen biçimler; varsayılan yapma SAVEFORMAT\'ı değiştirir, yeni çizimde kullanılır', async () => {
  const A = mk({ fileName: 'Yeni çizim.dxf', answers: [(f) => {
    const s = walk(f).find((x) => x.tag === 'select');
    assert.deepEqual(s.kids.map((o) => o.value), ['dxf2018', 'dxf2013', 'dxf2010', 'dxf2007', 'dxf2004', 'dxfr12', 'vcad', 'dwg2000']); // DWG'den açılmadı: özgün sürüm yok
    s.value = 'vcad'; walk(f).find((x) => x.type === 'checkbox').checked = true; walk(f).find((x) => x.tag === 'button' && textOf(x) === 'Devam…').onclick();
  }] });
  A.draw();
  assert.equal(await A.saver.save({ saveAs: true }), true);
  assert.equal(A.app.fileName, 'Yeni çizim.vcad'); assert.equal(getSysvar('SAVEFORMAT'), 'VCAD');
  const B = mk({ fileName: 'Yeni çizim.dxf' }); assert.equal(B.saver.target().fmt, 'vcad');
});

test('kaydedilmemiş değişiklik sorusu: Kaydet / Kaydetme / Vazgeç; kaydetme iptal edilirse çizim açık kalır', async () => {
  const run = async (o, extra) => { const A = mk({ fileName: 'Yeni çizim.dxf', ...o }); A.draw(); return [await A.saver.confirmUnsaved(extra), A]; };
  assert.equal((await run({ answers: ['Vazgeç'] }))[0], false);
  const [ok, A] = await run({ answers: ['Hayır, kaydetme'] }); assert.equal(ok, true); assert.equal(A.saves.length, 0);
  assert.equal((await run({ answers: ['Kaydet'] }))[0], true);
  assert.equal((await run({ answers: ['Kaydet'], dialogPath: () => null }))[0], false);
  // aynı dosya yeniden açılıyor (diskte değişti): üzerine yazma sunulmaz
  const [r, B] = await run({ fileName: 'p.vcad', filePath: 'C:/p.vcad', answers: ['Farklı kaydet…', (f) => walk(f).find((x) => textOf(x) === 'Devam…').onclick()] }, { nextPath: 'C:/p.vcad' });
  assert.equal(r, true); assert.equal(B.saves[0].path, null);
});

test('EXPORT kopyası çizimin adını, yolunu ve kayıt durumunu değiştirmez', async () => {
  const A = mk({ fileName: 'p.vcad', filePath: 'C:/p.vcad' }); A.draw();
  assert.equal(await A.saver.exportCopy('dxf2004'), true);
  assert.equal(A.app.fileName, 'p.vcad'); assert.equal(A.app.savePath, null); assert.equal(A.doc.dirty, true); assert.match(A.last(), /Bu bir kopyadır/);
  assert.equal(A.saver.target().path, 'C:/p.vcad');
});

test('web: FSA\'da ikinci Kaydet aynı dosyaya (reuse), kopya anahtarsız; başka biçim aynı tutamağa yazmaz', async () => {
  const calls = [];
  const A = mk({ desktop: false, fileName: 'a.dwg', answers: ['DXF 2004 olarak kaydet', 'DXF R12 olarak kaydet'], platform: { save: async (o) => { calls.push(o); return { how: 'fsa', name: o.name }; } } }); // R12: birim kaybı bir kez sorulur
  A.draw();
  assert.equal(await A.saver.save(), true); A.draw(3); assert.equal(await A.saver.save(), true);
  assert.deepEqual(calls.map((c) => [c.name, c.key, c.reuse]), [['a_rev.dxf', 'dxf', false], ['a_rev.dxf', 'dxf', true]]);
  await A.saver.exportCopy('dxf2004'); assert.equal(calls[2].key, null);
  await A.saver.save({ saveAs: true, format: 'dxfr12' }); assert.equal(calls[3].reuse, false);
  A.draw(4); await A.saver.save(); assert.equal(calls[4].reuse, true); assert.equal(dxfVersion(calls[4].data), 'AC1009');
});

// ---------------------------------------------------------------- komutlar
function withEditor(o) {
  const A = mk(o);
  const r = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [0, 0, 1, 1], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {} };
  A.app.renderer = r; A.prompts = []; A.app.prompt = (p) => A.prompts.push(p);
  A.opened = []; A.app.fileOps = { saver: A.saver, open: () => A.opened.push('dialog'), openPath: async (p) => { A.opened.push(p); return A.disk[p] != null; }, new: () => A.opened.push('new'), saveas: () => A.saver.save({ saveAs: true }), confirmUnsaved: () => A.saver.confirmUnsaved() };
  A.ed = new Editor(A.app); A.host.editor = A.ed;
  A.type = async (s) => { A.ed.input(s); await new Promise((k) => setTimeout(k, 15)); };
  return A;
}

test('FILEDIA = 0: SAVEAS komut satırından biçim ve yol; var olan dosyada soru, Hayır yazmaz', async () => {
  setSysvar('FILEDIA', 0);
  const A = withEditor({ fileName: 'a.vcad', filePath: 'C:/is/a.vcad', disk: { 'C:/is/var.dxf': 'ESKI' } });
  A.draw();
  A.ed.run('SAVEAS');
  assert.match(A.prompts.at(-1), /Dosya biçimini girin.*\[2018\/2013\/2010\/2007\/2004\/R12\/Vcad\/DWG2000\]/);
  await A.type('2004'); assert.match(A.prompts.at(-1), /<a\.dxf>/);
  await A.type('var.dwg'); // uzantı biçime çevrilir
  assert.match(A.prompts.at(-1), /var\.dxf zaten var/);
  await A.type('H'); assert.equal(A.disk['C:/is/var.dxf'], 'ESKI'); assert.equal(A.saves.length, 0);
  A.ed.run('SAVEAS'); await A.type('2004'); await A.type('var'); await A.type('E');
  assert.equal(A.saves[0].path, 'C:/is/var.dxf'); assert.equal(A.doc.dirty, false);
  assert.equal(getSysvar('DWGPREFIX'), 'C:/is/'); assert.equal(getSysvar('SAVENAME'), 'C:/is/var.dxf');
});

test('DBMOD salt okunur ve belgeyi izler; komut adları ve inceleme sınıfları', async () => {
  const A = withEditor({ fileName: 'Yeni çizim.dxf' });
  assert.equal(getSysvar('DBMOD'), 0); assert.equal(getSysvar('DWGTITLED'), 0); A.draw(); assert.equal(getSysvar('DBMOD'), 1);
  assert.throws(() => setSysvar('DBMOD', 0));
  await A.saver.save(); assert.equal(getSysvar('DBMOD'), 0); assert.equal(getSysvar('DWGTITLED'), 1);
  for (const [c, n] of [['EXPORT', 'export'], ['EXP', 'export'], ['EXIT', 'quit'], ['QNEW', 'qnew'], ['SAVEALL', 'saveall'], ['-SAVEAS', 'saveascl'], ['-OPEN', 'opencl']]) assert.equal(resolveCommand(c), n, c);
});

test('NEW: kaydedilmemiş değişiklikte üç seçenek; Vazgeç yeni çizim açmaz', async () => {
  const A = withEditor({ fileName: 'Yeni çizim.dxf', answers: ['Vazgeç', 'Hayır, kaydetme'] }); A.draw();
  A.ed.run('NEW'); await new Promise((k) => setTimeout(k, 10)); assert.deepEqual(A.opened, []);
  A.ed.run('NEW'); await new Promise((k) => setTimeout(k, 10)); assert.deepEqual(A.opened, ['new']);
});

test('betik SAVEAS: onaydan geçer, DWG biçimi ve bilinmeyen sürüm reddedilir', async () => {
  const A = withEditor({ fileName: 'a.vcad', filePath: 'C:/is/a.vcad' }); A.draw();
  for (const fn of EXT.inits || []) { try { fn(A.host); } catch { /* DOM yok */ } }
  assert.equal(typeof A.app.saveAsScript, 'function');
  const prev = EXT.lispOpenAllowed; const asked = [];
  EXT.lispOpenAllowed = async (r) => { asked.push(r); return asked.length > 1; };
  try {
    const eng = new CommandEngine({ doc: A.doc, editor: A.ed, app: A.app, getString: async () => '' });
    await eng.run(['SAVEAS', '2004', 'C:/is/b.dxf']); assert.equal(A.saves.length, 0, 'onay verilmedi'); assert.equal(asked[0].path, 'C:/is/b.dxf');
    await eng.run(['SAVEAS', '2004', 'C:/is/b.dxf']); assert.equal(A.saves[0].path, 'C:/is/b.dxf');
    await eng.run(['SAVEAS', '2022', 'C:/is/c.dwg']); assert.equal(A.saves.length, 1); assert.match(A.last(), /2022/);
    await eng.run(['SAVEAS', '2018', 'C:/is/c.dwg']); assert.equal(A.saves[1].path, 'C:/is/c.dxf', '.dwg adına DXF yazılmaz'); assert.equal(dxfVersion(A.saves[1].data), 'AC1032');
  } finally { EXT.lispOpenAllowed = prev; }
});

test('kayıp özeti: R12 raporu paftaları, resimleri ve dönüştürülenleri sayar', () => {
  const doc = new CadDocument();
  doc.addEntities('x', [LINE(), { type: 'MTEXT', layer: '0', text: 'a', insertionPoint: { x: 0, y: 0 }, textHeight: 1 }, { type: 'IMAGE', layer: '0', _src: 'data:' }]);
  doc.layouts = [{ name: 'A3', entities: [LINE()], viewports: [] }];
  const r = r12Report(doc);
  assert.deepEqual([r.converted, r.layouts, r.images, r.lost], [{ MTEXT: 1 }, 1, 1, {}]);
  const L = lossLines(r); assert.equal(L.lost.length, 3, 'pafta, resim, çizim birimi'); assert.equal(L.changed.length, 1);
});

// ---------------------------------------------------------------- bağımsız inceleme (Ü2.5)
const tick = (ms = 5) => new Promise((k) => setTimeout(k, ms));

test('yalnız doc.dirty = true yazan eklenti / kurtarma da başlığı ve kapanış sorusunu günceller', async () => {
  const A = mk({ fileName: 'a.dxf' }); const n = A.titles;
  A.doc.dirty = true; A.doc.dirty = true; await tick();
  assert.equal(A.titles, n + 1); A.doc.dirty = false; await tick(); assert.equal(A.titles, n + 2);
});

test('soru penceresi açıkken ya da olaysız yapılan değişiklik (pafta) kayıttan sonra "değişti" kalır', async () => {
  const A = mk({ fileName: 'a.dwg', filePath: 'C:/a.dwg', answers: [(f) => { A.doc.dirty = true; walk(f).find((x) => x.tag === 'button' && textOf(x) === 'DXF 2004 olarak kaydet').onclick(); }] });
  A.draw(); assert.equal(await A.saver.save(), false); assert.equal(A.doc.dirty, true); assert.match(A.last(), /dosyada YOK/);
});

test('kayıt penceresi açıkken başka çizim yüklenirse yeni çizim eski dosyaya bağlanmaz', async () => {
  const A = mk({ fileName: 'eski.vcad', onSave: (B) => { B.doc.load({ layers: [], blocks: [], entities: [LINE()], header: {} }, 'yeni.dwg'); B.app.fileName = 'yeni.dwg'; B.app.filePath = 'C:/is/yeni.dwg'; } });
  A.draw(); assert.equal(await A.saver.save(), false);
  assert.equal(A.app.fileName, 'yeni.dwg'); assert.equal(A.app.savePath, null); assert.equal(A.app.filePath, 'C:/is/yeni.dwg'); assert.equal(A.saver.state.bound, null);
});

test('yanıtlanmadan yerini başka pencereye bırakan soru kaydı oturum boyu kilitlemez', async () => {
  let form;
  const A = mk({ fileName: 'a.dwg', filePath: 'C:/a.dwg', answers: [(f) => { form = f; }, 'DXF 2004 olarak kaydet'] });
  A.draw(); const p = A.saver.save(); await tick(); form.isConnected = false;
  assert.equal(await p, false); assert.equal(A.saver.state.saving, false); assert.equal(await A.saver.save(), true);
});

test('diskte arada değişen dosya Ctrl+S ile sessizce ezilmez', async () => {
  const sums = [];
  const A = mk({ fileName: 'p.vcad', filePath: 'C:/p.vcad', answers: ['Vazgeç', 'Üzerine yaz'], onSave: (B, o) => { if (o.expect) { sums.push(o.expect); return { conflict: true, path: o.path }; } } });
  A.saver.noteDisk('C:/p.vcad', new TextEncoder().encode('ESKI').buffer); A.draw();
  assert.equal(await A.saver.save(), false); assert.equal(A.doc.dirty, true); assert.equal(sums[0].size, 4); assert.match(sums[0].sha256, /^[0-9a-f]{64}$/);
  assert.match(A.dialogs[0], /başka bir kullanıcı/);
  assert.equal(await A.saver.save(), true); assert.equal(A.saves.at(-1).path, 'C:/p.vcad'); assert.equal(A.saves.at(-1).expect, undefined);
});

test('ipucu, DXF 2000+ kaynağında korunacak sürümü söyler; R12\'de çizilemeyen nesne "dönüştürülen" değil kayıptır; yalnız paftalı çizim dışa aktarılır', async () => {
  const A = mk({ fileName: 'k.dxf', filePath: 'C:/k.dxf' });
  A.doc._srcDxf = { text: '  0\nSECTION\n  2\nHEADER\n  9\n$ACADVER\n  1\nAC1032\n' }; A.doc._srcSnap = {};
  assert.match(A.saver.describe(), /k\.dxf — DXF 2018/);
  const B = mk({ fileName: 'x.vcad' }); B.doc.addEntities('x', [{ type: 'ACAD_PROXY_ENTITY', layer: '0' }]);
  assert.deepEqual([r12Report(B.doc).lost, r12Report(B.doc).converted], [{ ACAD_PROXY_ENTITY: 1 }, {}]);
  const C = mk({ fileName: 'y.vcad' }); C.doc.layouts = [{ name: 'A3', entities: [LINE()], viewports: [] }];
  assert.equal(await C.saver.exportCopy('vcad'), true);
});

test('şablon kaydı: boş çizim de yazılır; açık çizimin adı, hedefi ve kirli durumu değişmez; içerik geri verilir', async () => {
  const A = mk({ fileName: 'proje.dxf', filePath: 'C:/is/proje.dxf' }); A.doc.dirty = true;
  assert.equal(await A.saver.exportCopy('dxf2013'), false, 'boş çizimin düz kopyası yazılmaz');
  let got = null;
  assert.equal(await A.saver.exportCopy('dxf2013', { name: 'antet.dxf', empty: true, done: (r, m) => { got = { r, m }; } }), true);
  assert.equal(got.r.path, 'C:/is/antet.dxf'); assert.equal(got.r.name, 'antet.dxf'); assert.equal(dxfVersion(got.m.data), 'AC1027');
  assert.equal(A.app.fileName, 'proje.dxf'); assert.equal(A.app.savePath, null); assert.equal(A.doc.dirty, true);
});

test('yeni çizim SAVEFORMAT = DXF2018 ile yazılır; Ctrl+S aynı dosyada ve sürümde kalır', async () => {
  const A = mk({ fileName: 'Yeni çizim.dxf' }); setSysvar('SAVEFORMAT', 'DXF2018'); A.saver.markNew(); A.draw(1);
  await A.saver.save(false); const p = A.app.savePath; assert.ok(p); assert.equal(dxfVersion(A.disk[p]), 'AC1032');
  A.draw(2); await A.saver.save(false); assert.equal(A.saves.at(-1).path, p); assert.equal(dxfVersion(A.disk[p]), 'AC1032'); assert.equal(A.doc.dirty, false);
});

test('açılan 2018 DXF dosyasına eklenen 3B katı: Ctrl+S yazmadan önce uyarır (kaynak yaması yolu da)', async () => {
  const text = ['  0', 'SECTION', '  2', 'HEADER', '  9', '$ACADVER', '  1', 'AC1032', '  0', '3DSOLID', '  5', 'A', '  1', 'sat', '  0', 'EOF', ''].join('\r\n');
  const doc = new CadDocument(), dialogs = [], saves = [];
  const app = { fileName: 'k.dxf', filePath: 'C:/is/k.dxf', savePath: null, version: 'AC1032' };
  const s = createSaver({ doc, app, desktop: { saveFile: async (o) => { saves.push(o); return o.path; } }, EXT, h, toast() {}, getSysvar, setSysvar, updateTitle() {}, runSaveHandlers, savePathNeedsRewrite: () => false,
    openDlg: (build) => new Promise((resolve) => { const f = h('form'); build(f, resolve, () => {}); dialogs.push(textOf(f)); resolve(null); }), writeDxf2004: () => text });
  doc.addEntities('x', [LINE()]);
  assert.equal(await s.save(false), false); assert.equal(saves.length, 0, 'Vazgeç yazmaz');
  assert.match(dialogs[0], /3B katılar açılmayabilir.*: 1/);
});

test('r6: hasarlı okunan çizimde Kaydet yeni ad sorar, özgün dosyanın üzerine yazmaz; kaydedince koruma kalkar', async () => {
  const A = mk({ fileName: 'pano.dxf', filePath: 'C:/is/pano.dxf', disk: { 'C:/is/pano.dxf': 'HASARLI' } });
  A.draw(); A.doc._damaged = { kind: 'dxf', truncated: true };
  assert.equal(A.saver.target().kind, 'ask'); assert.equal(A.saver.target().name, 'pano_kurtarilan.dxf');
  assert.equal(await A.saver.save({ saveAs: true, format: 'dxf2004', path: 'C:/is/pano.dxf', quiet: true }), false);
  assert.match(A.last(), /tek kopya/); assert.equal(A.saves.length, 0);
  assert.equal(await A.saver.save(), true);
  assert.equal(A.saves[0].path, null); assert.equal(A.saves[0].keep, 'C:/is/pano.dxf'); assert.equal(A.saves[0].defaultName, 'pano_kurtarilan.dxf');
  assert.equal(A.disk['C:/is/pano.dxf'], 'HASARLI');
  A.draw(20);
  assert.equal(await A.saver.save(), true); assert.equal(A.saves[1].path, 'C:/is/pano_kurtarilan.dxf'); assert.equal(A.saves[1].keep, undefined);
  const B = mk({ fileName: 'p.vcad', filePath: 'C:/p.vcad' }); B.draw(); B.doc._damaged = { kind: 'vcad' };
  assert.deepEqual([B.saver.target().kind, B.saver.target().name], ['ask', 'p_kurtarilan.vcad']);
});

test('r6: hasarlı belge işareti yükleme kancasıyla konur, sağlam dosyada ve .vcad açılışında kalkar; KURTAR onarır ve bildirir', async () => {
  const A = mk({ fileName: 'x.dxf', filePath: 'C:/x.dxf' });
  const db = (damage) => ({ header: {}, layers: [], ltypes: [], blocks: [], entities: [LINE(), { type: 'INSERT', layer: '0', name: 'YOK', insertionPoint: { x: 0, y: 0, z: 0 } }], damage });
  A.doc.load(db({ kind: 'dxf', dropped: 2 }), 'x.dxf'); assert.equal(A.doc._damaged.dropped, 2);
  assert.equal(A.doc.dirty, true);
  A.doc.load(db(undefined), 'y.dxf'); assert.equal(A.doc._damaged, null);
  assert.equal(A.doc.dirty, false);
  A.doc._damaged = { kind: 'dxf' }; A.doc.loadNative({ format: 'voltcad', version: 2, uid: 'u', units: 4, layers: [], blocks: [], entities: [] }, 'z.vcad'); assert.equal(A.doc._damaged, null);
  const { run } = await import('../src/ext/recover.js');
  A.answers.push('Tamam');
  A.host.tabCore = { openAny: async (name, _d, path) => { A.opened = [name, path]; A.doc.load(db({ kind: 'dwg', dropped: 1 }), name); } };
  const r = await run({ name: 'pano.bak', data: new TextEncoder().encode('AC1032......'), path: 'C:/pano.bak' });
  assert.deepEqual(A.opened, ['pano_yedek.dwg', null]);
  assert.match(A.dialogs.at(-1), /dosya hasarlı.*1 kayıt okunamadı/s); assert.equal(r.found > 0, true);
  assert.equal(A.doc.dirty, true); assert.equal(A.dialogs.length, 1, 'ayrı "eksik okundu" penceresi açılmaz');
  assert.equal(await run({ name: 'a.bak', data: new TextEncoder().encode('<html>'), path: null }), null); assert.match(A.last(), /tanınan bir çizim değil/);
});

test('-SAVEAS seçenekleri: DXF yıllarının yanında DWG R2000 adıyla ayrılır; "2000", "DWG" ve "R2000" yine onu seçer', () => {
  const kws = FORMATS.map((f) => f.kw);
  assert.equal(kws.find((k) => k.id === 'dwg2000').key, 'DWG2000'); assert.deepEqual(keywordConflicts(kws), []);
  for (const s of ['2000', 'DWG', 'dwg2000', 'R2000', '_DWG2000']) assert.equal(matchKeyword(s, kws)?.id, 'dwg2000', s);
  for (const [s, id] of [['2018', 'dxf2018'], ['DXF', 'dxf2004'], ['DXF2010', 'dxf2010'], ['R12', 'dxfr12'], ['V', 'vcad'], ['Özgün', 'dwgsrc']]) assert.equal(matchKeyword(s, kws)?.id, id, s);
});

test('şablon kaydı: biçimin taşıyamadığı proje verisi yazılmadan önce sorulur (vazgeç, .vcad ya da yine de)', async () => {
  const kur = (answers) => { const A = mk({ fileName: 'k.vcad', answers }); A.doc.vcCrossref = undefined; A.doc.addEntities('x', [{ type: 'ACAD_PROXY_ENTITY', layer: '0' }, LINE()]); return A; };
  const yaz = async (A, f = 'dxfr12') => { let got = null; const ok = await A.saver.exportCopy(f, { name: 's.dxf', empty: true, done: (r, m) => { got = { ...r, id: m.id }; } }); return { ok, got }; };
  const V = kur([null]); assert.deepEqual(await yaz(V), { ok: false, got: null }); assert.equal(V.saves.length, 0); assert.match(V.dialogs[0], /ACAD_PROXY_ENTITY/);
  const P = kur(['.vcad olarak kaydet']); assert.equal((await yaz(P)).got.id, 'vcad'); assert.equal(P.saves[0].defaultName, 's.vcad');
  const G = kur(['DXF R12 olarak kaydet']); assert.equal((await yaz(G)).got.id, 'dxfr12');
  const K = mk({ fileName: 'k.vcad' }); K.draw(1); await yaz(K, 'dxf2004'); assert.equal(K.dialogs.length, 0, K.dialogs[0]); assert.equal(K.saves.length, 1, 'kayıp yoksa sorulmaz');
});
