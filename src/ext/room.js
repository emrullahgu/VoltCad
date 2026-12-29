// Oda modeli (Dalga 2d-L8): ODA (oda sınırı + yükseklik + ρ), ODAACIKLIK (pencere / kapı / boşluk), ODAENGEL (mobilya, kolon),
// ODAYUZEY (otomatik hesap yüzeyleri), ODAUF (oda indeksi k + kullanım faktörü yaklaşığı + lümen yöntemi), "Oda" paleti,
// 3B görünüm (registerView3DAddon) ve getRooms sağlayıcısı. Hesap kodu: src/light/room.js. Belge: docs/features/room.md
//
// Saklama (çizim nesnesinde; TAŞI / KOPYALA / geri al ile birlikte gider; .vcad'de nesneyle, DXF 2004'te VOLTCAD XDATA'sında):
//   _room   : E-AYD-ODA katmanındaki kapalı polyline (oda sınırı) — {n, H, wp, zf, su, mf, rc, rw, rf, wr, ao, p}
//   _roomop : açıklık — duvar üstündeki açık polyline / LINE (ODAACIKLIK ile çizilir) ya da kapı / pencere bloğu eklemesi
//   _roomob : engel — kapalı polyline ya da blok eklemesi (izi: dönüşe hizalı sınır dikdörtgeni)
// Adı kapı / pencere desenine uyan bloklar (KAPI, DOOR, PENCERE, WINDOW …) oda tanımında "ao" kapatılmadıkça kendiliğinden
// açıklık sayılır (kalıcı veri yazılmaz). Proje ayarları extData('room').
import { worldVerts } from '../geometry.js';
import {
  registerCommand, registerAction, registerTool, registerMenuItem, registerReportSection, registerXdataField, registerTab, registerView3DAddon,
  registerRoomProvider, registerTxHook, registry, getHost, extData, getRooms,
} from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import {
  buildRoom, sanitizeRoomDef, encodeRoomDef, decodeRoomDef, sanitizeOpeningDef, encodeOpeningDef, decodeOpeningDef, sanitizeObstacleDef,
  encodeObstacleDef, decodeObstacleDef, attachToWall, classifyOpeningBlock, orientedFootprint, roomStats, roomIndex, walls, toThree,
  utilisationFactor, lumenFromRoom, pointInRing, cleanRingInfo, ringCentroid, signedArea, describeRoom, remapWallRho, DEFAULT_RHO, ROOM_DEFAULTS, OPENING_KINDS, OPENING_DEFAULTS,
} from '../light/room.js';
import { flattenLoop, sanitizeSurfDef } from '../light/calcsurf.js';
import { loopArea } from '../region.js';
import { findBoundary } from '../boundary.js';
import { elevationOf, piecesOf } from '../modify.js';
import { validUid, newUid } from '../uid.js';
import { linePath } from '../editor.js';
import { _internal as LC } from './lightcalc.js';
import { t, tn, tOut, N_, numLocale, parseNum, getOutLang, decimalSep, fmtNum } from '../i18n.js';
import { alanDenetimi } from '../karar.js';
import { freeItems } from '../selection.js';

const LAYER = 'E-AYD-ODA';
const SURF_LAYER = 'E-AYD-HESAP';
const KEY = 'room';
/** Başlangıç ayarları (proje kabulü): açıklık bağlama toleransı [m], 3B gösterim, blok adı desenleri, lümen hedefi [lx] */
const DEFAULTS = { tol: 0.3, show3d: true, winPat: '', doorPat: '', E: 500 };
// arayüzde t(ASSUME), raporda tOut(ASSUME)
const ASSUME = N_('Oda indeksi k = 2A/(hm·P), hm = H − wp − sarkma (dikdörtgende L·W/(hm·(L+W))). UF yaklaşığı: fotometri akı kutularıyla doğrudan akı paylaşımı + aynı alan ve çevreli eşdeğer dikdörtgen kutuda üç yüzeyli karşılıklı yansıma (çalışma düzleminin altı döşeme ρ\'su ile temsil edilir, engeller UF\'de yok sayılır). Üretici UF tablosu ya da radyozite sonucu varsa o kullanılmalıdır. Varsayılan ρ (tavan 0,7 / duvar 0,5 / döşeme 0,2), açıklık kotları ve geçirgenlikleri proje kabulüdür.');

// ---------------------------------------------------------------- saklama

function store() {
  const s = extData(KEY, {});
  s.params = s.params || {};
  for (const [k, v] of Object.entries(DEFAULTS)) if (!(k in s.params)) s.params[k] = v;
  return s;
}
registerExtBlank(KEY, store);
const save = () => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } };
const isPoly = (e) => e?.type === 'LWPOLYLINE' || e?.type === 'POLYLINE2D';
const isClosedPoly = (e) => isPoly(e) && (e.flag & 1) && (e.vertices?.length || 0) >= 3;
const isRoom = (e) => isClosedPoly(e) && !!e._room;
const isOpening = (e) => !!e?._roomop && (e.type === 'LINE' || e.type === 'INSERT' || (isPoly(e) && (e.vertices?.length || 0) >= 2));
const isObstacle = (e) => !!e?._roomob && (e.type === 'INSERT' || isClosedPoly(e));

registerXdataField({ key: '_room', label: t('Oda'), get: (e) => (isRoom(e) ? encodeRoomDef(e._room) || undefined : undefined), set: (e, v) => { const d = decodeRoomDef(v); if (d) e._room = d; } });
registerXdataField({ key: '_roomop', label: t('Oda açıklığı'), get: (e) => (e?._roomop ? encodeOpeningDef(e._roomop) || undefined : undefined), set: (e, v) => { const d = decodeOpeningDef(v); if (d) e._roomop = d; } });
registerXdataField({ key: '_roomob', label: t('Oda engeli'), get: (e) => (e?._roomob ? encodeObstacleDef(e._roomob) || undefined : undefined), set: (e, v) => { const d = decodeObstacleDef(v); if (d) e._roomob = d; } });

const toMeter = () => { const u = getHost()?.unitMm?.(); return u > 0 ? u / 1000 : 1; };
/** Polyline köşeleri (dünya; OCS Z = −1'de x ve bulge işareti çevrilir) */
const vertsOf = (e) => worldVerts(e);
const ringOf = (e, k) => flattenLoop(vertsOf(e)).map((v) => v * k);
/** Nesnenin kotu [m] */
const zOf = (e, k) => (e.type === 'INSERT' ? (e.extrusionDirection?.z < -0.5 ? -1 : 1) * (e.insertionPoint?.z || 0) : elevationOf(e)) * k;

