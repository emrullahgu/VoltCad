// Ü2.3 DXF "kaynak belge + yama": açılan DXF'in ham kayıt deposu — saf mantık, DOM yok.
// Yazıcı: src/dxf/patchwriter.js · Yükleme: src/parsecore.js (srcDxf) + src/ext/dxfpatch.js · Plan: docs/arastirma/2026-12-21-urunlesme-plani.md §4.2
//
// Kaynak metin grup çiftlerine bölünür; her çiftin kod ve değer satırı özgün haliyle saklanır (değişmeyen kayıt bayt bayt geri yazılır).
// Kayıtlar (0 …) bölümlere, tablolara ve bloklara göre dizinlenir; tutamaç (5 / 105) ve sahip (330) kayıt başına çıkarılır.

/** Yama yolunun kabul ettiği en büyük kaynak metin (karakter): daha büyük dosyada tam yeniden yazım (eski yol) kullanılır */
export const SRC_LIMIT = 96 * 1024 * 1024;
/** Kaynak belge için en eski sürüm: R2000 (AC1015) öncesinde (R12) alt sınıf işaretleri ve OBJECTS yok */
export const MIN_VERSION = 'AC1015';

const up = (s) => String(s ?? '').trim().toUpperCase();
/** \U+XXXX kaçışını çözer */
export const decodeU = (s) => { const v = String(s ?? ''); return v.includes('\\U+') ? v.replace(/\\U\+([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))) : v; };
/** Sembol adı anahtarı: kaçış çözülmüş, kırpılmış, büyük harf (kaçışlı ve düz yazılan ad aynı kayıttır) */
export const nameKey = (s) => decodeU(s).trim().toUpperCase();
/** Tutamaç normalleştirme (büyük harf, baştaki sıfırlar atılır; geçersiz / 0 → null) */
export const normH = (h) => { const s = up(h).replace(/^0+/, ''); return /^[0-9A-F]{1,16}$/.test(s) ? s : null; };
/** Tutamaç (işaretçi) grup kodu mu: 320–369, 390–399, 480–481, 1005 */
export const isPointerCode = (c) => (c >= 320 && c <= 369) || (c >= 390 && c <= 399) || c === 480 || c === 481 || c === 1005;

/** Başlıktan hızlı bilgi (işçide; tam ayrıştırma olmadan): $ACADVER, $HANDSEED */
export function sourceInfo(text) {
  if (typeof text !== 'string') return null;
  const head = text.slice(0, 262144);
  const acadver = /\$ACADVER\s*\r?\n\s*1\s*\r?\n\s*(AC\d{4})/.exec(head)?.[1] || '';
  const hs = /\$HANDSEED\s*\r?\n\s*5\s*\r?\n\s*([0-9A-Fa-f]+)/.exec(head)?.[1] || '';
  return { acadver, handseed: normH(hs) };
}

/**
 * Yama yoluna uygun kaynak mı: metin, boyut sınırı, ikili olmayan DXF, R2000+ sürüm.
 * Dönen: null (uygun) ya da neden kodu ('size' | 'binary' | 'version' | 'empty').
 */
export function sourceRejectReason(text, info = sourceInfo(text)) {
  if (typeof text !== 'string' || !text.length) return 'empty';
  if (text.length > SRC_LIMIT) return 'size';
  if (text.startsWith('AutoCAD Binary DXF')) return 'binary';
  if (!info?.acadver || info.acadver < MIN_VERSION) return 'version';
  return null;
}

/**
 * Kaynak DXF metnini ayrıştırır. Bozuk / desteklenmeyen dosyada null.
 * Dönen belge:
 *  cl[i], vl[i]: i. çiftin özgün kod ve değer satırı · code[i]: sayısal kod
 *  recs: [{s, e, type, sec, h, own}] (s: ilk çift, e: son çiftten sonrası) · eol: satır sonu ('\r\n' | '\n')
 *  sections: [{name, a, b}] (a: SECTION kaydı, b: ENDSEC kaydı dizini) · byHandle: tutamaç → kayıt dizini
 *  acadver, handseed (sayı), maxHandle (sayı)
 */
