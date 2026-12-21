// STEP içe / dışa aktarma (step-io, Dalga 4C): ISO 10303-21 fiziksel dosya denetimi, başlık ve dizgi kodlaması, birim
// eşlemesi, montaj (XCAF) ↔ VSOLID dönüşümü. Saf mantık, DOM yok; OCCT çağrıları yalnız async akışlarda ve çağıranın verdiği
// çalışma zamanı (src/brep/runtime.js) üzerinden yapılır. XCAF işlemleri konakta: src/brep/step-host.js.
// Belge: docs/features/stepio.md
//
// Dayanaklar (metinler ücretlidir; burada yalnız madde atfı ve yapı bilgisi vardır):
//   ISO 10303-21:2016 (ed.3) — §5 karakter kümesi (temel alfabe: U+0020…U+007E), §6.4.3 dizgi kodlaması (\X2\…\X0\,
//     \X4\…\X0\), §8.2 başlık örnekleri FILE_DESCRIPTION / FILE_NAME / FILE_SCHEMA.
//   ISO 10303-203 (CONFIG_CONTROL_DESIGN), ISO 10303-214 (AUTOMOTIVE_DESIGN), ISO 10303-242 (AP242 …_MIM_LF).
//     AP242'nin güncel baskısı ve şema nesne tanıtıcısı ("{ 1 0 10303 442 1 1 4 }" = 1. baskı) **doğrulanmalı**.
//   CAx-IF "Recommended Practices for Assembly Structure" ve "… Model Styling and Organization" (montaj = NAUO + bağlam
//     dönüşümü, renk = STYLED_ITEM / COLOUR_RGB) — OCCT XCAF bunları uygular; burada yeniden yazılmaz.
import { N_ } from '../i18n.js';
import { decodeStepString } from '../ifc/step.js';
import { stepStr } from '../ifc/stepwrite.js';
import { decodeMesh, xfMesh } from '../kernel3d/mesh.js';
import { solidFromShape, loadShape, hasBrep, applyMatrix, xfMatrix } from './entity.js';
import { OCCT_VERSION } from './manifest.js';
import { mulM } from './step-host.js';

export { mulM };

// ---------------------------------------------------------------- şemalar ve birimler

/** Yazılabilen uygulama protokolleri ve FILE_SCHEMA değerleri (OCCT 8.0 yazıcısının ürettiği biçim, boşlukları düzeltilmiş) */
export const STEP_SCHEMAS = Object.freeze({
  AP203: Object.freeze({ key: 'AP203', fileSchema: 'CONFIG_CONTROL_DESIGN', label: 'AP203 (ISO 10303-203)' }),
  AP214: Object.freeze({ key: 'AP214', fileSchema: 'AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }', label: 'AP214 (ISO 10303-214)' }),
  AP242: Object.freeze({ key: 'AP242', fileSchema: 'AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF { 1 0 10303 442 1 1 4 }', label: 'AP242 (ISO 10303-242)' }),
});
/** Varsayılanlar (§6 K-B5'te kalın öneri yok; seçim ve gerekçe docs/features/stepio.md) */
export const STEP_DEFAULTS = Object.freeze({ schema: 'AP214', unit: 'mm', layer: 'STEP' });

/** FILE_SCHEMA adından protokol anahtarı (bilinmiyorsa null) */
export function schemaKeyOf(name) {
  const u = String(name || '').toUpperCase().trim();
  if (u.startsWith('AUTOMOTIVE_DESIGN')) return 'AP214';
  if (u.startsWith('CONFIG_CONTROL_DESIGN') || u.startsWith('AP203_CONFIGURATION_CONTROLLED_3D_DESIGN')) return 'AP203';
  if (u.startsWith('AP242_MANAGED_MODEL_BASED_3D_ENGINEERING')) return 'AP242';
  return null;
}

