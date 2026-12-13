// Ağ dışa aktarıcıları (src/export/net/*): metin yapısı + ANLAM denetimi. Üretilen OpenDSS betiği ve MATPOWER case'i
// test içinde yeniden okunup bağımsız çözülür; VoltCAD çözümüyle aynı gerilimler beklenir (hedef araçlar kurulu olmadan
// dışa aktarılan bilginin eksiksiz ve doğru birimli olduğunu gösterir). pandapower betiği: gömülü vcnet birebir, Python
// sözdizimi (python varsa) denetlenir. Tüm ağlar KURGUSALDIR.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as X from '../src/net/cmatrix.js';
import { solveLoadFlow, summarize } from '../src/net/loadflow.js';
import { SparseBuilder, luFactor, luSolve } from '../src/net/sparse.js';
import { CVec } from '../src/net/cplx.js';
import { buildNetModel } from '../src/net/model.js';
import { buildVcnet, safeName, namer, fnum, vcnetSummary } from '../src/export/net/core.js';
import { exportNet, vcnetFromModel, formatKey, NET_FORMATS, toDss, toMatpower, toPandapower } from '../src/export/net/index.js';
import { buildingProject, buildingNet } from './netmodel-fixtures.js';
import { python } from './_env.js';

const { C } = X;
const SQ3 = Math.sqrt(3), E0 = 400 / SQ3;

/** Dengeli (yalnız 3F yük), iki kaynaklı gözlü kurgusal ağ — MATPOWER pozitif bileşen modeliyle birebir karşılaştırılabilir */
function balancedNet() {
  return {
    nodes: ['S1', 'A', 'B', 'C', 'D'].map((id) => ({ id, Un: 400 })),
    sources: [{ id: 'S1', E: E0 * 1.02, Z: C(0.002, 0.01), meta: { kind: 'mvtrafo' } }],
    branches: [
      { id: 'a', a: 'S1', b: 'A', Z: C(0.01, 0.004) },
      { id: 'b', a: 'A', b: 'B', Z: C(0.03, 0.005) },
      { id: 'c', a: 'B', b: 'C', Z: C(0.04, 0.006) },
      { id: 'd', a: 'A', b: 'D', Z: C(0.02, 0.003) },
      { id: 'm', a: 'D', b: 'C', Z: C(0.05, 0.004) },
    ],
    loads: [
      { id: 'yB', node: 'B', conn: '3F', P: 40, Q: 15, model: 'P', Unom: 400 },
      { id: 'yC', node: 'C', conn: '3F', P: 30, Q: 10, model: 'Z', Unom: 400 },
      { id: 'yD', node: 'D', conn: '3F', P: 25, Q: 12, model: 'P', Unom: 400 },
    ],
  };
}

