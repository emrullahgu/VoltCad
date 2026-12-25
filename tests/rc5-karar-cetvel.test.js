// rc5 denemesi (karar): çizilen pano cetvelinde uzun devre açıklaması Faz sütununa taşıyordu.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { newPanel, exampleCircuits, panelEntities } from '../src/panel.js';
import { textUnits } from '../src/pdftext.js';

const H = 100, DESC = ['4 LED panel armatür, 4 spot / tavan armatürü', 'Çok uzun açıklama: toplantı salonu, fuaye ve bodrum kat depo aydınlatması ile acil yönlendirme armatürleri', 'Boşluksuzçokuzunbiraçıklamametnisığmayacakkadaruzunyazılmıştır', 'Salon'];
const draw = () => {
  const pn = { ...newPanel('P1'), circuits: DESC.map((desc, i) => ({ ...exampleCircuits()[0], no: String(i + 1), desc, P: 1, L: 10 })) };
  return { pn, E: panelEntities(new CadDocument(), pn, [0, 0], H).entities };
};
const width = (e) => (textUnits(e.text) / 1000) * (e.textHeight / 0.716) * e.xScale;

test('cetvel: hiçbir yazı sütun çizgisini aşmaz; tam metin veride kalır', () => {
  const { pn, E } = draw();
  const lt = E.filter((e) => e.layer === 'E-CETVEL');
  const vx = [...new Set(lt.filter((e) => e.type === 'LINE' && e.startPoint.x === e.endPoint.x).map((e) => e.startPoint.x))].sort((a, b) => a - b);
  const hy = lt.filter((e) => e.type === 'LINE' && e.startPoint.y === e.endPoint.y).map((e) => e.startPoint.y).sort((a, b) => b - a);
  const cells = lt.filter((e) => e.type === 'TEXT' && e.startPoint.y < hy[0] && e.startPoint.y > hy.at(-1));
  assert.ok(cells.length > 50);
  for (const e of cells) { const right = vx.find((x) => x > e.startPoint.x); assert.ok(e.startPoint.x + width(e) <= right, `${e.text}: ${e.startPoint.x + width(e)} > ${right}`); assert.ok(e.xScale >= 0.5, e.text); }
  // yazılar kendi satırının içinde ve birbirinin üstüne binmez
  for (const e of cells) { const i = hy.findIndex((y) => y < e.startPoint.y); assert.ok(e.startPoint.y + e.textHeight <= hy[i - 1], e.text); }
  const col1 = cells.filter((e) => e.startPoint.x > vx[1] && e.startPoint.x < vx[2]).map((e) => e.startPoint.y).sort((a, b) => b - a);
  for (let i = 1; i < col1.length; i++) assert.ok(col1[i - 1] - col1[i] >= H * 1.2);
  const all = cells.map((e) => e.text).join(' ');
  assert.match(all, /4 LED panel armatür, 4/); assert.match(all, /armatürü/); // iki satır: metnin tümü
  assert.match(all, /…/); // iki satıra da sığmayan kısaltılır
  assert.deepEqual(pn.circuits.map((c) => c.desc), DESC);
});

test('tek hat: devre etiketi ayrılan boyu aşmaz', () => {
  const { E } = draw(), a = E.find((e) => e.type === 'TEXT' && e.rotation && e.text.startsWith('Çok uzun'));
  const b = E.find((e) => e.type === 'TEXT' && e.rotation && e.text.startsWith('4 LED'));
  assert.ok(width(a) <= 22 * H, String(width(a))); assert.match(a.text, /…$/); assert.equal(b.text, DESC[0]);
});
