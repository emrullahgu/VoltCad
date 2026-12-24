// Talep katsayısı kural motoru ve yük özeti (src/demand.js) + panel.js kancası.
// Beklenen değerler test içinde elle hesaplanmıştır (araştırma belgesi 2026-12-01 §3, 2e-11 test vakaları dahil).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../src/demand.js';
import { examplePanel, computePanel, computeProject, setPanelDemand, panelCsv } from '../src/panel.js';
import { networkLosses, fillDefaults } from '../src/losses.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const TR = D.findProfile('tr-ic-tesisler');
const GEN = D.findProfile('genel-sabit');
const SAMPLE = D.findProfile('ornek-kullanici');

test('belge vakası: 12 kW konut (TR, ilk 8 kW %60, kalan %40) → 6,4 kW', () => {
  const a = D.applyRule(TR.rules.konut, [{ P: 12, cos: 1 }]);
  near(a.Pd, 8 * 0.6 + 4 * 0.4);
  near(a.Pd, 6.4, 1e-12);
  assert.match(a.text, /8 kW × 0,6 \+ 4 kW × 0,4 = 6,4 kW/);
  // 8 kW altı: tümü × 0,6
  near(D.applyRule(TR.rules.konut, [{ P: 5 }]).Pd, 3, 1e-12);
});

test('belge vakası: byLoad 15 kVA → 8 kVA (kurgusal kullanıcı kuralı ilk 5 kVA × 1, kalan × 0,3)', () => {
  // P = 13,5 kW, cosφ = 0,9 → S = 15 kVA; Sd = 5 + 10·0,3 = 8 kVA; Pd = 13,5 · 8/15 = 7,2 kW
  const a = D.applyRule(SAMPLE.rules.priz, [{ P: 13.5, cos: 0.9 }]);
  near(a.S, 15, 1e-12);
  near(a.Sd, 8, 1e-12);
  near(a.Pd, 7.2, 1e-12);
  near(a.Pd / a.Sd, 0.9, 1e-12, 'cosφ korunur');
});

test('belge vakası: 11 + 5,5 + 4 kW motor, en büyük × 1,25 → 23,25 kW', () => {
  const a = D.applyRule(SAMPLE.rules.motor, [{ P: 11, cos: 0.85 }, { P: 5.5, cos: 0.85 }, { P: 4, cos: 0.85 }]);
  near(a.Pd, 11 * 1.25 + 5.5 + 4, 1e-12);
  near(a.Pd, 23.25, 1e-12);
  // adetli satır: 2 × 7,5 kW tek satırda → en büyük birim 7,5 kW
  const b = D.applyRule({ method: 'largestMotor', largest: 1.25, factor: 0.5 }, [{ P: 15, units: 2 }, { P: 4 }]);
  near(b.Pd, 7.5 * 1.25 + (19 - 7.5) * 0.5, 1e-12);
});

test('adede göre ve kademe yardımcıları; sınırlı son kademe ötesi son katsayı', () => {
  const steps = [{ upTo: 1, factor: 1 }, { upTo: 4, factor: 0.8 }, { upTo: null, factor: 0.5 }];
  assert.equal(D.countFactor(steps, 1), 1);
  assert.equal(D.countFactor(steps, 3), 0.8);
  assert.equal(D.countFactor(steps, 12), 0.5);
  assert.equal(D.countFactor([{ upTo: 2, factor: 0.9 }], 7), 0.9);
  const a = D.applyRule({ method: 'byCount', steps }, [{ P: 3, units: 2 }, { P: 2 }]);
  assert.equal(a.n, 3);
  near(a.Pd, 5 * 0.8, 1e-12);
  // tiered: 10 → 5·1 + 5·0,5 (son kademe sınırlı: 8'in ötesi de 0,5)
  near(D.tiered([{ upTo: 5, factor: 1 }, { upTo: 8, factor: 0.5 }], 10).value, 5 + 5 * 0.5, 1e-12);
  near(D.tiered([], 7).value, 7, 1e-12);
});

