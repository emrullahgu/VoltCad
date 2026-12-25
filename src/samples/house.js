// Örnek 1 — Konut elektrik planı (cm): iki yatak odalı daire, priz / aydınlatma / zayıf akım, devre ve linyeler,
// daire panosu tek hat şeması ve iki pafta. Devre öznitelikleri ve linyeler AUTODEVRE'nin mantığıyla (src/autocircuit.js),
// cetvel satırları syncPanel ile çizimden üretilir; böylece TESISATDENETIM bulgusuz açılır.
import { tOut } from '../i18n.js';
import { loadItems, autoCircuitChanges, applyCircuitKinds } from '../autocircuit.js';
import { syncPanel, ensureAttdefs, setAttr } from '../electrical.js';
import { newPanel, balancePhases, panelEntities } from '../panel.js';
import { SYMBOLS } from '../symbols.js';
import { linearDim } from '../smartdim.js';
import { newItemId } from '../document.js';
import { sampleDoc, line, poly, arc, text, rect, fill, symbol, rectUnion, addSheet, put, boundsOf, nativeOf } from './common.js';

const S = 40; // sembol boyu [cm] (1:50'de 8 mm)
const PI = Math.PI;
const PANO = 'DP-1';

// ---- Mimari (cm; dış ölçü 1100 × 900, dış duvar 25, iç duvar 10) ----
const WALLS = { // yatay: [y0, y1, x0, x1], düşey: [x0, x1, y0, y1]
  h: [[0, 25, 0, 1100], [875, 900, 0, 1100], [425, 435, 25, 1075], [565, 575, 25, 1075]],
  v: [[0, 25, 0, 900], [1075, 1100, 0, 900], [625, 635, 25, 425], [395, 405, 575, 875], [755, 765, 575, 875]],
};
const ROOMS = [
  { name: 'SALON', c: [325, 225], w: 600, d: 400 }, { name: 'MUTFAK', c: [855, 225], w: 440, d: 400, t: [855, 150] }, { name: 'HOL', c: [550, 500], w: 1050, d: 130, t: [625, 533] },
  { name: 'YATAK ODASI 1', c: [210, 725], w: 370, d: 300, t: [125, 700] }, { name: 'YATAK ODASI 2', c: [580, 725], w: 350, d: 300, t: [505, 700] }, { name: 'BANYO', c: [920, 725], w: 310, d: 300, t: [835, 700] },
];
// kapı: duvar yönü, duvar kalınlığı [a0,a1], açıklık [b0,b1], açıldığı taraf (+1/-1), menteşe (0: b0, 1: b1)
const DOORS = [
  { dir: 'v', wall: [0, 25], gap: [455, 555], side: 1, hinge: 1 }, // giriş
  { dir: 'h', wall: [425, 435], gap: [480, 570], side: -1, hinge: 1 }, { dir: 'h', wall: [425, 435], gap: [700, 790], side: -1, hinge: 0 },
  { dir: 'h', wall: [565, 575], gap: [290, 380], side: 1, hinge: 1 }, { dir: 'h', wall: [565, 575], gap: [640, 730], side: 1, hinge: 1 }, { dir: 'h', wall: [565, 575], gap: [785, 865], side: 1, hinge: 0 },
];
const WINDOWS = [
  { dir: 'h', wall: [0, 25], gap: [175, 425] }, { dir: 'h', wall: [0, 25], gap: [790, 960] }, { dir: 'h', wall: [875, 900], gap: [130, 290] },
  { dir: 'h', wall: [875, 900], gap: [500, 660] }, { dir: 'h', wall: [875, 900], gap: [960, 1020] },
];

const roomName = (n) => ({ SALON: tOut('SALON'), MUTFAK: tOut('MUTFAK'), HOL: tOut('HOL'), 'YATAK ODASI 1': tOut('YATAK ODASI {n}', { n: 1 }), 'YATAK ODASI 2': tOut('YATAK ODASI {n}', { n: 2 }), BANYO: tOut('BANYO') })[n];

