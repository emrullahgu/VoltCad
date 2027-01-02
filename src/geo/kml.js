// KML 2.2 / 2.3 okuyucu (OGC 07-147r2) ve KMZ (src/zipsafe.js ile sınırlı açma). Saf modül.
// Güvenlik: DOCTYPE / ENTITY içeren dosya reddedilir (dış varlık ve varlık patlaması olanaksız); NetworkLink ve resim
// bağlantıları izlenmez. KML koordinatı tanım gereği WGS84 boylam, enlem[, yükseklik]tir.
import { t } from '../i18n.js';
import { dict } from '../safeobj.js';
import { unzipLimited } from '../zipsafe.js';
import { crsOf } from './crs.js';
import { GEO_LIMITS, makeResult, tooBig, tooMany, placer, objectPlace, decodeText, closeRing, checkRings, checkRange, uniqueNamer } from './common.js';

const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
class XmlError extends Error { constructor(message, pos) { super(message); this.pos = pos; } }
/** Öğe ya da nokta sayısı sınırı aşıldı */
class LimitError extends Error {}
const NO_ATTRS = Object.freeze(Object.create(null));
/** Yalnız XML'in beş yerleşik varlığı ve sayısal karakter başvuruları */
function unescape(s, pos) {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[^;\s&]*);?/g, (m, e, off) => {
    const n = e[0] === '#' ? (e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : NaN;
    if (m.endsWith(';') && Object.hasOwn(ENT, e)) return ENT[e];
    if (m.endsWith(';') && n > 0 && n <= 0x10FFFF && !(n >= 0xD800 && n <= 0xDFFF)) return String.fromCodePoint(n);
    throw new XmlError(t('Tanımsız XML varlığı: {name}', { name: m.slice(0, 40) }), pos + off);
  });
}
const NAME = /[^\s/>=]+/y, ATTR = /\s*([^\s=/>]+)\s*=\s*("[^"<]*"|'[^'<]*')/y, WS = /\s*/y;
/**
 * Küçük XML ağacı: { tag (ad alanı öneki atılmış), attrs, kids, text, pos }. Bozuk belgede XmlError (yeriyle), öğe sınırında LimitError.
 */
export function parseXml(s, maxDepth = GEO_LIMITS.maxDepth, maxNodes = GEO_LIMITS.maxNodes) {
  const root = { tag: '', attrs: {}, kids: [], text: '', pos: 0 }, stack = [root];
  const broken = (pos) => new XmlError(t('Dosya bozuk ya da eksik; içerik okunamadı'), pos);
  let i = 0, nodes = 0;
  while (i < s.length) {
    const top = stack[stack.length - 1];
    let j = s.indexOf('<', i);
    if (j < 0) j = s.length;
    if (j > i) {
      const raw = s.slice(i, j);
      if (stack.length > 1) top.text += unescape(raw, i);
      else if (raw.trim()) throw broken(i);
      i = j;
      if (i >= s.length) break;
    }
    const until = (mark, from) => { const e = s.indexOf(mark, from); if (e < 0) throw broken(s.length); return e; };
    if (s.startsWith('<!--', i)) { i = until('-->', i + 4) + 3; continue; }
    if (s.startsWith('<![CDATA[', i)) { const e = until(']]>', i + 9); if (stack.length < 2) throw broken(i); top.text += s.slice(i + 9, e); i = e + 3; continue; }
    if (s.startsWith('<?', i)) { i = until('?>', i + 2) + 2; continue; }
    if (s[i + 1] === '!') throw new XmlError(t('Belge türü ya da varlık tanımı (DOCTYPE) içeren dosya güvenlik nedeniyle açılmaz'), i);
    const close = s[i + 1] === '/';
    NAME.lastIndex = i + (close ? 2 : 1);
    const nm = NAME.exec(s)?.[0];
    if (!nm) throw broken(i);
    let p = NAME.lastIndex;
    if (close) {
      WS.lastIndex = p; WS.exec(s); p = WS.lastIndex;
      if (s[p] !== '>' || stack.length < 2 || top.full !== nm) throw broken(i);
      stack.pop(); i = p + 1; continue;
    }
    if (++nodes > maxNodes) throw new LimitError(tooMany(maxNodes));
    const node = { tag: nm.slice(nm.indexOf(':') + 1), full: nm, attrs: NO_ATTRS, kids: [], text: '', pos: i };
    for (;;) {
      ATTR.lastIndex = p;
      const a = ATTR.exec(s);
      if (!a) break;
      if (node.attrs === NO_ATTRS) node.attrs = Object.create(null);
      node.attrs[a[1]] = unescape(a[2].slice(1, -1), p); p = ATTR.lastIndex;
    }
    WS.lastIndex = p; WS.exec(s); p = WS.lastIndex;
    const empty = s[p] === '/';
    if (s[empty ? p + 1 : p] !== '>') throw broken(p);
    if (stack.length === 1 && root.kids.length) throw broken(i); // ikinci kök öğe
    top.kids.push(node);
    if (!empty) { if (stack.length > maxDepth) throw new XmlError(t('İç içelik sınırı aşıldı (en çok {max})', { max: maxDepth }), i); stack.push(node); }
    i = p + (empty ? 2 : 1);
  }
  if (stack.length > 1 || !root.kids.length) throw broken(s.length);
  return root.kids[0];
}