// ---------------------------------------------------------------- MATPOWER okuyucu + bağımsız pozitif bileşen çözücü
function parseMpc(text) {
  const mat = (name) => {
    const m = text.match(new RegExp(`mpc\\.${name} = \\[([\\s\\S]*?)\\];`));
    return m ? m[1].split(';').map((r) => r.trim()).filter(Boolean).map((r) => r.split(/\s+/).map(Number)) : [];
  };
  const names = (text.match(/mpc\.bus_name = \{([\s\S]*?)\};/)?.[1] || '').match(/'([^']*)'/g)?.map((s) => s.slice(1, -1)) || [];
  return { baseMVA: +text.match(/mpc\.baseMVA = ([^;]+);/)[1], bus: mat('bus'), gen: mat('gen'), branch: mat('branch'), names };
}
/** Tek salınım barası, PQ yükler + şönt; örtük Z-bus sabit nokta (sparse LU) */
function solveMpc(mpc) {
  const n = mpc.bus.length, id = new Map(mpc.bus.map((r, i) => [r[0], i]));
  const slack = mpc.bus.findIndex((r) => r[1] === 3);
  const live = mpc.bus.map((r) => r[1] !== 4);
  const unk = [], pos = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) if (i !== slack && live[i]) { pos[i] = unk.length; unk.push(i); }
  const B = new SparseBuilder(unk.length), toS = [];
  const stamp = (i, j, y) => {
    for (const [a, b, s] of [[i, i, 1], [j, j, 1], [i, j, -1], [j, i, -1]]) {
      if (pos[a] >= 0 && pos[b] >= 0) B.add(pos[a], pos[b], s * y[0], s * y[1]);
      else if (pos[a] >= 0 && b === slack) toS.push([pos[a], s * y[0], s * y[1]]);
    }
  };
  for (const r of mpc.branch) {
    const d = r[2] ** 2 + r[3] ** 2;
    stamp(id.get(r[0]), id.get(r[1]), [r[2] / d, -r[3] / d]);
  }
  for (let i = 0; i < n; i++) if (pos[i] >= 0) { const r = mpc.bus[i]; if (r[4] || r[5]) B.add(pos[i], pos[i], r[4] / mpc.baseMVA, r[5] / mpc.baseMVA); }
  const F = luFactor(B.toCSC());
  const g = mpc.gen.find((r) => r[0] === mpc.bus[slack][0]);
  const Vs = X.polarDeg(g[5], mpc.bus[slack][8]);
  let V = unk.map(() => C(Vs.re, Vs.im));
  for (let it = 0; it < 200; it++) {
    const b = new CVec(unk.length);
    unk.forEach((i, k) => {
      const r = mpc.bus[i], S = C(-r[2] / mpc.baseMVA, -r[3] / mpc.baseMVA); // enjeksiyon = −yük
      const I = X.conj(X.div(S, V[k]));
      b.re[k] += I.re; b.im[k] += I.im;
    });
    for (const [k, gr, gi] of toS) { b.re[k] -= gr * Vs.re - gi * Vs.im; b.im[k] -= gr * Vs.im + gi * Vs.re; }
    const x = luSolve(F, b);
    let d = 0;
    V = unk.map((_, k) => { const v = C(x.re[k], x.im[k]); d = Math.max(d, X.abs(X.sub(v, V[k]))); return v; });
    if (d < 1e-13) break;
  }
  const out = new Map();
  out.set(mpc.names[slack], Vs);
  unk.forEach((i, k) => out.set(mpc.names[i], V[k]));
  return out;
}

test('MATPOWER: yapı (bus/gen/branch, bus_name), salınım barası, iç bara; yeniden okunan case aynı gerilimleri verir', () => {
  const net = balancedNet();
  const R = solveLoadFlow(net, { tol: 1e-12, maxIt: 300 });
  assert.ok(R.converged);
  const V = buildVcnet({ net, R, name: 'dengeli ağ' });
  const txt = toMatpower(V);
  assert.match(txt, /^function mpc = dengeli_ag\n/);
  assert.match(txt, /mpc\.version = '2';/);
  const mpc = parseMpc(txt);
  assert.equal(mpc.bus.length, 6); // 5 bara + kaynak iç barası
  assert.equal(mpc.bus.filter((r) => r[1] === 3).length, 1);
  assert.equal(mpc.gen.length, 1);
  assert.equal(mpc.branch.length, 6); // 5 dal + kaynak iç empedansı
  assert.equal(mpc.names.length, 6);
  assert.ok(mpc.names.includes('V_S1_E'));
  // sabit empedans yükü Gs/Bs'e, sabit güç Pd/Qd'ye
  const iC = mpc.names.indexOf('C');
  assert.equal(mpc.bus[iC][2], 0);
  assert.ok(Math.abs(mpc.bus[iC][4] - 0.03) < 1e-12 && Math.abs(mpc.bus[iC][5] + 0.01) < 1e-12);
  const sol = solveMpc(mpc);
  const S = summarize(R);
  for (const k of ['A', 'B', 'C', 'D']) {
    const vc = S.nodes.get(k).V[0]; // L1-N fazörü
    const vm = X.scale(sol.get(k), (0.4e3 / SQ3));
    assert.ok(X.abs(X.sub(vc, vm)) < 1e-6 * 230, `${k}: VoltCAD ${X.fmtPolar(vc, 5)} / MATPOWER ${X.fmtPolar(vm, 5)}`);
  }
});

