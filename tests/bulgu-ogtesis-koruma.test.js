// OG koruma koordinasyonu: eksik girdi "uygun" üretmez, denetlenemeyen çift ve trafo sonuçta söylenir, projeden alınan akım eskiyince bildirilir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coordinate, coordinatePair, exampleState, newDevice } from '../src/mvprot.js';
import { protFindings } from '../src/rules/calcfind.js';
import { ikSources, trafoDrift } from '../src/mvprotproj.js';
import { registerCalcPacks } from '../src/rules/calc.js';
import { evaluate } from '../src/rules.js';
import { newPanel, computeProject, setPanelSc } from '../src/panel.js';
import { renamePanelData } from '../src/panelkeys.js';

registerCalcPacks();

/** Üst röle 400 A IDMT + 2000 A sabit; alt röle 100 A / 0,1 s, aynı gerilim */
function cift(degis = () => {}) {
  const up = newDevice('relay', 1), down = newDevice('relay', 2);
  Object.assign(up, { id: 'u', name: 'Üst', U: 34.5 }); Object.assign(down, { id: 'd', name: 'Alt', U: 34.5 });
  Object.assign(up.ph.I1, { Is: 400, tms: 0.3 }); Object.assign(up.ph.I2, { on: true, Is: 2000, t: 0.5 });
  Object.assign(down.ph.I1, { mode: 'dt', Is: 100, t: 0.1 });
  degis(up, down);
  return (I) => coordinatePair({ up, down, conn: 'none' }, { Imax: I }, 0.3).cases[0];
}

test('üst rölenin ayarı eksikse Δt ∞ sayılıp "uygun" denmez; kesin uygunsuzluk kalır', () => {
  assert.equal(cift()(1000).status, 'ok');
  // I> ayarı boş: 1000 A'da rölenin ne zaman açacağı bilinmez (I>> 2000 A'dan başlar)
  const c = cift((u) => { u.ph.I1.Is = ''; })(1000);
  assert.equal(c.status, 'na'); assert.match(c.reason, /I> akım ayarı/);
  // hiç etkin kademe yok
  const y = cift((u) => { u.ph.I1.on = false; u.ph.I2.on = false; })(1000);
  assert.equal(y.status, 'na'); assert.match(y.reason, /etkin kademe yok/);
  // bilinen kademe zaten çok hızlı: eksik kademe süreyi yalnız kısaltabilir
  assert.equal(cift((u) => { u.ph.I1.Is = ''; u.ph.I2.t = 0.2; })(3000).status, 'bad');
  // alt röle: eksik kademe açmayı yalnız hızlandırır → "uygun" kalır, "uygun değil" kesin değildir
  const alt = (t) => cift((u, d) => { d.ph.I1.t = t; Object.assign(d.ph.I2, { on: true, Is: '', t: 0 }); })(3000).status;
  assert.equal(alt(0.1), 'ok'); assert.equal(alt(0.45), 'na');
});

test('trafo denetimi: kademesiz röle "ani akımda açmıyor: uygun" almaz', () => {
  const st = exampleState(), r = st.devices[0];
  for (const s of [r.ph.I1, r.ph.I2, r.e.I1]) s.on = false;
  assert.deepEqual(coordinate(st).trafos[0].checks.map((c) => c.status), ['na', 'na', 'na']);
});

const kontrolsuz = (st) => protFindings(coordinate(st), { report: true }).filter((x) => x.severity === 'unchecked').map((x) => x.message);
test('denetlenemeyen çift ve trafo sonuç listesine girer', () => {
  const st = exampleState();
  assert.deepEqual(protFindings(coordinate(st), { report: true }).filter((x) => x.severity === 'unchecked'), []);
  st.pairs = {};
  assert.equal(kontrolsuz(st).filter((m) => /arıza akımı girilmedi/.test(m)).length, 2);
  // 34,5 kV → 15,8 kV: yalnız trafoda değişti; OG rölesi artık bu trafonun korumasıyla eşleşmez
  const k = exampleState(); k.devices[1].U1 = 15.8;
  const m = kontrolsuz(k); assert.ok(m.some((x) => /TR1.*15,8 kV koruma cihazı yok/.test(x)), m.join('\n'));
  assert.ok(m.some((x) => /Ik min: kontrol edilemedi/.test(x)), 'bağlantısı tanımsız çiftte faz-faz arıza');
});

