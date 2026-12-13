// GES / BESS bağlantı ön değerlendirmesi testleri için örnek tesis (KURGUSAL veri; gerçek proje / üretici verisi değildir):
//   Şebeke / trafo → ADP ──(NYY 4x35, 150 m)── GES-P ← FV-1 (100 kVA)
//                    └ BESS-1 (50 kVA) ADP barasında
import { newPanel } from '../src/panel.js';
import { buildNetModel } from '../src/net/model.js';

export function panel(name, parent, circuits, feeder = null) {
  const p = newPanel();
  p.name = name; if (parent) p.parent = parent;
  if (feeder) p.feeder = feeder;
  p.ks = 1;
  p.circuits = circuits.map(([no, P, phase = '3F']) => ({ no, desc: `Devre ${no}`, kind: 'priz', phase, P, cos: 0.95, L: 20, cable: 'NYY 5x16', S: 16, curve: 'C', In: 32 }));
  return p;
}

/** trafo: true → OG şebeke + trafo (400 kVA); false → AG şebeke bağlantısı (S"kQ = 10 MVA) */
export function plantProject({ trafo = true, loadA = 20, loadG = 5, feederL = 150, feederS = 35 } = {}) {
  const list = [
    panel('ADP', null, [['1', loadA]], { cable: 'NYY 4x95', L: 10, S: 95, mat: 'Cu' }),
    panel('GES-P', 'ADP', [['1', loadG]], { cable: `NYY 4x${feederS}`, L: feederL, S: feederS, mat: 'Cu', In: 125 }),
  ];
  const source = trafo ? { SkQ: 250, Sr: 400, uk: 4, Pk: 4.6, Ur: 400, c: 1.1 } : { SkQ: 10, Ur: 400, c: 1.1 };
  return { list, source };
}

export function plantNet({ pv = 100, bess = 50, pvBus = 'GES-P', extra = {} } = {}) {
  const sources = [];
  if (pv) sources.push({ id: 'PV1', kind: 'pv', name: 'FV-1', bus: pvBus, params: { Sr: pv, Ur: 400, Ilimit: 1.2 } });
  if (bess) sources.push({ id: 'B1', kind: 'storage', name: 'BESS-1', bus: 'ADP', params: { Sr: bess, Ur: 400 } });
  return { version: 1, system: 'TN-S', grid: { earthing: 'TN-S' }, sources, ...extra };
}

export function plantModel(opts = {}, netOpts = {}) {
  const project = plantProject(opts);
  return { project, M: buildNetModel({ project, net: plantNet(netOpts) }) };
}
