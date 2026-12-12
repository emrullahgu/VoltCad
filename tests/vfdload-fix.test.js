// Sürücülü motor (VFD) yük tipi — gözden geçirme düzeltmeleri (Dalga 3C vfdload-fix).
// 1) MOTORKALKIS tablosu etkin kalkış yöntemini gösterir / yazar (startMethodOf, setStartMethod)
// 2) Tek fazlı VFD yükünün varsayılan spektrumu ideal tek fazlı köprü (3. harmonik dahil)
// 3) Devre türü "motor" olmayan VFD yükünde yük akışı ve kalkış aynı güç tabanını kullanır
// Tüm veriler KURGUSALDIR.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildNetModel } from '../src/net/model.js';
import { buildLfNetwork, normalizeLfSettings } from '../src/net/loadflow.js';
import { topology } from '../src/net/opmodes.js';
import { runMotorStart } from '../src/net/motorstart.js';
import { runHarmonicStudy, vfdSpectrum, singlePhaseBridgeSpectrum, normalizeHfSettings, VFD_SPEC_1F, BUILTIN_SPECTRA } from '../src/net/harmflow.js';
import { startMethodOf, setStartMethod } from '../src/net/vfdload.js';
import { newPanel } from '../src/panel.js';
import { ETA_DEFAULT } from '../src/panel.js';

const near = (a, b, rel = 1e-9) => Math.abs(a - b) <= rel * Math.max(Math.abs(a), Math.abs(b), 1e-12);

function project(rows) {
  const p = newPanel();
  p.name = 'ADP';
  p.circuits = rows;
  const proj = { list: [p], source: { SkQ: 250, Sr: 400, uk: 4, Pk: 4.6, Ur: 400 } };
  return { proj, p, M: buildNetModel({ project: proj }) };
}
const pump = (extra = {}) => ({ no: '1', desc: 'Pompa', kind: 'motor', phase: '3F', P: 22, eta: 0.92, cos: 0.85, kst: 7, L: 60, cable: 'NYY 4x10', S: 10, curve: 'D', In: 50, ...extra });

test('MOTORKALKIS: tablo etkin yöntemi gösterir (loadType vfd → VFD); DOL seçimi gerçekten DOL yapar', () => {
  assert.equal(startMethodOf({ kind: 'motor' }), 'DOL');
  assert.equal(startMethodOf({ start: 'YD' }), 'YD');
  assert.equal(startMethodOf({ loadType: 'vfd' }), 'VFD', 'start boş + loadType vfd → VFD hesaplanır, VFD gösterilmeli');
  assert.equal(startMethodOf({ loadType: 'vfd', start: 'DOL' }), 'VFD');
  assert.equal(startMethodOf({ loadType: 'vfd', start: 'SS' }), 'SS', 'çelişki: VFD sayılmaz');
  assert.equal(startMethodOf(null), 'DOL');
  // etüt ile gösterim aynı
  const { M, p } = project([pump({ loadType: 'vfd' })]);
  const R = runMotorStart({ M });
  assert.equal(R.motors.find((m) => m.key === 'ADP/1').md.method, startMethodOf(p.circuits[0]));
  // DOL seçimi (select değeri '') → loadType vfd de kalkar → etüt DOL
  const row = p.circuits[0];
  assert.equal(setStartMethod(row, ''), true);
  assert.equal(row.loadType, undefined);
  assert.equal(row.start, undefined);
  assert.equal(startMethodOf(row), 'DOL');
  const R2 = runMotorStart({ M: buildNetModel({ project: { list: [p], source: { SkQ: 250, Sr: 400, uk: 4, Pk: 4.6, Ur: 400 } } }) });
  assert.equal(R2.motors.find((m) => m.key === 'ADP/1').md.method, 'DOL');
  // değişiklik yoksa false; diğer yöntemler start'a yazılır, loadType korunur
  assert.equal(setStartMethod(row, 'DOL'), false);
  const r3 = { loadType: 'vfd' };
  assert.equal(setStartMethod(r3, 'VFD'), true);
  assert.deepEqual(r3, { loadType: 'vfd', start: 'VFD' });
  const r4 = { loadType: 'general', start: 'VFD' };
  setStartMethod(r4, '');
  assert.deepEqual(r4, { loadType: 'general' }, 'vfd dışı yük türü silinmez');
  assert.equal(setStartMethod(null, 'DOL'), false);
});

