import test from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { msModelView } from '../src/layout/vpdraw.js';
import { adoptMspace, enterMspace } from '../src/layout/mspace.js';
import { getHost } from '../src/ext-api.js';
import { setCurrentPageSetup, docPageSetups } from '../src/plot/pagesetup.js';

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);
/** 6 × 4 m oda (mm), LAYOUT New / Set, boş pafta */
function pafta(...seq) {
  const c = cizim();
  c.go('REC', '0,0', '6000,4000', '-LAYOUT', 'N', 'Kat planı', 'LO', 'S', 'Kat planı');
  assert.deepEqual(c.errs(), []);
  c.vp = () => { c.app.renderer.paperView(); return c.doc.layouts[0].viewports.at(-1); }; // paperView: çizimdeki gibi görünüm pencereye yazılır
  c.act = () => c.app.renderer.layout?.active;
  return c.go(...seq);
}
const olcek = (vp) => vp.viewHeight / vp.height;

test('-LAYOUT New + Set: pafta tek pencereyle açılır, model sığar', () => {
  const c = pafta();
  assert.equal(c.app.inLayout, true);
  assert.equal(c.doc.layouts[0].name, 'Kat planı');
  assert.equal(c.doc.layouts[0].viewports.length, 1);
  near(olcek(c.vp()), 20);
});

test('MS → ZOOM 1/50XP → PS: pencere ölçeği tam 1:50; tek geri alma adımı', () => {
  const c = pafta('MS');
  assert.ok(c.app.mspace); assert.equal(c.app.inLayout, false); assert.equal(c.ed.doc, c.doc);
  c.go('Z', '1/50XP');
  near(olcek(c.vp()), 50);
  near(c.vp().displayCenter.x, 3000); near(c.vp().displayCenter.y, 2000);
  c.go('PS');
  assert.equal(c.app.mspace, null); assert.equal(c.app.inLayout, true);
  near(olcek(c.vp()), 50);
  const n = c.ed.doc.undoStack.length;
  c.go('U');
  assert.equal(c.ed.doc.undoStack.length, n - 1);
  near(olcek(c.vp()), 20);
  c.go('REDO'); near(olcek(c.vp()), 50);
});

test('Pencerenin içinde çizilen nesne modele, dışında PS ile çizilen paftaya gider', () => {
  const c = pafta('MS', 'L', '100,100', '200,200', '', 'PS', 'L', '15,15', '30,15', '');
  assert.equal(c.all('LINE').length, 1);
  const pd = c.doc.paperDoc(c.doc.layouts[0]);
  assert.equal(pd.order.length, 1);
  assert.equal(pd.items.get(pd.order[0]).e.type, 'LINE');
});

test('ZOOM E ve C pencereye göredir; kâğıt görünümü kımıldamaz', () => {
  const c = pafta('MS');
  const P = c.act().P.s;
  c.go('Z', 'E');
  assert.ok(c.vp().viewHeight >= 4000); near(c.vp().displayCenter.x, 3000);
  c.go('Z', 'C', '1000,1000', '2770');
  near(c.vp().viewHeight, 2770); near(c.vp().displayCenter.x, 1000); near(c.vp().displayCenter.y, 1000);
  near(c.act().P.s, P);
});

test('Kilitli pencerede yakınlaştırma ölçeği değiştirmez', () => {
  const c = pafta('MV', 'L', 'ON', 'ALL', '');
  assert.equal(c.vp().locked, true);
  c.go('MS', 'Z', '2X', 'PS');
  near(olcek(c.vp()), 20); near(c.vp().displayCenter.x, 3000);
  const v = msModelView(c.app.renderer.view, c.vp());
  near(v.s, c.app.renderer.view.s / 20);
});

test('VPMAX pencerenin görünümünü bozmaz; VPMIN paftaya döner', () => {
  const c = pafta(), before = structuredClone(c.vp()), view = { ...c.app.renderer.view };
  c.go('VPMAX', 'Z', '3X', 'L', '0,0', '10,10', '', 'VPMIN');
  assert.deepEqual(c.vp(), before); assert.deepEqual(c.app.renderer.view, view);
  assert.equal(c.all('LINE').length, 1);
});