function architecture() {
  const E = [], rects = [];
  const holes = [...DOORS, ...WINDOWS];
  const cut = (dir, a0, a1, b0, b1) => { // boşluklarda bölünmüş duvar parçaları
    const gaps = holes.filter((o) => o.dir === dir && o.wall[0] === a0 && o.wall[1] === a1).map((o) => o.gap).sort((p, q) => p[0] - q[0]);
    let p = b0;
    for (const [g0, g1] of [...gaps, [b1, b1]]) { if (g0 > p) rects.push(dir === 'h' ? [p, a0, g0, a1] : [a0, p, a1, g0]); p = Math.max(p, g1); }
  };
  for (const [a0, a1, b0, b1] of WALLS.h) cut('h', a0, a1, b0, b1);
  for (const [a0, a1, b0, b1] of WALLS.v) cut('v', a0, a1, b0, b1);
  const loops = rectUnion(rects);
  E.push(fill('M-DUVAR-TARAMA', loops));
  for (const l of loops) E.push(poly('M-DUVAR', l, true));
  for (const w of WINDOWS) {
    const [a0, a1] = w.wall, [b0, b1] = w.gap;
    for (const a of [a0, (a0 + a1) / 2, a1]) E.push(line('M-PENCERE', b0, a, b1, a));
  }
  for (const d of DOORS) { // kanat 90° açık + açılma yayı
    const r = d.gap[1] - d.gap[0], hb = d.gap[d.hinge], other = d.gap[1 - d.hinge], a = d.side > 0 ? d.wall[1] : d.wall[0];
    const W = (b, t) => (d.dir === 'h' ? [b, t] : [t, b]);
    const hinge = W(hb, a), leaf = W(hb, a + d.side * r), shut = W(other, a);
    E.push(line('M-KAPI', ...hinge, ...leaf));
    const ang = (p) => Math.atan2(p[1] - hinge[1], p[0] - hinge[0]);
    let s = ang(shut), e = ang(leaf);
    if (((e - s + 4 * PI) % (2 * PI)) > PI) [s, e] = [e, s];
    E.push(arc('M-KAPI', ...hinge, r, s, e));
  }
  for (const r of ROOMS) {
    const [tx, ty] = r.t || [r.c[0], r.c[1] - 45];
    E.push(text('M-YAZI', roomName(r.name), tx, ty, 14, 1), text('M-YAZI', `${((r.w * r.d) / 1e4).toFixed(2).replace('.', ',')} m²`, tx, ty - 21, 10, 1));
  }
  // sabit donanım (mutfak tezgâhı, banyo)
  E.push(poly('M-DONANIM', [[635, 85], [1015, 85], [1015, 425]]));
  E.push(rect('M-DONANIM', 985, 585, 1065, 745), rect('M-DONANIM', 775, 815, 835, 875));
  const dim = (p, q, loc, rot = 0) => linearDim(p, q, loc, { rot, props: { layer: 'M-OLCU', colorIndex: 256, _dimTxt: 12, _dimAsz: 10, _prec: 0, _dsep: ',', _tick: true, _lfac: 1, _suffix: '', styleName: 'VOLTCAD' } });
  E.push(dim([0, 0], [1100, 0], [0, -90]), dim([0, 0], [0, 900], [-90, 0], PI / 2));
  const chain = (v, f) => v.slice(1).forEach((b, i) => E.push(f(v[i], b)));
  chain([0, 175, 425, 790, 960, 1100], (a, b) => dim([a, 0], [b, 0], [0, -50]));
  chain([0, 430, 570, 900], (a, b) => dim([0, a], [0, b], [-50, 0], PI / 2));
  return E;
}

