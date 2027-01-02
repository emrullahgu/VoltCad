// DWG yazma öz denetimi: kaynak DXF envanteri ↔ yazılan DWG'nin aynı LibreDWG WASM ile yeniden okunmuş envanteri.
// Karşılaştırılan: varlık türü sayıları (alt varlıklar dahil), katman adları, blok adları, varlık tutamaçları (+tür), LWPOLYLINE bayrakları,
// blok eklemelerinin (INSERT) yeri, ölçekleri ve açısı.
// Yerleşik JS yazıcı: R2000'de karşılığı olmayan türler yazıcı raporundaki "atlandı" sayılarıyla mahsup edilir; DIMENSION → INSERT
// eşlemesi beklenir. Çatal LibreDWG (native: true): ölçüler ölçü nesnesi olarak kalır; JS yazıcının desteklemediği türler de beklenir,
// bunlardaki farklar hata değil uyarıdır (LibreDWG'nin R2000 karşılığı olmayan türü düşürmesi beklenebilir).
// Saf modül (DOM yok; lib = LibreDWG örneği dışarıdan verilir).
import { scanDxf } from './dxfscan.js';
import { SUPPORTED_ENTITIES, dwgMsg, trDwgMsg } from './r2000.js';
import { t, N_ } from '../i18n.js'; // checkText ana iş parçacığında; worker yolunda (pipeline) t() kullanılmaz

const up = (s) => String(s ?? '').trim().toUpperCase();
const normH = (h) => { const n = parseInt(String(h ?? ''), 16); return Number.isSafeInteger(n) ? n.toString(16).toUpperCase() : ''; };
const SUB = ['VERTEX', 'ATTRIB', 'SEQEND'];
/** Eklemenin [x, y, z, sx, sy, sz, açı] değerleri aynı mı (açı 2π'ye göre) */
const samePlace = (a, b) => a.every((v, i) => { const d = i === 6 ? Math.sin((v - b[6]) / 2) : v - b[i]; return Math.abs(d) <= 1e-6 * Math.max(1, i === 6 ? 1 : Math.abs(v)); });
/**
 * DXF metin kaçışlarını çözer: \U+XXXX (Unicode) ve — bilinen kod sayfaları için — \M+nXXXX (çok baytlı).
 * writeDxf2004 ASCII dışı karakterleri \U+XXXX olarak yazar; LibreDWG yeniden okumada bunları çözer.
 * Karşılaştırma iki tarafı da çözülmüş biçimde yapmalı (aksi hâlde 'Ğ-ŞALT' gibi Türkçe adlar "eksik" görünür).
 */