// aynı geri alma adımında: köşe eklenip silinen sınırda duvar başına ρ duvarını, odasıyla kopyalanan hesap yüzeyi kopya odayı izler
registerTxHook({
  before(doc, changes) {
    for (const { before: b, after: a } of changes) {
      if (!b || !a || !isRoom(b) || !isRoom(a) || !b._room.wr || JSON.stringify(b._room.wr) !== JSON.stringify(a._room.wr)) continue;
      const k = toMeter(), was = ringOf(b, k), now = ringOf(a, k);
      if (was.length === now.length) continue;
      try { const wr = remapWallRho(b._room.wr, was, now); a._room = { ...a._room, wr }; if (!wr) delete a._room.wr; } catch { /* geçersiz sınır: oda modeli uyarır */ }
    }
    const copies = new Map(), surfs = [];
    for (const c of changes) {
      const u = c.before == null && c.after?._srcUid;
      if (!u) continue;
      if (!copies.has(u)) copies.set(u, []);
      copies.get(u).push(c);
      if (c.after._calcsurf?.rm) surfs.push([c.after, copies.get(u).length - 1]); // DİZİ: kaynağın kaçıncı kopyası
    }
    for (const [e, n] of surfs) {
      const room = copies.get(e._calcsurf.rm)?.[n];
      if (!room) continue;
      if (!validUid(room.after.uid)) room.after.uid = newUid();
      room.keepUid = true; // yüzey yeni UID'yi bilmeli: damga (uid.js) değiştirmesin
      e._calcsurf = { ...e._calcsurf, rm: room.after.uid };
    }
  },
});
/** Nesnenin çizim ilkellerinden plan noktaları (yazılar hariç) */
function primPoints(it, k) {
  const out = [];
  for (const p of it?.prims || []) {
    if (p.infinite) continue;
    if (p.t === 'pl') for (let i = 0; i + 1 < p.pts.length; i += 2) out.push([p.pts[i] * k, p.pts[i + 1] * k]);
    else if (p.t === 'fill') for (const r of p.rings) for (let i = 0; i + 1 < r.length; i += 2) out.push([r[i] * k, r[i + 1] * k]);
  }
  if (!out.length && it?.bbox) { const b = it.bbox; out.push([b[0] * k, b[1] * k], [b[2] * k, b[3] * k]); }
  return out;
}
const blockPatterns = () => { const P = store().params; return { window: P.winPat || null, door: P.doorPat || null }; };

// ---------------------------------------------------------------- belgeden oda modelleri

/**
 * Belgedeki tüm odalar (metre). Açıklıklar en yakın oda duvarına (tolerans içinde), engeller ağırlık merkezini içeren
 * (en küçük) odaya bağlanır.
 * @returns {{id, e, room, warnings}[]}
 */
export function collectRooms(doc, k = toMeter(), { tol = +store().params.tol || 0.3, only = null } = {}) {
  if (!doc?.items) return [];
  const rooms = [], ops = [], obs = [], autoBlocks = [];
  const pats = blockPatterns();
  for (const [id, it] of doc.items) {
    const e = it.e;
    if (isRoom(e)) {
      // halka buildRoom ile aynı biçimde temizlenir (CCW, çakışık köşesiz): açıklıkların duvar numaraları eşleşmeli
      // cw: çizim saat yönündeydi — duvar numaraları (wr) çizim sırasına göre eşlenir
      try { const { ring, reversed } = cleanRingInfo(ringOf(e, k)); rooms.push({ id, e, ring, cw: reversed, area: Math.abs(signedArea(ring)), def: e._room, ops: [], obs: [] }); } catch (err) { rooms.push({ id, e, ring: null, err: err.message, def: e._room, ops: [], obs: [] }); }
      continue;
    }
    if (isOpening(e)) {
      let pts;
      if (e.type === 'LINE') pts = [[e.startPoint.x * k, e.startPoint.y * k], [e.endPoint.x * k, e.endPoint.y * k]];
      else if (isPoly(e)) { const v = vertsOf(e); pts = v.map((p) => [p.x * k, p.y * k]); }
      else pts = primPoints(it, k);
      if (pts.length) ops.push({ pts, def: e._roomop, src: e.uid ?? id, block: e.type === 'INSERT', z: zOf(e, k) });
      continue;
    }
    if (isObstacle(e)) {
      let ring = null;
      if (e.type === 'INSERT') ring = orientedFootprint(primPoints(it, k), e.rotation || 0);
      else ring = ringOf(e, k);
      if (ring) obs.push({ ring, def: e._roomob, src: e.uid ?? id, z: zOf(e, k) });
      continue;
    }
    if (e?.type === 'INSERT') {
      const kind = classifyOpeningBlock(e.name, pats);
      if (kind) { const pts = primPoints(it, k); if (pts.length) autoBlocks.push({ pts, def: { k: kind === 'door' ? 'd' : 'w', n: e.name }, src: e.uid ?? id, auto: true, block: true, z: zOf(e, k) }); }
    }
  }
  const sel = only ? rooms.filter((r) => only.has(r.id)) : rooms;
  if (!sel.length) return [];
  /** Yakından uzağa sıralı adaylardan ilki; kotu onun katında değilse, kotun düştüğü başka kattaki (düşeyde örtüşmeyen) oda */
  const onFloor = (cands, z) => {
    const lo = (r) => r.def.zf ?? ROOM_DEFAULTS.zF, hi = (r) => lo(r) + (r.def.H ?? ROOM_DEFAULTS.H) - 1e-3, at = ({ r }) => z >= lo(r) - 1e-3 && z < hi(r);
    const b = cands[0];
    if (!b || at(b)) return b;
    const other = cands.filter((c) => lo(c.r) >= hi(b.r) || lo(b.r) >= hi(c.r)), hit = other.find(at);
    if (!hit && other.length) b.r.unsure = true;
    return hit || b;
  };
  for (const o of [...ops, ...autoBlocks]) {
    const near = [];
    for (const r of rooms) {
      if (!r.ring || (o.auto && r.def.ao === 0)) continue;
      // blok: kapı kanadı / açılma yayı ağırlık merkezini odaya taşır → duvara yakın noktalarla yedek bağlama
      const a = attachToWall(r.ring, o.pts, { tol, near: !!o.block });
      if (a) near.push({ r, a });
    }
    const best = onFloor(near.sort((p, q) => p.a.dist - q.a.dist), o.z);
    if (best) best.r.ops.push({ ...o, pts: undefined, block: undefined, ...best.a, def: o.def });
  }
  for (const o of obs) {
    const [cx, cy] = ringCentroid(o.ring);
    onFloor(rooms.filter((r) => r.ring && pointInRing(r.ring, cx, cy)).sort((p, q) => p.area - q.area).map((r) => ({ r })), o.z)?.r.obs.push(o);
  }
  const out = [];
  for (const r of sel) {
    if (!r.ring) { out.push({ id: r.id, e: r.e, room: null, warnings: [t('Oda sınırı geçersiz: {err}', { err: r.err })] }); continue; }
    try {
      const { room, warnings } = buildRoom({ ring: r.ring, cw: r.cw, def: r.def, id: r.e.uid ?? r.id, openings: r.ops.map((o) => ({ wall: o.wall, offset: o.offset, w: o.w, def: o.def, src: o.src })), obstacles: r.obs, tol });
      if (r.unsure) warnings.push(t('Kotu hiçbir kata uymayan açıklık ya da engel, üst üste duran odalardan bu odaya bağlandı — nesnenin Z kotunu odanın döşeme kotuna getirin'));
      const A = Math.abs(loopArea(vertsOf(r.e))) * k * k; // yaylı sınırın gerçek alanı; duvarlar düzdür (duvar numarası ve açıklık bağları kirişe göredir)
      if (Math.abs(A - r.area) > 0.01 * A) warnings.unshift(t('Yaylı duvar kirişle alındı: hesaplanan oda alanı {a} m², yaylı sınırın alanı {b} m². Yay üstüne ara köşe ekleyin.', { a: fmtNum(r.area, 2), b: fmtNum(A, 2) }));
      out.push({ id: r.id, e: r.e, room, warnings, area: A });
    } catch (err) { out.push({ id: r.id, e: r.e, room: null, warnings: [err.message] }); }
  }
  return out;
}

