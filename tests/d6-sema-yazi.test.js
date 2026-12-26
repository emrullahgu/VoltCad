// SEMAURET sayfalarında yazılar üst üste gelmez: DT, uç no, çapraz referans, kontak görüntüsü, devre başlığı. Eski sayfa yerinde kalır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { planGeneration, applyGeneration, circuitsFromPanels, wrapWidth, colWidth, scanGenerated } from '../src/schemgen.js';
import { planCrossref, changeCount } from '../src/crossref.js';
import { buildSample } from '../src/samples/index.js';
import { textWidth } from '../src/geometry.js';
import { schemConsistency, schemForPanel } from '../src/cabinet/schemdev.js';

const circuitDrift = (md, pn) => schemConsistency({ md, pn, schem: schemForPanel(md, pn, [pn]) }).filter((x) => x.code === 'PANO.SEMAESKI').map((x) => x.message);

// Arial ilerleme genişlikleri (1/1000 em); büyük harf yüksekliği 0,716 em (src/geometry.js CAP)
const W = {};
for (const [w, s] of [[278, ' !,./:;I[]\\ftİı·'], [222, 'ijl'], [333, '-()r'], [556, '0123456789?_Labdeghnopquğö'], [500, 'Jckscvxyzçş'], [584, '+=<>~×−'], [611, 'FTZ'], [667, 'ABEKPSVXYŞ'], [722, 'CDHNRUÇÜw'], [778, 'GOQĞÖ'], [833, 'Mm'], [944, 'W'], [1000, '—…Δ']]) for (const c of s) W[c] = w;
const arial = (s, h) => [...s].reduce((a, c) => a + (W[c] || 600), 0) / 716 * h;
function textBoxes(pd) {
  const out = [];
  const add = (e, s) => {
    if (!s || (e.type === 'ATTRIB' && e.flags & 1)) return;
    const w = arial(s, e.textHeight), h = e.textHeight, p = e.halign || e.valign ? e.endPoint : e.startPoint;
    const x = p.x - (e.halign === 2 ? w : e.halign === 1 ? w / 2 : 0), y = p.y - (e.valign === 2 ? h / 2 : e.valign === 3 ? h : 0);
    out.push([x, y, x + w, y + h, s]);
  };
  for (const id of pd.order) { const e = pd.items.get(id).e; if (e.type === 'TEXT') add(e, e.text); for (const a of e.attribs || []) add(a, typeof a.text === 'object' ? a.text.text : a.text); }
  return out;
}
const clashes = (B) => B.flatMap((a, i) => B.slice(i + 1).filter((b) => Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 0.05 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 0.05).map((b) => `${a[4]} × ${b[4]}`));
const gen = (list) => { const md = new CadDocument(); applyGeneration(md, planGeneration(md, { circuits: circuitsFromPanels(list) })); return md; };
const C = (no, desc, kind, P, o = {}) => ({ no, desc, kind, P, In: 16, cable: 'NYY 4x4', phase: '3F', ...o });
const MCC = [{ name: 'MCC-1', circuits: [
  C('1', 'Hidrofor pompası, bodrum kat', 'motor', 3), C('2', 'Kazan dairesi sirkülasyon pompası', 'motor', 15), C('3', 'Havalandırma santrali vantilatörü', 'motor', 11, { vfd: true }),
  C('4', 'Mutfak asansörü', 'diger', 4, { rcd: true }), C('5', 'Fırın', 'diger', 4, { rcd: true, catalogId: 'x', rcdCatalogId: 'x' }),
  C('6', 'Priz grubu, uzun açıklama: salon, mutfak, balkon, koridor ve antre prizleri', 'priz', 2, { phase: 'L2', rcd: true })] }];

test('örnek projelerin ve bütün yol verme türlerinin sayfalarında çakışan yazı yok', async () => {
  const sets = [['mcc', MCC]];
  for (const id of ['konut', 'pano']) { const { native } = await buildSample(id, {}); sets.push([id, native.panels.list || native.panels]); }
  for (const [ad, list] of sets) {
    const md = gen(list);
    assert.ok(md.layouts.length);
    for (const L of md.layouts) assert.deepEqual(clashes(textBoxes(L._doc)), [], `${ad} ${L.name}`);
  }
});

test('uzun başlık sütununa satır satır yazılır, sözcük kaybolmaz; güncellik denetimi bölünmüş başlığı tanır', () => {
  const s = 'MCC-1 / 6 Priz grubu, uzun açıklama';
  const L = wrapWidth(s, 3, 40);
  assert.ok(L.length > 1); assert.equal(L.join(' '), s); assert.ok(L.every((x) => textWidth(x, 3) <= 40));
  assert.equal(wrapWidth('A'.repeat(60), 3, 40).join(''), 'A'.repeat(60));
  const md = gen(MCC);
  const mine = md.layouts.flatMap((X) => [...X._doc.items.values()].map((it) => it.e)).filter((e) => e.type === 'TEXT' && String(e._sg).endsWith(':MCC-1/6')).map((e) => e.text);
  assert.match(mine.join(' '), /MCC-1 \/ 6 Priz grubu, uzun açıklama: salon, mutfak, balkon, koridor ve antre prizleri Besleme/);
  assert.deepEqual(circuitDrift(md, MCC[0]), []);
  md.vcSchemgen = undefined; // DXF'ten açılmış: üretim kaydı yok, yazıya bakılır
  assert.deepEqual(circuitDrift(md, MCC[0]), []);
  assert.equal(circuitDrift(md, { ...MCC[0], circuits: [...MCC[0].circuits.slice(0, 5), C('6', 'Priz grubu', 'priz', 2, { phase: 'L2', rcd: true })] }).length, 1);
  assert.ok(colWidth() > 40);
});

test('eski düzende üretilmiş sayfa çapraz referans yenilemesinde kendiliğinden kımıldamaz', () => {
  const md = gen(MCC);
  // rc.6 düzeni: görüntü genişliği 1,1 × 10 mm (adres sütunu 2,5 mm solda, üst çizgi kısa)
  for (const L of md.layouts) for (const it of L._doc.items.values()) {
    const e = it.e;
    if (!e._cref) continue;
    if (e.type === 'TEXT' && e.halign === 2) for (const k of ['startPoint', 'endPoint']) e[k].x -= 2.5;
    if (e.type === 'LINE' && Math.abs(e.endPoint.x - e.startPoint.x - 13.5) < 1e-6) e.endPoint.x -= 2.5;
  }
  assert.equal(changeCount(planCrossref(md).per), 0);
  assert.ok(scanGenerated(md).length);
});
