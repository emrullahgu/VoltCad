// Örnek 3 — Arazi tipi FV santrali (m): sınır, engel ve bakım yolu, modül masaları, string kablolama, evirici yerleri ve
// DC/AC tek hat şeması. Yerleşim src/ext/pvlayout.js, dizi src/pv/strings.js, şema src/pv/sld.js ile üretilir;
// aynı tasarımlar projeye yazılır, böylece STRING, GESDC ve GESYERLES pencereleri örnekle açılır.
// Modül ve evirici: programın jenerik kurgusal kayıtları (gerçek ürün değildir).
import { tOut, tcOut } from '../i18n.js';
import pvCatalog from '../../data/catalog/generic/pv-ornek.json' with { type: 'json' };
import { newPanel } from '../panel.js';
import { DEFAULTS as STRING_DEFAULTS } from '../pv/strings.js';
import { analyzePvElec, normalizeElec } from '../pv/elecdesign.js';
import { buildPvSld, SLD_LAYER_COLORS } from '../pv/sld.js';
import { ensureSymbolBlock } from '../symbols.js';
import { LAYOUT_DEFAULTS } from '../pv/layout.js';
import { CABLING_DEFAULTS, STRUCT_DEFAULTS } from '../pv/cabling.js';
import { placeLayout } from '../ext/pvlayout.js';
import { linearDim } from '../smartdim.js';
import { sampleDoc, line, poly, text, rect, addSheet, put, nativeOf } from './common.js';

const LAT = 39, LON = 32.5;
const BOUNDARY = [[0, 0], [86, 0], [86, 32], [76, 37], [0, 37]];
const PATH = [[37.6, -1], [37.6, 38]];
const KIOSK = [77, 2, 84, 6.5];
const INV = [[36.1, 11], [39.1, 11], [36.1, 27], [39.1, 27]];
const NS = 14, NP = 2;
const clone = (o) => JSON.parse(JSON.stringify(o));