/** OCCT'nin tanıdığı uzunluk birimleri: 1 birim kaç mm */
export const LENGTH_UNIT_MM = Object.freeze({ mm: 1, cm: 10, m: 1000, km: 1e6, inch: 25.4, ft: 304.8, mi: 1609344, mil: 0.0254, um: 0.001, uin: 0.0000254 });
/** Çizim biriminin mm karşılığına uyan OCCT birim adı (yoksa null) */
export function unitForMm(mm) {
  const x = +mm;
  if (!(x > 0)) return null;
  for (const [k, v] of Object.entries(LENGTH_UNIT_MM)) if (Math.abs(v - x) <= 1e-9 * x) return k;
  return null;
}

// SI önekleri (ISO 10303-41 si_prefix numaralandırması) → çarpan
const SI_PREFIX = { EXA: 1e18, PETA: 1e15, TERA: 1e12, GIGA: 1e9, MEGA: 1e6, KILO: 1e3, HECTO: 1e2, DECA: 1e1, DECI: 1e-1, CENTI: 1e-2, MILLI: 1e-3, MICRO: 1e-6, NANO: 1e-9, PICO: 1e-12, FEMTO: 1e-15, ATTO: 1e-18 };
const CONV_UNITS = { INCH: 25.4, FOOT: 304.8, FEET: 304.8, MIL: 0.0254, MILE: 1609344, YARD: 914.4, MICROINCH: 0.0000254 };

// ---------------------------------------------------------------- hatalar

export const STEP_ERR = Object.freeze({
  NOT_STEP: 'NOT_STEP', TRUNCATED: 'TRUNCATED', IFC: 'IFC', READ_FAILED: 'READ_FAILED', NO_SOLIDS: 'NO_SOLIDS',
  NOTHING: 'NOTHING', CANCELLED: 'CANCELLED', WRITE_FAILED: 'WRITE_FAILED', BAD_SCHEMA: 'BAD_SCHEMA',
});
const MESSAGES = {
  NOT_STEP: N_('Dosya bir STEP dosyası değil (ISO-10303-21 başlığı yok).'),
  TRUNCATED: N_('STEP dosyası eksik ya da bozuk: {detail} bölümü bulunamadı.'),
  IFC: N_('Bu bir IFC dosyası ({schema}). IFC için IFCAL komutunu kullanın.'),
  READ_FAILED: N_('STEP dosyası okunamadı; dosya bozuk ya da desteklenmeyen bir yapı içeriyor ({detail}).'),
  NO_SOLIDS: N_('STEP dosyasında katı bulunamadı (yalnız yüzey ya da tel modeli olabilir).'),
  NOTHING: N_('Dışa aktarılacak katı (VSOLID) yok.'),
  CANCELLED: N_('STEP işlemi iptal edildi; çizim değişmedi.'),
  WRITE_FAILED: N_('STEP dosyası yazılamadı ({detail}).'),
  BAD_SCHEMA: N_('Bilinmeyen STEP şeması: {schema} (AP203, AP214 ya da AP242 olmalı).'),
};

export class StepError extends Error {
  constructor(code, params = {}) {
    super(MESSAGES[code] ? fill(MESSAGES[code], params) : code);
    this.name = 'StepError';
    this.code = code;
    this.params = params;
  }
}
function fill(s, p) { return s.replace(/\{(\w+)\}/g, (m, k) => (p[k] != null ? String(p[k]) : m)); }
/** Hata → arayüz dilinde ileti (tr: i18n t; yoksa Türkçe) */
export function describeStepError(err, tr = null) {
  if (err?.name === 'StepError' && MESSAGES[err.code]) return tr ? tr(MESSAGES[err.code], err.params || {}) : fill(MESSAGES[err.code], err.params || {});
  return null;
}
const throwIfAborted = (signal) => { if (signal?.aborted) throw new StepError(STEP_ERR.CANCELLED); };

// ---------------------------------------------------------------- dosya denetimi