test('kademe metni ayrıştırma ve biçimleme', () => {
  assert.deepEqual(D.parseSteps('8:0,6; *:0,4'), [{ upTo: 8, factor: 0.6 }, { upTo: null, factor: 0.4 }]);
  assert.deepEqual(D.parseSteps('2=100%\n∞=65%'), [{ upTo: 2, factor: 1 }, { upTo: null, factor: 0.65 }]);
  assert.equal(D.formatSteps([{ upTo: 8, factor: 0.6 }, { upTo: null, factor: 0.4 }]), '8:0,6; *:0,4');
  assert.throws(() => D.parseSteps('abc'), /anlaşılamadı/);
  assert.throws(() => D.parseSteps('-1:0,5'), /pozitif/);
});

test('profil doğrulama: hazır profiller geçerli ve "kullanıcı doğrulamalı"; hatalı profiller reddedilir', () => {
  assert.deepEqual(D.BUILTIN_PROFILES.map((p) => p.id), ['tr-ic-tesisler', 'genel-sabit', 'ornek-kullanici']);
  for (const p of D.BUILTIN_PROFILES) { assert.equal(p.verify, true, p.id); assert.ok(p.source.length > 20, p.id); assert.ok(p.builtin); }
  assert.equal(TR.status, 'kullanici-dogrulamali');
  assert.equal(SAMPLE.status, 'kurgusal');
  const bad = D.validateProfile({ id: 'x', name: 'X', rules: { priz: { method: 'zzz' }, konut: { method: 'byLoad', steps: [{ upTo: 8, factor: 0.6 }, { upTo: 4, factor: 0.4 }] } } });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => /bilinmeyen yöntem/.test(e)));
  assert.ok(bad.errors.some((e) => /artan/.test(e)));
  const w = D.validateProfile({ id: 'k1', name: 'K', rules: { uzay: { method: 'constant', factor: 1 }, priz: { method: 'byCount', steps: [{ upTo: 3, factor: 0.9 }] } } });
  assert.equal(w.ok, true);
  assert.ok(w.warnings.some((x) => /uzay/.test(x)));
  assert.ok(w.warnings.some((x) => /son kademe sınırlı/.test(x)));
  assert.equal(D.validateProfile({ id: 'yok', name: 'Y', rules: {} }).ok, false);
  assert.equal(D.validateProfile([]).ok, false);
  assert.equal(D.validateProfile({ id: 'a', name: 'A', rules: { priz: { method: 'constant', factor: 5 } } }).ok, false);
  assert.equal(D.findProfile('yok'), null);
  assert.equal(D.findProfile('tr-ic-tesisler', [{ id: 'tr-ic-tesisler', name: 'gölge' }]).name, 'gölge', 'kullanıcı listesi önce');
});

test('sınıflandırma: tali, satır/pano sınıfı, açıklama, devre türü', () => {
  assert.equal(D.classify({ virtual: true, desc: 'Asansör' }), 'tali');
  assert.equal(D.classify({ desc: 'Priz', loadClass: 'mutfak' }), 'mutfak');
  assert.equal(D.classify({ desc: 'Priz' }, { panelClass: 'konut' }), 'konut');
  assert.equal(D.classify({ desc: 'ASANSÖR MOTORU', kind: 'motor' }), 'asansor');
  assert.equal(D.classify({ desc: 'Klima', kind: 'diger' }), 'hvac');
  assert.equal(D.classify({ desc: 'Fan coil grubu' }), 'hvac');
  assert.equal(D.classify({ desc: 'Bulaşık makinesi' }), 'mutfak');
  assert.equal(D.classify({ desc: 'Termosifon' }), 'isitma');
  assert.equal(D.classify({ desc: 'Yedek' }), 'yedek');
  assert.equal(D.classify({ desc: 'Aydınlatma' }), 'aydinlatma');
  assert.equal(D.classify({ desc: 'Pompa' }), 'motor');
  assert.equal(D.classify({ desc: 'x', kind: 'priz' }), 'priz');
  assert.equal(D.classify({ desc: 'Bilinmeyen' }), 'diger');
});

