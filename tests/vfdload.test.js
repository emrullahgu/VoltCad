// Sürücülü motor (VFD) yük tipi (Dalga 3C vfdload): src/net/model.js (loadClass 'vfd'), src/net/loadflow.js (giriş PF),
// src/net/harmflow.js (spektrumsuz VFD yükü harmonik kaynağı), src/net/motorstart.js (kalkış yöntemi model yük tipinden).
// Tüm veriler KURGUSALDIR (gerçek motor / sürücü / üretici verisi değildir).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildNetModel, vfdOfRow, isVfdLoad, vfdLoads, VFD_DEFAULTS, LOAD_CLASSES } from '../src/net/model.js';
import { buildLfNetwork, normalizeLfSettings, runLoadFlow } from '../src/net/loadflow.js';
import { topology } from '../src/net/opmodes.js';
import { runMotorStart, motorData, normalizeMsSettings } from '../src/net/motorstart.js';
import { runHarmonicStudy, vfdSpectrum, normalizeHfSettings, BUILTIN_SPECTRA, VFD_SPEC_DEFAULT } from '../src/net/harmflow.js';
import { newPanel } from '../src/panel.js';

const near = (a, b, rel = 1e-9, abs = 1e-12) => Math.abs(a - b) <= Math.max(abs, rel * Math.max(Math.abs(a), Math.abs(b)));

/** Kurgusal pano: 1 pompa (motor), 2 fan (motor, YD), 3 aydınlatma; extra → 1 numaralı satıra eklenecek alanlar */
function project(extra = {}, more = []) {
  const p = newPanel();
  p.name = 'ADP';
  p.circuits = [
    { no: '1', desc: 'Pompa', kind: 'motor', phase: '3F', P: 22, eta: 0.92, cos: 0.85, kst: 7, cosst: 0.3, L: 60, cable: 'NYY 4x10', S: 10, curve: 'D', In: 50, ...extra },
    { no: '2', desc: 'Fan', kind: 'motor', phase: '3F', P: 11, eta: 0.9, cos: 0.85, kst: 6.5, cosst: 0.35, L: 60, cable: 'NYY 4x4', S: 4, curve: 'D', In: 25, start: 'YD' },
    { no: '3', desc: 'Aydınlatma', kind: 'aydinlatma', phase: 'L1', P: 2, cos: 0.95, L: 20, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16 },
    ...more,
  ];
  const proj = { list: [p], source: { SkQ: 250, Sr: 400, uk: 4, Pk: 4.6, Ur: 400 } };
  return { proj, M: buildNetModel({ project: proj }) };
}
/** Sayısal sonucu karşılaştırılabilir düz veriye çevirir (Map / işlev / döngüsel başvuru yok sayılır) */
const plain = (o) => JSON.parse(JSON.stringify(o, (k, v) => (v instanceof Map ? [...v.entries()] : typeof v === 'function' ? undefined : v)));

