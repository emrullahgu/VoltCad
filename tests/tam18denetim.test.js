// Bağımsız denetim (tam denetim 18 düzeltmeleri): pano ısısı eğri aralığı, pafta ölçeği.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { iec60890, missingLoss } from '../src/thermal.js';
import { statedScales, scaleNoted } from '../src/precheck.js';
import { newPanel, computeProject } from '../src/panel.js';

test('kapalı panoda c eğrisinin üstü: sınıra yakın sonuç onaylanmaz, girilecek alan yazılır; rahat sonuç uygun kalır', () => {
  // f = 2^1,35 / (0,6·0,25) = 2,549 / 0,15 = 17,0 > 10; c eğride f arttıkça büyür
  const g = { W: 600, H: 2000, D: 250, arrangement: 'wall', Ta: 35, P: 100 }, a = iec60890({ ...g, Tlim: 200 });
  assert.ok(Math.abs(a.f - 17) < 0.05); assert.equal(a.okDev, true);
  const yakin = iec60890({ ...g, Tlim: a.Tdev + 0.2 });
  assert.equal(yakin.okDev, null); assert.match(missingLoss(yakin), /f = 16,99.*"c elle" alanına girin/);
  assert.equal(iec60890({ ...g, Tlim: a.Tdev - 0.2 }).okDev, false);
  assert.equal(iec60890({ ...g, Tlim: a.Tdev + 0.2, cManual: a.c }).okDev, true);
  // küçük pano: g = 1000 / 200 = 5 > 3
  const k = { W: 200, H: 1000, D: 200, arrangement: 'wall', Ta: 35, P: 30 }, b = iec60890({ ...k, Tlim: 200 });
  assert.equal(b.large, false); assert.equal(iec60890({ ...k, Tlim: b.Tdev + 0.2 }).okDev, null);
  // havalandırmalı: neyin girileceği yazılır
  assert.match(missingLoss(iec60890({ W: 600, H: 2000, D: 400, arrangement: 'free', P: 50, Ta: 35, Tlim: 55, vent: true, inlet: 200, outlet: 250 })), /"c elle" alanına girin/);
});

test('antet ölçeğinde "gösterildiği gibi" notu programın öbür dillerinde de tanınır', () => {
  for (const s of ['1:100, как указано', '1:100、図示', '1:100 / jak podano', '1:100 如图', '1:100 도면 참조', '1:100 كما هو مبين', '1:100 as noted']) { assert.deepEqual(statedScales(s), [100], s); assert.equal(scaleNoted(s), true, s); }
  for (const s of ['1/100', '1:50, 1:20', 'A1: 1/100, A3: 1/200']) assert.equal(scaleNoted(s), false, s);
});

test('eski projede saklı 1,5 paralel kablo 2 sayılıp akım taşıma "uygun" bulunmaz; değer değişmez', () => {
  const run = (n) => {
    const dev = { cable: 'NYY 4x25', S: 25, L: 10, mat: 'Cu', n };
    const pn = { ...newPanel(), name: 'A', Icn: 50, ks: 1, mainIn: 125, feeder: { ...dev }, circuits: [{ no: '1', desc: 'x', kind: 'diger', phase: '3F', P: 60, cos: 0.9, curve: 'C', In: 100, ...dev }] };
    const r = computeProject([pn]).get('A'); assert.equal(pn.circuits[0].n, n); return r;
  };
  const iki = run(2), kesir = run(1.5);
  assert.equal(iki.rows[0].okIz, true); assert.equal(iki.feedAmp.okIz, true);
  assert.equal(kesir.rows[0].okIz, null); assert.deepEqual(kesir.rows[0].izMiss, ['n']);
  assert.equal(kesir.feedAmp.okIz, null); assert.ok(kesir.feedAmp.izMiss.includes('n'));
  assert.equal(run(1).rows[0].okIz, false);
});
