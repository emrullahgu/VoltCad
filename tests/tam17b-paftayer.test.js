// Dış inceleme bulgusu 11: tek hat paftasında değer, ait olduğu devreyle birlikte karşılaştırılır; doğru pafta "eski" sayılmaz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { dxfRoundtrip } from './_senaryo-denetim.js';
import { setHost, getHost } from '../src/ext-api.js';
import { newPanel } from '../src/panel.js';
import { setOutLang, getOutLang } from '../src/i18n.js';
import { generateViews, stalePages } from '../src/ext/agtasarim.js';

const dev = (no, P, L, kind = 'diger') => ({ no, desc: 'Üretim', kind, phase: '3F', P, cos: 0.9, L, cable: 'NYY 4x240', n: 1, S: 240, curve: 'C', In: 0, rcd: false });
const pano = (name, circuits, o = {}) => ({ ...newPanel(), name, ks: 1, Icn: 100, feeder: { cable: '4x240', n: 1, L: 10, S: 240, Spe: 240, mat: 'Cu' }, circuits, ...o });
function ortam(list, unitMm = 1) {
  list ??= [pano('ADP', [dev('1', 30, 20), dev('2', 12, 45), dev('3', 5, 60, 'motor')], { supply: 'trafo' })];
  const c = cizim(), P = { cur: 0, ext: {}, source: { SkQ: 500, Sr: 1600, uk: 6, Pk: 14, Ur: 400, c: 1.1 }, list };
  setHost({ ...getHost(), modelDoc: c.doc, doc: c.doc, project: () => P, saveProject() {}, unitMm: () => unitMm });
  assert.equal(generateViews({ views: ['device', 'sc'], all: true }, { apply: true }).ok, true);
  assert.deepEqual(stalePages(), []);
  return { c, P, C: P.list[0].circuits, E: () => [...c.doc.items.values()].map((i) => i.e).filter((e) => e._vcnet) };
}
const takas = (a, b, ...k) => { for (const x of k) [a[x], b[x]] = [b[x], a[x]]; };
/** Bütün paftaya benzerlik dönüşümü: açı, ölçek, öteleme */
const donustur = (E, r, s, dx, dy) => {
  const T = (p) => { const { x, y } = p; p.x = dx + s * (x * Math.cos(r) - y * Math.sin(r)); p.y = dy + s * (x * Math.sin(r) + y * Math.cos(r)); };
  for (const e of E) { for (const p of new Set([e.startPoint, e.endPoint, e.center, ...(e.vertices || [])])) if (p) T(p); if (e.type === 'TEXT') { e.rotation = (e.rotation || 0) + r; e.textHeight *= s; } if (e.radius) e.radius *= s; }
};

test('iki devrenin değerleri yer değiştirince pafta eskidir; geri alınınca değildir', () => {
  const { C } = ortam();
  for (const [ad, i, j, k] of [['kablo boyu', 0, 1, ['L']], ['güç', 0, 1, ['P']], ['güç ve tür (motor)', 1, 2, ['P', 'kind']]]) {
    takas(C[i], C[j], ...k); assert.equal(stalePages().length, 1, ad); takas(C[i], C[j], ...k); assert.deepEqual(stalePages(), [], `${ad} geri`);
  }
});
test('iki panonun aynı numaralı devreleri: takas bulunur', () => {
  const { P } = ortam([pano('ADP', [dev('1', 30, 20)], { supply: 'trafo' }), pano('BDP', [dev('1', 12, 45)], { parent: 'ADP' }), pano('CDP', [dev('1', 7, 80)], { parent: 'ADP' })]);
  takas(P.list[1].circuits[0], P.list[2].circuits[0], 'L'); assert.equal(stalePages().length, 1);
});
test('doğru pafta eski sayılmaz: devre sırası, taşıma, döndürme, ölçek, kaydırılmış yazı, çıktı dili, DXF', async () => {
  for (const mm of [1, 1000]) { const O = ortam(undefined, mm), b = await dxfRoundtrip(O.c.doc); assert.deepEqual(stalePages(b), [], `DXF, birim ${mm} mm`); takas(O.C[0], O.C[1], 'L'); assert.equal(stalePages(b).length, 1); }
  const { C, E } = ortam();
  C.reverse(); assert.deepEqual(stalePages(), [], 'cetvel sırası'); C.reverse();
  donustur(E(), Math.PI / 2, 0.001, 5000, -700); assert.deepEqual(stalePages(), [], 'dönüşüm');
  takas(C[0], C[1], 'L'); assert.equal(stalePages().length, 1, 'dönüşmüş paftada takas'); takas(C[0], C[1], 'L');
  const dil = getOutLang(); try { setOutLang('en'); assert.deepEqual(stalePages(), [], 'çıktı dili'); } finally { setOutLang(dil); }
  const y = E().find((e) => e.type === 'TEXT' && /45 m$/.test(e.text)); for (const p of new Set([y.startPoint, y.endPoint])) { p.x += 0.009; p.y += 0.004; }
  assert.deepEqual(stalePages(), [], 'elle kaydırılmış yazı');
});
