// GPT tam denetim 18, bulgu 17: antette yazmayan pencere ölçeği. 5000 / 100 = 1:50, 10000 / 100 = 1:100, 2000 / 100 = 1:20.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { frameEntities } from '../src/titleblock.js';
import { runPrecheck } from '../src/precheck.js';

const VP = (viewHeight, o = {}) => ({ viewportCenter: { x: 200, y: 150, z: 0 }, width: 200, height: 100, viewHeight, displayCenter: { x: 0, y: 0 }, ...o });
function bulgu(OLCEK, vps, edit) {
  const d = new CadDocument(); d.units = 4; d.addLayer('E-LINYE', '#ff5050');
  d.addEntities('t', [{ type: 'LINE', layer: 'E-LINYE', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1000, y: 0, z: 0 } }]);
  d.layouts.push({ name: 'P1', entities: frameEntities(d, 420, 297, { PROJE: 'x', PAFTA_NO: '1', OLCEK }), viewports: vps });
  edit?.(d);
  return runPrecheck({ doc: d, project: { list: [], meta: {} }, profile: 'edas' }).items.filter((f) => f.code === 'PRE.SCALE').map((f) => f.message);
}

test('1:50 yazan antette 1:100 penceresi bildirilir', () => {
  const m = bulgu('1:50', [VP(5000), VP(10000)]);
  assert.equal(m.length, 1); assert.match(m[0], /antette ölçek 1:50, pencere 1\/50, 1\/100/);
  assert.equal(bulgu('1:50, 1:100', [VP(5000), VP(10000)]).length, 0);
  assert.equal(bulgu('1/100, 1/50', [VP(5000), VP(10000), VP(5000)]).length, 0);
  assert.equal(bulgu('1:50, 1:100', [VP(5000), VP(10000), VP(2000)]).length, 1);
});

test('kapalı ve geçersiz pencere sayılmaz', () => {
  for (const o of [{ off: true }, { statusBitFlags: 0x20000 }, { width: 0 }]) assert.equal(bulgu('1:50', [VP(5000), VP(10000, o)]).length, 0, JSON.stringify(o));
});

test('serbest söz: ayrıntı pencereleri için yanlış alarm yok, yazılan ölçek yine aranır', () => {
  const v = [VP(5000), VP(2000)];
  for (const s of ['Belirtildiği gibi', 'ÖLÇEKSİZ', '1:50, diğerleri belirtilen ölçekte', '1/50 (DETAYLAR GÖSTERİLDİĞİ GİBİ)', '1:50, AS NOTED', '1:50 / NTS', '1:50 - VARIES']) assert.equal(bulgu(s, v).length, 0, s);
  assert.equal(bulgu('1:75, as noted', v).length, 1);
  assert.equal(bulgu('ÖLÇEK 1:50', v).length, 1);
});