test('MATPOWER: çok kaynak (PV + Pg sonuçtan), yalıtılmış kaynak type 4, sıfır empedans x = 1e-6, 1F yük toplama notu', () => {
  const M = buildNetModel({ project: buildingProject(), net: buildingNet() });
  const V = vcnetFromModel({ M, name: 'bina' });
  const mpc = parseMpc(toMatpower(V));
  assert.equal(mpc.bus.filter((r) => r[1] === 3).length, 1);
  assert.equal(mpc.bus.filter((r) => r[1] === 2).length, 1); // TR2 iç barası
  assert.equal(mpc.bus[mpc.names.indexOf('SRC_G1')][1], 4); // G1 normalde açık
  assert.equal(mpc.gen.length, 2);
  assert.ok(mpc.gen[1][1] > 0); // Pg = VoltCAD EMK gücü
  assert.ok(mpc.branch.some((r) => r[2] === 0 && r[3] === 1e-6));
  assert.match(toMatpower(V), /Tek fazlı yükler bara başına dengeli eşdeğere toplandı/);
});

// ---------------------------------------------------------------- OpenDSS okuyucu (yazdığımız alt küme) → aynı ağ
function parseDss(text) {
  const props = (s) => {
    const o = {};
    for (const m of s.matchAll(/(\w+)=(\[[^\]]*\]|\S+)/g)) o[m[1].toLowerCase()] = m[2];
    return o;
  };
  const busOf = (s) => s.split('.')[0];
  const nodes = new Map(), sources = [], branches = [], loads = [];
  const node = (b) => { if (!nodes.has(b)) nodes.set(b, { id: b, Un: 400 }); };
  const mat = (s) => s.replace(/[[\]|]/g, ' ').trim().split(/\s+/).map(Number);
  for (const raw of text.split('\n')) {
    const line = raw.replace(/!.*$/, '').trim();
    const m = line.match(/^New (\w+)\.(\S+)\s+(.*)$/i);
    if (!m) continue;
    const [, cls, name, rest] = m, p = props(rest);
    if (/^(Circuit|Vsource)$/i.test(cls)) {
      const b = busOf(p.bus1); node(b);
      const E = X.polarDeg((+p.pu * +p.basekv * 1000) / SQ3, +p.angle);
      sources.push({ id: b, name, E: [0, -120, 120].map((d) => X.mul(E, X.polarDeg(1, d))), Z: C(+p.r1, +p.x1) });
    } else if (/^Line$/i.test(cls)) {
      const a = busOf(p.bus1), b = busOf(p.bus2); node(a); node(b);
      if (p.switch === 'yes') { branches.push({ id: name, a, b, Z: C(), Zn: C() }); continue; }
      const r = mat(p.rmatrix), x = mat(p.xmatrix);
      branches.push({ id: name, a, b, Z: C(r[0], x[0]), Zn: C(r[9], x[9]) });
    } else if (/^Load$/i.test(cls)) {
      const parts = p.bus1.split('.'), b = parts[0]; node(b);
      const conn = p.conn === 'delta' ? '3F' : ['L1', 'L2', 'L3'][+parts[1] - 1];
      loads.push({ id: name, node: b, conn, P: +p.kw, Q: +p.kvar, model: { 1: 'P', 2: 'Z', 5: 'I' }[p.model], Unom: +p.kv * 1000 });
      assert.equal(p.vminpu, '0.5');
    }
  }
  return { nodes: [...nodes.values()], sources, branches, loads };
}

