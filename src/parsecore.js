// DWG/DXF ayrıştırma çekirdeği (DOM yok): src/parser.worker.js ile testler aynı kod yolunu kullanır.
// Yığın güvenliği: tarayıcı işçisinin (Chromium/Electron) yığını Node ana iş parçacığından küçüktür; büyük dizileri
// apply/yayma (...) ile argümana çeviren ya da blok/INSERT ağacını özyinelemeli gezen kod burada kullanılmaz.
import { normalizeLibredwg } from './normalize.js';
import { groupsFromLibredwg } from './groups.js';
import { refdesFromLibredwg } from './refdesdxf.js'; // d2x/refdes
import { lispDictFromLibredwg } from './lispdictdxf.js';
import { plcFromLibredwg } from './plcdxf.js'; // d2z/plc
import { layerStatesFromLibredwg } from './layerstates.js';
import { enrichTables } from './textltype.js';
import { uidTableFromLibredwg } from './uiddxf.js';
import { dwgLostObjects } from './dxf/styledicts.js';
import { readDxfText, scanDxfPass, extractDwgAcis, xdataTagsFromLibredwg, xdataGroups, pageXFromLibredwg } from './dxfpass.js';
import { sourceInfo, sourceRejectReason } from './dxf/sourcedoc.js'; // u2-3-dxf-yama
import { readDwgNative, hexBytes } from './dwg/nativeread.js';
import { readHatchSources, readDxfEdgeWeights } from './dwg/hatchread.js'; // r6: AutoCAD ilişkili tarama (97 / 330)
import { readAcdsSab } from './dwg/acds.js';
import { gcFromLibredwg } from './gcdxf.js';
import { xrefInfoFromLibredwg } from './xref.js';
import { namePdfDefs } from './dwg/nativepdf.js'; // r6: DWG'deki PDF altlığı tanımları
import { scanDxfImages, readDwgImages, applyImages } from './raster/read.js'; // Ü2.4: IMAGE / IMAGEDEF
import { dwgSourceOf } from './dwg/inplace/source.js'; // Ü2.6: özgün DWG baytları (yerinde kayıt)
import { attachDwgProxies, attachGraphicProxies, DWG_PROXY_VERSIONS } from './proxy/dwgproxy.js'; // Ü2.7
import { fixDxfProxies } from './proxy/dxfproxy.js';
import { stampRaw } from './dwg/inplace/audit.js'; // Ü2.6: okuyucunun bildirmediği özellikler
import { applyDxfPlotProps } from './plot/layerprops.js'; // Ü4.6: katman 290, saydamlık 440 / 1071
import { dxfUserInts, dxfHeaderNumbers, SYSVARS } from './sysvars.js'; // d2x/actrec
import { DRAWING_HEADER_VARS } from './cmdvars.js'; // Ü1.10: FILLETRAD, PDMODE… (çizimde saklanan komut değişkenleri)
import { dxfCurrentProps, dwgCurrentProps } from './props/dxfcel.js'; // Ü3.6
import { fixMLeaderTexts, fixMLeaderColors, resolveMLeaders, mleaderStyleNames } from './dwg/mleaderread.js'; // r5
import { dxfRecords, readRecords, missingRecords, placedPlain, definedBlocks, readerCopy } from './dxf/complete.js'; // r6 bozuk-dosya
import { N_ } from './i18n.js';
import { fixLoneCr } from './filename.js';
import { dxfTruncated } from './dxf/dxfend.js';
import { scanDxfTableProps, pageUnset, acadAnnoFlag } from './dxf/tableprops.js'; // blok birimi/açıklaması, sayfa ayarları
import { nameKey } from './dxf/sourcedoc.js';
import { dwgVersionOf } from './dwg/inplace/r2000file.js';
import { applyDxfPlotFlags } from './plot/dxfplot.js'; // Ü4.1 u4-plot
import { x2FromLibredwg } from './dxf/x2scan.js'; // u2-10a
import { sortBlocks, fixViewportIds, fixViewportTwist } from './dxf/x2model.js'; // u2-10a
import { convertHardened, readFile } from './dwg/hardened.js'; // Ü7
import { completeDxf } from './dxf/completedxf.js'; // dosya uyumu
import { splitPaper } from './dxf/paperspace.js';
import { readerBytes } from './dxf/codepage.js'; // dosya uyumu
import { takeDimBlocks, putDimBlocks, MIN_DIMS, MIN_LOOKUPS } from './dxf/dimblocks.js'; // çok ölçülü / çok bloklu dosya
import { stripTypes, missingPlain } from './dxf/stripunknown.js'; // dosya uyumu
import { pickHeader } from './dxf/headerkeep.js'; // dosya uyumu
import { fixOldPolylines } from './dxf/r12poly.js'; // dosya uyumu
import { r12Units } from './dxf/r12tables.js';
import { applyExtra, dwgExtra } from './dxf/entextra.js'; // dosya uyumu: dönüştürücünün vermediği varlık alanları
import { giveHandles } from './dxf/givehandles.js';
import { dxfForLibredwg, dropBom } from './dxf/utf8in.js';
import { fillTables } from './dxf/tablefill.js';
import { shortenLines, restoreLines } from './dxf/longlines.js';
import { repairDwg } from './dwg/repair.js'; // r6: bozuk kayıtlar LibreDWG'ye verilmeden ayıklanır
import { repairDxf, withModelSpace } from './dxf/repair.js';
import { drawingKind, notDrawingReason } from './drawingkind.js';
import { dropOverLimit } from './drawinglimits.js';

