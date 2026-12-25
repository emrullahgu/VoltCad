// Birleştirme denetimleri (d5-c): iki iş kolunun aynı ada ya da aynı veriye dokunduğu yerler — tek gerçek değer, tek depo, tek kayıt
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { world } from './r5-lisp-host.mjs';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { SYSVARS } from '../src/sysvars.js';
import { registry } from '../src/ext-api.js';
import { COMMANDS } from '../src/editor.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import '../src/ext/dxfpass.js';
import { setView } from '../src/ext/views.js';
import '../src/ext/cmdparity.js';
import '../src/ext/cmdparity2.js';
import '../src/ext/cmdparity3.js';
import '../src/ext/klasikcli.js';
import '../src/ext/editcmds.js';
import '../src/ext/actrec.js';

const env = await createEnv();
const open = (t) => openDocument(env, 'k.dxf', new TextEncoder().encode(t)).doc;
const SRC = fs.readFileSync(new URL('../samples/example_2000.dxf', import.meta.url), 'utf8').replace(/\uFFFD/g, 'x');

test('CMDACTIVE ve CMDNAMES: LISP komut motorunun gerçek durumu okunur (yer tutucu örtmez)', async () => {
  const w = world(); assert.ok(SYSVARS.has('CMDACTIVE'));
  assert.equal(await w.ev('(getvar "CMDACTIVE")'), '0');
  await w.ev(`(progn (setq l '((0 0) (10 0) (10 10) (0 10))) (command "_.PLINE") (setq ad (getvar "CMDNAMES"))
    (while (and l (> (getvar "CMDACTIVE") 0)) (command (car l)) (setq l (cdr l))) (if (> (getvar "CMDACTIVE") 0) (command "")))`);
  assert.equal(w.ents('LWPOLYLINE')[0]?.vertices.length, 4); assert.match(await w.ev('ad'), /PLINE/); assert.equal(await w.ev('(getvar "CMDACTIVE")'), '0'); assert.equal(await w.ev('(getvar "CMDNAMES")'), '""');
});

test('HALKA çapları tek yerde: betikteki DONUT, DONUTID / DONUTOD değişkenlerini okur ve yazar', async () => {
  const w = world(); await w.ev('(command "_.DONUT" 4 6 "0,0" "")');
  assert.equal(await w.ev('(list (getvar "DONUTID") (getvar "DONUTOD"))'), '(4.0 6.0)');
  await w.ev('(progn (setvar "DONUTID" 1.0) (command "_.DONUT" "" "" "20,0" ""))'); const l = w.ents('LWPOLYLINE');
  assert.equal(l.length, 2); assert.equal(l[1].constantWidth, 2.5); SYSVARS.set('DONUTID', 0.5); SYSVARS.set('DONUTOD', 1);
});

test('aynı komut iki kez kaydedilmez: kısa adlar tek uygulamaya gider', () => {
  const to = (a) => registry.commands[a] || COMMANDS[a];
  for (const l of [['-ARRAY', '-AR', '-DIZI'], ['SOLID', 'SO', '2DSOLID', 'DOLUALAN', 'DOLUYUZEY'], ['SPLINEDIT', 'SPE', 'SPLINEDUZENLE'], ['OOPS', 'SILINENIGETIR'], ['MREDO', 'COKLUYINELE']]) assert.equal(new Set(l.map(to)).size, 1, l.join());
  for (const k of ['SOLID', 'OOPS', 'SPLINEDIT', 'MREDO']) assert.ok(registry.menu.filter((m) => m.kbd === k).length <= 1, k);
});

