// LISP sözlüklerinin (NAMEDOBJDICT, XRECORD, vlax-ldata) DXF kalıcılığı — saf mantık, DOM yok. parser.worker.js'ten de içe
// aktarılır: yalnız refdesdxf.js'i kullanır. Biçim VOLTCAD_REFDES ile aynı: kök sözlüğe bağlı "VOLTCAD_LISP" XRECORD'u,
// 90 sürüm + 300 ASCII JSON parçaları. Gerçek ad ile ayrı sözlük nesnesi YAZILMAZ (başka CAD programı bunları adıyla göremez).
import { asciiJson, parseRefdesRecord } from './refdesdxf.js';

export const LISPDICT_XRECORD = 'VOLTCAD_LISP';
const CHUNK = 240;
const up = (s) => String(s ?? '').toUpperCase();

/** {seq, root: [[ad, kimlik]], n: {kimlik: düğüm}} → kökten erişilen düğümlerle sınırlı kopya; boşsa null */
export function pruneDict(D) {
  if (!D?.root?.length) return null;
  const n = {}, walk = (l) => { for (const [, id] of l) if (D.n[id] && !n[id]) { n[id] = D.n[id]; if (n[id].k) walk(n[id].k); } };
  walk(D.root);
  return { seq: D.seq, root: D.root, n };
}
/** Güvenilmeyen (dosyadan gelen) veri → geçerli yapı ya da null */
export function normalizeDict(o) {
  if (!o || typeof o !== 'object' || !Array.isArray(o.root) || !o.n || typeof o.n !== 'object') return null;
  const links = (l) => (Array.isArray(l) ? l.filter((x) => Array.isArray(x) && typeof x[0] === 'string' && Number.isInteger(x[1]) && x[1] > 0).map((x) => [x[0], x[1]]) : []);
  const n = {}; let seq = 0;
  for (const [k, v] of Object.entries(o.n)) {
    const id = Number(k); if (!Number.isInteger(id) || id < 1 || !v || typeof v !== 'object') continue;
    if (v.t === 'D') n[id] = { t: 'D', k: links(v.k) };
    else if (v.t === 'X' && Array.isArray(v.v)) n[id] = { t: 'X', v: v.v.filter((x) => Array.isArray(x) && Number.isInteger(x[0])) };
    else if (v.t === 'L') n[id] = { t: 'L', v: v.v ?? null };
    else continue;
    seq = Math.max(seq, id);
  }
  const ok = (l) => l.filter((x) => n[x[1]]);
  for (const v of Object.values(n)) if (v.k) v.k = ok(v.k);
  return pruneDict({ seq, root: ok(links(o.root)), n });
}
export function lispDictPairs(D) {
  const p = pruneDict(D); if (!p) return null;
  const s = asciiJson(p), out = [[90, '1']];
  for (let i = 0; i < s.length; i += CHUNK) out.push([300, s.slice(i, i + CHUNK)]);
  return out;
}
/** registerDxfFinalizer: kök sözlüğe "VOLTCAD_LISP" girdisi + XRECORD (yalnız veri varsa) */
export function writeLispDict(w) {
  const { P, find } = w, pairs = lispDictPairs((w.modelDoc || w.doc)?.vcLispDict);
  if (!pairs) return false;
  const os = find((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1]?.[1] === 'OBJECTS');
  if (os < 0) return false;
  const root = find((p) => p[0] === 0 && (p[1] === 'DICTIONARY' || p[1] === 'ACDBDICTIONARYWDFLT'), os);
  if (root < 0 || P[root + 1]?.[0] !== 5) return false;
  const rootH = String(P[root + 1][1]);
  let re = root + 1; while (re < P.length && P[re][0] !== 0) re++;
  for (let i = root + 1; i < re; i++) if (P[i][0] === 3 && P[i][1] === LISPDICT_XRECORD) return false;
  const h = w.H();
  P.splice(re, 0, [3, LISPDICT_XRECORD], [350, h]);
  const oe = find((p) => p[0] === 0 && p[1] === 'ENDSEC', os);
  P.splice(oe, 0, [0, 'XRECORD'], [5, h], [102, '{ACAD_REACTORS'], [330, rootH], [102, '}'], [330, rootH], [100, 'AcDbXrecord'], [280, '1'], ...pairs);
  return true;
}
/** libredwg-web db.objects → ham veri ya da null — işçide çağrılır */
export function lispDictFromLibredwg(objects) {
  try {
    let h = null;
    for (const d of objects?.DICTIONARY || []) { const v = d?.entries?.[LISPDICT_XRECORD]; if (v != null) { h = up(v); break; } }
    const x = h && (objects.XRECORD || []).find((r) => up(r?.handle) === h);
    return x ? parseRefdesRecord(x.data) : null;
  } catch { return null; }
}
