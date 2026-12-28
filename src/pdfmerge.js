// PDF birleştirici (Ü8A tek tık proje dosyası). VoltCAD'in kendi ürettiği PDF'leri (src/pdf.js buildPdf: klasik xref tablosu,
// nesne akışı yok, doğrudan /Length) tek bir PDF'te arka arkaya ekler; yeni ana hat (yer imleri) ve iç bağlantılar ekler.
//
// Kapsam ve sınırlar (bilinçli):
//   - Desteklenen girdi: "N G obj … endobj" düz nesneler, akışlarda doğrudan ya da dolaylı (N 0 R) /Length. Şifreli PDF,
//     nesne akışı (/ObjStm) ve xref akışı (/XRefStm, /Type /XRef) REDDEDİLİR (hata fırlatılır): çağıran bu dosyayı birleşik
//     PDF'e katmaz, yalnız ZIP'e koyar.
//   - Sayfa ağacı yaprakları sırayla alınır; ara /Pages düğümlerinden miras kalan /Resources /MediaBox /Rotate sayfaya kopyalanır.
//   - Kaynak belgelerin katalog, /Pages ve /Info nesneleri atılır; kaynak ana hatları (yer imleri) yeni ana hatta alt düzey
//     olarak KOPYALANMAZ (başlık + ilk sayfa yer imi eklenir). Yetim kalan eski ana hat nesneleri dosyada kalabilir (zararsız).
//   - PDF/A uygunluğu İDDİA EDİLMEZ (gömülü yazı tipi, XMP ve OutputIntent yok).
import { t } from './i18n.js';

const latin1 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return s; };
const enc = (s) => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 0xff; return u; };

/** Sözlük metninde anahtar değeri (basit; iç içe sözlük / dizi değerleri için kullanılmaz) */
function refOf(dict, key) { const m = new RegExp(`/${key}\\s+(\\d+)\\s+(\\d+)\\s+R`).exec(dict); return m ? +m[1] : null; }
function refsArray(dict, key) {
  const m = new RegExp(`/${key}\\s*\\[([^\\]]*)\\]`).exec(dict);
  if (!m) return [];
  return [...m[1].matchAll(/(\d+)\s+(\d+)\s+R/g)].map((x) => +x[1]);
}
/** /Key değerinin ham metni (sözlük << >>, dizi [ ], başvuru N G R ya da tek belirteç) */
export function rawValue(dict, key) {
  const re = new RegExp(`/${key}(?![A-Za-z0-9])\\s*`, 'g');
  let m;
  while ((m = re.exec(dict))) {
    // anahtar konumunda mı (değer değil): önceki anlamlı karakter < ya da bir değer sonu olmalı — basit kabul
    let i = re.lastIndex;
    const c = dict[i];
    if (c === '<' && dict[i + 1] === '<') {
      let depth = 0, j = i;
      for (; j < dict.length - 1; j++) {
        if (dict[j] === '<' && dict[j + 1] === '<') { depth++; j++; } else if (dict[j] === '>' && dict[j + 1] === '>') { depth--; j++; if (!depth) break; }
      }
      return dict.slice(i, j + 1);
    }
    if (c === '[') {
      let depth = 0, j = i;
      for (; j < dict.length; j++) { if (dict[j] === '[') depth++; else if (dict[j] === ']') { depth--; if (!depth) break; } }
      return dict.slice(i, j + 1);
    }
    const r = /^(\d+\s+\d+\s+R|[^\s/<>[\]()]+|\/[^\s/<>[\]()]+)/.exec(dict.slice(i));
    return r ? r[1] : null;
  }
  return null;
}

/**
 * PDF ayrıştırma (yalnız yukarıdaki kapsam). Dönüş: {objects: Map(no → {dict, stream: Uint8Array|null}), root, info, pages: [no], version}
 * @param {Uint8Array|ArrayBuffer} bytes
 */
