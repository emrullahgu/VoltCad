// DWG yazma hattı: DXF 2004 metni → (çatal LibreDWG WASM dxf_read + dwg_write R2000 | yerleşik JS R2000 yazıcı)
// → aynı LibreDWG WASM ile yeniden okuma → envanter karşılaştırması. İşçi (src/dwgwriter.worker.js) ve testler bunu kullanır.
// Saf modül: LibreDWG örneği (lib) ve isteğe bağlı çatal modülü (fork) dışarıdan verilir.
import { dxfToDwgR2000, dwgMsg } from './r2000.js';
import { scanDxf } from './dxfscan.js';
import { expectedFromDxf, inventoryFromLibredwg, compareInventories } from './selfcheck.js';
import { prepareDxfForDwg, dwgErrorNames, fixChains, parseDxfPairs, serializeDxfPairs } from './forkprep.js';
import { fixForkColors } from './forkfix.js';
import { parseR2000, parseRecord } from './inplace/r2000file.js';
import { BitReader } from './bits.js';
import { r2000LossNotes } from './r2000loss.js';
import { N_ } from '../i18n.js';

/**
 * DWG hattına verilecek DXF 2004 metninin yazım seçenekleri (writeDxf2004(doc, DWG_DXF_OPTS)); arayüz, düzenek ve araçlar aynı nesneyi kullanır:
 *  - mleaderNative: false → R2000 MULTILEADER bilmez: LEADER + MTEXT (u2-1-ole-fix)
 *  - patch: false → kaynak yaması yok: yama çıktısı kaynağın yeni sürüm kayıtlarını (MLINE, REGION, MULTILEADER, ARC_DIMENSION…) aynen
 *    taşır, R2000 yazıcıları bunları atlar ya da bozar; tam yeniden yazım onları R2000'in bildiği türlere çevirir (u2-3-dxf-yama)
 *  - proxyBlock: true → R2000 yazıcıları proxy / özel sınıflı varlığı yazamaz: kayıtlı grafiği anonim blok + INSERT olur (Ü2.7)
 */
export const DWG_DXF_OPTS = Object.freeze({ mleaderNative: false, patch: false, dwg: true, proxyBlock: true });

export const DWG_VERSION_LABEL = 'R2000 (AC1015)';
/** LibreDWG hata kodlarında "kritik" eşiği (DWG_ERR_CRITICAL = 128) */
export const DWG_ERR_CRITICAL = 128;

/**
 * Emscripten modül örneğini çatal sözleşmesine uyarla: {FS, dxf_to_dwg(girdi, çıktı, sürüm) → kod, version, lastErrors()}.
 * Desteklenen iki biçim (tools/libredwg-web-build/README.md):
 *   a) public/wasm/libredwg-write.mjs (C sarmalayıcı): _vc_dxf2dwg / _vc_last_read_error / _vc_last_write_error / _vc_libredwg_version + ccall
 *   b) embind biçimi: dxf_to_dwg(girdi, çıktı, 'R2000')
 * @returns {object|null} uyumsuzsa null
 */
export function adaptFork(M) {
  if (!M || !M.FS) return null;
  if (typeof M.dxf_to_dwg === 'function') return M.__vcAdapted ? M : { FS: M.FS, dxf_to_dwg: (i, o, v) => M.dxf_to_dwg(i, o, v), version: String(M.version || ''), lastErrors: () => null, __vcAdapted: true };
  if (typeof M._vc_dxf2dwg === 'function' && typeof M.ccall === 'function') {
    let version = '';
    try { version = typeof M.UTF8ToString === 'function' && M._vc_libredwg_version ? M.UTF8ToString(M._vc_libredwg_version()) : ''; } catch { /* yok say */ }
    return {
      FS: M.FS, version: version ? `LibreDWG ${version}` : 'LibreDWG',
      dxf_to_dwg: (i, o) => M.ccall('vc_dxf2dwg', 'number', ['string', 'string', 'number'], [i, o, 0]),
      lastErrors: () => ({ read: M._vc_last_read_error?.() | 0, write: M._vc_last_write_error?.() | 0 }),
      __vcAdapted: true,
    };
  }
  return null;
}

