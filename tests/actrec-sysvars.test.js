// Merkezî sistem değişkeni tablosu (src/sysvars.js): tür/aralık/kapsam, olaylar, ext-api ve LISP köprüsü, SETVAR listesi,
// SYSVARMONITOR yardımcıları, .vcad / DXF kalıcılığı ($USERI1…), işlem günlüğü kaydı
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import {
  SysvarTable, SYSVARS, normalizeTyped, formatSysvar, sysvarListText, isPattern, sanitizeMonitor, monitorStatus, resetMonitored,
  defaultMonitor, dxfHeaderPairs, dxfUserInts, REGISTRY_KEY, toNumber,
} from '../src/sysvars.js';
import { registry, registerSysvar, getSysvar, setSysvar, getApi } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { Lisp, show } from '../src/lisp.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { makeVarAdapter, applyOps } from '../src/ops.js';
import { sysvarTool } from '../src/ext/gaptol.js';
import '../src/ext/actrec.js';
import { journal } from '../src/ext/journal.js';

const memStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), map: m }; };
const lispFor = (doc, editor = { currentLayer: '0', currentColor: 256, osnap: true, ortho: false, sel: new Set(), defaultTextHeight: () => 2.5 }) => {
  const host = { doc, editor, app: {}, print() {} };
  return { lisp: new Lisp(host), host, editor };
};

test('tablo: tür, aralık, izinli değerler, salt okunur, varsayılana dönüş', () => {
  const t = new SysvarTable();
  t.define('ADET', { type: 'int', init: 2, min: 0, max: 10 });
  t.define('ORAN', { type: 'real', init: 0.5 });
  t.define('KIP', { type: 'string', init: 'A', values: ['A', 'B'] });
  t.define('NOKTA', { type: 'point', init: [0, 0, 0] });
  t.define('RO', { type: 'int', init: 7, readOnly: true });
  assert.equal(t.set('adet', '7'), 7);
  assert.throws(() => t.set('ADET', 11), /en çok 10/);
  assert.throws(() => t.set('ADET', 1.5), /tam sayı/);
  assert.equal(t.set('ORAN', '1,25'), 1.25);                 // ondalık virgül
  assert.throws(() => t.set('ORAN', 'x'), /sayı bekleniyordu/);
  assert.equal(t.set('KIP', 'b'), 'b');
  assert.throws(() => t.set('KIP', 'C'), /geçerli değerler/);
  assert.deepEqual(t.set('NOKTA', '1,2'), [1, 2, 0]);
  assert.throws(() => t.set('RO', 1), /salt okunur/);
  assert.throws(() => t.set('YOK', 1), /Bilinmeyen/);
  assert.equal(t.reset('ADET'), true);
  assert.equal(t.get('ADET'), 2);
  assert.equal(toNumber(5n), 5);
  assert.equal(normalizeTyped({ name: 'X', type: 'int' }, 3n), 3);
  assert.equal(formatSysvar({ type: 'real' }, 1.5), '1,5');
  assert.equal(formatSysvar({ type: 'string' }, 'abc'), '"abc"');
  // tür bildirilmemiş eski kayıt: değer olduğu gibi (geriye uyum)
  t.define('ESKI', { init: 0 });
  assert.equal(t.set('ESKI', 'metin'), 'metin');
});