test('vfdOfRow: kalkış yöntemi VFD ya da açık koruma yük türü vfd; alan doğrulama', () => {
  assert.equal(vfdOfRow({}), null);
  assert.equal(vfdOfRow(null), null);
  assert.equal(vfdOfRow({ start: 'DOL' }), null);
  assert.equal(vfdOfRow({ desc: 'Frekans konvertörlü pompa' }), null, 'açıklamadan kestirim yapılmaz (eski projeler değişmez)');
  assert.equal(vfdOfRow({ start: 'VFD', virtual: true }), null);
  const a = vfdOfRow({ start: 'VFD' });
  assert.deepEqual(a, { from: 'start', pfIn: VFD_DEFAULTS.pfIn, pfInSet: false, spec: VFD_DEFAULTS.spec, specSet: false });
  const b = vfdOfRow({ loadType: 'vfd', pfIn: '0.98', vfdSpec: '12p' });
  assert.equal(b.from, 'loadType');
  assert.equal(b.pfIn, 0.98);
  assert.ok(b.pfInSet && b.specSet);
  assert.equal(b.spec, '12p');
  assert.equal(vfdOfRow({ loadType: 'vfd', start: 'DOL' }).from, 'loadType');
  assert.equal(vfdOfRow({ loadType: 'vfd', start: 'SS' }), null, 'yumuşak yol verici ile çelişki: VFD sayılmaz');
  const c = vfdOfRow({ start: 'VFD', pfIn: 1.5, vfdSpec: 'ext' });
  assert.equal(c.pfIn, VFD_DEFAULTS.pfIn);
  assert.equal(c.pfInSet, false);
  assert.equal(c.spec, VFD_DEFAULTS.spec);
  assert.equal(vfdOfRow({ start: 'VFD', vfdSpec: 'none' }).spec, 'none');
  assert.ok(LOAD_CLASSES.vfd);
  assert.equal(VFD_SPEC_DEFAULT, VFD_DEFAULTS.spec);
});

test('ağ modeli: VFD yük düğümü loadClass/vfd taşır; çelişki bilgi bulgusu', () => {
  const { M } = project({ loadType: 'vfd' }, [{ no: '4', desc: 'Kompresör', kind: 'motor', phase: '3F', P: 7.5, loadType: 'vfd', start: 'YD', L: 10, S: 4, In: 20 }]);
  const n1 = M.nodes.get('C:ADP/1');
  assert.ok(isVfdLoad(n1));
  assert.equal(n1.loadClass, 'vfd');
  assert.equal(n1.vfd.from, 'loadType');
  const n2 = M.nodes.get('C:ADP/2');
  assert.equal(n2.loadClass, '');
  assert.equal(n2.vfd, null);
  assert.deepEqual(vfdLoads(M).map((n) => n.id), ['C:ADP/1']);
  assert.ok(M.issues.some((i) => i.code === 'vfdStartConflict' && i.ids.includes('C:ADP/4')));
  // eski proje: bulgu yok, VFD yükü yok
  const { M: M0 } = project();
  assert.equal(vfdLoads(M0).length, 0);
  assert.ok(!M0.issues.some((i) => /^vfd/.test(i.code)));
});

test('yük akışı: VFD yükünde Q = P·tan(acos PF_giriş); diğer yükler değişmez', () => {
  const lf = (M) => buildLfNetwork(M, topology(M), normalizeLfSettings({})).net.loads;
  const L0 = lf(project().M), L1 = lf(project({ start: 'VFD' }).M), L2 = lf(project({ start: 'VFD', pfIn: 0.9 }).M);
  const p0 = L0.find((l) => l.id === 'C:ADP/1'), p1 = L1.find((l) => l.id === 'C:ADP/1'), p2 = L2.find((l) => l.id === 'C:ADP/1');
  assert.ok(near(p1.P, p0.P), 'P (elektriksel güç) aynı');
  assert.ok(near(p0.Q, p0.P * Math.tan(Math.acos(0.85))));
  assert.ok(near(p1.Q, p1.P * Math.tan(Math.acos(0.95))));
  assert.ok(near(p2.Q, p2.P * Math.tan(Math.acos(0.9))));
  assert.equal(p1.meta.vfd.pfIn, 0.95);
  assert.equal(p1.meta.cos, 0.85, 'meta.cos motor cos φ olarak kalır (motor kalkış verisi)');
  assert.ok(!('vfd' in p0.meta), 'VFD olmayan yükte meta.vfd anahtarı yok');
  for (const id of ['C:ADP/2', 'C:ADP/3']) assert.deepEqual(L1.find((l) => l.id === id), L0.find((l) => l.id === id));
});