/**
 * Blok tanımları arasındaki INSERT döngülerini (A→B→A, A→A) yinelemeli DFS ile bulur.
 * blocks: [{name, entities}] — dönüş: döngüdeki blok adları dizileri (ör. [['A','B']]), yoksa [].
 * Çizim yine açılır: geri kenar (atası olan bloğa INSERT) src/geometry.js tess / src/view3d.js collect3D'de atlanır
 * (inBlockChain), böylece kendini birden çok kez ekleyen bloklar üstel açılmaz; döngüler burada uyarı olarak bildirilir.
 */
export function blockCycles(blocks) {
  const kids = new Map();
  for (const b of blocks || []) {
    if (!b?.name) continue;
    const set = new Set();
    for (const e of b.entities || []) if (e && e.type === 'INSERT' && typeof e.name === 'string') set.add(e.name);
    kids.set(b.name, [...set]);
  }
  const state = new Map(); // 1: yığında, 2: bitti
  const cycles = [], seen = new Set();
  for (const root of kids.keys()) {
    if (state.get(root)) continue;
    const stack = [[root, 0]], path = [root];
    state.set(root, 1);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const ch = kids.get(top[0]) || [];
      if (top[1] >= ch.length) { state.set(top[0], 2); stack.pop(); path.pop(); continue; }
      const c = ch[top[1]++];
      if (!kids.has(c)) continue;
      const st = state.get(c);
      if (st === 1) {
        const cyc = path.slice(path.indexOf(c));
        const key = [...cyc].sort().join('\u0000');
        if (!seen.has(key)) { seen.add(key); cycles.push(cyc); }
      } else if (!st) { state.set(c, 1); stack.push([c, 0]); path.push(c); }
    }
  }
  return cycles;
}

/** u2-3-dxf-yama: kaynak DXF metni (uygunsa) ya da reddetme nedeni — ana tarafta src/ext/dxfpatch.js belgeye bağlar */
export function sourceDxf(text) {
  const info = sourceInfo(text);
  const reject = sourceRejectReason(text, info);
  return reject ? { reject, acadver: info?.acadver || '' } : { text, acadver: info.acadver, handseed: info.handseed };
}

/** Okuma eksikse / onarıldıysa ana tarafa giden özet; dosya sağlamsa null */
export function damageReport(d, readError, isDxf) {
  const critical = readError >= 128 && !(d.headerLost && !(readError & ~(4 | 64 | 256 | 2048))); // boş başlıkla okuma bu kodları kendisi üretir
  // 'failed': kap çözülemedi ama LibreDWG bir şeyler okuyabildi → tam olduğu bilinemez
  const uncertain = d.status === 'failed' || d.status === 'unreliable';
  if (d.status !== 'repaired' && d.status !== 'unrepaired' && !uncertain && !d.part && !critical) return null;
  return { dropped: (Array.isArray(d.dropped) ? d.dropped.length : d.dropped) || 0, unknown: !!d.mapLost, truncated: !!d.truncated, badNumbers: d.badNumbers || 0,
    headerLost: !!d.headerLost, classObjs: d.classObjs || 0, orphans: d.orphans || 0, critical: critical || !!d.part || uncertain, kind: isDxf ? 'dxf' : 'dwg' };
}

/** DWG başlığındaki komut değişkenleri; convert() bazılarını (PELLIPSE) aktarmadığından doğrudan okunur */
function dwgHeaderNumbers(lib, ptr) {
  const out = {};
  for (const n of DRAWING_HEADER_VARS) { try { const r = lib.dwg_dynapi_header_value(ptr, n); if (r?.success && r.data != null) out[n] = Number(r.data); } catch { /* bu sürümde yok */ } }
  return out;
}

/** Ü2.7: ham okuyucusu olmayan DWG sürümlerinde (R13/R14, R2004, R2007) okunamayan proxy / özel varlık sayısı (yalnız bildirim için) */
function countUnreadProxies(lib, ptr) {
  let n = 0;
  try { const N = lib.dwg_get_num_objects(ptr); for (let i = 0; i < N; i++) { const t = lib.dwg_object_get_fixedtype(lib.dwg_get_object(ptr, i)); if ((t & 0xFFFF) === 0xFFFE) n++; } } catch { /* sayılamadı */ }
  return n;
}