/** Bayt → metin: geçerli UTF-8 ise UTF-8, değilse Latin-1 (Part 21 temel alfabesi 7 bittir; eski dosyalar Latin-1 olabilir) */
export function decodeStepBytes(input) {
  if (typeof input === 'string') return input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
  let s;
  try { s = new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch { s = new TextDecoder('latin1').decode(u8); }
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

const STR_RE = /'((?:[^']|'')*)'/g;
const strings = (s) => [...String(s).matchAll(STR_RE)].map((m) => decodeStepString(m[1]));

/** Yorumları (/* … *\/) dizgilerin dışında boşluğa çevirir (konumlar korunur) */
export function stripComments(text) {
  let out = null;
  for (let i = 0, inStr = false; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (inStr) { if (c === 39) inStr = false; continue; } // '' ikilisi iki kez durum çevirir: sonuç aynı
    if (c === 39) { inStr = true; continue; }
    if (c === 47 && text.charCodeAt(i + 1) === 42) {
      const end = text.indexOf('*/', i + 2);
      const j = end < 0 ? text.length : end + 2;
      out ||= text.split('');
      for (let k = i; k < j; k++) if (out[k] !== '\n') out[k] = ' ';
      i = j - 1;
    }
  }
  return out ? out.join('') : text;
}

/** Uzunluk birimi (DATA bölümündeki LENGTH_UNIT örneğinden): {name, mm} | null */
export function detectLengthUnit(data) {
  const re = /=\s*\(([^;]*?LENGTH_UNIT\s*\(\s*\)[^;]*)\)\s*;/g;
  for (const m of data.matchAll(re)) {
    const body = m[1];
    const si = /SI_UNIT\s*\(\s*(\.(\w+)\.|\$)\s*,\s*\.METRE\.\s*\)/i.exec(body);
    if (si) {
      const p = si[2] ? String(si[2]).toUpperCase() : null;
      const f = p ? SI_PREFIX[p] : 1;
      if (f) { const mm = 1000 * f; return { name: unitForMm(mm) || `${p || ''}METRE`.toLowerCase(), mm }; }
    }
    const cb = /CONVERSION_BASED_UNIT\s*\(\s*'((?:[^']|'')*)'/i.exec(body);
    if (cb) { const n = decodeStepString(cb[1]).toUpperCase(); const mm = CONV_UNITS[n]; if (mm) return { name: unitForMm(mm) || n.toLowerCase(), mm }; return { name: n.toLowerCase(), mm: null }; }
  }
  return null;
}

/**
 * Part 21 yapısal denetimi (OCCT'den önce; Türkçe hata için). Atmaz değil: geçersizse StepError atar.
 * @returns {{schemas: string[], schemaKey: string|null, fileName: string, unit: {name, mm}|null, entities: number,
 *   products: string[], bytes: number}}
 */