export function parsePdf(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const s = latin1(u8);
  if (!s.startsWith('%PDF-')) throw new Error(t('PDF değil'));
  const version = (/^%PDF-(\d\.\d)/.exec(s) || [])[1] || '1.4';
  const objects = new Map();
  const pendingLen = [];
  const re = /(\d+)\s+(\d+)\s+obj\b/g;
  const endsAt = (i) => /^\s{0,4}endstream/.test(s.slice(i, i + 13)); // akış verisinden hemen sonra endstream gelmeli
  let m;
  while ((m = re.exec(s))) {
    const num = +m[1];
    const start = re.lastIndex;
    const sIdx = s.indexOf('stream', start), eIdx = s.indexOf('endobj', start);
    if (eIdx < 0) throw new Error(t('PDF dosyası bozuk (nesne sonu yok: endobj)'));
    if (sIdx >= 0 && sIdx < eIdx && /^stream\r?\n/.test(s.slice(sIdx, sIdx + 8))) {
      const dict = s.slice(start, sIdx).trim();
      let dataStart = sIdx + 6;
      if (s[dataStart] === '\r') dataStart++;
      if (s[dataStart] === '\n') dataStart++;
      const lenRef = /\/Length\s+(\d+)\s+(\d+)\s+R\b/.exec(dict); // önce dolaylı biçim ("12 0 R" doğrudan 12 sanılmasın)
      const lenDirect = lenRef ? null : /\/Length\s+(\d+)/.exec(dict);
      let len;
      if (lenDirect) {
        len = +lenDirect[1];
        if (!endsAt(dataStart + len)) throw new Error(t('Bozuk PDF: akış uzunluğu yanlış'));
      } else if (lenRef) {
        // dolaylı uzunluk: "endstream" araması (yalnız doğrudan uzunluk yoksa); sonra uzunluk nesnesiyle doğrulanır
        const es = s.indexOf('endstream', dataStart);
        if (es < 0) throw new Error(t('Bozuk PDF: endstream yok'));
        len = es - dataStart;
        if (s[dataStart + len - 1] === '\n') len--;
        if (s[dataStart + len - 1] === '\r') len--;
        pendingLen.push({ num, ref: +lenRef[1], dataStart });
      } else throw new Error(t('Akış uzunluğu yok'));
      const end = s.indexOf('endobj', dataStart + len);
      if (end < 0) throw new Error(t('PDF dosyası bozuk (nesne sonu yok: endobj)'));
      objects.set(num, { dict, stream: u8.slice(dataStart, dataStart + len) });
      re.lastIndex = end + 6;
    } else {
      objects.set(num, { dict: s.slice(start, eIdx).trim(), stream: null });
      re.lastIndex = eIdx + 6;
    }
  }
  for (const p of pendingLen) {
    const L = objects.get(p.ref);
    const n = L ? +L.dict : NaN;
    if (!(Number.isFinite(n) && n >= 0 && endsAt(p.dataStart + n))) throw new Error(t('Bozuk PDF: akış uzunluğu yanlış'));
    objects.get(p.num).stream = u8.slice(p.dataStart, p.dataStart + n);
  }
  if (/\/Encrypt\b/.test(s.slice(s.lastIndexOf('trailer') >= 0 ? s.lastIndexOf('trailer') : 0))) throw new Error(t('Şifreli PDF desteklenmez'));
  for (const o of objects.values()) if (/\/Type\s*\/(ObjStm|XRef)\b/.test(o.dict)) throw new Error(t('Nesne / xref akışlı PDF desteklenmez'));
  const tIdx = s.lastIndexOf('trailer');
  const trailer = tIdx >= 0 ? s.slice(tIdx, s.indexOf('startxref', tIdx) > 0 ? s.indexOf('startxref', tIdx) : undefined) : '';
  const root = refOf(trailer, 'Root');
  const info = refOf(trailer, 'Info');
  if (root == null || !objects.has(root)) throw new Error(t('PDF kataloğu bulunamadı'));
  const pagesRoot = refOf(objects.get(root).dict, 'Pages');
  if (pagesRoot == null || !objects.has(pagesRoot)) throw new Error(t('PDF sayfa ağacı bulunamadı'));
  const pages = [], inherit = new Map(), treeNodes = new Set();
  const INH = ['Resources', 'MediaBox', 'CropBox', 'Rotate'];
  const walk = (no, inh, depth) => {
    if (depth > 64) throw new Error(t('Sayfa ağacı çok derin'));
    const o = objects.get(no);
    if (!o) return;
    if (/\/Type\s*\/Pages\b/.test(o.dict)) {
      treeNodes.add(no);
      const next = { ...inh };
      for (const k of INH) { const v = rawValue(o.dict, k); if (v != null) next[k] = v; }
      for (const k of refsArray(o.dict, 'Kids')) walk(k, next, depth + 1);
    } else { pages.push(no); inherit.set(no, inh); }
  };
  walk(pagesRoot, {}, 0);
  return { objects, root, info, pagesRoot, pages, inherit, treeNodes, version };
}