test('kanca yokken computePanel eski davranış: Pt = Pk·ks, demand alanı yok', () => {
  const pn = examplePanel();
  const r = computePanel(pn);
  near(r.Pt, r.Pk * 0.7, 1e-12);
  assert.equal('demand' in r, false);
});

test('tüm sınıflarda ks ile aynı sabit katsayı → sonuç ks yoluyla aynı (cosφ, It, Imax, ana şalter)', () => {
  const pn = examplePanel();
  const ref = computePanel(pn);
  const rules = Object.fromEntries(Object.keys(D.LOAD_CLASSES).map((c) => [c, { method: 'constant', factor: 0.7 }]));
  const prof = D.validateProfile({ id: 'k07', name: 'Sabit 0,7', rules }).profile;
  const off = setPanelDemand(D.makePanelDemandHook({ profileFor: () => prof }));
  try {
    const r = computePanel(pn);
    assert.ok(r.demand);
    near(r.Pt, ref.Pt, 1e-9); near(r.cos, ref.cos, 1e-12); near(r.It, ref.It, 1e-9); near(r.Imax, ref.Imax, 1e-9);
    assert.equal(r.main, ref.main);
    near(r.demand.k, 0.7, 1e-12);
    assert.equal(r.demand.useKs, false);
    // profil kancası null dönerse eski yol
    const off2 = setPanelDemand(() => null);
    assert.equal('demand' in computePanel(pn), false);
    off2();
    // hatalı kanca yok sayılır
    const off3 = setPanelDemand(() => { throw new Error('x'); });
    const w = console.warn; console.warn = () => {};
    try { assert.equal(computePanel(pn).Pt, ref.Pt); } finally { console.warn = w; off3(); }
  } finally { off(); }
  assert.equal('demand' in computePanel(pn), false, 'kayıt kaldırıldı');
});