registerRoomProvider((ctx) => collectRooms(ctx?.doc || getHost()?.modelDoc || getHost()?.doc).map((x) => x.room).filter(Boolean));

// ---------------------------------------------------------------- diyaloglar

// sayı girdisi: i18n parseNum (virgül / nokta ondalık)
/** Ortak alan formu: fields [{k, label, ph, text?}] → değer nesnesi (çoklu düzenlemede boş = değiştirme) */
function formDialog({ title, fields, def = {}, multi = false, note = '', extra = '' }) {
  const H = getHost(), { h } = H;
  const d = { ...def };
  return H.openDlg((f, resolve, close) => {
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns: 260px 1fr' });
    for (const fd of fields) {
      let el;
      if (fd.opts) el = h('select', { onchange: (e) => { d[fd.k] = e.target.value; } }, ...(multi ? [h('option', { value: '', selected: d[fd.k] == null }, t('(değiştirme)'))] : []), ...Object.entries(fd.opts).map(([v, l]) => h('option', { value: v, selected: String(d[fd.k] ?? '') === v }, l)));
      else el = h('input', { value: typeof d[fd.k] === 'number' ? fmtNum(d[fd.k], 6) : d[fd.k] ?? '', placeholder: multi ? t('değiştirme') : fd.ph || '', oninput: (e) => { d[fd.k] = e.target.value; } });
      g.append(h('label', {}, fd.label), el);
    }
    const apply = () => {
      const o = {};
      for (const fd of fields) {
        const v = d[fd.k];
        if (v == null || String(v).trim() === '') { o[fd.k] = multi ? undefined : null; continue; }
        if (fd.text || fd.opts) { o[fd.k] = String(v).trim(); continue; }
        const x = parseNum(v);
        if (!Number.isFinite(x)) { H.toast(t('Sayı değil: {v}', { v }), true); return; }
        o[fd.k] = x;
      }
      resolve(o); close();
    };
    f.append(h('h2', {}, title), g, extra || '', note ? h('p', { class: 'note' }, note) : '',
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: apply }, t('Uygula'))));
  });
}
/** Tanım yaması: undefined → değiştirme, null → sil */
function patch(cur, p, sanitize) {
  const o = { ...(cur || {}) };
  for (const [k, v] of Object.entries(p)) { if (v === undefined) continue; if (v === null || v === '') delete o[k]; else o[k] = v; }
  return sanitize(o);
}
const wrText = (wr) => (wr ? Object.entries(wr).map(([i, r]) => `${+i + 1}=${fmtNum(r)}`).join('; ') : '');
/** "1=0,3; 3=0,8" → {"0": 0.3, "2": 0.8} */
export function parseWallRho(tt) {
  const out = {};
  for (const part of String(tt || '').split(/[;\n]+/)) {
    const m = part.trim().match(/^(\d+)\s*[=:]\s*([0-9.,]+)$/);
    if (!m) { if (part.trim()) throw new Error(t('Duvar ρ biçimi "duvar no = ρ" olmalı: {part}', { part: part.trim() })); continue; }
    const i = +m[1] - 1, r = parseNum(m[2]);
    if (!(i >= 0) || !(r >= 0 && r < 1)) throw new Error(t('Geçersiz duvar ρ: {part}', { part: part.trim() }));
    out[String(i)] = r;
  }
  return out;
}

