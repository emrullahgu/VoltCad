// GeoJSON okuyucu (RFC 7946; eski 2008 biçiminin "crs" üyesi de okunur). Saf modül: ağ yok, bağlantı izlenmez.
// Sonuç biçimi: common.js. Koordinat sırası dosyadaki gibi [x, y] = [boylam, enlem] ya da [sağa, yukarı].
import { t } from '../i18n.js';
import { dict } from '../safeobj.js';
import { crsFromEpsg, crsOf } from './crs.js';
import { recogniseParcel } from './parcel.js';
import { GEO_LIMITS, makeResult, tooBig, tooMany, typeName, placer, nameOf, objectPlace, decodeText, closeRing, checkRings, checkRange } from './common.js';

/** Ayraç derinliği ve sayısı (dizgiler atlanır): { deep: derinliğin aşıldığı yer ya da −1, items }. JSON.parse'tan önce çalışır */
function scanBrackets(s, max) {
  let depth = 0, items = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 34) { for (i++; i < s.length && s.charCodeAt(i) !== 34; i++) if (s.charCodeAt(i) === 92) i++; }
    else if (c === 91 || c === 123) { items++; if (++depth > max) return { deep: i, items }; }
    else if (c === 93 || c === 125) depth--;
  }
  return { deep: -1, items };
}
// JSON simgesi (RFC 8259): ayraç | dizgi | sayı ya da sözcük
const TOKEN = /([[\]{},:])|("[^"\\\u0000-\u001f]*(?:\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4})[^"\\\u0000-\u001f]*)*")|(?:-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/y;
/** Bozuk JSON'da ilk hatanın yeri. Motorun iletisine güvenilmez: V8 kısa metinlerde konum yazmaz. Yalnız JSON.parse hata verince çalışır */
function jsonErrorAt(s) {
  const stack = [], space = /[ \t\r\n]*/y;
  let want = 'value', i = 0; // value | first (değer ya da ]) | key | firstKey (anahtar ya da }) | colon | after
  for (;;) {
    space.lastIndex = i; space.exec(s); i = space.lastIndex;
    if (i >= s.length) return i;
    if (want === 'after' && !stack.length) return i;
    TOKEN.lastIndex = i;
    const m = TOKEN.exec(s), p = m?.[1], top = stack[stack.length - 1];
    if (!m) return i;
    if ((want === 'value' || want === 'first') && (p === '[' || p === '{')) { stack.push(p); want = p === '[' ? 'first' : 'firstKey'; }
    else if ((want === 'value' || want === 'first') && !p) want = 'after';
    else if ((want === 'key' || want === 'firstKey') && m[2]) want = 'colon';
    else if (want === 'colon' && p === ':') want = 'value';
    else if (want === 'after' && p === ',') want = top === '[' ? 'value' : 'key';
    else if ((want === 'after' || want === 'first') && p === ']' && top === '[') { stack.pop(); want = 'after'; }
    else if ((want === 'after' || want === 'firstKey') && p === '}' && top === '{') { stack.pop(); want = 'after'; }
    else return i;
    i = TOKEN.lastIndex;
  }
}
/** Metindeki JSON değerinin sonu (dizgi ve ayraç eşleşir) */
function valueEnd(s, i) {
  for (let depth = 0; ; i++) {
    const c = s.charCodeAt(i);
    if (c === 34) { for (i++; s.charCodeAt(i) !== 34; i++) if (s.charCodeAt(i) === 92) i++; }
    else if (c === 91 || c === 123) depth++;
    else if (c === 93 || c === 125) { if (!depth) return i; depth--; }
    else if (c === 44 && !depth) return i;
  }
}
/** Okuyucunun kullandığı üyeler: iki farklı değer varsa hangi geometrinin ya da sistemin doğru olduğu bilinemez */
const MEMBERS = new Set(['type', 'features', 'geometry', 'geometries', 'coordinates', 'properties', 'crs']);
/**
 * Aynı nesnede yinelenen adlar; JSON.parse yalnız son değeri verir. Metin geçerli JSON'dur (JSON.parse'tan sonra çağrılır).
 * @param {(key: string, pos: number, level: 'error'|'warn'|'info') => void} found error: geometri, sistem ya da ada / parsel bilgisi farklı;
 *   warn: öteki alanlarda farklı değer; info: değerler aynı, bir şey yitmedi
 */
function duplicateNames(s, found) {
  const stack = [];
  let top = null, key = false, name = null; // top: { keys: ad → değerin yeri | null (dizi), name: kapsayan ad, props: öznitelikler }
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 34) {
      const from = i;
      let esc = false;
      for (i++; s.charCodeAt(i) !== 34; i++) if (s.charCodeAt(i) === 92) { esc = true; i++; }
      if (!key) continue;
      key = false; name = esc ? JSON.parse(s.slice(from, i + 1)) : s.slice(from + 1, i);
      while (s.charCodeAt(i) !== 58) i++;
      const at = i + 1, was = top.keys.get(name), text = (p) => s.slice(p, valueEnd(s, p)).trim();
      top.keys.set(name, at);
      if (was === undefined) continue;
      const vital = top.props ? ['ada', 'parsel', 'il', 'ilce', 'mahalle'].some((k) => recogniseParcel({ [name]: '1/1' })[k]) : top.name === 'crs' || top.inCrs || MEMBERS.has(name);
      found(name, from, text(was) === text(at) ? 'info' : vital ? 'error' : 'warn');
    } else if (c === 123 || c === 91) {
      const inCrs = !!top && (top.inCrs || top.name === 'crs');
      stack.push(top);
      top = { keys: c === 123 ? new Map() : null, name, inCrs, props: !!top && (top.props || (name === 'properties' && !inCrs && c === 123)) };
      key = c === 123;
    } else if (c === 125 || c === 93) { top = stack.pop(); key = false; }
    else if (c === 44) key = !!top.keys;
  }
}
/** "crs" üyesi → sistem (RFC 7946 §4: üye yoksa WGS84 boylam / enlem) */
function crsMember(root) {
  if (!('crs' in root)) return { crs: 'WGS84', reason: t('Dosyada sistem yazmıyor; GeoJSON kuralı WGS84 boylam / enlemdir') };
  const name = root.crs?.type === 'name' ? root.crs.properties?.name : null;
  if (typeof name !== 'string') return { crs: null, reason: t('Koordinat sistemi bilinmiyor') };
  const m = /(?:^|:)EPSG:(?:[\d.]*:)?(\d+)$/i.exec(name.trim());
  const s = /(?:^|:)CRS84$/i.test(name.trim()) ? crsOf('WGS84') : m ? crsFromEpsg(m[1]) : null;
  return s ? { crs: s.id, reason: t('Dosyada yazan sistem: {name}', { name }) } : { crs: null, reason: t('Dosyadaki sistem tanınmıyor: {name}', { name }) };
}
/**
 * Dosyanın sistemi. Eski biçimde "crs" nesnede ve geometride de yazabilir ve en yakın bildirim geçerlidir. Bütün geometriler aynı
 * sistemdeyse o; değilse null ve mixed: farklı sistemdeki koordinatlar tek sistem sayılmaz.
 */