test('VIEW tam yazımda bir kez yazılır: değişmeyen kayıt özgün gövdesiyle, silinen ve değişen doc.views’dan', () => {
  const recs = (s) => s.split(/\r\n {2}0\r\n(?=VIEW\r\n)/).slice(1).map((x) => x.split(/\r\n {2}0\r\n/)[0]);
  const d = open(SRC), w = (x) => writeDxf2004(x, { patch: false }); assert.equal(d.views.size, 1);
  let r = recs(w(d)); assert.equal(r.length, 1); assert.match(r[0], /\nTEST\r\n/); assert.match(r[0], /ACAD_XDICTIONARY/);
  const v = d.views.get('TEST'); setView(d, 'TEST', { ...v, w: v.w * 2 }, 'x'); setView(d, 'İki', { ...v, name: 'İki' }, 'y');
  const o = w(d); r = recs(o); assert.equal(r.length, 2); const n = open(o); assert.equal(n.views.size, 2); assert.ok(Math.abs(n.views.get('TEST').w - v.w * 2) < 1e-6);
  setView(d, 'TEST', null, 'z'); setView(d, 'İki', null, 'z'); assert.equal(recs(w(d)).length, 0);
});

test('çizim değişkeni varsayılana döndürülünce kaynak başlıktaki eski değer geri gelmez', () => {
  const s = SRC.replace(/(\$FILLMODE\r?\n\s*70\r?\n\s*)1/, '$10'), d = open(s), ctx = { doc: d };
  assert.equal(SYSVARS.get('FILLMODE', ctx), 0); SYSVARS.set('FILLMODE', 1, { ctx });
  for (const o of [{}, { patch: false }]) assert.match(writeDxf2004(d, o), /\$FILLMODE\r?\n\s*70\r?\n\s*1\r?\n/, JSON.stringify(o));
});

test('hasarlı dosya: nedeni söyleyen iletiye ikinci öneri eklenmez; yanlış uzantıda öneri içeriğe göre', async () => {
  const { fileHead, failAdvice } = await import('../src/help/openerror.js'), { notDrawingReason } = await import('../src/drawingkind.js');
  const H = (s) => fileHead(new TextEncoder().encode(s).buffer), why = (s) => new Error(notDrawingReason(new TextEncoder().encode(s)));
  assert.equal(failAdvice('a.dwg', H(''), why('')), '');
  assert.equal(failAdvice('a.dwg', H('<html>'), why('<html>')), '');
  assert.match(failAdvice('a.dxf', H('AC1032'), new Error('x')), /KURTAR/);
  assert.match(failAdvice('p.vcad', H('{'), { code: 'newer' }), /GUNCELLEME/);
});

test('hasarlı DXF: ENTITIES dışında bölümü olmayan dosya hasarsız açılır, "7.0" tam sayısı hasar değildir, çıkarılan ham tür kayıp sayılmaz', async () => {
  const { createEnv, openDocument } = await import('./roundtrip/harness.js');
  const env = await createEnv(), J = (...a) => a.join('\n') + '\n';
  const line = (l, ...x) => ['  0', 'LINE', '  8', l, ...x, ' 10', '0.0', ' 20', '0.0', ' 11', '5.0', ' 21', '5.0'];
  const open = (s) => openDocument(env, 'k.dxf', new TextEncoder().encode(s));
  const only = (...b) => J('  0', 'SECTION', '  2', 'ENTITIES', ...b, '  0', 'ENDSEC', '  0', 'EOF');
  for (const layer of ['0', 'PANO']) {
    const { db, doc } = open(only(...line(layer, ' 62', '7.0'), ...line(layer)));
    assert.equal(doc.items.size, 2, layer); assert.equal(db.damage, undefined, layer); assert.ok(doc.layers.has(layer));
  }
  const cut = open(only(...line('0'), ...line('0')).replace(/ {2}0\nENDSEC[^]*$/, ''));
  assert.equal(cut.db.damage.truncated, true); assert.ok(cut.db.warnings.some((w) => w.code === 'truncated'));
  const { openGuardMessages } = await import('../src/ext/openguard.js');
  assert.equal(openGuardMessages(cut.db).filter((m) => /sonu eksik/.test(m)).length, 1, 'aynı kesik iki kez söylenmez');
});