const kid = (n, tag) => n.kids.find((k) => k.tag === tag);
const kidText = (n, tag) => { const k = kid(n, tag); return k ? k.text.trim() : ''; };
/** <coordinates> metni → noktalar; okunamayan üçlü ya da ikinci bir liste varsa null. budget.left: dosyada kalan nokta hakkı */
function coords(n, budget) {
  const lists = n.kids.filter((k) => k.tag === 'coordinates'), s = lists[0]?.text;
  if (!s || lists.length > 1) return null;
  const out = [];
  for (const [w] of s.matchAll(/\S+/g)) {
    if (--budget.left < 0) throw new LimitError(tooMany(budget.max));
    const q = w.split(',');
    const v = q.map((x) => (x === '' ? NaN : Number(x)));
    if (v.length === 3 && q[2] === '') v.length = 2; // "x,y," biçimi: yükseklik boş
    if (v.length < 2 || v.length > 3 || !v.every(Number.isFinite)) return null;
    out.push(v);
  }
  return out.length ? out : null;
}
const IGNORED = new Set(['NetworkLink', 'GroundOverlay', 'ScreenOverlay', 'PhotoOverlay', 'Tour']);

/**
 * @param {string | Uint8Array | ArrayBuffer} input
 * @param {{maxBytes?: number, maxDepth?: number, maxNodes?: number, maxPoints?: number, check?: boolean}} o
 */