test('motor kalkışı: VFD yükünün statik çökmesi VFD yöntemiyle (≈ k·In), DOL akımı kullanılmaz', () => {
  const { M: Md } = project();
  const { M: Mv } = project({ loadType: 'vfd' }); // satırda start yok / DOL → model yük tipi VFD
  const { M: Mx } = project({ loadType: 'vfd', start: 'DOL' });
  const Rd = runMotorStart({ M: Md }), Rv = runMotorStart({ M: Mv }), Rx = runMotorStart({ M: Mx });
  const md = Rd.motors.find((m) => m.key === 'ADP/1').md, mv = Rv.motors.find((m) => m.key === 'ADP/1').md;
  assert.equal(md.method, 'DOL');
  assert.equal(mv.method, 'VFD');
  assert.equal(Rx.motors.find((m) => m.key === 'ADP/1').md.method, 'VFD', 'satırdaki DOL, model yük tipi VFD iken geçersiz');
  const st = normalizeMsSettings();
  assert.ok(near(mv.Sline, st.vfdK * mv.Sin), 'S kalkış = k·S_giriş');
  assert.ok(near(mv.Iline, st.vfdK * mv.In, 1e-9), 'I kalkış = k·In');
  assert.ok(mv.Iline < md.ILR / 3, 'DOL kilitli rotor akımından çok küçük');
  assert.equal(mv.cosLine, st.vfdCos);
  const cd = Rd.cases.find((c) => c.key === 'ADP/1'), cv = Rv.cases.find((c) => c.key === 'ADP/1');
  assert.ok(cd.converged && cv.converged);
  assert.ok(cv.motorsAt[0].dip < cd.motorsAt[0].dip / 3, `VFD ${cv.motorsAt[0].dip} ≪ DOL ${cd.motorsAt[0].dip}`);
  // satırdaki pfIn kalkış cos φ'sini belirler
  const Rp = runMotorStart({ M: project({ start: 'VFD', pfIn: 0.97 }).M });
  assert.equal(Rp.motors.find((m) => m.key === 'ADP/1').md.cosLine, 0.97);
  // devre türü "motor" olmayan VFD yükü de motor etüdüne girer
  const { M: Mo } = project({}, [{ no: '5', desc: 'Klima santrali', kind: 'diger', phase: '3F', P: 15, cos: 0.86, start: 'VFD', L: 30, cable: 'NYY 4x6', S: 6, In: 32 }]);
  const Ro = runMotorStart({ M: Mo });
  const m5 = Ro.motors.find((m) => m.key === 'ADP/5');
  assert.ok(m5 && m5.md.method === 'VFD');
  // motorData doğrudan: pfIn satırdan
  assert.equal(motorData({ P: 10, start: 'VFD', pfIn: 0.99 }).cosLine, 0.99);
  assert.equal(motorData({ P: 10, start: 'VFD' }).cosLine, st.vfdCos);
});