test('sigortada yalnız öteki uç eğrisi varsa süre farkı iyimserdir: "uygun" değil "kontrol edilemedi"', () => {
  const st = (a, b) => ({ cti: 0.3, devices: [{ id: 'a', kind: 'fuse', name: 'F1', U: 34.5, ...a }, { id: 'b', kind: 'fuse', name: 'F2', U: 34.5, ...b }], pairs: { b: { Imax: 900 } } });
  const run = (a, b) => coordinate(st(a, b)).pairs[0].cases[0].status, up = '100; 10\n1000; 0,5', dn = '50; 1\n1000; 0,05', yavas = '50; 1\n1000; 0,4';
  assert.equal(run({ ptsMin: up }, { ptsMax: dn }), 'ok');
  assert.equal(run({ ptsMax: up }, { ptsMax: dn }), 'na'); assert.equal(run({ ptsMin: up }, { ptsMin: dn }), 'na');
  assert.equal(run({ ptsMax: up }, { ptsMax: yavas }), 'bad', 'iyimser farkla bile yetmiyor');
  // trafo: ani akımda en erken eğri, ısıl dayanımda toplam açma eğrisi gerekir
  const tr = { id: 't', kind: 'trafo', name: 'TR1', Sr: 1600, U1: 34.5, U2: 0.4, uk: 6, SkQ: '', conn: 'Dyn', inrushK: 12, inrushT: 0.1, tk: 2 };
  const chk = (f) => coordinate({ devices: [{ id: 'a', kind: 'fuse', name: 'F1', U: 34.5, ...f }, tr] }).trafos[0].checks.map((c) => c.status);
  // el: t = 10·(I/100)^(log 0,05) → 446,3 A: 1,43 s ≤ 2 s; 257,7 A (AG faz-toprak): 2,92 s > 2 s, kesin uygunsuz
  assert.deepEqual(chk({ ptsMin: up, ptsMax: up }), ['ok', 'ok', 'bad']); assert.deepEqual(chk({ ptsMax: up }), ['na', 'ok', 'bad']); assert.deepEqual(chk({ ptsMin: up }), ['ok', 'na', 'bad']);
});

const ornek = () => { const st = exampleState(), d = st.devices[2]; return { st, d, P: { cur: 0, ext: { mvprot: st }, source: { SkQ: 500, Sr: 1600, uk: 6, Pk: 14, Ur: 400, c: 1.1 }, list: [{ ...newPanel(), name: 'ADP', feeder: { cable: '4x(4x240)', n: 4, L: 10, S: 240, Spe: 240, mat: 'Cu' }, circuits: [] }] } }; };
test('projeden alınan Ik maks, kaynak değişince eski diye bildirilir; aynı akımda susar', () => {
  const { st, d, P } = ornek(), prot = () => evaluate({ doc: null, project: P }, { packs: ['prot'] }).findings.filter((f) => /Ik maks eski|kaynakta artık yok/.test(f.message));
  const al = (key) => Object.assign(st.pairs[d.id], { src: key, Imax: Math.round(ikSources(st, P).find((s) => s.key === key).I) });
  for (const key of ['bus', 'pano:ADP']) {
    P.source.SkQ = 500; al(key); assert.deepEqual(prot(), []);
    P.source.SkQ = 250; assert.equal(prot().length, 1, key); assert.equal(prot()[0].severity, 'unchecked');
  }
  st.pairs[d.id].src = 'elle'; assert.deepEqual(prot(), [], 'elle girilen değer kullanıcınındır');
  al(`trafo:${st.devices[1].id}`); assert.deepEqual(prot(), []); st.devices[1].uk = 5; assert.equal(prot().length, 1);
  // pano adı değişince bağ korunur, silinince söylenir
  al('pano:ADP'); P.list[0].name = 'ANA'; renamePanelData(P, 'ADP', 'ANA'); assert.equal(st.pairs[d.id].src, 'pano:ANA'); assert.deepEqual(prot(), []);
  P.list = []; assert.match(prot()[0].message, /artık yok/);
});

