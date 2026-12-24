// Kâğıt uzayı (dosya uyumu). Saf modül, işçide çalışır.
// R12'de (ve sahibi yazılmayan nesnelerde) uzayı yalnız 67 grubu söyler: 1 = kâğıt. LibreDWG buna bakmıyor, antet ve pafta çerçevesi model
// uzayında çizimin üstünde görünüyordu. R12'de LAYOUT nesnesi de yoktur; nesneler AutoCAD'deki gibi "Layout1" paftasına alınır.

const R2D = 180 / Math.PI;

/** Kaydın 67 grubu 1 mi (XDATA hariç) */
export const inPaper = (r) => { for (let i = 1; i < r.length && r[i][0] < 1000; i++) if (r[i][0] === 67) return String(r[i][1]).trim() === '1'; return false; };

/** R12 VIEWPORT'unun görünümü nesne gruplarında değil, ACAD / MVIEW XDATA'sındadır → varlık alanları ya da null */
export function mviewOf(r) {
  let i = r.findIndex((p) => p[0] === 1000 && String(p[1]).trim() === 'MVIEW');
  if (i < 0) return null;
  const nums = [], frozen = [], at = {};
  for (i++; i < r.length && r[i][0] !== 1001; i++) {
    const [c, v] = r[i];
    if (c === 1040) nums.push(parseFloat(v) || 0); // dönüklük (rad), görünüm yüksekliği, merkez x, y, …
    else if (c === 1003) frozen.push(String(v).trim());
    else if (c >= 1010 && c <= 1030 && at[c] === undefined) at[c] = parseFloat(v) || 0; // ilk nokta: hedef
  }
  if (!(nums[1] > 0)) return null;
  return { viewHeight: nums[1], displayCenter: { x: nums[2] || 0, y: nums[3] || 0 }, targetPoint: { x: at[1010] || 0, y: at[1020] || 0, z: at[1030] || 0 },
    ...(nums[0] ? { twistAngle: nums[0] * R2D } : {}), ...(frozen.length ? { frozenLayers: frozen } : {}) };
}

/** Kâğıt uzayı nesnelerini (isInPaperSpace) *Paper_Space bloğuna geçirir; o bloğun paftası yoksa kurar. db: ana tarafa giden veri */
export function splitPaper(db) {
  const blk = (re) => (db.blocks || []).find((b) => re.test(b?.name || '')), ps = blk(/^\*paper_space$/i), ms = blk(/^\*model_space$/i);
  if (!ps?.handle) return;
  const moved = new Set();
  let any = false;
  for (const e of db.entities || []) {
    if (e?.isInPaperSpace && e.ownerBlockRecordSoftId === ms?.handle) { e.ownerBlockRecordSoftId = ps.handle; moved.add(e); }
    if (e?.ownerBlockRecordSoftId === ps.handle) any = true;
  }
  if (moved.size) { ms.entities = ms.entities.filter((e) => !moved.has(e)); ps.entities = [...(ps.entities || []), ...moved]; }
  if (!any || db.layouts.some((l) => l.br === ps.handle)) return;
  const names = new Set(db.layouts.map((l) => String(l.name).toUpperCase())), h = db.srcHeader || {};
  let n = 1; while (names.has('LAYOUT' + n)) n++;
  db.layouts.push({ name: 'Layout' + n, br: ps.handle, tab: 1, min: h.PLIMMIN, max: h.PLIMMAX });
}
