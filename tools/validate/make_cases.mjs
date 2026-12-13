// Doğrulama koşumu (Dalga 2e-3): KURGUSAL örnek ağları VoltCAD ile çözer ve tek çekirdekten (src/export/net) dört biçimde
// yazar: <ad>.json (vcnet + VoltCAD sonuçları), <ad>.dss (OpenDSS), <ad>.py (pandapower), <ad>.m (MATPOWER).
// Karşılaştırma: python -I tools/validate/lf_compare.py <klasör>   (OpenDSSDirect.py ve/veya pandapower kuruluysa)
//
// Kullanım:  node tools/validate/make_cases.mjs [çıktı klasörü = tools/validate/out]
// Ağlar gerçek bir projeyi temsil etmez (kurgusal empedans ve yükler); ürün verisi içermez.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { C, polarDeg } from '../../src/net/cmatrix.js';
import { solveLoadFlow, summarize } from '../../src/net/loadflow.js';
import { solveLoadFlowY } from '../../src/net/lfybus.js';
import { synthLfNet } from '../../src/net/synth.js';
import { buildVcnet, exportNet, NET_FORMATS } from '../../src/export/net/index.js';

const E0 = 400 / Math.sqrt(3);
const out = resolve(process.argv[2] || 'tools/validate/out');
mkdirSync(out, { recursive: true });

/** Dengeli (yalnız 3F yük), gözlü, iki kaynaklı ağ — MATPOWER / pandapower runpp ile birebir karşılaştırılabilir */
const dengeli = {
  nodes: ['TR1', 'TR2', 'ADP_A', 'ADP_B', 'TP1', 'TP2', 'TP3'].map((id) => ({ id, Un: 400 })),
  sources: [
    { id: 'TR1', E: E0 * 1.02, Z: C(0.0017, 0.0098), meta: { kind: 'mvtrafo' } },
    { id: 'TR2', E: [0, -120, 120].map((d) => polarDeg(E0 * 1.02, d - 0.5)), Z: C(0.0017, 0.0098), meta: { kind: 'mvtrafo' } },
  ],
  branches: [
    { id: 'G1', a: 'TR1', b: 'ADP_A', Z: C(0.004, 0.0012) },
    { id: 'G2', a: 'TR2', b: 'ADP_B', Z: C(0.004, 0.0012) },
    { id: 'F1', a: 'ADP_A', b: 'TP1', Z: C(0.025, 0.004) },
    { id: 'F2', a: 'ADP_A', b: 'TP2', Z: C(0.035, 0.005) },
    { id: 'F3', a: 'ADP_B', b: 'TP3', Z: C(0.03, 0.0045) },
    { id: 'R1', a: 'TP2', b: 'TP3', Z: C(0.06, 0.006) }, // ring kapama dalı (göz)
  ],
  loads: [
    { id: 'Y1', node: 'TP1', conn: '3F', P: 80, Q: 30, model: 'P', Unom: 400 },
    { id: 'Y2', node: 'TP2', conn: '3F', P: 60, Q: 25, model: 'P', Unom: 400 },
    { id: 'Y3', node: 'TP3', conn: '3F', P: 90, Q: 40, model: 'Z', Unom: 400 },
    { id: 'Y4', node: 'ADP_B', conn: '3F', P: 40, Q: 10, model: 'P', Unom: 400 },
  ],
};

/** Dengesiz (1F yükler, nötr akımı) radyal ağ — OpenDSS ile birebir; pandapower runpp_3ph yaklaşık */
const dengesiz = {
  nodes: ['TR', 'ADP', 'TP1', 'TP2', 'D1', 'D2', 'D3', 'D4'].map((id) => ({ id, Un: 400 })),
  sources: [{ id: 'TR', E: E0, Z: C(0.0027, 0.0154), meta: { kind: 'mvtrafo' } }],
  branches: [
    { id: 'G', a: 'TR', b: 'ADP', Z: C(0.006, 0.0016) },
    { id: 'F1', a: 'ADP', b: 'TP1', Z: C(0.048, 0.0032), Zn: C(0.048, 0.0032) },
    { id: 'F2', a: 'ADP', b: 'TP2', Z: C(0.03, 0.004), Zn: C(0.06, 0.004) },
    { id: 'C1', a: 'TP1', b: 'D1', Z: C(0.17, 0.0016) },
    { id: 'C2', a: 'TP1', b: 'D2', Z: C(0.2, 0.002) },
    { id: 'C3', a: 'TP2', b: 'D3', Z: C(0.12, 0.0016) },
    { id: 'C4', a: 'TP2', b: 'D4', Z: C(0.05, 0.002) },
  ],
  loads: [
    { id: 'L1', node: 'D1', conn: 'L1', P: 3, Q: 1, model: 'P', Unom: 230 },
    { id: 'L2', node: 'D2', conn: 'L2', P: 2.2, Q: 0.6, model: 'I', Unom: 230 },
    { id: 'L3', node: 'D3', conn: 'L3', P: 4, Q: 0.5, model: 'Z', Unom: 230 },
    { id: 'L4', node: 'D4', conn: '3F', P: 15, Q: 7, model: 'P', Unom: 400 },
    { id: 'L5', node: 'TP2', conn: 'L1', P: 5, Q: 2, model: 'P', Unom: 230 },
  ],
};

const cases = { dengeli, dengesiz, sentetik_200: synthLfNet(200, { meshes: 6, seed: 42 }) };
for (const [name, net] of Object.entries(cases)) {
  const R = solveLoadFlow(net, { tol: 1e-10, maxIt: 200, diversity: false });
  const Ry = solveLoadFlowY(net, { tol: 1e-10, maxIt: 200, diversity: false });
  const V = buildVcnet({ net, R, S: summarize(R), name, mode: 'kurgusal örnek' });
  for (const k of Object.keys(NET_FORMATS)) {
    const e = exportNet(k, V);
    writeFileSync(join(out, `${name}.${e.ext}`), e.text, 'utf-8');
  }
  // iki VoltCAD yöntemi arasındaki en büyük fark (iç tutarlılık)
  let d = 0;
  for (const [id, v] of R.V) { const w = Ry.V.get(id); for (let c = 0; c < 4; c++) d = Math.max(d, Math.hypot(v[c].re - w[c].re, v[c].im - w[c].im)); }
  console.log(`${name}: ${net.nodes.length} bara, yakınsadı=${R.converged}/${Ry.converged}, süpürme↔Y-bus en büyük |ΔV| = ${d.toExponential(2)} V`);
}
console.log(`Yazıldı: ${out}`);
