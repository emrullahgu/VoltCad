// Ağ modeli testleri için örnek bina (KURGUSAL veri, gerçek proje / üretici verisi değildir):
//   TR1 (proje kaynağı, 1000 kVA) → ADP-A ── K1 (normalde açık, 4P) ── ADP-B ← TR2 (1000 kVA)
//                                   └→ TP-1                            ├→ TP-2
//                                                                      └→ ACIL ← G1 jeneratör (400 kVA) ADP-B barasına
//   TN-S, CEP ADP-A barasında; giriş ve kuplaj şalterleri 4 kutuplu; jeneratör normalde açık.
import { newPanel } from '../src/panel.js';

export function panel(name, parent, circuits) {
  const p = newPanel(); p.feeder.L = 30; // yeni panoda besleme boyu boştur
  p.name = name; if (parent) p.parent = parent;
  p.circuits = circuits.map(([no, P, phase = 'L1']) => ({ no, desc: `Devre ${no}`, kind: 'priz', phase, P, cos: 0.9, L: 20, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16, rcd: true, rcdIdn: 30 }));
  return p;
}

export function buildingProject() {
  const list = [
    panel('ADP-A', null, [['1', 10, '3F'], ['2', 5, '3F']]),
    panel('ADP-B', null, [['1', 8, '3F']]),
    panel('TP-1', 'ADP-A', [['1', 2], ['2', 3]]),
    panel('TP-2', 'ADP-B', [['1', 4]]),
    panel('ACIL', 'ADP-B', [['1', 6, '3F']]),
  ];
  return { list, source: { SkQ: 500, Sr: 1000, uk: 6, Pk: 10.5, Ur: 400, c: 1.1 } };
}

export function buildingNet() {
  return {
    version: 1,
    system: 'TN-S',
    grid: { earthing: 'TN-S', nEarth: 'cep' },
    sources: [
      { id: 'TR2', kind: 'mvtrafo', name: 'TR2', bus: 'ADP-B', nEarth: 'cep', params: { SkQmax: 500, Sr: 1000, uk: 6, Pk: 10.5 }, sw: { poles: 4 } },
      { id: 'G1', kind: 'gen', name: 'G1', bus: 'ADP-B', nEarth: 'cep', params: { Sr: 400, xd2: 12, cosr: 0.8 }, sw: { poles: 4 } },
    ],
    couplings: [{ id: 'K1', name: 'K1', a: 'ADP-A', b: 'ADP-B', poles: 4, normal: 'open' }],
    switches: { 'M:ADP-A': { poles: 4 } },
    cep: { bus: 'ADP-A', note: 'ADP-A PE barası' },
    modes: [],
  };
}
