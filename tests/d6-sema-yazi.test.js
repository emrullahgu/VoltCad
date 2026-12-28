// SEMAURET sayfalarında yazılar üst üste gelmez: DT, uç no, çapraz referans, kontak görüntüsü, devre başlığı. Eski sayfa yerinde kalır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { planGeneration, applyGeneration, circuitsFromPanels, wrapWidth, colWidth, scanGenerated, PAGE } from '../src/schemgen.js';
import { planCrossref, changeCount, imageEntities, imageRows, settingsOf } from '../src/crossref.js';
import { projectModel } from '../src/devices.js';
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
const gen = (list, opt = {}) => { const md = new CadDocument(); applyGeneration(md, planGeneration(md, { circuits: circuitsFromPanels(list) }, opt)); return md; };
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

test('kontak görüntüsü açtırma elemanının kutusuna, tellere ve sayfa çerçevesine değmez (üç haneli sayfada da)', () => {
  const cut = (a, b) => Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > -0.1 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > -0.1;
  const F = [PAGE.rect[0] + PAGE.band, PAGE.rect[1] + PAGE.band, PAGE.rect[2] - PAGE.band, PAGE.rect[3] - PAGE.band];
  const list = [...MCC, { name: 'MCC-2', circuits: ['L1', '3F'].flatMap((phase, i) => [C(`${i}1`, 'a', 'priz', 2, { phase }), C(`${i}2`, 'b', 'priz', 2, { phase, rcd: true }), C(`${i}3`, 'c', 'priz', 2, { phase, rcd: true, catalogId: 'x', rcdCatalogId: 'x' })]) }];
  for (const startPage of [1, 101]) for (const L of gen(list, { settings: { startPage } }).layouts) {
    const E = [...L._doc.items.values()].map((it) => it.e), other = [], img = [];
    const seg = (a, b) => [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)];
    for (const e of E) {
      if (e._cref) { if (e.type === 'LINE') img.push([...seg(e.startPoint, e.endPoint), 'çizgi']); else if (e.type === 'TEXT') { const w = arial(e.text, e.textHeight), x = e.startPoint.x - (e.halign === 2 ? w : 0); img.push([x, e.startPoint.y - e.textHeight / 2, x + w, e.startPoint.y + e.textHeight / 2, e.text]); } }
      else if (e.type === 'LINE' && e.layer === 'E-KUMANDA') other.push([...seg(e.startPoint, e.endPoint), 'tel']);
      else if (e.type === 'LWPOLYLINE' && e.layer === 'E-KUMANDA') e.vertices.slice(1).forEach((v, i) => other.push([...seg(e.vertices[i], v), 'tel']));
      else if (e.type === 'INSERT' && /_TETIK$/.test(e.name)) other.push([e.insertionPoint.x - 2.5, e.insertionPoint.y - 3, e.insertionPoint.x + 2.5, e.insertionPoint.y + 3, e.name]);
    }
    assert.ok(img.length);
    for (const a of img) {
      for (const b of other) assert.ok(!cut(a, b), `${L.name}: ${a} × ${b}`);
      assert.ok(a[0] > F[0] && a[1] > F[1] && a[2] < F[2] && a[3] < F[3], `${L.name}: ${a} çerçevede`);
    }
  }
});

test('yazılar tellere ve sayfa çerçevesine değmez: kutup ve klemens etiketi, sürücü etiketi, sayfa ucundaki başvuru', () => {
  for (const startPage of [1, 101]) for (const L of gen(MCC, { settings: { startPage } }).layouts) {
    const E = [...L._doc.items.values()].map((it) => it.e), B = textBoxes(L._doc), hit = [];
    for (const e of E) {
      const V = e.type === 'LINE' ? [e.startPoint, e.endPoint] : e.type === 'LWPOLYLINE' ? [...e.vertices, ...(e.flag & 1 ? [e.vertices[0]] : [])] : [];
      V.slice(1).forEach((b, i) => { const a = V[i]; for (const t of B) if (Math.max(a.x, b.x) > t[0] + 0.05 && Math.min(a.x, b.x) < t[2] - 0.05 && Math.max(a.y, b.y) > t[1] + 0.05 && Math.min(a.y, b.y) < t[3] - 0.05) hit.push(`${t[4]} @${t[0].toFixed(1)},${t[1].toFixed(1)}`); });
    }
    assert.deepEqual(hit, [], L.name);
    assert.ok(!B.some((t) => /·\s*$/.test(t[4])), 'açıkta ayraç yok');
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
  const model = projectModel(md, md.vcRefdes), opt = settingsOf(md);
  // rc.6: genişlik 1,1 × 10 mm; ilk rc.7 denemeleri: 1,35 × 10 mm. İkisinde de açtırma elemanının görüntüsü kutunun ortasından başlardı
  for (const oldWidth of [1.1, 1.35]) {
    for (const L of md.layouts) L._doc.commit('eski görüntü', [...L._doc.items].filter(([, it]) => it.e._cref).map(([id, it]) => ({ id, before: it.e, after: null })));
    assert.ok(changeCount(planCrossref(md).per) > 0, 'eksik görüntü yazılır');
    for (const dev of model.devices) if (dev.main && dev.contacts.length) {
      const ents = imageEntities(dev, imageRows(dev, opt), { ...opt, oldWidth });
      assert.ok(Math.abs(ents[0].endPoint.x - ents[0].startPoint.x - oldWidth * 10) < 1e-9);
      dev.main.doc.addEntities('eski görüntü', ents);
    }
    assert.equal(changeCount(planCrossref(md).per), 0);
  }
  assert.ok(scanGenerated(md).length);
});