export function readKml(input, o = {}) {
  try { return readKmlText(input, o); } catch (e) {
    if (e instanceof LimitError) return makeResult().fail('size', e.message);
    throw e;
  }
}
function readKmlText(input, { maxBytes = GEO_LIMITS.maxBytes, maxDepth = GEO_LIMITS.maxDepth, maxNodes = GEO_LIMITS.maxNodes, maxPoints = GEO_LIMITS.maxPoints, check = true } = {}) {
  const out = makeResult(), size = typeof input === 'string' ? input.length : input.byteLength;
  if (size > maxBytes) return out.fail('size', tooBig(size, maxBytes));
  let declared = null;
  if (typeof input !== 'string') {
    const u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
    declared = /^\s*<\?xml[^>]*\bencoding\s*=\s*["']([\w.:-]+)["']/.exec(String.fromCharCode(...u8.subarray(0, 200)).replace(/^\xEF\xBB\xBF/, ''))?.[1] || null;
  }
  const { text, problem } = decodeText(input, declared);
  if (problem) return out.fail('encoding', problem);
  const at = placer(text);
  let root;
  try { root = parseXml(text, maxDepth, maxNodes); } catch (e) {
    if (!(e instanceof XmlError)) throw e;
    return out.fail('syntax', e.message, at(Math.min(e.pos, text.length)));
  }
  if (root.tag !== 'kml' && !['Document', 'Folder', 'Placemark'].includes(root.tag)) return out.fail('format', t('Bu bir {name} dosyası değil', { name: 'KML' }));
  out.res.crs = 'WGS84'; out.res.crsReason = t('KML koordinatları tanım gereği WGS84 boylam / enlemdir');
  const { features } = out.res, ignored = new Map(), budget = { left: maxPoints, max: maxPoints };
  let count = 0;

  const addGeometry = (g, base, place) => {
    const bad = () => out.error('geometry', t('geometri okunamadı ({type}); atlandı', { type: g.tag }), place);
    const add = (type, data) => features.push({ type, ...data, ...base, place });
    switch (g.tag) {
      case 'Point': { const p = coords(g, budget); if (p?.length !== 1) return bad(); add('point', { points: p }); return; }
      case 'LineString': { const p = coords(g, budget); if (!(p?.length > 1)) return bad(); add('line', { lines: [p] }); return; }
      case 'LinearRing': {
        const mark = out.res.problems.length, p = coords(g, budget), r = p && closeRing(p, out, place, features.length);
        if (!p) return bad();
        if (r) add('polygon', { rings: [{ points: r, hole: false, part: 0 }] }); else out.unlink(mark);
        return;
      }
      case 'Polygon': { const mark = out.res.problems.length, rings = polygon(g, 0, place); if (rings) add('polygon', { rings }); else out.unlink(mark); return; }
      case 'MultiGeometry': {
        // Yalnız çokgenlerden oluşan küme tek nesnedir (çoklu çokgen); karışık küme ayrı nesneler verir
        const polys = g.kids.filter((k) => k.tag === 'Polygon');
        if (polys.length > 1) {
          const mark = out.res.problems.length, rings = polys.flatMap((k, part) => polygon(k, part, place) || []);
          if (rings.length) add('polygon', { rings }); else out.unlink(mark);
        } else polys.forEach((k) => addGeometry(k, base, place));
        if (!g.kids.some((k) => GEOM.has(k.tag))) out.info('empty', t('geometrisi yok'), place);
        for (const k of g.kids) if (GEOM.has(k.tag) && k.tag !== 'Polygon') addGeometry(k, base, place);
        return;
      }
      default: bad(); // Model, Track, MultiTrack
    }
  };
  const polygon = (g, part, place) => {
    const rings = [], fi = features.length;
    let outer = 0;
    for (const b of g.kids) {
      const hole = b.tag === 'innerBoundaryIs';
      if (!hole && b.tag !== 'outerBoundaryIs') continue;
      // Çerçevesi (LinearRing) eksik sınır: içindeki koordinatlar delik olarak kaybolmasın
      if (b.kids.length && !b.kids.some((r) => r.tag === 'LinearRing')) out.error('geometry', t('geometri okunamadı ({type}); atlandı', { type: b.tag }), place, fi);
      for (const r of b.kids) if (r.tag === 'LinearRing') {
        const p = coords(r, budget);
        if (!p) { out.error('geometry', t('geometri okunamadı ({type}); atlandı', { type: b.tag }), place, fi); continue; }
        const points = closeRing(p, out, place, fi);
        if (points) { rings.push({ points, hole, part }); if (!hole) outer++; }
      }
    }
    if (outer) return rings;
    out.error('geometry', t('dış sınırı olmayan çokgen atlandı'), place);
    return null;
  };
  const GEOM = new Set(['Point', 'LineString', 'LinearRing', 'Polygon', 'MultiGeometry', 'Model', 'Track', 'MultiTrack']);
  const placemark = (n) => {
    const place = `${objectPlace(++count)} (${at(n.pos)})`, raw = {};
    const desc = kidText(n, 'description');
    if (desc) raw.description = desc;
    const ext = kid(n, 'ExtendedData');
    const unique = uniqueNamer(), values = new Map(), twice = new Set(); // values: ad → görülen değerler
    const put = (k, v) => {
      if (!k) return;
      const had = values.get(k);
      if (had?.has(v)) return;
      if (had) { had.add(v); twice.add(k); } else values.set(k, new Set([v]));
      Object.defineProperty(raw, unique(k), { value: v, enumerable: true, writable: true, configurable: true });
    };
    if (desc) { unique('description'); values.set('description', new Set([desc])); }
    if (ext) for (const k of ext.kids) {
      if (k.tag === 'Data') put(k.attrs.name, kidText(k, 'value'));
      if (k.tag === 'SchemaData') for (const q of k.kids) if (q.tag === 'SimpleData') put(q.attrs.name, q.text.trim());
    }
    if (twice.size) out.warn('duplicate-field', t('aynı adlı alanın farklı değerleri var, ötekiler ek adla okundu: {list}', { list: [...twice].slice(0, 10).join(', ') }), place);
    const base = { props: dict(raw), name: kidText(n, 'name') || null }, geo = n.kids.filter((k) => GEOM.has(k.tag));
    if (!geo.length) out.info('empty', t('geometrisi yok'), place);
    for (const g of geo) addGeometry(g, base, place);
  };
  const walk = (n) => {
    for (const k of n.kids) {
      if (k.tag === 'Placemark') placemark(k);
      else if (IGNORED.has(k.tag)) ignored.set(k.tag, (ignored.get(k.tag) || 0) + 1);
      else if (['Document', 'Folder', 'kml'].includes(k.tag)) walk(k);
    }
  };
  if (root.tag === 'Placemark') placemark(root); else walk(root);
  // NetworkLink başka dosyadaki veriyi gösterir: okunmaması eksik sonuçtur. Resim ve tur nesne değildir, yalnız uyarılır.
  for (const [name, n] of ignored) out[name === 'NetworkLink' ? 'error' : 'warn']('ignored', t('{n} adet {name} okunmadı (bağlantı ve resimler izlenmez)', { n, name }));
  if (check) features.forEach((f, i) => { if (f.rings) checkRings(f.rings, out, f.place, i); });
  checkRange(out, crsOf('WGS84'));
  return out.done();
}

/** KMZ (ZIP içinde KML): kökteki doc.kml, yoksa ilk .kml okunur. ZIP değilse düz KML sayılır. */
export function readKmz(bytes, o = {}) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), max = o.maxBytes ?? GEO_LIMITS.maxBytes;
  if (!(u8[0] === 0x50 && u8[1] === 0x4B)) return readKml(u8, o);
  const out = makeResult();
  if (u8.length > max) return out.fail('size', tooBig(u8.length, max));
  let files;
  try { files = unzipLimited(u8, { what: 'KMZ', keep: (n) => /\.kml$/i.test(n), maxEntries: 5000, maxEntryBytes: max, maxTotalBytes: 2 * max }); }
  // fflate'in kendi hataları sayısal kod taşır ve İngilizcedir
  catch (e) { return out.fail('zip', t('Arşiv açılamadı: {err}', { err: typeof e.code === 'number' ? t('Dosya bozuk ya da eksik; içerik okunamadı') : e.message })); }
  const names = Object.keys(files), pick = names.find((n) => n.toLowerCase() === 'doc.kml') ?? names[0];
  if (!pick) return out.fail('format', t('Arşivde {name} dosyası yok', { name: 'KML' }));
  const res = readKml(files[pick], o);
  if (names.length > 1) { res.complete = false; res.problems.push({ level: 'error', code: 'kmz-more', message: t('Arşivde {n} KML var; yalnız {name} okundu', { n: names.length, name: pick }) }); }
  return res;
}
