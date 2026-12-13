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
import {
  registerCommand, registerAction, registerTool, registerMenuItem, registerReportSection, registerXdataField, registerTab, registerView3DAddon,
  registerRoomProvider, registry, getHost, extData, getRooms,
} from '../ext-api.js';
import {
  buildRoom, sanitizeRoomDef, encodeRoomDef, decodeRoomDef, sanitizeOpeningDef, encodeOpeningDef, decodeOpeningDef, sanitizeObstacleDef,
  encodeObstacleDef, decodeObstacleDef, attachToWall, classifyOpeningBlock, orientedFootprint, roomStats, roomIndex, walls, toThree,
  utilisationFactor, lumenFromRoom, pointInRing, cleanRingInfo, ringCentroid, signedArea, describeRoom, DEFAULT_RHO, ROOM_DEFAULTS, OPENING_KINDS, OPENING_DEFAULTS,
} from '../light/room.js';
import { flattenLoop, sanitizeSurfDef } from '../light/calcsurf.js';
import { findBoundary } from '../boundary.js';
import { linePath } from '../editor.js';
import { _internal as LC } from './lightcalc.js';

const LAYER = 'E-AYD-ODA';
const SURF_LAYER = 'E-AYD-HESAP';
const KEY = 'room';
/** Başlangıç ayarları (proje kabulü): açıklık bağlama toleransı [m], 3B gösterim, blok adı desenleri, lümen hedefi [lx] */
const DEFAULTS = { tol: 0.3, show3d: true, winPat: '', doorPat: '', E: 500 };
const ASSUME = 'Oda indeksi k = 2A/(hm·P), hm = H − wp − sarkma (dikdörtgende L·W/(hm·(L+W))). UF yaklaşığı: fotometri akı kutularıyla doğrudan akı paylaşımı + '
  + 'aynı alan ve çevreli eşdeğer dikdörtgen kutuda üç yüzeyli karşılıklı yansıma (çalışma düzleminin altı döşeme ρ\'su ile temsil edilir, engeller UF\'de yok sayılır). '
  + 'Üretici UF tablosu ya da radyozite sonucu varsa o kullanılmalıdır. Varsayılan ρ (tavan 0,7 / duvar 0,5 / döşeme 0,2), açıklık kotları ve geçirgenlikleri proje kabulüdür.';

// ---------------------------------------------------------------- saklama

function store() {
  const s = extData(KEY, {});
  s.params = s.params || {};
  for (const [k, v] of Object.entries(DEFAULTS)) if (!(k in s.params)) s.params[k] = v;
  return s;
}
const save = () => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } };
const isPoly = (e) => e?.type === 'LWPOLYLINE' || e?.type === 'POLYLINE2D';
const isClosedPoly = (e) => isPoly(e) && (e.flag & 1) && (e.vertices?.length || 0) >= 3;
const isRoom = (e) => isClosedPoly(e) && !!e._room;
const isOpening = (e) => !!e?._roomop && (e.type === 'LINE' || e.type === 'INSERT' || (isPoly(e) && (e.vertices?.length || 0) >= 2));
const isObstacle = (e) => !!e?._roomob && (e.type === 'INSERT' || isClosedPoly(e));

registerXdataField({ key: '_room', label: 'Oda', get: (e) => (isRoom(e) ? encodeRoomDef(e._room) || undefined : undefined), set: (e, v) => { const d = decodeRoomDef(v); if (d) e._room = d; } });
registerXdataField({ key: '_roomop', label: 'Oda açıklığı', get: (e) => (e?._roomop ? encodeOpeningDef(e._roomop) || undefined : undefined), set: (e, v) => { const d = decodeOpeningDef(v); if (d) e._roomop = d; } });
registerXdataField({ key: '_roomob', label: 'Oda engeli', get: (e) => (e?._roomob ? encodeObstacleDef(e._roomob) || undefined : undefined), set: (e, v) => { const d = decodeObstacleDef(v); if (d) e._roomob = d; } });

