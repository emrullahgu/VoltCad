// Topraklama ağı: ölçülen toprak özdirenci artınca pencere, rapor, MESAJLAR ve çizimdeki not aynı sonucu söyler.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { rectFrame, gridEntities, gridNoteStale } from '../src/earthgrid.js';
import { DEFAULTS, egCalc } from '../src/ext/earthgrid.js';
import { registerEarthLpPack } from '../src/rules/earthlp.js';
import { evaluate } from '../src/rules.js';
import { electricalReport } from '../src/elreport.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { newPanel } from '../src/panel.js';

registerEarthLpPack();
const L = 40, FR = rectFrame([[0, 0], [L, 0], [L, L], [0, L]].map(([x, y]) => ({ x, y })));
function ortam(x = {}) {
  const st = { ...DEFAULTS, rho: 60, Lx: L, Ly: L, D: 5, nR: 12, Lr: 3, IG: 900, UTp: 220, report: true, ...x }, doc = new CadDocument();
  doc.units = 6;
  const P = { cur: 0, ext: { earthgrid: st }, source: null, list: [{ ...newPanel(), name: 'ADP' }] };
  setHost({ project: () => P, modelDoc: doc, doc, saveProject() {} });
  const kod = (re = /^TOPRAK\./) => evaluate({ doc, project: P }, { packs: ['earthlp'] }).findings.filter((f) => re.test(f.code)).map((f) => `${f.code} ${f.severity}`).sort();
  const ciz = () => doc.addEntities('ağ', gridEntities(FR, egCalc(st), { toM: 1 }).ents.filter((e) => e.type !== 'INSERT'));
  return { st, doc, P, kod, ciz };
}
async function sonuc(P) {
  let y = ''; class Doc extends PdfDoc { para(s, ...x) { y += `${s}\n`; return super.para(s, ...x); } }
  await electricalReport(P.list, {}, P.source, { Doc }); return y.split('\n').filter((s) => s.startsWith('• ') && /Toprak/i.test(s)).join('\n');
}
/** Sverak (IEEE 80 Denk. 52), el bağıntısı */
const Rg = (rho, LT, A, h) => rho * (1 / LT + (1 / Math.sqrt(20 * A)) * (1 + 1 / (1 + h * Math.sqrt(20 / A))));

test('toprak özdirenci artınca adım / dokunma aşımı MESAJLAR\'da ve raporda birlikte görünür', async () => {
  const O = ortam({ UTp: '' }), r = egCalc(O.st), LT = 2 * 9 * L + 36;
  assert.ok(Math.abs(r.Rg - Rg(60, LT, L * L, 0.5)) < 1e-9); assert.equal(r.safe, true); assert.deepEqual(O.kod(), []);
  O.st.rho = 900; assert.ok(Math.abs(egCalc(O.st).Rg - 15 * r.Rg) < 1e-9); assert.equal(egCalc(O.st).checks.touch, false);
  assert.ok(O.kod().includes('TOPRAK.DOKUNMA error'), O.kod().join()); assert.match(await sonuc(O.P), /Em = .* > Edokunma/);
  assert.equal(O.kod().includes('TOPRAK.ADIM error'), egCalc(O.st).checks.step === false);
  O.st.rho = ''; assert.deepEqual(O.kod(), ['TOPRAK.GIRDI unchecked']); assert.match(await sonuc(O.P), /girdiler eksik/);
  O.st.rho = 60; O.st.h = 3; assert.deepEqual(O.kod(), ['TOPRAK.GIRDI unchecked'], 'denklem aralığı dışı'); // h > 2,5 m
  O.st.report = false; assert.deepEqual(O.kod(), [], 'yalnız açılıp bakılmış örnek hesap bulgu üretmez');
  setHost(null);
});

test('yöntem seçili ama UTp yoksa raporun sonucu bunu "kontrol edilemedi" sayar', async () => {
  const O = ortam({ UTp: '' }); O.P.ext.earthing = { method: 'tr', profiles: {} };
  assert.deepEqual(O.kod(), ['TOPRAK.VERI unchecked']); assert.match(await sonuc(O.P), /dokunma gerilimi \(UTp\) belirlenemedi/);
  O.P.ext.earthing = { method: 'manual', profiles: {} }; // elle yöntem, değer yazılmamış: MESAJLAR da raporla aynı
  assert.deepEqual(O.kod(), ['TOPRAK.VERI unchecked']); assert.match(await sonuc(O.P), /dokunma gerilimi \(UTp\) belirlenemedi/);
  O.st.UTp = 220; assert.equal(await sonuc(O.P), ''); assert.deepEqual(O.kod(), []);
  delete O.P.ext.earthing; O.st.UTp = ''; assert.equal(await sonuc(O.P), '', 'yöntem seçilmemiş eski proje değişmez');
  setHost(null);
});

test('çizimdeki ağ notu eski sonuçta kalırsa bildirilir; yeniden çizilince susar', async () => {
  const O = ortam(); O.ciz();
  assert.deepEqual(O.kod(/NOT$/), []); assert.equal(gridNoteStale(O.doc, egCalc(O.st)).length, 0);
  O.st.rho = 100; assert.deepEqual(O.kod(/NOT$/), ['TOPRAK.NOT warning']); assert.match(await sonuc(O.P), /çizimdeki not/);
  O.ciz(); assert.deepEqual(O.kod(/NOT$/), ['TOPRAK.NOT unchecked'], 'güncel not varsa öteki not başka ağın da olabilir: kontrol edilemedi (g-tam19 bulgu 16)');
  O.doc.deleteIds('sil', gridNoteStale(O.doc, egCalc(O.st))); assert.deepEqual(O.kod(/NOT$/), [], 'eski not silinince susar');
  setHost(null);
});

test('Df ve X/R girilmemişse MESAJLAR da pencere ve raporla aynı nedeni söyler (geçerlilik aralığı değil)', async () => {
  const O = ortam({ UTp: '', igMode: 'fault', If: 900, Sf: 1, Df: '', XR: '', tf: 0.5 }), msg = () => evaluate({ doc: O.doc, project: O.P }, { packs: ['earthlp'] }).findings.filter((f) => f.code === 'TOPRAK.GIRDI').map((f) => f.message);
  // Em ∝ ρ·IG: 60 Ω·m'de Df = √3 ile bile sağlanıyorsa kesin; sınır Em ≤ E < √3·Em aralığında karar verilemez
  let r = egCalc(O.st); assert.equal(r.dfSrc, 'none'); assert.equal(r.checks.touch, true);
  O.st.rho = 60 * (r.Etouch / r.Em) * 0.8; r = egCalc(O.st); // Edokunma ρ ile biraz büyür: pay korunur
  assert.ok(r.Em <= r.Etouch && r.Em * Math.sqrt(3) > r.Etouch, `${r.Em} / ${r.Etouch}`); assert.equal(r.dfUnknown, true);
  assert.equal(msg().length, 1); assert.match(msg()[0], /Df ya da X\/R girilmedi/); assert.match(await sonuc(O.P), /Df ya da X\/R girilmedi/);
  setHost(null);
});