function readCrs(root) {
  const base = crsMember(root), found = new Map(), own = (o, c) => (o && typeof o === 'object' && 'crs' in o ? crsMember(o) : c);
  const visit = (g, outer) => {
    if (!g || typeof g !== 'object') return;
    const c = own(g, outer);
    if (g.type === 'GeometryCollection' && Array.isArray(g.geometries)) for (const q of g.geometries) visit(q, c);
    else found.set(c.crs ?? c.reason, c);
  };
  const feature = (f, outer) => visit(f?.geometry, own(f, outer));
  if (root.type === 'FeatureCollection') { if (Array.isArray(root.features)) for (const f of root.features) feature(f, base); } else if (root.type === 'Feature') feature(root, base); else visit(root, base);
  if (found.size && 'crs' in root) found.set(base.crs ?? base.reason, base); // kökle çelişen bildirim: hangisinin doğru olduğu bilinemez
  if (found.size > 1) return { crs: null, mixed: true, reason: t('Dosyada birden çok koordinat sistemi var ({list}); koordinatlar birlikte okunamaz', { list: [...found.values()].slice(0, 5).map((c) => c.crs || '?').join(', ') }) };
  return found.size ? [...found.values()][0] : base;
}

/**
 * @param {string | Uint8Array | ArrayBuffer} input
 * @param {{maxBytes?: number, maxDepth?: number, maxItems?: number, check?: boolean}} o check false: halka denetimi (kesişme, yinelenen köşe) yapılmaz
 */