/** PDF sayfa sayısı (ayrıştırılamazsa null) */
export function pdfPageCount(bytes) { try { return parsePdf(bytes).pages.length; } catch { return null; } }

const pdfUtf16 = (s) => `<FEFF${[...String(s ?? '')].flatMap((c) => { const u = c.codePointAt(0); return u > 0xffff ? [0xd800 + ((u - 0x10000) >> 10), 0xdc00 + ((u - 0x10000) & 0x3ff)] : [u]; }).map((u) => u.toString(16).padStart(4, '0')).join('').toUpperCase()}>`;
const num = (v) => (Math.round(v * 100) / 100).toString();

/**
 * PDF'leri birleştirir.
 * @param {{bytes: Uint8Array, title?: string, outline?: boolean}[]} docs  sırayla eklenecek belgeler (title: yer imi başlığı)
 * @param {{title?: string, links?: {page: number, rect: number[], dest: number}[], outline?: {title, page, children?}[]}} o
 *   links: birleşik belgede page. sayfaya (0'dan) dest. sayfaya giden bağlantı (rect: pt, sol-alt / sağ-üst)
 *   outline: verilirse belgelerin başlıklarından üretilen ana hattın yerine geçer
 * @returns {{bytes: Uint8Array, starts: number[], pageCount: number}}
 */