test('pano akımı cetveldekidir: ikinci trafo paralel bağlanınca ağ akımı önerilir', () => {
  const { st, P } = ornek(), off = setPanelSc(() => new Map([['ADP', { Ik3max: 74000, ipmax: 150000 }]]));
  try { assert.equal(computeProject(P.list, P.source).get('ADP').Ik3, 74); assert.equal(ikSources(st, P).find((s) => s.key === 'pano:ADP').I, 74000); } finally { off(); }
});

test('çalışmadaki trafo projedekilerle eşlenir: 1600 → 2000 kVA ve yarılanan S"k bildirilir', () => {
  const { st, P } = ornek(), tr2 = { ...structuredClone(st.devices[1]), id: 't2', name: 'TR2' }, net = { sources: [{ kind: 'mvtrafo', params: { Sr: 1600, uk: 6, SkQmax: 500 } }] };
  st.devices.splice(2, 0, tr2);
  assert.deepEqual(trafoDrift(st, P, net), []);
  net.sources[0].params.Sr = 2000; assert.deepEqual(trafoDrift(st, P, net).map((x) => [x.name, x.project.length]), [['TR2', 2]]);
  net.sources[0].params.Sr = 1600; tr2.SkQ = 500; P.source.SkQ = 250; net.sources[0].params.SkQmax = 250; assert.deepEqual(trafoDrift(st, P, net).map((x) => [x.name, x.SkQnow]), [['TR2', 250]]);
  assert.deepEqual(trafoDrift(st, { source: null }, null), [], 'projede trafo tanımı yoksa karşılaştırılmaz');
});

test('eksik kademe iki yönde ayrı değerlendirilir; bir durum denetlenemezse çift bütünüyle "uygun" sayılmaz', () => {
  const up = newDevice('relay', 1), down = newDevice('relay', 2);
  Object.assign(up, { id: 'u', name: 'Üst', U: 34.5 }); Object.assign(down, { id: 'd', name: 'Alt', U: 34.5 });
  for (const s of [up.ph.I1, down.ph.I1]) Object.assign(s, { mode: 'dt' });
  Object.assign(up.ph.I1, { Is: 400, t: 0.5 }); Object.assign(down.ph.I1, { Is: 100, t: 0.1 }); // Δt = 0,4 s ≥ 0,3 s
  const run = () => coordinatePair({ up, down, conn: 'none' }, { Imax: 3000, Imin: 1000 }, 0.3);
  assert.equal(run().ok, true);
  Object.assign(up.ph.I2, { on: true, Is: '', t: 0.05 }); // üstte eksik kademe: erken açabilir
  assert.deepEqual(run().cases.map((c) => c.status), ['na', 'na']); assert.equal(run().ok, null);
  up.ph.I2.on = false; down.ph.I1.t = 0.3; assert.equal(run().ok, false, 'Δt = 0,2 s'); // eksiksiz ayar: kesin
  Object.assign(down.ph.I2, { on: true, Is: '', t: 0 }); assert.equal(run().ok, null, 'alt röle daha erken açabilir');
  // alt röle görmüyor ve kademesi eksik: "yedek koruma" değil, bilinmiyor
  down.ph.I1.Is = 5000; const c = run().cases[0]; assert.equal(c.noTrip, undefined); assert.equal(c.unk, true); assert.equal(run().ok, null);
});

test('gerilimi girilmemiş cihazın çifti yargı almaz: ne "uygun" ne "uygun değil"', () => {
  assert.equal(cift()(1000).status, 'ok');
  for (const yer of [0, 1]) for (const U of ['', null, 0, -5]) {
    const c = cift((...d) => { d[yer].U = U; })(1000);
    assert.equal(c.status, 'na', `${yer} ${U}`); assert.equal(c.unk, true); assert.match(c.reason, /gerilim \(kV\) girilmedi/);
  }
  // yetersiz fark (0,2 s < 0,3 s) gerilim 0 yazılınca da kesin hükme dönmez
  const dar = (U) => cift((u, d) => { u.ph.I1.mode = 'dt'; u.ph.I1.t = 0.3; u.ph.I2.on = false; d.U = U; })(1000).status;
  assert.equal(dar(34.5), 'bad'); assert.equal(dar(0), 'na');
});
