// DXF / DWG pano projesi deposu dolunca sessiz kayıp olmaz
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, sleep } from './_sekme-world.js';
import { PROJECTS_KEY } from '../src/tabs/projects.js';

test('pano projesi deposu dolunca: eski kayıtlar durur, çizim kaydedilmemiş olur, bir kez uyarılır; .vcad kaydından sonra susar', async () => {
  const w = world(); await w.open('A.dwg', 'C:/A.dwg', 1); await sleep(5);
  w.setProject({ list: [{ name: 'PANO-A' }], cur: 0 }); await w.tabs.tick(); assert.equal(w.doc.dirty, false);
  const once = w.store.getItem(PROJECTS_KEY);
  w.store.setItem = () => { throw new Error('quota'); };
  await w.open('B.dwg', 'C:/B.dwg', 1); await sleep(5); await w.tabs.tick();
  assert.equal(w.doc.dirty, false, 'pano verisi yokken uyarı yok'); assert.equal(w.said.includes('projfull'), false);
  w.setProject({ list: [{ name: 'PANO-B' }], cur: 0 }); await w.tabs.tick(); await w.tabs.tick();
  assert.equal(w.doc.dirty, true); assert.equal(w.said.filter((k) => k === 'projfull').length, 1);
  assert.equal(w.store.getItem(PROJECTS_KEY), once, 'A kaydı silinmez');
  w.doc.dirty = false; w.tabs.saved({}); assert.equal(w.doc.dirty, true, 'DXF kaydı projeyi taşımaz');
  w.doc.dirty = false; w.tabs.saved({ native: true }); await w.tabs.tick(); assert.equal(w.doc.dirty, false);
});

test('depo doluyken kapanışta "Kaydet" DXF yazarsa çizim kapanmaz ve neden her seferinde söylenir; .vcad kaydından sonra pano seçmek yeni değişiklik değildir', async () => {
  const w = world({ ask: async () => 'save' }); await sleep(5); await w.open('B.dxf', 'C:/B.dxf', 1); await sleep(5);
  w.store.setItem = () => { throw new Error('quota'); };
  w.setProject({ list: [{ name: 'B1' }, { name: 'B2' }], cur: 0 }); await w.tabs.tick();
  const say = () => w.said.filter((k) => k === 'projfull').length;
  assert.equal(say(), 1);
  assert.equal(await w.tabs.closeActive(), false); assert.equal(say(), 2);
  assert.equal(await w.tabs.confirmQuit(), false); assert.equal(say(), 3);
  await w.tabs.tick(); assert.equal(say(), 3, 'bekleyen denetim yinelemez');
  w.doc.dirty = false; w.tabs.saved({ native: true }); assert.equal(w.doc.dirty, false);
  w.setProject({ list: [{ name: 'B1' }, { name: 'B2' }], cur: 1 }); await w.tabs.tick(); assert.equal(w.doc.dirty, false);
  w.setProject({ list: [{ name: 'B1' }, { name: 'B2', L: 5 }], cur: 1 }); await w.tabs.tick(); assert.equal(w.doc.dirty, true);
});
