// Yazı stilleri (STYLE tablosu) ve karmaşık çizgi tipleri (LTYPE gömülü yazı/şekil öğeleri) — saf mantık, DOM yok.
//
// Anlamlar (AutoCAD DXF Reference, STYLE / TEXT / MTEXT / LTYPE bölümleri):
//  • STYLE: 3 yazı tipi dosyası, 4 büyük yazı tipi, 40 sabit yükseklik (0 = sabit değil), 41 genişlik faktörü,
//    50 eğiklik açısı, 70 bayrak (1 = şekil dosyası, 4 = dikey), 71 üretim bayrağı.
//  • TEXT / ATTRIB / ATTDEF: genişlik (41) ve eğiklik (51) NESNENİN KENDİ değerleridir (oluşturulurken stilden kopyalanır;
//    stil sonradan değişse de mevcut tek satırlı yazı değişmez). Stilden yalnız yazı tipi alınır; yükseklik 0 ise sabit yükseklik.
//  • MTEXT: kendi genişlik/eğiklik alanı yoktur — stilin 41/50 değerleri uygulanır.
//  • LTYPE öğesi: 49 uzunluk, 74 tür (1 = mutlak dönüş, 2 = yazı, 4 = şekil), 75 şekil no, 340 STYLE, 46 S ölçek,
//    50 R/A dönüş (belgede radyan; libredwg DXF'teki değeri derece kabul edip radyana çevirir), 44 X, 45 Y kaydırma, 9 yazı.
//    Yazı, taşıyan öğenin SONUNDAN itibaren X (çizgi yönünde) ve Y (çizgiye dik) kadar kaydırılmış noktaya,
//    sol-taban hizalı yerleştirilir; yükseklik = S × (stil sabit yüksekliği, 0 ise 1) × çizgi tipi ölçeği.

export const DEFAULT_FONT = 'Arial, "Segoe UI", sans-serif';
/**
 * Yazı tipi seçilmemiş stilin (yeni çizimdeki Standard) dosya adı. Stil kaydı yokken yazı DEFAULT_FONT ile çizilir;
 * kayda 'txt' yazılsaydı aynı yazı dosya yeniden açılınca tek çizgili SHX olurdu. Dosyada adı 'txt' olan stiller değişmez.
 */
export const DEFAULT_STYLE_FONT = 'arial.ttf';
const SERIF = '"Times New Roman", Times, serif';
const MONO = '"Courier New", Courier, monospace';
const SCRIPT = '"Segoe Script", "Brush Script MT", cursive';

/** SHX tek çizgili vektör yazı tipleri → tarayıcı yazı tipi ailesi YAKLAŞIMI (SHX dosyası bulunmaz; glif ve metrikler farklıdır) */
export const SHX_FONTS = {
  txt: 'sans', simplex: 'sans', romans: 'sans', romand: 'sans',
  isocp: 'sans', isocp2: 'sans', isocp3: 'sans', isoct: 'sans', isoct2: 'sans', isoct3: 'sans',
  cyrillic: 'sans', cyriltlc: 'sans', gdt: 'sans', amgdt: 'sans',
  monotxt: 'mono',
  complex: 'serif', romanc: 'serif', romant: 'serif', greeks: 'serif', greekc: 'serif',
  gothice: 'serif', gothicg: 'serif', gothici: 'serif',
  italic: 'serif-italic', italicc: 'serif-italic', italict: 'serif-italic',
  scripts: 'script', scriptc: 'script',
  syastro: 'symbol', symap: 'symbol', symath: 'symbol', symeteo: 'symbol', symusic: 'symbol',
};
const KIND_FAMILY = { sans: DEFAULT_FONT, mono: MONO, serif: SERIF, 'serif-italic': SERIF, script: SCRIPT, symbol: DEFAULT_FONT };