/**
 * Çatal WASM ile DXF → DWG: önce LibreDWG uyumlu DXF ön-işlemesi (forkprep.js), sonra dxf_read + dwg_write R2000.
 * Not: LibreDWG'nin DXF okuyucusu küresel durum tutar; işçi her dönüşümde TEMİZ bir modül örneği verir.
 * @returns {{bytes: Uint8Array, rc: number, prepared: string, prep: object, errors: object|null}}
 */
export function forkWrite(forkIn, dxfText, prepOpts = {}) {
  const fork = adaptFork(forkIn);
  if (!fork) throw new Error(N_('LibreDWG bileşeninde yazma işlevi yok'));
  const inP = '/vc_in.dxf', outP = '/vc_out.dwg';
  const { text: prepared, report: prep } = prepareDxfForDwg(dxfText, prepOpts);
  try {
    try { if (fork.FS.analyzePath(outP, false).exists) fork.FS.unlink(outP); } catch { /* yok say */ }
    fork.FS.writeFile(inP, new TextEncoder().encode(prepared));
    let rc;
    try { rc = fork.dxf_to_dwg(inP, outP, 'R2000') | 0; } catch (err) { throw new Error(dwgMsg(N_('LibreDWG çöktü ({err})'), { err: err?.message || err })); }
    const errors = fork.lastErrors?.() || null;
    if (rc >= DWG_ERR_CRITICAL) throw new Error(dwgMsg(N_('LibreDWG yazma hatası (kod {code}: {names})'), { code: rc, names: dwgErrorNames(rc).join(', ') }));
    if (!fork.FS.analyzePath(outP, false).exists) throw new Error(dwgMsg(N_('LibreDWG DWG dosyası üretmedi (kod {code})'), { code: rc }));
    const bytes = fork.FS.readFile(outP);
    if (!bytes?.length) throw new Error(N_('LibreDWG boş DWG üretti'));
    return { bytes, rc, prepared, prep, errors, version: fork.version || '' };
  } finally {
    for (const p of [inP, outP]) { try { if (fork.FS.analyzePath(p, false).exists) fork.FS.unlink(p); } catch { /* yok say */ } }
  }
}

/** Ön-işleme raporunu okunur notlara çevir */
export function prepNotes(prep) {
  const n = [];
  if (!prep) return n;
  const hm = Object.entries(prep.handleMap || {});
  if (hm.length) n.push(dwgMsg(N_('LibreDWG sabit nesne kimliği (handle) çakışması için yeniden numaralandı: {list}'), { list: hm.map(([a, b]) => `${a}→${b}`).join(', ') }));
  const dr = Object.entries(prep.droppedObjects || {});
  if (dr.length) n.push(dwgMsg(N_('R2000\'de karşılığı olmayan nesneler çıkarıldı: {list}'), { list: dr.map(([t, c]) => `${t} ×${c}`).join(', ') }));
  if (prep.arcDims) n.push(dwgMsg(N_('{n} yay uzunluğu ölçüsü blok eklemesi olarak yazıldı'), { n: prep.arcDims }));
  if (prep.minserts) n.push(dwgMsg(N_('{n} dizili ekleme MINSERT olarak işaretlendi'), { n: prep.minserts }));
  if (prep.splines) n.push(dwgMsg(N_('{n} eğride (kontrol + uydurma noktalı) uydurma noktaları atıldı'), { n: prep.splines }));
  if (prep.mtexts) n.push(dwgMsg(N_('{n} MTEXT\'e varsayılan satır aralığı (73=1, 44=1,0) eklendi'), { n: prep.mtexts }));
  if (prep.addedLayers?.length) n.push(dwgMsg(N_('Tabloda olmayan katmanlar eklendi: {list}'), { list: prep.addedLayers.slice(0, 10).join(', ') }));
  if (prep.dimstyle) n.push(dwgMsg(N_('$DIMSTYLE düzeltildi: {value}'), { value: prep.dimstyle }));
  return n;
}

