// IFC içe aktarma (Dalga 3, ifcin): IfcSpace → oda modeli girdisi (src/light/room.js buildRoom; room.js DEĞİŞTİRİLMEZ).
// Saf mantık (DOM yok). Odalar src/ext/ifc.js'te mevcut registerRoomProvider kancasıyla verilir; böylece RADYOZITE, ARMYERLES
// (otomatik armatür yerleşimi), UGR ve (çizimde ODA yoksa) ODAUF / ODAYUZEY gibi getRooms tüketicileri IFC mahallerini de görür. Belge: docs/features/ifcin.md §5
//
// Eşleme:
//   ring  ← mahal ayak izi (gövde düşey ekstrüzyonsa profil; değilse yükseklik ortasından ağ kesiti), metre, CCW
//   H     ← ayak izinin yüksekliği (ekstrüzyon derinliği / ağ z aralığı); yoksa Qto Height / FinishCeilingHeight; yoksa 3 m
//   zf    ← mahal tabanı (mutlak kot, m)
//   ρ     ← room.js varsayılanları (tavan 0,7 / duvar 0,5 / döşeme 0,2; PROJE KABULÜ) — IFC malzeme yansıtması okunmaz
//   açıklıklar ← aynı kattaki IfcDoor / IfcWindow: plan dışbükey zarfı oda kenarına (tol, varsayılan 0,4 m: duvar kalınlığının
//                yarısı + pay) bağlanır; denizlik / lento = eleman z aralığı − mahal tabanı
// Ayak izindeki delikler (iç avlu, şaft) room.js modelinde yoktur; yok sayılır ve uyarı verilir.
import { buildRoom, attachToWall, cleanRingInfo, ROOM_DEFAULTS } from '../light/room.js';
import { t, tOut, tcOut } from '../i18n.js'; // uyarılar arayüz (t); oda modeline yazılan adlar çıktı dili (tOut)

export const ROOM_ID_PREFIX = 'ifc:';
/** Oda kimliği: ifc:<model>:<GlobalId> (model verilirse; aynı dosya iki model olarak yüklenince kimlikler çakışmaz), yoksa ifc:<GlobalId> */
export const roomId = (gid, model = null) => ROOM_ID_PREFIX + (model ? `${model}:` : '') + gid;

const shift = (flat, dx, dy) => { const o = new Array(flat.length); for (let i = 0; i < flat.length; i += 2) { o[i] = flat[i] + dx; o[i + 1] = flat[i + 1] + dy; } return o; };

/** Mahal yüksekliği (m): geometri → Qto → varsayılan */
export function spaceHeight(sp) {
  const h = +sp.height;
  if (h > 0.1) return h;
  const q = sp.q || {};
  const qh = +(q.Height ?? q.FinishCeilingHeight ?? q.NetHeight);
  return qh > 0.1 ? qh : ROOM_DEFAULTS.H;
}

/**
 * Tek mahal için buildRoom girdisi.
 * @param {object} sp özet mahal kaydı (src/ifc/model.js summarize().spaces[])
 * @param {{apertures?: object[], dx?: number, dy?: number, tol?: number, def?: object, model?: string|null}} o dx/dy: çizim ötelemesi
 *   (metre); model: oda kimliğine eklenen model kimliği
 * @returns {{input: object, warnings: string[]}|null}
 */
export function spaceRoomInput(sp, { apertures = [], dx = 0, dy = 0, tol = 0.4, def = {}, model = null } = {}) {
  if (!sp?.ring || sp.ring.length < 6) return null;
  const warnings = [];
  const ring = shift(sp.ring, dx, dy);
  const H = spaceHeight(sp);
  const zf = Number.isFinite(+sp.zmin) ? +sp.zmin : 0;
  if (sp.holes?.length) warnings.push(t('{name}: taban konturundaki {n} delik oda modelinde yok sayıldı', { name: sp.name || sp.gid, n: sp.holes.length }));
  let clean;
  try { clean = cleanRingInfo(ring).ring; } catch (err) { return { input: null, warnings: [t('{name}: taban konturu geçersiz ({err})', { name: sp.name || sp.gid, err: err.message })] }; }
  const openings = [];
  for (const a of apertures) {
    if (!a?.hull || a.hull.length < 4) continue;
    if (a.storey && sp.storey && a.storey !== sp.storey) continue;
    const sill = Math.max(0, +a.zmin - zf), head = Math.min(H, +a.zmax - zf);
    if (!(head > sill + 0.05) || sill >= H) continue;
    const h = shift(a.hull, dx, dy);
    const pts = [];
    for (let i = 0; i < h.length; i += 2) pts.push([h[i], h[i + 1]]);
    const at = attachToWall(clean, pts, { tol });
    if (!at) continue;
    openings.push({ wall: at.wall, offset: at.offset, w: at.w, def: { k: a.cat === 'door' ? 'd' : 'w', s: +sill.toFixed(4), t: +head.toFixed(4), n: a.name || (a.cat === 'door' ? tOut('Kapı') : tcOut('bina', 'Pencere')) }, src: a.gid });
  }
  const nm = [sp.name, sp.longName].filter(Boolean).join(' ') || tOut('Mahal');
  return {
    input: { ring: clean, def: { n: nm.slice(0, 60), H: +H.toFixed(4), zf: +zf.toFixed(4), ...def }, id: roomId(sp.gid, model), name: nm, openings, tol },
    warnings,
  };
}

/**
 * Özet modelden odalar (buildRoom çıktıları).
 * @param {object} summary src/ifc/model.js summarize çıktısı
 * @param {{storeys?: Iterable<string>|null, dx?: number, dy?: number, tol?: number, def?: object, model?: string|null}} o storeys: yalnız
 *   bu kat GlobalId'leri (null: tümü); model: oda kimliğine eklenen model kimliği (bkz. roomId)
 * @returns {{room, warnings, gid, storey}[]}
 */
export function roomsFromSummary(summary, { storeys = null, dx = 0, dy = 0, tol = 0.4, def = {}, model = null } = {}) {
  const want = storeys ? new Set(storeys) : null;
  const out = [];
  for (const sp of summary?.spaces || []) {
    if (want && !want.has(sp.storey)) continue;
    const r = spaceRoomInput(sp, { apertures: summary.apertures || [], dx, dy, tol, def, model });
    if (!r) continue;
    if (!r.input) { out.push({ room: null, warnings: r.warnings, gid: sp.gid, storey: sp.storey }); continue; }
    try {
      const { room, warnings } = buildRoom(r.input);
      room.ifc = { gid: sp.gid, storey: sp.storey, qArea: sp.q?.NetFloorArea ?? sp.q?.GrossFloorArea ?? null };
      out.push({ room, warnings: [...r.warnings, ...warnings], gid: sp.gid, storey: sp.storey });
    } catch (err) { out.push({ room: null, warnings: [...r.warnings, err.message], gid: sp.gid, storey: sp.storey }); }
  }
  return out;
}

/**
 * Alan denetimi: hesaplanan alan ile IfcQuantityArea (NetFloorArea, yoksa GrossFloorArea) karşılaştırması.
 * @returns {{gid, name, area, qArea, dev}[]} dev: göreli fark (qArea yoksa null)
 */
export function areaCheck(summary) {
  return (summary?.spaces || []).map((sp) => {
    const qa = sp.q?.NetFloorArea ?? sp.q?.GrossFloorArea ?? null;
    return { gid: sp.gid, name: [sp.name, sp.longName].filter(Boolean).join(' '), area: sp.area, qArea: qa, dev: qa > 0 ? (sp.area - qa) / qa : null, src: sp.src };
  });
}
