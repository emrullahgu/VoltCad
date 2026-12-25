// Çizdirme özellikleri: katman çizdirme bayrağı (DXF 290) ve saydamlık (nesne 440, katman AcCmTransparency XDATA) — DOM yok.
// Ayrıntı: docs/features/publish.md "Saydamlık ve çizdirme bayrağı"
//
// Neden ham DXF taraması: libredwg-web 0.9.4 DXF girişinde
//   * 440 değerinin alfa baytını kaybeder (0x0200007F → transparency = 2, transparencyType = 3),
//   * 290 grubu YAZILMAMIŞ katmanda da plotFlag = 0 verir (290'ın varsayılanı 1'dir; VoltCAD'in kendi DXF'i 290 yazmaz),
//   * katman saydamlığını (1001 AcCmTransparency / 1071) hiç vermez.
// DWG girişinde plotFlag doğrudur; nesne saydamlığı libredwg'nin verdiği kadarıyla kullanılır (primAlpha), katman
// saydamlığı ve açıklaması katman kaydının XDATA'sından okunur (applyDwgLayerXdata).

const PACKED = 0x02000000; // DXF 440 / 1071: 0x02000000 | alfa (0..255); 0 = ByLayer, 0x01000000 = ByBlock
const LF = 10, CR = 13, SP = 32, TAB = 9;

/** 440 / 1071 değeri → saydamlık % (0..90); açık alfa değilse 0 */
export function alphaToPercent(v) {
  const n = Number(v) >>> 0;
  if (!(n & PACKED)) return 0;
  return Math.max(0, Math.min(90, Math.round((1 - (n & 0xff) / 255) * 100)));
}

/** Ayrıştırılmış katman kaydı (db.layers) → VoltCAD katmanına eklenecek alanlar ({plot: false}? {transparency: %}?) */
export function layerPlotProps(l) {
  const o = {};
  if (l?.plotFlag === 0 || l?.plotFlag === false) o.plot = false;
  if (l?.transparencyPct > 0) o.transparency = Math.min(90, l.transparencyPct);
  if (l?.layerDesc) o.desc = l.layerDesc;
  return o;
}

