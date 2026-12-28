// GPT incelemesi (dosya, geri alma, sürümler): askıdaki betik yalnız kendi çiziminde sürer; "+ Devre" ile hemen yazılan alan ayrı adımlardır;
// kaydedilen dosya onaylı sürüm sayılmaz; sürüm geri yüklenince geçerli katman, renk, yazı yüksekliği ve UCS de döner.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { world as lispWorld, line } from './r5-lisp-host.mjs';
import { prepared, release } from './_geri-duzenek.js';
import { world as tabWorld } from './_sekme-world.js';
import { El } from './_dom.js';
import { CadDocument } from '../src/document.js';
import { registry } from '../src/ext-api.js';
import { settleSide, watchTyping } from '../src/sidestate.js';
import { projectSig } from '../src/tabs/projects.js';
import { SYSVARS } from '../src/sysvars.js';
import { planRest } from '../src/versionrest.js';
import '../src/ext/journal.js';

after(release);
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const bekleKi = async (f) => { for (let i = 0; i < 400; i++) { if (f()) return; await tick(); } assert.fail('zaman aşımı: ' + f); };

test('RESUME askıdaki betiği yalnız durduğu çizimde sürdürür', async () => {
  const w = lispWorld(), A = w.doc, B = new CadDocument(), sec = (d) => { w.eng.host.doc = w.editor.r.doc = w.app.doc = d; };
  w.add(line(0, 0, 5, 0)); B.name = 'B.dxf'; B.addEntities('hazır', [{ ...line(0, 0, 9, 0), layer: '0', colorIndex: 256 }]); w.app.fileName = 'A.dxf';
  await assert.rejects(w.script('YOKKOMUT\nERASE ALL\n\n'));
  sec(B); w.app.fileName = 'B.dxf';
  await assert.rejects(w.eng.resumeScript(), /A\.dxf/); assert.equal(B.items.size, 1, 'öteki çizim değişmez'); assert.equal(A.items.size, 1);
  assert.ok(w.eng.suspended, 'betik kendi çizimi için bekler');
  sec(A); await w.eng.resumeScript(); assert.equal(A.items.size, 0); assert.equal(B.items.size, 1);
});

test('RESUME: çizim aynı sekmede yeniden yüklendiyse betik sürmez', async () => {
  const w = lispWorld(); w.add(line(0, 0, 5, 0)); const n = JSON.parse(JSON.stringify(w.doc.toNative()));
  await assert.rejects(w.script('YOKKOMUT\nERASE ALL\n\n'));
  w.doc.loadNative(n, 'x.vcad'); await assert.rejects(w.eng.resumeScript(), /baştan/); assert.equal(w.doc.items.size, 1);
});

test('betik çizim değiştirdikten sonra durursa RESUME yeni çizimde sürer', async () => {
  const w = lispWorld(), B = new CadDocument(); B.addEntities('hazır', [{ ...line(0, 0, 9, 0), layer: '0', colorIndex: 256 }]);
  w.eng.host.runLispCommand = async (n) => { if (n !== 'YENICIZIM') return false; w.eng.host.doc = w.editor.r.doc = w.app.doc = B; return true; };
  w.lisp.commandFn = ((f) => (n) => (n === 'YENICIZIM' ? () => {} : f.call(w.lisp, n)))(w.lisp.commandFn);
  await assert.rejects(w.script('YENICIZIM\nYOKKOMUT\nERASE ALL\n\n'));
  assert.equal(w.eng.doc, B); await w.eng.resumeScript(); assert.equal(B.items.size, 0);
});

test('devre ekleyip hemen başka devrenin alanını yazmak iki ayrı adımdır; yazılan değer tuş tuş adım açmaz', async () => {
  const W = await prepared(), dinle = {}, el = new El('input'); document.body.append(el);
  watchTyping({ addEventListener: (k, f) => { (dinle[k] ||= []).push(f); } });
  const olay = (type) => { for (const f of dinle[type]) f({ type, target: el }); }, kaydet = () => registry.sideState.project(() => W.doc);
  settleSide(W.doc); const C = W.project.list[0].circuits, once = projectSig(W.project);
  C.push({ no: '3', desc: 'Yeni', P: 1 }); kaydet(); // "+ Devre": bekleyen adım henüz yazılmadı
  olay('input'); C[0].P = 5; kaydet(); await tick();
  olay('input'); C[0].P = 50; kaydet(); await tick(); olay('change'); await tick();
  assert.equal(W.doc.undoStack.length, 2);
  W.doc.undo(); assert.deepEqual([C.length, C[0].P], [3, 1.2]); W.doc.undo(); assert.equal(projectSig(W.project), once);
  W.doc.redo(); W.doc.redo(); assert.deepEqual([C.length, C[0].P], [3, 50]);
});

