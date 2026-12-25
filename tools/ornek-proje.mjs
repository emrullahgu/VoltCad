// Örnek proje üreticisi: kurguya dayalı 3+1 daire elektrik planı → public/ornekler/ornek-proje.vcad
//   node tools/ornek-proje.mjs            dosyayı yeniden yazar (aynı kaynaktan aynı baytlar)
//   node tools/ornek-proje.mjs --pdf DIR  ayrıca paftaları programın kendi çıktısıyla DIR/pafta-N.pdf yazar (gözle denetim)
// Çizim bütünüyle bu betikte tanımlıdır; dışarıdan dosya kullanılmaz. Gerçek kişi, firma ve adres içermez.
// Semboller, devreler, cetvel, tek hat, ölçü, antet ve kayıt programın kendi işlevleriyle kurulur. Belge: docs/features/ornek-proje.md
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const OUT = fileURLToPath(new URL('../public/ornekler/ornek-proje.vcad', import.meta.url));
const SAVED = '2026-12-25T00:00:00.000Z';

/** Kalıcı kimlikler tohumlu üretilir: betik yeniden çalışınca dosya gereksiz yere değişmez */
function seedCrypto(seed = 0x56434144) {
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return (t ^ (t >>> 14)) >>> 0; };
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: { subtle: globalThis.crypto?.subtle, getRandomValues: (b) => { for (let i = 0; i < b.length; i++) b[i] = next(); return b; } } });
}

// ---------------------------------------------------------------- mimari (mm; 0,0 = dış duvarın sol alt köşesi)
const W = 11600, H = 8600;
export const ROOMS = [
  { n: 'SALON', box: [250, 250, 7050, 3800], at: [3650, 1330] },
  { n: 'ÇOCUK ODASI', box: [7150, 250, 11350, 3800], at: [9250, 1330] },
  { n: 'HOL', box: [250, 3900, 8850, 5300], at: [3950, 4110], one: true, H: 2.6 },
  { n: 'GİYİNME', box: [8950, 3900, 11350, 5300], at: [9450, 4240] },
  { n: 'MUTFAK', box: [250, 5400, 3850, 8350], at: [2150, 7560] },
  { n: 'BANYO', box: [3950, 5400, 6150, 8350], at: [5060, 7760], H: 2.6 },
  { n: 'YATAK ODASI', box: [6250, 5400, 11350, 8350], at: [8800, 7560] },
];
// [blok, menteşe x, y, dönüş°, x ölçeği, y ölçeği, duvar boşluğu]
const DOORS = [
  ['KAPI_100', 250, 4050, 90, 1, -1, [0, 4050, 250, 5050]], // giriş
  ['KAPI_90', 2600, 3800, 0, 1, -1, [2600, 3800, 3500, 3900]], // salon
  ['KAPI_90', 7300, 3800, 0, 1, -1, [7300, 3800, 8200, 3900]], // çocuk odası
  ['KAPI_90', 2300, 5400, 0, 1, 1, [2300, 5300, 3200, 5400]], // mutfak
  ['KAPI_80', 5950, 5400, 0, -1, 1, [5150, 5300, 5950, 5400]], // banyo
  ['KAPI_90', 6400, 5400, 0, 1, 1, [6400, 5300, 7300, 5400]], // yatak odası
  ['KAPI_80', 9700, 5300, 0, 1, -1, [9700, 5300, 10500, 5400]], // giyinme
];
// [genişlik, sol alt x, y]
const WINDOWS = [[2000, 1200, 0], [2000, 4200, 0], [1500, 8500, 0], [1500, 1300, 8350], [600, 4750, 8350], [2000, 7900, 8350]];

