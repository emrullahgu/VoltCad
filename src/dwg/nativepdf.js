// DWG'deki PDF altlığı (r6): PDFUNDERLAY ve PDFDEFINITION, LibreDWG belleğinden DXF grup çiftlerine çevrilir. libredwg-web dönüştürücüsü
// bu türleri hiç vermez; eskiden DWG'deki altlık çizimde görünmüyordu. Çağıran: src/dwg/nativeread.js (dwg_free'den önce). Saf modül.
const R2D = 180 / Math.PI, MAX_CLIP = 100000;
const num = (v) => { const x = Number(v); return Number.isFinite(x) ? (Number.isInteger(x) ? x.toFixed(1) : String(x)) : '0.0'; };
const up = (s) => String(s ?? '').trim().toUpperCase();
const normH = (h) => up(h).replace(/^0+/, '');
const text = (s) => (typeof s === 'string' ? s.replace(/\0[\s\S]*$/, '').replace(/[\u0001-\u001f]/g, '').slice(0, 32767) : '');

/** PDFUNDERLAY → {t, raw}; g: alan okuyucu, ref: tutamaç okuyucu. Tanımı ya da yeri okunamazsa null */
export function pdfUnderlayRec(lib, g, ref) {
  const p = g('ins_pt'), s = g('scale'), z = g('extrusion'), def = ref('definition_id');
  if (!p || !s || !def || ![p.x, p.y, s.x, s.y].every(Number.isFinite)) return null;
  const o = [[0, 'PDFUNDERLAY'], [100, 'AcDbEntity'], [100, 'AcDbUnderlayReference'], [340, def], [10, num(p.x)], [20, num(p.y)], [30, num(p.z)],
    [41, num(s.x)], [42, num(s.y)], [43, num(s.z)], [50, num((Number(g('angle')) || 0) * R2D)], [210, num(z?.x)], [220, num(z?.y)], [230, num(z?.z ?? 1)],
    [280, String(Number(g('flag')) & 255)], [281, String(Number(g('contrast')) & 255)], [282, String(Number(g('fade')) & 255)]];
  const heap = lib.wasmInstance?.HEAPU8?.length || 256 * 1024 * 1024;
  for (const [cnt, arr, c] of [['num_clip_verts', 'clip_verts', 11], ['num_clip_inverts', 'clip_inverts', 12]]) {
    const n = Number(g(cnt)) || 0, a = n > 0 ? g(arr) : 0;
    if (!a || n > MAX_CLIP || n * 16 > heap) continue;
    for (const q of lib.dwg_ptr_to_point2d_array(a, n) || []) o.push([c, num(q.x)], [c + 10, num(q.y)]);
  }
  return { t: 'PDFUNDERLAY', raw: o };
}
/** PDFDEFINITION → {h0, path, page, key: ''} */
export function pdfDefinitionRec(h, g) {
  const path = text(g('filename')).trim();
  return { h0: normH(h), path, page: text(g('name')).trim() || '1', key: '' };
}
/** Tanım adları ACAD_PDFDEFINITIONS sözlüğünden (db: libredwg-web çıktısı); bulunamazsa "dosya - sayfa" */
export function namePdfDefs(defs, db) {
  if (!defs?.length) return;
  const D = db?.objects?.DICTIONARY || [];
  let dh = null;
  for (const d of D) for (const [k, h] of Object.entries(d?.entries || {})) if (up(k) === 'ACAD_PDFDEFINITIONS') dh = normH(h);
  const by = new Map(Object.entries((dh && D.find((d) => normH(d?.handle) === dh)?.entries) || {}).map(([k, h]) => [normH(h), k]));
  for (const d of defs) d.key = by.get(d.h0) || `${(d.path.split(/[\\/]/).pop() || 'PDF').replace(/\.[^.]*$/, '')} - ${d.page}`;
}