test('Model ve paftada aynı katmanın ayrı özellikleri: her geri alma yalnız kendi değişikliğini alır', async () => {
  const W = await prepared(), L = () => { const x = W.doc.layers.get('Wire'); return [x.color, !!x.locked]; }, go = (...a) => { W.go('-LAYER', ...a, 'Wire', ''); settleSide(W.ed.doc); };
  go('N'); go('C', '1'); W.app.setLayout(0); go('LO'); assert.deepEqual(L(), ['#ff0000', true]);
  W.app.setLayout(-1); W.go('U'); assert.deepEqual(L(), ['#ffffff', true]);
  W.app.setLayout(0); W.go('U'); assert.deepEqual(L(), ['#ffffff', false]);
});

test('onaylı sürümün dosyası kaydedilince açık çizim de "türetildi" olur', async () => {
  const w = tabWorld(); await w.open('a.vcad', 'C:/a.vcad');
  w.doc.vcVersion = { name: 'Rev A', t: 1, approved: { by: 'Müşteri', t: 2 } };
  w.tabs.saved({ native: true }); assert.equal(w.doc.vcVersion.derived, true); assert.equal(w.doc.vcVersion.approved.by, 'Müşteri');
});

test('Geçmiş paleti: onaylı sürüm değişince "kaydedilmemiş", kaydedilince "türetildi" yazar; günlük kapalıyken de', async () => {
  const W = await prepared(), el = new El('div'), tab = registry.tabs.find((x) => x.key === 'gecmis'), { doc } = W; document.body.append(el);
  SYSVARS.set('VCJOURNAL', 0);
  try {
    doc.vcVersion = { name: 'Rev B', t: 1, approved: { by: 'Müşteri', t: 2 } }; doc.dirty = false;
    tab.render(el); await bekleKi(() => /onaylı sürüm: "Rev B"/.test(el.textContent)); assert.doesNotMatch(el.textContent, /Kaydedilmemiş/);
    doc.addEntities('çizgi', [{ ...line(0, 0, 9, 4), layer: '0', colorIndex: 256 }]); await bekleKi(() => /Kaydedilmemiş değişiklikler var\./.test(el.textContent));
    doc.dirty = false; registry.fileSaved(doc); await bekleKi(() => /türetildi/.test(el.textContent)); assert.doesNotMatch(el.textContent, /Kaydedilmemiş|Bu dosya onaylı sürüm/);
  } finally { SYSVARS.set('VCJOURNAL', 1); el.remove(); }
});

test('Geçmiş: sürümden sonra değişen geçerli katman, renk, yazı yüksekliği ve UCS geri yüklenir, tek adımda geri alınır', async () => {
  const W = await prepared(), el = new El('div'), tab = registry.tabs.find((x) => x.key === 'gecmis'), { ed, app, doc } = W; document.body.append(el);
  const hal = () => [ed.currentLayer, ed.currentColor, app.textHeight, ed.modelUcs()];
  ed.currentLayer = 'DUVAR'; ed.currentColor = 3; app.textHeight = 3; settleSide(doc); doc.undoStack.length = 0;
  const eski = hal(), dugme = (s) => el.querySelectorAll('button').find((b) => b.textContent === s);
  tab.render(el); await bekleKi(() => dugme('Sürüm kaydet')); dugme('Sürüm kaydet').click(); await bekleKi(() => W.msgs.some(([m]) => /Sürüm kaydedildi/.test(m)));
  tab.render(el); await bekleKi(() => dugme('Geri yükle'));
  dugme('Geri yükle').click(); await bekleKi(() => W.msgs.some(([m]) => /zaten bu sürümle aynı/.test(m))); assert.equal(doc.undoStack.length, 0);
  ed.currentLayer = '0'; ed.currentColor = 256; app.textHeight = 7; ed.setUcs({ o: [10, 20], a: 0 }); settleSide(doc); const yeni = hal(), n = doc.undoStack.length;
  let soru = ''; W.host.confirm = async (_, s) => { soru = s; return true; }; W.msgs.length = 0;
  dugme('Geri yükle').click(); await bekleKi(() => W.msgs.some(([m]) => /geri yüklendi/.test(m)));
  assert.match(soru, /geçerli katman, renk ve yazı yüksekliği, UCS/); assert.deepEqual(hal(), eski);
  settleSide(doc); assert.equal(doc.undoStack.length, n + 1);
  doc.undo(); assert.deepEqual(hal(), yeni); doc.redo(); assert.deepEqual(hal(), eski);
});

test('eski sürüm kaydında geçerli ayar yoksa dokunulmaz', () => {
  const d = new CadDocument(), r = planRest(d, JSON.parse(JSON.stringify(d.toNative())), { live: [{ key: 'current', label: 'x', now: { layer: '0' }, put: () => assert.fail() }] });
  assert.deepEqual(r.parts, []); assert.deepEqual(r.commit(null, 'a'), []); assert.equal(d.undoStack.length, 0);
});