const OOM_RE = /out of (?:WASM )?memory|OutOfMemory|\bOOM\b|enlarge memory|allocation failed/i;
/**
 * İşçideki hata → kullanıcı iletisi (N_ ile işaretli; ana taraf çevirir). LibreDWG'nin geliştiriciye yazılmış İngilizce bellek
 * iletisi ("Rebuild with pnpm…") ve WASM kapanı metinleri gösterilmez. fresh: WASM örneği bırakılmalı (kapan ya da dolmuş, küçülmeyen bellek).
 */
export function parseErrorInfo(err) {
  const s = String(err?.message || err);
  if (OOM_RE.test(s)) return { fresh: true, text: N_('Dosya için bellek yetmedi ya da dosya bozuk. Diğer sekmeleri kapatıp yeniden deneyin.') };
  if (err instanceof WebAssembly.RuntimeError) return { fresh: true, text: N_('Dosya okunamadı (desteklenmeyen sürüm veya bozuk dosya). KURTAR komutuyla deneyin ya da dosyayı AutoCAD\'de DXF 2004 olarak kaydedip açın.') };
  return { fresh: false, text: s };
}

/** DWG'de pencerenin açık / kapalı durumu yalnız 90 bayrağındadır (0x20000). LibreDWG'nin verdiği 68 yalnız ilk paftada 1'dir: öteki paftaların pencereleri kapalı sanılıp boş çiziliyordu */
function dwgViewportState(db) {
  for (const list of [db.entities, ...(db.tables?.BLOCK_RECORD?.entries || []).map((b) => b.entities)]) for (const e of list || []) if (e?.type === 'VIEWPORT') e.status = (e.statusBitFlags | 0) & 0x20000 ? 0 : 1;
}
/** Alt kayıtlar, uzay kapları ve ayrıca sayılan türler (proxy: unreadProxies) */
const PART_ENT = /^(BLOCK|ENDBLK|SEQEND|ATTRIB|VERTEX.*|VIEWPORT|ACAD_PROXY_ENTITY|OLEFRAME|REPEAT|ENDREP|JUMP|)$/;
/** DWG'deki varlıklardan çizime ulaşmayanlar: {TÜR: adet} */
export function unreadEntities(nat, out) {
  const seen = new Set(Object.keys(nat.ents || {})), key = (h) => String(h ?? '').replace(/^0+/, '').toUpperCase(), r = {};
  for (const list of [out.entities, ...out.blocks.map((b) => b.entities)]) for (const e of list || []) if (e?.handle != null) seen.add(key(e.handle));
  for (const [h, t] of nat.entTypes || []) if (h && !PART_ENT.test(t) && !seen.has(h)) r[t] = (r[t] || 0) + 1;
  return r;
}

/**
 * libredwg örneği (lib) ile DWG/DXF tamponunu ayrıştırır ve işçinin ana tarafa gönderdiği `db` nesnesini döndürür.
 * consts: { Dwg_File_Type, Dwg_Object_Type } (libredwg-web dışa aktarımları).
 */
