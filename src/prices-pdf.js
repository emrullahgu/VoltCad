// Fiyat listesi PDF'inden tablo çıkarma — saf mantık (pdf.js dışarıdan verilir), DOM yok.
// Metin tabanlı PDF'lerde (tedarikçi fiyat listesi, yayımlanmış birim fiyat cetveli) tablo çizgileri güvenilir değildir:
// sütunlar yalnız yazıların konumundan bulunur. Taranmış (görüntü) PDF desteklenmez — OCR yoktur.
//
// Yöntem (x–y aralık kümelemesi):
//   1) pdf.js getTextContent parçaları → {sayfa, x, y (taban çizgisi), w, h, metin}; döndürülmüş yazılar atlanır
//   2) satırlar: taban çizgisi farkı < yTol·h olan parçalar aynı satırdır (sayfa başına, yukarıdan aşağı)
//   3) hücre parçaları: satır içinde aralığı < wordGap·h olan parçalar birleşir (sözcükler, yazı tipi değişimi)
//   4) sütunlar: en az 2 parçalı satırların x kapsama histogramı (1 pt kutular); kapsaması ≤ noise·N olan kutular boşluktur.
//      İki boşluğa taşan (sütun sınırını aşan) parça içeren satırlar (sayfa üst/alt bilgisi, başlık bloğu) tablo dışı
//      sayılır ve histogram yalnız tablo satırlarıyla yinelenir. Başlık satırı bulunursa (isHeader) her başlık hücresi
//      bir sütun çapasıdır: aynı sütuna düşen iki başlık sütunu böler, boşluğa düşen başlık yeni sütun açar (seyrek sütun).
//   5) tablo bloğu: sayfada ardışık tablo satırları; satır aralığı > blockGap·(ortanca satır adımı) olan yerde blok kesilir,
//      2'den az satırlı bloklar (alt bilgi, tek satır not) atılır; ancak grup başlığının hemen altındaki, anahtar
//      sütunları dolu tek satır (tek kalemli bölüm) tutulur. Grup / bölüm başlıkları (isSectionHeading: numaralı ya da
//      büyük harfli tek hücre, normal satır adımında) atlanır ve kaydırılmış hücre sayılmaz (stats.headings)
//   6) kaydırılmış (çok satırlı) hücreler: "anahtar" sütunları (tablo satırlarının ≥ %90'ında dolu: poz, fiyat …) boş olan ve
//      bir önceki satırın hemen altındaki (< contGap·h) satır, önceki satırın hücrelerine eklenir
// Çıktı satırları parsePriceList(rows, {lineLabels}) ile okunur (src/prices.js; sütun eşleme sihirbazı: src/ext/budget.js).
// pdf.js açma/kapama ve sayfa aralığı yardımcıları src/pdfimport2.js'ten (openPdf, closePdf, parsePageRange) alınır.
import { openPdf, closePdf, parsePageRange } from './pdfimport2.js';
import { mapHeader, priceListRows } from './prices.js';
import { PdfDoc } from './pdfdoc.js';

/** Varsayılan sezgi parametreleri (çarpanlar yazı yüksekliği h cinsinden) */
export const PDF_TABLE_DEFAULTS = { yTol: 0.45, wordGap: 0.55, noise: 0.05, blockGap: 2.6, contGap: 1.7, keyFill: 0.9, minCells: 2, straddle: 0.25 };

/**
 * pdf.js metin parçalarını düz kayıtlara çevirir (birim: PDF punto, y yukarı).
 * @param {object[]} items getTextContent().items
 * @param {number} page sayfa numarası (1'den)
 * @returns {{page, x, y, w, h, s}[]}
 */
export function textItemsFromContent(items, page = 1) {
  const out = [];
  for (const it of items || []) {
    const s = String(it?.str ?? '');
    if (!s.trim() || !Array.isArray(it.transform)) continue;
    const [a, b, c, d, e, f] = it.transform;
    const h = Math.hypot(c, d) || Math.abs(it.height) || 0;
    // döndürülmüş / eğik yazı (filigran, dikey sütun başlığı) tabloya katılmaz
    if (Math.abs(b) > 1e-3 * Math.max(1, Math.abs(a)) || a <= 0) continue;
    const w = Number.isFinite(it.width) && it.width > 0 ? it.width : s.length * h * 0.5;
    out.push({ page, x: e, y: f, w, h: h || 1, s });
  }
  return out;
}

const median = (arr) => { if (!arr.length) return 0; const a = [...arr].sort((x, y) => x - y); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };

/** Parçaları satırlara (taban çizgisi kümesi) ve satır içi hücre parçalarına (segment) ayırır */
export function groupLines(items, o = {}) {
  const P = { ...PDF_TABLE_DEFAULTS, ...o };
  const byPage = new Map();
  for (const it of items) { if (!byPage.has(it.page)) byPage.set(it.page, []); byPage.get(it.page).push(it); }
  const lines = [];
  for (const page of [...byPage.keys()].sort((a, b) => a - b)) {
    const list = byPage.get(page).sort((a, b) => b.y - a.y || a.x - b.x);
    let cur = null;
    for (const it of list) {
      if (cur && Math.abs(cur.y - it.y) <= P.yTol * Math.max(cur.h, it.h)) { cur.items.push(it); cur.h = Math.max(cur.h, it.h); continue; }
      cur = { page, y: it.y, h: it.h, items: [it] };
      lines.push(cur);
    }
  }
  for (const L of lines) {
    L.items.sort((a, b) => a.x - b.x);
    const segs = [];
    for (const it of L.items) {
      const last = segs[segs.length - 1];
      const gap = last ? it.x - last.x1 : Infinity;
      if (last && gap < P.wordGap * Math.max(last.h, it.h)) {
        // sözcük arası boşluk: aralık yazı genişliğinin ~%15'inden büyükse boşluk eklenir
        last.s += (gap > 0.15 * it.h && !/\s$/.test(last.s) && !/^\s/.test(it.s) ? ' ' : '') + it.s;
        last.x1 = Math.max(last.x1, it.x + it.w); last.h = Math.max(last.h, it.h);
      } else segs.push({ x0: it.x, x1: it.x + it.w, s: it.s, h: it.h });
    }
    for (const sg of segs) sg.s = sg.s.replace(/\s+/g, ' ').trim();
    L.segs = segs.filter((sg) => sg.s);
  }
  return lines.filter((L) => L.segs.length);
}

/** Kapsama histogramından sütun aralıkları ([x0, x1] punto) */
function histogramColumns(lines, P) {
  if (!lines.length) return [];
  let lo = Infinity, hi = -Infinity;
  for (const L of lines) for (const sg of L.segs) { lo = Math.min(lo, sg.x0); hi = Math.max(hi, sg.x1); }
  lo = Math.floor(lo); hi = Math.ceil(hi);
  const n = Math.max(1, hi - lo + 1);
  if (n > 20000) return [];
  const cov = new Float64Array(n);
  for (const L of lines) {
    const mark = new Uint8Array(n);
    for (const sg of L.segs) for (let x = Math.max(0, Math.floor(sg.x0) - lo); x <= Math.min(n - 1, Math.ceil(sg.x1) - lo - 1); x++) mark[x] = 1;
    for (let x = 0; x < n; x++) cov[x] += mark[x];
  }
  const t = Math.floor(P.noise * lines.length);
  const cols = [];
  let s = -1;
  for (let x = 0; x <= n; x++) {
    const on = x < n && cov[x] > t;
    if (on && s < 0) s = x;
    if (!on && s >= 0) { cols.push([lo + s, lo + x]); s = -1; }
  }
  return cols;
}

/** Parçanın sütun indeksleri (örtüşme payına göre) */
function segCols(sg, cols, P) {
  const out = [];
  const w = Math.max(1e-6, sg.x1 - sg.x0);
  cols.forEach(([a, b], i) => {
    const ov = Math.min(b, sg.x1) - Math.max(a, sg.x0);
    if (ov > 0 && (ov >= P.straddle * Math.min(w, b - a) || ov >= 0.5 * w)) out.push(i);
  });
  return out;
}
/** Parçanın tek sütunu: en çok örtüşen; hiç örtüşmüyorsa merkeze en yakın */
function bestCol(sg, cols) {
  let best = -1, bo = 0;
  cols.forEach(([a, b], i) => { const ov = Math.min(b, sg.x1) - Math.max(a, sg.x0); if (ov > bo) { bo = ov; best = i; } });
  if (best >= 0) return best;
  const cx = (sg.x0 + sg.x1) / 2;
  let bd = Infinity;
  cols.forEach(([a, b], i) => { const d = cx < a ? a - cx : cx > b ? cx - b : 0; if (d < bd) { bd = d; best = i; } });
  return best;
}

