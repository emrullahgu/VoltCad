// PLC modelinin DXF kalıcılığı — saf mantık, DOM yok. parser.worker.js'ten de içe aktarılır: yalnız refdesdxf.js'i
// (o da hiçbir modül içe aktarmaz) kullanır, işçi paketi hafif kalır.
//
// DXF: OBJECTS bölümünde kök sözlüğe bağlı "VOLTCAD_PLC" XRECORD'u — biçim VOLTCAD_REFDES ile aynı:
//   90  biçim sürümü (1) · 300 ASCII JSON parçaları (ASCII dışı karakterler \uXXXX; parça başına en çok 240 karakter).
// Model normalleştirilmeden okunur; doğrulama src/plc.js normalizeModel ile yüklemede yapılır.
import { asciiJson, parseRefdesRecord } from './refdesdxf.js';

export const PLC_XRECORD = 'VOLTCAD_PLC';
const CHUNK = 240;
const up = (s) => String(s ?? '').toUpperCase();

/** Model → XRECORD grup çiftleri (boş modelde null) */
export function plcRecordPairs(model) {
  if (!model || typeof model !== 'object') return null;
  if (!(model.stations?.length || model.cards?.length || model.points?.length || model.templates?.length)) return null;
  const s = asciiJson(model);
  const out = [[90, '1']];
  for (let i = 0; i < s.length; i += CHUNK) out.push([300, s.slice(i, i + CHUNK)]);
  return out;
}

/** registerDxfFinalizer: kök sözlüğe "VOLTCAD_PLC" girdisi + XRECORD (yalnız model varsa) */
export function writePlcXrecord(w) {
  const { P, find } = w;
  const doc = w.modelDoc || w.doc;
  const pairs = plcRecordPairs(doc?.vcPlc);
  if (!pairs) return false;
  const os = find((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1]?.[1] === 'OBJECTS');
  if (os < 0) return false;
  const root = find((p) => p[0] === 0 && (p[1] === 'DICTIONARY' || p[1] === 'ACDBDICTIONARYWDFLT'), os);
  if (root < 0 || P[root + 1]?.[0] !== 5) return false;
  const rootH = String(P[root + 1][1]);
  let re = root + 1; while (re < P.length && P[re][0] !== 0) re++;
  for (let i = root + 1; i < re; i++) if (P[i][0] === 3 && P[i][1] === PLC_XRECORD) return false; // zaten var
  const h = w.H();
  P.splice(re, 0, [3, PLC_XRECORD], [350, h]);
  const oe = find((p) => p[0] === 0 && p[1] === 'ENDSEC', os);
  P.splice(oe, 0, [0, 'XRECORD'], [5, h], [102, '{ACAD_REACTORS'], [330, rootH], [102, '}'], [330, rootH], [100, 'AcDbXrecord'], [280, '1'], ...pairs);
  return true;
}

/** libredwg-web db.objects → ham model ya da null — parser.worker.js'te çağrılır */
export function plcFromLibredwg(objects) {
  try {
    let h = null;
    for (const d of objects?.DICTIONARY || []) {
      const v = d?.entries?.[PLC_XRECORD];
      if (v != null) { h = up(v); break; }
    }
    if (!h) return null;
    const x = (objects.XRECORD || []).find((r) => up(r?.handle) === h);
    return x ? parseRefdesRecord(x.data) : null;
  } catch { return null; }
}
