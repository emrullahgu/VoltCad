// Girilmemiş kablo boyu / sınır "uygun" sonucu veremez: GESDC kablosu, yük akışı, kısa devre, BOYUTLANDIR, motor kalkışı.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sizeCable } from '../src/pv/dccable.js';
import { affectedNodes, cableUnknown } from '../src/net/eksikboy.js';
import { newPanel } from '../src/panel.js';
import { buildNetModel } from '../src/net/model.js';
import { runLoadFlow } from '../src/net/loadflow.js';
import { scAnalyze } from '../src/net/shortcircuit.js';
import { dimensionProject } from '../src/net/dimension.js';
import { runMotorStart } from '../src/net/motorstart.js';

test('sizeCable: sınır, uzunluk, akım ya da gerilim yoksa gerilim düşümü geçti sayılmaz; tam girdide sayılar değişmez', () => {
  const o = { Ireq: 25.6, Iop: 9.69, L: 30, U: 743.4, vdLimit: 1, S: 4 };
  const tam = sizeCable(o);
  assert.equal(tam.okVd, true); assert.equal(tam.ok, true); assert.deepEqual(tam.vdGap, []);
  for (const [k, re] of [['vdLimit', /gerilim düşümü sınırı/], ['L', /kablo uzunluğu/], ['Iop', /işletme akımı/], ['U', /sistem gerilimi/]]) for (const v of [undefined, null, '']) {
    const r = sizeCable({ ...o, [k]: v });
    assert.equal(r.okVd, null, k); assert.equal(r.ok, null, k); assert.match(r.vdGap.join(), re); assert.equal(r.okIz, true);
  }
  assert.equal(sizeCable({ ...o, vdLimit: null }).drop.pct, tam.drop.pct); // değer yine gösterilir
  const i = sizeCable({ ...o, Ireq: '' }); assert.equal(i.okIz, null); assert.equal(i.ok, null);
  assert.equal(sizeCable({ ...o, vdLimit: null, Ireq: 5000 }).ok, false); // kesin uygunsuzluk kaybolmaz
  assert.equal(sizeCable({ ...o, S: null, vdLimit: null }).S, sizeCable({ ...o, S: null, vdLimit: 100 }).S); // seçim akıma göre
});

test('eksik dalın etkilediği düğümler: ağaçta yalnız aşağısı, gözde ve iki kaynaklıda bütünü', () => {
  const e = (id, a, b) => ({ id, a, b, label: id });
  const tree = [e('1', 'S', 'A'), e('2', 'A', 'B'), e('3', 'B', 'C'), e('4', 'A', 'D')];
  assert.deepEqual([...affectedNodes([tree[1]], tree, ['S']).keys()].sort(), ['B', 'C']);
  assert.deepEqual([...affectedNodes([tree[3]], tree, ['S']).keys()], ['D']);
  const ring = [...tree, e('5', 'C', 'D')];
  assert.equal(affectedNodes([ring[1]], ring, ['S']).size, 5);
  assert.equal(affectedNodes([tree[1]], tree, ['S', 'C']).size, 5);
  assert.deepEqual([{ L: '', S: 4 }, { L: 0, S: 4 }, { L: -3, S: 4 }, { L: 5, S: '' }, { L: 5, S: 4 }].map(cableUnknown), [true, false, true, true, false]);
});

const proje = ({ kok = 20, tali = 30, hat = 25 } = {}) => {
  const src = { kind: 'trafo', Sr: 400, uk: 4, Pk: 4.6, Skq: 500 };
  const AP = { ...newPanel(), name: 'AP', supply: 'trafo', feeder: { cable: 'NYY', L: kok, S: 95, mat: 'Cu' }, circuits: [{ no: 1, desc: 'Motor', kind: 'motor', phase: '3F', P: 15, cos: 0.85, L: hat, S: 6, cable: 'NYY', In: 32, curve: 'C', start: 'DOL' }] };
  const TP = { ...newPanel(), name: 'TP', parent: 'AP', feeder: { cable: 'NYY', L: tali, S: 16, mat: 'Cu' }, circuits: [{ no: 1, desc: 'Priz', kind: 'priz', phase: 'L1', P: 2, cos: 0.95, L: 15, S: 2.5, cable: 'NYM', In: 16, curve: 'B' }] };
  const list = [AP, TP];
  return { list, src, M: buildNetModel({ project: { list, source: src }, net: null }) };
};
const yuk = (L, ad) => [...L.S.loads.values()].find((l) => l.meta.pano === ad);