test('değişiklik olayları: yalnız değer değişince; kaynak bilgisi; erişimcili değişken bağlamdan okunur', () => {
  const t = new SysvarTable();
  const evs = [];
  t.on((e) => evs.push(e));
  t.define('SAYI', { type: 'int', init: 1 });
  t.set('SAYI', 1);
  t.set('SAYI', 3, { source: 'lisp' });
  const changes = evs.filter((e) => e.type === 'change');
  assert.equal(changes.length, 1);
  assert.deepEqual({ ...changes[0] }, { type: 'change', name: 'SAYI', old: 1, value: 3, source: 'lisp' });
  // erişimcili: bağlam
  const ctx = { editor: { ortho: false } };
  t.define('ORTO', { type: 'int', get: (c) => (c.editor ? (c.editor.ortho ? 1 : 0) : undefined), set: (v, c) => { c.editor.ortho = !!v; }, normalize: (v) => (Number(v) ? 1 : 0) });
  t.bindContext(ctx);
  assert.equal(t.get('ORTO'), 0);
  assert.equal(t.entries.ORTO.value, 0);                     // registry.sysvars[...].value aynı değeri verir
  t.set('ORTO', 1);
  assert.equal(ctx.editor.ortho, true);
  // dışarıdan değişiklik: poll
  const last = {};
  t.poll(['ORTO'], last);
  ctx.editor.ortho = false;
  const p = t.poll(['ORTO'], last);
  assert.equal(p.length, 1);
  assert.equal(p[0].source, 'poll');
});

test('kullanıcı kapsamı (registry): depoya yazılır ve yeniden tanımda geri yüklenir', () => {
  const st = memStorage();
  const t = new SysvarTable();
  t.attachStorage(st);
  t.define('TERCIH', { type: 'int', init: 0, scope: 'registry' });
  t.set('TERCIH', 5);
  assert.equal(JSON.parse(st.getItem(REGISTRY_KEY)).TERCIH, 5);
  const t2 = new SysvarTable();
  t2.attachStorage(st);
  t2.define('TERCIH', { type: 'int', init: 0, scope: 'registry' });
  assert.equal(t2.get('TERCIH'), 5);
  // oturum kapsamı yazılmaz
  t2.define('GECICI', { type: 'int', init: 0 });
  t2.set('GECICI', 9);
  assert.equal(JSON.parse(st.getItem(REGISTRY_KEY)).GECICI, undefined);
});

test('ext-api köprüsü: registry.sysvars tek kaynaktır; registerSysvar / setSysvar / getApi().setvar aynı tabloyu kullanır', () => {
  assert.equal(registry.sysvars, SYSVARS.entries);
  const e = registerSysvar('ACTTESTVAR', { init: 1, type: 'int', normalize: (v) => { const n = Number(v); if (!(n >= 0)) throw new Error('negatif olamaz'); return n; } });
  assert.equal(SYSVARS.entry('acttestvar'), e);
  assert.equal(setSysvar('ACTTESTVAR', '4'), 4);
  assert.equal(getSysvar('ACTTESTVAR'), 4);
  assert.equal(getSysvar('YOKBOYLE', 'v'), 'v');
  // yerleşik değişkenler de kayıtta: makeVarAdapter / İşlem API'si görür
  for (const k of ['CLAYER', 'OSMODE', 'ORTHOMODE', 'USERI1', 'USERR1', 'USERS1', 'CDATE', 'ACTRECORDERSTATE', 'VCACTPOINT', 'VCSYSMON']) assert.ok(registry.sysvars[k], k);
  const doc = new CadDocument();
  const vars = makeVarAdapter(doc, registry.sysvars, setSysvar);
  assert.equal(applyOps(doc, [{ op: 'setvar', name: 'ACTTESTVAR', value: 6 }], { vars }).ok, true);
  assert.equal(getSysvar('ACTTESTVAR'), 6);
  doc.undo();
  assert.equal(getSysvar('ACTTESTVAR'), 4);
  assert.equal(applyOps(doc, [{ op: 'setvar', name: 'CDATE', value: 1 }], { vars }).ok, false, 'salt okunur');
  assert.equal(typeof getApi().getvar, 'function');
});