test('harmonik akış: spektrumsuz VFD yükü yerleşik 6 darbeli (teori) spektrumla kaynak; atama önceliklidir', () => {
  const { M } = project({ start: 'VFD' });
  const S = runHarmonicStudy({ M, lf: false, scan: false, settings: {} });
  const j = S.hnet.injections.find((x) => x.id === 'C:ADP/1');
  assert.ok(j, 'VFD yükü harmonik kaynağı');
  assert.equal(j.spec, '6p');
  assert.equal(j.vfd, true);
  assert.equal(j.theory, true);
  assert.match(j.specName, /teori/);
  assert.deepEqual(j.pct, Object.fromEntries(Object.entries(BUILTIN_SPECTRA['6p'].pct).filter(([h]) => +h <= 50)));
  assert.equal(S.hnet.injections.length, 1, 'yalnız VFD yükü kaynak');
  assert.ok(S.issues.some((i) => i.code === 'vfdSpectrum'));
  assert.ok(!S.issues.some((i) => i.code === 'noInjection'));
  assert.ok(S.orders.includes(5) && S.orders.includes(7));
  // devre bazında 'none' ve tür ataması önceliklidir
  const Sn = runHarmonicStudy({ M, lf: false, scan: false, settings: { loads: { 'C:ADP/1': { spec: 'none' } } } });
  assert.ok(!Sn.hnet.injections.some((x) => x.id === 'C:ADP/1'));
  const Sk = runHarmonicStudy({ M, lf: false, scan: false, settings: { byKind: { motor: '12p' } } });
  const jk = Sk.hnet.injections.find((x) => x.id === 'C:ADP/1');
  assert.equal(jk.spec, '12p');
  assert.ok(!jk.vfd, 'tür ataması: VFD varsayılanı değil');
  // yük satırı spektrumu: 12p, kullanıcı spektrumu, bilinmeyen (→ 6p + uyarı), none (kaynak değil)
  const S12 = runHarmonicStudy({ M: project({ start: 'VFD', vfdSpec: '12p' }).M, lf: false, scan: false, settings: {} });
  assert.equal(S12.hnet.injections[0].spec, '12p');
  const Su = runHarmonicStudy({ M: project({ start: 'VFD', vfdSpec: 'olcum1' }).M, lf: false, scan: false, settings: { spectra: [{ id: 'olcum1', name: 'Ölçüm 1 (kurgusal)', pct: { 5: 30, 7: 12 } }] } });
  assert.equal(Su.hnet.injections[0].spec, 'olcum1');
  assert.equal(Su.hnet.injections[0].theory, false);
  const Sx = runHarmonicStudy({ M: project({ start: 'VFD', vfdSpec: 'yok' }).M, lf: false, scan: false, settings: {} });
  assert.equal(Sx.hnet.injections[0].spec, '6p');
  assert.ok(Sx.issues.some((i) => i.code === 'vfdSpecMissing'));
  const S0 = runHarmonicStudy({ M: project({ start: 'VFD', vfdSpec: 'none' }).M, lf: false, scan: false, settings: {} });
  assert.equal(S0.hnet.injections.length, 0);
  // yardımcı doğrudan
  assert.equal(vfdSpectrum(null, normalizeHfSettings({})), null);
  assert.equal(vfdSpectrum({ spec: '6p', specSet: false }, normalizeHfSettings({ hmax: 7 })).sp.pct[11], undefined, 'hmax kırpması');
});

test('eski projeler (VFD alanı yok): yük akışı, motor kalkışı ve harmonik sonuçları aynı', () => {
  // VFD tetikleyicisi olmayan satırda pfIn / vfdSpec alanları ve "frekans" geçen açıklama sonucu DEĞİŞTİRMEZ
  const A = project();
  const B = project({ pfIn: 0.99, vfdSpec: '12p', desc: 'Frekans konvertörlü pompa', loadType: undefined });
  const lfA = runLoadFlow({ M: A.M }), lfB = runLoadFlow({ M: B.M });
  const pick = (L) => [...L.S.loads.values()].map((l) => ({ id: l.id, P: l.P, Q: l.Q, U: l.U, dU: l.dU }));
  assert.deepEqual(pick(lfB), pick(lfA));
  const msA = runMotorStart({ M: A.M }), msB = runMotorStart({ M: B.M });
  const cases = (R) => plain(R.cases.map((c) => c.motorsAt.map((m) => ({ key: m.key, method: m.method, dip: m.dip, Ust: m.Ust }))));
  assert.deepEqual(cases(msB), cases(msA));
  assert.ok(msA.motors.every((m) => m.md.method !== 'VFD'));
  const hA = runHarmonicStudy({ M: A.M, lf: false, scan: false, settings: {} });
  const hB = runHarmonicStudy({ M: B.M, lf: false, scan: false, settings: {} });
  assert.equal(hA.hnet.injections.length, 0);
  assert.equal(hB.hnet.injections.length, 0);
  assert.ok(hA.issues.some((i) => i.code === 'noInjection'));
  // tür ataması olan eski çalışma aynı
  const kA = runHarmonicStudy({ M: A.M, lf: false, scan: false, settings: { byKind: { motor: '6p' } } });
  const kB = runHarmonicStudy({ M: B.M, lf: false, scan: false, settings: { byKind: { motor: '6p' } } });
  const inj = (S) => S.hnet.injections.map((j) => ({ id: j.id, spec: j.spec, I1: j.I1, specName: j.specName })).sort((x, y) => (x.id < y.id ? -1 : 1));
  assert.equal(kA.hnet.injections.length, 2);
  assert.deepEqual(inj(kB), inj(kA));
  assert.ok(kA.hnet.injections.every((j) => !j.vfd && !('theory' in j)));
  assert.deepEqual(plain(kB.buses), plain(kA.buses));
});