// ---- Tesisat ----
// duvara bitişik priz: sap duvara değer; w: 'a' alt, 'u' üst, 'l' sol, 'r' sağ duvar (iç yüz koordinatı)
const onWall = (w, along, face) => {
  const o = 0.35 * S;
  return w === 'a' ? [along, face + o, 0] : w === 'u' ? [along, face - o, PI] : w === 'l' ? [face + o, along, -PI / 2] : [face - o, along, PI / 2];
};
const TOP = 'VC_PRIZ_TOPRAKLI', CIFT = 'VC_PRIZ_CIFT', ETANJ = 'VC_PRIZ_ETANJ';
const CIRCUITS = [
  { cat: 'aydinlatma', name: () => tOut('Aydınlatma: salon, mutfak'), at: [['VC_SPOT', 325, 255, 0, 40], ['VC_SPOT', 175, 255, 0, 40], ['VC_SPOT', 475, 255, 0, 40], ['VC_ARMATUR_LINEER', 855, 255, 0, 36], ['VC_SPOT', 300, 500, 0, 15], ['VC_SPOT', 750, 500, 0, 15]] },
  { cat: 'aydinlatma', name: () => tOut('Aydınlatma: yatak, banyo'), at: [['VC_SPOT', 210, 745, 0, 30], ['VC_SPOT', 580, 745, 0, 30], ['VC_SPOT', 920, 765, 0, 20], ['VC_APLIK', 920, 875, PI, 12]] },
  { cat: 'priz', name: () => tOut('Priz: salon, hol'), at: [[CIFT, ...onWall('l', 120, 25), 300], [CIFT, ...onWall('l', 330, 25), 300], [TOP, ...onWall('a', 120, 25), 300], [TOP, ...onWall('a', 500, 25), 300], [CIFT, ...onWall('r', 180, 625), 300], [TOP, ...onWall('u', 960, 565), 300]] },
  { cat: 'priz', name: () => tOut('Priz: yatak odaları'), at: [[TOP, ...onWall('l', 640, 25), 300], [CIFT, ...onWall('l', 820, 25), 300], [TOP, ...onWall('r', 820, 395), 300], [TOP, ...onWall('l', 640, 405), 300], [CIFT, ...onWall('l', 820, 405), 300], [TOP, ...onWall('r', 820, 755), 300]] },
  { cat: 'priz', name: () => tOut('Priz: mutfak'), at: [[TOP, ...onWall('a', 670, 25), 300], [CIFT, ...onWall('a', 740, 25), 300], [CIFT, ...onWall('r', 230, 1075), 300], [TOP, ...onWall('r', 390, 1075), 300]] },
  { cat: 'priz', name: () => tOut('Fırın prizi'), at: [[TOP, ...onWall('r', 310, 1075), 2500]] },
  { cat: 'priz', name: () => tOut('Bulaşık makinesi prizi'), at: [[ETANJ, ...onWall('a', 1000, 25), 2200]] },
  { cat: 'priz', name: () => tOut('Çamaşır makinesi prizi'), at: [[ETANJ, ...onWall('r', 800, 1075), 2200]] },
];
// anahtar → beslediği armatür noktası
const SWITCHES = [
  ['VC_ANAHTAR_KOMUTATOR', 460, 412, PI, [475, 255]], ['VC_ANAHTAR', 805, 412, PI, [855, 255]], ['VC_ANAHTAR', 38, 440, 0, [300, 500]],
  ['VC_ANAHTAR', 270, 588, 0, [210, 745]], ['VC_ANAHTAR', 620, 588, 0, [580, 745]], ['VC_ANAHTAR', 880, 552, PI, [920, 765]],
];
const LABEL_AT = { 1: { x: 565 }, 2: { x: 300 }, 8: { y: 640 } }; // devre no → etiketin yeni konumu
const WEAK = [['VC_TV', ...onWall('r', 315, 625)], ['VC_DATA', ...onWall('r', 370, 625)], ['VC_DATA', ...onWall('u', 120, 875)], ['VC_DATA', ...onWall('u', 480, 875)], ['VC_DUMAN', 525, 500, 0]];

/** Döndürülmüş sembolde devre numarası düz okunsun: yazı sembolün yanına (duvarın ters tarafına) yatay konur */
function uprightAttrs(e) {
  if (!e.rotation) return;
  const { x, y } = e.insertionPoint, s = Math.sin(e.rotation), c = Math.cos(e.rotation);
  for (const a of e.attribs || []) {
    const up = c < -0.5 ? -0.75 : 0.45; // ters dönmüş sembolde altına, yan dönmüşte üst köşesine
    const p = { x: x + (s > 0.5 ? -0.75 : s < -0.5 ? 0.5 : 0.45) * S, y: y + up * S };
    Object.assign(a, { rotation: 0, startPoint: { ...p }, endPoint: { ...p } });
  }
}