const toMeter = () => { const u = getHost()?.unitMm?.(); return u > 0 ? u / 1000 : 1; };
/** Polyline köşeleri (dünya; OCS Z = −1'de x ve bulge işareti çevrilir) */
function vertsOf(e) {
  const f = e.extrusionDirection?.z < -0.5 ? -1 : 1;
  return (e.vertices || []).map((v) => ({ x: f * v.x, y: v.y, b: f * (v.bulge || 0) }));
}
const ringOf = (e, k) => flattenLoop(vertsOf(e)).map((v) => v * k);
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
      if (pts.length) ops.push({ pts, def: e._roomop, src: e.uid ?? id, block: e.type === 'INSERT' });
      continue;
    }
    if (isObstacle(e)) {
      let ring = null;
      if (e.type === 'INSERT') ring = orientedFootprint(primPoints(it, k), e.rotation || 0);
      else ring = ringOf(e, k);
      if (ring) obs.push({ ring, def: e._roomob, src: e.uid ?? id });
      continue;
    }
    if (e?.type === 'INSERT') {
      const kind = classifyOpeningBlock(e.name, pats);
      if (kind) { const pts = primPoints(it, k); if (pts.length) autoBlocks.push({ pts, def: { k: kind === 'door' ? 'd' : 'w', n: e.name }, src: e.uid ?? id, auto: true, block: true }); }
    }
  }
  const sel = only ? rooms.filter((r) => only.has(r.id)) : rooms;
  if (!sel.length) return [];
  for (const o of [...ops, ...autoBlocks]) {
    let best = null;
    for (const r of rooms) {
      if (!r.ring || (o.auto && r.def.ao === 0)) continue;
      // blok: kapı kanadı / açılma yayı ağırlık merkezini odaya taşır → duvara yakın noktalarla yedek bağlama
      const a = attachToWall(r.ring, o.pts, { tol, near: !!o.block });
      if (a && (!best || a.dist < best.a.dist)) best = { r, a };
    }
    if (best) best.r.ops.push({ ...o, pts: undefined, block: undefined, ...best.a, def: o.def });
  }
  for (const o of obs) {
    const [cx, cy] = ringCentroid(o.ring);
    let best = null;
    for (const r of rooms) if (r.ring && pointInRing(r.ring, cx, cy) && (!best || r.area < best.area)) best = r;
    if (best) best.obs.push(o);
  }
  const out = [];
  for (const r of sel) {
    if (!r.ring) { out.push({ id: r.id, e: r.e, room: null, warnings: [`Oda sınırı geçersiz: ${r.err}`] }); continue; }
    try {
      const { room, warnings } = buildRoom({ ring: r.ring, cw: r.cw, def: r.def, id: r.e.uid ?? r.id, openings: r.ops.map((o) => ({ wall: o.wall, offset: o.offset, w: o.w, def: o.def, src: o.src })), obstacles: r.obs, tol });
      out.push({ id: r.id, e: r.e, room, warnings });
    } catch (err) { out.push({ id: r.id, e: r.e, room: null, warnings: [err.message] }); }
  }
  return out;
}

registerRoomProvider((ctx) => collectRooms(ctx?.doc || getHost()?.doc).map((x) => x.room).filter(Boolean));

// ---------------------------------------------------------------- diyaloglar

const parseNum = (tt) => +String(tt).trim().replace(',', '.');
/** Ortak alan formu: fields [{k, label, ph, text?}] → değer nesnesi (çoklu düzenlemede boş = değiştirme) */
function formDialog({ title, fields, def = {}, multi = false, note = '', extra = null }) {
  const H = getHost(), { h } = H;
  const d = { ...def };
  return H.openDlg((f, resolve, close) => {
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns: 260px 1fr' });
    for (const fd of fields) {
      let el;
      if (fd.opts) el = h('select', { onchange: (e) => { d[fd.k] = e.target.value; } }, ...(multi ? [h('option', { value: '', selected: d[fd.k] == null }, '(değiştirme)')] : []), ...Object.entries(fd.opts).map(([v, l]) => h('option', { value: v, selected: String(d[fd.k] ?? '') === v }, l)));
      else el = h('input', { value: d[fd.k] ?? '', placeholder: multi ? 'değiştirme' : fd.ph || '', oninput: (e) => { d[fd.k] = e.target.value; } });
      g.append(h('label', {}, fd.label), el);
    }
    const apply = () => {
      const o = {};
      for (const fd of fields) {
        const v = d[fd.k];
        if (v == null || String(v).trim() === '') { o[fd.k] = multi ? undefined : null; continue; }
        if (fd.text || fd.opts) { o[fd.k] = String(v).trim(); continue; }
        const x = parseNum(v);
        if (!Number.isFinite(x)) { H.toast(`Sayı değil: ${v}`, true); return; }
        o[fd.k] = x;
      }
      resolve(o); close();
    };
    f.append(h('h2', {}, title), g, extra, note ? h('p', { class: 'note' }, note) : null,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'Vazgeç'),
        h('button', { class: 'btn primary', type: 'button', onclick: apply }, 'Uygula')));
  });
}
/** Tanım yaması: undefined → değiştirme, null → sil */
function patch(cur, p, sanitize) {
  const o = { ...(cur || {}) };
  for (const [k, v] of Object.entries(p)) { if (v === undefined) continue; if (v === null || v === '') delete o[k]; else o[k] = v; }
  return sanitize(o);
}
const wrText = (wr) => (wr ? Object.entries(wr).map(([i, r]) => `${+i + 1}=${r}`).join('; ') : '');
/** "1=0,3; 3=0,8" → {"0": 0.3, "2": 0.8} */
export function parseWallRho(tt) {
  const out = {};
  for (const part of String(tt || '').split(/[;\n]+/)) {
    const m = part.trim().match(/^(\d+)\s*[=:]\s*([0-9.,]+)$/);
    if (!m) { if (part.trim()) throw new Error(`Duvar ρ biçimi "duvar no = ρ" olmalı: ${part.trim()}`); continue; }
    const i = +m[1] - 1, r = parseNum(m[2]);
    if (!(i >= 0) || !(r >= 0 && r < 1)) throw new Error(`Geçersiz duvar ρ: ${part.trim()}`);
    out[String(i)] = r;
  }
  return out;
}