test('harmonik akış: spektrumsuz tek fazlı VFD yükü ideal tek fazlı köprü spektrumu (3. harmonik dahil); 3F yine 6 darbeli', () => {
  const { M } = project([
    { no: '1', desc: 'Küçük pompa', kind: 'diger', phase: 'L2', P: 2.2, cos: 0.9, start: 'VFD', L: 20, cable: 'NYM 3x2,5', S: 2.5, curve: 'C', In: 16 },
    pump({ no: '2', start: 'VFD' }),
  ]);
  const S = runHarmonicStudy({ M, lf: false, scan: false, settings: {} });
  const j1 = S.hnet.injections.find((x) => x.id === 'C:ADP/1');
  const j3 = S.hnet.injections.find((x) => x.id === 'C:ADP/2');
  assert.ok(j1);
  assert.equal(j1.spec, VFD_SPEC_1F);
  assert.equal(j1.theory, true);
  assert.match(j1.specName, /tek fazlı köprü.*teori/);
  assert.ok(near(j1.pct[3], 100 / 3), '3. harmonik var');
  assert.ok(near(j1.pct[9], 100 / 9));
  assert.equal(j1.pct[2], undefined, 'çift harmonik yok');
  assert.ok(j3 && j3.spec === '6p' && j3.pct[3] === undefined, '3F VFD 6 darbeli kalır');
  assert.ok(S.orders.includes(3));
  // açık satır spektrumu tek fazlıda da önceliklidir; tanımsız anahtar → tek fazlı varsayılan + uyarı
  const S6 = runHarmonicStudy({ M: project([{ no: '1', kind: 'diger', phase: 'L1', P: 2, start: 'VFD', vfdSpec: '6p', L: 10, S: 2.5, cable: 'NYM 3x2,5' }]).M, lf: false, scan: false, settings: {} });
  assert.equal(S6.hnet.injections[0].spec, '6p');
  const Sx = runHarmonicStudy({ M: project([{ no: '1', kind: 'diger', phase: 'L1', P: 2, start: 'VFD', vfdSpec: 'yok', L: 10, S: 2.5, cable: 'NYM 3x2,5' }]).M, lf: false, scan: false, settings: {} });
  assert.equal(Sx.hnet.injections[0].spec, VFD_SPEC_1F);
  assert.ok(Sx.issues.some((i) => i.code === 'vfdSpecMissing'));
  // yardımcılar
  const sp = singlePhaseBridgeSpectrum(11);
  assert.deepEqual(Object.keys(sp).map(Number), [3, 5, 7, 9, 11]);
  assert.equal(vfdSpectrum({ spec: '6p', specSet: false }, normalizeHfSettings({ hmax: 7 }), '', null, null, { single: true }).sp.pct[9], undefined, 'hmax kırpması');
  assert.equal(vfdSpectrum({ spec: '6p', specSet: false }, normalizeHfSettings({})).spec, '6p', 'single verilmezse eski davranış');
  assert.equal(BUILTIN_SPECTRA[VFD_SPEC_1F], undefined, 'yerleşik spektrum listesi değişmedi (kullanıcı kimlikleriyle çakışma yok)');
  // kullanıcı spektrumu kimliği '1p' olsa bile satırdan seçilirse teori sayılmaz
  const u = vfdSpectrum({ spec: '1p', specSet: true }, normalizeHfSettings({ spectra: [{ id: '1p', name: 'Ölçüm (kurgusal)', pct: { 3: 70, 5: 40 } }] }), '', null, null, { single: true });
  assert.equal(u.theory, false);
  assert.equal(u.sp.pct[3], 70);
});

test('motor olmayan VFD yükü: yük akışı P ile kalkış S_giriş aynı güç tabanı (η = 1); motor türünde Pn/η korunur', () => {
  const { M } = project([
    { no: '5', desc: 'Klima santrali', kind: 'diger', phase: '3F', P: 15, cos: 0.86, start: 'VFD', L: 30, cable: 'NYY 4x6', S: 6, In: 32 },
    pump({ start: 'VFD' }),
  ]);
  const T = topology(M);
  const net = buildLfNetwork(M, T, normalizeLfSettings({})).net;
  const l5 = net.loads.find((l) => l.id === 'C:ADP/5'), l1 = net.loads.find((l) => l.id === 'C:ADP/1');
  const R = runMotorStart({ M });
  const m5 = R.motors.find((m) => m.key === 'ADP/5').md, m1 = R.motors.find((m) => m.key === 'ADP/1').md;
  assert.ok(near(l5.P, 15));
  assert.equal(m5.eta, 1);
  assert.ok(near(m5.Sin * 0.86, l5.P), `kalkış tabanı P = ${m5.Sin * 0.86} = yük akışı ${l5.P}`);
  assert.ok(!m5.assumed.some((a) => /η/.test(a)), 'η varsayımı işaretlenmez');
  // motor türü: her ikisi de Pn/η
  assert.ok(near(l1.P, 22 / 0.92));
  assert.ok(near(m1.Sin * 0.85, l1.P));
  assert.notEqual(ETA_DEFAULT, 1);
});