const ROOM_FIELDS = [
  { k: 'n', label: t('Ad'), ph: t('ör. Ofis 1'), text: true },
  { k: 'H', label: t('Net yükseklik H [m] (döşeme → tavan)'), ph: fmtNum(ROOM_DEFAULTS.H) },
  { k: 'wp', label: t('Çalışma düzlemi [m] (döşemeden)'), ph: fmtNum(ROOM_DEFAULTS.wp) },
  { k: 'zf', label: t('Döşeme kotu [m]'), ph: '0' },
  { k: 'su', label: t('Armatür sarkması [m] (tavandan)'), ph: '0' },
  { k: 'rc', label: t('ρ tavan'), ph: fmtNum(DEFAULT_RHO.ceil) },
  { k: 'rw', label: t('ρ duvar'), ph: fmtNum(DEFAULT_RHO.wall) },
  { k: 'rf', label: t('ρ döşeme'), ph: fmtNum(DEFAULT_RHO.floor) },
  { k: 'wr', label: t('Duvar başına ρ (ör. 1=0,3; 3=0,8)'), ph: '', text: true },
  { k: 'mf', label: t('Bakım faktörü MF (proje kabulü)'), ph: fmtNum(ROOM_DEFAULTS.MF) },
  { k: 'ao', label: t('Kapı / pencere bloklarını açıklık say'), opts: { 1: t('evet (blok adından)'), 0: t('hayır') } },
];
async function roomDialog({ title, def = {}, multi = false }) {
  const d = { ...def, wr: wrText(def.wr), ao: def.ao === 0 ? '0' : multi ? def.ao : '1' };
  for (const k of ['H', 'wp', 'zf', 'su', 'rc', 'rw', 'rf', 'mf']) if (d[k] != null) d[k] = String(d[k]).replace('.', decimalSep());
  const o = await formDialog({ title, fields: ROOM_FIELDS, def: d, multi, note: t('Oda sınırı E-AYD-ODA katmanında kapalı polyline olarak tutulur (TAŞI / KOPYALA / geri al ile birlikte gider). Duvar numarası sınırın çizim (köşe) sırasıdır: 1. köşe → 2. köşe = 1. duvar (numaralar Oda paletinde listelenir). Boş alanlar varsayılanı kullanır: H {H} m, çalışma düzlemi {wp} m, ρ {ceil}/{wall}/{floor} (proje kabulü).', { H: fmtNum(ROOM_DEFAULTS.H), wp: fmtNum(ROOM_DEFAULTS.wp), ceil: fmtNum(DEFAULT_RHO.ceil), wall: fmtNum(DEFAULT_RHO.wall), floor: fmtNum(DEFAULT_RHO.floor) }) });
  if (!o) return null;
  if (o.wr != null) { try { o.wr = parseWallRho(o.wr); } catch (err) { getHost().toast(err.message, true); return null; } if (!Object.keys(o.wr).length) o.wr = null; }
  if (o.ao != null) o.ao = o.ao === '0' ? 0 : null;
  return o;
}

const OP_FIELDS = [
  { k: 'k', label: t('Tür'), opts: { w: OPENING_KINDS.window, d: OPENING_KINDS.door, o: OPENING_KINDS.opening } },
  { k: 's', label: t('Denizlik kotu [m] (döşemeden; boş: tür varsayılanı)'), ph: '' },
  { k: 't', label: t('Lento kotu [m] (döşemeden)'), ph: '' },
  { k: 'tau', label: t('Işık geçirgenliği τ (0…1)'), ph: '' },
  { k: 'rho', label: t('Yansıtma ρ (cam / kanat)'), ph: '' },
  { k: 'n', label: t('Ad'), ph: t('ör. P1'), text: true },
];
const opNote = () => t('Açıklık duvarın üstünde (tolerans {v} m) çizilmiş doğru / polyline ya da kapı / pencere bloğudur; en yakın oda duvarına bağlanır. Varsayılanlar (proje kabulü): pencere {sill}–{head} m, τ {tau}; kapı 0–{head2} m.', { v: fmtNum(store().params.tol), sill: fmtNum(OPENING_DEFAULTS.window.sill), head: fmtNum(OPENING_DEFAULTS.window.head), tau: fmtNum(OPENING_DEFAULTS.window.tau), head2: fmtNum(OPENING_DEFAULTS.door.head) });
const OB_FIELDS = [
  { k: 'z', label: t('Alt kot [m] (döşemeden)'), ph: '0' },
  { k: 'h', label: t('Yükseklik [m]'), ph: fmtNum(0.75) },
  { k: 'rho', label: t('Yansıtma ρ'), ph: fmtNum(0.5) },
  { k: 'n', label: t('Ad'), ph: t('ör. Dolap'), text: true },
];

const ensureLayer = (doc, name = LAYER, color = '#66cc99') => { if (!doc.layers.has(name)) doc.addLayer(name, color); };
const selItems = (ed) => [...ed.sel].map((id) => [id, ed.doc.items.get(id)?.e]).filter(([, e]) => e);

// ---------------------------------------------------------------- ODA

/**
 * Bulunan halkanın köşeleri; yay üstündeki kirişler yay olarak (ring.bv kesin sınırdan). Köşe sayısı korunur: duvar numaraları
 * ve hesap halkası kirişlidir, alan ise tamdır.
 */
function arcVerts(ring) {
  const n = ring.length / 2, P = Array.from({ length: n }, (_, i) => ({ x: ring[2 * i], y: ring[2 * i + 1], b: 0 }));
  const S = ring.bv ? piecesOf({ type: 'LWPOLYLINE', flag: 1, vertices: ring.bv.map((v) => ({ x: v.x, y: v.y, bulge: v.bulge ?? v.b ?? 0 })) }).pieces : [];
  const TAU = 2 * Math.PI, near = (a, b, tol) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol;
  P.forEach((p, i) => {
    const q = P[(i + 1) % n], a = [p.x, p.y], b = [q.x, q.y];
    if (S.some((s) => s.k === 'L' && ((near(a, s.a, 1e-9) && near(b, s.b, 1e-9)) || (near(a, s.b, 1e-9) && near(b, s.a, 1e-9))))) return;
    for (const s of S) {
      if (s.k !== 'A' || [a, b].some((v) => Math.abs(Math.hypot(v[0] - s.c[0], v[1] - s.c[1]) - s.r) > 1e-6 * s.r)) continue;
      const ang = (v) => Math.atan2(v[1] - s.c[1], v[0] - s.c[0]), d = ang(b) - ang(a), sw = d - TAU * Math.round(d / TAU);
      const at = (((ang(a) + sw / 2 - s.a0) * Math.sign(s.sw)) % TAU + TAU) % TAU; // kiriş ortası yayın açıklığında mı
      if (at <= Math.abs(s.sw)) { p.b = Math.tan(sw / 4); break; }
    }
  });
  return P;
}

let pending = null; // {title, mode:'ring'|'line', onRing(verts) | onLine(p0, p1)}

function addRoomEntity(doc, verts, def) {
  ensureLayer(doc);
  const [id] = doc.addEntities(t('Oda'), [{ type: 'LWPOLYLINE', layer: LAYER, colorIndex: 256, flag: 1, constantWidth: 0, vertices: verts.map((p) => ({ x: p.x, y: p.y, bulge: p.b || 0 })), _room: sanitizeRoomDef(def) }]);
  getHost().renderLayers?.();
  return id;
}
function cleanDef(o) { const r = {}; for (const [k, v] of Object.entries(o || {})) if (v != null) r[k] = v; return r; }