/** Yaygın TrueType dosya adları → CSS aile adı */
const TTF_FONTS = [
  [/^arialn/, '"Arial Narrow", Arial, sans-serif'], [/^arial|^arialuni/, DEFAULT_FONT],
  [/^times|^tnr/, SERIF], [/^cour/, MONO], [/^consola/, 'Consolas, ' + MONO],
  [/^calibri/, 'Calibri, ' + DEFAULT_FONT], [/^cambria/, 'Cambria, ' + SERIF], [/^tahoma/, 'Tahoma, ' + DEFAULT_FONT],
  [/^verdana/, 'Verdana, ' + DEFAULT_FONT], [/^segoeui/, '"Segoe UI", ' + DEFAULT_FONT],
  [/^isoc[pt]eu|^isocp|^isoct/, DEFAULT_FONT],
];

/**
 * Stil yazı tipi dosyası → {family, italic, kind, base}
 * kind: 'shx' (bilinen SHX, aile yaklaşımı), 'shx?' (bilinmeyen SHX → sans), 'ttf', 'none'
 */
export function fontFor(file) {
  const f = String(file || '').trim().toLowerCase().split(/[\\/]/).pop();
  if (!f) return { family: DEFAULT_FONT, italic: false, kind: 'none', base: '' };
  const m = f.match(/^(.*?)(\.(shx|ttf|ttc|otf|pfb))?$/);
  const base = m[1], ext = m[3] || '';
  if (ext === 'shx' || (!ext && SHX_FONTS[base])) {
    const k = SHX_FONTS[base];
    return { family: KIND_FAMILY[k || 'sans'], italic: k === 'serif-italic', kind: k ? 'shx' : 'shx?', base };
  }
  for (const [re, fam] of TTF_FONTS) if (re.test(base)) return { family: fam, italic: /^isocpeui|^isocteui/.test(base), kind: 'ttf', base };
  // bilinmeyen TrueType: dosya adı aile adı olarak denenir (CSS aile eşleşmesi büyük/küçük harf duyarsız), yoksa sans
  return { family: `"${base.replace(/"/g, '')}", ${DEFAULT_FONT}`, italic: false, kind: 'ttf', base };
}

// u2-9-shx-font: TrueType dosya adından aile adı tahmini ("OpenSans-SemiBoldItalic.ttf" → Open Sans, kalın, italik)
const TTF_STYLE_RE = /^(regular|normal|book|roman|bold|italic|oblique|light|thin|hairline|medium|semibold|demibold|extrabold|ultrabold|heavy|black|extralight|ultralight|bolditalic|boldoblique|lightitalic|mediumitalic|semibolditalic|extrabolditalic|blackitalic|thinitalic|it|bd|bi|lt|md|rg)$/i;
/**
 * TrueType dosya adı → {family, bold, italic} ya da null (bilinen dosya adları fontFor tablosunda). Biçem son ekleri
 * (-Bold, _Italic, -SemiBoldItalic …) atılır, deve hörgücü yazım sözcüklere ayrılır (LiberationMono → Liberation Mono).
 */
export function ttfFamilyGuess(file) {
  const raw = String(file || '').trim().split(/[\\/]/).pop().replace(/\.(ttf|ttc|otf|pfb)$/i, '');
  if (!raw) return null;
  const parts = raw.split(/[-_]/);
  let style = '';
  while (parts.length > 1 && TTF_STYLE_RE.test(parts[parts.length - 1])) style = parts.pop() + style;
  let fam = parts.join(' ').trim();
  if (!fam) return null;
  if (!/\s/.test(fam) && /[a-z][A-Z]/.test(fam)) {
    // deve hörgücü: 3 harften kısa parçalar öncekiyle birleşir (DejaVuSans → DejaVu Sans)
    const tok = fam.match(/[A-Z]?[a-z0-9]+|[A-Z]+(?![a-z])/g) || [fam];
    const words = [];
    for (const w of tok) { if (words.length && w.length < 3) words[words.length - 1] += w; else words.push(w); }
    fam = words.join(' ');
  }
  return { family: fam, bold: /bold|black|heavy|bd|bi/i.test(style), italic: /italic|oblique|it$|bi/i.test(style) };
}

/** Yol ve büyük harf atılmış dosya adı */
const baseName = (f) => String(f || '').trim().toLowerCase().split(/[\\/]/).pop();

