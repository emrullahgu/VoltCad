// .vcad: pano listesi dışındaki proje ayarları (kaynak/trafo, rapor kapağı, ek hesaplar) değişince de çizim kaydedilmemiş sayılır
import test from 'node:test';
import assert from 'node:assert/strict';
import { world, sleep } from './_sekme-world.js';

const ac = async (p) => { const w = world(); await w.open('A.vcad', 'C:/A.vcad'); w.setProject({ list: [{ name: 'P1' }], cur: 0, ...p }); w.tabs.active.projSig = null; await w.open('B.vcad', 'C:/B.vcad'); await sleep(2); w.setProject({ list: [{ name: 'P1' }], cur: 0, ...p }); w.tabs.saved(); w.doc.dirty = false; return w; };

const DOLU = { source: { Sr: 630, uk: 4, Ur: 400, c: 1.1 } };
for (const [ad, degis, once = {}] of [
  ['trafo gücü', (p) => { p.source = { SkQ: '', Sr: 630, uk: '', Pk: '', Ur: 400, c: 1.1 }; }],
  ['trafo gücü değişti', (p) => { p.source.Sr = 1000; }, DOLU],
  ['kaynak alanı silindi', (p) => { p.source.Sr = ''; }, DOLU],
  ['yalnız gerilim katsayısı', (p) => { p.source = { Ur: 400, c: 1.05 }; }],
  ['rapor kapağı', (p) => { p.meta = { proje: 'Daire' }; }],
  ['ek hesap ayarı', (p) => { p.ext = { losses: { price: 3 } }; }],
  ['ek hesapta açıkça yazılan 0', (p) => { p.ext = { losses: { price: 0 } }; }],
]) test(`Proje değişikliği kaydedilmemiş sayılır: ${ad}`, async () => {
  const w = await ac(structuredClone(once));
  w.tabs.projectChanged(); assert.equal(w.doc.dirty, false, 'değişiklik yokken temiz');
  degis(w.project); w.tabs.projectChanged();
  assert.equal(w.doc.dirty, true);
  w.doc.dirty = false; w.tabs.saved({ native: true }); w.tabs.projectChanged();
  assert.equal(w.doc.dirty, false, 'kaydedilince temiz');
});

test('Pencere açmak ya da pano sekmesi değiştirmek kaydedilmemiş saymaz', async () => {
  const w = await ac({});
  w.project.source = { SkQ: '', Sr: '', uk: '', Pk: '', Ur: 400, c: 1.1 }; w.project.meta = {}; w.project.ext = { boq: { rows: [], note: '' } }; w.project.cur = 1;
  w.tabs.projectChanged(); assert.equal(w.doc.dirty, false);
});
