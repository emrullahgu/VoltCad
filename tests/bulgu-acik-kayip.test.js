// KAYIPRAPOR: ağ modelindeki ikinci trafonun kaybı toplama girer (elle hesap)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { getHost, setHost } from '../src/ext-api.js';
import { newPanel } from '../src/panel.js';
import { normalizeNet } from '../src/net/model.js';
import { commitNet } from '../src/ext/netmodel.js';
import '../src/ext/loadflow.js';
import { computeAll } from '../src/ext/losses.js';
import { lossCsv } from '../src/losses.js';

const near = (a, b, tol, ad = '') => assert.ok(Math.abs(a - b) <= tol, `${ad} beklenen ${b}, bulunan ${a}`);
const kur = (p2, role = 'normal', more = []) => {
  const c = cizim(), P = { cur: 0, ext: { losses: { report: true } }, source: { kind: 'trafo', SkQ: 500, Sr: 1000, uk: 6, Pk: 10.5, P0: 1.7, Ur: 400, c: 1.1 },
    list: [{ ...newPanel(), name: 'ADP', supply: 'trafo', ks: 1, mainIn: 2000, feeder: { cable: 'NYY', S: 240, L: 1, n: 6, mat: 'Cu' }, circuits: [{ no: '1', desc: 'Yük', kind: 'diger', phase: '3F', P: 900, cos: 0.9, L: 1, cable: 'NYY', S: 240, n: 5, In: 1600, curve: 'C' }] }] };
  setHost({ ...getHost(), modelDoc: c.doc, project: () => P, saveProject() {} });
  if (p2) commitNet(normalizeNet({ system: 'TN-S', sources: [{ id: 'TR2', kind: 'mvtrafo', name: 'TR2', bus: 'ADP', role, params: { Ur: 400, SkQmax: 500, Sr: 1000, uk: 6, ...p2 } }, ...more] }), 'k');
  return computeAll().net;
};

test('eş iki paralel trafo: her biri yarı yükte P0 + Pk·β²; toplam, CSV ve enerji ikisini de içerir', () => {
  const N = kur({ Pk: 10.5, P0: 1.7 });
  assert.equal(N.trafo.others.length, 1); const x = N.trafo.others[0];
  // 900 kW / 0,9 = 1000 kVA iki eş trafoya bölünür: β = 0,5 → 1,7 + 10,5·0,25 = 4,325 kW (trafo ve hat kaybı yükü birkaç % oynatır)
  near(x.S, 500, 15, 'S'); near(x.P, 1.7 + 10.5 * (x.S / 1000) ** 2, 1e-9, 'P'); near(x.P, 4.325, 0.17, 'elle');
  near(N.byKind.trafo, (N.trafo.P + x.P) * 1000, 1e-6); near(N.totalW, N.lineW + (N.trafo.P + x.P) * 1000, 1e-6);
  near(x.E, 1.7 * N.trafo.Ten + 10.5 * (x.S / 1000) ** 2 * N.lf.LLF * N.lf.T, 1e-6, 'E'); near(N.E, N.Eline + N.trafo.E + x.E, 1e-6);
  assert.ok(!N.warnings.some((w) => /ek kaynak/.test(w)), N.warnings.join('\n')); assert.match(lossCsv(N), /TR2/);
});

test('ikinci trafonun etiketi eksikse kayıp 0 sayılmaz: eksik alan ve toplamın dışında kaldığı söylenir', () => {
  const N = kur({ Pk: 10.5 });
  assert.deepEqual(N.trafo.others, []); assert.ok(N.warnings.some((w) => /TR2.*P0/.test(w))); assert.ok(N.warnings.some((w) => /1 ek kaynak/.test(w)));
  assert.deepEqual(kur(null).trafo.others, []);
});

test('yedek trafo hesaba girince başka bir asıl kaynağın toplam dışında kaldığı uyarısı kaybolmaz', () => {
  const N = kur({ Pk: 10.5, P0: 1.7 }, 'backup', [{ id: 'GES', kind: 'pv', name: 'GES', bus: 'ADP', role: 'normal', params: { Ur: 400, Sr: 100 } }]);
  assert.ok(N.warnings.some((w) => /1 ek kaynak/.test(w)), N.warnings.join('\n'));
});
