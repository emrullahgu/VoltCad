// IFC4 dışa aktarma (Dalga 3D, ifcout): çizim + pano projesi → yansız dışa aktarma modeli (öğe listesi). Saf mantık (DOM yok).
// Belge: docs/features/ifcout.md §4
//
// Eşleme (IFC4 IfcElectricalDomain sınıfları):
//   aydınlatma sembolü (VC_ARMATUR_*, VC_SPOT, VC_APLIK, VC_ACIL_AYD, VC_PROJEKTOR; ARMATURTIPI atanmış ekleme) → IfcLightFixture
//   priz (VC_PRIZ_*) → IfcOutlet POWEROUTLET; data / TV / telefon prizi → DATAOUTLET / AUDIOVISUALOUTLET / TELEPHONEOUTLET
//   anahtar (VC_ANAHTAR*, VC_BUTON) → IfcSwitchingDevice TOGGLESWITCH / MOMENTARYSWITCH
//   pano (VC_TALI_PANO, VC_ANA_PANO, VC_KOMPANZASYON) → IfcElectricDistributionBoard; pano cetvelindeki ana şalter, devre
//     kesicileri, KAK'lar ve tali pano besleme şalterleri → IfcProtectiveDevice (panoya IfcRelAggregates ile bağlı)
//   linye güzergâhı (E-LINYE) → IfcCableSegment; tava (_tray) → IfcCableCarrierSegment; oda (_room) → IfcSpace
//   VSOLID → IfcBuildingElementProxy (gövde IfcTriangulatedFaceSet); sayaç / buat / dedektör / kamera ek sınıflar
// Tek hat şeması sembolleri (VC_MCB, VC_KAK …) fiziksel konum taşımadığı için dışa aktarılmaz; koruma cihazları pano
// cetvelinden gelir.
//
// Koordinat: IFC metre = (çizim − öteleme) · s; s = çizim birimi başına metre (ya da içe aktarılmış IFC modelinin
// yerleşiminin tersi, federasyon). Z kat tabanına göredir (kat kotu ayrıca IfcBuildingStorey yerleşimindedir).
import { insXY, planAngle } from '../ocs.js';
import { isMccbRow, isMccbMain } from '../selectivity.js';
import { worldVerts } from '../geometry.js';
import { symbolInfo, getAttr, parsePowerW, LINYE_LAYER, circuitOfRoute, routeLabels } from '../electrical.js';
import { effectiveBlockName, getTag } from '../devtag.js';
import { parseCable, estimateCableOd, normTray, isTrayPathType, TRAY_KEY } from '../tray3d.js';
import { pathOfEntity, sweepProfile, getElevation } from '../model3d.js';
import { flattenBulgeLoop } from '../kernel3d/profile.js';
import { decodeMesh, xfMesh, checkClosed } from '../kernel3d/mesh.js';
import { isAcisSolid, acisSolidMesh } from '../acis/solid.js';
import { ROOM_DEFAULTS } from '../light/room.js';
import { IFC_CLASSES, predefinedOf } from './psets.js';
import { t, tn, tOut } from '../i18n.js'; // uyarılar arayüz (t); IFC'ye yazılan ad / açıklama / kaynak çıktı dili (tOut)
import { curveShown } from '../readmark.js';

/** Montaj yükseklikleri (m, kat döşemesinden; PROJE KABULÜ — ayarlardan değiştirilir) */
export const DEFAULT_HEIGHTS = Object.freeze({ light: 2.8, outlet: 0.4, switch: 1.1, board: 1.5, cable: 2.9, tray: 3.0, sensor: 2.9, meter: 1.5, junction: 2.9, camera: 2.6, other: 1.0 });
/** Basitleştirilmiş gövde ölçüleri (m; x: sembol ekseni, y: dik, z: yükseklik) — yer tutucu kutular, ürün geometrisi değildir */
export const BOX = Object.freeze({
  panel: [0.6, 0.6, 0.08], lineer: [1.2, 0.2, 0.08], spot: [0.2, 0.2, 0.1], aplik: [0.3, 0.12, 0.15], acil: [0.35, 0.12, 0.06], projektor: [0.3, 0.2, 0.25],
  outlet: [0.08, 0.05, 0.08], switch: [0.08, 0.05, 0.08], board: [0.6, 0.25, 0.8], meter: [0.3, 0.2, 0.4], junction: [0.1, 0.1, 0.05],
  sensor: [0.12, 0.12, 0.05], camera: [0.2, 0.12, 0.12], breaker: [0.018, 0.07, 0.09], light: [0.6, 0.6, 0.08], other: [0.1, 0.1, 0.1],
});
/** Gövdenin yerleşim noktasına göre düşey konumu: 'top' (tavana asılı, kutunun üstü montaj kotunda), 'center', 'bottom' */
const ANCHOR = { light: 'top', sensor: 'top', junction: 'top', camera: 'top', outlet: 'center', switch: 'center', board: 'center', meter: 'center', other: 'bottom' };

/**
 * VoltCAD sembolü (etkin blok adı) → {cls, pre, kind (yükseklik / kutu anahtarı), box, extra}
 * extra: psets.js'nin okuduğu ek alanlar (soket sayısı, anahtar işlevi, IP …).
 */