test('Pencere dışındaki nesne seçilmez; çift tık girer / çıkar', () => {
  const c = pafta('MS', 'L', '50000,0', '50000,100', '', 'PS');
  assert.equal(c.app.enterMspace(c.ed.viewportAt(200, 150)), true); assert.ok(c.app.mspace);
  assert.deepEqual(c.ed.hitCandidates(50000, 50, 5), []);
  assert.ok(c.ed.hitCandidates(0, 1000, 5).length);
  assert.deepEqual(c.ed.boxSelect([40000, -10, 60000, 200], true), []);
  const P = c.act().P; // kâğıt sınırının dışı
  assert.equal(c.app.mspaceDblClick(400 + (-50 - P.cx) * P.s, 300), true); assert.equal(c.app.mspace, null);
});

test('MODEL ve pafta değişimi pencereden temiz çıkar', () => {
  const c = pafta('MS', 'MODEL');
  assert.equal(c.app.mspace, null); assert.equal(c.app.inLayout, false); assert.equal(c.app.renderer.layout, null);
  c.go('MS'); assert.match(c.msg, /pafta sekmesinde/);
});

test('-LAYOUT Copy / Rename / Delete geri alınır; ad kuralları', () => {
  const c = pafta('L', '15,15', '30,15', '', 'LO', 'C', '', '');
  assert.deepEqual(c.doc.layouts.map((l) => l.name), ['Kat planı', 'Kat planı (2)']);
  const e = c.doc.layouts[1].entities; assert.equal(e.length, 1);
  const o = c.doc.paperDoc(c.doc.layouts[0]); assert.notEqual(e[0].handle, o.items.get(o.order[0]).e.handle);
  c.go('LO', 'R', 'Kat planı (2)', 'kat PLANI'); assert.match(c.msg, /zaten var/);
  c.go('Kesit'); assert.equal(c.doc.layouts[1].name, 'Kesit');
  c.go('U'); assert.equal(c.doc.layouts[1].name, 'Kat planı (2)');
  c.go('LO', 'S', 'Kat planı', 'LO', 'D', ''); assert.deepEqual(c.doc.layouts.map((l) => l.name), ['Kat planı (2)']); assert.equal(c.app.inLayout, false);
  c.go('U'); assert.deepEqual(c.doc.layouts.map((l) => l.name), ['Kat planı', 'Kat planı (2)']);
  c.go('LO', 'N', ''); assert.equal(c.doc.layouts[2].name, 'PAFTA-03');
});

test('MVIEW: iki köşe, Fit (Enter) ve 4 pencere', () => {
  const c = pafta('MV', '20,20', '120,100');
  near(c.vp().width, 100); near(c.vp().height, 80);
  c.go('MV', ''); assert.equal(c.doc.layouts[0].viewports.length, 3);
  c.go('MV', '4', '10,10', '215,115'); assert.equal(c.doc.layouts[0].viewports.length, 7); near(c.vp().width, 100); near(c.vp().height, 50); // pencereler arasında 5 mm boşluk
  c.go('U'); assert.equal(c.doc.layouts[0].viewports.length, 3);
});

test('MS içinde GERİ AL: paftanın oluşturulması geri alınırken yığın bozulmaz, YİNELE çalışır', () => {
  const c = pafta('MS', 'Z', '1/50XP', 'U');
  assert.equal(c.app.mspace, null); assert.equal(c.doc.layouts.length, 0); assert.equal(c.app.inLayout, false);
  assert.deepEqual([c.doc.undoStack.length, c.doc.redoStack.length], [1, 1]);
  assert.ok(!c.doc.undoStack.some((o) => /görünümü/.test(o.label)), 'geri alma sırasında yeni adım yazılmaz');
  c.go('REDO'); assert.equal(c.doc.layouts[0].name, 'Kat planı'); assert.equal(c.doc.redoStack.length, 0);
});