const ROOM_FIELDS = [
  { k: 'n', label: 'Ad', ph: 'ör. Ofis 1', text: true },
  { k: 'H', label: 'Net yükseklik H [m] (döşeme → tavan)', ph: String(ROOM_DEFAULTS.H) },
  { k: 'wp', label: 'Çalışma düzlemi [m] (döşemeden)', ph: String(ROOM_DEFAULTS.wp) },
  { k: 'zf', label: 'Döşeme kotu [m]', ph: '0' },
  { k: 'su', label: 'Armatür sarkması [m] (tavandan)', ph: '0' },
  { k: 'rc', label: 'ρ tavan', ph: String(DEFAULT_RHO.ceil) },
  { k: 'rw', label: 'ρ duvar', ph: String(DEFAULT_RHO.wall) },
  { k: 'rf', label: 'ρ döşeme', ph: String(DEFAULT_RHO.floor) },
  { k: 'wr', label: 'Duvar başına ρ (ör. 1=0,3; 3=0,8)', ph: '', text: true },
  { k: 'mf', label: 'Bakım faktörü MF (proje kabulü)', ph: String(ROOM_DEFAULTS.MF) },
  { k: 'ao', label: 'Kapı / pencere bloklarını açıklık say', opts: { 1: 'evet (blok adından)', 0: 'hayır' } },
];
async function roomDialog({ title, def = {}, multi = false }) {
  const d = { ...def, wr: wrText(def.wr), ao: def.ao === 0 ? '0' : multi ? def.ao : '1' };
  for (const k of ['H', 'wp', 'zf', 'su', 'rc', 'rw', 'rf', 'mf']) if (d[k] != null) d[k] = String(d[k]).replace('.', ',');
  const o = await formDialog({ title, fields: ROOM_FIELDS, def: d, multi, note: 'Oda sınırı E-AYD-ODA katmanında kapalı polyline olarak tutulur (TAŞI / KOPYALA / geri al ile birlikte gider). Duvar numarası sınırın çizim (köşe) sırasıdır: 1. köşe → 2. köşe = 1. duvar (numaralar Oda paletinde listelenir). Boş alanlar varsayılanı kullanır: ' + `H ${ROOM_DEFAULTS.H} m, çalışma düzlemi ${ROOM_DEFAULTS.wp} m, ρ ${DEFAULT_RHO.ceil}/${DEFAULT_RHO.wall}/${DEFAULT_RHO.floor} (proje kabulü).` });
  if (!o) return null;
  if (o.wr != null) { try { o.wr = parseWallRho(o.wr); } catch (err) { getHost().toast(err.message, true); return null; } if (!Object.keys(o.wr).length) o.wr = null; }
  if (o.ao != null) o.ao = o.ao === '0' ? 0 : null;
  return o;
}