export const SYMBOL_MAP = Object.freeze({
  VC_ARMATUR_PANEL: { cls: 'IfcLightFixture', pre: 'POINTSOURCE', kind: 'light', box: 'panel', extra: { mounting: 'RECESSED' } },
  VC_ARMATUR_LINEER: { cls: 'IfcLightFixture', pre: 'POINTSOURCE', kind: 'light', box: 'lineer', extra: { mounting: 'SURFACE' } },
  VC_SPOT: { cls: 'IfcLightFixture', pre: 'DIRECTIONSOURCE', kind: 'light', box: 'spot', extra: { mounting: 'RECESSED' } },
  VC_APLIK: { cls: 'IfcLightFixture', pre: 'POINTSOURCE', kind: 'light', box: 'aplik', h: 2.2, extra: { mounting: 'SURFACE', placing: 'WALL' } },
  VC_ACIL_AYD: { cls: 'IfcLightFixture', pre: 'SECURITYLIGHTING', kind: 'light', box: 'acil', h: 2.4, extra: { mounting: 'SURFACE', placing: 'WALL' } },
  VC_PROJEKTOR: { cls: 'IfcLightFixture', pre: 'DIRECTIONSOURCE', kind: 'light', box: 'projektor', extra: { mounting: 'SURFACE', placing: 'WALL' } },
  VC_PRIZ_TOPRAKLI: { cls: 'IfcOutlet', pre: 'POWEROUTLET', kind: 'outlet', box: 'outlet', extra: { sockets: 1, earth: true, ratedCurrent: 16, ratedVoltage: 230, poles: 1 } },
  VC_PRIZ_CIFT: { cls: 'IfcOutlet', pre: 'POWEROUTLET', kind: 'outlet', box: 'outlet', extra: { sockets: 2, earth: true, ratedCurrent: 16, ratedVoltage: 230, poles: 1 } },
  VC_PRIZ_ETANJ: { cls: 'IfcOutlet', pre: 'POWEROUTLET', kind: 'outlet', box: 'outlet', extra: { sockets: 1, earth: true, ratedCurrent: 16, ratedVoltage: 230, poles: 1, ip: 'IP44' } },
  VC_PRIZ_TRIFAZE: { cls: 'IfcOutlet', pre: 'POWEROUTLET', kind: 'outlet', box: 'outlet', extra: { sockets: 1, earth: true, ratedCurrent: 16, ratedVoltage: 400, poles: 3 } },
  VC_DATA: { cls: 'IfcOutlet', pre: 'DATAOUTLET', kind: 'outlet', box: 'outlet', extra: { sockets: 1 } },
  VC_TV: { cls: 'IfcOutlet', pre: 'AUDIOVISUALOUTLET', kind: 'outlet', box: 'outlet', extra: { sockets: 1 } },
  VC_TEL: { cls: 'IfcOutlet', pre: 'TELEPHONEOUTLET', kind: 'outlet', box: 'outlet', extra: { sockets: 1 } },
  VC_ANAHTAR: { cls: 'IfcSwitchingDevice', pre: 'TOGGLESWITCH', kind: 'switch', box: 'switch', extra: { gangs: 1, switchFn: 'ONOFFSWITCH' } },
  VC_ANAHTAR_KOMUTATOR: { cls: 'IfcSwitchingDevice', pre: 'TOGGLESWITCH', kind: 'switch', box: 'switch', extra: { gangs: 2, switchFn: 'ONOFFSWITCH' } },
  VC_ANAHTAR_VAVIEN: { cls: 'IfcSwitchingDevice', pre: 'TOGGLESWITCH', kind: 'switch', box: 'switch', extra: { gangs: 1, switchFn: 'DOUBLETHROWSWITCH' } },
  VC_BUTON: { cls: 'IfcSwitchingDevice', pre: 'MOMENTARYSWITCH', kind: 'switch', box: 'switch', extra: { gangs: 1 } },
  VC_TALI_PANO: { cls: 'IfcElectricDistributionBoard', pre: 'DISTRIBUTIONBOARD', kind: 'board', box: 'board' },
  VC_ANA_PANO: { cls: 'IfcElectricDistributionBoard', pre: 'SWITCHBOARD', kind: 'board', box: 'board' },
  VC_KOMPANZASYON: { cls: 'IfcElectricDistributionBoard', pre: 'USERDEFINED', objectType: 'KOMPANZASYON', kind: 'board', box: 'board' },
  VC_SAYAC: { cls: 'IfcFlowMeter', pre: 'ENERGYMETER', kind: 'meter', box: 'meter' },
  VC_BUAT: { cls: 'IfcJunctionBox', pre: 'POWER', kind: 'junction', box: 'junction' },
  VC_DUMAN: { cls: 'IfcSensor', pre: 'SMOKESENSOR', kind: 'sensor', box: 'sensor' },
  VC_ISI: { cls: 'IfcSensor', pre: 'HEATSENSOR', kind: 'sensor', box: 'sensor' },
  VC_KAMERA: { cls: 'IfcAudioVisualAppliance', pre: 'CAMERA', kind: 'camera', box: 'camera' },
});
/** Tek hat (şema) sembolleri: dışa aktarılmaz (fiziksel konum değil) */
const SCHEMATIC_CATS = new Set(['tek_hat', 'sema', 'fv', 'topraklama']);
const TRAY_PRE = { tava: 'CABLETRAYSEGMENT', merdiven: 'CABLELADDERSEGMENT', tel: 'CABLETRAYSEGMENT', kanal: 'CABLETRUNKINGSEGMENT' };
const KIND_OF_CLS = { IfcLightFixture: 'light', IfcOutlet: 'outlet', IfcSwitchingDevice: 'switch', IfcElectricDistributionBoard: 'board', IfcFlowMeter: 'meter', IfcJunctionBox: 'junction', IfcSensor: 'sensor', IfcAudioVisualAppliance: 'camera', IfcProtectiveDevice: 'other', IfcBuildingElementProxy: 'other' };