/** LibreDWG sürüm bilgisini metne çevir (nesne {type, hdr, description} ya da dize) */
const verText = (v) => (v == null ? '' : typeof v === 'object' ? String(v.hdr || v.type || v.description || v.name || '') : String(v));

/** DWG baytlarını LibreDWG ile oku → envanter + LibreDWG hata kodu (okunamazsa {fatal}) */
export function rereadDwg(lib, bytes, dwgType = 0) {
  let ptr = null; let error = 0;
  const wi = lib.wasmInstance;
  try {
    if (wi?.FS && typeof wi.dwg_read_file === 'function') {
      // hata kodunu da almak için sarmalayıcıyı atla (dwg_read_data kodu yalnız konsola yazar)
      const fn = '/vc_reread.dwg';
      try { wi.FS.writeFile(fn, bytes); const r = wi.dwg_read_file(fn); ptr = r?.data || null; error = r?.error | 0; } finally { try { if (wi.FS.analyzePath(fn, false).exists) wi.FS.unlink(fn); } catch { /* yok say */ } }
    } else {
      const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      ptr = lib.dwg_read_data(ab, dwgType);
    }
  } catch { ptr = null; }
  if (!ptr) return { fatal: true, error };
  if (error >= DWG_ERR_CRITICAL) { try { lib.dwg_free(ptr); } catch { /* yok say */ } return { fatal: true, error }; }
  try {
    const inv = inventoryFromLibredwg(lib, ptr);
    inv.error = error;
    try { inv.version = verText(lib.dwg_get_version_type(ptr)); } catch { /* yok say */ }
    if (!inv.numObjects) return { fatal: true, error };
    return inv;
  } finally { try { lib.dwg_free(ptr); } catch { /* yok say */ } }
}

/**
 * Yazılan baytlarda uygulama verisi (XDATA) grubu beklenenden az olan nesnelerin tutamaçları: çatal LibreDWG ikinci ve sonraki uygulamanın
 * verisini ilkinin arkasına yazıyor, sahibi olan program onu bulamaz. VoltCAD'in kendi alan / PDF verisi + VOLTCAD çifti sayılmaz: okurken
 * ayrılır (src/dxfcompat.js splitOwnXdata). Rapora src/ext/dwgout.js noteXdata yazar
 */
export function xdataMerged(bytes, scan, native = true) {
  const want = new Map(), list = [], visit = (e) => {
    const g = e.xdata().filter((x) => x.items.length && (native || e.type !== 'DIMENSION' || x.app !== 'ACAD')), // JS yazıcıda ölçü blok eklemesidir, DSTYLE bilerek yazılmaz
      n = g.length === 2 && /^VOLTCAD_(FIELD|PDF)$/.test(g[0].app) && g[1].app === 'VOLTCAD' ? 1 : g.length, h = parseInt(e.handle, 16);
    if (n && h > 0) want.set(h, n);
    e.children?.forEach(visit);
  };
  scan.entities.forEach(visit); for (const b of scan.blocks) b.ents.forEach(visit);
  if (!want.size) return list;
  for (const o of parseR2000(bytes).objects.values()) {
    const need = want.get(o.h); if (!need) continue;
    const p = parseRecord(bytes, o.at), r = new BitReader(bytes, p.body * 8 + p.headerBits);
    let n = 0; for (let k; (k = r.BS()); n++) { r.H(); r.pos += k * 8; }
    if (n < need) list.push(o.h.toString(16).toUpperCase());
  }
  return list;
}

/**
 * @param {string} dxfText VoltCAD DXF 2004 çıktısı
 * @param {{lib: object, fork?: object, backend?: 'auto'|'js'|'wasm', dwgType?: number, lost?: {fill?: number}}} opt lost: DXF yazılırken bırakılanlar (writeDxf2004 opts.lost; metinde izi yoktur)
 * @returns {{bytes: Uint8Array, writer: string, version: string, report: object, check: object, notes: string[], ms: number}}
 */