registerCommand(['ODA', 'ODAMODELI', 'ODAMODELİ', 'ROOM', 'ROOMMODEL'], 'room');
registerAction('room', async (ed, app) => {
  if (app.inLayout) { app.message(t('Bu komut paftada kullanılamaz — Model sekmesine geçin'), true); return; }
  const doc = ed.doc;
  const items = selItems(ed);
  const all = items.filter(([, e]) => isRoom(e)), rooms = freeItems(ed, all);
  if (all.length) {
    if (!rooms.length) return;
    const multi = rooms.length > 1;
    const p = await roomDialog({ title: tn('Oda — {n} oda düzenle', rooms.length), def: multi ? {} : { ...rooms[0][1]._room }, multi });
    if (!p) return;
    doc.modifyIds(t('Oda ({n})', { n: rooms.length }), rooms.map(([id]) => id), (e) => { const nd = patch(e._room, p, sanitizeRoomDef); if (nd) e._room = nd; });
    app.message(tn('{n} oda güncellendi', rooms.length));
    refreshViews();
    return;
  }
  const closed = items.filter(([, e]) => isClosedPoly(e) && !e._calcsurf && !e._roomob);
  const create = async (list, warn = '') => {
    const p = await roomDialog({ title: t('Oda{v}', { v: list.length > 1 ? ` (${list.length})` : '' }), def: {} });
    if (!p) return;
    const def = cleanDef(p);
    ensureLayer(doc);
    const ids = doc.addEntities(t('Oda ({n})', { n: list.length }), list.map((verts) => ({ type: 'LWPOLYLINE', layer: LAYER, colorIndex: 256, flag: 1, constantWidth: 0, vertices: verts.map((q) => ({ x: q.x, y: q.y, bulge: q.b || 0 })), _room: sanitizeRoomDef(def) })));
    getHost().renderLayers?.();
    const R = collectRooms(doc, toMeter(), { only: new Set(ids) });
    const w = [...(warn ? [warn] : []), ...R.flatMap((r) => r.warnings)];
    app.message(tn('{n} oda {LAYER} katmanına eklendi{v}{v1}', ids.length, { LAYER, v: R[0]?.room ? ` — ${describeRoom(R[0].room, undefined, R[0].area)}` : '', v1: w.length ? ` · ⚠ ${w[0]}` : '' }), !!w.length);
    refreshViews();
  };
  if (closed.length) { await create(closed.map(([, e]) => vertsOf(e))); return; }
  pending = { title: 'ODA', mode: 'ring', onRing: (v, warn) => create([v], warn) };
  ed.run('room_pick');
});
registerMenuItem({ label: t('Oda modeli (sınır, yükseklik, ρ, açıklık, engel)…'), kbd: 'ODA', run: () => getHost().editor.run('room') });

registerTool('room_pick', (ed) => {
  const tt = {
    picking: () => pending?.mode !== 'line', // r6: iç nokta yakalanmaz; açıklığın uçları yakalanır
    prompt: t('{title} — odanın içine tıklayın (sınır bulunur; açıklık varsa HPGAPTOL) ya da kapalı polyline\'a tıklayın (Enter: iptal)', { title: pending?.title || 'ODA' }),
    pts: [],
    base: () => tt.pts[0],
    onPoint(p) {
      const P = pending;
      if (!P) { ed.finishTool(); return; }
      if (P.mode === 'line') {
        if (!tt.pts.length) { tt.pts.push(p); ed.setPrompt(t('Açıklığın duvar üstündeki ikinci ucu')); return; }
        const a = tt.pts[0];
        if (Math.hypot(p[0] - a[0], p[1] - a[1]) < 1e-9) { ed.app.message(t('Uçlar çakışık — farklı nokta seçin'), true); return; }
        pending = null; ed.finishTool(); P.onLine(a, p);
        return;
      }
      const id = ed.hitTest(p[0], p[1], ed.tol(4), (it) => isClosedPoly(it.e) && !it.e._room);
      if (id != null) { pending = null; ed.finishTool(); P.onRing(vertsOf(ed.doc.items.get(id).e)); return; }
      let ring = null;
      try { ring = registry.ringFinder ? registry.ringFinder(ed, p, 'light') : findBoundary(ed.doc, p[0], p[1], ed.r.viewRect()); } catch { ring = null; }
      if (!ring || ring.length < 6) { ed.app.message(t('Kapalı oda sınırı bulunamadı (duvarlarda açıklık varsa HPGAPTOL ile boşluk toleransı verin ya da kapalı polyline çizin)'), true); return; }
      const verts = arcVerts(ring);
      pending = null; ed.finishTool(); P.onRing(verts, ring.warn);
    },
    finish() { pending = null; ed.finishTool(t('İptal edildi')); },
    preview(ctx, r, c) { if (pending?.mode === 'line' && tt.pts.length) linePath(ctx, r, [tt.pts[0], c]); },
  };
  return tt;
});

// ---------------------------------------------------------------- ODAACIKLIK

registerCommand(['ODAACIKLIK', 'ODAAÇIKLIK', 'ACIKLIK', 'AÇIKLIK', 'ROOMOPENING'], 'roomopening');
registerAction('roomopening', async (ed, app) => {
  if (app.inLayout) { app.message(t('Bu komut paftada kullanılamaz — Model sekmesine geçin'), true); return; }
  const doc = ed.doc;
  const items = selItems(ed).filter(([, e]) => !e._room && !e._calcsurf && !e._roomob);
  const cands = items.filter(([, e]) => e._roomop || e.type === 'LINE' || e.type === 'INSERT' || (isPoly(e) && !(e.flag & 1) && (e.vertices?.length || 0) >= 2));
  if (cands.length) {
    const multi = cands.length > 1;
    const first = cands[0][1];
    const guess = (e) => e._roomop || { k: e.type === 'INSERT' && classifyOpeningBlock(e.name, blockPatterns()) === 'door' ? 'd' : 'w' };
    const p = await formDialog({ title: tn('Açıklık — {n} nesne', cands.length), fields: OP_FIELDS, def: multi ? {} : { ...guess(first) }, multi, note: opNote() });
    if (!p) return;
    doc.modifyIds(t('Oda açıklığı ({n})', { n: cands.length }), cands.map(([id]) => id), (e) => { const nd = patch(guess(e), p, sanitizeOpeningDef); if (nd) e._roomop = nd; });
    // bağlanamayan (oda duvarına tolerans içinde olmayan ya da atlanan) açıklıkları bildir
    const attached = new Set();
    for (const r of collectRooms(doc, toMeter())) for (const o of r.room?.openings || []) if (o.src != null) attached.add(o.src);
    const lost = cands.filter(([id, e]) => !attached.has(doc.items.get(id)?.e?.uid ?? e.uid ?? id)).length;
    app.message(lost ? tn('{n} açıklık tanımlandı — ⚠ {lost} tanesi hiçbir oda duvarına bağlanmadı (tolerans {v} m; oda paletindeki uyarılara bakın)', cands.length, { lost, v: fmtNum(store().params.tol) }) : tn('{n} açıklık tanımlandı', cands.length), !!lost);
    refreshViews();
    return;
  }
  pending = {
    title: 'ODAACIKLIK', mode: 'line',
    async onLine(a, b) {
      const p = await formDialog({ title: t('Açıklık (duvar üstünde iki nokta)'), fields: OP_FIELDS, def: { k: 'w' }, note: opNote() });
      if (!p) return;
      ensureLayer(ed.doc);
      const [id] = ed.doc.addEntities(t('Oda açıklığı'), [{ type: 'LWPOLYLINE', layer: LAYER, colorIndex: 4, flag: 0, constantWidth: 0, vertices: [{ x: a[0], y: a[1], bulge: 0 }, { x: b[0], y: b[1], bulge: 0 }], _roomop: sanitizeOpeningDef(cleanDef(p)) }]);
      const src = ed.doc.items.get(id)?.e.uid ?? id, hit = collectRooms(ed.doc, toMeter()).some((r) => r.room?.openings.some((o) => o.src === src));
      app.message(hit ? t('Açıklık eklendi') : t('Açıklık eklendi — ⚠ hiçbir oda duvarına bağlanmadı (tolerans {v} m)', { v: fmtNum(store().params.tol) }), !hit);
      refreshViews();
    },
  };
  ed.run('room_pick');
});
registerMenuItem({ label: t('Oda açıklığı (pencere / kapı / boşluk)…'), kbd: 'ODAACIKLIK', run: () => getHost().editor.run('roomopening') });