/**
 * u2-9-shx-font: stilin geçerli TrueType aile adı (XDATA) ya da null. Aile adı geldiği yazı tipi dosyasına bağlıdır
 * (ttfFor = okunduğu andaki dosya adı): kullanıcı yazı tipini değiştirdiyse eski aile yeni dosyanın önüne geçmez,
 * ekranda da DXF yazımında da kullanılmaz. SHX (ya da başka TrueType dışı) dosyalı stilde hiç kullanılmaz.
 * ttfFor alanı olmayan eski kayıtlarda yalnız TrueType/boş dosya koşulu uygulanır.
 */
export function ttfFamilyOf(st) {
  if (!st?.ttfFamily) return null;
  const k = fontOf(st.font).kind;
  if (k !== 'ttf' && k !== 'none') return null;
  if (typeof st.ttfFor === 'string' && st.ttfFor !== baseName(st.font)) return null;
  return String(st.ttfFamily);
}

/** Yazı tipi değişince eski TrueType aile adını atar (stil düzenleme diyaloğu, standartlar …); yeni nesne döner */
export function withFont(st, font) {
  const o = { ...st, font };
  if (baseName(font) !== baseName(st?.font)) { delete o.ttfFamily; delete o.ttfFlags; delete o.ttfFor; }
  return o;
}

const fontMemo = new Map();
/** fontFor, dosya adına göre önbellekli (her yazı nesnesinde düzenli ifade çalıştırmamak için) */
function fontOf(file) {
  const k = String(file || '');
  let f = fontMemo.get(k);
  if (!f) { f = fontFor(k); if (fontMemo.size < 512) fontMemo.set(k, f); }
  return f;
}

/** libredwg STYLE kayıtları → Map(BÜYÜKHARF ad → stil) */
export function parseStyles(entries) {
  const map = new Map();
  for (const s of entries || []) {
    if (!s || !s.name) continue;
    const flags = s.standardFlag | 0;
    map.set(String(s.name).toUpperCase(), {
      name: String(s.name), font: s.font || '', bigFont: s.bigFont || '',
      widthFactor: s.widthFactor > 0 ? s.widthFactor : 1, obliqueAngle: Number(s.obliqueAngle) || 0,
      fixedHeight: s.fixedTextHeight > 0 ? s.fixedTextHeight : 0, lastHeight: s.lastHeight > 0 ? s.lastHeight : 2.5,
      generation: s.textGenerationFlag | 0, shape: !!(flags & 1 || s.isShape), vertical: !!(flags & 4 || s.isVertical),
      // u2-9-shx-font: TrueType aile adı ve bayrakları (DXF STYLE XDATA 'ACAD' 1000 / 1071; src/dxfpass.js)
      ...(s.ttfFamily ? { ttfFamily: String(s.ttfFamily), ttfFlags: s.ttfFlags | 0, ttfFor: baseName(s.font) } : {}),
    });
  }
  return map;
}

/** Ad ile stil (büyük/küçük harf duyarsız; boş ad → STANDARD) */
export function styleOf(styles, name) {
  if (!styles || !styles.size) return null;
  return styles.get(String(name || 'STANDARD').toUpperCase()) || null;
}

/**
 * Yazı nesnesinin çizim özellikleri: {h, wf, obl, ff?, fi?, sn?}
 * mtext=false: TEXT/ATTRIB/ATTDEF (t = yazı gövdesi) — nesnenin 41/51 değerleri
 * mtext=true : MTEXT — stilin genişlik faktörü ve eğikliği
 */