test('Üzerinde çalışılmış pafta, modelde U ile içindekilerle birlikte yok olmaz', () => {
  const c = pafta('L', '15,15', '30,15', '', 'MODEL', 'U');
  assert.equal(c.doc.layouts.length, 1); assert.match(c.msg, /-LAYOUT Sil/); assert.equal(c.doc.undoStack.length, 2);
  c.go('LO', 'D', 'Kat planı'); assert.equal(c.doc.layouts.length, 0);
  c.go('U'); assert.equal(c.doc.paperDoc(c.doc.layouts[0]).order.length, 1);
});

test('-LAYOUT geri alınırken başka yoldan eklenen pafta kalır', () => {
  const c = pafta('MODEL'), baska = { name: 'Elle', tab: 9, min: { x: 0, y: 0 }, max: { x: 1, y: 1 }, entities: [], viewports: [] };
  c.doc.layouts.push(baska); c.go('U');
  assert.deepEqual(c.doc.layouts.map((l) => l.name), ['Elle']);
  c.go('REDO'); assert.deepEqual(c.doc.layouts.map((l) => l.name).sort(), ['Elle', 'Kat planı']);
});

test('Etkin pencere dışarıdan değişirse model görünümü uyar; pencere kalkarsa paftaya dönülür', () => {
  const c = pafta('MS'), vp = c.vp(), adopt = () => adoptMspace(getHost());
  vp.viewHeight = 5540; adopt();
  near(c.app.renderer.view.s, (vp.height / 5540) * c.act().P.s);
  c.go('PS'); near(vp.viewHeight, 5540);
  c.go('MS'); c.doc.layouts[0].viewports.length = 0; adopt();
  assert.equal(c.app.mspace, null); assert.equal(c.app.inLayout, true);
});

test('-LAYOUT Kopyala: sayfa ayarı kopyayla gelir, geri alınınca kalkar', () => {
  const c = pafta('MODEL'); setCurrentPageSetup(c.doc, 'Kat planı', { scale: 2 });
  c.go('LO', 'C', 'Kat planı', 'B'); assert.ok(docPageSetups(c.doc).current.B);
  c.go('MODEL', 'U'); assert.equal(docPageSetups(c.doc).current.B, undefined);
});

test('MSPACE içinde ZOOM Merkez nXP: pencere ölçeği kâğıda göredir', () => {
  const c = pafta('MS', 'Z', 'C', '1000,1000', '1/50XP');
  near(olcek(c.vp()), 50); near(c.vp().displayCenter.x, 1000); near(c.vp().displayCenter.y, 1000);
  c.go('Z', 'C', '1000,1000', '2X'); near(olcek(c.vp()), 25);
});

test('Çalışılmış paftanın adımı altındaki geri alma adımlarını kilitlemez (modelde ve paftada)', () => {
  const c = cizim().go('L', '0,0', '9,9', '', 'LO', 'N', 'L1', 'LO', 'S', 'L1', 'L', '1,1', '2,2', '', 'LO', 'N', 'L2', 'LO', 'S', 'L2', 'L', '1,1', '2,2', '', 'LO', 'S', 'L1', 'U');
  const p1 = c.doc.paperDoc(c.doc.layouts[0]);
  assert.match(c.msg, /yeniden U/); assert.equal(p1.order.length, 1);
  c.go('U'); assert.equal(p1.order.length, 0); assert.equal(c.doc.layouts.length, 2);
  c.go('REDO', 'MODEL', 'U'); assert.match(c.msg, /yeniden U/); assert.equal(c.all().length, 1);
  c.go('U'); assert.equal(c.all().length, 0); assert.equal(c.doc.layouts.length, 2);
  assert.equal(c.doc.paperDoc(c.doc.layouts[1]).order.length, 1);
  c.go('REDO'); assert.equal(c.all().length, 1);
});