test('LISP getvar/setvar: yerleşikler tablodan (aynı davranış), tabloda olmayan ad geçici tabloda', async () => {
  const doc = new CadDocument();
  doc.addLayer('KABLO');
  const { lisp, editor, host } = lispFor(doc);
  assert.equal(await lisp.evalString('(getvar "CLAYER")'), '0');
  await lisp.evalString('(setvar "CLAYER" "KABLO")');
  assert.equal(editor.currentLayer, 'KABLO');
  await assert.rejects(() => lisp.evalString('(setvar "CLAYER" "YOK")'), /katman yok: YOK/);
  assert.equal(await lisp.evalString('(getvar "ORTHOMODE")'), 0n);
  await lisp.evalString('(setvar "ORTHOMODE" 1)');
  assert.equal(editor.ortho, true);
  assert.equal(await lisp.evalString('(getvar "OSMODE")'), 4133n);
  await lisp.evalString('(setvar "OSMODE" 0)');
  assert.equal(editor.osnap, false);
  assert.equal(await lisp.evalString('(getvar "INSUNITS")'), 4n);
  await lisp.evalString('(setvar "LTSCALE" 2.5)');
  assert.equal(doc.ltscale, 2.5);
  await assert.rejects(() => lisp.evalString('(setvar "LTSCALE" 0)'), /LTSCALE/);
  await lisp.evalString('(setvar "USERI2" 12)');
  assert.equal(doc.header.USERI2, 12);
  assert.equal(show(await lisp.evalString('(getvar "USERI2")')), '12');
  await assert.rejects(() => lisp.evalString('(setvar "USERI2" 1.5)'), /tam sayı/);
  await lisp.evalString('(setvar "LASTPOINT" \'(1 2 0))');
  assert.deepEqual(host.lastPoint, [1, 2, 0]);
  await assert.rejects(() => lisp.evalString('(setvar "DWGNAME" "x")'), /salt okunur/);
  assert.equal(await lisp.evalString('(getvar "ACADVER")'), 'VoltCAD');
  await lisp.evalString('(setvar "BENIMDEG" 42)');
  assert.equal(await lisp.evalString('(getvar "BENIMDEG")'), 42n);
  // iki çizim: USERI değerleri belgeye bağlı
  const other = lispFor(new CadDocument());
  assert.equal(await other.lisp.evalString('(getvar "USERI2")'), 0n);
});

test('SETVAR: "?" ardından joker desen listeler; desen doğrudan da yazılabilir; bilinmeyen ad hatası', () => {
  const shown = [], msgs = [];
  const ed = { app: { message: (m) => msgs.push(m), showText: (title, text) => shown.push({ title, text }) }, setPrompt() {}, finishTool() {} };
  let t = sysvarTool(ed, null);
  t.onValue('?');
  assert.match(t.prompt, /Listelenecek/);
  t.onValue('USERI*');
  assert.equal(shown.length, 1);
  assert.match(shown[0].text, /USERI1/);
  assert.match(shown[0].text, /USERI5/);
  assert.doesNotMatch(shown[0].text, /USERR1/);
  assert.match(shown[0].text, /5 değişken/);
  t = sysvarTool(ed, null);
  t.onValue('~*[A-Z]*,USERR#');                              // ~ ile başlayan seçenek: harf içermeyenler; USERR + rakam
  assert.match(shown[1].text, /USERR1/);
  t = sysvarTool(ed, null);
  t.onValue('?'); t.finish();                                 // Enter: <*>
  assert.match(shown[2].text, /CLAYER/);
  t = sysvarTool(ed, null);
  t.onValue('YOKBOYLE');
  assert.match(msgs.at(-1), /Bilinmeyen/);
  assert.ok(isPattern('HP*') && !isPattern('HPGAPTOL'));
  assert.match(sysvarListText('ZZZ*'), /uyan sistem değişkeni yok/);
});