const OP_FIELDS = [
  { k: 'k', label: 'Tür', opts: { w: OPENING_KINDS.window, d: OPENING_KINDS.door, o: OPENING_KINDS.opening } },
  { k: 's', label: 'Denizlik kotu [m] (döşemeden; boş: tür varsayılanı)', ph: '' },
  { k: 't', label: 'Lento kotu [m] (döşemeden)', ph: '' },
  { k: 'tau', label: 'Işık geçirgenliği τ (0…1)', ph: '' },
  { k: 'rho', label: 'Yansıtma ρ (cam / kanat)', ph: '' },
  { k: 'n', label: 'Ad', ph: 'ör. P1', text: true },
];
const opNote = () => 'Açıklık duvarın üstünde (tolerans ' + `${store().params.tol} m) çizilmiş doğru / polyline ya da kapı / pencere bloğudur; en yakın oda duvarına bağlanır. Varsayılanlar (proje kabulü): pencere ${OPENING_DEFAULTS.window.sill}–${OPENING_DEFAULTS.window.head} m, τ ${OPENING_DEFAULTS.window.tau}; kapı 0–${OPENING_DEFAULTS.door.head} m.`;
const OB_FIELDS = [
  { k: 'z', label: 'Alt kot [m] (döşemeden)', ph: '0' },
  { k: 'h', label: 'Yükseklik [m]', ph: '0,75' },
  { k: 'rho', label: 'Yansıtma ρ', ph: '0,5' },
  { k: 'n', label: 'Ad', ph: 'ör. Dolap', text: true },
];

const ensureLayer = (doc, name = LAYER, color = '#66cc99') => { if (!doc.layers.has(name)) doc.addLayer(name, color); };
const selItems = (ed) => [...ed.sel].map((id) => [id, ed.doc.items.get(id)?.e]).filter(([, e]) => e);

// ---------------------------------------------------------------- ODA

let pending = null; // {title, mode:'ring'|'line', onRing(verts) | onLine(p0, p1)}

function addRoomEntity(doc, verts, def) {
  ensureLayer(doc);
  const [id] = doc.addEntities('Oda', [{ type: 'LWPOLYLINE', layer: LAYER, colorIndex: 256, flag: 1, constantWidth: 0, vertices: verts.map((p) => ({ x: p.x, y: p.y, bulge: p.b || 0 })), _room: sanitizeRoomDef(def) }]);
  getHost().renderLayers?.();
  return id;
}
function cleanDef(o) { const r = {}; for (const [k, v] of Object.entries(o || {})) if (v != null) r[k] = v; return r; }

registerCommand(['ODA', 'ODAMODELI', 'ODAMODELİ', 'ROOM', 'ROOMMODEL'], 'room');
registerAction('room', async (ed, app) => {
  if (app.inLayout) { app.message('Bu komut paftada kullanılamaz — Model sekmesine geçin', true); return; }
  const doc = ed.doc;
  const items = selItems(ed);
  const rooms = items.filter(([, e]) => isRoom(e));
  if (rooms.length) {
    const multi = rooms.length > 1;
    const p = await roomDialog({ title: `Oda — ${rooms.length} oda düzenle`, def: multi ? {} : { ...rooms[0][1]._room }, multi });
    if (!p) return;
    doc.modifyIds(`Oda (${rooms.length})`, rooms.map(([id]) => id), (e) => { const nd = patch(e._room, p, sanitizeRoomDef); if (nd) e._room = nd; });
    app.message(`${rooms.length} oda güncellendi`);
    refreshViews();
    return;
  }
  const closed = items.filter(([, e]) => isClosedPoly(e) && !e._calcsurf && !e._roomob);
  const create = async (list) => {
    const p = await roomDialog({ title: `Oda${list.length > 1 ? ` (${list.length})` : ''}`, def: {} });
    if (!p) return;
    const def = cleanDef(p);
    ensureLayer(doc);
    const ids = doc.addEntities(`Oda (${list.length})`, list.map((verts) => ({ type: 'LWPOLYLINE', layer: LAYER, colorIndex: 256, flag: 1, constantWidth: 0, vertices: verts.map((q) => ({ x: q.x, y: q.y, bulge: q.b || 0 })), _room: sanitizeRoomDef(def) })));
    getHost().renderLayers?.();
    const R = collectRooms(doc, toMeter(), { only: new Set(ids) });
    const w = R.flatMap((r) => r.warnings);
    app.message(`${ids.length} oda ${LAYER} katmanına eklendi${R[0]?.room ? ` — ${describeRoom(R[0].room)}` : ''}${w.length ? ` · ⚠ ${w[0]}` : ''}`, !!w.length);
    refreshViews();
  };
  if (closed.length) { await create(closed.map(([, e]) => vertsOf(e))); return; }
  pending = { title: 'ODA', mode: 'ring', onRing: (v) => create([v]) };
  ed.run('room_pick');
});
registerMenuItem({ label: 'Oda modeli (sınır, yükseklik, ρ, açıklık, engel)…', kbd: 'ODA', run: () => getHost().editor.run('room') });

