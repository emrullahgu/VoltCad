// 2e-3 inceleme düzeltmeleri: (1) ks (eşzamanlılık) açıkken dışa aktarılan ağ ile gömülü sonuçların tutarlılığı,
// (2) sıfır empedanslı süper düğümde iki ideal kaynak arasında Y-bus / süpürme akım paylaşımı aynı kural,
// (3) kullanıcı adlarının (işletme modu, başlık) .py belge dizesini / .dss / .m yorum satırlarını bozmaması.
// Tüm ağlar KURGUSALDIR.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as X from '../src/net/cmatrix.js';
import { solveLoadFlow, summarize, runLoadFlow, normalizeLfSettings } from '../src/net/loadflow.js';
import { solveLoadFlowY } from '../src/net/lfybus.js';
import { buildNetModel } from '../src/net/model.js';
import { buildVcnet } from '../src/export/net/core.js';
import { vcnetFromModel, toDss, toMatpower, toPandapower } from '../src/export/net/index.js';
import { pyDoc } from '../src/export/net/pandapower.js';
import { buildingProject, buildingNet } from './netmodel-fixtures.js';
import { python } from './_env.js';

const { C } = X;
const E0 = 400 / Math.sqrt(3);
const model = () => buildNetModel({ project: buildingProject(), net: buildingNet() });

test('ks açık (varsayılan): gömülü sonuçlar yazılan (ks\'siz) ağın çözümüdür; notlar ve bayrak', () => {
  assert.equal(normalizeLfSettings({}).diversity, true);
  const M = model();
  const L = runLoadFlow({ M });
  assert.ok(L.net.nodes.some((n) => +n.ks > 0 && +n.ks !== 1), 'fikstürde ks ≠ 1 baralar');
  const V = vcnetFromModel({ M, L });
  // dış aracın çözeceği ağ: aynı net, ks'siz
  const Rf = solveLoadFlow(L.net, { tol: L.settings.tol, maxIt: L.settings.maxIt, diversity: false });
  let worst = 0;
  for (const b of V.buses) {
    const r = V.results.buses[b.key], v = Rf.V.get(b.id);
    if (!r || !v) continue;
    for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(r.V[c][0] - X.abs(X.sub(v[c], v[3]))));
  }
  assert.ok(worst < 1e-3, `gömülü |U| ks'siz çözümle aynı olmalı (Δ ${worst} V)`);
  // ks'li çözümden gerçekten farklı (düzeltme bir şey değiştiriyor)
  let dks = 0;
  for (const b of V.buses) {
    const r = V.results.buses[b.key], v = L.R.V.get(b.id);
    if (r && v) dks = Math.max(dks, Math.abs(r.V[0][0] - X.abs(X.sub(v[0], v[3]))));
  }
  assert.ok(dks > 0.23, `ks'li çözümden farklı (Δ ${dks} V)`);
  assert.equal(V.results.diversity, false);
  assert.ok(V.notes.some((n) => /eşzamanlılık katsayıları \(ks/.test(n)));
  assert.ok(V.notes.some((n) => /ks uygulanmadan yeniden çözümü/.test(n)));
  assert.match(toDss(V), /! Not: Pano eşzamanlılık katsayıları/);
  // MATPOWER PV Pg: ks'siz çözümün EMK gücü
  const Sf = summarize(Rf);
  const tr2 = V.sources.find((s) => s.id === 'SRC:TR2' || /TR2/.test(s.key));
  assert.ok(tr2 && V.results.sources[tr2.key]);
  assert.ok(Math.abs(V.results.sources[tr2.key].P - Sf.sources.get(tr2.id).P) < 1e-3);
  // L verilmeden de aynı
  const V2 = vcnetFromModel({ M });
  assert.deepEqual(V2.results.buses, V.results.buses);
});

test('ks kapalı ya da sonuç gömülmüyor: yeniden çözüm yok; buildVcnet ks\'li sonucu uyarıyla işaretler', () => {
  const M = model();
  const L0 = runLoadFlow({ M, settings: { diversity: false } });
  const V0 = vcnetFromModel({ M, L: L0 });
  assert.equal(V0.results.diversity, false);
  assert.ok(!V0.notes.some((n) => /ks/.test(n)));
  const L = runLoadFlow({ M });
  const Vb = buildVcnet({ net: L.net, R: L.R, S: L.S });
  assert.equal(Vb.results.diversity, true);
  assert.ok(Vb.notes.some((n) => /UYARI: gömülü VoltCAD sonuçları ks uygulanmış/.test(n)));
  const Vn = vcnetFromModel({ M, L, results: false });
  assert.equal(Vn.results, null);
  assert.ok(Vn.notes.some((n) => /eşzamanlılık katsayıları/.test(n)));
});

