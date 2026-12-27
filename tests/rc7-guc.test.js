// OG ve AG güç denetimleri: verisi eksik ikinci kaynakta kesme kapasitesi, BOYUTLANDIR ↔ PANO aşırı yük akımı, en elverişsiz modda trafo yükü,
// sigorta – kesici seçiciliği, TMS önerisi ve OG kablosunun uzunluğa bağlı denetimleri.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newPanel, computeProject, panelStatus, setPanelNet, setPanelSc, setPanelLoad } from '../src/panel.js';
import { normalizeNet } from '../src/net/model.js';
import { panelNetSc, scAnalyze } from '../src/net/shortcircuit.js';
import { buildNetModel } from '../src/net/model.js';
import { dimensionProject } from '../src/net/dimension.js';
import { icnStatus } from '../src/rules/panel-level.js';
import pack from '../src/rules/panel.js';

const SRC = { SkQ: 500, Sr: 400, uk: 4, Pk: 4.6, Ur: 400, c: 1.1 };
const devre = (no, P, x = {}) => ({ no, desc: `Güç ${no}`, kind: 'diger', phase: '3F', P, cos: 0.8, L: 10, S: 10, cable: 'NYY 4x10', curve: 'C', In: 32, ...x });
const pano = (name, P, x = {}) => ({ ...newPanel(), name, supply: 'trafo', ks: 1, Icn: 25, feeder: { cable: 'NYY 4x95', L: 50, S: 95, mat: 'Cu' }, circuits: [devre('1', P)], ...x });
/** Proje kaynağı + ek kaynaklarla pano hesabı (KISADEVRE zarfı ve YUKAKISI akımı bağlı) */
function hesap(list, raw, source = SRC) {
  const net = raw && normalizeNet(raw), off = [setPanelNet(() => net), setPanelSc((l, s) => (net ? panelNetSc(l, s, net) : null))];
  try { const res = computeProject(list, source), r = res.get(list[0].name); return { net, res, r, q: panelStatus(list[0], r), icn: icnStatus(list[0], r) }; } finally { off.reverse().forEach((f) => f()); }
}
const kod = (q, c) => q.level.find((x) => x.code === c)?.text || '';

test('verisi eksik ikinci kaynak: girilen ya da hesaplanan Ik3 onu kapsamaz, kesme kapasitesi "uygun" olmaz; aşım yine kesindir', () => {
  const kaynak = (kind, params) => ({ sources: [{ id: 'G', kind, name: 'TR2', bus: 'A', role: 'normal', params }] });
  for (const [kind, params, alan] of [['mvtrafo', { Sr: null }, /Sr \(kVA\)/], ['mvtrafo', { uk: null }, /uk/], ['gen', { Sr: null }, /Sr \(kVA\)/], ['ups', { Sr: null }, /Sr \(kVA\)/]]) for (const Ik3 of ['', 11]) {
    const p = pano('A', 5, { Ik3 }), h = hesap([p], kaynak(kind, params)), k = `${kind} ${JSON.stringify(params)} ${Ik3}`;
    assert.equal(h.icn.ok, null, k); assert.equal(h.q.status, 'unchecked', k); assert.match(kod(h.q, 'PNL.ICNUNK'), /\[TR2\]/, k); assert.match(kod(h.q, 'PNL.ICNUNK'), alan, k);
    if (Ik3) assert.match(kod(h.q, 'PNL.ICNUNK'), /girilen Ik3 \(11 kA\)/, k);
    assert.equal(pack.rules.find((x) => x.code === 'PNL.ICNUNK').check({ pn: p, res: h.r }).fixCmd, 'AGMODELI', k);
    // proje trafosu tek başına (10,4 kA) Icn'i aşıyorsa sonuç kesindir
    assert.equal(hesap([pano('A', 5, { Ik3, Icn: 6 })], kaynak(kind, params)).icn.ok, false, k);
  }
  // verisi tam kaynakta sonuç çıkar
  assert.equal(hesap([pano('A', 5, { Ik3: 11 })], kaynak('gen', { Sr: 100, xd2: 12 })).icn.ok, true);
  // BOYUTLANDIR ölçüt 2: devre başındaki en büyük akım da yalnız alt sınırdır
  const L = [pano('A', 5, { circuits: [devre('1', 5, { i2t: 20000 })] })], c2 = (raw) => { const net = normalizeNet(raw); return dimensionProject({ list: L, source: SRC }, { checkOnly: true, net, sc: (P) => scAnalyze(buildNetModel({ project: P, net }), { settings: { motors: 'off' } }) }).rows[0].criteria.c2; };
  assert.equal(c2(kaynak('gen', { Sr: 100, xd2: 12 })).status, 'ok'); const x = c2(kaynak('gen', { Sr: null })); assert.equal(x.status, 'unchecked'); assert.match(x.lines.join(), /TR2 \(Sr/);
});
