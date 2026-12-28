// rc.8 deneme: 'Hayır, kaydetme' DXF / DWG'nin bu bilgisayarda saklanan proje bilgisini ve pano verisini de son kayda (kayıt yoksa açılışa) döndürür.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { world, sleep } from './_sekme-world.js';
import { readProjects, revertProjects } from '../src/tabs/projects.js';

let w, answer;
const P = (n) => ({ list: [{ name: n }], cur: 0 });
const nameOf = (k) => readProjects(w.store).map[k]?.p?.list?.[0]?.name;
const A = 'c:/a.dxf', B = 'c:/b.dxf', S = 'c:/salt.dxf';
async function type(n) { w.setProject(P(n)); w.tabs.projectChanged(); w.tabs.keepProject(); w.doc.dirty = true; }
const open = async (p) => { await w.open(p.split('/').pop(), p); await sleep(5); };
beforeEach(() => { answer = 'discard'; w = world({ ask: () => answer }); });

test('ilk kez açılan DXF: yazılan pano, "Hayır" denince saklanmaz; yeniden açılışta gelmez', async () => {
  await open(A); await type('X');
  assert.equal(nameOf(A), 'X', 'çökmeye karşı yazılırken saklanır');
  assert.equal(await w.tabs.closeActive(), true);
  assert.equal(nameOf(A), undefined);
  w.tabs.keepProject(); await open(A);
  assert.equal(w.project.list[0].name, 'P0');
});
test('önceki kaydın verisi durur: açılıştaki hâle döner', async () => {
  await open(A); await type('ESKI'); w.tabs.saved(); w.doc.dirty = false;
  await w.tabs.closeActive(); assert.equal(nameOf(A), 'ESKI');
  await open(A); assert.equal(w.project.list[0].name, 'ESKI');
  await type('YENI'); await w.tabs.closeActive();
  assert.equal(nameOf(A), 'ESKI');
});
test('arada kaydedildiyse son kayda döner', async () => {
  await open(A); await type('KAYITLI'); w.doc.dirty = false; w.tabs.saved();
  await type('SONRA'); await w.tabs.closeActive();
  assert.equal(nameOf(A), 'KAYITLI');
});
test('farklı kaydet: yeni dosya son kayda döner, ilk dosyanın verisine dokunulmaz', async () => {
  await open(A); await type('X');
  w.app.filePath = w.app.savePath = 'C:/b.dxf'; w.app.fileName = 'b.dxf'; w.doc.dirty = false; w.tabs.saved();
  await type('Y'); await w.tabs.closeActive();
  assert.equal(nameOf(B), 'X'); assert.equal(nameOf(A), 'X');
});
test('salt okunur dosya: kayıt başarısızsa açılıştaki hâl', async () => {
  await open(S); await type('X'); await w.tabs.closeActive();
  assert.equal(nameOf(S), undefined);
});
test('öbür sekmenin dosyasına dokunulmaz; arka plandaki sekme de kapatılırken döner', async () => {
  await open(A); await type('AX'); const a = w.tabs.active;
  await open(B); await type('BX');
  await w.tabs.closeTab(a);
  assert.equal(nameOf(A), undefined); assert.equal(nameOf(B), 'BX');
});
test('soru sorulmadan kapanan (yalnız pano değişen) çizimin verisi saklı kalır', async () => {
  await open(A); await type('X'); w.doc.dirty = false;
  await w.tabs.closeActive(); assert.equal(nameOf(A), 'X');
});
test('vazgeç: hiçbir şey dönmez', async () => {
  await open(A); await type('X'); answer = null;
  assert.equal(await w.tabs.closeActive(), false); assert.equal(nameOf(A), 'X');
});
test('programı kapatma: "Hayır" denen her çizim döner, son proje kaydı da; pencere kapanmazsa veri geri gelir', async () => {
  w = world({ ask: () => answer, over: { dropMs: 30 } });
  await open(A); await type('AX'); await open(B); await type('BX');
  w.store.setItem('voltcad.panels', JSON.stringify(P('BX')));
  assert.equal(await w.tabs.confirmQuit(), true);
  w.tabs.keepProject(); // pagehide
  assert.equal(nameOf(A), undefined); assert.equal(nameOf(B), undefined);
  assert.equal(JSON.parse(w.store.getItem('voltcad.panels')).list[0].name, 'P0', 'başlangıç ekranı ve ilk açılış');
  w.tabs.projectChanged(); // pencere kapanmadı, kullanıcı sürdürüyor
  await sleep(60);
  assert.equal(nameOf(A), 'AX'); assert.equal(nameOf(B), 'BX');
});
test('işletim sistemi penceresi "Kaydetmeden çık" da döndürür', async () => {
  await open(A); await type('X');
  assert.equal(await w.tabs.discardActive(), true); w.tabs.keepProject();
  assert.equal(nameOf(A), undefined);
});
test('diskten yeniden yükleme (REVERT) ekrandaki projeyi de döndürür', async () => {
  await open(A); await type('X'); w.doc.dirty = true;
  w.tabs.expectReload('C:/a.dxf'); await w.open('a.dxf', 'C:/a.dxf'); await sleep(5);
  assert.equal(w.project.list[0].name, 'P0'); assert.equal(nameOf(A), undefined);
});
test('kapanma / uyku: kurtarma kaydı veriyi taşır; kurtarma silinirse yalnız o dosyanın verisi ve arada değişmediyse döner', async () => {
  await open(A); await type('X'); await w.tabs.writeRec(w.tabs.active);
  const r = [...w.idb.m.values()][0];
  assert.match(r.vcad, /"X"/); assert.equal(nameOf(A), 'X');
  await open(B); await type('BX');
  revertProjects(w.store, r.base); assert.equal(nameOf(A), undefined); assert.equal(nameOf(B), 'BX');
  await w.tabs.switchTo(w.tabs.tabs[0]); await type('BASKA PENCERE');
  revertProjects(w.store, r.base); assert.equal(nameOf(A), 'BASKA PENCERE');
});
test('kurtarılan kopya "Hayır" denip kapatılınca özgün dosyanın verisi de döner; kaydedilince durur', async () => {
  for (const save of [false, true]) {
    w = world({ ask: () => answer }); await open(A); await type('X'); await w.tabs.writeRec(w.tabs.active); const r = [...w.idb.m.values()][0];
    const eski = w.store.m; w = world({ ask: () => answer }); for (const [k, v] of eski) w.store.setItem(k, v); // program yeniden açıldı
    await w.open('a (kurtarılan).vcad', null); await sleep(5); w.doc.dirty = true; w.tabs.active.from = r.base; // src/ext/filetabs.js recoverAll
    assert.equal(w.tabs.projectEdited(), true);
    if (save) { w.doc.dirty = false; w.tabs.saved({ native: true }); w.doc.dirty = true; }
    await w.tabs.closeActive(); assert.equal(nameOf(A), save ? 'X' : undefined);
  }
});
