// Kayıplar (2c-9) gözden geçirme düzeltmeleri için gerileme testleri.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../src/losses.js';
import { REFS as SREFS } from '../src/net/sources.js';
import { examplePanel, computeProject } from '../src/panel.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);

test('RDF tali pano besleme (sanal) satırlarına uygulanmaz; gerçek devrelere uygulanır', () => {
  const a = examplePanel(); a.name = 'ADP';
  const b = examplePanel(); b.name = 'TP-2'; b.parent = 'ADP'; b.feeder = { cable: 'NYY 5x10', L: 40, S: 10, mat: 'Cu', n: 1 };
  const list = [a, b];
  const res = computeProject(list, null);
  const vrow = res.get('ADP').rows.find((r) => r.virtual && r.no === '→TP-2');
  assert.ok(vrow && vrow.I > 0, 'sanal satırın talep akımı var');
  const st = L.fillDefaults({ thetaMode: 'fixed', theta: 70, rdf: 0.5 });
  const r = L.networkLosses(list, res, st, {});
  const r1 = L.networkLosses(list, res, L.fillDefaults({ thetaMode: 'fixed', theta: 70, rdf: 1 }), {});
  const v = r.circuits.find((c) => c.no === '→TP-2');
  near(v.I, vrow.I, 1e-12, 'sanal satır akımı RDF ile küçültülmez');
  near(v.Pcable, r1.circuits.find((c) => c.no === '→TP-2').Pcable, 1e-9, 'sanal satır kablo kaybı RDF\'den bağımsız');
  near(v.Pload, (+vrow.Pel || +vrow.P) * 1000, 1e-9);
  // gerçek devre: I = 0,5·Ib
  const real = r.circuits.find((c) => !c.virtual && c.panel === 'ADP');
  const rr = res.get('ADP').rows.find((x) => String(x.no) === real.no && !x.virtual);
  near(real.I, rr.I * 0.5, 1e-12, 'gerçek devrede RDF uygulanır');
  // kök besleme RDF'den bağımsız
  near(r.items.find((i) => i.key === 'f:ADP').P, r1.items.find((i) => i.key === 'f:ADP').P, 1e-9);
});

test('profileFactors: en büyük f ≤ 1 iken normalize edilmez; > 1 iken edilir', () => {
  const a = L.profileFactors([{ h: 8760, f: 0.5 }]);
  near(a.LF, 0.5, 1e-12); near(a.LLF, 0.25, 1e-12); assert.equal(a.normalized, false);
  // 4000·0,6 + 4760·0,3 = 3828 → LF; 4000·0,36 + 4760·0,09 = 1868,4 → LLF
  const b = L.profileFactors([{ h: 4000, f: 0.6 }, { h: 4760, f: 0.3 }]);
  near(b.LF, 3828 / 8760, 1e-12); near(b.LLF, 1868.4 / 8760, 1e-12); assert.equal(b.normalized, false);
  // tam yük basamağı olan profil değişmez
  const c = L.profileFactors([{ h: 4380, f: 1 }, { h: 4380, f: 0.5 }]);
  near(c.LLF, 0.625, 1e-12); assert.equal(c.normalized, false);
  // mutlak değerler (kW) normalize edilir
  const d = L.profileFactors([{ h: 4380, f: 200 }, { h: 4380, f: 100 }]);
  near(d.LF, 0.75, 1e-12); assert.equal(d.normalized, true);
  near(L.loadFactors({ mode: 'profile', profile: [{ h: 8760, f: 0.5 }] }).LLF, 0.25, 1e-12);
});

test('atıflar: 60 °C kauçuk Tablo 52.1\'e atfedilmez; PEI belgesi IEC TS 60076-20', () => {
  assert.match(L.REFS.insulation, /Tablo 52\.1 \(PVC, XLPE\/EPR/);
  assert.match(L.REFS.insulation, /60 °C kauçuk: IEC 60245/);
  assert.match(SREFS.pei, /^IEC TS 60076-20:2017/);
  assert.equal(L.THETA_MAX.R60, 60);
});