/** @param {{date?: string}} o */
export function pvSample(o = {}) {
  const doc = sampleDoc(tOut('Örnek - GES yerleşimi') + '.vcad', 6, [
    ['FV-SINIR', '#66cc66', { lineweight: 50 }], ['FV-YOL', '#909090'], ['FV-ENGEL', '#ff6060'], ['FV-CIT', '#808080'], ['FV-OLCU', '#80c080'], ['FV-YAZI', '#ffffff'], ['FV-EVIRICI', '#ff40ff'],
  ]);
  const rec = (id) => clone(pvCatalog.items.find((r) => r.id === id));
  const mod = rec('gen-pv-mod-ornek-550'), inv = rec('gen-pv-inv-ornek-50k');
  const design = {
    id: 'fv-1', name: tOut('FV dizi {no}', { no: 1 }), site: { ...STRING_DEFAULTS.site }, opts: { ...STRING_DEFAULTS.opts },
    config: { ns: NS, np: NP, mpptsUsed: inv.pv.nMppt, nInv: INV.length }, stringFuse: false, parallelGroup: null, report: false,
    module: mod.pv, moduleId: mod.id, moduleLabel: mod.description, inverter: inv.pv, inverterId: inv.id, inverterLabel: inv.description,
  };
  const prm = clone(LAYOUT_DEFAULTS);
  for (const k of ['boundary', 'obstacles', 'paths', 'module']) delete prm[k];
  const kiosk = [[KIOSK[0], KIOSK[1]], [KIOSK[2], KIOSK[1]], [KIOSK[2], KIOSK[3]], [KIOSK[0], KIOSK[3]]];
  const L = {
    id: 'gy-1', name: tOut('GES yerleşimi {no}', { no: 1 }), geom: { boundary: BOUNDARY, obstacles: [kiosk], paths: [{ pts: PATH, width: 4 }] },
    prm: { ...prm, nCols: NS, nRows: NP, tilt: 25, azimuth: 180, lat: LAT, lon: LON, tz: 3, fillPartial: false },
    module: { length: mod.mech.H / 1000, width: mod.mech.W / 1000, Pmax_W: mod.pv.Pmax_W, sample: false, dimsFrom: 'catalog', label: mod.description },
    strings: { source: 'manual', designId: null, ns: NS, stringsPerMppt: NP, mppts: inv.pv.nMppt, nInv: INV.length },
    cab: { ...CABLING_DEFAULTS }, struct: { ...STRUCT_DEFAULTS }, targets: clone(INV), report: false, placed: false, last: null,
  };
  const placed = placeLayout(doc, L, 1);
  if (!placed.ok) throw new Error(placed.errors.join('; '));
  Object.assign(L.strings, { source: 'design', designId: design.id });
  if (o.iso) L.last.date = o.iso; // aynı girdi → aynı dosya

  const E = [poly('FV-SINIR', BOUNDARY, true), line('FV-YOL', 35.6, 0, 35.6, 37), line('FV-YOL', 39.6, 0, 39.6, 37), rect('FV-ENGEL', ...KIOSK)];
  E.push(text('FV-YAZI', tOut('Trafo köşkü'), 80.5, 3.9, 0.7, 1), text('FV-YAZI', tOut('Bakım yolu'), 37.9, 19, 0.9, 1, { rotation: Math.PI / 2 }));
  INV.forEach(([x, y], i) => E.push(rect('FV-EVIRICI', x - 0.5, y - 0.5, x + 0.5, y + 0.5), text('FV-YAZI', `INV-${i + 1}`, x, y + 0.8, 0.6, 1)));
  const dim = (p, q, loc, rot = 0) => linearDim(p, q, loc, { rot, props: { layer: 'FV-OLCU', colorIndex: 256, _dimTxt: 1, _dimAsz: 0.8, _prec: 2, _dsep: ',', _tick: true, _lfac: 1, _suffix: ' m', styleName: 'VOLTCAD' } });
  E.push(dim([0, 0], [86, 0], [0, -4]), dim([0, 0], [0, 37], [-4, 0], Math.PI / 2));
  // kuzey oku
  E.push(line('FV-YAZI', 84, 37, 84, 43), poly('FV-YAZI', [[83.2, 40.8], [84, 43], [84.8, 40.8]], true), text('FV-YAZI', tcOut('pusula', 'K'), 84, 43.4, 1.4, 1));
  put(doc, E);

  // tek hat şeması planın altında
  const cfg = normalizeElec({
    report: true, string: { L: Math.ceil(placed.res.cabling.totals.longest) }, // en uzun string hattı çizimden
    // parafudr değerleri tipik ve kurgusal (gerçek ürün değildir)
    spd: { lps: 'no', dc: { type: '2', Ucpv: 1100, Iscpv: 100, Up: 3.2, lead: 0.4 }, near: { type: '2', Ucpv: 1100, Iscpv: 100, Up: 3.2, lead: 0.4 } },
    ac: { spd: { type: '2', Uc: 275, Up: 1.3, lead: 0.4 }, spdInv: { type: '2', Uc: 275, Up: 1.3 } },
  });
  const res = analyzePvElec(design, cfg, { sit: undefined, project: {} });
  const sld = buildPvSld(res, { s: 2, th: 0.28, origin: [0, -14], maxInv: 1 });
  for (const [n, c] of Object.entries(SLD_LAYER_COLORS)) if (!doc.layers.has(n)) doc.addLayer(n, c);
  for (const b of sld.blocks) ensureSymbolBlock(doc, b);
  put(doc, sld.ents);

  const pn = { ...newPanel(), name: 'GES-AC', circuits: [] };
  const panels = {
    list: [pn], cur: 0, meta: { project: tOut('Örnek GES projesi'), location: tOut('Örnek adres'), owner: '', author: '' },
    ext: {
      pvstrings: { v: 1, designs: [design], cur: design.id }, pvelec: { v: 1, items: { [design.id]: cfg }, meta: {}, checklist: {} },
      pvlayout: { v: 1, layouts: [L], cur: L.id, site: { lat: LAT, lon: LON, tz: 3 }, seq: 1 }, catalog: { items: [mod, inv] },
    },
  };
  const b = sld.bbox;
  addSheet(doc, { name: 'GES-01', W: 420, H: 297, paper: 'A3', no: '01', title: tOut('GES yerleşim planı'), meta: panels.meta, date: o.date, windows: [{ at: [25, 70], size: [380, 212], center: [40, 19], scale: 250 }] });
  addSheet(doc, { name: 'GES-02', W: 420, H: 297, paper: 'A3', no: '02', title: tOut('FV tek hat şeması'), meta: panels.meta, date: o.date, windows: [{ at: [25, 70], size: [380, 212], center: [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2], scale: 200 }] });
  return { doc, panels, native: nativeOf(doc, panels), layout: placed.res, analysis: res };
}