/** Bayt dizisi → metin: UTF-8 (R2007+), değilse Windows-1254; \\U+XXXX kaçışları çözülür */
function textOf(u8) {
  let s;
  try { s = new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch { s = new TextDecoder('windows-1254').decode(u8); }
  return s.replace(/\r$/, '').replace(/\\U\+([0-9A-Fa-f]{4})/g, (m, x) => String.fromCharCode(parseInt(x, 16))).trim();
}

const normH = (s) => String(s).trim().toUpperCase().replace(/^0+(?=.)/, '');

/**
 * ASCII DXF baytlarından yalnız çizdirme özelliklerini tarar (metin çözmeden; büyük dosyada ek dizge üretmez).
 * @param {Uint8Array} u8
 * @returns {{layers: Map<string, {plot: boolean, tr: number}>, ents: Map<string, number>}|null} tutamaç → değer; ikili DXF → null
 */
export function scanDxfPlotProps(u8) {
  const n = u8.length;
  const str = (a, b) => { let s = ''; for (let i = a; i < b; i++) s += String.fromCharCode(u8[i]); return s.trim(); };
  if (str(0, Math.min(n, 18)) === 'AutoCAD Binary DXF') return null;
  const layers = new Map(), ents = new Map();
  let pos = n > 2 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf ? 3 : 0;
  let section = '', type = '', handle = null, sub = 0, group = false, app = null, plot = true, tr = null, code440 = null, wantSection = false, flags = null, off = null, name = '', aci = 0, desc = '';
  const flush = () => {
    // tutamaçsız eski DXF (R12): katman adıyla ('n|AD')
    if (type === 'LAYER' && section === 'TABLES') { if (handle || name) layers.set(handle || 'n|' + name, { plot, tr: tr ?? 0, flags, off, aci, desc }); return; }
    if (!handle) return;
    if (code440 != null && (section === 'ENTITIES' || section === 'BLOCKS')) ents.set(handle, code440);
  };
  while (pos < n) {
    // grup kodu satırı
    let neg = false, code = 0, digits = 0;
    while (pos < n && u8[pos] !== LF) {
      const c = u8[pos++];
      if (c >= 48 && c <= 57) { code = code * 10 + (c - 48); digits++; } else if (c === 45) neg = true; else if (c !== SP && c !== CR && c !== TAB) return { layers, ents }; // bozuk: o ana kadarki veri
    }
    pos++;
    if (!digits) { if (pos >= n) break; return { layers, ents }; }
    const a = pos;
    let b = u8.indexOf(LF, pos); if (b < 0) b = n;
    pos = b + 1;
    if (neg) continue;
    if (code === 0) {
      flush();
      type = str(a, b).toUpperCase(); handle = null; sub = 0; group = false; app = null; plot = true; tr = null; code440 = null; flags = null; off = null; name = ''; aci = 0; desc = '';
      wantSection = type === 'SECTION';
      if (type === 'ENDSEC') section = '';
      continue;
    }
    if (wantSection && code === 2) { section = str(a, b).toUpperCase(); wantSection = false; continue; }
    if (section !== 'TABLES' && section !== 'ENTITIES' && section !== 'BLOCKS') continue;
    if (code === 1001) { app = str(a, b).toUpperCase(); continue; }
    if (app === 'ACAECLAYERSTANDARD' && code === 1000 && type === 'LAYER') { desc = textOf(u8.subarray(a, b)); continue; } // 1000 "" / 1000 açıklama
    if (app !== null) { if (code === 1071 && app === 'ACCMTRANSPARENCY') tr = alphaToPercent(parseInt(str(a, b), 10)); continue; }
    if (code === 100) sub++;
    else if (code === 102) group = u8[a] === 0x7b || str(a, b).startsWith('{');
    else if (group) continue;
    else if (code === 5 && handle == null && sub === 0) handle = normH(str(a, b));
    else if (code === 2 && type === 'LAYER') name = str(a, b).toUpperCase();
    else if (code === 70 && type === 'LAYER') flags = parseInt(str(a, b), 10) || 0;
    else if (code === 62 && type === 'LAYER') { const c = parseInt(str(a, b), 10) || 0; off = c < 0; if (aci >= 0) aci = Math.abs(c); }
    else if (code === 420 && type === 'LAYER') aci = -1; // gerçek renk
    else if (code === 290 && type === 'LAYER') plot = parseInt(str(a, b), 10) !== 0;
    else if (code === 440 && sub <= 1) code440 = parseInt(str(a, b), 10) >>> 0; // yalnız AcDbEntity bölümü
  }
  flush();
  return { layers, ents };
}

/** R2000–2004 kaydında uygulama adının 8 bitlik baytları UTF-16 gibi çiftlenmiş gelir ("AcCm…" → "捁浃…") */
const appOf = (s) => { const v = String(s ?? ''); return (/[^\x00-\xff]/.test(v) ? [...v].map((c) => { const x = c.charCodeAt(0); return String.fromCharCode(x & 255, x >> 8); }).join('') : v).replace(/\0/g, '').toUpperCase(); };
/**
 * DWG katman kayıtlarının XDATA'sı (dwg_free öncesi): AcCmTransparency 1071 → saydamlık, AcAecLayerStandard 1000 "" / 1000 → açıklama.
 * Nesne ve varlık kayıtlarının XDATA alanları LibreDWG'de aynı yerdedir (objid, tio, dwg, num_eed, eed); varlık okuyucusu ikisini de okur.
 */
export function applyDwgLayerXdata(lib, ptr, db, T) {
  const by = new Map((db?.tables?.LAYER?.entries || []).map((L) => [String(L?.name ?? ''), L]));
  for (let i = 0, n = Number(lib.dwg_get_num_objects(ptr)) || 0; i < n && by.size; i++) {
    const o = lib.dwg_get_object(ptr, i);
    if (!o || lib.dwg_object_get_fixedtype(o) !== T.DWG_TYPE_LAYER) continue;
    const nm = String(lib.dwg_dynapi_entity_data(lib.dwg_object_to_object_tio(o), 'name') ?? ''), L = by.get(nm), x = L && lib.dwg_object_entity_get_xdata(lib.dwg_object_to_object(o));
    by.delete(nm);
    for (const a of Array.isArray(x) ? x : []) {
      const app = appOf(a?.appName), v = Array.isArray(a?.value) ? a.value : [];
      if (app !== TR_APP && app !== DESC_APP) continue;
      const tr = app === TR_APP ? alphaToPercent(v.find((p) => p?.code === 1071)?.value) : 0;
      if (tr) L.transparencyPct = tr;
      const s = v.filter((p) => p?.code === 1000).map((p) => String(p.value ?? '')); // çatal yazıcı iki uygulamayı tek kayıtta birleştirir
      const d = (s[1] ?? '').replace(/\\U\+([0-9A-Fa-f]{4})/g, (m, h) => String.fromCharCode(parseInt(h, 16))).trim();
      if (d && !d.includes('\uFFFD')) L.layerDesc = d; // çözülemeyen kod sayfası: bozuk metin gösterilmez
    }
  }
}
const TR_APP = 'ACCMTRANSPARENCY', DESC_APP = 'ACAECLAYERSTANDARD';

/** Ayrıştırıcı çıktısındaki (libredwg-web database) katman ve nesneleri DXF'in gerçek 290 / 440 / 1071 değerleriyle düzeltir */
export function applyDxfPlotProps(db, buffer) {
  const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let scan = null;
  try { scan = scanDxfPlotProps(u8); } catch { /* taranamadı: katmanlar çizdirilir sayılır */ }
  for (const L of db?.tables?.LAYER?.entries || []) {
    const r = (L?.handle != null && scan?.layers.get(normH(L.handle))) || scan?.layers.get('n|' + String(L?.name ?? '').toUpperCase());
    L.plotFlag = r && !r.plot ? 0 : 1;
    if (r?.tr) L.transparencyPct = r.tr;
    if (r?.desc) L.layerDesc = r.desc;
    // Ü2.10a: LibreDWG DXF girişinde katman durumunu yanlış bitlerden okur (kilitli → "yeni pencerede donuk", "yeni pencerede donuk" → kapalı,
    // kapalı → açık). DXF: 70 → 1 donuk, 2 yeni pencerede donuk, 4 kilitli; 62 eksi → kapalı
    if (r?.flags != null) { L.frozen = !!(r.flags & 1); L.frozenInNew = !!(r.flags & 2); L.locked = !!(r.flags & 4); }
    if (r?.off && r.aci >= 1 && r.aci <= 255) L.colorIndex = r.aci; // kapalı katmanın eksi renk numarası 256'nın tümleyenine dönüşüyordu
    if (r?.off != null || r?.flags != null) L.off = !!r.off;
  }
  const fix = (list) => {
    for (const e of list || []) {
      if (!e) continue;
      const v = e.handle != null ? scan?.ents.get(normH(e.handle)) : undefined;
      if (v !== undefined) { e.transparency = v & PACKED ? v : 0; e.transparencyType = v & PACKED ? 3 : v & 0x01000000 ? 1 : 0; }
      else if (e.transparencyType) { e.transparency = 0; e.transparencyType = 0; } // alfa baytı bilinmiyor
      if (e.attribs) fix(e.attribs); // r6: blok öznitelikleri
    }
  };
  fix(db?.entities);
  for (const b of db?.tables?.BLOCK_RECORD?.entries || []) fix(b?.entities);
  return db;
}