export function mergePdfs(docs, o = {}) {
  const parsed = docs.map((d) => parsePdf(d.bytes));
  const out = []; // [{num, dict, stream}]
  let next = 4; // 1 katalog, 2 sayfalar, 3 bilgi
  const pageNums = [], starts = [];
  for (const P of parsed) {
    const map = new Map();
    const drop = new Set([P.root, ...(P.info != null ? [P.info] : []), ...P.treeNodes]);
    for (const no of P.objects.keys()) if (!drop.has(no)) map.set(no, next++);
    const rw = (txt) => txt.replace(/(\d+)\s+(\d+)\s+R\b/g, (all, a) => (map.has(+a) ? `${map.get(+a)} 0 R` : drop.has(+a) ? (+a === P.pagesRoot || P.treeNodes.has(+a) ? '2 0 R' : 'null') : 'null'));
    starts.push(pageNums.length);
    const pageSet = new Set(P.pages);
    for (const [no, obj] of P.objects) {
      if (drop.has(no)) continue;
      let dict = rw(obj.dict);
      if (pageSet.has(no)) {
        dict = dict.replace(/\/Parent\s+(\d+\s+0\s+R|null)/, '/Parent 2 0 R');
        const inh = P.inherit.get(no) || {};
        const add = Object.entries(inh).filter(([k]) => rawValue(obj.dict, k) == null).map(([k, v]) => ` /${k} ${rw(v)}`).join('');
        if (add) dict = dict.replace(/>>\s*$/, `${add} >>`);
      }
      out.push({ num: map.get(no), dict, stream: obj.stream });
    }
    for (const p of P.pages) pageNums.push(map.get(p));
  }
  const total = pageNums.length;
  const byNum = new Map(out.map((x) => [x.num, x]));
  // iç bağlantılar
  const annByPage = new Map();
  for (const l of o.links || []) {
    if (!(Number.isInteger(l.page) && l.page >= 0 && l.page < total && Number.isInteger(l.dest) && l.dest >= 0 && l.dest < total)) continue;
    if (!(Array.isArray(l.rect) && l.rect.length === 4 && l.rect.every(Number.isFinite))) continue;
    const an = next++;
    out.push({ num: an, dict: `<< /Type /Annot /Subtype /Link /Rect [${l.rect.map(num).join(' ')}] /Border [0 0 0] /H /I /Dest [${pageNums[l.dest]} 0 R /XYZ null null null] >>`, stream: null });
    (annByPage.get(l.page) || annByPage.set(l.page, []).get(l.page)).push(an);
  }
  for (const [pi, list] of annByPage) {
    const pg = byNum.get(pageNums[pi]);
    const refs = list.map((a) => `${a} 0 R`).join(' ');
    if (/\/Annots\s*\[/.test(pg.dict)) pg.dict = pg.dict.replace(/\/Annots\s*\[/, `/Annots [${refs} `);
    else if (/\/Annots\s+\d+\s+0\s+R/.test(pg.dict)) { /* dolaylı Annots dizisi: bağlantı eklenmez (VoltCAD PDF'lerinde olmaz) */ }
    else pg.dict = pg.dict.replace(/>>\s*$/, ` /Annots [${refs}] >>`);
  }
  // ana hat
  const okNode = (x) => x && Number.isInteger(x.page) && x.page >= 0 && x.page < total;
  const tree = (o.outline || docs.map((d, i) => ({ title: d.title || `#${i + 1}`, page: starts[i] }))).filter((x, i) => okNode(x) && (o.outline || parsed[i].pages.length > 0));
  let olRoot = 0;
  if (tree.length) {
    olRoot = next++;
    const number = (items, parent) => items.filter(okNode).map((x) => { const node = { x, num: next++, parent }; node.kids = number(x.children || [], node.num); return node; });
    const top = number(tree, olRoot);
    const count = (nodes) => nodes.reduce((c, n) => c + 1 + count(n.kids), 0);
    out.push({ num: olRoot, dict: `<< /Type /Outlines /First ${top[0].num} 0 R /Last ${top[top.length - 1].num} 0 R /Count ${count(top)} >>`, stream: null });
    const write = (nodes) => nodes.forEach((n, i) => {
      const k = n.kids;
      out.push({ num: n.num, dict: `<< /Title ${pdfUtf16(n.x.title)} /Parent ${n.parent} 0 R${i ? ` /Prev ${nodes[i - 1].num} 0 R` : ''}${i < nodes.length - 1 ? ` /Next ${nodes[i + 1].num} 0 R` : ''}${k.length ? ` /First ${k[0].num} 0 R /Last ${k[k.length - 1].num} 0 R /Count ${count(k)}` : ''} /Dest [${pageNums[n.x.page]} 0 R /XYZ null null null] >>`, stream: null });
      write(k);
    });
    write(top);
  }
  out.push({ num: 1, dict: `<< /Type /Catalog /Pages 2 0 R${olRoot ? ` /Outlines ${olRoot} 0 R /PageMode /UseOutlines` : ''} >>`, stream: null });
  out.push({ num: 2, dict: `<< /Type /Pages /Kids [${pageNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${total} >>`, stream: null });
  out.push({ num: 3, dict: `<< /Title ${pdfUtf16(o.title || 'VoltCAD')} /Creator (VoltCAD) /Producer (VoltCAD) >>`, stream: null });
  out.sort((a, b) => a.num - b.num);
  // yaz
  const parts = [], offsets = [];
  let pos = 0;
  const push = (b) => { parts.push(b); pos += b.length; };
  const maxV = parsed.reduce((m, p) => (p.version > m ? p.version : m), '1.4');
  push(enc(`%PDF-${maxV}\n%\xe2\xe3\xcf\xd3\n`));
  for (const x of out) {
    offsets[x.num] = pos;
    if (x.stream) {
      const d = x.dict.replace(/\/Length\s+\d+(\s+\d+\s+R|\s+null)?/, `/Length ${x.stream.length}`);
      push(enc(`${x.num} 0 obj\n${d}\nstream\n`)); push(x.stream); push(enc('\nendstream\nendobj\n'));
    } else push(enc(`${x.num} 0 obj\n${x.dict}\nendobj\n`));
  }
  const size = next;
  const xref = pos;
  let xr = `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let i = 1; i < size; i++) xr += offsets[i] != null ? `${String(offsets[i]).padStart(10, '0')} 00000 n \n` : '0000000000 65535 f \n';
  push(enc(xr));
  push(enc(`trailer\n<< /Size ${size} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`));
  const bytes = new Uint8Array(pos);
  let k = 0;
  for (const p of parts) { bytes.set(p, k); k += p.length; }
  return { bytes, starts, pageCount: total };
}
