// PRJ (WKT 1, ESRI biçimi) → listedeki sistem (rc.9). Saf modül.
// Kaynak: OGC 01-009 (WKT 1) ve ESRI .prj yazımı. Yalnız ad değil, datum + elipsoit + izdüşüm parametreleri birlikte
// eşleşmelidir; eşleşmeyen sistem null'dur (en yakını seçilmez).
import { t } from '../i18n.js';
import { SYSTEMS, ELLIPSOIDS, crsOf } from './crs.js';

/** En uzun WKT (karakter): gerçek PRJ birkaç yüz karakterdir; uzun dizgide düzenli ifade yığını taşar */
const MAX_WKT = 20000;
/** WKT → { key, args } ağacı; okunamazsa null */
export function parseWkt(s) {
  const re = /\s*(?:"((?:[^"]|"")*)"|([A-Za-z_]\w*)|([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)|([[\](),]))/y;
  const toks = [];
  if (s.length > MAX_WKT) return null;
  s = s.trim();
  while (re.lastIndex < s.length) {
    const m = re.exec(s);
    if (!m || toks.length > 5000) return null;
    toks.push(m[1] !== undefined ? { v: m[1].replaceAll('""', '"') } : m[2] ? { id: m[2].toUpperCase() } : m[3] ? { v: Number(m[3]) } : { p: m[4] === '(' ? '[' : m[4] === ')' ? ']' : m[4] });
  }
  let i = 0;
  const node = (depth) => {
    const k = toks[i++];
    if (!k || k.p || depth > 20) return null;
    if (k.id === undefined) return k.v;
    if (toks[i]?.p !== '[') return k.id;
    const out = { key: k.id, args: [] };
    do { i++; const a = node(depth + 1); if (a === null) return null; out.args.push(a); } while (toks[i]?.p === ',');
    return toks[i++]?.p === ']' ? out : null;
  };
  const r = node(0);
  return r && typeof r === 'object' && i === toks.length ? r : null;
}
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
const DATUMS = {
  TUREF: ['turef', 'dturef', 'turkishnationalreferenceframe', 'dturkishnationalreferenceframe', 'itrf96', 'itrf1996', 'ditrf1996', 'internationalterrestrialreferenceframe1996'],
  ED50: ['ed50', 'european1950', 'deuropean1950', 'europeandatum1950'],
  WGS84: ['wgs84', 'wgs1984', 'dwgs1984', 'worldgeodeticsystem1984'],
};
const near = (a, b, e) => Math.abs(a - b) <= e;

/** .prj metni → { crs: kimlik | null, reason } */
export function crsFromPrj(text) {
  const root = parseWkt(String(text || '').replace(/^﻿/, ''));
  const name = typeof root?.args[0] === 'string' ? root.args[0].slice(0, 80) : '';
  const unknown = { crs: null, reason: t('Dosyadaki sistem tanınmıyor: {name}', { name: name || 'PRJ' }) };
  const found = (id) => ({ crs: id, reason: t('Dosyada yazan sistem: {name}', { name }) });
  const kid = (n, k) => n?.args.find((a) => a?.key === k);
  if (!root || !['PROJCS', 'GEOGCS'].includes(root.key)) return unknown;
  const geo = root.key === 'GEOGCS' ? root : kid(root, 'GEOGCS'), dat = kid(geo, 'DATUM'), sph = kid(dat, 'SPHEROID');
  const datum = Object.keys(DATUMS).find((d) => DATUMS[d].includes(norm(dat?.args[0])));
  const el = datum && crsOf(datum).ellipsoid, prime = kid(geo, 'PRIMEM'), deg = kid(geo, 'UNIT');
  // GRS80 ile WGS84 basıklığı 1,5e-6 farklıdır (kutupta 0,1 mm): datum adı esastır
  if (!el || !near(sph?.args[1], el.a, 1e-3) || !near(sph?.args[2], el.rf, 1e-4)) return unknown;
  if ((prime && prime.args[1] !== 0) || (deg && !near(deg.args[1], Math.PI / 180, 1e-9))) return unknown;
  if (root.key === 'GEOGCS') return found(datum);
  const unit = kid(root, 'UNIT'), kind = norm(kid(root, 'PROJECTION')?.args[0]), par = Object.create(null);
  if (!near(unit?.args[1], 1, 1e-12)) return unknown;
  // Tanınmayan parametre (sıfır değilse) koordinatı değiştirir; adı bilinmediği için yok sayılamaz. Aynı adın iki değeri de çelişkidir
  // Mercator_1SP elipsoit Mercator'u (EPSG:3395) da anlatır, kuzey değeri km'lerce farklıdır: yalnız 3857 kodu ya da küre tanımı varsa Web Mercator
  const code = kid(root, 'AUTHORITY')?.args, proj4 = String(kid(root, 'EXTENSION')?.args[1] ?? '');
  const web1sp = kind === 'mercator1sp' && (code ? norm(code[0]) === 'epsg' && Number(code[1]) === 3857 : /\+proj=merc\b/.test(proj4) && /\+a=6378137(?:\.0*)?(?= |$)/.test(proj4) && /\+b=6378137(?:\.0*)?(?= |$)/.test(proj4));
  const known = kind === 'mercatorauxiliarysphere' ? ['falseeasting', 'falsenorthing', 'centralmeridian', 'standardparallel1', 'auxiliaryspheretype'] : ['falseeasting', 'falsenorthing', 'centralmeridian', 'scalefactor', 'latitudeoforigin'];
  for (const p of root.args) if (p?.key === 'PARAMETER') {
    const k = norm(p.args[0]), v = p.args[1];
    if ((!known.includes(k) && v !== 0) || (par[k] !== undefined && par[k] !== v)) return unknown;
    par[k] = v;
  }
  const val = (k, def) => (par[k] === undefined ? def : par[k]);
  if (kind === 'mercatorauxiliarysphere') {
    const plain = datum === 'WGS84' && el === ELLIPSOIDS.WGS84 && known.every((k) => val(k, 0) === 0);
    return plain ? found('WEBMERC') : unknown;
  }
  if (web1sp) return datum === 'WGS84' && ['falseeasting', 'falsenorthing', 'centralmeridian', 'latitudeoforigin'].every((k) => val(k, 0) === 0) && val('scalefactor', 1) === 1 ? found('WEBMERC') : unknown;
  if (!['transversemercator', 'gausskruger'].includes(kind)) return unknown;
  const s = SYSTEMS.find((q) => q.kind === 'tm' && q.datum === datum && near(par.centralmeridian, q.cm, 1e-9) && near(val('scalefactor', 1), q.k0, 1e-9)
    && near(par.falseeasting, q.fe, 1e-6) && near(val('falsenorthing', 0), 0, 1e-6) && near(val('latitudeoforigin', 0), 0, 1e-9));
  return s ? found(s.id) : unknown;
}
