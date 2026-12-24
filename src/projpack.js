// Tek tık proje dosyası (Ü8A, PROJEPAKET): çizim, paftalar, hesap raporları, metraj / keşif ve revizyon listesini düzenli
// klasörlü tek bir ZIP'te ve / veya dizinli, yer imli tek bir birleşik PDF'te toplar. Saf mantık (DOM yok); arayüz
// src/ext/projpack.js. Belge: docs/features/projpack.md
//
// Paket yapısı (klasör adları çıktı dilinde, ASCII'ye katlanmış):
//   00_DIZIN.pdf            kapak + dizin (dosya listesi, sayfa aralıkları) + revizyon listesi
//   00_DIZIN.csv            dizin tablosu (Excel)
//   manifest.json           şema, proje bilgisi, her dosyanın boyutu ve SHA-256 özeti (bütünlük denetimi)
//   01_Cizim/ … 07_Diger/   bölüm klasörleri (PACK_SECTIONS)
//   <proje>_proje_dosyasi.pdf  birleşik PDF (dizin + tüm PDF'ler; isteğe bağlı)
// PDF/A uygunluğu iddia edilmez (bkz. src/pdfmerge.js).

import { zipSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { PdfDoc } from './pdfdoc.js';
import { mergePdfs, parsePdf } from './pdfmerge.js';
import { tOut, N_, fmtNumOut } from './i18n.js';
import { csvRow } from './csvout.js';
import { dateOut } from './i18nout.js';

export const PACK_SCHEMA = 'voltcad.projepaket/1';

/** Bölümler: sıra, klasör ön eki, başlık (çıktı dilinde tOut ile) */
export const PACK_SECTIONS = Object.freeze([
  { key: 'drawing', no: '01', label: N_('Çizim') },
  { key: 'sheets', no: '02', label: N_('Paftalar') },
  { key: 'calc', no: '03', label: N_('Hesaplar') },
  { key: 'reports', no: '04', label: N_('Raporlar') },
  { key: 'boq', no: '05', label: N_('Metraj ve keşif') },
  { key: 'revisions', no: '06', label: N_('Revizyonlar') },
  { key: 'other', no: '07', label: N_('Diğer') },
]);
const SECTION = new Map(PACK_SECTIONS.map((s) => [s.key, s]));

const FOLD = { ç: 'c', Ç: 'C', ğ: 'g', Ğ: 'G', ı: 'i', İ: 'I', ö: 'o', Ö: 'O', ş: 's', Ş: 'S', ü: 'u', Ü: 'U', â: 'a', Â: 'A', î: 'i', Î: 'I', û: 'u', Û: 'U' };
/** Dosya / klasör adı: Türkçe ve aksanlı Latin harfler ASCII'ye katlanır, öteki yazılar korunur, yasak karakterler '_' olur (Windows yerleşik ZIP uyumu) */
export function safeName(s, max = 80) {
  let x = String(s ?? '').replace(/[çÇğĞıİöÖşŞüÜâÂîÎûÛ]/g, (c) => FOLD[c]);
  x = x.normalize('NFKD').replace(/(\p{Script=Latin})[\u0300-\u036f]+/gu, '$1').normalize('NFC');
  // Kiril, Arapça, CJK … harfler korunur (ZIP'te UTF-8 işaretli ad): yoksa "Расчёты" ve "Щит" klasör / dosyaları hep "dosya" olurdu
  x = x.replace(/[^\p{L}\p{M}\p{N}_.\- ]+/gu, '_').replace(/\s+/g, '_').replace(/_+/g, '_').replace(/^[_.]+|[_.]+$/g, '');
  return (x || 'dosya').slice(0, max).replace(/[\ud800-\udbff]$/, '');
}
export const sectionDir = (key) => { const s = SECTION.get(key) || SECTION.get('other'); return `${s.no}_${safeName(tOut(s.label), 40)}`; };

const MIME_KIND = [[/pdf/, 'PDF'], [/dxf/, 'DXF'], [/csv/, 'CSV'], [/spreadsheet|xlsx/, 'XLSX'], [/json/, 'JSON'], [/zip|vcad/, 'VCAD']];
const kindOf = (f) => { const ext = /\.([a-z0-9]+)$/i.exec(f.name)?.[1]?.toUpperCase(); if (ext) return ext; for (const [re, k] of MIME_KIND) if (re.test(f.mime || '')) return k; return '—'; };
const toBytes = (d) => (d instanceof Uint8Array ? d : d instanceof ArrayBuffer ? new Uint8Array(d) : ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : strToU8(String(d ?? '')));

/** SHA-256 (onaltılık). WebCrypto yoksa null */
export async function sha256Hex(u8) {
  const c = globalThis.crypto?.subtle;
  if (!c) return null;
  const h = new Uint8Array(await c.digest('SHA-256', u8));
  return [...h].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Bölüm dosyalarını paket yollarına yerleştirir (bölüm sırası, bölüm içinde ekleme sırası; aynı ad → _2, _3).
 * @param {{section: string, name: string, data: any, mime?: string, title?: string}[]} files
 * @returns {{path, dir, name, section, title, mime, kind, bytes: Uint8Array, isPdf: boolean}[]}
 */
export function placeFiles(files) {
  const order = new Map(PACK_SECTIONS.map((s, i) => [s.key, i]));
  const list = (files || []).filter((f) => f && f.name && f.data != null).map((f, i) => ({ f, i, sec: order.has(f.section) ? f.section : 'other' }));
  list.sort((a, b) => order.get(a.sec) - order.get(b.sec) || a.i - b.i);
  const taken = new Set(['00_dizin.pdf', '00_dizin.csv', 'manifest.json']);
  return list.map(({ f, sec }) => {
    const dir = sectionDir(sec);
    const m = /^(.*?)(\.[A-Za-z0-9]{1,6})?$/.exec(String(f.name));
    const stem = safeName(m[1], 70), ext = (m[2] || '').toLowerCase();
    let name = stem + ext, k = 2;
    while (taken.has(`${dir}/${name}`.toLowerCase())) name = `${stem}_${k++}${ext}`;
    taken.add(`${dir}/${name}`.toLowerCase());
    const bytes = toBytes(f.data);
    const isPdf = bytes.length > 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
    return { path: `${dir}/${name}`, dir, name, section: sec, title: String(f.title || name), mime: f.mime || '', kind: kindOf({ name, mime: f.mime }), bytes, isPdf };
  });
}

const fmtSize = (n) => (n >= 1048576 ? `${fmtNumOut(n / 1048576, 1)} MB` : n >= 1024 ? `${(n / 1024).toFixed(0)} kB` : `${n} B`);

/** Dizin satırları (pages: birleşik PDF'teki sayfa aralığı, yoksa PDF'in kendi sayfa sayısı) */
export function indexRows(placed, { starts = null } = {}) {
  return placed.map((p, i) => ({
    no: i + 1, section: p.section, sectionLabel: tOut((SECTION.get(p.section) || SECTION.get('other')).label), path: p.path, title: p.title, kind: p.kind, size: p.bytes.length,
    pages: p.pages ?? null, from: starts && p.mergedAt != null ? p.mergedAt + 1 : null, to: starts && p.mergedAt != null && p.pages ? p.mergedAt + p.pages : null, sha256: p.sha256 || null,
  }));
}

/** Dizin CSV'si (; ayraçlı, BOM'lu) */
export function indexCsv(rows, meta = {}) {
  const head = [tOut('No'), tOut('Bölüm'), tOut('Dosya'), tOut('Başlık'), tOut('Tür'), tOut('Sayfa'), tOut('Birleşik PDF sayfaları'), tOut('Boyut (bayt)'), 'SHA-256'];
  const lines = [[tOut('Proje'), meta.project || ''], [tOut('Tarih'), dateOut(meta.date)], [], head,
    ...rows.map((r) => [r.no, r.sectionLabel, r.path, r.title, r.kind, r.pages ?? '', r.from ? `${r.from}–${r.to}` : '', r.size, r.sha256 || ''])];
  return '\ufeff' + lines.map((l) => csvRow(l)).join('\r\n') + '\r\n';
}

/** manifest.json nesnesi */
export function manifest(meta, rows, { combined = null } = {}) {
  return {
    schema: PACK_SCHEMA,
    created: meta.created || new Date().toISOString(),
    generator: 'VoltCAD',
    project: { name: meta.project || '', location: meta.location || '', owner: meta.owner || '', author: meta.author || '', date: meta.date || '', revision: meta.revision || '' },
    files: rows.map((r) => ({ path: r.path, section: r.section, title: r.title, type: r.kind, bytes: r.size, pages: r.pages, sha256: r.sha256 })),
    combinedPdf: combined,
    notes: [tOut('Bu paket VoltCAD ile derlenmiştir; içeriğin doğruluğu ve onayı proje müellifinin sorumluluğundadır.')],
  };
}

// ---------------------------------------------------------------- dizin PDF'i (elle yerleşim: bağlantı dikdörtgenleri bilinir)
const PT = 72 / 25.4;
const W = 210, H = 297, ML = 18, MR = 15, MT = 20, MB = 20;

/**
 * Kapak + dizin + revizyon listesi PDF'i.
 * @param {object} meta {project, location, owner, author, date, revision, note}
 * @param {object[]} rows indexRows
 * @param {object[]} revisions [{rev, date, desc, by, checked, approved}]
 * @param {{mergedOffset?: number}} o mergedOffset: birleşik PDF'te dizinden sonra gelen ilk sayfa (bağlantılar için)
 * @returns {Promise<{bytes: Uint8Array, pageCount: number, links: {page, rect, row}[]}>}
 */
export async function buildIndexPdf(meta, rows, revisions = [], o = {}) {
  const D = new PdfDoc({ W, H, margin: [MT, MR, MB, ML], title: tOut('Proje dosyası — {p}', { p: meta.project || '' }), header: (tOut('VoltCAD — Proje dosyası') + (meta.project ? ' — ' + meta.project : '')).slice(0, 120), footer: tOut('Bu paket VoltCAD ile derlenmiştir; içeriğin doğruluğu ve onayı proje müellifinin sorumluluğundadır.') });
  const links = [];
  // kapak
  D.space(30);
  D.para(tOut('PROJE DOSYASI'), 22, { bold: true, gap: 4 });
  D.para(meta.project || tOut('(proje adı girilmedi)'), 16, { bold: true, gap: 10 });
  D.kv([
    [tOut('Yer / ada-parsel'), meta.location || '—'], [tOut('Yapı sahibi / işveren'), meta.owner || '—'], [tOut('Hazırlayan'), meta.author || '—'],
    [tOut('Tarih'), dateOut(meta.date) || '—'], [tOut('Son revizyon'), meta.revision || '—'], [tOut('Dosya sayısı'), String(rows.length)],
  ], 10.5, 55);
  if (meta.note) D.para(meta.note, 10);
  D.space(6);
  D.para(tOut('Bu paket VoltCAD ile derlenmiştir; içeriğin doğruluğu ve onayı proje müellifinin sorumluluğundadır.'), 8.5, { color: '0.4 0.4 0.45' });
  // dizin
  D.newPage();
  D.heading(tOut('Dizin'), 1);
  const cols = [{ t: tOut('No'), w: 9 }, { t: tOut('Bölüm'), w: 30 }, { t: tOut('Başlık / dosya'), w: 95 }, { t: tOut('Tür'), w: 13 }, { t: tOut('Sayfa'), w: 30 }];
  const data = rows.map((r) => {
    const pages = r.from ? (r.to > r.from ? `${r.from}–${r.to}` : String(r.from)) : r.pages ? tOut('{n} s.', { n: r.pages }) : '—';
    return {
      cells: [String(r.no), r.sectionLabel, `${r.title}\n${r.path}  ·  ${fmtSize(r.size)}`, r.kind, pages],
      colors: [null, null, r.from ? '0.05 0.25 0.6' : null],
    };
  });
  // Sayfa aralıklarının değişmesi dizinin sayfa sayısını değiştirmesin.
  D.table(cols, data, { pt: 8, fixed: true, onPart(i, page, rect) {
    const r = rows[i];
    if (r.from) links.push({ page, rect: rect.map((v) => v * PT), dest: r.from - 1, row: r.no });
  } });
  if (rows.some((r) => r.from)) D.para(tOut('Sayfa numaraları birleşik PDF içindir; satıra tıklayınca ilgili sayfaya gidilir.'), 8, { color: '0.4 0.4 0.45' });
  else D.para(tOut('Dosyalar ZIP paketinde yukarıdaki klasörlerdedir.'), 8, { color: '0.4 0.4 0.45' });
  // revizyonlar
  const revs = (revisions || []).filter((r) => r && typeof r === 'object');
  D.heading(tOut('Revizyon listesi'), 2);
  if (revs.length) {
    D.table([{ t: tOut('Rev.'), w: 12 }, { t: tOut('Tarih'), w: 22 }, { t: tOut('Açıklama'), w: 70 }, { t: tOut('Hazırlayan'), w: 28 }, { t: tOut('Kontrol'), w: 26 }, { t: tOut('Onay'), w: 22 }],
      revs.map((r) => [r.rev, dateOut(r.date), r.desc, r.by, r.checked, r.approved].map((v) => String(v ?? ''))), { pt: 8 });
  } else D.para(tOut('Revizyon kaydı yok (REVIZYON komutuyla eklenir).'), 9);
  const bytes = await D.build();
  return { bytes, pageCount: D.pages.length, links };
}

/**
 * Paketi kurar.
 * @param {{meta: object, files: object[], revisions?: object[], zip?: boolean, combined?: boolean, mtime?: Date}} o
 * @returns {Promise<{zip: Uint8Array|null, pdf: Uint8Array|null, rows: object[], warnings: string[], manifest: object, pdfName: string, zipName: string}>}
 */
export async function buildProjectPackage({ meta = {}, files = [], revisions = [], zip = true, combined = true, mtime = null } = {}) {
  const warnings = [];
  const placed = placeFiles(files);
  for (const p of placed) p.sha256 = await sha256Hex(p.bytes);
  // sayfa sayıları ve birleştirilebilirlik
  for (const p of placed) {
    if (!p.isPdf) continue;
    try { p.pages = parsePdf(p.bytes).pages.length; p.mergeable = true; } catch (err) { p.pages = null; p.mergeable = false; warnings.push(tOut('{f}: birleşik PDF\'e eklenemedi ({m}); yalnız ZIP\'te', { f: p.path, m: err.message })); }
  }
  const stem = safeName(meta.project || 'proje', 60);
  const pdfName = `${stem}_${safeName(tOut('proje_dosyasi'), 30)}.pdf`;
  const zipName = `${stem}_${safeName(tOut('proje_dosyasi'), 30)}.zip`;
  let pdf = null, starts = null;
  const toMerge = combined ? placed.filter((p) => p.isPdf && p.mergeable && p.pages > 0) : [];
  // dizin sayfa sayısı sabitlenene kadar yinele (dizin uzadıkça sayfa numaraları kayar)
  let idx = null;
  if (combined && toMerge.length) {
    let guess = 2;
    for (let it = 0; it < 4; it++) {
      let at = guess;
      for (const p of toMerge) { p.mergedAt = at; at += p.pages; }
      idx = await buildIndexPdf(meta, indexRows(placed, { starts: true }), revisions);
      if (idx.pageCount === guess) break;
      guess = idx.pageCount;
    }
    try {
      const m = mergePdfs([{ bytes: idx.bytes, title: tOut('Kapak ve dizin') }, ...toMerge.map((p) => ({ bytes: p.bytes, title: `${(SECTION.get(p.section) ? tOut(SECTION.get(p.section).label) : '')} — ${p.title}` }))], {
        title: tOut('Proje dosyası — {p}', { p: meta.project || '' }),
        links: idx.links.map((l) => ({ page: l.page, rect: l.rect, dest: l.dest })),
        outline: [{ title: tOut('Kapak ve dizin'), page: 0 }, ...PACK_SECTIONS.map((s) => {
          const kids = toMerge.filter((p) => p.section === s.key).map((p) => ({ title: p.title, page: p.mergedAt }));
          return kids.length ? { title: tOut(s.label), page: kids[0].page, children: kids } : null;
        }).filter(Boolean)],
      });
      pdf = m.bytes; starts = m.starts;
    } catch (err) {
      warnings.push(tOut('Birleşik PDF oluşturulamadı: {m}', { m: err.message }));
      for (const p of placed) p.mergedAt = null;
      pdf = null;
    }
  }
  if (!pdf) for (const p of placed) p.mergedAt = null;
  const rows = indexRows(placed, { starts: pdf ? true : null });
  if (!pdf || !idx) idx = await buildIndexPdf(meta, rows, revisions);
  const man = manifest(meta, rows, { combined: pdf ? { name: pdfName, pages: parsePdf(pdf).pages.length, sha256: await sha256Hex(pdf) } : null });
  let zipBytes = null;
  if (zip) {
    const t0 = mtime instanceof Date ? mtime : new Date();
    const entries = {
      '00_DIZIN.pdf': [idx.bytes, { level: 0, mtime: t0 }],
      '00_DIZIN.csv': [strToU8(indexCsv(rows, meta)), { level: 6, mtime: t0 }],
      'manifest.json': [strToU8(JSON.stringify(man, null, 2) + '\n'), { level: 6, mtime: t0 }],
    };
    for (const p of placed) entries[p.path] = [p.bytes, { level: p.isPdf || /^(VCAD|ZIP|XLSX)$/.test(p.kind) ? 0 : 6, mtime: t0 }];
    if (pdf) entries[pdfName] = [pdf, { level: 0, mtime: t0 }];
    zipBytes = zipSync(entries);
  }
  return { zip: zipBytes, pdf, rows, warnings, manifest: man, pdfName, zipName, index: idx.bytes, starts };
}

// ---------------------------------------------------------------- bölüm seçimi tercihi
/**
 * Kayıtlı tercihten başlangıç seçimi. Tercih yalnız varsayılandan sapmaları tutar ({on, off}); hiçbir listede olmayan bölüm
 * (yeni kayıtlı ya da önceki pakette verisi olmadığı için kapalı olan) kendi defaultOn değerine uyar.
 * @param {{part: {key, defaultOn?}, ok: boolean}[]} parts
 * @returns {Set<string>}
 */
export function selectedParts(parts, pref = {}) {
  const on = Array.isArray(pref?.on) ? pref.on : [], off = Array.isArray(pref?.off) ? pref.off : [];
  return new Set(parts.filter((x) => x.ok && (on.includes(x.part.key) || (x.part.defaultOn !== false && !off.includes(x.part.key)))).map((x) => x.part.key));
}
/** Onaylanan seçimden yeni tercih: yalnız o an seçilebilen bölümler güncellenir, diğerlerinin önceki tercihi korunur */
export function mergePartPref(parts, sel, pref = {}) {
  const avail = new Set(parts.filter((x) => x.ok).map((x) => x.part.key));
  const keep = (l) => (Array.isArray(l) ? l.filter((k) => !avail.has(k)) : []);
  const on = keep(pref?.on), off = keep(pref?.off);
  for (const { part, ok } of parts) {
    if (!ok) continue;
    const def = part.defaultOn !== false, cur = sel.has(part.key);
    if (cur && !def) on.push(part.key); else if (!cur && def) off.push(part.key);
  }
  return { on, off };
}