/**
 * Kullanıcı blok eşlemesi metni → {BLOK: {cls, pre}}. Satır biçimi: "BLOK = IfcLightFixture" ya da "BLOK = IfcOutlet:DATAOUTLET";
 * '#' ile başlayan satırlar yorumdur. Geçersiz satırlar warnings'e yazılır.
 */
export function parseBlockMap(text, warnings = []) {
  const out = {};
  String(text || '').split(/\r\n|\r|\n/).forEach((line, i) => {
    const s = line.trim();
    if (!s || s.startsWith('#')) return;
    const m = /^(.+?)\s*[=:]\s*(Ifc[A-Za-z]+)(?:\s*[:.]\s*([A-Z_]+))?$/i.exec(s);
    const cls = m && Object.keys(IFC_CLASSES).find((c) => c.toLowerCase() === m[2].toLowerCase());
    if (!m || !cls) { warnings.push(t('Blok eşlemesi {n}. satır anlaşılmadı: "{text}"', { n: i + 1, text: s })); return; }
    out[m[1].trim().toUpperCase()] = { cls, pre: predefinedOf(cls, m[3] || 'NOTDEFINED') };
  });
  return out;
}

const finite = (v) => Number.isFinite(+v) && v !== '' && v != null;
const numOr = (v, d) => (finite(v) ? +v : d);

/** Çizim → IFC metre dönüşümü {s, ox, oy}: X = (x − ox)·s, Y = (y − oy)·s, Z = z·s */
export function makeXf({ unitMm = 1, place = null } = {}) {
  if (place && place.k > 0) return { s: 1 / place.k, ox: +place.ox || 0, oy: +place.oy || 0, from: 'ifc' };
  return { s: (+unitMm > 0 ? +unitMm : 1) / 1000, ox: 0, oy: 0, from: 'units' };
}
const X = (xf, p) => [((+p[0] || 0) - xf.ox) * xf.s, ((+p[1] || 0) - xf.oy) * xf.s, (+p[2] || 0) * xf.s];

/** Kapalı polyline halkası (çizim birimi, [x,y][]) */
function polyRing(e) {
  const loop = worldVerts(e);
  const pts = flattenBulgeLoop(loop, 32);
  const out = [];
  for (const p of pts) { const q = out[out.length - 1]; if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-9) out.push(p); }
  if (out.length > 2 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 1e-9) out.pop();
  return out;
}
const ringArea = (r) => { let a = 0; for (let i = 0, n = r.length; i < n; i++) { const p = r[i], q = r[(i + 1) % n]; a += (p[0] - r[0][0]) * (q[1] - r[0][1]) - (q[0] - r[0][0]) * (p[1] - r[0][1]); } return a / 2; };
const ringPerim = (r) => { let L = 0; for (let i = 0, n = r.length; i < n; i++) { const p = r[i], q = r[(i + 1) % n]; L += Math.hypot(q[0] - p[0], q[1] - p[1]); } return L; };
function inRing(r, x, y) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
const pathLen = (pts) => { let L = 0; for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]); return L; };

/** Sekizgen (n-gen) kesitli boru ağı (metre) — kablo gövdesi */
export function tubeMesh(pts, r, n = 8) {
  const ring = [];
  for (let i = 0; i < n; i++) { const a = (2 * Math.PI * i) / n; ring.push([r * Math.cos(a), r * Math.sin(a) + r]); }
  return sweepProfile([ring], pts, { maxTurnDeg: 179 }).mesh;
}
/** U kesitli tava ağı (metre): taban ekseni yol üzerinde, et kalınlığı th */
export function trayUMesh(pts, w, h) {
  const th = Math.min(0.002, w / 10, h / 4);
  const ring = [[-w / 2, 0], [w / 2, 0], [w / 2, h], [w / 2 - th, h], [w / 2 - th, th], [-w / 2 + th, th], [-w / 2 + th, h], [-w / 2, h]];
  return sweepProfile([ring], pts, { maxTurnDeg: 179 }).mesh;
}

/** Pano cetveli sonuçları (InUsed, ana şalter) — hesap başarısızsa ham değerler */
function panelResults(project, compute) {
  if (!compute || !project?.list?.length) return new Map();
  try { return compute(project.list, project.source) || new Map(); } catch { return new Map(); }
}