test('sıfır empedanslı yolla bağlı iki ideal kaynak: Y-bus ve süpürme aynı paylaşım (kaynak P/Q, kuplaj akımı)', () => {
  for (const order of [['S', 'T'], ['T', 'S']]) {
    const net = {
      nodes: ['S', 'T', 'B', 'D'].map((id) => ({ id, Un: 400 })),
      sources: order.map((id) => ({ id, E: E0, Z: C() })),
      branches: [
        { id: 'z', a: 'S', b: 'T', Z: C(), Zn: C() },
        { id: 'b', a: 'T', b: 'B', Z: C(0.05, 0.01) },
        { id: 'd', a: 'S', b: 'D', Z: C(0.04, 0.01) },
      ],
      loads: [
        { id: 'l', node: 'B', conn: '3F', P: 12, Q: 3, model: 'P', Unom: 400 },
        { id: 'm', node: 'D', conn: 'L1', P: 4, Q: 1, model: 'P', Unom: 230 },
      ],
    };
    const Rs = solveLoadFlow(net, { tol: 1e-11, maxIt: 200 }), Ry = solveLoadFlowY(net, { tol: 1e-11, maxIt: 200 });
    const Ss = summarize(Rs), Sy = summarize(Ry);
    for (const k of ['S', 'T']) {
      assert.ok(Math.abs(Ss.sources.get(k).P - Sy.sources.get(k).P) < 1e-6, `${order} ${k} P`);
      assert.ok(Math.abs(Ss.sources.get(k).Q - Sy.sources.get(k).Q) < 1e-6, `${order} ${k} Q`);
      for (let c = 0; c < 4; c++) assert.ok(X.abs(X.sub(Rs.Iout.get(k)[c], Ry.Iout.get(k)[c])) < 1e-6, `${order} ${k} I${c}`);
    }
    const Js = Rs.J[Rs.links.findIndex((l) => l.id === 'z')], Jy = Ry.J[Ry.links.findIndex((l) => l.id === 'z')];
    for (let c = 0; c < 4; c++) assert.ok(X.abs(X.sub(Js[c], Jy[c])) < 1e-6, `${order} z I${c}`);
    assert.ok(Ss.sources.get('T').P > 10 && Ss.sources.get('S').P > 3.5, 'her kaynak kendi alt ağacını besler');
  }
});

test('kullanıcı adları: işletme modu / başlıkta """, \\x, satır sonu → .py derlenir, .dss / .m yorumları tek satır', () => {
  const V = vcnetFromModel({ M: model() });
  V.mode = 'Kış\\x mod """ x\nyeni satır\\N{';
  V.title = 'Bina\\u """\r\nB';
  assert.equal(pyDoc('a"b\\c\nd'), 'a\\"b\\\\c d');
  const py = toPandapower(V);
  const doc = py.split('"""')[1];
  assert.ok(doc.includes('İşletme modu: Kış\\\\x mod \\"\\"\\" x yeni satır\\\\N{'), doc);
  const dss = toDss(V), mpc = toMatpower(V);
  for (const t of [dss, mpc]) {
    assert.ok(!/\n(yeni|B)\b/.test(t), 'ad satır kırmamalı');
    assert.ok(t.includes('İşletme modu: Kış\\x mod """ x yeni satır\\N{'));
  }
  const dir = mkdtempSync(join(tmpdir(), 'vcnetfix-'));
  try {
    const f = join(dir, 'ag.py');
    writeFileSync(f, py, 'utf-8');
    const PYC = python();
    if (!PYC) return; // python yok: yalnız metin denetimi
    const r = spawnSync(PYC, ['-I', '-c', "import sys, ast; sys.stdout.reconfigure(encoding='utf-8'); t = ast.parse(open(sys.argv[1], encoding='utf-8').read()); print(ast.get_docstring(t))", f], { encoding: 'utf-8' });
    if (r.error || r.status == null) return; // python yok: yalnız metin denetimi
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.includes('Kış\\x mod """ x yeni satır\\N{'), r.stdout);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