// ---------------------------------------------------------------- elektrik
const PANO = 'DP-1', SYM = 350, OFF = 122, TXT = 100; // sembol boyu, prizin duvardan uzaklığı, linye etiketi (1:50'de 2 mm)
const PAN = [1750, 5212];
// [sembol, x, y, dönüş°, güç W, devre no yazısının sembole göre yeri (isteğe bağlı)]
const R = (x, y) => [x, y];
export const CIRCUITS = [
  { no: '1', desc: 'Aydınlatma 1', curve: 'B', In: 10,
    loads: [['VC_SPOT', 2200, 2050, 0, 36], ['VC_SPOT', 5100, 2050, 0, 36], ['VC_SPOT', 2400, 4600, 0, 18], ['VC_SPOT', 4600, 4600, 0, 18], ['VC_SPOT', 7600, 4600, 0, 18], ['VC_SPOT', 9250, 2050, 0, 36]],
    routes: [[R(1750, 5124), R(1750, 4600), R(8650, 4600), R(8650, 2050), R(9250, 2050)], [R(5100, 4600), R(5100, 2050), R(2200, 2050)]], label: [6400, 4640, 0] },
  { no: '2', desc: 'Aydınlatma 2', curve: 'B', In: 10,
    loads: [['VC_ARMATUR_PANEL', 2150, 6900, 0, 36], ['VC_ARMATUR_PANEL', 5050, 6900, 0, 24], ['VC_APLIK', 6140, 7300, 90, 12], ['VC_SPOT', 8800, 6900, 0, 36], ['VC_SPOT', 10400, 4400, 0, 18]],
    routes: [[R(1850, 5300), R(1850, 6900), R(10400, 6900), R(10400, 4400)], [R(5600, 6900), R(5600, 7300), R(6140, 7300)]], label: [7500, 6940, 0] },
  { no: '3', desc: 'Priz: salon', curve: 'B', In: 16,
    loads: [['VC_PRIZ_CIFT', 250 + OFF, 1900, -90, 600], ['VC_PRIZ_CIFT', 3700, 250 + OFF, 0, 600], ['VC_PRIZ_CIFT', 7050 - OFF, 1100, 90, 600], ['VC_PRIZ_CIFT', 7050 - OFF, 2600, 90, 600]],
    routes: [[R(1630, 5124), R(1630, 3678), R(372, 3678), R(372, 372), R(6928, 372), R(6928, 2600)]], label: [5300, 412, 0] },
  { no: '4', desc: 'Priz: hol, çocuk odası', curve: 'B', In: 16,
    loads: [['VC_PRIZ_TOPRAKLI', 5700, 3900 + OFF, 0, 300], ['VC_PRIZ_TOPRAKLI', 11350 - OFF, 2800, 90, 300], ['VC_PRIZ_CIFT', 11350 - OFF, 1200, 90, 600], ['VC_PRIZ_TOPRAKLI', 7150 + OFF, 1500, -90, 300]],
    routes: [[R(1670, 5124), R(1670, 4022), R(8760, 4022), R(8760, 3678), R(11228, 3678), R(11228, 372), R(7272, 372), R(7272, 1500)]], label: [9250, 412, 0] },
  { no: '5', desc: 'Priz: yatak odası', curve: 'B', In: 16,
    loads: [['VC_PRIZ_TOPRAKLI', 10600, 8350 - OFF, 180, 300], ['VC_PRIZ_TOPRAKLI', 7400, 8350 - OFF, 180, 300], ['VC_PRIZ_CIFT', 6250 + OFF, 7700, -90, 600]],
    routes: [[R(1790, 5124), R(1790, 4850), R(11228, 4850), R(11228, 8228), R(6372, 8228), R(6372, 7700)]], label: [5900, 4890, 0] },
  { no: '6', desc: 'Priz: mutfak tezgâhı', curve: 'B', In: 16,
    loads: [['VC_PRIZ_TOPRAKLI', 250 + OFF, 6300, -90, 300], ['VC_PRIZ_CIFT', 250 + OFF, 7100, -90, 600], ['VC_PRIZ_CIFT', 850, 8350 - OFF, 180, 600]],
    routes: [[R(1650, 5300), R(1650, 5522), R(372, 5522), R(372, 8228), R(850, 8228)]], label: [1010, 5570, 0] },
  { no: '7', desc: 'Bulaşık makinesi', curve: 'B', In: 16,
    loads: [['VC_PRIZ_TOPRAKLI', 3000, 8350 - OFF, 180, 2500]],
    routes: [[R(1910, 5124), R(1910, 5060), R(3520, 5060), R(3520, 8228), R(3000, 8228)]], label: [3480, 6420, 90] },
  { no: '8', desc: 'Elektrikli fırın', curve: 'B', In: 16,
    loads: [['VC_PRIZ_TOPRAKLI', 3850 - OFF, 7350, 90, 2500, [-340, 190]]],
    routes: [[R(1870, 5124), R(1870, 4990), R(3728, 4990), R(3728, 7350)]], label: [3690, 6420, 90] },
  { no: '9', desc: 'Çamaşır makinesi', curve: 'B', In: 16,
    loads: [['VC_PRIZ_ETANJ', 3950 + OFF, 7800, -90, 2500]],
    routes: [[R(1830, 5124), R(1830, 4920), R(4072, 4920), R(4072, 7800)]], label: [4220, 6420, 90] },
  { no: '10', desc: 'Klima: salon', curve: 'C', In: 16,
    loads: [['VC_PRIZ_TOPRAKLI', 6300, 3800 - OFF, 180, 2000]],
    routes: [[R(1710, 5124), R(1710, 4300), R(6300, 4300), R(6300, 3678)]], label: [4300, 4340, 0] },
];
// [sembol, x, y, dönüş°, kumanda ettiği armatürler]
const SWITCHES = [
  ['VC_ANAHTAR_KOMUTATOR', 3650, 3740, -90, [[2200, 2050], [5100, 2050]]],
  ['VC_ANAHTAR', 8330, 3740, -90, [[9250, 2050]]],
  ['VC_ANAHTAR_VAVIEN', 480, 5130, -90, [[2400, 4600]]],
  ['VC_ANAHTAR_VAVIEN', 8000, 5130, -90, [[7600, 4600]]],
  ['VC_ANAHTAR', 3290, 5460, 0, [[2150, 6900]]],
  ['VC_ANAHTAR', 4960, 5240, -90, [[5050, 6900]]],
  ['VC_ANAHTAR', 7450, 5460, 0, [[8800, 6900]]],
  ['VC_ANAHTAR', 10650, 5460, 0, [[10400, 4400]]],
];
const WEAK = [['VC_TV', 6900, 1650, 0], ['VC_DATA', 6900, 2050, 0], ['VC_DATA', 7290, 900, 0], ['VC_DUMAN', 3500, 4600, 0]];
export const META = { project: 'ÖRNEK PROJE — 3+1 DAİRE', location: 'ÖRNEK VERİ (gerçek bir adres değildir)', owner: 'ÖRNEK VERİ', author: 'ÖRNEK VERİ (imzasız)', date: '' };