/** Başlık çapalarıyla sütunları düzeltir: aynı sütundaki iki başlık hücresi sütunu böler; boşluktaki başlık sütun açar */
function anchorColumns(cols, header) {
  if (!header) return cols;
  const segs = header.segs;
  let out = cols.map((c) => [...c]);
  // boşluğa düşen başlık hücresi → yeni sütun
  for (const sg of segs) if (!out.some(([a, b]) => Math.min(b, sg.x1) - Math.max(a, sg.x0) > 0)) out.push([sg.x0, sg.x1]);
  out.sort((p, q) => p[0] - q[0]);
  // aynı sütunda birden çok başlık hücresi → hücre aralarının ortasından bölünür
  const res = [];
  for (const [a, b] of out) {
    const inside = segs.filter((sg) => { const ov = Math.min(b, sg.x1) - Math.max(a, sg.x0); return ov > 0.5 * (sg.x1 - sg.x0); }).sort((p, q) => p.x0 - q.x0);
    if (inside.length < 2) { res.push([a, b]); continue; }
    let start = a;
    for (let i = 0; i < inside.length - 1; i++) { const cut = (inside[i].x1 + inside[i + 1].x0) / 2; res.push([start, cut]); start = cut; }
    res.push([start, b]);
  }
  return res;
}

const SECTION_NUM_RE = /^(?:\d+(?:\.\d+)+\.?|\d+[.)]|[IVXLC]+[.)])\s+\p{L}{2}/u;
/**
 * Grup / bölüm başlığı satırı mı: tek dolu hücre (ya da sütunlara taşan tek parça), metin numaralı bölüm başlığı
 * ("2. PANOLAR", "1.3 Kablolar", "IV) Aydınlatma") ya da en az 3 harfli ve küçük harfsiz; önceki satırla aralığı
 * tablo satır adımının ≥ %85'i (kaydırılmış hücre satırları satır adımından daha sık dizilir).
 */
export function isSectionHeading(L, prev, pitch) {
  const texts = (L.cells || []).filter((c) => c.length).map((c) => c.join(' '));
  const one = texts.length === 1 ? texts[0] : L.straddle && L.segs?.length === 1 ? L.segs[0].s : null;
  if (!one) return false;
  if (prev && prev.page === L.page && prev.y - L.y < 0.85 * pitch) return false;
  const s = one.trim();
  if (SECTION_NUM_RE.test(s)) return true;
  return !/\p{Ll}/u.test(s) && (s.match(/\p{Lu}/gu) || []).length >= 3;
}

/** Varsayılan başlık sezgisi: fiyat listesi başlığı (src/prices.js mapHeader ile en az 2 sütun tanınır) */
export const priceHeaderScore = (texts) => mapHeader(texts).known;

/**
 * Metin parçalarından tablo.
 * @param {{page, x, y, w, h, s}[]} items textItemsFromContent çıktıları (birden çok sayfa)
 * @param {object} o PDF_TABLE_DEFAULTS alanları + isHeader(texts) → puan (≥ 2: başlık; varsayılan priceHeaderScore)
 * @returns {{rows: string[][], labels: string[], columns: number[][], header: number, stats: {items, lines, tableLines, rows, merged, dropped, headings, pages}}}
 *   rows: tablo satırları (başlık dahil, belge sırasıyla); labels: satır etiketleri ("s.2 sat.5": sayfa ve sayfadaki satır);
 *   header: başlık satırının rows indeksi (yoksa −1)
 */