test('OpenDSS: betik yapısı (Circuit, Vsource, 4 iletkenli Line, Load modelleri, VoltageBases, Solve)', () => {
  const M = buildNetModel({ project: buildingProject(), net: buildingNet() });
  const V = vcnetFromModel({ M, name: 'Örnek Bina' });
  const t = toDss(V);
  assert.match(t, /^! VoltCAD ağ dışa aktarımı — OpenDSS betiği/);
  assert.match(t, /\nClear\n/);
  assert.match(t, /\nNew Circuit\.Ornek_Bina basekv=0\.4 pu=1 angle=0 phases=3 bus1=TR\.1\.2\.3 /);
  assert.match(t, /\nNew Vsource\.V_SRC_TR2 /);
  assert.ok(!/Vsource\.V_SRC_G1/.test(t), 'devre dışı jeneratör yazılmamalı');
  assert.match(t, /New Line\.L_I_TR_ADP_A phases=4 bus1=TR\.1\.2\.3\.0 bus2=P_ADP_A\.1\.2\.3\.4 length=1 units=none rmatrix=\[/);
  assert.match(t, /New Line\.L_I_TR2 phases=4 .* switch=yes/);
  assert.match(t, /New Load\.Y_C_TP_1_1 phases=1 bus1=C_TP_1_1\.1\.4 conn=wye kV=0\.23\d* kW=2 /);
  assert.match(t, /New Load\.Y_C_ADP_A_1 phases=3 bus1=C_ADP_A_1\.1\.2\.3 conn=delta kV=0\.4 kW=10 /);
  assert.match(t, /\nSet VoltageBases=\[0\.4\]\nCalcVoltageBases\n/);
  assert.match(t, /\nSolve\n/);
  assert.ok(!/\.\d+\.\d+\.\d+\.\d+\.\d/.test(t.replace(/=\S+/g, '')), 'düğüm listesi biçimi');
  // adlarda yalnız izinli karakterler
  for (const m of t.matchAll(/New \w+\.(\S+)/g)) assert.match(m[1], /^[A-Za-z][A-Za-z0-9_]*$/);
  assert.equal(toDss(V, { solve: false }).includes('\nSolve\n'), false);
});

test('OpenDSS: yeniden okunan betik (dengesiz 4 iletkenli) VoltCAD ile aynı gerilimleri verir', () => {
  const net = {
    nodes: ['S', 'A', 'B', 'C'].map((id) => ({ id, Un: 400 })),
    sources: [{ id: 'S', E: E0, Z: C(0.002, 0.008) }],
    branches: [
      { id: 'a', a: 'S', b: 'A', Z: C(0.01, 0.004), Zn: C(0.02, 0.004) },
      { id: 'b', a: 'A', b: 'B', Z: C(0.05, 0.006), Zn: C(0.05, 0.006) },
      { id: 'c', a: 'A', b: 'C', Z: C(0.08, 0.007), Zn: C(0.12, 0.007) },
    ],
    loads: [
      { id: 'l1', node: 'B', conn: 'L1', P: 6, Q: 2, model: 'P', Unom: 230 },
      { id: 'l2', node: 'B', conn: 'L2', P: 3, Q: 1, model: 'I', Unom: 230 },
      { id: 'l3', node: 'C', conn: 'L3', P: 4, Q: 0.5, model: 'Z', Unom: 230 },
      { id: 'l4', node: 'C', conn: '3F', P: 12, Q: 5, model: 'P', Unom: 400 },
    ],
  };
  const R0 = solveLoadFlow(net, { tol: 1e-12, maxIt: 300, diversity: false });
  const V = buildVcnet({ net, R: R0, name: 'dengesiz' });
  const back = parseDss(toDss(V));
  assert.equal(back.sources.length, 1);
  assert.equal(back.branches.length, 3);
  assert.equal(back.loads.length, 4);
  const R1 = solveLoadFlow(back, { tol: 1e-12, maxIt: 300, diversity: false });
  const S0 = summarize(R0), S1 = summarize(R1);
  for (const [id, key] of [['A', 'A'], ['B', 'B'], ['C', 'C']]) {
    const a = S0.nodes.get(id), b = S1.nodes.get(key);
    for (let c = 0; c < 3; c++) assert.ok(X.abs(X.sub(a.V[c], b.V[c])) < 1e-6, `${id} V${c + 1}`);
    assert.ok(X.abs(X.sub(a.Vn, b.Vn)) < 1e-6, `${id} Vn`);
  }
});

test('pandapower: betik gömülü vcnet ile birebir; create_* çağrıları; python varsa sözdizimi geçerli', () => {
  const M = buildNetModel({ project: buildingProject(), net: buildingNet() });
  const V = vcnetFromModel({ M, name: "Bina 'A'" });
  const t = toPandapower(V);
  const m = t.match(/VCNET = json\.loads\(r'''\n([\s\S]*?)\n'''\)/);
  assert.ok(m, 'gömülü JSON');
  assert.deepEqual(JSON.parse(m[1]), JSON.parse(JSON.stringify(V)));
  assert.ok(!m[1].includes("'"), 'tek tırnak kaçışlı');
  for (const s of ['pp.create_empty_network', 'pp.create_bus', 'pp.create_ext_grid', 'pp.create_line_from_parameters', 'pp.create_switch', 'pp.create_load', 'pp.create_asymmetric_load', 'pp.runpp(net)', 'pp.runpp_3ph(net)', 'pp.to_json']) assert.ok(t.includes(s), s);
  const dir = mkdtempSync(join(tmpdir(), 'vcnet-'));
  try {
    const f = join(dir, 'ag.py');
    writeFileSync(f, t, 'utf-8');
    const PYC = python();
    if (!PYC) return; // python yok: yalnız metin denetimi
    const py = spawnSync(PYC, ['-I', '-c', "import sys, ast; ast.parse(open(sys.argv[1], encoding='utf-8').read())", f], { encoding: 'utf-8' });
    if (py.error || py.status == null) return; // python yok: yalnız metin denetimi
    assert.equal(py.status, 0, py.stderr);
    // pandapower kurulu değilse betik nazikçe çıkar (kuruluysa çözer ve tabloyu yazar)
    const r = spawnSync(PYC, ['-I', f], { encoding: 'utf-8', timeout: 120000 });
    assert.equal(r.status, 0, r.stderr);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('çekirdek: ad sadeleştirme, benzersizlik (harf duyarsız), sayı biçimi, özet, biçim seçici', () => {
  assert.equal(safeName('ADP-A/→TP-1'), 'ADP_A_TP_1');
  assert.equal(safeName('Çığ Şöför Ünü'), 'Cig_Sofor_Unu');
  assert.equal(safeName('1. kat'), 'b_1_kat');
  assert.equal(safeName('***'), 'x');
  const k = namer();
  assert.equal(k('ABC'), 'ABC');
  assert.equal(k('abc'), 'abc_2');
  assert.equal(k('a.b'), 'a_b');
  assert.equal(fnum(0.1 + 0.2), '0.3');
  assert.equal(fnum(400), '400');
  assert.equal(fnum(NaN), '0');
  assert.equal(fnum(1.23e-7), '1.23e-7');
  const M = buildNetModel({ project: buildingProject(), net: buildingNet() });
  const V = vcnetFromModel({ M, results: false });
  assert.equal(V.results, null);
  const s = vcnetSummary(V);
  assert.equal(s.sources, 3);
  assert.equal(s.loads, 7);
  assert.deepEqual(s.kV, [0.4]);
  assert.ok(s.zero >= 1);
  assert.equal(formatKey('OPENDSS'), 'dss');
  assert.equal(formatKey('pp'), 'pandapower');
  assert.equal(formatKey('MATPOWER'), 'matpower');
  assert.equal(formatKey('json'), 'vcnet');
  assert.equal(formatKey('xyz'), null);
  assert.throws(() => exportNet('xyz', V), /Bilinmeyen/);
  for (const f of Object.keys(NET_FORMATS)) { const e = exportNet(f, V); assert.ok(e.text.length > 200 && e.ext && e.mime, f); }
  assert.deepEqual(JSON.parse(exportNet('vcnet', V).text), JSON.parse(JSON.stringify(V)));
  assert.throws(() => buildVcnet({}), /net/);
});

test('vcnet: sonuçlar (bara gerilimleri, kaynak gücü) ve işletme modu; enerjisiz bara işaretli', () => {
  const M = buildNetModel({ project: buildingProject(), net: buildingNet() });
  const V = vcnetFromModel({ M });
  assert.ok(V.results.converged);
  const a = V.results.buses.P_ADP_A;
  assert.equal(a.V.length, 3);
  assert.ok(a.V[0][0] > 220 && a.V[0][0] < 232);
  assert.ok(V.results.sources.V_TR.P > 0);
  assert.ok(V.mode);
  assert.ok(V.buses.every((b) => typeof b.energized === 'boolean'));
  assert.equal(V.sources.find((s) => s.key === 'V_SRC_G1').connected, false);
  assert.equal(V.sources.find((s) => s.key === 'V_SRC_G1').ideal, true);
});