/**
 * Dışa aktarma modeli.
 * @param {object} doc CadDocument benzeri ({items, order, layers, blocks})
 * @param {object} o
 * @param {object} [o.project] pano projesi ({list: Panel[], source})
 * @param {Function} [o.computeProject] src/panel.js computeProject (verilirse InUsed / ana şalter akımları kullanılır)
 * @param {{s, ox, oy}} [o.xf] çizim → IFC metre (makeXf)
 * @param {object} [o.heights] montaj yükseklikleri (DEFAULT_HEIGHTS üzerine)
 * @param {object} [o.include] {devices, breakers, cables, trays, spaces, solids, unplacedPanels} (hepsi varsayılan true)
 * @param {object} [o.blockMap] parseBlockMap çıktısı (VoltCAD dışı bloklar)
 * @param {boolean} [o.onlyVisible] kapalı / dondurulmuş katmanlar atlanır (varsayılan true)
 * @param {string} [o.cableBody] 'mesh' (sekizgen boru, varsayılan) | 'swept' (IfcSweptDiskSolid) | 'none'
 * @returns {{items: object[], circuits: object[], warnings: string[], skipped: object, xf}}
 *   öğe: {key, uid, cls, pre, objectType?, name, tag?, desc?, typeKey, typeName, at: [x,y,z] (kat tabanına göre m), rot,
 *         body: {kind:'box', dx, dy, dz, z0} | {kind:'mesh', pos, tri, closed} | {kind:'extrude', ring, depth} |
 *               {kind:'disk', pts, r} | null, axis?: [[x,y,z]…] (yerel), parent?: key, circuit?: key, p: {…}}
 */