export function tableFromItems(items, o = {}) {
  const P = { ...PDF_TABLE_DEFAULTS, ...o };
  const isHeader = typeof o.isHeader === 'function' ? o.isHeader : priceHeaderScore;
  const lines = groupLines(items, P);
  const stats = { items: items.length, lines: lines.length, tableLines: 0, rows: 0, merged: 0, dropped: 0, headings: 0, pages: new Set(items.map((i) => i.page)).size };
  if (!lines.length) return { rows: [], labels: [], columns: [], header: -1, stats };
  // sayfa içi satır numaraları (etiket)
  const perPage = new Map();
  for (const L of lines) { const k = (perPage.get(L.page) || 0) + 1; perPage.set(L.page, k); L.no = k; }
  // başlık satırı: en yüksek puanlı (≥ 2) ilk satır
  let header = null, hs = 1;
  for (const L of lines) { const sc = isHeader(L.segs.map((s) => s.s)); if (sc > hs) { hs = sc; header = L; } }
  // 4) histogram + taşma ayıklaması (en çok 4 tur)
  let cand = lines.filter((L) => L.segs.length >= P.minCells);
  let cols = histogramColumns(cand, P);
  for (let it = 0; it < 4; it++) {
    const ok = cand.filter((L) => L.segs.every((sg) => segCols(sg, cols, P).length <= 1));
    if (ok.length === cand.length || ok.length < 2) break;
    cand = ok;
    cols = histogramColumns(cand, P);
  }
  cols = anchorColumns(cols, header);
  if (!cols.length) return { rows: [], labels: [], columns: [], header: -1, stats };
  // satırları sütunlara yerleştir: ham parçalar tek tek (sütun sınırına dayanan uzun yazı komşu hücreyle birleşmesin)
  for (const L of lines) {
    const parts = cols.map(() => []);
    L.straddle = false;
    for (const it of L.items) {
      const sg = { x0: it.x, x1: it.x + it.w };
      if (segCols(sg, cols, P).length > 1) L.straddle = true;
      const c = bestCol(sg, cols);
      if (c >= 0) parts[c].push(it);
    }
    L.cells = parts.map((ps) => {
      let s = '', x1 = -Infinity;
      for (const it of ps) {
        const gap = it.x - x1;
        s += (s && gap > 0.15 * it.h && !/\s$/.test(s) && !/^\s/.test(it.s) ? ' ' : '') + it.s;
        x1 = Math.max(x1, it.x + it.w);
      }
      s = s.replace(/\s+/g, ' ').trim();
      return s ? [s] : [];
    });
    L.filled = L.cells.filter((c) => c.length).length;
    L.table = !L.straddle && L.filled >= P.minCells;
  }
  // 5) tablo blokları (sayfa başına): satır adımı ortancası
  const steps = [];
  for (let i = 1; i < lines.length; i++) if (lines[i].table && lines[i - 1].table && lines[i].page === lines[i - 1].page) steps.push(lines[i - 1].y - lines[i].y);
  const pitch = median(steps) || 12;
  // anahtar sütunlar (başlık hariç tablo satırlarının ≥ keyFill'inde dolu): soldaki ilk dolu sütun (poz/kod) ve sayısal
  // sütunlar (fiyat). Kaydırılmış hücrenin devam satırı bunları hiç doldurmaz (hücreler üstten hizalıdır).
  const tl = lines.filter((L) => L.table && L !== header);
  const numRe = /^[-+(]?[\d.,\s  ]+%?\)?$/;
  const keyCols = cols.map(() => false);
  let firstKey = true;
  cols.forEach((_, c) => {
    const vals = tl.map((L) => L.cells[c].join(' ')).filter(Boolean);
    if (!tl.length || vals.length / tl.length < P.keyFill) return;
    if (firstKey || vals.filter((v) => numRe.test(v)).length / vals.length >= 0.8) keyCols[c] = true;
    firstKey = false;
  });
  const fills = tl.map((L) => L.filled).sort((a, b) => a - b);
  const typFill = fills.length ? fills[fills.length >> 1] : 0;
  // anahtar sütunlarının tümü dolu satır (poz + fiyat): tek başına da geçerli bir fiyat kalemidir
  const keyFull = (L) => keyCols.some(Boolean) && keyCols.every((k, i) => !k || L.cells[i].length);
  const rows = [], labels = [];
  let headerIdx = -1, prev = null, block = [];
  const flush = () => {
    const n = block.filter((x) => x.L.table).length;
    // tek satırlı blok: grup başlığının hemen altındaki (attached) ve anahtar sütunları dolu satır tutulur
    // (ör. tek kalemli "2. PANOLAR" bölümü); uzak duran tek satırlar (alt bilgi, not) atılır
    const lone = n === 1 && block.length === 1 && block[0].attached && keyFull(block[0].L);
    if (n >= 2 || lone || block.some((x) => x.L === header)) for (const x of block) { rows.push(x.cells); labels.push(x.label); if (x.L === header && headerIdx < 0) headerIdx = rows.length - 1; }
    else stats.dropped += block.length;
    block = [];
  };
  for (const L of lines) {
    const label = `s.${L.page} sat.${L.no}`;
    const near = prev && prev.page === L.page && prev.y - L.y <= P.contGap * Math.max(prev.h, L.h);
    const lastB = block[block.length - 1];
    // grup / bölüm başlığı ("2. PANOLAR", "KABLOLAR"): tek hücreli, numaralı ya da tümü büyük harf ve normal satır adımında
    // (kaydırılmış hücrenin satır aralığı satır adımından dardır) — önceki kalemin hücresine ya da başlığa eklenmez
    const heading = !!prev && L !== header && isSectionHeading(L, prev, pitch);
    // başlığın kaydırılmış hücresi ("Para" / "Birimi"): başlığın hemen altındaki, sayı içermeyen kısa satır
    const headCont = !heading && near && lastB && lastB.L === header && lastB.L === prev && !L.straddle && L.filled > 0 && L.filled < header.filled
      && L.cells.every((c) => !c.length || !numRe.test(c.join(' ')));
    const cont = headCont || (!heading && near && lastB && lastB.L !== header && !L.straddle && L !== header && L.filled > 0
      && (L.filled * 2 <= typFill || !L.table) && !L.cells.some((c, i) => c.length && keyCols[i]) && keyCols.some(Boolean));
    if (cont) {
      // 6) kaydırılmış hücre: önceki satıra eklenir
      const last = block[block.length - 1];
      L.cells.forEach((c, i) => { if (c.length) last.cells[i] = last.cells[i] ? `${last.cells[i]} ${c.join(' ')}` : c.join(' '); });
      stats.merged++;
      prev = L;
      continue;
    }
    if (!L.table && L !== header) { flush(); if (heading) stats.headings++; else stats.dropped++; prev = L; continue; }
    if (prev && block.length && (prev.page !== L.page || prev.y - L.y > P.blockGap * pitch)) flush();
    const attached = !block.length && !!prev && !prev.table && prev !== header && prev.page === L.page && prev.y - L.y <= P.blockGap * pitch;
    block.push({ L, label, attached, cells: L.cells.map((c) => c.join(' ')) });
    prev = L;
  }
  flush();
  // yalnız tablo dışı satırların doldurduğu (çıktıda boş kalan) sütunlar atılır
  const keep = cols.map((_, c) => rows.some((r) => r[c]));
  const outRows = rows.map((r) => r.filter((_, c) => keep[c]));
  stats.tableLines = lines.filter((L) => L.table).length;
  stats.rows = outRows.length;
  return { rows: outRows, labels, columns: cols.filter((_, c) => keep[c]), header: headerIdx, stats };
}

