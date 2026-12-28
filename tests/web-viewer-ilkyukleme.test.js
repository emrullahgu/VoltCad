// Web görüntüleyicinin ilk yüklemesi: hangi modüller geç yüklenir, hangileri pakete hiç girmez, geç yükleme sırasında ne olur.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { viewerSource } from '../vite.config.viewer.js';
import { VIEWER_IMPORTS, VIEWER_LATE_MODULES, VIEWER_EXCLUDED_EXT, viewerImports, startupChunks, lateViolations } from '../src/viewer/manifest.js';
import { classifyAsset, buildPlan } from '../src/pwa/plan.js';
import { classifyCommand } from '../src/review/mode.js';
import { registry } from '../src/ext-api.js';
import { open } from './raster-fixture.js';
import '../src/ext/dxfpatch.js';
import { lateRunner, installLateCommands } from '../src/viewer/late.js';
import * as LL from '../src/viewer/latelisp.js';
import * as LC from '../src/viewer/latecompare.js';
import * as LP from '../src/viewer/latepatch.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..').replace(/\\/g, '/');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('ilk yükleme: adı verilen modüller açılıştan statik olarak erişilemez (zinciri yazar)', () => {
  const seen = new Map(), queue = [];
  const push = (f, from) => { if (!seen.has(f)) { seen.set(f, from); queue.push(f); } };
  for (const f of ['src/viewer/boot.js', 'src/viewer/app.js', 'src/main.js']) push(f, null);
  for (const f of fs.readdirSync(path.join(ROOT, 'src/ext'))) if (f.endsWith('.js') && !VIEWER_EXCLUDED_EXT.includes(f)) push('src/ext/' + f, null);
  while (queue.length) {
    const f = queue.shift();
    if (!f.endsWith('.js') || !fs.existsSync(path.join(ROOT, f))) continue;
    const s = viewerSource(read(f), `${ROOT}/${f}`);
    for (const m of s.matchAll(/(?:^|\n)\s*(?:import|export)\s*(?:[^'"`;()]*?\sfrom\s*)?['"](\.{1,2}\/[^'"]+)['"]/g)) push(path.posix.normalize(path.posix.join(path.posix.dirname(f), m[1])), f);
  }
  assert.ok(seen.size > 300 && seen.has('src/editor.js') && seen.has('src/ext/layers2.js') === fs.existsSync(path.join(ROOT, 'src/ext/layers2.js')), `denetim anlamlı: ${seen.size} modül`);
  const chain = (f) => { const c = [f]; while ((f = seen.get(f))) c.push(f); return c.join(' ← '); };
  for (const m of VIEWER_LATE_MODULES) {
    assert.ok(fs.existsSync(path.join(ROOT, 'src', m)), `listede olmayan dosya: ${m}`);
    assert.ok(!seen.has('src/' + m), `ilk yüklemeye girdi: ${chain('src/' + m)}`);
  }
  for (const m of ['lisp.js', 'lispent.js', 'cmdengine.js', 'cmdscript.js', 'compare.js', 'panel.js', 'dxf/patchwriter.js', 'dxf2004.js', 'hygiene.js', 'standards.js', 'trimmodes.js', 'ui/menu/spec.js']) {
    assert.ok(VIEWER_LATE_MODULES.includes(m), m);
  }
});

test('ilk yükleme: denetim ve "ek" grubu gerçek derlemeye bağlıdır (tests/web-viewer-build.test.js derlerken çalışır)', () => {
  // ikinci bir derleme burada yapılmaz: Vite aynı projede eşzamanlı derlemeye izin vermez
  const c = read('vite.config.viewer.js');
  for (const x of ['const early = lateViolations(bundle);', 'if (early.length) this.error(', 'viewer: true, startup: startupChunks }']) assert.ok(c.includes(x), x);
  assert.ok(read('src/viewer/app.js').includes("warmGroup(g).then(() => warmGroup('ek'))"), 'çizim açılınca geç parçalar çevrimdışı için iner');
});

test('içe aktarma tablosu: bütün satırlar kaynakta var; bulunamayan satır derlemeyi durdurur', () => {
  for (const [file, t] of Object.entries(VIEWER_IMPORTS)) {
    const out = viewerImports(read(file), file);
    for (const [k, how] of Object.entries(t)) {
      const spec = k.replace(/^import:/, '');
      assert.ok(!out.includes(`from '${spec}'`) && !out.includes(`import('${spec}')`), `${file} ${k}`);
      if (how.to) assert.ok(out.includes(`from '${how.to}'`) && fs.existsSync(path.join(ROOT, path.posix.join(path.posix.dirname(file), how.to))), how.to);
    }
    assert.throws(() => viewerImports('const x = 1;', file), /bulunamadı/, file);
  }
  assert.equal(viewerImports("import { a } from './lisp.js';", 'src/editor.js'), "import { a } from './lisp.js';", 'tabloda olmayan dosya değişmez');
  assert.throws(() => viewerImports("import { a } from './b.js';\nimport { c } from './b.js';", 'f', { f: { './b.js': { drop: {} } } }), /bulunamadı/, 'iki kez');
  assert.throws(() => viewerImports("import { a } from './b.js';", 'f', { f: { './b.js': { drop: { yok: 'null' } } } }), /bulunamadı/, 'adı değişen sabit');
});

test('düşürülen ad sessiz kalmaz: çağrılınca modülü adlandıran hata verir; değer verilen ad çalışır', async () => {
  const src = viewerImports("import { a, b as c,\n  d } from './x/b.js';\nconst p = import('./y.js');", 'f', { f: { './x/b.js': { drop: { d: '() => 7' } }, 'import:./y.js': { drop: {} } } });
  const o = new Function(src + '\nreturn { a, c, d, p };')();
  assert.throws(() => o.a(), /b\.js yok/); assert.throws(() => o.c(), /b\.js yok/); assert.equal(o.d(), 7);
  await assert.rejects(o.p, /y\.js yok/);
});

test('düşürülen modülleri kullanan komutlar görüntüleyicide zaten yasaktır', () => {
  // src/ext ve src/commands içindeki kullanım yerleri; biri inceleme modunda açılırsa modül tabloya "to" olarak girmelidir
  for (const c of ['wblock', '-wblock', 'purgedlg', '-purge', 'audit', 'bedit', 'insertfile', 'blockreplace', 'vplayer', 'mleaderstyle', 'mleader', 'mleaderedit',
    'sweep3d', 'trayDefine', 'tray3d', 'trayFill', 'extrim', 'layout', 'panel', 'boq', 'calc', 'dxfout', 'save', 'saveas', 'ETRANSMIT']) {
    assert.notEqual(classifyCommand(c), 'allow', c);
  }
  for (const c of ['compare', 'comparecl', 'filereport']) assert.equal(classifyCommand(c), 'allow', c + ': geç yüklenir, düşürülmez');
});

test('derleme denetimi: açılış parçasına dönen modül adıyla bildirilir; dinamik parça serbest', () => {
  const ch = (mods, o = {}) => ({ type: 'chunk', moduleIds: mods.map((m) => 'D:\\p\\src\\' + m.replace(/\//g, '\\')), imports: [], ...o });
  const b = { 'v.js': ch(['viewer/boot.js'], { isEntry: true, dynamicImports: ['main.js'] }), 'main.js': ch(['main.js'], { imports: ['ort.js'] }),
    'ort.js': ch(['units.js']), 'lisp.js': ch(['lisp.js']), 'x.css': { type: 'asset' } };
  assert.deepEqual([...startupChunks(b)].sort(), ['main.js', 'ort.js', 'v.js']);
  assert.deepEqual(lateViolations(b), []);
  b['ort.js'].imports.push('lisp.js');
  assert.deepEqual(lateViolations(b), ['lisp.js']);
});

test('önbellek planı: geç parçalar ve işçiler yalnız görüntüleyicide "ek" grubunda; tam programda değişiklik yok', () => {
  const late = { fileName: 'assets/compare-AbCdEfGh.js', size: 10, late: true };
  assert.deepEqual(classifyAsset(late, { viewer: true }), { tier: 'lazy', group: 'ek' });
  assert.deepEqual(classifyAsset(late), { tier: 'core', group: null });
  assert.deepEqual(classifyAsset({ ...late, late: false }, { viewer: true }), { tier: 'core', group: null });
  for (const f of ['worker-BNYU-ZYk', 'bvhworker-DCUhwQqn', 'hlrworker-B4lWuPjJ']) {
    assert.equal(classifyAsset({ fileName: `assets/${f}.js`, size: 1 }, { viewer: true }).group, 'ek', f);
    assert.equal(classifyAsset({ fileName: `assets/${f}.js`, size: 1 }).tier, 'core', f);
  }
  const plan = buildPlan([{ fileName: 'index.html', size: 5 }, late], { viewer: true, version: 'x' });
  assert.equal(plan.coreBytes, 5);
  assert.deepEqual(plan.groups.ek.files, [late.fileName]);
});

test('vekil modüller gerçekleriyle aynı adları verir', async () => {
  assert.deepEqual([LP.patchActive({}), LP.patchUnchanged({}).size, LP.takeSnapshot({})], [false, 0, null], 'yazıcı yüklenmeden açılışta görüntü alınmaz');
  const names = (file, spec) => new RegExp(`^import \\{([^{}]*)\\} from '${spec.replace(/[./]/g, '\\$&')}';`, 'm').exec(read(file))[1].split(',').map((s) => s.trim().split(/\s+as\s+/)[0]).filter(Boolean);
  const C = await import('../src/compare.js');
  assert.deepEqual(LC.KINDS, C.KINDS);
  await LC.loadCompare();
  for (const s of ['../compare.js', '../boqcost.js', '../comparereport.js']) {
    const real = await import(path.posix.join('../src', s.slice(3)).replace(/^\.\.\/src/, '../src'));
    for (const n of names('src/ext/compare.js', s)) { assert.ok(real[n] !== undefined, n); assert.deepEqual(LC[n], real[n], n); }
  }
  for (const s of ['./lisp.js', './cmdengine.js', './dcl.js', './lisp-samples.js']) for (const n of names('src/main.js', s)) assert.ok(n in LL, n);
  for (const f of ['src/ext/lossreport.js', 'src/ext/dxfpatch.js']) for (const n of names(f, '../dxf/patchwriter.js')) assert.ok(n in LP, n);
  for (const n of names('src/savedrawing.js', './dxf/patchwriter.js')) assert.ok(n in LP, n);
});

// ---- LISP ifadesi ----
const lispHost = (o = {}) => ({ doc: null, print() {}, vfs: new Map(), ...o });
const realLoad = LL.loader.load;

test('geç LISP: ilk ifade yorumlayıcıyı yükler; yüklenirken yazılan ifadeler tek yüklemeyi bekler, sırayla çalışır', async () => {
  let n = 0;
  LL.loader.load = () => { n++; return realLoad(); };
  const inst = [];
  const fn = (l) => { inst.push(typeof l.globals.get); l.def('VC-DENEME', () => 5n); };
  registry.lispInstallers.push(fn);
  try {
    const lisp = new LL.Lisp(lispHost());
    lisp.steps = 0; lisp.def('X', () => 1n);
    assert.equal(LL.lispLoaded(), false);
    assert.equal(lisp.commandFn('YOK'), null);
    const [a, b] = await Promise.all([lisp.evalString('(setq q (+ 1 2))'), lisp.evalString('(* q 7)')]);
    assert.equal(n, 1); assert.equal(a, 3n); assert.equal(b, 21n);
    assert.equal(LL.show('a'), '"a"');
    assert.equal(await lisp.evalString('(vc-deneme)'), 5n, 'eklenti işlevleri gerçek yorumlayıcıya kurulur');
    assert.equal(inst.length, 1);
    await lisp.evalString('(defun c:dene () 1)');
    assert.ok(lisp.commandFn('DENE'));
    assert.equal(n, 1);
  } finally { registry.lispInstallers.splice(registry.lispInstallers.indexOf(fn), 1); LL.loader.load = realLoad; }
});

test('geç LISP: yükleme başarısızsa hata görünür, sonraki ifade yeniden dener', async () => {
  let n = 0;
  LL.loader.load = () => (n++ ? realLoad() : Promise.reject(new Error('ağ yok')));
  try {
    const lisp = new LL.Lisp(lispHost());
    await assert.rejects(lisp.evalString('(+ 1 1)'), /ağ yok/);
    assert.equal(LL.lispLoaded(), false);
    assert.equal(await lisp.evalString('(+ 1 1)'), 2n);
    assert.equal(n, 2);
  } finally { LL.loader.load = realLoad; }
});

test('geç LISP: yüklenirken Esc bekleyen ifadeyi sessizce iptal eder, sonraki ifade çalışır', async () => {
  let open;
  LL.loader.load = async () => { await new Promise((r) => { open = r; }); return realLoad(); };
  try {
    const lisp = new LL.Lisp(lispHost());
    const p = lisp.evalString('(setq iptal 1)');
    assert.equal(lisp.running, true);
    lisp.abort(); open();
    await assert.rejects(p, (e) => e.lispCancel === true);
    assert.equal(await lisp.evalString('iptal'), null, 'iptal edilen ifade değerlendirilmedi');
  } finally { LL.loader.load = realLoad; }
});

test('geç LISP: DIESEL ortamını okuyan palet makrosu önce ready() bekler', async () => {
  const lisp = new LL.Lisp(lispHost());
  assert.equal(lisp.globals.size, 0);
  await lisp.ready();
  assert.ok(lisp.globals.size > 100);
  assert.match(read('src/ext/palettes.js'), /await lisp\?\.ready\?\.\(\); steps = .*dieselEnv\(lisp\)/);
});

// ---- komutlar ----
function host() { const toasts = [], runs = []; return { toasts, runs, editor: { tool: null, run: (c) => runs.push(c) }, toast: (m, e) => toasts.push([m, e]) }; }

test('geç komut: yüklenirken yinelenen komut bir kez çalışır; başlatılmış başka araç kesilmez; hata sonrası yeniden denenir', async (tc) => {
  tc.mock.method(console, 'error', () => {});
  const H = host(); let open, fail = false, loads = 0, ran = [];
  const go = lateRunner(H, () => { loads++; return new Promise((r, j) => { open = () => (fail ? j(new Error('kopuk')) : r()); }); }, (e) => 'olmadı: ' + e.message);
  let p = [go(() => ran.push('a')), go(() => ran.push('b'))]; open();
  assert.deepEqual(await Promise.all(p), [true, true]);
  assert.deepEqual([loads, ran], [1, ['b']]);
  p = go(() => ran.push('c')); H.editor.tool = { name: 'dist' }; open();
  assert.equal(await p, false); assert.deepEqual(ran, ['b'], 'ÖLÇ sürerken geç gelen komut başlamaz');
  fail = true; p = go(() => ran.push('d')); open();
  assert.equal(await p, false); assert.deepEqual(H.toasts, [['olmadı: kopuk', true]]);
  fail = false; p = go(() => ran.push('e')); open();
  assert.equal(await p, true); assert.deepEqual(ran, ['b', 'e']);
});

test('KARŞILAŞTIR / -KARŞILAŞTIR / DOSYARAPORU: önce modül iner, sonra komutun kendisi çalışır', async () => {
  const H = host(), log = [];
  const reg = { actions: { compare: () => log.push('compare'), filereport: () => log.push('rapor') }, tools: { comparecl: () => log.push('araç') }, menu: [{ kbd: 'DOSYARAPORU', run: null }, { kbd: 'BAŞKA', run: 1 }] };
  const tool = reg.tools.comparecl;
  H.modelDoc = { name: 'a.dxf' };
  installLateCommands(H, reg);
  assert.equal(reg.tools.comparecl, undefined);
  await reg.actions.comparecl();
  assert.equal(reg.tools.comparecl, tool); assert.equal(reg.actions.comparecl, undefined);
  assert.deepEqual(H.runs, ['-COMPARE']);
  await reg.actions.compare();
  await reg.menu[0].run();
  assert.deepEqual(log, ['compare', 'rapor']);
  assert.equal(reg.menu[1].run, 1);
});

test('DOSYARAPORU: DXF kaynağının durum görüntüsü rapor istenince alınır, rapor tam programla aynıdır', async () => {
  const real = await import('../src/dxf/patchwriter.js');
  const doc = open(new Uint8Array(fs.readFileSync(path.join(ROOT, 'samples/example_2000.dxf'))));
  assert.ok(doc._srcDxf && doc._srcSnap, 'tam program: görüntü açılışta');
  const keep = [...real.patchUnchanged(doc)].sort(), act = real.patchActive(doc);
  assert.ok(keep.length > 5, String(keep.length));
  doc._srcSnap = null; // görüntüleyicide açılışta alınmaz
  await LP.loadPatch(doc);
  assert.ok(doc._srcSnap, 'görüntü alındı');
  const snap = doc._srcSnap; await LP.loadPatch(doc); assert.equal(doc._srcSnap, snap, 'ikinci rapor aynı görüntüyü kullanır');
  assert.deepEqual([...LP.patchUnchanged(doc)].sort(), keep); assert.equal(LP.patchActive(doc), act);
  const was = real.patchOptions.enabled;
  try { LP.patchOptions.enabled = !was; assert.equal(real.patchOptions.enabled, !was); } finally { LP.patchOptions.enabled = was; }
});