export function parseDrawing(lib, consts, name, buffer, { viewer = false, retry = false, minDims = MIN_DIMS, minLookups = MIN_LOOKUPS } = {}) {

  const { Dwg_File_Type, Dwg_Object_Type } = consts;
  const given = buffer, raw0 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer), not = notDrawingReason(raw0); // r6: içerik uzantıyı geçersiz kılar
  if (not) throw new Error(not);
  const isDxf = drawingKind(raw0, name) === 'dxf', wrongExt = isDxf !== /\.dxf$/i.test(name);
  if (isDxf) buffer = fixLoneCr(buffer); // tek CR (eski Mac) satır sonları → LF; \r\n ve \n aynen
  if (isDxf) buffer = dropBom(buffer);
  // r6 bozuk-dosya: sağlam dosyada baytlar aynen; bozuksa onarılmış KOPYA okunur ve db.damage ile bildirilir (docs/features/bozuk-dosya.md)
  const origSize = buffer.byteLength, bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer), damage = (isDxf ? repairDxf : repairDwg)(bytes);
  if (damage.status === 'encrypted') throw new Error(N_('Çizim parolayla korunuyor. Parolayı AutoCAD içinde kaldırıp yeniden kaydedin, sonra açın.'));
  if (damage.status === 'repaired' || damage.binary || (isDxf && damage.bytes !== bytes)) { const u = damage.bytes; buffer = u.byteOffset || u.byteLength !== u.buffer.byteLength ? u.slice().buffer : u.buffer; }
  const userInts = isDxf ? dxfUserInts(buffer) : null; // d2x/actrec: $USERI1…5 (LibreDWG DXF okuyucusu aktarmıyor)
  let text = null;
  const tinfo = {};
  if (isDxf) { try { text = readDxfText(buffer, tinfo); } catch { text = null; } }
  let pass = null;
  if (text) { try { pass = scanDxfPass(text); } catch { pass = null; } } // d2/dxfpass: bilinmeyen veri (XDATA, uzantı sözlüğü, ham varlık)
  if (pass?.noHandle && !viewer && sourceRejectReason(text) === null) { // tutamaçsız varlık: kaynak yaması kaydı nesnesiyle eşleştirebilsin (src/dxf/givehandles.js)
    try { const u = giveHandles(buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)), tx = readDxfText(u, tinfo), p = scanDxfPass(tx); buffer = u; text = tx; pass = p; } catch { /* özgün metinle okunur */ }
  }
  if (pass) delete pass.noHandle;
  if (pass?.need) { // tabloda tanımı olmayan katman… LibreDWG'ye verilen kopyada tamamlanır
    try { buffer = completeDxf(buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer), pass.need, tinfo.label, tinfo.ver); } catch { /* özgün baytlarla okunur */ }
    delete pass.need;
  }
  const rawT = pass?.rawT;
  if (rawT) delete pass.rawT;
  const srcDxf = text && !viewer ? sourceDxf(text) : null; // u2-3-dxf-yama: kaynak belge (kayıtta değişmeyen her şey aynen yazılır)
  let dwgSource = isDxf || wrongExt || viewer ? null : dwgSourceOf(buffer); // Ü2.6: yerinde kayıt için özgün bayt kopyası (okumadan önce)
  if (dwgSource && damageReport(damage, 0, false)) dwgSource = { version: dwgSource.version, size: origSize, damaged: true }; // onarılmış içerik yerinde yazılmaz
  const dwgVer = isDxf ? '' : dwgVersionOf(buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)) || '';
  let cel = isDxf ? dxfCurrentProps(buffer) : null; // Ü3.6: $CELTYPE, $CELTSCALE, $CELWEIGHT; r6: $CLAYER, $CECOLOR
  // LibreDWG'ye verilen kopya: kod sayfası düzeltilir → tanınmayan türler çıkarılır → UTF-8 metin \U+XXXX olur → 4096 bayttan uzun satır işaretlenir (sayım ve askı koruması: src/dxf/complete.js)
  let raw = buffer, unreadProxies = 0, lost = 0, inFile = null, dimNames = null;
  if (text) { try { raw = readerBytes(buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer), tinfo); } catch { /* özgün baytlarla okunur */ } }
  if (rawT) { try { raw = stripTypes(raw instanceof Uint8Array ? raw : new Uint8Array(raw), retry ? rawT.raw : rawT.unk, rawT.emb); } catch { /* özgün baytlarla okunur */ } } // LibreDWG tanımadığı türde bölümün kalanını atıyor
  if (isDxf) { try { const u = raw instanceof Uint8Array ? raw : new Uint8Array(raw); inFile = dxfRecords(u); raw = readerCopy(u, inFile); } catch { /* sayılamadı */ } } // r6: çıkarılan türler sayılmaz (geçiş verisinde korunur)
  const manyDims = inFile?.dims >= minDims, manyIns = inFile?.inserts * inFile?.defs >= minLookups;
  if (manyDims || manyIns) { try { const r = takeDimBlocks(raw instanceof Uint8Array ? raw : new Uint8Array(raw), manyDims && !manyIns ? minDims : 1, { dims: manyDims, inserts: manyIns }); raw = r.bytes; dimNames = r.names; } catch { /* özgün baytlarla okunur */ } } // hız: ölçü bloğu adla baştan aranmasın
  const lines = isDxf ? shortenLines(dxfForLibredwg(raw)) : null;
  const forLib = isDxf ? lines.buffer : buffer;
  let { ptr, error: readError } = readFile(lib, forLib, isDxf ? Dwg_File_Type.DXF : Dwg_File_Type.DWG, isDxf);
  if (inFile && (ptr == null || !readRecords(lib, ptr, Dwg_Object_Type).ents)) { // r6: yalnız ENTITIES içeren geçerli DXF boş açılıyordu
    const more = withModelSpace(forLib instanceof Uint8Array ? forLib : new Uint8Array(forLib));
    if (more) { if (ptr != null) { try { lib.dwg_free(ptr); } catch { /* yok say */ } } ({ ptr, error: readError } = readFile(lib, more, Dwg_File_Type.DXF, true)); }
  }
  if (ptr == null) throw new Error(N_('Dosya okunamadı (desteklenmeyen sürüm veya bozuk dosya). KURTAR komutuyla deneyin ya da dosyayı AutoCAD\'de DXF 2004 olarak kaydedip açın.'));
  const cmdVars = isDxf ? dxfHeaderNumbers(buffer, DRAWING_HEADER_VARS) : dwgHeaderNumbers(lib, ptr);
  let version = '';
  try { version = String(lib.dwg_get_version_type(ptr)?.name ?? ''); } catch { /* yok say */ }
  let db, skipped = 0, damaged = 0, xref = null, nat = null, raster = null, x2 = null;
  try {
    if (inFile) { try { lost = missingRecords(inFile, readRecords(lib, ptr, Dwg_Object_Type)); } catch { /* sayılamadı */ } } // r6: okuyucunun sessizce atladığı kayıtlar
    ({ db, skipped, damaged } = convertHardened(lib, ptr, { dwg: !isDxf, linked: !isDxf && dwgVer <= 'AC1015' })); putDimBlocks(db, dimNames); // Ü7: tek bozuk varlık açılışı düşürmez
    if (inFile && !skipped) lost = Math.max(lost, inFile.plain - placedPlain(db), inFile.defs - definedBlocks(db));
    try { enrichTables(lib, ptr, db, Dwg_Object_Type); } catch { /* STYLE sabit yükseklik / LTYPE stil başvurusu okunamadı */ }
    if (!isDxf) { try { extractDwgAcis(lib, db); } catch { /* ACIS okunamadı */ } } // d2/dxfpass: 3DSOLID SAT (dwg_free öncesi)
    if (!isDxf) { try { nat = readDwgNative(lib, ptr, Dwg_Object_Type); namePdfDefs(nat.pdf, db); } catch { nat = null; } } // Ü2.10b: ölçü / LEADER / MLINE bütün alanlarıyla
    if (nat?.dvars) { for (const d of db.objects?.DICTIONARY || []) for (const [key, v] of Object.entries(d?.entries || {})) if (/^cannoscale$/i.test(key)) nat.canno = nat.dvars[String(v?.value ?? v).replace(/^0+/, '').toUpperCase()]?.trim() || null; delete nat.dvars; }
    try { readHatchSources(lib, ptr, Dwg_Object_Type, db); } catch { /* ilişki okunamadı: tarama ilişkisiz */ }
    let ext = pass?.ext || null;
    if (!isDxf) { try { ext = dwgExtra(lib, ptr, { xd: xdataTagsFromLibredwg }); } catch { ext = null; } }
    applyExtra(db, ext, pass?.extSeq);
    fixOldPolylines(db, pass?.old, pass?.ents); // R12: 3B çizgi ve ağlar
    if (pass) { delete pass.ext; delete pass.extSeq; delete pass.old; } // varlıklara işlendi; ana tarafa ikinci kez gönderilmez
    try { fixMLeaderTexts(db, lib, ptr, Dwg_Object_Type, { version: isDxf ? String(srcDxf?.acadver || db.header?.ACADVER || '') : dwgVer, codepage: isDxf && tinfo.ver >= 'AC1021' ? 'UTF-8' : lib.dwg_get_codepage(ptr), dxf: isDxf }); } catch { /* MLEADER yazısı dönüştürücünün verdiği gibi kalır */ } // r5
    try { fixMLeaderColors(db, lib, ptr, Dwg_Object_Type); } catch { /* MLEADER renkleri Bloktan kalır */ } // r5
    if (!isDxf) { try { cel = dwgCurrentProps(lib, ptr, db); } catch { cel = null; } }
    if (!isDxf) unreadProxies = countUnreadProxies(lib, ptr); // Ü2.7
    try { xref = xrefInfoFromLibredwg(lib, ptr, Dwg_Object_Type, db); } catch { /* dış referans tablosu okunamadı */ }
    try { raster = applyImages(db, text ? scanDxfImages(text) : readDwgImages(lib, ptr, Dwg_Object_Type, db)); } catch { /* resim tanımları okunamadı */ } // Ü2.4
    if (!isDxf) { try { x2 = x2FromLibredwg(lib, ptr, db, Dwg_Object_Type, dwgVer, { tags: xdataTagsFromLibredwg, groups: xdataGroups, page: pageXFromLibredwg }); } catch { x2 = null; } } // u2-10a: çizim sırası, sayfa ayarı, pencere katmanları
  } finally { try { lib.dwg_free(ptr); } catch { /* WASM kapanı sonrası; asıl hata iletilir */ } } // hata olsa da: işçi kalıcı, bellek sızmasın
  // Yarım inmiş DWG'de LibreDWG hata vermeden boş belge döndürür. Her DWG'de en az '0' katmanı vardır: hiç katman ve nesne yoksa dosya okunamamıştır.
  if (!isDxf && !db.tables?.LAYER?.entries?.length && !db.entities?.length) throw new Error(N_('Dosya okunamadı (desteklenmeyen sürüm veya bozuk dosya). KURTAR komutuyla deneyin ya da dosyayı AutoCAD\'de DXF 2004 olarak kaydedip açın.'));
  const cut = rawT ? missingPlain(db, rawT.plain) : 0; if (cut) console.warn('DXF: okunamayan nesne', cut); // okuma yarıda kaldı: ham türlerin hepsi çıkarılarak bir kez daha denenir
  const noLay = rawT && (db.objects?.LAYOUT?.length || 0) < rawT.lay; // OBJECTS yarıda kaldı: paftalar yiter, içerikleri model uzayına düşerdi
  if ((cut || noLay) && !retry && rawT.raw.length > rawT.unk.length) return parseDrawing(lib, consts, name, given, { viewer, retry: true, minDims, minLookups });
  // Ü2.10b: SAB'si varlık kaydında olmayan ACIS varlığı (R2013+): veri deposu bölümünden
  if (nat) { // dosya uyumu: DWG'nin DXF'e geçmeyen OBJECTS kayıtları kayıp raporunda sayılır
    nat.lostObj = dwgLostObjects(nat.objTypes, { kept: new Set(Object.keys(x2?.objs || {})), own: !!uidTableFromLibredwg(db.objects) });
    delete nat.objTypes;
  }
  if (nat && Object.values(nat.ents).some((x) => x.common && x.t !== 'POLYLINE' && !x.raw && !x.rec && !x.sat && !x.sab)) {
    for (const [h, b] of readAcdsSab(buffer)) { const x = nat.ents[h]; if (x && !x.raw && !x.rec && !x.sat && !x.sab) x.sab = hexBytes(b); }
  }
  if (lines) restoreLines(db, lines.long);
  if (text) { try { fillTables(db, text); } catch { /* tablo verisi okunamadı */ } } // önizlemeli ACAD_TABLE: konum ve grafik bloğu
  if (isDxf) applyDxfPlotProps(db, buffer, tinfo.label); // Ü4.6: libredwg DXF girişinde çizdirme bayrağı ve alfa baytı güvenilmez
  if (text) { try { readDxfEdgeWeights(text, db); } catch { /* ağırlıklar okunamadı */ } }
  if (!isDxf && dwgVer && dwgVer < 'AC1015') for (const l of db.tables?.LAYER?.entries || []) l.plotFlag = 1; // R14 ve öncesinde "çizdirilmez" bayrağı yoktur: okuyucunun boş bıraktığı alan (0) bütün çizimi basılmaz yapmasın
  normalizeLibredwg(db); // LWPOLYLINE kapalı bayrağı: DWG 512 -> DXF 1
  if (!isDxf && dwgVer >= 'AC1015') dwgViewportState(db); // eski DWG'de bayrak alanı yoktur
  // DXF: ham metinden (libredwg-web LAYOUT'un çizdirme alanlarını ve tablo XDATA'sını vermez). DWG: 70/280/281 karşılıkları yalnız R2007+
  let tprops = null;
  if (text) { try { tprops = scanDxfTableProps(text); } catch { tprops = null; } }
  if (tprops) {
    // LibreDWG, BLOCK_RECORD'un 70 grubunu (R2007+: blok BİRİMİ) blok bayrağına yazar: mm (4) birimli her blok dış referans, inç dışı
    // birimler bindirme / bağımlı görünürdü. Gerçek bayrak BLOCK kaydının 70 grubudur.
    const fl = (n) => tprops.blockFlags.get(nameKey(n));
    for (const b of db.tables.BLOCK_RECORD.entries) { const f = fl(b.name); if (f !== undefined) b.flags = f; }
    if (xref?.table) {
      xref.table = xref.table.filter((x) => { const f = fl(x.name); if (f === undefined) return true; x.overlay = !!(f & 8); return f & 4; });
      for (const b of db.tables.BLOCK_RECORD.entries) { // LibreDWG R12 dosyasında dış referansı tabloya koymaz, yolunu vermez
        const path = tprops.xrefPaths.get(nameKey(b.name)), x = xref.table.find((q) => nameKey(q.name) === nameKey(b.name));
        if (path && !x) xref.table.push({ name: b.name, path, overlay: !!(b.flags & 8) }); else if (path && !x.path) x.path = path;
      }
    }
  }
  const dwgBlk = !isDxf && dwgVer >= 'AC1021';
  const blockX = (b) => {
    if (isDxf) return tprops?.blocks.get(nameKey(b.name)) || {};
    const o = {};
    if (b.description?.trim?.()) o.description = b.description.trim();
    if (acadAnnoFlag(x2?.brs?.[String(b.name).trim().toUpperCase()]?.xd)) o._acAnno = o.annotative = true;
    if (dwgBlk && !/^\*(model|paper)_space/i.test(b.name)) {
      if (b.insertionUnits > 0 && b.insertionUnits <= 24) o.units = b.insertionUnits;
      if (b.explodability === 0) o.explodable = false;
      if (b.scalability === 1) o.scaleUniform = true;
    }
    return o;
  };
  /** LAYOUT'un kayıtlı sayfa ayarı (hiç ayarlanmamışsa yok sayılır: VoltCAD varsayılanı geçerli kalır) */
  const pageX = (n) => { const dw = x2?.plots?.[nameKey(n)], p = dw ? { pairs: dw, x: x2.plotX?.[nameKey(n)] || '' } : tprops?.layouts.get(nameKey(n)); return p && !pageUnset(p.pairs, /^model$/i.test(n)) ? { plotSettings: p.pairs, plotX: p.x } : {}; };
  const out = {
    header: { INSUNITS: db.header?.INSUNITS, ACADVER: db.header?.ACADVER, LTSCALE: db.header?.LTSCALE, DIMSCALE: db.header?.DIMSCALE, DIMTXT: db.header?.DIMTXT, DIMASZ: db.header?.DIMASZ, PSLTSCALE: db.header?.PSLTSCALE,
      LIMMIN: db.header?.LIMMIN, LIMMAX: db.header?.LIMMAX, // Ü4.5 u4-plot: çizim sınırları (LIMITS)
      DIMSTYLE: typeof db.header?.DIMSTYLE === 'string' ? db.header.DIMSTYLE : undefined }, // Ü3.8: geçerli ölçü stilinin adı
    srcHeader: pickHeader(db.header), // dosya uyumu: tam yazımda korunan başlık değişkenleri
    times: { create: db.header?.TDCREATE, update: db.header?.TDUPDATE, edit: db.header?.TDINDWG }, // TIME komutu (Jülyen gün)
    layers: db.tables.LAYER.entries,
    ltypes: db.tables.LTYPE.entries,
    styles: db.tables.STYLE?.entries || [],
    dimstyles: db.tables.DIMSTYLE?.entries || [], // ölçü stilleri (standart denetimi, src/standards.js)
    blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({
      name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle,
      flags: Number.isInteger(b.flags) ? b.flags : undefined, // BLOCK_RECORD 70: 4 xref, 8 overlay (HIJYEN XREF koruması)
      ...blockX(b), // Ü3.9: units, explodable, scaleUniform, description (yalnız varsayılandan farklıysa)
    })),
    layouts: (db.objects?.LAYOUT || []).map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit, ...pageX(l.layoutName) })),
    pageSetups: tprops?.pages || x2?.pages || [], // Ü4.2: adlandırılmış sayfa ayarları (PLOTSETTINGS nesneleri)
    entities: db.entities,
    groups: groupsFromLibredwg(db.objects), // adlandırılmış gruplar (ACAD_GROUP)
    uids: uidTableFromLibredwg(db.objects), // katman/blok/belge kalıcı UID'leri (VOLTCAD_UID XRECORD)
    lispDict: lispDictFromLibredwg(db.objects), // LISP sözlükleri (VOLTCAD_LISP XRECORD)
    refdes: refdesFromLibredwg(db.objects), // d2x/refdes: proje yapısı + sayfa üst verisi (VOLTCAD_REFDES XRECORD)
    plc: plcFromLibredwg(db.objects), // d2z/plc: PLC modeli (VOLTCAD_PLC XRECORD)
    vports: db.tables?.VPORT?.entries || [], // r6-pafta: model alanı bölmeleri (src/layout/vportdxf.js)
    layerStates: layerStatesFromLibredwg(db.objects, db.tables), // katman durumları (ACAD_LAYERSTATES)
    nat, // Ü2.10b: DWG yerel kayıtları (src/dwg/nativeread.js)
    pass, // d2/dxfpass: DXF geçiş verisi (src/dxfpass.js scanDxfPass)
    x2: pass?.x2 || x2, // u2-10a: src/dxf/x2scan.js (doc._x2)
    srcDxf, // u2-3-dxf-yama: {text, acadver, handseed} ya da {reject} (src/dxf/sourcedoc.js)
    gc: gcFromLibredwg(db.objects), // kısıtlar + parametre tablosu (VOLTCAD_GC XRECORD)
    version,
    raster, // Ü2.4: {vars: RASTERVARIABLES, unused: kullanılmayan IMAGEDEF'ler}; tanımlar varlıklarda (e._idef)
    xref, // dış referans blokları: ad, yol (BLOCK 1), bindirme bayrağı ve $INSBASE (src/xref.js)
  };
  for (const k of ['USERI1', 'USERI2', 'USERI3', 'USERI4', 'USERI5', 'USERR1', 'USERR2', 'USERR3', 'USERR4', 'USERR5']) if (db.header?.[k] != null) out.header[k] = db.header[k]; // d2x/actrec: kullanıcı değişkenleri (src/sysvars.js)
  try { resolveMLeaders(out, db, mleaderStyleNames(db)); } catch { /* ok / stil adları çözülemedi: varsayılan görünüm */ } // r5: e._mlr, e._lar, out.mlstyles
  if (!isDxf && typeof db.header?.TEXTSTYLE === 'string') out.header.TEXTSTYLE = db.header.TEXTSTYLE; // r5: geçerli yazı stili
  out.plotFlagsOk = true; // DWG'de doğru, DXF'te aşağıda / yukarıda ham dosyadan düzeltildi: document.load bayrağa güvenebilir
  if (isDxf) applyDxfPlotFlags(buffer, out); // Ü4.1 u4-plot: DXF'te grup 290 yoksa katman yazdırılır
  if (userInts) Object.assign(out.header, userInts);
  { const u = isDxf && !out.header.INSUNITS ? r12Units(text) : null; if (u) out.header.INSUNITS = u; } // R12 başlığında birim yok: VoltCAD'in açıklama satırından
  // u2-9-shx-font: TrueType aile adı (STYLE XDATA) libredwg-web'den gelmez; DXF geçiş taramasından eklenir
  if (pass?.styleFonts) for (const s of out.styles) { const f = s?.name && pass.styleFonts[String(s.name).trim().toUpperCase()]; if (f) { s.ttfFamily = f.family; s.ttfFlags = f.flags; } }
  if (!isDxf && DWG_PROXY_VERSIONS.includes(dwgVer)) { // Ü2.7: libredwg-web'in dönüştürmediği proxy / özel sınıflı varlıklar (stampRaw'dan önce: onlar da damgalanır)
    try {
      const r = attachDwgProxies(out, buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer));
      unreadProxies = r.bad; if (r.objects) out.proxyObjects = r.objects;
    } catch { /* kap çözülemedi: libredwg'nin saydığı okunamayan varlıklar bildirilir */ }
  }
  if (isDxf && pass) fixDxfProxies(out, pass); // Ü2.7
  if (!isDxf) { try { attachGraphicProxies(out, db.classes); } catch { /* grafik okunamadı */ } }
  if (unreadProxies) out.unreadProxies = unreadProxies;
  if (nat) { nat.lostEnt = unreadEntities(nat, out); delete nat.entTypes; } // kayıp raporu: DWG'de olup çizime hiç gelmeyen varlıklar
  if (dwgSource) {
    out.dwgSource = dwgSource; // Ü2.6: src/ext/dwginplace.js yükleme kancası saklar
    if (dwgSource.bytes) { try { stampRaw(dwgSource.bytes, [out.entities, ...out.blocks.map((b) => b.entities)]); } catch { /* kap çözülemedi: yerinde kayıt da aynı nedenle reddedilir */ } }
  }
  if (isDxf) splitPaper(out); // R12: kâğıt uzayı nesneleri (67) paftaya
  if (isDxf) fixViewportIds([out.entities, ...out.blocks.map((b) => b.entities)], out.x2?.vps); // u2-10a
  fixViewportTwist([out.entities, ...out.blocks.map((b) => b.entities)], out.x2);
  sortBlocks(out.blocks, out.x2?.sort); // u2-10a: blok içi çizim sırası, INSERT geometrisi (işçide ya da doc.load'da) kurulmadan önce
  for (const [k, v] of Object.entries(cmdVars)) { try { out.header[k] = SYSVARS.normalize(k, isDxf && SYSVARS.entry(k)?.fromDxf ? SYSVARS.entry(k).fromDxf(v) : v); } catch { /* aralık dışı değer: varsayılan kullanılır */ } }
  if (cel) Object.assign(out.header, cel);
  if (xref?.insbase) out.header.INSBASE = xref.insbase; // BASE (src/cmdvars.js)
  const cycles = blockCycles(out.blocks);
  if (cycles.length) out.warnings = cycles.map((c) => ({ code: 'blockCycle', blocks: c })); // ana taraf uyarı gösterir
  if (cut) (out.warnings ||= []).push({ code: 'dxfCut' }); // src/ext/openguard.js
  skipped += dropOverLimit(out); // aşırı eğri derecesi: bellek / süre tüketmeden ayıklanır
  if (skipped) (out.warnings ||= []).push({ code: 'badEntity', n: skipped }); // src/ext/openguard.js
  if (damaged) (out.warnings ||= []).push({ code: 'badArray', n: damaged });
  if (isDxf && (damage.truncated || dxfTruncated(buffer))) (out.warnings ||= []).push({ code: 'truncated' }); // yarım dosya: src/ext/openguard.js
  if (isDxf && (lost > 0 || damage.odd)) Object.assign(damage, { status: 'repaired', dropped: damage.dropped + Math.max(0, lost), part: !(damage.dropped + Math.max(0, lost)) }); // yapı sağlam görünüyor ama okuyucu kayıt atladı / atlamış olabilir
  if (tinfo.bad) (out.warnings ||= []).push({ code: 'badChars' });
  const rep = damageReport(damage, readError, isDxf);
  // Hiçbir şey okunamadıysa boş çizim açılmaz: kullanıcı çizimin gerçekten boş olduğunu sanabilirdi (sağlam çizimde en az "0" katmanı vardır)
  if (rep && !out.layers?.length && ![out, ...out.blocks, ...out.layouts].some((x) => x.entities?.length)) throw new Error(N_('Dosyada okunabilen çizim verisi bulunamadı (dosya bozuk ya da DWG / DXF değil). Varsa .bak yedeğini KURTAR komutuyla açın.'));
  if (rep) out.damage = rep; // src/ext/openguard.js: bildirim + özgün dosyanın üzerine kaydetme koruması
  return out;
}