export function textProps(t, styles, mtext = false) {
  const st = styleOf(styles, t?.styleName);
  const font = st ? fontOf(st.font) : null;
  const out = mtext
    ? { h: t.textHeight > 0 ? t.textHeight : st?.fixedHeight || 2.5, wf: st?.widthFactor || 1, obl: st?.obliqueAngle || 0 }
    : { h: t.textHeight > 0 ? t.textHeight : st?.fixedHeight || t.textHeight, wf: t.xScale > 0 ? t.xScale : 1, obl: Number(t.obliqueAngle) || 0 };
  if (font && font.family !== DEFAULT_FONT) out.ff = font.family;
  if (font?.italic) out.fi = true;
  if (st?.vertical && (font?.kind === 'shx' || font?.kind === 'shx?')) out.vert = true; // düşey yazı yalnız SHX stilinde vardır
  // u2-9-shx-font: SHX stilleri tek çizgili yazı tipiyle çizilir (çizici src/shx/registry.js ile çözümler); TrueType
  // stillerinde dosya anahtarı (kullanıcı eşlemesi) ve XDATA aile adı (ttfFamily: CSS yığınının başına)
  if (font && (font.kind === 'shx' || font.kind === 'shx?')) {
    out.sx = font.base;
    if (st.bigFont) out.bx = baseName(st.bigFont).replace(/\.shx$/, '');
  } else if (font?.kind === 'ttf') {
    out.tf = baseName(st.font);
    const fam = ttfFamilyOf(st);
    const g = !fam && font.family.startsWith(`"${font.base}"`) ? ttfFamilyGuess(st.font) : null; // bilinmeyen dosya adı
    if (g && g.family.toLowerCase() !== font.base) {
      out.ff = `"${g.family.replace(/["\\]/g, '')}", ${font.family}`;
      if (g.italic) out.fi = true;
      if (g.bold) out.fb = true;
    }
    if (fam) {
      out.ff = `"${fam.replace(/["\\]/g, '')}", ${font.family}`;
      if (st.ttfFlags & 0x1000000) out.fi = true;
      if (st.ttfFlags & 0x2000000) out.fb = true;
    }
  }
  if (st) out.sn = st.name; // stil adı: patlatma (EXPLODE) / DXF parçalama sonrası TEXT'e taşınır
  return out;
}

// ---------------- Karmaşık çizgi tipleri ----------------

/** libredwg LTYPE kaydı → belge tanımı {name, desc, pattern:[uzunluk], total, elems?} ; desen yoksa null */
export function ltypeDef(lt) {
  const els = (lt?.pattern || []).filter((p) => typeof p?.elementLength === 'number');
  if (!els.length) return null;
  const pattern = els.map((p) => p.elementLength);
  const def = { name: lt.name, pattern, total: pattern.reduce((s, v) => s + Math.abs(v), 0) };
  if (lt.description) def.desc = lt.description;
  if (els.some((p) => (p.elementTypeFlag | 0) & 6)) {
    def.elems = els.map((p) => {
      const flag = p.elementTypeFlag | 0;
      const o = { len: p.elementLength, flag };
      if (flag & 6) {
        Object.assign(o, { shape: p.shapeNumber | 0, s: Number(p.scale) || 0, r: Number(p.rotation) || 0, x: Number(p.offsetX) || 0, y: Number(p.offsetY) || 0 });
        if (p.styleName) o.style = p.styleName;
        if (flag & 2) o.text = String(p.text ?? '').replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))); // r6: DXF kaçışı
      }
      return o;
    });
  }
  return def;
}

/** Yol üzerinde d uzaklığındaki nokta ve birim teğet: {x, y, ux, uy} ; yol dışında null */
function makePath(pts, closed) {
  const xs = [], ys = [], cum = [0];
  for (let i = 0; i < pts.length; i += 2) { xs.push(pts[i]); ys.push(pts[i + 1]); }
  if (closed && xs.length > 2) { xs.push(xs[0]); ys.push(ys[0]); }
  for (let i = 1; i < xs.length; i++) cum.push(cum[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]));
  const L = cum[cum.length - 1];
  let seg = 1;
  const at = (d) => {
    if (!(d >= 0 && d <= L + 1e-9) || xs.length < 2) return null;
    if (d < cum[seg - 1]) seg = 1; // tekdüze artan sorgular için ileri tarama
    while (seg < xs.length - 1 && cum[seg] < d) seg++;
    let i = seg;
    while (i > 1 && cum[i] - cum[i - 1] < 1e-12) i--; // sıfır boylu parça: önceki yön
    const len = cum[i] - cum[i - 1] || 1;
    const t = Math.min(1, Math.max(0, (d - cum[i - 1]) / len));
    const ux = (xs[i] - xs[i - 1]) / len, uy = (ys[i] - ys[i - 1]) / len;
    return { x: xs[i - 1] + (xs[i] - xs[i - 1]) * t, y: ys[i - 1] + (ys[i] - ys[i - 1]) * t, ux, uy };
  };
  return { L, at };
}