const LAYERS = [
  ['M-DUVAR', '#ffffff', 50], ['M-DUVAR-TARAMA', '#808080', 9], ['M-KAPI', '#ffaa00', 18], ['M-PENCERE', '#00ffff', 18], ['M-MAHAL', '#ffff00', 18], ['OLCU', '#00ff00', 13],
  ['E-AYD-ODA', '#66cc99', 9], ['E-PANO', '#ff00ff', 35], ['E-PRIZ', '#00ff00', 30], ['E-AYDINLATMA', '#ffff00', 30], ['E-AYD-KUMANDA', '#c0c000', 9, 'DASHED'], ['E-ZAYIF-AKIM', '#00aaff', 25],
  ['E-LINYE', '#ff5050', 13], ['E-TEK-HAT', '#ffffff', 25], ['E-CETVEL', '#00ffff', 13], ['PAFTA-CERCEVE', '#ffffff', 25], ['PAFTA-LEJANT', '#ffffff', 18],
];

/** Örnek projeyi kurar. @returns {Promise<{doc, project, json: object, bytes: Uint8Array}>} */
export async function buildSample({ seed = true } = {}) {
  if (seed) seedCrypto();
  const src = (f) => import(new URL('../src/' + f, import.meta.url).href);
  // eklentiler: .vcad kancaları (ölçü stili, sayfa ayarı…) ve kurallar uygulamadakiyle aynı olsun
  const extDir = fileURLToPath(new URL('../src/ext/', import.meta.url));
  for (const f of fs.readdirSync(extDir).filter((x) => x.endsWith('.js')).sort()) await import(pathToFileURL(path.join(extDir, f)).href);
  const [{ CadDocument }, SY, EL, PN, AC, TB, RG, HG, SD, DS, PS, { encodeVcad }, RM, FL] = await Promise.all([
    src('document.js'), src('symbols.js'), src('electrical.js'), src('panel.js'), src('autocircuit.js'), src('titleblock.js'), src('region.js'), src('hatchgeom.js'),
    src('smartdim.js'), src('dimstyle.js'), src('plot/pagesetup.js'), src('vcadfile.js'), src('light/room.js'), src('fields.js')]);
  const doc = new CadDocument();
  doc.load({ layers: [{ name: '0', colorIndex: 7 }], blocks: [], entities: [], header: { INSUNITS: 4 } }, 'ornek-proje.vcad'); // uygulamadaki "Boş çizim" ile aynı başlangıç
  FL.fieldEnv.base = () => ({ file: { name: 'ornek-proje.vcad', path: null }, project: { ...META }, custom: {}, login: '' }); // antetin canlı alanları
  for (const [n, c, lw, lt] of LAYERS) doc.addLayer(n, c, { lw, ...(lt ? { lt } : {}) });
  const D2R = Math.PI / 180, P = (x, y) => ({ x, y, z: 0 }), by = (layer) => ({ layer, colorIndex: 256 });
  const poly = (layer, pts, closed = true, extra = {}) => ({ type: 'LWPOLYLINE', ...by(layer), flag: closed ? 1 : 0, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })), ...extra });
  const text = (layer, s, x, y, h, { ha = 0, rot = 0, va = 0 } = {}) => ({ type: 'TEXT', ...by(layer), text: s, startPoint: P(x, y), endPoint: P(x, y), textHeight: h, rotation: rot * D2R, xScale: 1, halign: ha, valign: va });
  const ins = (layer, name, x, y, s, rot = 0, sx = 1, sy = 1) => ({ type: 'INSERT', ...by(layer), name, insertionPoint: P(x, y), xScale: s * sx, yScale: s * sy, zScale: s, rotation: rot * D2R, columnCount: 1, rowCount: 1 });
  const box = ([a, b, c, d]) => [[a, b], [c, b], [c, d], [a, d]];
  const add = (label, ents) => doc.addEntities(label, ents);

  // --- duvarlar: dış kabuk − (odalar ∪ kapı ve pencere boşlukları)
  const loop = (b) => [box(b).map(([x, y]) => ({ x, y, b: 0 }))];
  const holes = [...ROOMS.map((r) => r.box), ...DOORS.map((d) => d[6]), ...WINDOWS.map(([w, x, y]) => [x, y, x + w, y + 250])];
  const walls = RG.subtractAll([loop([0, 0, W, H])], [RG.unionAll(holes.map(loop))]);
  add('Duvarlar', [
    { type: 'HATCH', ...by('M-DUVAR-TARAMA'), patternName: 'ANSI31', solidFill: 0, associativity: 0, hatchStyle: 0, patternType: 1, patternAngle: 0, patternScale: 20, elevationPoint: P(0, 0), extrusionDirection: { x: 0, y: 0, z: 1 }, boundaryPaths: HG.loopsToPaths(walls) },
    ...walls.map((l) => poly('M-DUVAR', l.map((p) => [p.x, p.y]))),
  ]);
  const Z = { layer: '0', colorIndex: 0 };
  const ln = (a, b, c, d) => ({ type: 'LINE', ...Z, startPoint: P(a, b), endPoint: P(c, d) });
  for (const w of [800, 900, 1000]) doc.blocks.set(`KAPI_${w / 10}`, { name: `KAPI_${w / 10}`, basePoint: P(0, 0), entities: [
    { type: 'LWPOLYLINE', ...Z, flag: 1, constantWidth: 0, vertices: [[0, 0], [40, 0], [40, w], [0, w]].map(([x, y]) => ({ x, y, bulge: 0 })) },
    { type: 'ARC', ...Z, center: P(0, 0), radius: w, startAngle: 0, endAngle: Math.PI / 2 }] });
  for (const w of new Set(WINDOWS.map((x) => x[0]))) doc.blocks.set(`PENCERE_${w / 10}`, { name: `PENCERE_${w / 10}`, basePoint: P(0, 0), entities: [
    ln(0, 0, w, 0), ln(0, 250, w, 250), ln(0, 100, w, 100), ln(0, 150, w, 150)] });
  add('Kapı ve pencereler', [
    ...DOORS.map(([b, x, y, r, sx, sy]) => ({ ...ins('M-KAPI', b, x, y, 1, r, sx, sy), _roomop: RM.sanitizeOpeningDef({ k: 'd', s: 0, t: 2.1 }) })),
    ...WINDOWS.map(([w, x, y]) => ({ ...ins('M-PENCERE', `PENCERE_${w / 10}`, x, y, 1), _roomop: RM.sanitizeOpeningDef({ k: 'w', s: w < 1000 ? 1.6 : 0.9, t: 2.2 }) })),
  ]);
  // --- odalar (ODA modeli) ve adları
  add('Odalar', ROOMS.map((r) => poly('E-AYD-ODA', box(r.box), true, { _room: RM.sanitizeRoomDef({ n: r.n, H: r.H || 2.7 }) })));
  const m2 = (b) => (((b[2] - b[0]) * (b[3] - b[1])) / 1e6).toFixed(1).replace('.', ',') + ' m²';
  add('Mahal adları', ROOMS.flatMap((r) => (r.one ? [text('M-MAHAL', `${r.n}  ${m2(r.box)}`, r.at[0], r.at[1], 125, { ha: 1 })]
    : [text('M-MAHAL', r.n, r.at[0], r.at[1], 150, { ha: 1 }), text('M-MAHAL', m2(r.box), r.at[0], r.at[1] - 210, 110, { ha: 1 })])));

  // --- semboller
  const symbol = (name, x, y, rot, attrs = null, at = null) => {
    SY.ensureSymbolBlock(doc, name);
    const e = ins(SY.SYMBOL_LAYERS[EL.symbolInfo(name).cat], name, x, y, SYM, rot);
    if (attrs) {
      EL.ensureAttdefs(doc, name);
      for (const [k, v] of Object.entries(attrs)) EL.setAttr(doc, e, k, v);
      // devre no her zaman yatay okunur ve odanın içinde kalır (programda öznitelik tutamacıyla taşınabilen yazı)
      const a = e.attribs.find((q) => q.tag === 'DEVRE');
      if (a) { const [dx, dy] = at || { 0: [165, 90], 90: [-250, 160], '-90': [165, 75], 180: [165, -210] }[rot]; a.startPoint = { x: x + dx, y: y + dy }; a.endPoint = { ...a.startPoint }; a.rotation = a.halign = a.valign = 0; }
    }
    return e;
  };
  add('Pano', [symbol('VC_ANA_PANO', ...PAN, 0, { PANO, DEVRE: '', GUC: '' }), text('E-PANO', PANO, PAN[0] + 210, PAN[1] - 50, 110)]);
  add('Armatür ve prizler', CIRCUITS.flatMap((c) => c.loads.map(([s, x, y, r, g, at]) => symbol(s, x, y, r, { PANO, DEVRE: c.no, GUC: EL.powerText(g) }, at))));
  add('Anahtarlar', SWITCHES.map(([s, x, y, r]) => symbol(s, x, y, r)));
  add('Kumanda hatları', SWITCHES.flatMap(([, x, y, , to]) => to.map(([a, b]) => ({ type: 'LINE', ...by('E-AYD-KUMANDA'), lineTypeScale: 0.25, startPoint: P(x, y), endPoint: P(a, b) }))));
  add('Zayıf akım', WEAK.map(([s, x, y, r]) => symbol(s, x, y, r)));

  // --- linyeler ve pano cetveli
  const pn = PN.newPanel();
  Object.assign(pn, { name: PANO, supply: 'sayac', ks: 0.6, mainIn: 40, mainRcd: 300, mainRcdType: 'A', Ze: 0.35, Ik3: 3, Icn: 6, feeder: { cable: 'NYM 5x10', L: 12, S: 10, mat: 'Cu' }, circuits: [] });
  add('Linyeler', CIRCUITS.flatMap((c) => {
    const key = EL.circuitKey(PANO, c.no), cat = AC.planCat(symbol(c.loads[0][0], 0, 0, 0)), [lx, ly, lr] = c.label;
    const out = c.routes.flatMap((r) => AC.routeEntities(key, r, { label: false }));
    const [, lab] = AC.routeEntities(key, c.routes[0], { cable: AC.circuitDefaults(cat).cable, textHeight: TXT });
    return [...out, { ...lab, startPoint: { x: lx, y: ly }, endPoint: { x: lx, y: ly }, rotation: lr * D2R }];
  }));
  EL.syncPanel(pn, doc, 0.001, { autoPhase: true });
  for (const c of CIRCUITS) Object.assign(pn.circuits.find((r) => r.no === c.no), { desc: c.desc, curve: c.curve, In: c.In });
  PN.balancePhases(pn);
  const project = { list: [pn], cur: 0, meta: { ...META } };

  // --- ölçüler (1:50'de 2,5 mm yazı)
  const tbl = DS.styleTable(doc), stName = DS.createStyle(tbl, 'PLAN_1-50');
  const nm = typeof stName === 'string' ? stName : 'PLAN_1-50';
  Object.assign(tbl[nm], DS.normalizeStyle({ ...tbl[nm], DIMSCALE: 50, DIMTXT: 2.2, DIMASZ: 2, DIMTSZ: 1, DIMEXO: 2, DIMEXE: 1.5, DIMGAP: 0.7, DIMDEC: 0 }, nm));
  DS.setCurrent(doc, nm);
  const props = { ...by('OLCU'), ...DS.propsFromStyle(DS.effectiveStyle(doc), { h0: 125, units: 4 }) };
  const chain = (pts, at, vert) => pts.slice(1).map((b, i) => { const a = pts[i], q = (v, o) => (vert ? [o, v] : [v, o]), e0 = vert ? (at < 0 ? 0 : W) : at < 0 ? 0 : H; return SD.linearDim(q(a, e0), q(b, e0), q(b, at), { rot: vert ? Math.PI / 2 : 0, props }); });
  add('Ölçüler', [
    ...chain([0, 1200, 3200, 4200, 6200, 8500, 10000, W], -450, false), ...chain([0, 7100, W], -800, false), ...chain([0, W], -1150, false),
    ...chain([0, 3900, 6200, W], H + 400, false), ...chain([0, 3850, 5350, H], -450, true), ...chain([0, H], -850, true),
  ]);

  // --- tek hat şeması ve cetvel (plânın sağında)
  const one = PN.panelEntities(doc, pn, [14000, H], 125, project.list, null);
  add('Tek hat ve cetvel', one.entities);

  // --- paftalar
  const vp = (cx, cy, w, h, mx, my, n) => ({ type: 'VIEWPORT', layer: 'PAFTA-PENCERE', viewportCenter: P(cx, cy), width: w, height: h, status: 2, viewportId: 0, displayCenter: { x: mx, y: my }, viewHeight: h * n, targetPoint: P(0, 0) });
  doc.addLayer('PAFTA-PENCERE', '#808080', { plot: false });
  const sheet = (name, no, viewports, extra) => {
    const fields = { PROJE: META.project, YER: META.location, YAPI_SAHIBI: META.owner, MUELLIF: META.author, CIZEN: 'ÖRNEK VERİ', KONTROL: 'ÖRNEK VERİ', PAFTA_ADI: name, PAFTA_NO: no, OLCEK: TB.scaleText(viewports, 1), TARIH: '25.12.2026', KAGIT: 'A3 yatay', REV: '0' };
    doc.layouts.push({ name, tab: +no, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [...TB.frameEntities(doc, 420, 297, fields, { meta: META, fileBase: 'Örnek proje' }), ...extra], viewports });
  };
  const LG = 'PAFTA-LEJANT';
  const legend = [['VC_ANA_PANO', 'Dağıtım panosu'], ['VC_SPOT', 'Tavan armatürü (LED)'], ['VC_ARMATUR_PANEL', 'LED panel armatür'], ['VC_APLIK', 'Aplik'], ['VC_ANAHTAR', 'Adi anahtar'], ['VC_ANAHTAR_KOMUTATOR', 'Komütatör'], ['VC_ANAHTAR_VAVIEN', 'Vavien'],
    ['VC_PRIZ_TOPRAKLI', 'Topraklı priz'], ['VC_PRIZ_CIFT', 'Çift topraklı priz'], ['VC_PRIZ_ETANJ', 'Etanj priz (IP44)'], ['VC_TV', 'TV prizi'], ['VC_DATA', 'Data prizi (RJ45)'], ['VC_DUMAN', 'Duman dedektörü']];
  // lejant sembolü yük değildir: aynı şekil ayrı adla (LEJANT_…) çizilir, ağ denetimi onu bağlanmamış yük saymaz
  const key = (s) => {
    SY.ensureSymbolBlock(doc, s);
    const name = s.replace(/^VC_/, 'LEJANT_');
    if (!doc.blocks.has(name)) doc.blocks.set(name, { ...structuredClone(doc.blocks.get(s)), name, entities: structuredClone(doc.blocks.get(s).entities).filter((e) => e.type !== 'ATTDEF') });
    return name;
  };
  const lines = (arr, x, y, h, dy) => arr.map((s, i) => text(LG, s, x, y - i * dy, h));
  sheet('TESİSAT PLANI', '01', [vp(163, 178, 272, 214, 5150, 3950, 50)], [
    text(LG, 'SEMBOLLER', 312, 278, 3.5),
    ...legend.flatMap(([s, l], i) => [ins(LG, key(s), 320, 268 - i * 9.5, 7), text(LG, l, 330, 268 - i * 9.5, 2.5, { va: 2 })]),
    { type: 'LINE', ...by('E-LINYE'), startPoint: P(314, 143), endPoint: P(326, 143) }, text(LG, 'Linye (pano/devre no)', 330, 143, 2.5, { va: 2 }),
    { type: 'LINE', ...by('E-AYD-KUMANDA'), lineTypeScale: 0.25, startPoint: P(314, 134), endPoint: P(326, 134) }, text(LG, 'Anahtar kumanda hattı', 330, 134, 2.5, { va: 2 }),
    text(LG, 'NOTLAR', 312, 121, 3.5),
    ...lines(['1. Sembol yanındaki sayı devre numarasıdır.', '2. Hatlar şematiktir; uzunluk çizimden okunur.', '3. Kesit ve koruma: 02 numaralı pafta.', '4. Ölçüler mm, yükseklikler m cinsindendir.', '5. Uygulama projesi değildir.'], 312, 114, 2.3, 5),
    text(LG, 'ÖRNEK VERİ HAKKINDA', 24, 60, 3.2),
    ...lines(['Bu proje programı tanıtmak için hazırlanmış kurgusal bir örnektir; gerçek bir yapı, kişi ya da firmayla ilgisi yoktur.', 'Kabuller: armatür 12–36 W, tek priz 300 W, çift priz 600 W, ayrı hatlı cihazlar 2000–2500 W; eşzamanlılık 0,6;', 'Ze = 0,35 Ω, Ik3 = 3 kA (gerçek projede ölçüm ya da dağıtım şirketi verisi kullanılır).'], 24, 53, 2.3, 5),
  ]);
  const b = one.entities.reduce((q, e) => { const s = e.startPoint || e.insertionPoint, t = e.type === 'LINE' ? e.endPoint : s; return [Math.min(q[0], s.x, t.x), Math.min(q[1], s.y, t.y), Math.max(q[2], s.x, t.x), Math.max(q[3], s.y, t.y)]; }, [Infinity, Infinity, -Infinity, -Infinity]);
  sheet('TEK HAT VE PANO CETVELİ', '02', [vp(160, 148.5, 272, 269, (b[0] + b[2]) / 2 + 600, (b[1] + b[3]) / 2, 50)], []);
  const setup = PS.defaultPageSetup({ area: 'layout', paper: 'A3', landscape: true, scale: 1, frame: false, titleBlock: false, fitPad: 0, margins: [0, 0, 0, 0] });
  PS.setDocPageSetups(doc, { v: 1, named: {}, current: Object.fromEntries(doc.layouts.map((L) => [L.name, setup])) });

  for (const L of doc.layouts) doc.paperDoc(L);
  const json = doc.toNative({ panel: pn, panels: project, ucs: null, app: 'VoltCAD', saved: SAVED });
  if (json.docExt?.time) Object.assign(json.docExt.time, { created: Date.parse(SAVED), updated: Date.parse(SAVED), edit: 0 }); // TIME kaydı saate bağlı kalmasın: aynı kaynak → aynı baytlar
  const packed = encodeVcad(json).data;
  return { doc, project, json, bytes: typeof packed === 'string' ? new TextEncoder().encode(packed) : packed, bbox: b };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { doc, project, bytes, bbox } = await buildSample();
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, bytes);
  console.log(`${path.relative(process.cwd(), OUT)}: ${doc.items.size} nesne, ${doc.layouts.length} pafta, ${project.list[0].circuits.length} devre, ${bytes.length} bayt`);
  const i = process.argv.indexOf('--pdf');
  if (i > 0) {
    const { plotPdf } = await import('../src/pdf.js'), { layoutPage } = await import('../src/plot/layoutpage.js');
    fs.mkdirSync(process.argv[i + 1], { recursive: true });
    for (const [k, L] of doc.layouts.entries()) { const p = layoutPage(doc, L); fs.writeFileSync(path.join(process.argv[i + 1], `pafta-${k + 1}.pdf`), (await plotPdf(p.doc, p.opts)).bytes); }
    console.log('tek hat kutusu', bbox);
  }
}