// ---------------------------------------------------------------- ODAENGEL

registerCommand(['ODAENGEL', 'ENGEL', 'ROOMOBSTACLE'], 'roomobstacle');
registerAction('roomobstacle', async (ed, app) => {
  if (app.inLayout) { app.message(t('Bu komut paftada kullanılamaz — Model sekmesine geçin'), true); return; }
  const doc = ed.doc;
  const cands = selItems(ed).filter(([, e]) => !e._room && !e._calcsurf && !e._roomop && (e.type === 'INSERT' || isClosedPoly(e)));
  if (!cands.length) { app.message(t('Engel için kapalı polyline (mobilya / kolon izi) ya da blok seçin, sonra ODAENGEL'), true); return; }
  const multi = cands.length > 1;
  const p = await formDialog({ title: tn('Engel — {n} nesne', cands.length), fields: OB_FIELDS, def: multi ? {} : { ...(cands[0][1]._roomob || { h: 0.75 }) }, multi,
    note: t('Engel, döşemeden alt kottan yükseklik kadar yükseltilmiş prizmadır (blokta izi: dönüşe hizalı sınır dikdörtgeni). Radyozite yamalarına, 3B görünüme, çalışma düzlemi deliklerine ve doğrudan bileşen gölgelemesine girer.') });
  if (!p) return;
  doc.modifyIds(t('Oda engeli ({n})', { n: cands.length }), cands.map(([id]) => id), (e) => { const nd = patch(e._roomob || { h: 0.75 }, p, sanitizeObstacleDef); if (nd) e._roomob = nd; });
  app.message(tn('{n} engel tanımlandı', cands.length));
  refreshViews();
});
registerMenuItem({ label: t('Oda engeli (mobilya, kolon: yükseltilmiş iz)…'), kbd: 'ODAENGEL', run: () => getHost().editor.run('roomobstacle') });

// ---------------------------------------------------------------- ODAYUZEY: otomatik hesap yüzeyleri

/** Hedef odalar: seçimdeki odalar, yoksa tümü; çizimde ODA yoksa diğer sağlayıcıların odaları (getRooms; ör. IFC mahalleri) */
function targetRooms(ed) {
  const sel = new Set(selItems(ed).filter(([, e]) => isRoom(e)).map(([id]) => id));
  const R = collectRooms(ed.doc, toMeter(), sel.size ? { only: sel } : {});
  if (sel.size || R.some((r) => r.room)) return R;
  return getRooms({ doc: ed.doc }).map((room) => ({ room, warnings: room.warnings || [] }));
}

/** Oda → hesap yüzeyi nesneleri (_calcsurf; E-AYD-HESAP): çalışma düzlemi (rol mahal), tavan (aşağı), duvarlar (içe) */
export function roomSurfaceEntities(room, k, { workplane = true, ceiling = true, wallSurfaces = true } = {}) {
  const ents = [];
  const ring = room.ring;
  const V = [];
  for (let i = 0; i < ring.length; i += 2) V.push({ x: ring[i] / k, y: ring[i + 1] / k, bulge: 0 });
  const poly = (verts, closed, def) => ({ type: 'LWPOLYLINE', layer: SURF_LAYER, colorIndex: 256, flag: closed ? 1 : 0, constantWidth: 0, vertices: verts.map((v) => ({ ...v })), _calcsurf: sanitizeSurfDef(def) });
  const nm = room.name || tOut('Oda');
  if (workplane) ents.push(poly(V, true, { r: 'room', o: 'h', z: room.zF + room.wp, rm: room.id, n: tOut('{nm} çalışma düzlemi', { nm }) }));
  if (ceiling) ents.push(poly(V, true, { r: 'free', o: 'h', z: room.zF + room.H, f: -1, rho: room.rho.ceil, rm: room.id, n: tOut('{nm} tavan', { nm }) }));
  if (wallSurfaces) for (const w of walls(room)) {
    // halka CCW: içe bakan yüz çizim yönünün SOLU (f = −1)
    ents.push(poly([{ x: w.p0[0] / k, y: w.p0[1] / k, bulge: 0 }, { x: w.p1[0] / k, y: w.p1[1] / k, bulge: 0 }], false, { r: 'free', o: 'v', z: room.zF, h: room.H, f: -1, rho: w.rho, rm: room.id, n: tOut('{nm} duvar {no}', { nm, no: w.no ?? w.i + 1 }) }));
  }
  return ents;
}