/**
 * Gömülü yazıların dünya koordinatındaki yerleşimi.
 * pts: [x0,y0,...] ; unit: desen biriminin çizim birimi karşılığı (LTSCALE × nesne ölçeği × pafta katsayısı)
 * Desen, ekrandaki kesik çizgiyle aynı evrede başlar: ilk çizgi (≥0) öğesinden; köşelerde kesintisiz sürer.
 * Dönen: [{x, y, rot, h, str, wf, obl, ff?, fi?}] ; yerleşim sayısı max'ı aşarsa null (çok yoğun desen).
 */
export function ltypePlacements(pts, closed, def, unit, styles = null, max = 4000) {
  const els = def?.elems;
  if (!els?.length || !(unit > 0) || !(def.total > 0) || pts.length < 4) return [];
  const path = makePath(pts, closed);
  if (!(path.L > 0)) return [];
  const reps = path.L / (def.total * unit);
  const texts = els.filter((e) => e.flag & 2 && e.text);
  if (!texts.length) return [];
  if (reps * texts.length > max) return null;
  const i0 = Math.max(0, els.findIndex((e) => e.len >= 0));
  const order = [...els.slice(i0), ...els.slice(0, i0)];
  const out = [];
  let pos = 0;
  for (let guard = 0; pos <= path.L && guard < max * order.length + order.length; ) {
    for (const e of order) {
      guard++;
      pos += Math.abs(e.len) * unit;
      if (pos > path.L + 1e-9) break;
      if (!(e.flag & 2) || !e.text) continue;
      const P = path.at(pos);
      if (!P) break;
      const st = styleOf(styles, e.style);
      const hh = (e.s > 0 ? e.s : 1) * (st?.fixedHeight > 0 ? st.fixedHeight : 1) * unit;
      const nx = -P.uy, ny = P.ux;
      const dir = Math.atan2(P.uy, P.ux);
      const q = { x: P.x + P.ux * e.x * unit + nx * e.y * unit, y: P.y + P.uy * e.x * unit + ny * e.y * unit, rot: e.flag & 1 ? e.r : dir + e.r, h: hh, str: e.text, wf: st?.widthFactor || 1, obl: st?.obliqueAngle || 0 };
      const font = st ? fontOf(st.font) : null;
      if (font && font.family !== DEFAULT_FONT) q.ff = font.family;
      if (font?.italic) q.fi = true;
      out.push(q);
    }
  }
  return out;
}

/** Çizgi ilkeli için gömülü yazılar (ilkel üzerinde önbelleklenir; anahtar: tanım + birim) */
export function ltypeTextsFor(p, def, unit, styles) {
  const key = unit.toPrecision(12);
  if (p._ltx && p._ltx.def === def && p._ltx.key === key) return p._ltx.list;
  const list = ltypePlacements(p.pts, p.closed, def, unit, styles) || [];
  Object.defineProperty(p, '_ltx', { value: { def, key, list }, writable: true, configurable: true, enumerable: false });
  return list;
}

// ---------------- DXF 2004 yazımı ----------------

/**
 * STYLE tablosu: belgedeki yazı stillerini şablona ekler (Standard kaydı belgedeki değerlerle güncellenir).
 * w: {P, find, tableRange, addRecords, H, num, enc} ; dönen: {handle(ad), name(ad)}
 */