registerTool('room_pick', (ed) => {
  const tt = {
    prompt: `${pending?.title || 'ODA'} — odanın içine tıklayın (sınır bulunur; açıklık varsa HPGAPTOL) ya da kapalı polyline'a tıklayın (Enter: iptal)`,
    pts: [],
    base: () => tt.pts[0],
    onPoint(p) {
      const P = pending;
      if (!P) { ed.finishTool(); return; }
      if (P.mode === 'line') {
        if (!tt.pts.length) { tt.pts.push(p); ed.setPrompt('Açıklığın duvar üstündeki ikinci ucu'); return; }
        const a = tt.pts[0];
        if (Math.hypot(p[0] - a[0], p[1] - a[1]) < 1e-9) { ed.app.message('Uçlar çakışık — farklı nokta seçin', true); return; }
        pending = null; ed.finishTool(); P.onLine(a, p);
        return;
      }
      const id = ed.hitTest(p[0], p[1], ed.tol(4), (it) => isClosedPoly(it.e) && !it.e._room);
      if (id != null) { pending = null; ed.finishTool(); P.onRing(vertsOf(ed.doc.items.get(id).e)); return; }
      let ring = null;
      try { ring = registry.ringFinder ? registry.ringFinder(ed, p, 'light') : findBoundary(ed.doc, p[0], p[1], ed.r.viewRect()); } catch { ring = null; }
      if (!ring || ring.length < 6) { ed.app.message('Kapalı oda sınırı bulunamadı (duvarlarda açıklık varsa HPGAPTOL ile boşluk toleransı verin ya da kapalı polyline çizin)', true); return; }
      const verts = [];
      for (let i = 0; i + 1 < ring.length; i += 2) verts.push({ x: ring[i], y: ring[i + 1], b: 0 });
      pending = null; ed.finishTool(); P.onRing(verts);
    },
    finish() { pending = null; ed.finishTool('İptal edildi'); },
    preview(ctx, r, c) { if (pending?.mode === 'line' && tt.pts.length) linePath(ctx, r, [tt.pts[0], c]); },
  };
  return tt;
});

// ---------------------------------------------------------------- ODAACIKLIK

registerCommand(['ODAACIKLIK', 'ODAAÇIKLIK', 'ACIKLIK', 'AÇIKLIK', 'ROOMOPENING'], 'roomopening');
registerAction('roomopening', async (ed, app) => {
  if (app.inLayout) { app.message('Bu komut paftada kullanılamaz — Model sekmesine geçin', true); return; }
  const doc = ed.doc;
  const items = selItems(ed).filter(([, e]) => !e._room && !e._calcsurf && !e._roomob);
  const cands = items.filter(([, e]) => e._roomop || e.type === 'LINE' || e.type === 'INSERT' || (isPoly(e) && !(e.flag & 1) && (e.vertices?.length || 0) >= 2));
  if (cands.length) {
    const multi = cands.length > 1;
    const first = cands[0][1];
    const guess = first._roomop || (first.type === 'INSERT' ? { k: classifyOpeningBlock(first.name, blockPatterns()) === 'door' ? 'd' : 'w' } : { k: 'w' });
    const p = await formDialog({ title: `Açıklık — ${cands.length} nesne`, fields: OP_FIELDS, def: multi ? {} : { ...guess }, multi, note: opNote() });
    if (!p) return;
    doc.modifyIds(`Oda açıklığı (${cands.length})`, cands.map(([id]) => id), (e) => { const nd = patch(e._roomop || { k: 'w' }, p, sanitizeOpeningDef); if (nd) e._roomop = nd; });
    // bağlanamayan (oda duvarına tolerans içinde olmayan ya da atlanan) açıklıkları bildir
    const attached = new Set();
    for (const r of collectRooms(doc, toMeter())) for (const o of r.room?.openings || []) if (o.src != null) attached.add(o.src);
    const lost = cands.filter(([id, e]) => !attached.has(doc.items.get(id)?.e?.uid ?? e.uid ?? id)).length;
    app.message(lost ? `${cands.length} açıklık tanımlandı — ⚠ ${lost} tanesi hiçbir oda duvarına bağlanmadı (tolerans ${store().params.tol} m; oda paletindeki uyarılara bakın)` : `${cands.length} açıklık tanımlandı`, !!lost);
    refreshViews();
    return;
  }
  pending = {
    title: 'ODAACIKLIK', mode: 'line',
    async onLine(a, b) {
      const p = await formDialog({ title: 'Açıklık (duvar üstünde iki nokta)', fields: OP_FIELDS, def: { k: 'w' }, note: opNote() });
      if (!p) return;
      ensureLayer(ed.doc);
      ed.doc.addEntities('Oda açıklığı', [{ type: 'LWPOLYLINE', layer: LAYER, colorIndex: 4, flag: 0, constantWidth: 0, vertices: [{ x: a[0], y: a[1], bulge: 0 }, { x: b[0], y: b[1], bulge: 0 }], _roomop: sanitizeOpeningDef(cleanDef(p)) }]);
      const k = toMeter();
      const hit = collectRooms(ed.doc, k).some((r) => r.room && r.room.openings.some((o) => o.src != null && o.w > 0 && Math.abs(o.w - Math.hypot(b[0] - a[0], b[1] - a[1]) * k) < 1e-6));
      app.message(hit ? 'Açıklık eklendi' : `Açıklık eklendi — ⚠ hiçbir oda duvarına bağlanmadı (tolerans ${store().params.tol} m)`, !hit);
      refreshViews();
    },
  };
  ed.run('room_pick');
});
registerMenuItem({ label: 'Oda açıklığı (pencere / kapı / boşluk)…', kbd: 'ODAACIKLIK', run: () => getHost().editor.run('roomopening') });