export function collectExport(doc, o = {}) {
  const xf = o.xf || makeXf({ unitMm: o.unitMm });
  const H = { ...DEFAULT_HEIGHTS, ...(o.heights || {}) };
  const inc = { devices: true, breakers: true, cables: true, trays: true, spaces: true, solids: true, unplacedPanels: true, ...(o.include || {}) };
  const onlyVisible = o.onlyVisible !== false;
  const blockMap = o.blockMap || {};
  const warnings = [];
  const skipped = { schematic: 0, hidden: 0, unknownBlocks: 0, badGeometry: 0, noUid: 0 };
  const items = [];
  const keys = new Set();
  const project = o.project || null;
  const results = panelResults(project, o.computeProject);
  const layerHidden = (name) => { const L = doc.layers?.get?.(name); return !!(L && (L.off || L.frozen)); };
  const order = Array.isArray(doc.order) ? doc.order : [...(doc.items?.keys?.() || [])];
  // Çakışan anahtara '+' eklenir: ilk nesnenin GlobalId'si kararlı kalır, sonrakiler ayrışır.
  const uniqueKey = (k) => {
    while (keys.has(k)) k += '+';
    keys.add(k);
    return k;
  };
  const keyOf = (e, id) => {
    let k = typeof e?.uid === 'string' && e.uid ? e.uid : null;
    if (!k) { skipped.noUid++; k = `id:${id}`; }
    return uniqueKey(k);
  };
  const mountZ = (e, kind, def) => {
    if (finite(e?._illum?.z)) return +e._illum.z;
    const z = getElevation(e) || +e?.insertionPoint?.z || 0;
    if (Math.abs(z) > 1e-9) return z * xf.s;
    return def ?? H[kind] ?? H.other;
  };

  // ---- odalar (önce: armatür varsayılan kotu oda tavanından)
  const rooms = [];
  for (const id of order) {
    const e = doc.items.get(id)?.e;
    if (!e || !e._room || !(e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D') || !(e.flag & 1)) continue;
    if (onlyVisible && layerHidden(e.layer)) continue;
    const ringD = polyRing(e);
    if (ringD.length < 3) { skipped.badGeometry++; continue; }
    let ring = ringD.map((p) => { const q = X(xf, [p[0], p[1], 0]); return [q[0], q[1]]; });
    if (ringArea(ring) < 0) ring = ring.reverse();
    const d = e._room || {};
    const Hroom = numOr(d.H, ROOM_DEFAULTS.H), zf = numOr(d.zf, ROOM_DEFAULTS.zF);
    rooms.push({ id, e, ring, H: Hroom, zf, area: ringArea(ring), name: d.n || '' });
  }
  const roomAt = (x, y) => rooms.find((r) => inRing(r.ring, x, y)) || null;

  // ---- semboller
  const boards = new Map(); // pano adı → öğe
  if (inc.devices) {
    for (const id of order) {
      const e = doc.items.get(id)?.e;
      if (e?.type !== 'INSERT' || e._ifc) continue;
      if (onlyVisible && layerHidden(e.layer)) { skipped.hidden++; continue; }
      const bn = effectiveBlockName(e);
      const info = symbolInfo(bn) || symbolInfo(e.name);
      let map = SYMBOL_MAP[bn] || SYMBOL_MAP[e.name] || null;
      const user = blockMap[String(e.name).toUpperCase()] || blockMap[String(bn).toUpperCase()];
      if (user) {
        const kind = KIND_OF_CLS[user.cls] || 'other';
        map = { cls: user.cls, pre: user.pre, kind, box: kind === 'light' ? 'light' : BOX[kind] ? kind : 'other' };
      }
      if (!map && e._illum?.t) map = { cls: 'IfcLightFixture', pre: 'POINTSOURCE', kind: 'light', box: 'light' };
      if (!map) {
        if (info && SCHEMATIC_CATS.has(info.cat)) skipped.schematic++;
        else if (!/^\*/.test(e.name || '')) skipped.unknownBlocks++;
        continue;
      }
      const [x, y] = X(xf, [...insXY(e), 0]);
      const rm = roomAt(x, y);
      let defZ = map.h ?? H[map.kind];
      if (map.kind === 'light' && map.h == null && rm) defZ = rm.zf + rm.H;
      const z = mountZ(e, map.kind, defZ);
      const [dx, dy, dz] = BOX[map.box] || BOX.other;
      const anchor = ANCHOR[map.kind] || 'bottom';
      const z0 = anchor === 'top' ? -dz : anchor === 'center' ? -dz / 2 : 0;
      const pano = getAttr(e, 'PANO') || null, devre = getAttr(e, 'DEVRE') || null;
      const guc = getAttr(e, 'GUC');
      const powerW = parsePowerW(guc); // pano cetveliyle aynı okuma
      const circuit = pano && devre && map.kind !== 'board' ? `${pano}/${devre}` : null;
      const dt = getTag(e, 'DT') || null;
      const label = info?.label || bn || e.name;
      const it = {
        key: keyOf(e, id), uid: e.uid || null, cls: map.cls, pre: predefinedOf(map.cls, map.pre), objectType: map.objectType || null,
        name: dt || (map.kind === 'board' && pano) || label, tag: dt || null, desc: label,
        typeKey: `${map.cls}|${map.pre}|${bn}`, typeName: label,
        at: [x, y, z], rot: planAngle(e, +e.rotation || 0), body: { kind: 'box', dx, dy, dz, z0 }, circuit,
        p: {
          uid: e.uid || null, source: `VoltCAD INSERT ${e.name}`, block: bn, layer: e.layer || '0', panel: pano, circuit, circuitNo: devre, powerW,
          dt, fn: getTag(e, 'ISLEV') || null, loc: getTag(e, 'KONUM') || null, catalogId: typeof e.catalogId === 'string' ? e.catalogId : null,
          lumType: e._illum?.t || null, mountH: z, reference: typeof e.catalogId === 'string' ? e.catalogId : bn, ...(map.extra || {}),
        },
      };
      if (map.kind === 'light' && rm && finite(rm.e._room?.mf)) it.p.mf = +rm.e._room.mf;
      if (map.kind === 'board') {
        const pn = project?.list?.find((q) => q.name === pano) || null;
        if (pn) {
          const r = results.get(pn.name);
          it.p.ratedVoltage = +pn.U || 400; it.p.ratedCurrent = +pn.mainIn > 0 ? +pn.mainIn : r?.main || null; it.p.poles = 3; it.p.icn = +pn.Icn || null;
          it.p.catalogId = it.p.catalogId || pn.mainCatalogId || null;
        }
        if (pano && !boards.has(pano)) boards.set(pano, it); else if (pano) warnings.push(t('"{name}" adlı birden çok pano sembolü var — cetvel ilkine bağlandı', { name: pano }));
        else warnings.push(t('Pano sembolünde PANO özniteliği yok ({label}) — koruma cihazları bağlanamaz', { label }));
      }
      items.push(it);
    }
  }

  // ---- pano cetveli: koruma cihazları
  const circuits = new Map(); // 'PANO/DEVRE' → {key, panel, no, desc, kind, members: key[]}
  const circ = (panel, no, extra = {}) => {
    const k = `${panel}/${no}`;
    let c = circuits.get(k);
    if (!c) { c = { key: k, panel, no: String(no), desc: '', kind: '', members: [], ...extra }; circuits.set(k, c); }
    else Object.assign(c, Object.fromEntries(Object.entries(extra).filter(([, v]) => v != null && v !== '')));
    return c;
  };
  if (project?.list?.length) {
    const seenPanels = new Set();
    for (const pn of project.list) {
      let board = boards.get(pn.name) || null;
      if (!board && inc.unplacedPanels && inc.devices) {
        const r = results.get(pn.name);
        board = {
          key: `panel:${pn.name}`, uid: null, cls: 'IfcElectricDistributionBoard', pre: pn.parent ? 'DISTRIBUTIONBOARD' : 'SWITCHBOARD', name: pn.name, desc: tOut('Pano (planda sembolü yok)'),
          typeKey: `IfcElectricDistributionBoard|${pn.parent ? 'DISTRIBUTIONBOARD' : 'SWITCHBOARD'}|cetvel`, typeName: tOut('Pano'), at: [0, 0, H.board], rot: 0, body: null,
          p: { source: tOut('VoltCAD pano cetveli'), panel: pn.name, ratedVoltage: +pn.U || 400, ratedCurrent: +pn.mainIn > 0 ? +pn.mainIn : r?.main || null, poles: 3, icn: +pn.Icn || null, catalogId: pn.mainCatalogId || null, reference: pn.mainCatalogId || null },
        };
        board.key = uniqueKey(board.key);
        items.push(board);
        boards.set(pn.name, board);
        warnings.push(t('{name}: planda pano sembolü yok — yerleşimsiz, gövdesiz pano olarak yazıldı', { name: pn.name }));
      }
      if (seenPanels.has(pn.name)) warnings.push(t('"{name}" adlı birden çok pano cetveli var — koruma cihazları aynı panoya yazıldı', { name: pn.name }));
      seenPanels.add(pn.name);
      const seenNo = new Set();
      for (const c of pn.circuits || []) {
        if (seenNo.has(String(c.no))) warnings.push(t('{name}: {no} numaralı birden çok devre var — devre numaralarını düzeltin', { name: pn.name, no: c.no }));
        seenNo.add(String(c.no));
      }
      for (const c of pn.circuits || []) circ(pn.name, c.no, { desc: c.desc || '', kind: c.kind || '', phase: c.phase || '' });
      if (!board || !inc.breakers) continue;
      const res = results.get(pn.name);
      const rowOf = (no) => res?.rows?.find((r) => String(r.no) === String(no)) || null;
      const devs = [];
      const dev = (role, pre, p, name, circuitKey = null) => devs.push({ role, pre, p, name, circuitKey });
      const mccb = (c, In) => isMccbRow({ In, devKind: c?.devKind });
      const cb = (c, In, def) => (mccb(c, In) ? { mccb: true } : { curve: c?.curve || def }); // kompakt şalterin B/C/D eğrisi yoktur
      const mainIn = +pn.mainIn > 0 ? +pn.mainIn : res?.main || null;
      dev('main', 'CIRCUITBREAKER', { ratedCurrent: mainIn, ...(isMccbMain(pn, mainIn) ? { mccb: true } : {}), poles: 3, ratedVoltage: +pn.U || 400, icn: +pn.Icn || null, catalogId: pn.mainCatalogId || null }, tOut('{name} ana şalter', { name: pn.name }));
      if (+pn.mainRcd > 0) dev('mainrcd', 'RESIDUALCURRENTCIRCUITBREAKER', { sensitivity: +pn.mainRcd / 1000, poles: 4, ratedVoltage: +pn.U || 400 }, tOut('{name} ana KAK {mA} mA', { name: pn.name, mA: +pn.mainRcd }));
      for (const c of pn.circuits || []) {
        const r = rowOf(c.no);
        const In = +c.In > 0 ? +c.In : r?.InUsed || null;
        const three = c.phase === '3F';
        const ck = `${pn.name}/${c.no}`;
<<<<<<< HEAD
        dev(`cb:${c.no}`, 'CIRCUITBREAKER', { ratedCurrent: In, poles: three ? 3 : 1, ratedVoltage: three ? +pn.U || 400 : +pn.U1 || 230, ...cb(c, In, 'B'), icn: +c.Icn || +pn.Icn || null, catalogId: c.catalogId || null, circuit: ck, circuitNo: String(c.no), circuitKind: c.kind || null, phase: c.phase || null, panel: pn.name },
          `${pn.name}-${c.no} ${mccb(c, In) ? 'MCCB ' : c.curve || 'B'}${In || ''} A`, ck);
=======
        dev(`cb:${c.no}`, 'CIRCUITBREAKER', { ratedCurrent: In, poles: three ? 3 : 1, ratedVoltage: three ? +pn.U || 400 : +pn.U1 || 230, ...cb(c, In, 'B'), icn: +pn.Icn || null, catalogId: c.catalogId || null, circuit: ck, circuitNo: String(c.no), circuitKind: c.kind || null, phase: c.phase || null, panel: pn.name },
          `${pn.name}-${c.no} ${mccb(c, In) ? 'MCCB ' : curveShown(c)}${In || ''} A`, ck);
>>>>>>> 689be25f5fe4939f9147eb11e9273cee0f7d07b8
        if (c.rcd) {
          const idn = +c.rcdIdn > 0 ? +c.rcdIdn : 30;
          dev(`rcd:${c.no}`, 'RESIDUALCURRENTCIRCUITBREAKER', { sensitivity: idn / 1000, poles: three ? 4 : 2, ratedVoltage: three ? +pn.U || 400 : +pn.U1 || 230, circuit: ck, circuitNo: String(c.no), panel: pn.name, rcdType: c.rcdType || 'A' },
            `${pn.name}-${c.no} KAK ${idn} mA ${c.rcdType || 'A'}`, ck);
        }
      }
      for (const child of project.list.filter((q) => q.parent === pn.name)) {
        const r = rowOf(`→${child.name}`);
        const In = +child.feeder?.In > 0 ? +child.feeder.In : r?.InUsed || null;
        dev(`feeder:${child.name}`, 'CIRCUITBREAKER', { ratedCurrent: In, poles: 3, ratedVoltage: +pn.U || 400, ...(+child.feeder?.Icn > 0 ? { icn: +child.feeder.Icn } : {}), ...cb(child.feeder, In, 'C'), panel: pn.name, circuit: `${pn.name}/→${child.name}` }, tOut('{name} → {child} besleme şalteri', { name: pn.name, child: child.name }));
      }
      // gövde: panonun içinde DIN modülleri sırası (yer tutucu)
      const [bw] = BOX.board;
      const [mw, md, mh] = BOX.breaker;
      const perRow = Math.max(1, Math.floor((bw - 0.06) / mw));
      devs.forEach((d, i) => {
        const col = i % perRow, row = Math.floor(i / perRow);
        const lx = -bw / 2 + 0.03 + (col + 0.5) * mw, lz = 0.3 - row * (mh + 0.03);
        const ca = Math.cos(board.rot), sa = Math.sin(board.rot);
        const key = uniqueKey(`${board.key}:${d.role}`);
        items.push({
          key, uid: null, cls: 'IfcProtectiveDevice', pre: d.pre, name: d.name, desc: d.pre === 'CIRCUITBREAKER' ? tOut('Devre kesici') : tOut('Kaçak akım koruma'),
          typeKey: `IfcProtectiveDevice|${d.pre}|${d.p.mccb ? 'MCCB' : d.p.curve || ''}${d.p.ratedCurrent || ''}${d.p.sensitivity ? `|${d.p.sensitivity}` : ''}`,
          typeName: d.pre === 'CIRCUITBREAKER' ? tOut('Devre kesici {spec}', { spec: `${d.p.mccb ? 'MCCB' : d.p.curve || ''}${d.p.ratedCurrent ? ` ${d.p.ratedCurrent} A` : ''}`.trim() }).trim() : tOut('KAK {mA} mA', { mA: Math.round((d.p.sensitivity || 0) * 1000) }),
          at: [board.at[0] + lx * ca, board.at[1] + lx * sa, board.at[2] + lz], rot: board.rot,
          body: board.body ? { kind: 'box', dx: mw, dy: md, dz: mh, z0: -mh / 2 } : null, parent: board.key, circuit: d.circuitKey,
          p: { source: tOut('VoltCAD pano cetveli'), reference: d.p.catalogId || null, ...d.p },
        });
      });
    }
  }

  // ---- kablolar (linye güzergâhları)
  if (inc.cables) {
    const labels = routeLabels(doc, (project?.list || []).map((p) => p.name));
    for (const id of order) {
      const e = doc.items.get(id)?.e;
      if (!e || !(e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D' || e.type === 'LINE')) continue;
      if (e.layer !== LINYE_LAYER && !e._circuit) continue;
      if (onlyVisible && layerHidden(e.layer)) { skipped.hidden++; continue; }
      const ck = circuitOfRoute(doc, e, labels);
      const pa = pathOfEntity(e, { segments: 16 });
      if (!pa || pa.pts.length < 2) { skipped.badGeometry++; continue; }
      let pts = pa.pts.map((p) => X(xf, p));
      if (pts.every((p) => Math.abs(p[2]) < 1e-9)) pts = pts.map((p) => [p[0], p[1], H.cable]);
      const [panel, no] = ck ? [ck.slice(0, ck.lastIndexOf('/')), ck.slice(ck.lastIndexOf('/') + 1)] : [null, null];
      const pc = panel ? project?.list?.find((q) => q.name === panel)?.circuits?.find((c) => String(c.no) === String(no)) : null;
      const cab = parseCable(pc?.cable);
      const odMm = +pc?.od > 0 ? +pc.od : estimateCableOd({ cores: cab?.cores ?? 3, S: cab?.S ?? pc?.S ?? 2.5, extra: cab?.extra })?.od || 10;
      const r = odMm / 2000;
      const L = pathLen(pts);
      const p0 = pts[0];
      const local = pts.map((q) => [q[0] - p0[0], q[1] - p0[1], q[2] - p0[2]]);
      let body = null;
      if (o.cableBody === 'swept') body = { kind: 'disk', pts: local, r };
      else if (o.cableBody !== 'none') { try { const m = tubeMesh(local.map((q) => [q[0], q[1], q[2] - r]), r); body = { kind: 'mesh', pos: m.pos, tri: m.tri, closed: true }; } catch (err) { skipped.badGeometry++; warnings.push(t('Kablo gövdesi üretilemedi ({id}): {msg}', { id: ck || id, msg: err.message })); } }
      items.push({
        key: keyOf(e, id), uid: e.uid || null, cls: 'IfcCableSegment', pre: 'CABLESEGMENT', name: ck ? `${ck} ${pc?.cable || ''}`.trim() : tOut('Kablo'), desc: pc?.desc || tOut('Linye güzergâhı'),
        typeKey: `IfcCableSegment|CABLESEGMENT|${pc?.cable || ''}`, typeName: pc?.cable || tOut('Kablo'), at: p0, rot: 0, body, axis: local, circuit: ck,
        p: { uid: e.uid || null, source: `VoltCAD ${e.type} (${e.layer})`, layer: e.layer, panel, circuit: ck, circuitNo: no, cable: pc?.cable || null, S: cab?.S ?? (+pc?.S || null), cores: cab?.cores ?? null, od: odMm / 1000, length: L, catalogId: pc?.cableCatalogId || null, reference: pc?.cableCatalogId || pc?.cable || null },
      });
    }
  }

  // ---- tavalar
  if (inc.trays) {
    for (const id of order) {
      const e = doc.items.get(id)?.e;
      if (!isTrayPathType(e)) continue;
      const tray = normTray(e?.[TRAY_KEY]);
      if (!tray) continue;
      if (onlyVisible && layerHidden(e.layer)) { skipped.hidden++; continue; }
      const pa = pathOfEntity(e, { segments: 32 });
      if (!pa || pa.pts.length < 2) { skipped.badGeometry++; continue; }
      let pts = (pa.closed ? [...pa.pts, pa.pts[0]] : pa.pts).map((p) => X(xf, p));
      if (pts.every((p) => Math.abs(p[2]) < 1e-9)) pts = pts.map((p) => [p[0], p[1], H.tray]);
      const w = tray.w / 1000, h = tray.h / 1000;
      const p0 = pts[0];
      const local = pts.map((q) => [q[0] - p0[0], q[1] - p0[1], q[2] - p0[2]]);
      let body = null;
      try { const m = trayUMesh(local, w, h); body = { kind: 'mesh', pos: m.pos, tri: m.tri, closed: true }; } catch (err) { skipped.badGeometry++; warnings.push(t('Tava gövdesi üretilemedi ({id}): {msg}', { id: tray.name || id, msg: err.message })); }
      const pre = TRAY_PRE[tray.kind] || 'CABLETRAYSEGMENT';
      items.push({
        key: keyOf(e, id), uid: e.uid || null, cls: 'IfcCableCarrierSegment', pre, name: tray.name || tOut('Tava {w}×{h}', { w: tray.w, h: tray.h }), desc: `${tray.kind} ${tray.w}×${tray.h} mm`,
        typeKey: `IfcCableCarrierSegment|${pre}|${tray.kind}|${tray.w}x${tray.h}`, typeName: `${tray.kind} ${tray.w}×${tray.h} mm`, at: p0, rot: 0, body, axis: local,
        p: { uid: e.uid || null, source: `VoltCAD ${e.type} (_tray)`, layer: e.layer, trayW: w, trayH: h, trayKind: tray.kind, length: pathLen(pts), reference: `${tray.kind} ${tray.w}x${tray.h}`, cover: tray.kind === 'kanal' ? true : null },
      });
    }
  }

  // ---- mahaller
  if (inc.spaces) {
    for (const r of rooms) {
      const e = r.e;
      items.push({
        key: keyOf(e, r.id), uid: e.uid || null, cls: 'IfcSpace', pre: 'INTERNAL', name: r.name || tOut('Oda {n}', { n: items.filter((x) => x.cls === 'IfcSpace').length + 1 }), desc: tOut('VoltCAD oda modeli'),
        longName: r.name || null, at: [0, 0, r.zf], rot: 0, body: { kind: 'extrude', ring: r.ring, depth: r.H },
        p: { uid: e.uid || null, source: tOut('VoltCAD ODA'), layer: e.layer, area: r.area, height: r.H, perimeter: ringPerim(r.ring), reference: r.name || null },
      });
    }
  }

  // ---- VSOLID ve ACIS (3DSOLID / BODY) katıları
  if (inc.solids) {
    for (const id of order) {
      const e = doc.items.get(id)?.e, acis = isAcisSolid(e);
      if (!acis && (e?.type !== 'VSOLID' || typeof e.mesh !== 'string')) continue;
      if (onlyVisible && layerHidden(e.layer)) { skipped.hidden++; continue; }
      let m;
      if (acis) {
        const r = acisSolidMesh(e);
        if (r.error) { skipped.badGeometry++; warnings.push(t('{type} katıya çevrilemedi: {error}', { type: e.type, error: r.error })); continue; }
        m = r.mesh;
      } else try { m = xfMesh(decodeMesh(e.mesh), e._xf || null, 0); } catch (err) { skipped.badGeometry++; warnings.push(t('VSOLID çözülemedi: {msg}', { msg: err.message })); continue; }
      const P = m.pos;
      if (!P.length || !m.tri.length) {
        skipped.badGeometry++;
        warnings.push(t('VSOLID çözülemedi: {msg}', { msg: t('Katı hacmi geçersiz') }));
        continue;
      }
      const closed = checkClosed(m).closed;
      if (!closed) warnings.push(t('Açık ağ ({id}) IFC’ye yüzey olarak yazıldı, hacim hesaplanmadı.', { id: e.handle || id }));
      let mn = [Infinity, Infinity, Infinity];
      const W = new Float64Array(P.length);
      for (let i = 0; i < P.length; i += 3) {
        const q = X(xf, [P[i], P[i + 1], P[i + 2]]);
        W[i] = q[0]; W[i + 1] = q[1]; W[i + 2] = q[2];
        for (let a = 0; a < 3; a++) if (q[a] < mn[a]) mn[a] = q[a];
      }
      for (let i = 0; i < W.length; i += 3) { W[i] -= mn[0]; W[i + 1] -= mn[1]; W[i + 2] -= mn[2]; }
      let vol = 0;
      for (let t = 0; t < m.tri.length; t += 3) {
        const a = m.tri[t] * 3, b = m.tri[t + 1] * 3, c = m.tri[t + 2] * 3;
        vol += (W[a] * (W[b + 1] * W[c + 2] - W[b + 2] * W[c + 1]) - W[a + 1] * (W[b] * W[c + 2] - W[b + 2] * W[c]) + W[a + 2] * (W[b] * W[c + 1] - W[b + 1] * W[c])) / 6;
      }
      if (xf.s < 0) vol = -vol;
      const op = e.history?.op || 'import', nm = acis ? e.type : `VSOLID (${op})`;
      items.push({
        key: keyOf(e, id), uid: e.uid || null, cls: 'IfcBuildingElementProxy', pre: 'ELEMENT', name: nm, desc: tOut('VoltCAD katısı'),
        typeKey: 'IfcBuildingElementProxy|ELEMENT|VSOLID', typeName: tOut('VoltCAD katısı'), at: mn, rot: 0, body: { kind: 'mesh', pos: W, tri: m.tri, closed },
        p: { uid: e.uid || null, source: acis ? `AutoCAD ${e.type}` : `VoltCAD VSOLID (${op})`, layer: e.layer || '0', volume: closed ? Math.abs(vol) || null : null },
      });
    }
  }

  // ---- devre üyelikleri
  for (const it of items) {
    if (!it.circuit) continue;
    const i = it.circuit.lastIndexOf('/');
    const c = circ(it.circuit.slice(0, i), it.circuit.slice(i + 1));
    c.members.push(it.key);
  }
  const circuitList = [...circuits.values()].filter((c) => c.members.length);
  if (skipped.schematic) warnings.push(tn('{n} tek hat / şema sembolü dışa aktarılmadı (koruma cihazları pano cetvelinden yazılır)', skipped.schematic));
  if (skipped.unknownBlocks) warnings.push(tn('{n} tanınmayan blok eklemesi atlandı — gerekirse blok eşlemesine ekleyin', skipped.unknownBlocks));
  if (skipped.noUid) warnings.push(tn('{n} nesnede kalıcı UID yok — GlobalId nesne numarasından türetildi (kaydedip yeniden dışa aktarın)', skipped.noUid));
  return { items, circuits: circuitList, warnings, skipped, xf };
}