export function styleTableSetup(doc, w) {
  const { P, find, tableRange, addRecords, H, num, enc } = w;
  const R2D = 180 / Math.PI;
  const T = tableRange('STYLE');
  const handles = new Map(); // BÜYÜKHARF ad → tutamaç
  const names = new Map();   // BÜYÜKHARF ad → yazılan ad
  // u2-9-shx-font: TrueType aile adı XDATA'sı (1001 ACAD, 1000 aile, 1071 bayraklar) — AutoCAD aileyi buradan okur
  // yalnız aile adı hâlâ stilin yazı tipi dosyasına aitse (ttfFamilyOf: değiştirilmiş yazı tipi / SHX stili → yazılmaz)
  const ttfX = (st) => { const fam = ttfFamilyOf(st); return fam ? [[1001, 'ACAD'], [1000, enc(fam)], [1071, String(st.ttfFlags | 0)]] : []; };
  const splices = [];
  // şablondaki kayıtlar
  for (let i = T.s + 1; i < T.e; i++) {
    if (P[i][0] !== 0 || P[i][1] !== 'STYLE') continue;
    let h = null, n = null, j = i + 1;
    for (; j < T.e && P[j][0] !== 0; j++) { if (P[j][0] === 5 && h == null) h = P[j][1]; if (P[j][0] === 2 && n == null) n = P[j][1]; }
    if (n) { handles.set(n.toUpperCase(), h); names.set(n.toUpperCase(), n); }
    const st = n && doc.textStyles?.get(n.toUpperCase());
    if (st) {
      const set = (code, v) => { for (let k = i + 1; k < j; k++) if (P[k][0] === code) { P[k][1] = v; return; } };
      set(70, String((st.shape ? 1 : 0) | (st.vertical ? 4 : 0))); set(40, num(st.fixedHeight || 0)); set(41, num(st.widthFactor || 1));
      set(50, num((st.obliqueAngle || 0) * R2D)); set(71, String(st.generation | 0)); set(42, num(st.lastHeight || 2.5));
      set(3, enc(st.font || DEFAULT_STYLE_FONT)); set(4, enc(st.bigFont || ''));
      let hasX = false;
      for (let k = i + 1; k < j; k++) if (P[k][0] === 1001) hasX = true;
      if (!hasX && ttfFamilyOf(st)) splices.push([j, ttfX(st)]);
    }
  }
  for (const [at, x] of splices.reverse()) P.splice(at, 0, ...x);
  const recs = [];
  for (const [key, st] of doc.textStyles || []) {
    if (handles.has(key) || !st?.name) continue;
    const h = H();
    handles.set(key, h); names.set(key, st.name);
    recs.push([[0, 'STYLE'], [5, h], [330, T.h], [100, 'AcDbSymbolTableRecord'], [100, 'AcDbTextStyleTableRecord'], [2, enc(st.name)],
      [70, String((st.shape ? 1 : 0) | (st.vertical ? 4 : 0))], [40, num(st.fixedHeight || 0)], [41, num(st.widthFactor || 1)],
      [50, num((st.obliqueAngle || 0) * R2D)], [71, String(st.generation | 0)], [42, num(st.lastHeight || 2.5)],
      [3, enc(st.font || (st.shape ? '' : DEFAULT_STYLE_FONT))], [4, enc(st.bigFont || '')], ...ttfX(st)]);
  }
  addRecords('STYLE', recs);
  const std = handles.get('STANDARD');
  return {
    handle: (n) => handles.get(String(n || '').toUpperCase()) || std,
    name: (n) => { const k = String(n || '').toUpperCase(); const st = doc.textStyles?.get(k); return names.has(k) && !st?.shape ? names.get(k) : 'Standard'; },
    isShape: (n) => !!doc.textStyles?.get(String(n || '').toUpperCase())?.shape,
  };
}

/**
 * LTYPE kaydı (gömülü yazı/şekil öğeleri korunur).
 * o: {H, owner, num, enc, styleHandle(ad), isShape(ad)} — stili çözülemeyen yazı öğesi Standard'a bağlanır;
 * şekil dosyası (STYLE bayrak 1) bilinmeyen şekil öğesi düz boşluk olarak yazılır (şekil no başka yazı tipinde anlamsızdır).
 */