// ---------------------------------------------------------------- ODAENGEL

registerCommand(['ODAENGEL', 'ENGEL', 'ROOMOBSTACLE'], 'roomobstacle');
registerAction('roomobstacle', async (ed, app) => {
  if (app.inLayout) { app.message('Bu komut paftada kullanılamaz — Model sekmesine geçin', true); return; }
  const doc = ed.doc;
  const cands = selItems(ed).filter(([, e]) => !e._room && !e._calcsurf && !e._roomop && (e.type === 'INSERT' || isClosedPoly(e)));
  if (!cands.length) { app.message('Engel için kapalı polyline (mobilya / kolon izi) ya da blok seçin, sonra ODAENGEL', true); return; }
  const multi = cands.length > 1;
  const p = await formDialog({ title: `Engel — ${cands.length} nesne`, fields: OB_FIELDS, def: multi ? {} : { ...(cands[0][1]._roomob || { h: 0.75 }) }, multi,
    note: 'Engel, döşemeden alt kottan yükseklik kadar yükseltilmiş prizmadır (blokta izi: dönüşe hizalı sınır dikdörtgeni). Radyozite yamalarına, 3B görünüme, çalışma düzlemi deliklerine ve doğrudan bileşen gölgelemesine girer.' });
  if (!p) return;
  doc.modifyIds(`Oda engeli (${cands.length})`, cands.map(([id]) => id), (e) => { const nd = patch(e._roomob || { h: 0.75 }, p, sanitizeObstacleDef); if (nd) e._roomob = nd; });
  app.message(`${cands.length} engel tanımlandı`);
  refreshViews();
});
registerMenuItem({ label: 'Oda engeli (mobilya, kolon: yükseltilmiş iz)…', kbd: 'ODAENGEL', run: () => getHost().editor.run('roomobstacle') });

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
  const nm = room.name || 'Oda';
  if (workplane) ents.push(poly(V, true, { r: 'room', o: 'h', z: room.zF + room.wp, n: `${nm} çalışma düzlemi` }));
  if (ceiling) ents.push(poly(V, true, { r: 'free', o: 'h', z: room.zF + room.H, f: -1, rho: room.rho.ceil, n: `${nm} tavan` }));
  if (wallSurfaces) for (const w of walls(room)) {
    // halka CCW: içe bakan yüz çizim yönünün SOLU (f = −1)
    ents.push(poly([{ x: w.p0[0] / k, y: w.p0[1] / k, bulge: 0 }, { x: w.p1[0] / k, y: w.p1[1] / k, bulge: 0 }], false, { r: 'free', o: 'v', z: room.zF, h: room.H, f: -1, rho: w.rho, n: `${nm} duvar ${w.no ?? w.i + 1}` }));
  }
  return ents;
}

