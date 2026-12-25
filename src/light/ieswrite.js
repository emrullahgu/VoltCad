// ANSI/IES LM-63-2019 yazıcı (DOM'suz): ayrıştırılmış tip C fotometri (EULUMDAT, IES; tip B dosyalar okumada C'ye
// çevrilir — src/light/phfile.js) → LM-63-2019 metni. Dalga 4B, iş birimi render-photolights. Belge: docs/features/photolights.md
//
// Amaç: EULUMDAT dağılımlarını IES bekleyen render motorlarına (Blender Cycles "IES Texture", three.js IESLoader) vermek.
// Yazılan şiddetler, okunan dosyadaki mutlak şiddetlerin aynısıdır (cd; EULUMDAT'ta cd/klm · Φ₁/1000 · çevirme katsayısı).
//
// Dosya düzeni (LM-63-2019, metin dosyası):
//   1. satır             IES:LM-63-2019
//   anahtar sözcükler    [TEST] [TESTLAB] [ISSUEDATE] [MANUFAC] zorunlu; [LUMCAT] [LUMINAIRE] [LAMP] [OTHER] isteğe bağlı;
//                        kullanıcı tanımlı anahtarlar "_" ile başlar; uzun değer [MORE] satırlarıyla sürer
//   TILT=NONE | TILT=INCLUDE (+ geometri, çift sayısı, açılar, çarpanlar)
//   <lamba adedi> <lamba başına lm | −1 mutlak> <çarpan> <düşey açı sayısı> <yatay açı sayısı> <fotometri tipi 1=C>
//     <birim 1=ft 2=m> <en> <boy> <yükseklik>               (ışık yayan açıklığın boyutları; negatif = yuvarlak biçim)
//   <balast faktörü> <dosya üretim türü> <giriş gücü W>
//   düşey açılar; yatay açılar; her yatay açı için düşey açı sırasıyla cd değerleri (her küme yeni satırda başlar)
//
// Yatay açı aralığı simetriyi bildirir (LM-63 tip C): tek açı 0 → dönel; 0…90 → çeyrek; 0…180 → C0–C180 düzlemine göre;
// 90…270 → C90–C270 düzlemine göre; 0…360 → simetri yok (360 düzlemi 0 düzleminin kopyasıdır).
//
// DOĞRULANMALI (LM-63-2019 metni elde yok, değerler yaygın uygulamadan): dosya üretim türü kodu 1.00001 ("tanımsız"),
// satır uzunluğu sınırı (burada güvenli taraf: 132 karakter), [ISSUEDATE] biçimi (burada ISO 8601 YYYY-AA-GG),
// satır sonu CR LF ve karakter kümesi (burada ASCII'ye indirgenir).
import { intensityC, lampSets, lampSetScale, lampSetWarnings } from './illum.js';
import { parsePhotometryEx } from './phfile.js';
import { t } from '../i18n.js';

export const LM63_2019_HEADER = 'IES:LM-63-2019';
/** Dosya üretim türü "tanımsız" (LM-63-2019; kod değeri doğrulanmalı) */
export const FILE_GEN_UNDEFINED = '1.00001';
/** Zorunlu anahtar sözcükler (LM-63-2019) */
export const REQUIRED_KEYWORDS = Object.freeze(['TEST', 'TESTLAB', 'ISSUEDATE', 'MANUFAC']);
/** Güvenli satır uzunluğu (LM-63-2002'nin 132 karakter sınırı; 2019 sınırı daha geniştir — doğrulanmalı) */
export const MAX_LINE = 132;

const TR_ASCII = { ç: 'c', Ç: 'C', ğ: 'g', Ğ: 'G', ı: 'i', İ: 'I', ö: 'o', Ö: 'O', ş: 's', Ş: 'S', ü: 'u', Ü: 'U' };

/** Metni tek satırlık ASCII anahtar değerine indirger (Türkçe harfler eşlenir, aksanlar atılır, kalan ASCII dışı → ?) */
export function asciiValue(s) {
  return String(s ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[çÇğĞıİöÖşŞüÜ]/g, (c) => TR_ASCII[c])
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e]/g, '?')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Sayıyı üstel gösterimsiz, en çok `sig` anlamlı haneyle yazar (sondaki sıfırlar atılır).
 * Gidiş-dönüşte bağıl hata ≤ 0,5·10^(1−sig).
 */
export function fmtNum(v, sig = 10) {
  if (!Number.isFinite(v)) throw new Error(t('IES yazıcı: sayı geçersiz ({v})', { v: String(v) }));
  if (v === 0 || Object.is(v, -0)) return '0';
  const mag = Math.floor(Math.log10(Math.abs(v)));
  const dec = Math.max(0, Math.min(15, sig - 1 - mag));
  let s = v.toFixed(dec);
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s === '-0' ? '0' : s;
}