export function decodeDxfText(s) {
  return String(s ?? '')
    .replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\M\+([1-5])([0-9A-Fa-f]{4})/g, (m, n, h) => {
      // n: 1 = cp932, 2 = cp950, 3 = cp949, 4 = cp1361 (johab), 5 = cp936
      const enc = { 1: 'shift_jis', 2: 'big5', 3: 'euc-kr', 5: 'gbk' }[n];
      if (!enc || typeof TextDecoder === 'undefined') return m;
      try { const v = parseInt(h, 16); return new TextDecoder(enc, { fatal: true }).decode(new Uint8Array([v >> 8, v & 0xff])); } catch { return m; }
    });
}
/** R2000 yazıcısının blok eklemesi olarak yazdığı ölçü türleri (src/dwg/r2000.js) */
const DIM_INSERT = ['DIMENSION', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION'];
/** DWG dxfname → karşılaştırma adı (DXF adı) */
export function dxfNameOf(dwgName) {
  const n = up(dwgName);
  if (n.startsWith('POLYLINE_')) return 'POLYLINE';
  if (n.startsWith('VERTEX_')) return 'VERTEX';
  if (n === 'MINSERT') return 'INSERT';
  if (n.startsWith('DIMENSION')) return 'DIMENSION'; // LibreDWG: DIMENSION_LINEAR, DIMENSION_ALIGNED…
  return n;
}

/**
 * Kaynak DXF'ten beklenen envanter.
 * @param {string|object} src DXF metni ya da scanDxf sonucu
 * @param {{native?: boolean}} [opt] native: çatal LibreDWG yolu (ölçüler DIMENSION kalır, tüm türler beklenir)
 */
export function expectedFromDxf(src, opt = {}) {
  const native = !!opt.native;
  const scan = typeof src === 'string' ? scanDxf(src) : src;
  const types = {}; const handles = new Map(); const unsupported = {}; const plines = new Map(), inserts = new Map();
  const add = (t, h) => { types[t] = (types[t] || 0) + 1; const n = parseInt(String(h ?? ''), 16); if (Number.isSafeInteger(n) && n > 0) handles.set(n.toString(16).toUpperCase(), t); };
  const visit = (e) => {
    const t = e.type;
    if (!native && !SUPPORTED_ENTITIES.includes(t) && !SUB.includes(t)) { unsupported[t] = (unsupported[t] || 0) + 1; return; }
    add(DIM_INSERT.includes(t) && !native ? 'INSERT' : t, e.handle);
    if (t === 'LWPOLYLINE' && e.handle) { const f = e.i(70, 0); plines.set(normH(e.handle), (f & 1) | (f & 384 ? 128 : 0)); } // 256: forkprep.js'in çatala verdiği biçim
    if (t === 'INSERT' && e.handle) { const p = e.pt(10); inserts.set(normH(e.handle), [p.x, p.y, p.z, e.n(41, 1), e.n(42, 1), e.n(43, 1), e.n(50) * Math.PI / 180]); }
    for (const c of e.children || []) visit(c);
    if (e.seqend && (e.type === 'POLYLINE' || (e.children || []).length)) visit(e.seqend);
  };
  for (const e of scan.entities) visit(e);
  for (const b of scan.blocks) for (const e of b.ents) visit(e);
  const layers = new Set(['0']);
  for (const r of scan.tables.get('LAYER')?.records || []) if (r.type === 'LAYER') layers.add(decodeDxfText(r.s(2, '')).trim());
  const blocks = new Set();
  for (const r of scan.tables.get('BLOCK_RECORD')?.records || []) if (r.type === 'BLOCK_RECORD') blocks.add(up(decodeDxfText(r.s(2))));
  for (const b of scan.blocks) blocks.add(up(decodeDxfText(b.block.s(2))));
  blocks.delete('');
  const xrefs = new Set(scan.blocks.filter((b) => b.block.i(70, 0) & 4).map((b) => up(decodeDxfText(b.block.s(2)))));
  return { types, handles, layers, blocks, xrefs, unsupported, native, plines, inserts };
}

/** Yeniden okunmuş DWG envanteri (LibreDWG Dwg_Data işaretçisinden) */
export function inventoryFromLibredwg(lib, ptr) {
  const types = {}; const handles = new Map(); const objTypes = {}; const plines = new Map(), inserts = new Map();
  const n = lib.dwg_get_num_objects(ptr);
  for (let i = 0; i < n; i++) {
    const o = lib.dwg_get_object(ptr, i); if (!o) continue;
    const name = lib.dwg_object_get_dxfname(o);
    let h = '';
    try { h = BigInt(lib.dwg_obj_get_handle_value(o)).toString(16).toUpperCase(); } catch { /* tutamaç okunamadı */ }
    if (lib.dwg_object_get_supertype(o) === 0) {
      const t = dxfNameOf(name);
      if (t === 'BLOCK' || t === 'ENDBLK') continue;
      types[t] = (types[t] || 0) + 1;
      if (h) handles.set(h, t);
      if (h && t === 'LWPOLYLINE') { try { const r = lib.dwg_dynapi_entity_value(lib.dwg_object_to_entity_tio(o), 'flag'); if (r?.success) plines.set(h, (r.data & 512 ? 1 : 0) | (r.data & 256 ? 128 : 0)); } catch { /* okunamadı: karşılaştırılmaz */ } }
      if (h && t === 'INSERT') {
        try {
          const tio = lib.dwg_object_to_entity_tio(o), v = (k) => lib.dwg_dynapi_entity_value(tio, k)?.data, p = v('ins_pt'), s = v('scale');
          const q = [p.x, p.y, p.z, s.x, s.y, s.z, v('rotation')]; if (q.every(Number.isFinite)) inserts.set(h, q);
        } catch { /* okunamadı: karşılaştırılmaz */ }
      }
    } else objTypes[name] = (objTypes[name] || 0) + 1;
  }
  const layers = new Set(); const blocks = new Set(), xrefs = new Set();
  try {
    const db = lib.convert(ptr);
    for (const l of db.tables?.LAYER?.entries || []) layers.add(String(l.name).trim());
    for (const b of db.tables?.BLOCK_RECORD?.entries || []) { blocks.add(up(b.name)); if (b.flags & 4) xrefs.add(up(b.name)); }
  } catch { /* dönüştürücü hata verdi: yalnız ham envanter */ }
  return { types, handles, layers, blocks, xrefs, objTypes, numObjects: n, plines, inserts };
}

/**
 * Envanter karşılaştırması.
 * @param exp expectedFromDxf; got inventoryFromLibredwg; wrep yazıcı raporu (skipped, remapped) — yoksa {}
 * @returns {{ok, rows, layers, blocks, handles, warnings, errors}}
 */
export function compareInventories(exp, got, wrep = {}) {
  const skipped = wrep.skipped || {};
  const rows = [];
  for (const t of [...new Set([...Object.keys(exp.types), ...Object.keys(got.types)])].sort()) {
    const src = exp.types[t] || 0;
    // DIMENSION atlanırsa INSERT beklentisinden düşülür
    const sk = (skipped[t] || 0) + (t === 'INSERT' ? DIM_INSERT.reduce((n, d) => n + (skipped[d] || 0), 0) : 0);
    const expected = Math.max(0, src - sk); const actual = got.types[t] || 0;
    // çatal yolunda JS yazıcı listesinde olmayan türler "yumuşak" denetlenir (fark → uyarı)
    const soft = !!exp.native && (!SUPPORTED_ENTITIES.includes(t) && !SUB.includes(t) || /^(ARC|LARGE_RADIAL)_DIMENSION$/.test(t));
    rows.push({ type: t, source: src, skipped: sk, expected, actual, ok: expected === actual, soft });
  }
  for (const [t, n] of Object.entries(exp.unsupported)) rows.push({ type: t, source: n, skipped: n, expected: 0, actual: got.types[t] || 0, ok: !(got.types[t]), unsupported: true });
  const missingLayers = [...exp.layers].filter((l) => ![...got.layers].some((g) => up(g) === up(l)));
  const missingBlocks = [...exp.blocks].filter((b) => !got.blocks.has(b));
  let kept = 0; const missing = []; const mismatched = [];
  const skippedTypes = new Set(Object.keys(skipped));
  for (const [h, t] of exp.handles) {
    const g = got.handles.get(h);
    if (g === t || (g === 'INSERT' && t === 'INSERT')) kept++;
    else if (!g) { if (!skippedTypes.has(t)) missing.push(h); } else mismatched.push(`${h}: ${t} → ${g}`);
  }
  const flagDiff = [...(exp.plines || [])].filter(([h, f]) => got.plines?.has(h) && got.plines.get(h) !== f).map(([h]) => h);
  const moved = [...(exp.inserts || [])].filter(([h, q]) => got.inserts?.has(h) && !samePlace(q, got.inserts.get(h))).map(([h]) => h);
  const remapped = wrep.remapped || 0;
  const errors = []; const warnings = [];
  const bad = rows.filter((r) => !r.ok && !r.soft);
  const softBad = rows.filter((r) => !r.ok && r.soft);
  if (softBad.length) warnings.push(dwgMsg(N_('R2000 karşılığı belirsiz türlerde sayı farkı: {list}'), { list: softBad.map((r) => `${r.type} ${r.expected}→${r.actual}`).join(', ') }));
  if (bad.length) errors.push(dwgMsg(N_('Nesne sayısı farkı: {list}'), { list: bad.map((r) => `${r.type} ${r.expected}→${r.actual}`).join(', ') }));
  if (missingLayers.length) errors.push(dwgMsg(N_('Eksik katman: {list}'), { list: missingLayers.slice(0, 10).join(', ') }));
  if (missingBlocks.length) errors.push(dwgMsg(N_('Eksik blok: {list}'), { list: missingBlocks.slice(0, 10).join(', ') }));
  const lostRefs = [...(exp.xrefs || [])].filter((b) => got.xrefs && got.blocks.has(b) && !got.xrefs.has(b));
  if (lostRefs.length) errors.push(dwgMsg(N_('Dış referans sıradan bloğa dönüştü: {list}'), { list: lostRefs.slice(0, 10).join(', ') }));
  if (mismatched.length) errors.push(dwgMsg(N_('Nesne kimliğinin (handle) türü uyuşmuyor: {list}'), { list: mismatched.slice(0, 5).join('; ') }));
  if (flagDiff.length) errors.push(dwgMsg(N_('{n} polyline\'ın kapalılık ya da çizgi tipi sürekliliği farklı okundu: {list}'), { n: flagDiff.length, list: flagDiff.slice(0, 8).join(', ') }));
  if (moved.length) errors.push(dwgMsg(N_('{n} blok eklemesinin yeri, ölçeği ya da açısı farklı okundu: {list}'), { n: moved.length, list: moved.slice(0, 8).join(', ') }));
  if (missing.length > remapped) errors.push(dwgMsg(N_('Kayıp nesne kimliği (handle): {n} ({list})'), { n: missing.length, list: missing.slice(0, 8).join(', ') }));
  else if (missing.length) warnings.push(dwgMsg(N_('{n} nesne kimliği (handle) çakışma nedeniyle yeniden numaralandı'), { n: missing.length }));
  const uns = Object.entries(exp.unsupported);
  if (uns.length) warnings.push(dwgMsg(N_('R2000\'e yazılamayan nesneler atlandı: {list}'), { list: uns.map(([t, n]) => `${t} ×${n}`).join(', ') }));
  return {
    ok: errors.length === 0, rows,
    layers: { expected: exp.layers.size, actual: got.layers.size, missing: missingLayers },
    blocks: { expected: exp.blocks.size, actual: got.blocks.size, missing: missingBlocks },
    handles: { expected: exp.handles.size, kept, missing, mismatched },
    errors, warnings,
  };
}

/**
 * Çizimde olup DXF ara metnine hiç yazılamayan nesneler (lost: {tür: adet}, src/lossreport.js saveReport): öz denetim yalnız ara metinle
 * karşılaştırdığından bunları göremez. Tabloya satır, hatalara madde olur; denetim "geçti" demez.
 */
export function addLost(check, lost) {
  const l = Object.entries(lost || {}).filter(([, n]) => n > 0);
  if (!l.length) return check;
  for (const [type, n] of l) {
    const r = check.rows.find((q) => q.type === type);
    if (r?.unsupported) continue;
    if (r) { r.source += n; r.skipped += n; r.ok = false; } else check.rows.push({ type, source: n, skipped: n, expected: 0, actual: 0, ok: false, unsupported: true });
  }
  check.rows.sort((a, b) => (a.type < b.type ? -1 : 1));
  check.errors.push(dwgMsg(N_('Çizimdeki bu nesneler DWG\'ye yazılamadı, dosyada yok: {list}'), { list: l.map(([t, n]) => `${t} ×${n}`).join(', ') }));
  check.ok = false;
  return check;
}

/** Raporun düz metin özeti (UI ve günlük için) */
export function checkText(res) {
  // ana iş parçacığında (ext/dwgout.js) çağrılır: arayüz dili
  const c = res.check; const L = [];
  const writer = res.writer === 'libredwg-wasm' ? t('{name} WASM (çatal)', { name: res.writerVersion || 'LibreDWG' }) : t('yerleşik JavaScript R2000');
  L.push(t('DWG yazma (deneysel) — {version} — kayıt modülü: {writer}', { version: res.version || 'R2000 (AC1015)', writer }));
  L.push(t('Öz denetim: {result} — {n} bayt', { result: c.ok ? t('GEÇTİ') : t('FARK VAR'), n: res.bytes?.length ?? 0 }));
  for (const r of c.rows) {
    L.push('  ' + t('{type} kaynak {source}  atlanan {skipped}  beklenen {expected}  okunan {actual}  {status}', {
      type: r.type.padEnd(12), source: String(r.source).padStart(5), skipped: String(r.skipped).padStart(4), expected: String(r.expected).padStart(5),
      actual: String(r.actual).padStart(5), status: r.ok ? t('tamam') : r.unsupported ? t('yazılmadı') : (r.soft ? t('fark (uyarı)') : t('FARK')),
    }));
  }
  const miss = (list) => (list.length ? t(' eksik: {list}', { list: list.join(', ') }) : '');
  L.push('  ' + t('Katman {actual}/{expected}{missing}', { actual: c.layers.actual, expected: c.layers.expected, missing: miss(c.layers.missing) }));
  L.push('  ' + t('Blok {actual}/{expected}{missing}', { actual: c.blocks.actual, expected: c.blocks.expected, missing: miss(c.blocks.missing) }));
  L.push('  ' + t('Korunan nesne kimliği (handle) {kept}/{expected}', { kept: c.handles.kept, expected: c.handles.expected }));
  for (const e of c.errors) L.push(t('HATA: {msg}', { msg: trDwgMsg(e, t) }));
  for (const w of c.warnings) L.push(t('UYARI: {msg}', { msg: trDwgMsg(w, t) }));
  for (const n of res.report?.notes || []) L.push(t('NOT: {msg}', { msg: trDwgMsg(n, t) }));
  return L.join('\n');
}