registerCommand(['ODAYUZEY', 'ODAYÜZEY', 'ROOMSURF', 'ROOMSURFACES'], 'roomsurf');
registerAction('roomsurf', async (ed, app) => {
  if (app.inLayout) { app.message(t('Bu komut paftada kullanılamaz — Model sekmesine geçin'), true); return; }
  const R = targetRooms(ed).filter((r) => r.room);
  if (!R.length) { app.message(t('Çizimde oda yok — önce ODA ile oda tanımlayın'), true); return; }
  const p = await formDialog({ title: tn('Oda hesap yüzeyleri ({n} oda)', R.length), fields: [
    { k: 'wp', label: t('Çalışma düzlemi'), opts: { 1: t('evet (rol: mahal, kenar bandı)'), 0: t('hayır') } },
    { k: 'c', label: t('Tavan (aşağı bakan)'), opts: { 1: t('evet'), 0: t('hayır') } },
    { k: 'w', label: t('Duvarlar (içe bakan, duvar başına)'), opts: { 1: t('evet'), 0: t('hayır') } },
  ], def: { wp: '1', c: '1', w: '1' }, note: t('Yüzeyler E-AYD-HESAP katmanına hesap yüzeyi (HESAPYUZEY biçimi) olarak eklenir ve YUZEYHESAP ile hesaplanır. Çizim nesnesi yüzeylerinde açıklık / engel delikleri yoktur (radyozite ve API yüzeylerinde vardır).') });
  if (!p) return;
  const k = toMeter();
  const ents = R.flatMap((r) => roomSurfaceEntities(r.room, k, { workplane: p.wp !== '0', ceiling: p.c !== '0', wallSurfaces: p.w !== '0' }));
  if (!ents.length) { app.message(t('Eklenecek yüzey yok'), true); return; }
  ensureLayer(ed.doc, SURF_LAYER, '#ffaa00');
  ed.doc.addEntities(t('Oda hesap yüzeyleri ({n})', { n: R.length }), ents);
  getHost().renderLayers?.();
  app.message(tn('{n} hesap yüzeyi {SURF_LAYER} katmanına eklendi — YUZEYHESAP ile hesaplayın', ents.length, { SURF_LAYER }));
});
registerMenuItem({ label: t('Oda hesap yüzeyleri (çalışma düzlemi, duvar, tavan)…'), kbd: 'ODAYUZEY', run: () => getHost().editor.run('roomsurf') });

// ---------------------------------------------------------------- ODAUF: k, UF yaklaşığı, lümen yöntemi

/** Odadaki armatürler (FOTOMETRİ tipleri, MF = 1) */
function roomScene(doc, room) {
  const { scene } = LC.buildScene(doc, 1);
  return scene.filter((L) => pointInRing(room.ring, L.x, L.y));
}

