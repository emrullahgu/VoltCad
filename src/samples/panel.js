// Örnek 2 — Pano tek hat şemaları (mm, 1:1): trafodan beslenen küçük atölye; ana dağıtım panosu ile iki tali pano.
// Hesaplar src/panel.js (HD 60364, IEC 60909 kaynak verisi), şemalar panelEntities / riserEntities ile üretilir.
import { tOut } from '../i18n.js';
import { newPanel, panelEntities, riserEntities } from '../panel.js';
import { sampleDoc, addSheet, put, boundsOf, nativeOf } from './common.js';

const light = (no, desc, phase, P, L, x = {}) => ({ no, desc, kind: 'aydinlatma', phase, P, cos: 0.95, L, cable: 'NYM 3x1,5', S: 1.5, curve: 'B', In: 10, rcd: true, rcdIdn: 30, rcdType: 'A', ...x });
const socket = (no, desc, phase, P, L, x = {}) => ({ no, desc, kind: 'priz', phase, P, cos: 0.9, L, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16, rcd: true, rcdIdn: 30, rcdType: 'A', ...x });
const motor = (no, desc, P, L, S, In, x = {}) => ({ no, desc, kind: 'motor', phase: '3F', P, cos: 0.85, L, cable: `NYY 4x${String(S).replace('.', ',')}`, S, curve: 'C', In, rcd: false, eta: 0.88, kst: 6, ...x });

/** Örnek projenin panoları ve kaynağı */
export function panelProject() {
  const adp = {
    ...newPanel(), name: 'ADP', ks: 0.8, supply: 'trafo', method: 'C', Icn: 10, mainRcd: null, mainIn: 125, mainKind: 'MCCB', Ze: '',
    feeder: { cable: 'NYY 3x70/35+35', L: 20, S: 70, Spe: 35, mat: 'Cu' },
    circuits: [motor('1', tOut('Kompresör'), 11, 22, 6, 32), motor('2', tOut('Havalandırma santrali'), 7.5, 30, 4, 25), motor('3', tOut('Vinç'), 5.5, 28, 4, 20)],
  };
  const tp = {
    ...newPanel(), name: 'TP-1', ks: 0.7, parent: 'ADP', supply: 'trafo', method: 'C', Icn: 10, mainRcd: null, mainIn: 40, Ze: '',
    feeder: { cable: 'NYY 5x16', L: 24, S: 16, mat: 'Cu' },
    circuits: [
      light('1', tOut('Atölye aydınlatma 1'), 'L1', 0.9, 26), light('2', tOut('Atölye aydınlatma 2'), 'L2', 0.9, 30), light('3', tOut('Ofis aydınlatma'), 'L3', 0.6, 18), light('4', tOut('Acil aydınlatma'), 'L3', 0.2, 35),
      socket('5', tOut('Atölye prizleri 1'), 'L1', 2, 22), socket('6', tOut('Atölye prizleri 2'), 'L2', 2, 25), socket('7', tOut('Ofis prizleri'), 'L3', 2.2, 18),
    ],
  };
  const mp = {
    ...newPanel(), name: 'MP-1', ks: 0.75, parent: 'ADP', supply: 'trafo', method: 'C', Icn: 10, mainRcd: null, mainIn: 50, Ze: '',
    feeder: { cable: 'NYY 5x16', L: 15, S: 16, mat: 'Cu' },
    circuits: [motor('1', tOut('Torna tezgâhı'), 5.5, 14, 4, 20), motor('2', tOut('Freze tezgâhı'), 4, 16, 2.5, 16), motor('3', tOut('Matkap tezgâhı'), 2.2, 18, 2.5, 10), motor('4', tOut('Toz emme fanı'), 3, 20, 2.5, 13)],
  };
  return {
    list: [adp, tp, mp], cur: 0, source: { SkQ: 250, Sr: 250, uk: 4, Pk: 3.25, Ur: 400, c: 1.1 },
    meta: { project: tOut('Örnek atölye projesi'), location: tOut('Örnek adres'), owner: '', author: '' },
  };
}

/** @param {{date?: string}} o */
export function panelSample(o = {}) {
  const doc = sampleDoc(tOut('Örnek - Pano tek hat şeması') + '.vcad', 4, []);
  const panels = panelProject(), h = 2.5;
  const boxes = [];
  let x = 0;
  const block = (ents) => { // nesneleri ekler, kapsamını ölçer, sıradaki yeri hazırlar
    const tmp = sampleDoc('', 4, [...doc.layers].map(([n, l]) => [n, l.color]));
    put(tmp, structuredClone(ents)); tmp.reindex();
    const b = boundsOf(tmp);
    put(doc, ents); boxes.push(b); x = b[2] + 60;
  };
  block(riserEntities(doc, panels.list, [x, 0], h, panels.source).entities);
  for (const pn of panels.list) block(panelEntities(doc, pn, [x, 0], h, panels.list, panels.source).entities);
  const names = [tOut('Kolon şeması'), ...panels.list.map((p) => tOut('{name} tek hat şeması ve hesap cetveli', { name: p.name }))];
  boxes.forEach((b, i) => { // pencere içeriğe göre: komşu şema paftaya sızmaz
    const [W, H] = i ? [297, 420] : [420, 297], size = [Math.min(W - 40, b[2] - b[0] + 20), Math.min(H - 85, b[3] - b[1] + 20)];
    addSheet(doc, {
      name: `E-0${i + 1}`, W, H, paper: 'A3', no: `0${i + 1}`, title: names[i], meta: panels.meta, date: o.date,
      windows: [{ at: [25 + (W - 40 - size[0]) / 2, H - 15 - size[1]], size, center: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], scale: 1 }],
    });
  });
  return { doc, panels, native: nativeOf(doc, panels) };
}