export function ltypeDxfRecord(n, def, o) {
  const { H, owner, num, enc } = o;
  const pat = def?.pattern || [];
  const els = def?.elems?.length === pat.length ? def.elems : pat.map((len) => ({ len, flag: 0 }));
  const r = [[0, 'LTYPE'], [5, H()], [330, owner], [100, 'AcDbSymbolTableRecord'], [100, 'AcDbLinetypeTableRecord'], [2, enc(n)], [70, '0'],
    [3, enc(def?.desc ?? def?.name ?? n)], [72, '65'], [73, String(pat.length)], [40, num(def?.total || 0)]];
  for (const e of els) {
    let flag = e.flag | 0;
    if (flag & 4 && !(e.style && o.isShape?.(e.style))) flag = 0;
    if (flag & 2 && !e.text) flag = 0;
    r.push([49, num(e.len)], [74, String(flag)]);
    if (!(flag & 6)) continue;
    // 50: belgede radyan; DXF'e DERECE yazılır (DXF genel açı kuralı 50–58; libredwg okuyucusu ve ezdxf de derece kabul eder.
    // DXF Reference LTYPE satırı "radyan" der — çelişki docs/features/textltype.md'de belgelenmiştir)
    r.push([75, String(flag & 4 ? e.shape | 0 : 0)], [340, o.styleHandle(e.style)], [46, num(e.s || 0)], [50, num((e.r || 0) * 180 / Math.PI)], [44, num(e.x || 0)], [45, num(e.y || 0)]);
    if (flag & 2) r.push([9, enc(e.text)]);
  }
  return r;
}

// ---------------- libredwg tamamlayıcı okuma ----------------

/**
 * libredwg-web convert() çıktısında eksik kalan alanları ham nesnelerden tamamlar (db yerinde değişir):
 *  • STYLE: sabit yükseklik (text_size; dönüştürücü 0 yazar), şekil/dikey bayrağı
 *  • LTYPE öğeleri: 340 STYLE başvurusu → styleName (dönüştürücüde atlanır)
 * T: Dwg_Object_Type. Hata olursa sessizce atlanır.
 */
export function enrichTables(lib, ptr, db, T) {
  const hex = (v) => (v == null ? null : (typeof v === 'bigint' ? v : BigInt(Math.round(Number(v)))).toString(16).toUpperCase());
  const st = new Map(), lt = new Map();
  const n = lib.dwg_get_num_objects(ptr);
  for (let i = 0; i < n; i++) {
    try {
      const obj = lib.dwg_get_object(ptr, i);
      if (!obj) continue;
      const ft = lib.dwg_object_get_fixedtype(obj);
      if (ft !== T.DWG_TYPE_STYLE && ft !== T.DWG_TYPE_LTYPE) continue;
      const tio = lib.dwg_object_to_object_tio(obj);
      if (!tio) continue;
      const h = hex(lib.dwg_object_get_handle_object(obj).value);
      if (ft === T.DWG_TYPE_STYLE) {
        st.set(h, { fixed: Number(lib.dwg_dynapi_entity_data(tio, 'text_size')) || 0, shape: !!lib.dwg_dynapi_entity_data(tio, 'is_shape'), vertical: !!lib.dwg_dynapi_entity_data(tio, 'is_vertical') });
      } else {
        const nd = lib.dwg_dynapi_entity_data(tio, 'numdashes') | 0;
        const d = nd ? lib.dwg_dynapi_entity_data(tio, 'dashes') : 0;
        const arr = d ? lib.dwg_ptr_to_ltype_dash_array(d, nd) : [];
        lt.set(h, arr.map((x) => { try { return x.style ? hex(lib.dwg_ref_get_absref(x.style)) : null; } catch { return null; } }));
      }
    } catch { /* tek nesne okunamadı */ }
  }
  const byHandle = new Map();
  for (const s of db.tables?.STYLE?.entries || []) {
    byHandle.set(String(s.handle).toUpperCase(), s.name);
    const x = st.get(String(s.handle).toUpperCase());
    if (!x) continue;
    if (x.fixed > 0) s.fixedTextHeight = x.fixed;
    if (x.shape) s.isShape = true;
    if (x.vertical) s.isVertical = true;
  }
  for (const L of db.tables?.LTYPE?.entries || []) {
    const refs = lt.get(String(L.handle).toUpperCase());
    if (!refs) continue;
    (L.pattern || []).forEach((p, i) => { const nm = refs[i] && byHandle.get(refs[i]); if (nm && p.elementTypeFlag & 6) p.styleName = nm; });
  }
  return db;
}