export function readGeoJson(input, { maxBytes = GEO_LIMITS.maxBytes, maxDepth = GEO_LIMITS.maxDepth, maxItems = GEO_LIMITS.maxItems, check = true } = {}) {
  const out = makeResult(), size = typeof input === 'string' ? input.length : input.byteLength;
  if (size > maxBytes) return out.fail('size', tooBig(size, maxBytes));
  const { text, problem } = decodeText(input);
  if (problem) return out.fail('encoding', problem);
  const at = placer(text), { deep, items } = scanBrackets(text, maxDepth);
  if (deep >= 0) return out.fail('depth', t('İç içelik sınırı aşıldı (en çok {max})', { max: maxDepth }), at(deep));
  if (items > maxItems) return out.fail('size', tooMany(maxItems));
  let root;
  try { root = JSON.parse(text); } catch {
    return out.fail('syntax', t('Dosya bozuk ya da eksik; içerik okunamadı'), at(jsonErrorAt(text)));
  }
  if (!root || typeof root !== 'object' || Array.isArray(root) || typeof root.type !== 'string') return out.fail('format', t('Bu bir {name} dosyası değil', { name: 'GeoJSON' }));
  duplicateNames(text, (key, pos, level) => out[level]('duplicate-name', t('"{key}" adı aynı nesnede yineleniyor; yalnız son değer okundu', { key: typeName(key) }), at(pos)));
  const c = readCrs(root);
  out.res.crs = c.crs; out.res.crsReason = c.reason;
  if (!c.crs) out[c.mixed ? 'error' : 'warn']('crs', c.reason);

  const pos = (p) => Array.isArray(p) && p.length >= 2 && p.every(Number.isFinite);
  const line = (l) => Array.isArray(l) && l.every(pos);
  const list = (v, test) => Array.isArray(v) && v.length > 0 && v.every(test);
  let extra = false; // üçten fazla bileşen: hangisinin yükseklik olduğu bilinemez, sessizce atılmaz
  const pt = (p) => { if (p.length > 3) extra = true; return p.length > 2 ? [p[0], p[1], p[2]] : [p[0], p[1]]; };
  const { features } = out.res;
  const addGeometry = (g, props, name, place) => {
    if (g === null) { out.info('empty', t('geometrisi yok'), place); return; }
    const bad = () => out.error('geometry', t('geometri okunamadı ({type}); atlandı', { type: typeName(g?.type) }), place);
    const add = (type, data) => { features.push({ type, ...data, props, name, place }); };
    const x = g?.coordinates;
    switch (g?.type) {
      case 'Point': if (!pos(x)) return bad(); return add('point', { points: [pt(x)] });
      case 'MultiPoint': if (!list(x, pos)) return bad(); return add('point', { points: x.map(pt) });
      case 'LineString': if (!line(x) || x.length < 2) return bad(); return add('line', { lines: [x.map(pt)] });
      case 'MultiLineString': if (!list(x, (l) => line(l) && l.length > 1)) return bad(); return add('line', { lines: x.map((l) => l.map(pt)) });
      case 'Polygon': case 'MultiPolygon': {
        const polys = g.type === 'Polygon' ? [x] : x;
        if (!list(polys, (p) => list(p, line))) return bad();
        const rings = [], fi = features.length, mark = out.res.problems.length;
        polys.forEach((p, part) => {
          const closed = p.map((r) => closeRing(r.map(pt), out, place, fi));
          // Dış sınırı düşen parçanın delikleri de düşer: yoksa başka parçanın alanından çıkarılırdı
          if (!closed[0]) { out.error('geometry', t('dış sınırı olmayan çokgen atlandı'), place, fi); return; }
          closed.forEach((points, k) => { if (points) rings.push({ points, hole: k > 0, part }); });
        });
        if (!rings.length) { out.unlink(mark); return; }
        return add('polygon', { rings });
      }
      case 'GeometryCollection':
        if (!Array.isArray(g.geometries)) return bad();
        if (!g.geometries.length) out.info('empty', t('geometrisi yok'), place);
        for (const q of g.geometries) addGeometry(q, props, name, place);
        return;
      default: bad();
    }
  };
  const addFeature = (f, i) => {
    const place = objectPlace(i + 1);
    if (f?.type !== 'Feature') { out.error('format', t('geometri okunamadı ({type}); atlandı', { type: typeName(f?.type) }), place); return; }
    const props = dict(f.properties);
    addGeometry(f.geometry ?? null, props, nameOf(props), place);
  };
  if (root.type === 'FeatureCollection') {
    if (!Array.isArray(root.features)) return out.fail('format', t('Bu bir {name} dosyası değil', { name: 'GeoJSON' }));
    root.features.forEach(addFeature);
  } else if (root.type === 'Feature') addFeature(root, 0);
  else addGeometry(root, dict(null), null, objectPlace(1));
  if (extra) out.error('dimension', t('Üçten fazla koordinat bileşeni var'));
  if (check) features.forEach((f, i) => { if (f.rings) checkRings(f.rings, out, f.place, i); });
  checkRange(out, crsOf(out.res.crs));
  return out.done();
}
