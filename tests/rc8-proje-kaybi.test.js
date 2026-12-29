// rc.8 deneme: DXF / DWG'ye yazılmayanlar bu çizimde gerçekten olan verinin adıyla söylenir; yayından sonra öbür uyarıları örtmez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { projectParts } from '../src/tabs/projects.js';
import { dxfDataLoss } from '../src/docdata.js';
import { newPanel } from '../src/panel.js';
import { world, sleep } from './_sekme-world.js';

const blank = () => ({ list: [newPanel()], cur: 0 });
const P = (x) => projectParts({ ...blank(), ...x }, blank());
test('boş projede ve yalnız açılmış pencerelerde hiçbir şey sayılmaz', () => {
  assert.deepEqual(P({}), { lost: [], settings: [] });
  assert.deepEqual(P({ ext: { pvterrain: { v: 1, seq: 0, cur: null, terrains: [] }, pvlayout: { v: 1, layouts: [], cur: null, site: { lat: 39 } }, pvstrings: { v: 1, designs: [] }, catalog: { schema: 1, items: [] }, fields: { custom: {} } }, meta: { project: '' }, source: { Ur: 400, c: 1.1 } }).lost, []);
});
test('panosuz GES çizimi: arazi, yerleşim ve tasarım adıyla; pano söylenmez', () => {
  const r = P({ ext: { pvterrain: { terrains: [{ id: 1 }] }, pvlayout: { layouts: [{ id: 'a' }] }, pvstrings: { designs: [{ id: 'd' }] } } });
  assert.deepEqual(r.lost, ['arazi yüzeyleri', 'GES yerleşimleri', 'GES string tasarımları ve hesapları']);
  assert.deepEqual(dxfDataLoss({ blocks: new Map() }, [], { project: r }).lost, r.lost);
});
test('yerleşim / iklim serisi yokken girilen konum, aralık hesabı ve düzlem ayarı da sessiz kalmaz', () => {
  const L = ['öbür hesap ayarları ve sonuçları'], plane = { tilt: 30, surfAz: 180, model: 'perez', albedo: 0.2, iam: 'ashrae', horizonDiffuse: false };
  for (const ext of [{ pvlayout: { layouts: [], site: { lat: 39, lon: 32.8 } } }, { pvlayout: { layouts: [], pitchCalc: { L: 4 } } }, { pvweather: { sets: [], plane: { ...plane, tilt: 20 } } }]) assert.deepEqual(P({ ext }), { lost: [], settings: L });
  assert.deepEqual(P({ ext: { pvweather: { v: 1, sets: [], plane } } }), { lost: [], settings: [] });
});
test('pano, proje bilgisi, ilerleme, aydınlatma, tanınmayan ayar', () => {
  const p = blank(); p.list[0].name = 'PANO-X';
  assert.deepEqual(P({ ...p, meta: { project: 'AD' }, ext: { progress: { periods: [1] }, photometry: { params: { a: 1 } }, yenisi: { x: 1 } } }).lost,
    ['pano cetvelleri, devreler ve pano hesap ayarları', 'proje bilgileri (DWGPROPS)', 'ilerleme ve hakediş kayıtları', 'aydınlatma verisi', 'öbür hesap ayarları ve sonuçları']);
});
test('her proje eklentisi verisi bir bölümde ya da "öbür"dedir: hiçbiri sessiz kalmaz', () => {
  for (const k of ['pvelec', 'pvcomm', 'pvyield', 'boqcost', 'cabinet', 'reports', 'publish', 'loadflow', 'mvprot']) { const r = P({ ext: { [k]: { a: 1 } } }); assert.equal(r.lost.length + r.settings.length, 1, k); }
});
test('PUBLISH yalnız yayın listesini kaydeder: uzun not çıkmaz; ekranda ileti varken not beklenir', async () => {
  let on = true; const w = world({ over: { telling: () => on } });
  await w.open('a.dxf', 'C:/a.dxf'); await sleep(5);
  w.project.ext = { publish: { list: [{ layout: 'A' }] } }; w.tabs.projectChanged(); on = false; w.tabs.recTick();
  assert.ok(!w.said.includes('projlocal'));
  on = true; w.project.meta = { project: 'AD' }; w.tabs.projectChanged(); w.tabs.recTick(); assert.ok(!w.said.includes('projlocal'));
  on = false; w.tabs.recTick(); assert.ok(w.said.includes('projlocal'));
});