export function writeDwgFromDxf(dxfText, { lib, fork = null, backend = 'auto', dwgType = 0, lost = null } = {}) {
  const t0 = Date.now();
  const notes = [];
  let bytes = null, writer = '', report = { written: {}, skipped: {}, notes: [], remapped: 0 };
  let scan = scanDxf(dxfText);
  let native = false, writerVersion = '', rgbLeft = 0;
  if (backend !== 'js' && fork) {
    try {
      const fw = forkWrite(fork, dxfText);
      bytes = fw.bytes; writer = 'libredwg-wasm'; native = true; writerVersion = fw.version;
      // beklenen envanter ön-işlenmiş DXF'ten (tutamaç eşlemesi ve ARC_DIMENSION → INSERT dahil)
      scan = scanDxf(fw.prepared);
      report = { written: {}, skipped: {}, notes: prepNotes(fw.prep), remapped: 0, rc: fw.rc, errors: fw.errors };
      // çatalın yitirdiği katman bayrağı / ikiz ACI indeksleri; düzeltme yapılamazsa çatal çıktısı olduğu gibi kalır
      let fx = null;
      try { fx = fixForkColors(bytes, scan); bytes = fx.bytes; } catch { /* kap çözülemedi */ }
      rgbLeft = fx ? fx.rgbLeft : Infinity;
      if (!fx || fx.left) notes.push(N_('Bazı katman ya da nesne renk indeksleri ve çizdirme bayrakları DWG\'ye yazılamadı'));
      if (fx?.tagLeft) notes.push(dwgMsg(N_('{n} öznitelik etiketi DWG\'ye yazılamadı'), { n: fx.tagLeft }));
      if (fw.rc) notes.push(dwgMsg(N_('LibreDWG yazma uyarı kodu {code} ({names}; kritik değil)'), { code: fw.rc, names: dwgErrorNames(fw.rc).join(', ') }));
    } catch (err) {
      if (backend === 'wasm') throw err;
      notes.push(dwgMsg(N_('LibreDWG bileşeni yazamadı ({err}); yerleşik kayıt modülüne geçildi'), { err: err.message }));
    }
  } else if (backend === 'wasm') throw new Error(N_('LibreDWG yazma bileşeni bulunamadı'));
  if (!bytes) { const P = parseDxfPairs(dxfText); if (fixChains(P)) scan = scanDxf(serializeDxfPairs(P)); const r = dxfToDwgR2000(scan); bytes = r.bytes; report = r.report; writer = 'js-r2000'; }
  try { notes.push(...r2000LossNotes(dxfText, { native, rgbLeft: native ? rgbLeft : 0, fill: lost?.fill })); } catch { /* sayım yapılamadı: kayıt sürer */ }
  const exp = expectedFromDxf(scan, { native });
  let check;
  const got = lib ? rereadDwg(lib, bytes, dwgType) : null;
  if (!got || got.fatal) {
    check = { ok: false, rows: [], layers: { expected: exp.layers.size, actual: 0, missing: [...exp.layers] }, blocks: { expected: exp.blocks.size, actual: 0, missing: [...exp.blocks] },
      handles: { expected: exp.handles.size, kept: 0, missing: [], mismatched: [] }, errors: [lib ? (got?.error ? dwgMsg(N_('Yazılan DWG LibreDWG ile yeniden okunamadı (hata kodu {code})'), { code: got.error }) : N_('Yazılan DWG LibreDWG ile yeniden okunamadı')) : N_('Denetim için LibreDWG yüklenemedi')], warnings: [], fatal: true };
  } else {
    check = compareInventories(exp, got, report);
    check.readError = got.error | 0;
    check.version = got.version || '';
    if (got.error) check.warnings.push(dwgMsg(N_('LibreDWG okuma uyarı kodu {code} (kritik değil)'), { code: got.error }));
    if (got.version && !/2000|R_2000|AC1015/i.test(got.version)) check.warnings.push(dwgMsg(N_('Okunan sürüm beklenmedik: {version}'), { version: got.version }));
    check.objects = got.numObjects;
    try { check.xdata = xdataMerged(bytes, scan, native); } catch { check.errors.push(N_('Nesnelerin uygulama verisi (XDATA) kontrol edilemedi')); check.ok = false; }
  }
  return { bytes, writer, writerVersion, version: DWG_VERSION_LABEL, report, check, notes, ms: Date.now() - t0 };
}