export function parseSource(text) {
  if (typeof text !== 'string' || !text) return null;
  const n = text.length;
  let pos = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const first = text.indexOf('\n', pos);
  const eol = first > 0 && text.charCodeAt(first - 1) === 13 ? '\r\n' : '\n';
  const cl = [], vl = [], code = [];
  const line = () => {
    if (pos >= n) return null;
    let e = text.indexOf('\n', pos); if (e < 0) e = n;
    let s = text.slice(pos, e); pos = e + 1;
    if (s.charCodeAt(s.length - 1) === 13) s = s.slice(0, -1);
    return s;
  };
  for (;;) {
    const c = line(); if (c === null) break;
    const v = line();
    if (v === null) { if (c.trim() === '') break; return null; }
    const k = parseInt(c, 10);
    if (!Number.isFinite(k)) return null;
    cl.push(c); vl.push(v); code.push(k);
  }
  return indexDoc({ cl, vl, code, eol });
}

/** Yazıcının grup çiftlerinden ([kod, değer]) aynı yapıda belge (cl yok: çiftler yeniden biçimlenir) */
export function docFromPairs(P) {
  const vl = new Array(P.length), code = new Array(P.length);
  for (let i = 0; i < P.length; i++) { code[i] = P[i][0]; vl[i] = String(P[i][1] ?? ''); }
  return indexDoc({ cl: null, vl, code, eol: '\r\n' });
}

/** Kayıt / bölüm dizini ({cl, vl, code, eol} üzerine); bozuksa null */
export function indexDoc(D) {
  const { vl, code } = D;
  if (!code.length || code[0] !== 0) return null;
  const S = { ...D, recs: [], sections: [], byHandle: new Map(), acadver: '', handseed: 0, maxHandle: 0 };
  let sec = null, cur = null;
  for (let i = 0; i < code.length; i++) {
    if (code[i] !== 0) continue;
    const type = up(vl[i]);
    let e = i + 1; while (e < code.length && code[e] !== 0) e++;
    const r = { s: i, e, type, sec, h: null, own: null };
    if (type === 'SECTION') {
      const nm = e > i + 1 && code[i + 1] === 2 ? up(vl[i + 1]) : '';
      cur = { name: nm, a: S.recs.length, b: -1 };
      S.sections.push(cur); sec = nm; r.sec = nm;
    } else if (type === 'ENDSEC') {
      if (cur) cur.b = S.recs.length;
      cur = null; sec = null;
    }
    // tutamaç ve sahip: ilk alt sınıf işaretinden (100) önce; 102 uygulama grupları atlanır (DIMSTYLE: 105)
    let inGroup = false, sawSub = false;
    for (let k = type === 'SECTION' ? e : i + 1; k < e; k++) {
      const c = code[k];
      if (c === 100) { sawSub = true; continue; }
      if (c === 102) { const v = vl[k].trim(); if (v.startsWith('{')) inGroup = true; else if (v === '}') inGroup = false; continue; }
      if (inGroup) continue;
      if ((c === 5 || c === 105) && r.h == null && (!sawSub || type === 'DIMSTYLE' || sec === 'ENTITIES' || sec === 'BLOCKS')) r.h = normH(vl[k]);
      else if (c === 330 && r.own == null && !sawSub) r.own = normH(vl[k]);
    }
    if (r.h) {
      if (!S.byHandle.has(r.h)) S.byHandle.set(r.h, S.recs.length);
      const v = parseInt(r.h, 16);
      if (v > S.maxHandle && v < 2 ** 52) S.maxHandle = v;
    }
    S.recs.push(r);
    i = e - 1;
  }
  if (!S.sections.length || S.sections.some((x) => x.b < 0)) return null;
  // başlık bilgisi
  const hd = S.sections.find((x) => x.name === 'HEADER');
  if (hd) {
    const r = S.recs[hd.a];
    for (let k = r.s + 2; k < r.e - 1; k++) {
      if (code[k] !== 9) continue;
      const nm = vl[k].trim();
      if (nm === '$ACADVER') S.acadver = vl[k + 1].trim();
      else if (nm === '$HANDSEED') S.handseed = parseInt(normH(vl[k + 1]) || '0', 16) || 0;
    }
  }
  return S;
}

/** Kayıttaki ilk `c` kodlu değer (kırpılmış) */
export function recVal(S, r, c) {
  for (let k = r.s + 1; k < r.e; k++) if (S.code[k] === c) return S.vl[k].trim();
  return undefined;
}

/** Bölüm adına göre {name, a, b} */
export const sectionOf = (S, name) => S.sections.find((x) => x.name === name) || null;

/**
 * Bölümdeki tablolar: [{name, head: kayıt dizini, end: ENDTAB dizini, recs: [kayıt dizini], byName: AD → kayıt dizini}]
 */