test('UNDO grubundaki çalışılmış pafta da korunur; grubun öteki işleri geri alınır, yinelenir', () => {
  const c = cizim().go('UNDO', 'BE', 'L', '0,0', '1,1', '', 'LO', 'N', 'A', 'UNDO', 'E', 'LO', 'S', 'A', 'L', '1,1', '2,2', '', 'MODEL', 'U');
  assert.match(c.msg, /yeniden U/); assert.deepEqual([c.doc.layouts.length, c.all().length], [1, 1]);
  c.go('U'); assert.deepEqual([c.doc.layouts.length, c.all().length], [1, 0]);
  c.go('REDO'); assert.deepEqual([c.doc.layouts.length, c.all().length], [1, 1]);
  assert.equal(c.doc.paperDoc(c.doc.layouts[0]).order.length, 1);
});

test('Ayrı geri alma yığınları aynı adlı iki pafta üretmez', () => {
  const ad = (c) => c.doc.layouts.map((l) => l.name).sort();
  assert.deepEqual(ad(cizim().go('LO', 'N', 'A', 'LO', 'N', 'X', 'LO', 'D', 'X', 'LO', 'S', 'A', 'LO', 'N', 'X', 'MODEL', 'U')), ['A', 'X', 'X (2)']);
  assert.deepEqual(ad(cizim().go('LO', 'N', 'A', 'LO', 'N', 'X', 'LO', 'S', 'A', 'LO', 'R', 'X', 'Y', 'MODEL', 'LO', 'N', 'X', 'LO', 'S', 'A', 'U')), ['A', 'X', 'X (2)']);
});

test('Silinen paftanın sayfa ayarı aynı adlı yeni paftaya geçmez; silme geri alınınca geri gelir', () => {
  const c = pafta('MODEL'), cur = () => docPageSetups(c.doc).current; setCurrentPageSetup(c.doc, 'Kat planı', { scale: 2 });
  const once = structuredClone(cur()['Kat planı']); assert.ok(once);
  c.go('LO', 'D', 'Kat planı', 'LO', 'N', 'Kat planı'); assert.equal(cur()['Kat planı'], undefined);
  c.go('MODEL', 'U', 'U'); assert.deepEqual(cur()['Kat planı'], once);
  c.go('LO', 'R', 'Kat planı', 'KAT PLANI'); assert.deepEqual(cur(), { 'KAT PLANI': once });
  c.go('U'); assert.deepEqual(cur(), { 'Kat planı': once });
});

test('Dosyadan kilitli gelen pencere (DXF 90 bayrağı) MSPACE içinde ölçeğini korur', () => {
  const c = pafta(), vp = c.vp(); vp.statusBitFlags = 32864 | 16384; assert.equal(vp.locked, undefined);
  c.go('MS', 'Z', '2X', 'PS'); near(olcek(c.vp()), 20); near(c.vp().displayCenter.x, 3000);
  c.go('MV', 'L', 'OFF', 'ALL', '', 'MS', 'Z', '2X', 'PS'); near(olcek(c.vp()), 10); // kullanıcı açtıysa bayrak geçersizdir
});

test('ZOOM Önceki: her pencerenin kendi geçmişi; kâğıt yakınlaştırması araya girse de ölçek döner', () => {
  const c = pafta('MV', '20,20', '120,100'), V = (i) => { c.app.renderer.paperView(); return c.doc.layouts[0].viewports[i]; }, n = olcek(V(1)), gir = (i) => enterMspace(getHost(), V(i));
  gir(0); c.go('Z', '2X', 'PS'); near(olcek(V(0)), 10);
  gir(1); assert.equal(c.app.mspace, V(1));
  c.go('Z', 'P', 'PS'); near(olcek(V(1)), n);
  c.go('Z', '3X', 'MS'); assert.equal(c.app.mspace, V(1));
  c.go('PS'); gir(0); assert.equal(c.app.mspace, V(0));
  c.go('Z', 'P', 'PS'); near(olcek(V(0)), 20); near(V(0).displayCenter.x, 3000);
});

test('Başka sekmede silinmiş pafta, oluşturma adımı geri alınıp yinelenince geri gelmez', () => {
  const c = cizim().go('LO', 'N', 'A', 'LO', 'S', 'A', 'LO', 'N', 'B', 'MODEL', 'LO', 'D', 'B', 'LO', 'S', 'A', 'U', 'REDO');
  assert.deepEqual(c.doc.layouts.map((l) => l.name), ['A']);
});