registerCommand(['ODAYUZEY', 'ODAYÜZEY', 'ROOMSURF', 'ROOMSURFACES'], 'roomsurf');
registerAction('roomsurf', async (ed, app) => {
  if (app.inLayout) { app.message('Bu komut paftada kullanılamaz — Model sekmesine geçin', true); return; }
  const R = targetRooms(ed).filter((r) => r.room);
  if (!R.length) { app.message('Çizimde oda yok — önce ODA ile oda tanımlayın', true); return; }
  const p = await formDialog({ title: `Oda hesap yüzeyleri (${R.length} oda)`, fields: [
    { k: 'wp', label: 'Çalışma düzlemi', opts: { 1: 'evet (rol: mahal, kenar bandı)', 0: 'hayır' } },
    { k: 'c', label: 'Tavan (aşağı bakan)', opts: { 1: 'evet', 0: 'hayır' } },
    { k: 'w', label: 'Duvarlar (içe bakan, duvar başına)', opts: { 1: 'evet', 0: 'hayır' } },
  ], def: { wp: '1', c: '1', w: '1' }, note: 'Yüzeyler E-AYD-HESAP katmanına hesap yüzeyi (HESAPYUZEY biçimi) olarak eklenir ve YUZEYHESAP ile hesaplanır. Çizim nesnesi yüzeylerinde açıklık / engel delikleri yoktur (radyozite ve API yüzeylerinde vardır).' });
  if (!p) return;
  const k = toMeter();
  const ents = R.flatMap((r) => roomSurfaceEntities(r.room, k, { workplane: p.wp !== '0', ceiling: p.c !== '0', wallSurfaces: p.w !== '0' }));
  if (!ents.length) { app.message('Eklenecek yüzey yok', true); return; }
  ensureLayer(ed.doc, SURF_LAYER, '#ffaa00');
  ed.doc.addEntities(`Oda hesap yüzeyleri (${R.length})`, ents);
  getHost().renderLayers?.();
  app.message(`${ents.length} hesap yüzeyi ${SURF_LAYER} katmanına eklendi — YUZEYHESAP ile hesaplayın`);
});
registerMenuItem({ label: 'Oda hesap yüzeyleri (çalışma düzlemi, duvar, tavan)…', kbd: 'ODAYUZEY', run: () => getHost().editor.run('roomsurf') });

// ---------------------------------------------------------------- ODAUF: k, UF yaklaşığı, lümen yöntemi

/** Odadaki armatürler (FOTOMETRİ tipleri, MF = 1) */
function roomScene(doc, room) {
  const { scene } = LC.buildScene(doc, 1);
  return scene.filter((L) => pointInRing(room.ring, L.x, L.y));
}

registerCommand(['ODAUF', 'ODAINDEKSI', 'ODAİNDEKSİ', 'ROOMUF', 'ROOMINDEX'], 'roomuf');
registerAction('roomuf', (ed, app) => {
  if (app.inLayout) { app.message('Bu komut paftada kullanılamaz — Model sekmesine geçin', true); return; }
  const H = getHost(), { h, fmt } = H;
  const R = targetRooms(ed).filter((r) => r.room);
  if (!R.length) { app.message('Çizimde oda yok — önce ODA ile oda tanımlayın', true); return; }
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
        h('table', { class: 'tbl', style: 'font-size:12px' },
          h('tr', {}, ...['Oda', 'A m²', 'hm m', 'k', 'ρ t/d/z', 'ρ̄ duvar', 'UF', 'Φ lamba lm', 'Lümen: N / Ē'].map((tt) => h('th', {}, tt))),
          ...rows.map((r) => h('tr', {},
            h('td', {}, r.room.name), h('td', {}, fmt(r.st.A, 2)), h('td', {}, fmt(r.st.hm, 2)), h('td', {}, r.st.k != null ? fmt(r.st.k, 2) : '—'),
            h('td', {}, `${fmt(r.room.rho.ceil, 2)}/${fmt(r.room.rho.wall, 2)}/${fmt(r.room.rho.floor, 2)}`), h('td', {}, fmt(r.st.rhoWallEff, 2)),
            r.uf ? h('td', {}, `${fmt(r.uf.UF, 3)} (yaklaşık)`) : h('td', { class: 'bad' }, r.err || '—'),
            h('td', {}, r.uf ? fmt(r.uf.lampFlux, 0) : '—'),
            h('td', {}, r.lm ? `${r.lm.N} adet / ${fmt(r.lm.Eavg, 0)} lx (odada ${r.n})` : '—')))),
        ...rows.flatMap((r) => r.warnings.map((w) => h('div', { class: 'bad' }, `⚠ ${r.room.name}: ${w}`))));
    };
    f.append(h('h2', {}, 'Oda indeksi k ve kullanım faktörü (UF) yaklaşığı'),
      h('div', { class: 'prop-grid', style: 'grid-template-columns: 260px 1fr' }, h('label', {}, 'Hedef Ē [lx] (lümen yöntemi)'), eIn),
      out, h('p', { class: 'note' }, ASSUME),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'Kapat'),
        h('button', { class: 'btn primary', type: 'button', onclick: calc }, 'Hesapla')));
    calc();
  });
});
registerMenuItem({ label: 'Oda indeksi k + UF yaklaşığı (lümen yöntemi)…', kbd: 'ODAUF', run: () => getHost().editor.run('roomuf') });

// ---------------------------------------------------------------- palet