test('SYSVARMONITOR yardımcıları: durum, izlenen değerlere sıfırlama, liste doğrulama', () => {
  const t = new SysvarTable();
  t.define('A', { type: 'int', init: 1 });
  t.define('B', { type: 'real', init: 2 });
  t.define('C', { type: 'int', init: 0, readOnly: true });
  const list = sanitizeMonitor([{ name: 'a', value: 1 }, { name: 'B', value: 2 }, { name: 'a', value: 9 }, { name: 'C', value: 5 }, { name: 'bad name!', value: 1 }, { name: 'D', value: {} }]);
  assert.deepEqual(list.map((x) => x.name), ['A', 'B', 'C', 'D']);
  assert.equal(list[3].value, null);
  t.set('A', 4); t.set('B', 2);
  const st = monitorStatus(list, t);
  assert.deepEqual(st.map((s) => s.changed), [true, false, true, false]);
  assert.equal(st[3].known, false);
  const r = resetMonitored(list, t);
  assert.deepEqual(r.reset, ['A']);
  assert.equal(r.failed[0].name, 'C');
  assert.equal(t.get('A'), 1);
  assert.ok(defaultMonitor(SYSVARS).some((w) => w.name === 'OSMODE'));
});

test('çizim kapsamı: USERI/USERR .vcad (docExt.actrec) ve DXF başlığı ($USERI1) ile gidiş-dönüş', async () => {
  const doc = new CadDocument();
  SYSVARS.set('USERI1', 7, { ctx: { doc } });
  SYSVARS.set('USERR3', 2.5, { ctx: { doc } });
  assert.deepEqual(dxfHeaderPairs(SYSVARS, { doc }).find(([n]) => n === '$USERI1'), ['$USERI1', [[70, '7']]]);
  const nat = JSON.parse(JSON.stringify(doc.toNative()));
  assert.deepEqual(nat.docExt.actrec.sysvars, { USERI1: 7, USERR3: 2.5 });
  const back = new CadDocument();
  back.loadNative(nat, 'geri.vcad');
  assert.equal(SYSVARS.get('USERI1', { doc: back }), 7);
  assert.equal(SYSVARS.get('USERR3', { doc: back }), 2.5);
  // DXF: başlık kancası şablondaki $USERI1 / $USERR3 değerini yazar; libredwg geri okur
  const txt = writeDxf2004(doc);
  assert.match(txt, /\$USERI1\r?\n 70\r?\n7\r?\n/);
  assert.match(txt, /\$USERR3\r?\n 40\r?\n2\.5\r?\n/);
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)));
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  const db = lib.convert(ptr); lib.dwg_free(ptr);
  const re = new CadDocument();
  // parser.worker.js ile aynı: USERI1…5'i LibreDWG DXF okuyucusu aktarmıyor → başlık metninden okunur
  const header = { ...db.header, ...dxfUserInts(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length)) };
  assert.deepEqual(dxfUserInts(txt), { USERI1: 7, USERI2: 0, USERI3: 0, USERI4: 0, USERI5: 0 });
  re.load({ header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries, blocks: [], entities: [] }, 'geri.dxf');
  assert.equal(SYSVARS.get('USERI1', { doc: re }), 7);
  assert.equal(SYSVARS.get('USERR3', { doc: re }), 2.5);
  // değer yoksa (hepsi 0) docExt yazılmaz
  assert.equal(new CadDocument().toNative().docExt?.actrec, undefined);
});

test('değişiklik olayı işlem günlüğüne "setvar" girdisi olarak yazılır (yeniden oynatılabilir işlem)', async () => {
  journal.enabled = true;
  const n0 = journal.entries.length;
  registerSysvar('ACTJOURNALVAR', { type: 'int', init: 0 });
  setSysvar('ACTJOURNALVAR', 3);
  setSysvar('ACTJOURNALVAR', 3);                              // değişmedi: girdi yok
  await new Promise((r) => setTimeout(r, 0));
  const added = journal.entries.slice(n0).filter((e) => e.kind === 'setvar');
  assert.equal(added.length, 1);
  assert.deepEqual(added[0].ops, [{ op: 'setvar', name: 'ACTJOURNALVAR', value: 3 }]);
  assert.match(added[0].label, /ACTJOURNALVAR = 3/);
});
