// Proje yapısı + sayfa üst verisinin DXF kalıcılığı — saf mantık, DOM yok. parser.worker.js'ten de içe aktarılır:
// bu modül hiçbir modül içe aktarmaz (işçi paketini hafif tutar).
//
// DXF: OBJECTS bölümünde kök sözlüğe (named object dictionary) bağlı "VOLTCAD_REFDES" XRECORD'u:
//   90  biçim sürümü (1)
//   300 JSON parçaları (ardışık; birleştirilip JSON.parse). JSON yalnız ASCII'dir: ASCII dışı karakterler JSON'un \uXXXX
//       kaçışıyla yazılır, böylece DXF kod sayfasından bağımsızdır; parça başına en çok 240 karakter.
// Cihaz verisi (DT, ISLEV, KONUM) INSERT öznitelikleri olarak, kilit / sınıf alanları VOLTCAD XDATA'sında taşınır.

export const REFDES_XRECORD = 'VOLTCAD_REFDES';
const CHUNK = 240;
const up = (s) => String(s ?? '').toUpperCase();

/** Değer → ASCII JSON (ASCII dışı karakterler \uXXXX) */
export function asciiJson(o) {
  return JSON.stringify(o).replace(/[\u007f-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}
/** Veri → XRECORD grup çiftleri [[kod, değer], …] (boş veride null) */
export function refdesRecordPairs(data) {
  if (!data || typeof data !== 'object') return null;
  const empty = !(data.nodes?.length) && !Object.keys(data.sheets || {}).length && !(data.classes?.length) && !Object.keys(data.classMap || {}).length;
  if (empty) return null;
  const s = asciiJson(data);
  const out = [[90, '1']];
  for (let i = 0; i < s.length; i += CHUNK) out.push([300, s.slice(i, i + CHUNK)]);
  return out;
}
/** registerDxfFinalizer: kök sözlüğe "VOLTCAD_REFDES" girdisi + XRECORD (yalnız veri varsa) */
export function writeRefdesXrecord(w) {
  const { P, find } = w;
  const doc = w.modelDoc || w.doc;
  const pairs = refdesRecordPairs(doc?.vcRefdes);
  if (!pairs) return false;
  const os = find((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1]?.[1] === 'OBJECTS');
  if (os < 0) return false;
  const root = find((p) => p[0] === 0 && (p[1] === 'DICTIONARY' || p[1] === 'ACDBDICTIONARYWDFLT'), os);
  if (root < 0 || P[root + 1]?.[0] !== 5) return false;
  const rootH = String(P[root + 1][1]);
  let re = root + 1; while (re < P.length && P[re][0] !== 0) re++;
  for (let i = root + 1; i < re; i++) if (P[i][0] === 3 && P[i][1] === REFDES_XRECORD) return false; // zaten var
  const h = w.H();
  P.splice(re, 0, [3, REFDES_XRECORD], [350, h]);
  const oe = find((p) => p[0] === 0 && p[1] === 'ENDSEC', os);
  P.splice(oe, 0, [0, 'XRECORD'], [5, h], [102, '{ACAD_REACTORS'], [330, rootH], [102, '}'], [330, rootH], [100, 'AcDbXrecord'], [280, '1'], ...pairs);
  return true;
}
/** XRECORD veri çiftleri ({code, value}) → ham veri nesnesi (normalize edilmemiş) ya da null */
export function parseRefdesRecord(data) {
  let s = '';
  for (const p of Array.isArray(data) ? data : []) if (p?.code === 300) s += String(p.value ?? '');
  if (!s) return null;
  try { const o = JSON.parse(s); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch { return null; }
}
/** libredwg-web db.objects → ham veri ya da null — parser.worker.js'te çağrılır */
export function refdesFromLibredwg(objects) {
  try {
    let h = null;
    for (const d of objects?.DICTIONARY || []) {
      const v = d?.entries?.[REFDES_XRECORD];
      if (v != null) { h = up(v); break; }
    }
    if (!h) return null;
    const x = (objects.XRECORD || []).find((r) => up(r?.handle) === h);
    return x ? parseRefdesRecord(x.data) : null;
  } catch { return null; }
}