test('TR profili: daire panosu (sınıf konut) 12 kW kurulu → 6,4 kW, cetvel CSV etkin katsayıyı yazar', () => {
  const pn = { ...examplePanel(), name: 'D1', ks: 0.7, demand: { cls: 'konut' }, circuits: [
    { no: '1', desc: 'Aydınlatma', phase: 'L1', P: 2, cos: 1, L: 10, S: 1.5, curve: 'B' },
    { no: '2', desc: 'Priz', phase: 'L2', P: 4, cos: 1, L: 10, S: 2.5, curve: 'B' },
    { no: '3', desc: 'Fırın', phase: 'L3', P: 6, cos: 1, L: 10, S: 2.5, curve: 'B', loadClass: 'konut' },
  ] };
  const off = setPanelDemand(D.makePanelDemandHook(D.hookOptions({ profile: 'tr-ic-tesisler' }, [pn])));
  try {
    const r = computePanel(pn);
    near(r.Pk, 12, 1e-12);
    near(r.Pt, 6.4, 1e-9);
    assert.equal(r.demand.classes.length, 1);
    assert.equal(r.demand.classes[0].cls, 'konut');
    near(r.It, (6.4 * 1000) / (Math.sqrt(3) * 400 * 1), 1e-9);
    // en yüklü faz L3 = 6 kW · k (6,4/12) / 230 V
    near(r.Imax, (6 * (6.4 / 12) * 1000) / 230, 1e-9);
    const csv = panelCsv(pn);
    assert.match(csv, /"Eşzamanlılık";"0,533 \(talep profili: TR iç tesisler/);
    // ks ek çarpan açık: 6,4 · 0,7
    const off2 = setPanelDemand(D.makePanelDemandHook(D.hookOptions({ profile: 'tr-ic-tesisler', useKs: true }, [pn])));
    near(computePanel(pn).Pt, 6.4 * 0.7, 1e-9);
    off2();
  } finally { off(); }
});

test('proje: tali pano adedi (daire sayısı) "adede göre" kuralı, pano bazında "yok" seçimi, yük özeti ve trafo', () => {
  const flat = (name, P) => ({ ...examplePanel(), name, parent: 'KOLON', ks: 1, demand: { units: 2 }, circuits: [{ no: '1', desc: 'Priz', phase: '3F', P, cos: 1, L: 10, S: 4, curve: 'C' }] });
  const list = [
    { ...examplePanel(), name: 'KOLON', ks: 0.7, circuits: [] },
    flat('D1', 6), flat('D2', 6),
  ];
  list[1].demand.profile = 'yok';
  list[2].demand.profile = 'yok';
  // kurgusal profil: tali adede göre (1:1, 4:0,8 …); iki tali × 2 adet = 4 → 0,8
  const st = { profile: 'ornek-kullanici' };
  const off = setPanelDemand(D.makePanelDemandHook(D.hookOptions(st, list)));
  try {
    const res = computeProject(list, null);
    const d1 = res.get('D1'), k = res.get('KOLON');
    assert.equal('demand' in d1, false, 'D1 "yok": eski ks yolu');
    near(d1.Pt, 6, 1e-9);
    assert.equal(k.demand.classes[0].cls, 'tali');
    assert.equal(k.demand.classes[0].n, 4);
    near(k.Pt, 12 * 0.8, 1e-6);
    const sum = D.loadSummary(list, res, { buildingFactor: 0.9 });
    assert.deepEqual(sum.panels.map((p) => [p.name, p.depth]), [['KOLON', 0], ['D1', 1], ['D2', 1]]);
    near(sum.panels[0].installed, 12, 1e-9);
    near(sum.panels[0].installedOwn, 0, 1e-12);
    assert.equal(sum.panels[0].method, 'profil');
    assert.equal(sum.panels[1].method, 'ks');
    near(sum.building.Pd, 9.6 * 0.9, 1e-6);
    near(sum.building.I, (sum.building.Sd * 1000) / (Math.sqrt(3) * 400), 1e-9);
    assert.ok(sum.byClass.some((c) => c.cls === 'priz' && Math.abs(c.installed - 12) < 1e-9));
    const t = D.transformerForDemand(sum, { reserve: 20, maxLoading: 100 });
    assert.ok(t.ok && t.Sr >= sum.building.Sd * 1.2);
    assert.equal(t.kd, 1);
    const csv = D.summaryCsv(sum);
    assert.ok(csv.startsWith('﻿'));
    assert.match(csv, /"KOLON";"kaynak"/);
    assert.match(csv, /Tali pano beslemesi/);
    // proje varsayılanı yok, pano seçimi yok → hiçbir panoda profil yok
    const off2 = setPanelDemand(D.makePanelDemandHook(D.hookOptions({ profile: '' }, list)));
    assert.equal('demand' in computeProject(list, null).get('KOLON'), false);
    off2();
  } finally { off(); }
  assert.equal(D.transformerForDemand({ building: { Sd: 0 } }), null);
});

test('kayıp hesabı pano besleme akımı etkin katsayıyla (k = Pt/Pk) hesaplanır', () => {
  const pn = { ...examplePanel(), name: 'P1', ks: 0.7 };
  const list = [pn];
  const st = fillDefaults({ includeTrafo: false });
  const res0 = computeProject(list, null);
  const base = networkLosses(list, res0, st);
  const I0 = base.items.find((i) => i.kind === 'main').I;
  // fazın kVA'sı: L1 0,8/0,95 · L2 2/0,9 · L3 2,5/0,85 (en büyük) + üç fazlı motor payı 5,5/0,89/0,85/3
  const SL3 = 2.5 / 0.85 + 5.5 / 0.89 / 0.85 / 3;
  near(I0, (SL3 * 0.7 * 1000) / 230, 1e-9, 'eski yol: ks');
  const off = setPanelDemand(D.makePanelDemandHook({ profileFor: () => GEN }));
  try {
    const res = computeProject(list, null);
    const r = res.get('P1');
    assert.ok(r.demand);
    assert.notEqual(+r.demand.k.toFixed(6), 0.7);
    const net = networkLosses(list, res, st);
    const I1 = net.items.find((i) => i.kind === 'main').I;
    near(I1, (SL3 * (r.Pt / r.cos / r.Sk) * 1000) / 230, 1e-9, 'profil: etkin k');
    near(I1, r.Imax, 1e-9, 'panel.js en yüklü faz akımıyla aynı');
  } finally { off(); }
});