/** Belirteçleri boşlukla birleştirip satır uzunluğu sınırında böler */
export function wrapTokens(tokens, maxLine = MAX_LINE) {
  const out = [];
  let line = '';
  for (const tk of tokens) {
    if (!line) line = tk;
    else if (line.length + 1 + tk.length <= maxLine) line += ' ' + tk;
    else { out.push(line); line = tk; }
  }
  if (line) out.push(line);
  return out;
}

/** Anahtar satırı; değer sınırı aşarsa [MORE] satırlarına bölünür */
function keywordLines(key, value, maxLine) {
  const head = `[${key}] `;
  const words = asciiValue(value).split(' ').filter(Boolean);
  if (!words.length) return [`[${key}]`];
  const lines = [];
  let cur = head, prefix = head;
  for (const w of words) {
    if (cur.length > prefix.length && cur.length + 1 + w.length > maxLine) { lines.push(cur); prefix = '[MORE] '; cur = prefix; }
    cur += (cur.length > prefix.length ? ' ' : '') + w;
  }
  lines.push(cur);
  return lines;
}

/** Simetriye göre IES yatay açı listesi (tip C, derece) */
export function iesHorizontalAngles(ph) {
  const pa = (ph.planes || []).map((p) => p.a);
  const uniq = (arr) => [...new Set(arr.map((a) => +a.toFixed(9)))].sort((a, b) => a - b);
  switch (ph.sym) {
    case 'rot': return [0];
    case 'quad': return uniq([0, 90, ...pa.filter((a) => a >= 0 && a <= 90)]);
    case 'c0': return uniq([0, 180, ...pa.filter((a) => a >= 0 && a <= 180)]);
    // C90–C270 düzlemine göre simetri: ölçülen düzlemler [−90, 90] bölgesinde tutulur; IES aralığı 90…270, H = 180 − a
    case 'c90': return uniq([90, 270, ...pa.map((a) => 180 - a).filter((h) => h >= 90 && h <= 270)]);
    case 'none': return uniq([0, 360, ...pa.filter((a) => a >= 0 && a < 360)]);
    default: throw new Error(t('IES yazıcı: bilinmeyen simetri türü "{sym}"', { sym: String(ph.sym) }));
  }
}

const isoDate = (d) => {
  const x = d instanceof Date ? d : new Date();
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};

/**
 * Tip C fotometriden LM-63-2019 metni üretir.
 * @param {object} ph src/photometry.js parseLdt / parseIes ya da src/light/phfile.js parsePhotometryEx çıktısı
 * @param {object} [o]
 * @param {number|'sum'} [o.lampSet=0] EULUMDAT lamba seti: şiddetler Φ_set/Φ₁ ile ölçeklenir, lamba akısı o setinki olur
 * @param {number} [o.scale=1] ek şiddet çarpanı (ör. kısma, bakım); yazılan cd değerlerine uygulanır, akıya uygulanmaz
 * @param {Record<string, string>} [o.keywords] anahtar sözcük üzerine yazma / ekleme (anahtar büyük harfe çevrilir)
 * @param {Date|string} [o.date] [ISSUEDATE] (yoksa dosyadaki tarih, o da yoksa bugün)
 * @param {string} [o.fileGenType] dosya üretim türü (varsayılan 1.00001 tanımsız)
 * @param {{width:number, length:number, height?:number}} [o.opening] ışık yayan açıklık [m] (LM-63: en C90–C270, boy C0–C180;
 *   negatif en ve boy = yuvarlak); yoksa dosyadan
 * @param {boolean} [o.tilt=true] okunan TILT tablosunu TILT=INCLUDE olarak yaz
 * @param {number} [o.maxLine=132] @param {string} [o.eol='\r\n'] @param {number} [o.sig=10] anlamlı hane
 * @returns {{text: string, warnings: string[], hAngles: number[], vAngles: number[]}}
 */