test('yük akışı: boyu girilmemiş besleme 0 m gibi sessizce kullanılmaz', () => {
  const tam = runLoadFlow({ M: proje().M });
  assert.equal(tam.issues.filter((i) => i.code === 'noImpedance').length, 0);
  assert.equal(yuk(tam, 'TP').okVd, true); assert.deepEqual(yuk(tam, 'TP').missing, []);
  const e = runLoadFlow({ M: proje({ tali: '' }).M });
  const iss = e.issues.filter((i) => i.code === 'noImpedance');
  assert.equal(iss.length, 1); assert.equal(iss[0].severity, 'unchecked'); assert.match(iss[0].text, /TP.*uzunluğu/);
  assert.equal(yuk(e, 'TP').okVd, null); assert.equal(yuk(e, 'TP').missing.length, 1);
  assert.equal(yuk(e, 'AP').okVd, true); // üst panonun devresi etkilenmez
  const k = runLoadFlow({ M: proje({ kok: '' }).M });
  assert.equal(yuk(k, 'AP').okVd, null); assert.equal(yuk(k, 'TP').okVd, null);
  assert.equal(yuk(runLoadFlow({ M: proje({ kok: 0 }).M }), 'AP').okVd, true); // yazılmış 0 m bilinen değerdir
});

test('kısa devre: kök ve tali besleme boyu yoksa bulgu verilir, etkilenen baralar işaretlenir', () => {
  const tam = scAnalyze(proje().M);
  assert.ok(!tam.issues.some((i) => /CableMissing|cableMissing/.test(i.code))); assert.ok(tam.buses.every((b) => !b.missing.length));
  const k = scAnalyze(proje({ kok: '' }).M);
  const i = k.issues.find((x) => x.code === 'cableMissing');
  assert.equal(i.severity, 'unchecked'); assert.match(i.text, /AP.*uzunluğu/);
  assert.ok(k.buses.every((b) => b.missing.includes('AP')));
  const a = scAnalyze(proje({ tali: null }).M), by = (n) => a.buses.find((b) => b.name === n);
  assert.deepEqual(by('AP').missing, []); assert.deepEqual(by('TP').missing, ['TP']);
  assert.equal(by('AP').Ik3max, tam.buses.find((b) => b.name === 'AP').Ik3max);
  assert.ok(!scAnalyze(proje({ kok: 0 }).M).issues.some((x) => x.code === 'cableMissing'));
  assert.equal(scAnalyze(proje({ hat: '' }).M).issues.find((x) => x.code === 'circuitCableMissing').severity, 'unchecked');
});

test('BOYUTLANDIR: besleme boyu eksikken şebeke kısa devresinden otomatik kesme "uygun" çıkmaz', () => {
  const c3 = (o) => { const p = proje(o); return dimensionProject({ list: p.list, source: p.src }, { checkOnly: true, sc: ({ list }) => scAnalyze(buildNetModel({ project: { list, source: p.src }, net: null })) }).rows.find((r) => r.pano === 'TP').criteria.c3; };
  assert.equal(c3({}).status, 'ok');
  const e = c3({ tali: '' });
  assert.equal(e.status, 'unchecked'); assert.match(e.lines.join(' '), /TP/);
});

test('motor kalkışı: besleme boyu eksikse çökme sınırı "uygun" sayılmaz, tam veride karar aynıdır', () => {
  const tam = runMotorStart({ M: proje().M }), e = runMotorStart({ M: proje({ kok: '' }).M });
  assert.equal(tam.cases[0].ok, true); assert.equal(e.cases[0].ok, null);
  assert.ok(e.issues.some((i) => i.code === 'noImpedance' && i.severity === 'unchecked'));
});