export function sourceTables(S) {
  const sec = sectionOf(S, 'TABLES');
  const out = [];
  if (!sec) return out;
  let cur = null;
  for (let i = sec.a + 1; i < sec.b; i++) {
    const r = S.recs[i];
    if (r.type === 'TABLE') { cur = { name: up(recVal(S, r, 2)), head: i, end: -1, recs: [], byName: new Map() }; out.push(cur); continue; }
    if (r.type === 'ENDTAB') { if (cur) cur.end = i; cur = null; continue; }
    if (!cur) continue;
    cur.recs.push(i);
    const nm = nameKey(recVal(S, r, 2));
    if (nm && !cur.byName.has(nm)) cur.byName.set(nm, i);
  }
  return out.filter((t) => t.end > 0);
}

const SUBS = new Set(['VERTEX', 'SEQEND', 'ATTRIB']);
/**
 * Varlık kayıtlarını gruplar (POLYLINE + VERTEX… + SEQEND, INSERT 66=1 + ATTRIB… + SEQEND): [[ana, alt…], …] (kayıt dizinleri)
 */
export function groupEntities(S, from, to) {
  const out = [];
  let open = null;
  for (let i = from; i < to; i++) {
    const r = S.recs[i];
    if (open && SUBS.has(r.type)) { open.push(i); if (r.type === 'SEQEND') open = null; continue; }
    const g = [i];
    out.push(g);
    open = r.type === 'POLYLINE' || recVal(S, r, 66) === '1' ? g : null;
  }
  return out;
}

/**
 * Bloklar: [{name, begin: BLOCK dizini, end: ENDBLK dizini, br: sahip blok kaydı tutamacı, groups}]
 */
export function sourceBlocks(S) {
  const sec = sectionOf(S, 'BLOCKS');
  const out = [];
  if (!sec) return out;
  let cur = null;
  for (let i = sec.a + 1; i < sec.b; i++) {
    const r = S.recs[i];
    if (r.type === 'BLOCK') { cur = { name: recVal(S, r, 2) ?? '', begin: i, end: -1, br: r.own }; continue; }
    if (r.type === 'ENDBLK') { if (cur) { cur.end = i; cur.groups = groupEntities(S, cur.begin + 1, i); out.push(cur); } cur = null; }
  }
  return out;
}

/** Kök sözlük (OBJECTS'in ilk DICTIONARY kaydı) dizini; yoksa -1 */
export function nodIndex(S) {
  const sec = sectionOf(S, 'OBJECTS');
  if (!sec) return -1;
  for (let i = sec.a + 1; i < sec.b; i++) if (S.recs[i].type === 'DICTIONARY') return i;
  return -1;
}

/** Sözlük kaydının girdileri: [{key, h, k: çiftin dizini (3), p: işaretçi çiftinin dizini}] (yalnız AcDbDictionary bölümü) */
export function dictEntries(S, r) {
  const out = [];
  let key = null, kk = -1, inDict = false;
  for (let k = r.s + 1; k < r.e; k++) {
    const c = S.code[k];
    if (c === 100) { inDict = S.vl[k].trim() === 'AcDbDictionary'; key = null; continue; }
    if (!inDict) continue;
    if (c === 3) { key = S.vl[k]; kk = k; continue; }
    if ((c === 350 || c === 360) && key != null) { out.push({ key, h: normH(S.vl[k]), k: kk, p: k }); key = null; }
  }
  return out;
}

/** LAYOUT nesneleri: AD (büyük harf) → {rec, br} (br: AcDbLayout altındaki 330 blok kaydı) */
export function sourceLayouts(S) {
  const sec = sectionOf(S, 'OBJECTS');
  const out = new Map();
  if (!sec) return out;
  for (let i = sec.a + 1; i < sec.b; i++) {
    const r = S.recs[i];
    if (r.type !== 'LAYOUT') continue;
    let inLo = false, name = null, br = null;
    for (let k = r.s + 1; k < r.e; k++) {
      const c = S.code[k];
      if (c === 100) { inLo = S.vl[k].trim() === 'AcDbLayout'; continue; }
      if (!inLo) continue;
      if (c === 1 && name == null) name = S.vl[k];
      else if (c === 330 && br == null) br = normH(S.vl[k]);
    }
    if (name != null && !out.has(nameKey(name))) out.set(nameKey(name), { rec: i, br });
  }
  return out;
}

/** Kodlu değer satırının ASCII'ye kaçışı (\U+XXXX): R2007 öncesi kaynakta kod sayfası baytları yeniden kodlamada bozulmasın */
export const asciiEscape = (v) => (/[^\x00-\x7f]/.test(v) ? v.replace(/[^\x00-\x7f]/g, (c) => '\\U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')) : v);