export function writeIes(ph, o = {}) {
  if (!ph || !Array.isArray(ph.planes) || !ph.planes.length || !Array.isArray(ph.gAngles) || ph.gAngles.length < 2) throw new Error(t('IES yazıcı: fotometri verisi yok ya da eksik'));
  const maxLine = Math.max(40, Math.round(+o.maxLine || MAX_LINE));
  const eol = o.eol ?? '\r\n';
  const sig = Math.max(7, Math.min(15, Math.round(+o.sig || 10)));
  const fmt = (v) => fmtNum(v, sig);
  const warnings = [];
  const info = ph.info || {};

  // düşey açılar (LM-63 tip C: ilk açı 0 ya da 90, son açı 90 ya da 180)
  const vAngles = ph.gAngles.slice();
  const g0 = vAngles[0], gL = vAngles[vAngles.length - 1];
  if (!(Math.abs(g0) < 1e-9 || Math.abs(g0 - 90) < 1e-9) || !(Math.abs(gL - 90) < 1e-9 || Math.abs(gL - 180) < 1e-9))
    throw new Error(t('IES yazıcı: düşey açılar 0 ya da 90°\'de başlayıp 90 ya da 180°\'de bitmeli (dosyada {g0}…{gL}°)', { g0, gL }));
  const hAngles = iesHorizontalAngles(ph);

  // lamba seti, akı, ölçek
  const sets = lampSets(ph);
  const sel = o.lampSet === 'sum' ? 'sum' : Math.max(0, Math.min(sets.length - 1, Math.round(+o.lampSet || 0)));
  const kSet = lampSetScale(ph, sel);
  const scale = Number.isFinite(+o.scale) && +o.scale >= 0 ? +o.scale : 1;
  if (o.scale != null && !(Number.isFinite(+o.scale) && +o.scale >= 0)) warnings.push(t('IES yazıcı: geçersiz ölçek yok sayıldı ({v})', { v: String(o.scale) }));
  const k = kSet * scale;
  let nLamps = 1, lmPerLamp = -1;
  if (!ph.absolute) {
    const chosen = sel === 'sum' ? sets : [sets[sel]];
    const count = chosen.reduce((s, x) => s + (Math.round(+x.count) > 0 ? Math.round(+x.count) : 1), 0);
    const flux = chosen.reduce((s, x) => s + (+x.flux > 0 ? +x.flux : 0), 0);
    if (flux > 0) { nLamps = count; lmPerLamp = flux / count; } else warnings.push(t('IES yazıcı: lamba akısı yok; mutlak fotometri (−1) yazıldı'));
  }
  const watts = sel === 'sum' ? sets.reduce((s, x) => s + (+x.watt > 0 ? +x.watt : 0), 0) : (+sets[sel]?.watt > 0 ? +sets[sel].watt : +info.watt > 0 ? +info.watt : 0);

  // ışık yayan açıklık (m)
  let utype = 2, width = 0, length = 0, height = 0;
  if (o.opening && typeof o.opening === 'object') {
    width = +o.opening.width || 0; length = +o.opening.length || 0; height = +o.opening.height || 0;
  } else if (ph.format === 'IES' && info.dims) {
    utype = info.utype === 1 ? 1 : 2;
    width = +info.dims.width || 0; length = +info.dims.length || 0; height = +info.dims.height || 0;
  } else if (ph.format === 'EULUMDAT' && (info.emitL > 0)) {
    // EULUMDAT satır 16–17: ışık yayan alanın boyu (çap) ve eni (mm; en 0 → yuvarlak). EULUMDAT boyu C90–C270
    // doğrultusundadır; LM-63'te bu doğrultunun ölçüsü "genişlik"tir (src/light/phfile.js emitDims ile aynı kural).
    if (info.emitW > 0) { width = info.emitL / 1000; length = info.emitW / 1000; } else { width = length = -info.emitL / 1000; }
  } else if (ph.format === 'EULUMDAT') warnings.push(t('IES yazıcı: ışık yayan alan boyutu yok; açıklık 0 (nokta kaynak) yazıldı'));

  // anahtar sözcükler
  const fileDate = /(\d{4}-\d{2}-\d{2})/.exec(String(info.date || ''))?.[1];
  const date = o.date instanceof Date ? isoDate(o.date) : o.date ? String(o.date) : fileDate || isoDate();
  const src = ph.format === 'EULUMDAT' ? 'EULUMDAT' : ph.info?.converted === 'B→C' ? 'IES type B' : 'IES';
  const kw = new Map();
  const put = (key, val) => { const kk = String(key).trim().toUpperCase().replace(/[^A-Z0-9_]/g, ''); if (kk) kw.set(kk, val == null ? '' : String(val)); };
  const orig = info.keywords || {};
  put('TEST', orig.TEST || info.reportNo || info.lumNo || 'N/A');
  put('TESTLAB', orig.TESTLAB || info.company || 'N/A');
  put('ISSUEDATE', date);
  put('MANUFAC', orig.MANUFAC || info.company || 'N/A');
  if (orig.LUMCAT || info.lumNo) put('LUMCAT', orig.LUMCAT || info.lumNo);
  if (orig.LUMINAIRE || info.lumName) put('LUMINAIRE', orig.LUMINAIRE || info.lumName);
  const lampType = sel === 'sum' ? sets.map((x) => x.type).filter(Boolean).join(' + ') : sets[sel]?.type;
  if (orig.LAMP || lampType) put('LAMP', orig.LAMP || lampType);
  for (const [key, val] of Object.entries(orig)) if (!kw.has(key) && /^[A-Z0-9_]+$/.test(key) && key !== 'MORE') put(key, val);
  put('_VOLTCAD_SOURCE', `${src}${ph.fileName ? ' ' + ph.fileName : ''}${kSet !== 1 || sel !== 0 ? ` lampset ${sel === 'sum' ? 'sum' : sel + 1}` : ''}${scale !== 1 ? ` scale ${fmt(scale)}` : ''}`);
  for (const [key, val] of Object.entries(o.keywords || {})) put(key, val);
  for (const r of REQUIRED_KEYWORDS) if (!asciiValue(kw.get(r))) { kw.set(r, 'N/A'); warnings.push(t('IES yazıcı: zorunlu [{key}] anahtarı boştu; N/A yazıldı', { key: r })); }

  const lines = [LM63_2019_HEADER];
  const order = [...REQUIRED_KEYWORDS, ...[...kw.keys()].filter((x) => !REQUIRED_KEYWORDS.includes(x))];
  for (const key of order) lines.push(...keywordLines(key, kw.get(key), maxLine));

  // TILT
  const tilt = o.tilt === false ? null : ph.tilt;
  if (tilt?.angles?.length && tilt.mult?.length === tilt.angles.length) {
    lines.push('TILT=INCLUDE', String(tilt.geometry ?? 1), String(tilt.angles.length));
    lines.push(...wrapTokens(tilt.angles.map(fmt), maxLine), ...wrapTokens(tilt.mult.map(fmt), maxLine));
  } else lines.push('TILT=NONE');
  if (ph.tilt && o.tilt === false) warnings.push(t('IES yazıcı: TILT tablosu yazılmadı (TILT=NONE)'));

  lines.push([nLamps, lmPerLamp, 1, vAngles.length, hAngles.length, 1, utype, width, length, height].map((v) => fmt(v)).join(' '));
  // dosya üretim türü tek sayı belirtecidir: kod metni (ör. 1.10000) olduğu gibi korunur; başka her şey reddedilir
  // (satır sonu / fazladan belirteç sayı akışını kaydırıp dosyayı bozar)
  let genType = FILE_GEN_UNDEFINED;
  if (o.fileGenType != null && o.fileGenType !== '') {
    const g = String(o.fileGenType).trim();
    if (/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(g) && Number.isFinite(+g)) genType = g;
    else warnings.push(t('IES yazıcı: geçersiz dosya üretim türü yok sayıldı ({v}); {d} yazıldı', { v: asciiValue(o.fileGenType).slice(0, 40), d: FILE_GEN_UNDEFINED }));
  }
  lines.push([1, null, watts].map((v) => (v == null ? genType : fmt(v))).join(' '));
  lines.push(...wrapTokens(vAngles.map(fmt), maxLine));
  lines.push(...wrapTokens(hAngles.map(fmt), maxLine));
  for (const h of hAngles) {
    const row = vAngles.map((g) => fmt(intensityC(ph, h, g) * k));
    lines.push(...wrapTokens(row, maxLine));
  }
  if (Array.isArray(ph.warnings) && ph.warnings.length) for (const w of lampSetWarnings(ph, sel)) warnings.push(t('Kaynak dosya: {w}', { w }));
  return { text: lines.join(eol) + eol, warnings, hAngles, vAngles };
}

/**
 * EULUMDAT (ya da IES) metni → LM-63-2019 metni. Okuma src/light/phfile.js parsePhotometryEx ile yapılır
 * (EULUMDAT ışık yayan alan boyutları ve ölçüm eğimi uyarısı dahil).
 * @returns {{text: string, warnings: string[], ph: object}}
 */
export function ldtToIes(text, name = '', o = {}) {
  const ph = parsePhotometryEx(text, name);
  const r = writeIes(ph, o);
  return { ...r, ph };
}

/** Dosya adı: uzantıyı .ies yapar (yol ayıraçları ve denetim karakterleri atılır) */
export function iesFileName(name = '') {
  const base = String(name || 'armatur').split(/[\\/]/).pop().replace(/[\x00-\x1f]/g, '').replace(/\.(ldt|eul|ies)$/i, '') || 'armatur';
  return `${asciiValue(base).replace(/[^A-Za-z0-9._ -]/g, '_') || 'armatur'}.ies`;
}