test('VFD listesi (src/net/vfdload.js): adaylar, öneri, çelişki, alan yazımı, CSV', async () => {
  const { vfdRows, setVfd, setVfdField, vfdSummary, vfdCsv } = await import('../src/net/vfdload.js');
  const p = newPanel();
  p.name = 'MCC';
  p.circuits = [
    { no: '1', desc: 'Pompa', kind: 'motor', phase: '3F', P: 22 },
    { no: '2', desc: 'Fan frekans konvertörlü', kind: 'diger', phase: '3F', P: 5.5 },
    { no: '3', desc: 'Kompresör', kind: 'motor', phase: '3F', P: 7.5, loadType: 'vfd', start: 'YD' },
    { no: '4', desc: 'Aydınlatma', kind: 'aydinlatma', phase: 'L1', P: 1 },
    { no: '5', desc: 'Klima', kind: 'diger', phase: '3F', P: 15, start: 'VFD', pfIn: 0.97 },
    { no: '6', desc: 'Yedek', virtual: true, start: 'VFD' },
  ];
  const rows = vfdRows([p, p]);
  assert.deepEqual(rows.map((r) => r.key), ['MCC/1', 'MCC/2', 'MCC/3', 'MCC/5']);
  const by = Object.fromEntries(rows.map((r) => [r.no, r]));
  assert.equal(by['1'].vfd, null);
  assert.ok(by['2'].suggested && !by['2'].vfd);
  assert.ok(by['3'].conflict);
  assert.equal(by['5'].vfd.pfIn, 0.97);
  assert.deepEqual(vfdSummary(rows), { count: 1, kW: 15, suggested: 1, conflict: 1, motors: 4 });
  // aç / kapat
  assert.equal(setVfd(p.circuits[0], true), true);
  assert.equal(p.circuits[0].start, 'VFD');
  assert.equal(setVfd(p.circuits[0], true), false, 'zaten VFD');
  assert.equal(setVfd(p.circuits[2], false), true);
  assert.ok(!('loadType' in p.circuits[2]) && p.circuits[2].start === 'YD');
  assert.equal(setVfd(p.circuits[0], false), true);
  assert.ok(!('start' in p.circuits[0]));
  assert.equal(setVfd(p.circuits[5], true), false, 'sanal satır');
  // alanlar
  const c = {};
  setVfdField(c, 'pfIn', '0.93'); assert.equal(c.pfIn, 0.93);
  setVfdField(c, 'pfIn', '2'); assert.ok(!('pfIn' in c));
  setVfdField(c, 'vfdSpec', '12p'); assert.equal(c.vfdSpec, '12p');
  setVfdField(c, 'vfdSpec', ''); assert.ok(!('vfdSpec' in c));
  assert.equal(setVfdField(c, 'x', 1), false);
  const csv = vfdCsv(vfdRows([p]));
  assert.ok(csv.startsWith('\uFEFF'));
  assert.match(csv, /MCC\/5;Klima;15;3F;evet;Kalkış yöntemi VFD;0,97;6p \(varsayılan, teori\)/);
  assert.match(csv, /öneri/);
});