/** @param {{date?: string}} o */
export function houseSample(o = {}) {
  const doc = sampleDoc(tOut('Örnek - Konut elektrik planı') + '.vcad', 5, [
    ['M-DUVAR', '#c8c8c8', { lineweight: 35 }], ['M-DUVAR-TARAMA', '#5a5a5a'], ['M-PENCERE', '#66ccff'], ['M-KAPI', '#bfa36a'], ['M-DONANIM', '#707070'], ['M-YAZI', '#d0d0d0'], ['M-OLCU', '#80c080'],
    ['E-PRIZ', '#ffcc00'], ['E-AYDINLATMA', '#ffff66'], ['E-ANAHTAR-HAT', '#b0a040'], ['E-PANO', '#ff4040'], ['E-ZAYIF-AKIM', '#66ff99'], ['E-LINYE', '#ff7050'], ['E-LEJANT', '#ffffff'],
  ]);
  put(doc, architecture());
  const layerOf = (n) => ({ priz: 'E-PRIZ', aydinlatma: 'E-AYDINLATMA', anahtar: 'E-AYDINLATMA', zayif: 'E-ZAYIF-AKIM', pano: 'E-PANO' })[SYMBOLS.find((s) => s.name === n).cat];
  const place = (n, x, y, rot, size = S) => put(doc, [symbol(doc, n, layerOf(n), x, y, size, rot)])[0];

  // pano: giriş kapısının yanındaki hol duvarında
  const start = [165, 435 + 0.25 * 60];
  const pid = place('VC_TALI_PANO', start[0], start[1], 0, 60);
  { const e = doc.items.get(pid).e; ensureAttdefs(doc, e.name); setAttr(doc, e, 'PANO', PANO); }
  put(doc, [text('E-PANO', PANO, start[0], start[1] + 22, 12, 1)]);

  const plan = CIRCUITS.map((c, i) => {
    const items = c.at.flatMap(([n, x, y, rot, W]) => { const id = place(n, x, y, rot); return loadItems(doc, [id], new Proxy({}, { get: () => W })).items; });
    return { cat: c.cat, items, ids: items.map((x) => x.id), n: items.length, W: items.reduce((s, x) => s + x.W, 0), over: null, no: String(i + 1) };
  });
  const out = autoCircuitChanges(doc, plan, { pano: PANO, start, newId: newItemId, textHeight: 8 });
  doc.commit('', out.changes);
  for (const p of plan) for (const id of p.ids) uprightAttrs(doc.items.get(id).e);
  // linye etiketleri: duvar taraması, kapı ve mahal adıyla çakışmayan yerlere kaydırılır (güzergâh doğrultusunda)
  for (const it of doc.items.values()) {
    const at = LABEL_AT[it.e._circuitLabel?.split('/')[1]];
    if (at) for (const k of ['startPoint', 'endPoint']) Object.assign(it.e[k], at);
  }

  for (const [n, x, y, rot, lamp] of SWITCHES) { place(n, x, y, rot); put(doc, [line('E-ANAHTAR-HAT', x, y, lamp[0], lamp[1], { lineType: 'DASHED', lineTypeScale: 0.3 })]); }
  for (const [n, x, y, rot] of WEAK) place(n, x, y, rot, 34);

  // cetvel: satırlar çizimden (P = ΣGUC, L = güzergâh + %10 pay + 3 m düşey)
  const pn = { ...newPanel(), name: PANO, ks: 0.6, supply: 'sayac', method: 'B2', Ze: 0.35, Icn: 6, mainRcd: 300, mainIn: 32, routeExtra: 10, vertical: 3, feeder: { cable: 'NYY 5x10', L: 18, S: 10, mat: 'Cu' }, circuits: [] };
  const r = syncPanel(pn, doc, 0.01, { extraPct: pn.routeExtra, vertical: pn.vertical });
  applyCircuitKinds(pn, plan, r.added);
  CIRCUITS.forEach((c, i) => { if (c.name) pn.circuits.find((x) => x.no === String(i + 1)).desc = c.name(); });
  for (const row of pn.circuits) if (row.kind === 'priz') row.In = 16;
  for (const row of pn.circuits) if (row.kind === 'aydinlatma') row.In = 10;
  balancePhases(pn);

  // lejant
  const used = ['VC_TALI_PANO', TOP, CIFT, ETANJ, 'VC_ANAHTAR', 'VC_ANAHTAR_KOMUTATOR', 'VC_SPOT', 'VC_ARMATUR_LINEER', 'VC_APLIK', 'VC_TV', 'VC_DATA', 'VC_DUMAN'];
  // tek blok: içindeki semboller yük sayılmaz (metraj, devre atama ve denetim yalnız modeldeki eklemelere bakar)
  const lx = 1190, ly = 900;
  const L = [text('E-LEJANT', tOut('SEMBOLLER'), 0, -14, 14)];
  used.forEach((n, i) => {
    const y = -60 - i * 48;
    L.push(symbol(doc, n, 'E-LEJANT', 20, y, 34, 0), text('E-LEJANT', tOut(SYMBOLS.find((s) => s.name === n).label), 60, y - 5, 11));
  });
  doc.blocks.set('ORNEK_LEJANT', { name: 'ORNEK_LEJANT', basePoint: { x: 0, y: 0, z: 0 }, entities: L });
  put(doc, [{ type: 'INSERT', layer: 'E-LEJANT', colorIndex: 256, name: 'ORNEK_LEJANT', insertionPoint: { x: lx, y: ly, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1 }]);

  // pano tek hat şeması planın sağında
  const panels = { list: [pn], cur: 0, meta: { project: tOut('Örnek konut projesi'), location: tOut('Örnek adres'), owner: '', author: '' } };
  const X = 1800, Y = 900, h = 12.5;
  put(doc, panelEntities(doc, pn, [X, Y], h, panels.list, null).entities);
  const ext = boundsOf(doc);
  addSheet(doc, { name: 'E-01', W: 420, H: 297, paper: 'A3', no: '01', title: tOut('Elektrik tesisat planı'), meta: panels.meta, date: o.date, windows: [{ at: [25, 70], size: [380, 212], center: [660, 415], scale: 50 }] });
  addSheet(doc, { name: 'E-02', W: 297, H: 420, paper: 'A3', no: '02', title: tOut('Pano tek hat şeması ve hesap cetveli'), meta: panels.meta, date: o.date, windows: [{ at: [25, 70], size: [257, 335], center: [(X + ext[2]) / 2, (Y + 30 + ext[1]) / 2], scale: 50 }] });
  return { doc, panels, native: nativeOf(doc, panels) };
}