export function inspectStep(text) {
  const raw = String(text || '');
  const s = stripComments(raw).replace(/^\s+/, '');
  if (!/^ISO-10303-21\s*;/.test(s)) throw new StepError(STEP_ERR.NOT_STEP);
  const hs = s.search(/\bHEADER\s*;/);
  if (hs < 0) throw new StepError(STEP_ERR.TRUNCATED, { detail: 'HEADER' });
  const he = s.slice(hs).search(/\bENDSEC\s*;/);
  if (he < 0) throw new StepError(STEP_ERR.TRUNCATED, { detail: 'ENDSEC' });
  const header = s.slice(hs, hs + he);
  const fsm = /FILE_SCHEMA\s*\(\s*\(([\s\S]*?)\)\s*\)\s*;/.exec(header);
  const schemas = fsm ? strings(fsm[1]).map((x) => x.replace(/\s+/g, ' ').trim()) : [];
  if (schemas.some((x) => /^IFC/i.test(x))) throw new StepError(STEP_ERR.IFC, { schema: schemas[0] });
  const ds = s.search(/\bDATA\b\s*(\([^;]*\))?\s*;/);
  if (ds < 0) throw new StepError(STEP_ERR.TRUNCATED, { detail: 'DATA' });
  if (!/END-ISO-10303-21\s*;\s*$/.test(s)) throw new StepError(STEP_ERR.TRUNCATED, { detail: 'END-ISO-10303-21' });
  const data = s.slice(ds);
  const fnm = /FILE_NAME\s*\(\s*'((?:[^']|'')*)'/.exec(header);
  const products = [];
  for (const m of data.matchAll(/[=(\s]PRODUCT\s*\(\s*'((?:[^']|'')*)'/g)) { products.push(decodeStepString(m[1])); if (products.length >= 200) break; }
  return {
    schemas,
    schemaKey: schemas.map(schemaKeyOf).find(Boolean) || null,
    fileName: fnm ? decodeStepString(fnm[1]) : '',
    unit: detectLengthUnit(data),
    entities: (data.match(/(^|[;\s])#\d+\s*=/g) || []).length,
    products,
    bytes: raw.length,
  };
}

// ---------------------------------------------------------------- yazım: dizgi kodlaması ve başlık

const hex = (n, w) => n.toString(16).toUpperCase().padStart(w, '0');
/**
 * Dizgi değişmezlerindeki ASCII dışı karakterleri ISO 10303-21:2016 §6.4.3 kodlamasına çevirir: BMP → \X2\hhhh…\X0\,
 * diğerleri → \X4\hhhhhhhh…\X0\ (ardışık karakterler tek blokta). Dizgi dışındaki metin ve var olan kaçışlar değişmez.
 * OCCT 8.0 yazıcısı adları ham UTF-8 yazar; temel alfabe dışı bayt Part 21'de geçersizdir.
 */
export function encodeNonAscii(text) {
  let out = '', last = 0, inStr = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (!inStr) { if (c === 39) inStr = true; continue; }
    if (c === 39) { inStr = false; continue; } // '' kaçışı: kapanıp hemen açılır
    if (c < 128) continue;
    out += text.slice(last, i);
    let j = i, x2 = '', x4 = '';
    const flush2 = () => { if (x2) { out += `\\X2\\${x2}\\X0\\`; x2 = ''; } };
    const flush4 = () => { if (x4) { out += `\\X4\\${x4}\\X0\\`; x4 = ''; } };
    while (j < text.length) {
      const cp = text.codePointAt(j);
      if (cp < 128) break;
      if (cp > 0xffff) { flush2(); x4 += hex(cp, 8); j += 2; } else { flush4(); x2 += hex(cp, 4); j += 1; }
    }
    flush2(); flush4();
    last = j;
    i = j - 1;
  }
  return last ? out + text.slice(last) : text;
}

/** Yerel saat damgası değil: UTC, ISO 8601 "YYYY-MM-DDThh:mm:ss" (ISO 10303-21 §8.2.2 time_stamp) */
export function stepTimestamp(now = new Date()) { return new Date(now).toISOString().slice(0, 19); }

/**
 * Başlığı VoltCAD başlığıyla değiştirir (ISO 10303-21 §8.2). KVKK: yazar ve kuruluş alanları boş bırakılır (OCCT 'Author' /
 * 'Open CASCADE' yazar); kişisel veri dosyaya gömülmez.
 * @param {string} text  OCCT çıktısı
 * @param {{schema: string, name?: string, now?: Date, system?: string, description?: string}} o
 */
export function rewriteHeader(text, { schema = STEP_DEFAULTS.schema, name = '', now = new Date(), system = 'VoltCAD', description = 'VoltCAD STEP' } = {}) {
  const sc = STEP_SCHEMAS[schema];
  if (!sc) throw new StepError(STEP_ERR.BAD_SCHEMA, { schema });
  const hs = text.search(/\bHEADER\s*;/);
  const he = hs < 0 ? -1 : text.indexOf('ENDSEC;', hs);
  if (hs < 0 || he < 0) throw new StepError(STEP_ERR.WRITE_FAILED, { detail: 'HEADER' });
  const head = [
    'HEADER;',
    `FILE_DESCRIPTION((${stepStr(description)}),'2;1');`,
    `FILE_NAME(${stepStr(name)},'${stepTimestamp(now)}',(''),(''),${stepStr(`${system} (Open CASCADE Technology, occt-wasm ${OCCT_VERSION})`)},${stepStr(system)},'');`,
    `FILE_SCHEMA(('${sc.fileSchema}'));`,
    '',
  ].join('\n');
  return text.slice(0, hs) + head + text.slice(he);
}

// ---------------------------------------------------------------- renk ve matris yardımcıları

/** sRGB 0…1 üçlüsü → 0xRRGGBB (1/255 çözünürlük; STEP COLOUR_RGB 0…1 gerçek sayı yazar) */
export function rgbIntFrom01(c) {
  if (!Array.isArray(c) || c.length < 3) return null;
  const b = (v) => Math.max(0, Math.min(255, Math.round(+v * 255)));
  return (b(c[0]) << 16) | (b(c[1]) << 8) | b(c[2]);
}
/** 0xRRGGBB ya da '#rrggbb' → sRGB 0…1 üçlüsü */
export function rgb01FromColor(v) {
  let n = null;
  if (typeof v === 'number' && Number.isFinite(v) && v >= 0) n = v & 0xffffff;
  else if (typeof v === 'string' && /^#?[0-9a-f]{6}$/i.test(v)) n = parseInt(v.replace('#', ''), 16);
  if (n == null) return null;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export const IDENT34 = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
/** Katı (döndürme + öteleme; ölçek/ayna/kayma yok) mi */
export function isRigid(M, tol = 1e-9) {
  if (!Array.isArray(M) || M.length !== 12 || !M.every(Number.isFinite)) return false;
  const r = [[M[0], M[1], M[2]], [M[4], M[5], M[6]], [M[8], M[9], M[10]]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (Math.abs(dot(r[i], r[j]) - (i === j ? 1 : 0)) > tol) return false;
  const det = r[0][0] * (r[1][1] * r[2][2] - r[1][2] * r[2][1]) - r[0][1] * (r[1][0] * r[2][2] - r[1][2] * r[2][0]) + r[0][2] * (r[1][0] * r[2][1] - r[1][1] * r[2][0]);
  return Math.abs(det - 1) <= tol;
}
/** Katı matrisin tersi: [Rᵀ | −Rᵀt] */
export function invertRigid(M) {
  const R = [M[0], M[1], M[2], M[4], M[5], M[6], M[8], M[9], M[10]];
  const t = [M[3], M[7], M[11]];
  const Rt = [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]];
  return [
    Rt[0], Rt[1], Rt[2], -(Rt[0] * t[0] + Rt[1] * t[1] + Rt[2] * t[2]),
    Rt[3], Rt[4], Rt[5], -(Rt[3] * t[0] + Rt[4] * t[1] + Rt[5] * t[2]),
    Rt[6], Rt[7], Rt[8], -(Rt[6] * t[0] + Rt[7] * t[1] + Rt[8] * t[2]),
  ];
}
/** Öteleme bileşenlerini f ile ölçekler (birim değişimi; döndürme değişmez) */
export const scaleTranslation = (M, f) => [M[0], M[1], M[2], M[3] * f, M[4], M[5], M[6], M[7] * f, M[8], M[9], M[10], M[11] * f];
/** Tüm matrisi f ile ölçekler (S(f)·M: geometri + öteleme) */
export const scaleAll = (M, f) => M.map((v) => v * f);
const isIdent = (M) => M.every((v, i) => Math.abs(v - IDENT34[i]) <= 1e-15);
/** JSON'da saklamak için 15 anlamlı hane (Float64 gidiş-dönüşünü bozmayan) */
const roundM = (M) => M.map((v) => (Math.abs(v) < 1e-15 ? 0 : +(+v).toPrecision(15)));

/** Bayt dizisinin 64 bit özeti (iki FNV-1a 32; kriptografik değil — yalnız aynı prototipi tanımak için) */
export function bytesKey(u8) {
  let h1 = 0x811c9dc5, h2 = 0x9747b28c;
  for (let i = 0; i < u8.length; i++) { const c = u8[i]; h1 = Math.imul(h1 ^ c, 0x01000193); h2 = Math.imul(h2 ^ c, 0x01000193) ^ (h2 >>> 15); }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0') + ':' + u8.length.toString(36);
}

/**
 * İçe aktarmadan gelen yerleşim bilgisi hâlâ geçerli mi: B-rep geçerli ve oluşturulduğu andaki ağ anahtarı (`_step.mk`)
 * değişmemiş olmalı (katı sonradan boolean / modelleme ile değiştiyse `loc` artık o geometriyi tanımlamaz).
 */
export function stepPlacement(e) {
  const st = e?._step;
  if (!st || !hasBrep(e) || !st.mk || st.mk !== e.brepInfo?.mk || !isRigid(st.loc)) return null;
  return { loc: st.loc, pk: typeof st.pk === 'string' ? st.pk : null };
}

// ---------------------------------------------------------------- ağ → ikili STL (B-rep'siz katıların dışa aktarımı)

/** kernel3d ağı → ikili STL baytları (80 bayt başlık + üçgen sayısı + 50 bayt/üçgen; normaller OCCT'de yeniden hesaplanır) */
export function meshToBinaryStl(m) {
  const P = m.pos, T = m.tri, n = T.length / 3;
  const buf = new ArrayBuffer(84 + n * 50);
  const dv = new DataView(buf);
  const head = 'VoltCAD STL (step-io)';
  for (let i = 0; i < head.length; i++) dv.setUint8(i, head.charCodeAt(i));
  dv.setUint32(80, n, true);
  for (let k = 0, o = 84; k < n; k++, o += 50) {
    for (let v = 0; v < 3; v++) {
      const ix = T[k * 3 + v] * 3;
      dv.setFloat32(o + 12 + v * 12, P[ix], true); dv.setFloat32(o + 16 + v * 12, P[ix + 1], true); dv.setFloat32(o + 20 + v * 12, P[ix + 2], true);
    }
  }
  return new Uint8Array(buf);
}

// ---------------------------------------------------------------- içe aktarma akışı

/**
 * STEP → B-rep'li VSOLID listesi (çizime YAZMAZ; çağıran tek geri alma adımında ekler, iptalde hiçbir şey değişmez).
 * OCCT okuyucusu boyları mm'ye çevirir; çizim birimine 1/mmPerUnit ile geçilir (mm STEP → m çizim: ×0,001).
 * @param {object} rt  çalışma zamanı (src/brep/runtime.js; hazır olmalı — ağ isteği yapılmaz, rt.ensure çağırılmaz)
 * @param {string|Uint8Array|ArrayBuffer} input
 * @param {{mmPerUnit?: number, layer?: string, signal?: AbortSignal, onProgress?: (done:number,total:number)=>void,
 *   fileName?: string, segments?: number, info?: object}} o
 * @returns {Promise<{entities: object[], info: object, stats: object}>}
 */
export async function importStep(rt, input, { mmPerUnit = 1, layer = STEP_DEFAULTS.layer, signal = null, onProgress = null, fileName = '', segments, info = null } = {}) {
  const text = decodeStepBytes(input);
  info ||= inspectStep(text);
  throwIfAborted(signal);
  let rd;
  try { rd = await rt.run('stepRead', { text }); } catch (err) {
    if (err?.name === 'StepError') throw err;
    throw new StepError(STEP_ERR.READ_FAILED, { detail: err?.occtCode || err?.code || err?.message || 'OCCT' });
  }
  throwIfAborted(signal);
  const f = 1 / (+mmPerUnit > 0 ? +mmPerUnit : 1);
  const total = rd.instances.reduce((n, it) => n + (rd.protos[it.proto]?.brep.length || 0), 0);
  const stats = { instances: rd.instances.length, solids: total, protos: rd.protos.length, nonSolidFaces: rd.protos.reduce((n, p) => n + (p.nonSolid || 0), 0), subShapeColors: rd.subShapeColors || 0, roots: rd.roots };
  if (!total) throw new StepError(STEP_ERR.NO_SOLIDS);
  const entities = [];
  let done = 0;
  for (const it of rd.instances) {
    const proto = rd.protos[it.proto];
    const loc = scaleTranslation(it.matrix, f); // çizim biriminde, katı (rigid)
    const M = scaleAll(it.matrix, f); // mm geometri → çizim birimi + yerleşim
    const color = rgbIntFrom01(it.color);
    for (let j = 0; j < proto.brep.length; j++) {
      throwIfAborted(signal);
      const name = (it.name || proto.name || '') + (proto.brep.length > 1 ? ` #${j + 1}` : '');
      const bytes = proto.brep[j] instanceof Uint8Array ? proto.brep[j] : new Uint8Array(proto.brep[j]);
      const pk = `${(proto.keys ||= [])[j] ||= bytesKey(bytes)}@${f}`;
      const props = { layer, ...(color != null ? { colorIndex: 257, color } : {}), _step: { name, path: it.path.filter(Boolean), loc: roundM(loc), pk, ...(fileName ? { file: fileName } : {}) } };
      // her katı kendi kapsamında: tutamaçlar hemen bırakılır (büyük montajlarda bellek sabit kalır)
      const e = await rt.withScope(async (s) => {
        let h = await s.call('fromBREPBinary', proto.brep[j]);
        if (!isIdent(M)) h = await applyMatrix(s, h, M);
        return solidFromShape(s, h, props, { op: 'stepin', params: { file: fileName || info.fileName || '' } }, segments ? { segments } : {});
      });
      e._step.mk = e.brepInfo.mk; // yerleşimin geçerlilik işareti (stepPlacement)
      entities.push(e);
      onProgress?.(++done, total);
    }
  }
  throwIfAborted(signal);
  return { entities, info, stats };
}

// ---------------------------------------------------------------- dışa aktarma akışı

/**
 * VSOLID'ler → STEP metni (montaj: kök + her katı bir bileşen; ad, renk ve yerleşim korunur).
 * - B-rep'li katı: kesin geometri. İçe aktarmadan gelen katının `_step.loc` yerleşimi (ve sonraki TAŞI/DÖNDÜR) bileşen
 *   dönüşümü olarak yazılır, prototip geometrisi aynı kalır (aynı B-rep + aynı loc → tek prototip, çok örnek).
 * - B-rep'siz (ağ) katı: üçgen yüzlerden dikilmiş faset katı (includeMesh; kesin değildir, sayısı stats.mesh'te).
 * @param {object} rt
 * @param {object[]} ents
 * @param {{mmPerUnit?: number, schema?: string, unit?: string, name?: string, rootName?: string, now?: Date,
 *   colorOf?: (e)=>number|string|null, nameOf?: (e, i)=>string, includeMesh?: boolean, signal?: AbortSignal,
 *   onProgress?: Function}} o
 * @returns {Promise<{text: string, stats: {solids, brep, mesh, skipped, protos, instances}}>}
 */
export async function exportStep(rt, ents, {
  mmPerUnit = 1, schema = STEP_DEFAULTS.schema, unit = STEP_DEFAULTS.unit, name = '', rootName = '', now = new Date(),
  colorOf = null, nameOf = null, includeMesh = true, signal = null, onProgress = null,
} = {}) {
  if (!STEP_SCHEMAS[schema]) throw new StepError(STEP_ERR.BAD_SCHEMA, { schema });
  if (!LENGTH_UNIT_MM[unit]) throw new StepError(STEP_ERR.WRITE_FAILED, { detail: `unit ${unit}` });
  const solids = (ents || []).filter((e) => e?.type === 'VSOLID' && typeof e.mesh === 'string');
  if (!solids.length) throw new StepError(STEP_ERR.NOTHING);
  const docUnit0 = unitForMm(mmPerUnit);
  const g = docUnit0 ? 1 : (+mmPerUnit > 0 ? +mmPerUnit : 1); // çizim birimi OCCT'de yoksa geometri mm'ye ölçeklenir
  const docUnit = docUnit0 || 'mm';
  const stats = { solids: solids.length, brep: 0, mesh: 0, skipped: 0, protos: 0, instances: 0 };
  const protos = [], instances = [], byKey = new Map();
  const cleanName = (s) => String(s || '').replace(/\\/g, '/').replace(/[\u0000-\u001f]/g, ' ').trim();
  for (let i = 0; i < solids.length; i++) {
    throwIfAborted(signal);
    const e = solids[i];
    const nm = cleanName(e._step?.name || nameOf?.(e, i) || '');
    const color = rgb01FromColor(colorOf ? colorOf(e) : e.colorIndex > 256 ? e.color : null);
    let M = null, key = null, loc = null;
    const brepOk = hasBrep(e);
    const pl = stepPlacement(e);
    if (pl) {
      const X = xfMatrix(e._xf);
      const Le = X ? mulM(X, pl.loc) : pl.loc.slice();
      if (isRigid(Le, 1e-7)) { M = Le; loc = pl.loc; key = pl.pk ? `pk:${pl.pk}` : `${e.brep}|${loc.join(',')}`; }
    }
    try {
      if (key && byKey.has(key)) {
        instances.push({ proto: byKey.get(key), name: nm, color, matrix: g === 1 ? M : scaleTranslation(M, g) });
      } else {
        const bytes = await rt.withScope(async (s) => {
          let h;
          if (key) { h = await loadShape(s, e, { world: false }); h = await s.call('transform', h, invertRigid(loc)); }
          else if (brepOk) h = await loadShape(s, e);
          else if (includeMesh) {
            const m = xfMesh(decodeMesh(e.mesh), e._xf || null, 0);
            const sh = await s.call('importStl', meshToBinaryStl(m));
            const faces = await s.call('getSubShapes', sh, 'face');
            let big = 1;
            for (let k = 0; k < m.pos.length; k++) big = Math.max(big, Math.abs(m.pos[k]));
            h = await s.call('sewAndSolidify', faces, 1e-7 * big);
          } else return null;
          if (g !== 1) h = await s.call('transform', h, scaleAll([...IDENT34], g));
          return s.call('toBREPBinary', h);
        });
        if (!bytes) { stats.skipped++; continue; }
        const idx = protos.length;
        protos.push({ brep: [bytes], name: nm, color });
        if (key) byKey.set(key, idx);
        instances.push({ proto: idx, name: nm, color, matrix: M ? (g === 1 ? M : scaleTranslation(M, g)) : [...IDENT34] });
      }
      if (brepOk) stats.brep++; else stats.mesh++;
    } catch (err) {
      if (err?.name === 'StepError') throw err;
      stats.skipped++;
    }
    onProgress?.(i + 1, solids.length);
  }
  throwIfAborted(signal);
  if (!instances.length) throw new StepError(STEP_ERR.NOTHING);
  stats.protos = protos.length; stats.instances = instances.length;
  let text;
  try {
    text = await rt.run('stepWrite', { protos, instances, rootName: cleanName(rootName || name || 'VoltCAD'), docUnit, unit, schema });
  } catch (err) { throw new StepError(STEP_ERR.WRITE_FAILED, { detail: err?.occtCode || err?.message || 'OCCT' }); }
  text = rewriteHeader(encodeNonAscii(text), { schema, name, now });
  return { text, stats };
}