/**
 * PDF baytlarından fiyat tablosu.
 * @param {ArrayBuffer|Uint8Array} data
 * @param {object} pdfjs pdf.js modülü (tarayıcıda src/pdfimport.js loadPdfjs, Node testinde legacy derleme)
 * @param {{pages?: string|number[]}} o pages: '1-3,5' (varsayılan tümü) + tableFromItems seçenekleri
 * @returns {Promise<{rows, labels, columns, header, stats, pageCount: number}>}
 */
export async function readPdfTable(data, pdfjs, o = {}) {
  const pdf = await openPdf(data, pdfjs);
  try {
    const total = pdf.numPages;
    const list = o.pages ? parsePageRange(o.pages, total) : Array.from({ length: total }, (_, i) => i + 1);
    const items = [];
    for (const p of list) {
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();
      items.push(...textItemsFromContent(tc.items, p));
      page.cleanup?.();
    }
    return { ...tableFromItems(items, o), pageCount: total };
  } finally { await closePdf(pdf); }
}

/** Türkçe sayı yazımı (binlik nokta, ondalık virgül) — PDF fiyat listesi */
const trNum = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '' : (+v).toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: d }));

/**
 * Fiyat listesini tablo PDF'i olarak yazar (A4 yatay; sayfa üst/alt bilgisi, her sayfada yinelenen başlık, kaydırılmış
 * hücreler). Kendi örnek PDF'lerimiz (FIYATAL sihirbazındaki kurgusal örnek ve testler) bununla üretilir.
 * @param {{name, items}} list
 * @param {{title?: string, note?: string}} o
 * @returns {Promise<Uint8Array>}
 */
export async function priceListPdf(list, { title = null, note = '' } = {}) {
  const name = title || list?.name || 'Fiyat listesi';
  const D = new PdfDoc({ W: 297, H: 210, margin: [14, 12, 16, 12], header: `VoltCAD — ${name}`, footer: 'Birim fiyat listesi', title: name });
  D.heading(name, 1);
  if (note) D.para(note, 8.5);
  const [head, ...body] = priceListRows(list);
  const W = [22, 70, 12, 22, 14, 12, 14, 26, 34, 24];
  const right = new Set([3, 5, 6]);
  const cols = head.map((t, i) => ({ t, w: W[i] || 20, align: right.has(i) ? 'right' : 'left' }));
  const rows = body.map((r) => r.map((v, i) => (i === 3 ? trNum(v, 4) : i === 5 || i === 6 ? trNum(v, 2) : String(v ?? ''))));
  D.table(cols, rows, { pt: 7.5 });
  return D.build();
}