let tabEl = null;
function renderPalette(el) {
  tabEl = el;
  const H = getHost();
  if (!H) return;
  const { h, fmt } = H;
  const ed = H.editor;
  const P = store().params;
  let list = [];
  try { list = collectRooms(H.doc, toMeter()); } catch (err) { console.warn('Oda paleti', err); }
  const btn = (label, fn) => h('button', { class: 'btn', type: 'button', onclick: fn }, label);
  const selectRoom = (id) => { if (!ed) return; ed.sel = new Set([id]); H.app?.refresh?.(); ed.r?.render?.(); };
  const rows = list.map(({ id, room, warnings }) => {
    if (!room) return h('div', { class: 'bad' }, `⚠ ${warnings[0] || 'oda geçersiz'}`);
    const st = roomStats(room);
    return h('div', { class: 'card', style: 'margin:4px 0;padding:4px;border-bottom:1px solid #8884' },
      h('div', {}, h('b', {}, room.name), ` — A ${fmt(st.A, 2)} m², P ${fmt(st.P, 2)} m, H ${fmt(room.H, 2)} m, wp ${fmt(room.wp, 2)} m`),
      h('div', { class: 'muted' }, `k ${st.k != null ? fmt(st.k, 2) : '—'} · ρ ${fmt(room.rho.ceil, 2)}/${fmt(room.rho.wall, 2)}/${fmt(room.rho.floor, 2)} (ρ̄ duvar ${fmt(st.rhoWallEff, 2)}) · ${room.openings.length} açıklık (pencere ${fmt(st.windowArea, 2)} m², oran ${fmt(st.glazingRatio * 100, 1)} %) · ${room.obstacles.length} engel`),
      h('div', { class: 'muted' }, 'Duvarlar (çizim sırası): ' + walls(room).sort((a, b) => a.no - b.no).map((w) => `${w.no}: ${fmt(w.L, 2)} m, ρ ${fmt(w.rho, 2)}`).join(' · ')),
      ...warnings.slice(0, 3).map((w) => h('div', { class: 'bad' }, `⚠ ${w}`)),
      h('div', {}, btn('Seç / düzenle', () => { selectRoom(id); ed?.run('room'); }), btn('Yüzeyler', () => { selectRoom(id); ed?.run('roomsurf'); }), btn('k / UF', () => { selectRoom(id); ed?.run('roomuf'); })));
  });
  el.replaceChildren(
    h('div', {}, btn('Yeni oda', () => { if (ed) { ed.sel = new Set(); ed.run('room'); } }), btn('Açıklık', () => ed?.run('roomopening')), btn('Engel', () => ed?.run('roomobstacle')), btn('Yenile', () => renderPalette(el))),
    h('label', {}, h('input', { type: 'checkbox', checked: !!P.show3d, onchange: (e) => { P.show3d = e.target.checked; save(); refreshViews(); } }), ' 3B görünümde odaları göster'),
    list.length ? h('div', {}, ...rows) : h('p', { class: 'muted' }, 'Çizimde oda yok. "Yeni oda" ile odanın içine tıklayın ya da kapalı polyline seçip ODA yazın.'));
}
registerTab({ key: 'oda', label: 'Oda', render: (el) => { try { renderPalette(el); } catch (err) { console.warn('Oda paleti', err); } } });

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
  const f = ctx?.f || ((v, d = 2) => (v == null || !Number.isFinite(+v) ? '—' : (+v).toLocaleString('tr-TR', { maximumFractionDigits: d })));
  D.heading('Oda modelleri (aydınlatma)', 2);
  D.table([{ t: 'Oda', w: 20 }, { t: 'A m²', w: 9, align: 'right' }, { t: 'H m', w: 7, align: 'right' }, { t: 'wp m', w: 7, align: 'right' }, { t: 'k', w: 7, align: 'right' },
    { t: 'ρ tavan/duvar/döşeme', w: 18 }, { t: 'Açıklık', w: 9, align: 'right' }, { t: 'Pencere m²', w: 11, align: 'right' }, { t: 'Engel', w: 8, align: 'right' }],
  list.map(({ room }) => { const s = roomStats(room); return [room.name, f(s.A, 2), f(room.H, 2), f(room.wp, 2), f(s.k, 2), `${f(room.rho.ceil, 2)} / ${f(room.rho.wall, 2)} / ${f(room.rho.floor, 2)}`, f(room.openings.length, 0), f(s.windowArea, 2), f(room.obstacles.length, 0)]; }), { pt: 7.5 });
  D.para('Kabuller: ' + ASSUME, 8.5, { color: '0.3 0.3 0.35' });
});

// test / iç kullanım
export const _internal = { collectRooms, roomSurfaceEntities, parseWallRho, vertsOf, primPoints, roomScene, store, roomIndex };