registerCommand(['ODAUF', 'ODAINDEKSI', 'ODAİNDEKSİ', 'ROOMUF', 'ROOMINDEX'], 'roomuf');
registerAction('roomuf', (ed, app) => {
  if (app.inLayout) { app.message(t('Bu komut paftada kullanılamaz — Model sekmesine geçin'), true); return; }
  const H = getHost(), { h, fmt } = H;
  const R = targetRooms(ed).filter((r) => r.room);
  if (!R.length) { app.message(t('Çizimde oda yok — önce ODA ile oda tanımlayın'), true); return; }
  const P = store().params;
  H.openDlg((f, resolve, close) => {
    const out = h('div', { class: 'result' });
    const eIn = h('input', { type: 'number', step: 'any', value: String(P.E), oninput: (e) => { P.E = e.target.value === '' ? '' : +e.target.value; } });
    const calc = () => {
      save();
      const rows = R.map(({ room, warnings }) => {
        const st = roomStats(room);
        let uf = null, err = '', lm = null, n = 0;
        try {
          const sc = roomScene(ed.doc, room);
          n = sc.length;
          uf = utilisationFactor(room, sc);
          const phi = uf.lampFlux / sc.length;
          if (+P.E > 0) lm = lumenFromRoom(room, { E: +P.E, phi, UF: uf.UF, MF: room.MF });
        } catch (e) { err = e.message; }
        return { room, st, uf, lm, err, warnings, n };
      });
      out.replaceChildren(
        ...alanDenetimi([[P.E, t('Hedef Ē [lx] (lümen yöntemi)'), 0, 1e6, { acik: true }]]).map((m) => h('div', { class: 'bad' }, m)),
        h('table', { class: 'tbl', style: 'font-size:12px' },
          h('tr', {}, ...[t('Oda'), 'A m²', 'hm m', 'k', 'ρ t/d/z', t('ρ̄ duvar'), 'UF', t('Φ lamba lm'), t('Lümen: N / Ē')].map((tt) => h('th', {}, tt))),
          ...rows.map((r) => h('tr', {},
            h('td', {}, r.room.name), h('td', {}, fmt(r.st.A, 2)), h('td', {}, fmt(r.st.hm, 2)), h('td', {}, r.st.k != null ? fmt(r.st.k, 2) : '—'),
            h('td', {}, `${fmt(r.room.rho.ceil, 2)}/${fmt(r.room.rho.wall, 2)}/${fmt(r.room.rho.floor, 2)}`), h('td', {}, fmt(r.st.rhoWallEff, 2)),
            r.uf ? h('td', {}, t('{UF} (yaklaşık)', { UF: fmt(r.uf.UF, 3) })) : h('td', { class: 'bad' }, r.err || '—'),
            h('td', {}, r.uf ? fmt(r.uf.lampFlux, 0) : '—'),
            r.lm?.errors.length ? h('td', { class: 'bad' }, r.lm.errors.join('; ')) : h('td', {}, r.lm ? t('{N} adet / {Eavg} lx (odada {n})', { N: r.lm.N, Eavg: fmt(r.lm.Eavg, 0), n: r.n }) : '—')))),
        ...rows.flatMap((r) => r.warnings.map((w) => h('div', { class: 'bad' }, `⚠ ${r.room.name}: ${w}`))));
    };
    f.append(h('h2', {}, t('Oda indeksi k ve kullanım faktörü (UF) yaklaşığı')),
      h('div', { class: 'prop-grid', style: 'grid-template-columns: 260px 1fr' }, h('label', {}, t('Hedef Ē [lx] (lümen yöntemi)')), eIn),
      out, h('p', { class: 'note' }, t(ASSUME)),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn primary', type: 'button', onclick: calc }, t('Hesapla'))));
    calc();
  });
});
registerMenuItem({ label: t('Oda indeksi k + UF yaklaşığı (lümen yöntemi)…'), kbd: 'ODAUF', run: () => getHost().editor.run('roomuf') });

// ---------------------------------------------------------------- palet

let tabEl = null;
/** Seçimi değiştirir (Editor.sel salt okunur bir alandır; kümenin kendisi değişir) */
function pick(ed, ids) { ed.sel.clear(); for (const id of ids) ed.sel.add(id); ed.selectionChanged?.(); }
function renderPalette(el) {
  tabEl = el;
  const H = getHost();
  if (!H) return;
  const { h, fmt } = H;
  const ed = H.editor;
  const P = store().params;
  let list = [];
  try { list = collectRooms(H.modelDoc || H.doc, toMeter()); } catch (err) { console.warn('Oda paleti', err); }
  const btn = (label, fn) => h('button', { class: 'btn', type: 'button', onclick: fn }, label);
  const selectRoom = (id) => { if (!ed) return; pick(ed, [id]); H.app?.refresh?.(); ed.r?.render?.(); };
  const rows = list.map(({ id, room, warnings, area }) => {
    if (!room) return h('div', { class: 'bad' }, `⚠ ${warnings[0] || t('oda geçersiz')}`);
    const st = roomStats(room);
    return h('div', { class: 'card', style: 'margin:4px 0;padding:4px;border-bottom:1px solid #8884' },
      h('div', {}, h('b', {}, room.name), ` — A ${fmt(area, 2)} m², P ${fmt(st.P, 2)} m, H ${fmt(room.H, 2)} m, wp ${fmt(room.wp, 2)} m`),
      h('div', { class: 'muted' }, t('k {v} · ρ {ceil}/{wall}/{floor} (ρ̄ duvar {rhoWallEff}) · {n} açıklık (pencere {windowArea} m², oran %{glazingRatio}) · {n2} engel', { v: st.k != null ? fmt(st.k, 2) : '—', ceil: fmt(room.rho.ceil, 2), wall: fmt(room.rho.wall, 2), floor: fmt(room.rho.floor, 2), rhoWallEff: fmt(st.rhoWallEff, 2), n: room.openings.length, windowArea: fmt(st.windowArea, 2), glazingRatio: fmt(st.glazingRatio * 100, 1), n2: room.obstacles.length })),
      h('div', { class: 'muted' }, t('Duvarlar (çizim sırası): {list}', { list: walls(room).sort((a, b) => a.no - b.no).map((w) => `${w.no}: ${fmt(w.L, 2)} m, ρ ${fmt(w.rho, 2)}`).join(' · ') })),
      ...warnings.slice(0, 3).map((w) => h('div', { class: 'bad' }, `⚠ ${w}`)),
      h('div', {}, btn(t('Seç / düzenle'), () => { selectRoom(id); ed?.run('room'); }), btn(t('Yüzeyler'), () => { selectRoom(id); ed?.run('roomsurf'); }), btn('k / UF', () => { selectRoom(id); ed?.run('roomuf'); })));
  });
  el.replaceChildren(
    h('div', {}, btn(t('Yeni oda'), () => { if (ed) { pick(ed, []); ed.run('room'); } }), btn(t('Açıklık'), () => ed?.run('roomopening')), btn(t('Engel'), () => ed?.run('roomobstacle')), btn(t('Yenile'), () => renderPalette(el))),
    h('label', {}, h('input', { type: 'checkbox', checked: !!P.show3d, onchange: (e) => { P.show3d = e.target.checked; save(); refreshViews(); } }), t(' 3B görünümde odaları göster')),
    list.length ? h('div', {}, ...rows) : h('p', { class: 'muted' }, t('Çizimde oda yok. "Yeni oda" ile odanın içine tıklayın ya da kapalı polyline seçip ODA yazın.')));
}
registerTab({ key: 'oda', label: t('Oda'), render: (el) => { try { renderPalette(el); } catch (err) { console.warn('Oda paleti', err); } } });

// ---------------------------------------------------------------- 3B görünüm

const live3d = new Set();
function refreshViews() {
  if (tabEl) { try { renderPalette(tabEl); } catch { /* yok say */ } }
  for (const a of live3d) Promise.resolve(a.onBuild()).catch((err) => console.warn('Oda 3B', err));
}
registerView3DAddon((viewer) => {
  let THREE = null, group = null, disposed = false, token = 0;
  const clear = () => {
    if (!group) return;
    viewer.scene?.remove(group);
    group.traverse((o) => { o.geometry?.dispose?.(); o.material?.dispose?.(); });
    group = null;
  };
  const addon = {
    async onBuild() {
      const my = ++token;
      clear();
      if (!store().params.show3d || !viewer.doc || !viewer.scene) return;
      if (!THREE) { try { THREE = await import('three'); } catch (err) { console.warn('Oda 3B: three.js yüklenemedi', err); return; } }
      if (my !== token || disposed) return;
      const k = toMeter();
      const R = collectRooms(viewer.doc, k).filter((r) => r.room);
      if (!R.length) return;
      group = new THREE.Group();
      group.name = 'oda-modeli';
      for (const r of R) { try { group.add(toThree(r.room, THREE, { scale: 1 / k })); } catch (err) { console.warn('Oda 3B', err); } }
      viewer.scene.add(group);
      viewer.render?.();
    },
    dispose() { disposed = true; clear(); live3d.delete(addon); },
  };
  live3d.add(addon);
  return addon;
});

// ---------------------------------------------------------------- rapor

registerReportSection((D, ctx) => {
  const H = getHost();
  const doc = H?.modelDoc || H?.doc;
  let list = [];
  try { list = collectRooms(doc, toMeter()).filter((r) => r.room); } catch { return; }
  if (!list.length) return;
  const f = ctx?.f || ((v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d })));
  D.heading(tOut('Oda modelleri (aydınlatma)'), 2);
  D.table([{ t: tOut('Oda'), w: 20 }, { t: 'A m²', w: 9, align: 'right' }, { t: 'H m', w: 7, align: 'right' }, { t: 'wp m', w: 7, align: 'right' }, { t: 'k', w: 7, align: 'right' },
    { t: tOut('ρ tavan/duvar/döşeme'), w: 18 }, { t: tOut('Açıklık'), w: 9, align: 'right' }, { t: tOut('Pencere m²'), w: 11, align: 'right' }, { t: tOut('Engel'), w: 8, align: 'right' }],
  list.map(({ room, area }) => { const s = roomStats(room); return [room.name, f(area, 2), f(room.H, 2), f(room.wp, 2), f(s.k, 2), `${f(room.rho.ceil, 2)} / ${f(room.rho.wall, 2)} / ${f(room.rho.floor, 2)}`, f(room.openings.length, 0), f(s.windowArea, 2), f(room.obstacles.length, 0)]; }), { pt: 7.5 });
  D.para(tOut('Kabuller: {text}', { text: tOut(ASSUME) }), 8.5, { color: '0.3 0.3 0.35' });
});

// test / iç kullanım
export const _internal = { collectRooms, roomSurfaceEntities, parseWallRho, vertsOf, primPoints, roomScene, store, roomIndex };
