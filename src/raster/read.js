// Raster resim okuma (Ü2.4) — saf mantık, DOM yok. src/parsecore.js çağırır.
// DWG: libredwg-web dönüştürücüsü IMAGE'ın kırpma noktalarını (2 sayılık) 3 sayılık nokta dizisi gibi okur: sınır bozuk çıkar. Burada
//      doğru boyla yeniden okunur; IMAGEDEF, ACAD_IMAGE_DICT ve RASTERVARIABLES bağlanır.
// DXF: aynı alanlar ham metinden okunur (LibreDWG'nin DXF okuyucusu 290 ters kırpmayı ve yolun Türkçe harflerini güvenilir vermez).
// Çıktı: {vars: {frame, quality, units, h} | null, defs: [{h, key, path, w, h…}]} — varlıklara e._idef ve düzeltilmiş kırpma yazılır.
import { stemOf } from './image.js';

const normH = (h) => { const s = String(h ?? '').trim().toUpperCase().replace(/^0+/, ''); return /^[0-9A-F]{1,16}$/.test(s) ? s : null; };
const up = (s) => String(s ?? '').trim().toUpperCase();
/** Tek kayıtta okunacak en çok grup (bozuk dosyada kaydın sonu hiç gelmeyebilir) */
const MAX_PAIRS = 4e6;
const MAX_PATH = 32767;
const cleanPath = (s) => String(s ?? '').replace(/\0[\s\S]*$/, '').replace(/[\u0001-\u001f]/g, '').slice(0, MAX_PATH);

/** DXF metin kaçışı \U+XXXX */
const decU = (s) => String(s).replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

/** Metinde verilen türdeki kayıtlar: [tür, çiftler]. Yalnız eşleşen kayıtlar ayrıştırılır (büyük dosyada bütün satırlar bölünmez) */
function* records(text, types) {
  const re = new RegExp(`(?:^|\\n)[ \\t]*0[ \\t]*\\r?\\n[ \\t]*(${types.join('|')})[ \\t]*\\r?\\n`, 'g');
  let m;
  while ((m = re.exec(text))) {
    const P = [];
    let i = re.lastIndex, end = i;
    const line = () => { if (i >= text.length) return null; let j = text.indexOf('\n', i); if (j < 0) j = text.length; const s = text.slice(i, text[j - 1] === '\r' ? j - 1 : j); i = j + 1; return s; };
    for (let n = 0; n < MAX_PAIRS; n++) {
      end = i;
      const c = line(); if (c == null) break;
      const code = parseInt(c, 10);
      if (code === 0 || !Number.isFinite(code)) break;
      const v = line(); if (v == null) break;
      P.push([code, v]);
    }
    yield [m[1], P];
    re.lastIndex = Math.max(m.index + 1, end - 1); // sonraki kaydın "\n  0" öneki yakalansın
  }
}
/** Kayıt tutamacı: ilk 100'den önceki 5 */
const handleOf = (P) => { for (const [c, v] of P) { if (c === 5) return normH(v); if (c === 100) break; } return null; };
/** Alt sınıf gövdesi (100 adı … bir sonraki 100 / XDATA) */
function body(P, name) {
  const s = P.findIndex(([c, v]) => c === 100 && up(v) === name);
  const a = s < 0 ? 0 : s + 1;
  let b = a; while (b < P.length && P[b][0] !== 100 && P[b][0] < 1000) b++;
  return P.slice(a, b);
}

const HAS = /\n[ \t]*(?:IMAGE|IMAGEDEF|WIPEOUT|RASTERVARIABLES)[ \t]*\r?\n/;
/** DXF metni → {ents: Map(tutamaç → kırpma alanları), defs: Map, dict: Map(def tutamacı → anahtar), vars} | null */
export function scanDxfImages(text) {
  if (!text || !HAS.test(text)) return null;
  const ents = new Map(), defs = new Map(), dict = new Map();
  let vars = null, wframe;
  for (const [type, P] of records(text, ['IMAGEDEF', 'IMAGE', 'WIPEOUT', 'RASTERVARIABLES', 'WIPEOUTVARIABLES'])) {
    const h = handleOf(P); if (!h) continue;
    if (type === 'IMAGEDEF') {
      const o = { h0: h, path: '', w: 0, h: 0, px: 1, py: 1, loaded: 1, units: 0 };
      for (const [c, v] of body(P, 'ACDBRASTERIMAGEDEF')) {
        if (c === 1) o.path = cleanPath(decU(v)); else if (c === 10) o.w = +v || 0; else if (c === 20) o.h = +v || 0; else if (c === 11) o.px = +v || 0; else if (c === 21) o.py = +v || 0;
        else if (c === 280) o.loaded = parseInt(v, 10) || 0; else if (c === 281) o.units = parseInt(v, 10) || 0;
      }
      defs.set(h, o);
    } else if (type === 'WIPEOUTVARIABLES') {
      for (const [c, v] of body(P, 'ACDBWIPEOUTVARIABLES')) if (c === 70) wframe = parseInt(v, 10) || 0;
    } else if (type === 'RASTERVARIABLES') {
      vars = { h };
      for (const [c, v] of body(P, 'ACDBRASTERVARIABLES')) { const n = parseInt(v, 10) || 0; if (c === 70) vars.frame = n; else if (c === 71) vars.quality = n; else if (c === 72) vars.units = n; }
    } else {
      const o = { path: [], type: 1, mode: 0, clipping: undefined, def: null, react: null };
      for (const [c, v] of body(P, type === 'IMAGE' ? 'ACDBRASTERIMAGE' : 'ACDBWIPEOUT')) {
        if (c === 14) o.path.push({ x: +v || 0, y: 0 }); else if (c === 24 && o.path.length) o.path[o.path.length - 1].y = +v || 0;
        else if (c === 71) o.type = parseInt(v, 10) || 1; else if (c === 290) o.mode = parseInt(v, 10) ? 1 : 0; else if (c === 280) o.clipping = parseInt(v, 10) || 0;
        else if (c === 340) o.def = normH(v); else if (c === 360) o.react = normH(v);
      }
      ents.set(h, o);
    }
  }
  if (defs.size) {
    const m = /\n[ \t]*3[ \t]*\r?\n[ \t]*ACAD_IMAGE_DICT[ \t]*\r?\n[ \t]*3[56]0[ \t]*\r?\n[ \t]*([0-9A-Fa-f]+)/i.exec(text);
    const dh = m && normH(m[1]);
    if (dh) for (const [, P] of records(text, ['DICTIONARY'])) {
      if (handleOf(P) !== dh) continue;
      for (let i = 0; i + 1 < P.length; i++) if (P[i][0] === 3 && (P[i + 1][0] === 350 || P[i + 1][0] === 360)) { const h = normH(P[i + 1][1]); if (h) dict.set(h, decU(P[i][1])); }
      break;
    }
  }
  return { ents, defs, dict, vars, wframe };
}

/** LibreDWG belgesinden (dwg_free öncesi) aynı yapı; kırpma dizisi WASM belleğine sığmıyorsa okunmaz (null: dönüştürücününki silinir) */
export function readDwgImages(lib, ptr, T, db) {
  const ents = new Map(), defs = new Map(), dict = new Map();
  let vars = null;
  let wframe;
  const n = lib.dwg_get_num_objects(ptr), heap = lib.wasmInstance?.HEAPU8?.length || 256 * 1024 * 1024;
  for (let i = 0; i < n; i++) {
    try {
      const obj = lib.dwg_get_object(ptr, i);
      const ty = obj && lib.dwg_object_get_fixedtype(obj);
      if (ty !== T.DWG_TYPE_IMAGE && ty !== T.DWG_TYPE_WIPEOUT && ty !== T.DWG_TYPE_IMAGEDEF && ty !== T.DWG_TYPE_RASTERVARIABLES && ty !== T.DWG_TYPE_WIPEOUTVARIABLES) continue;
      const ent = ty === T.DWG_TYPE_IMAGE || ty === T.DWG_TYPE_WIPEOUT;
      const tio = ent ? lib.dwg_object_to_entity_tio(obj) : lib.dwg_object_to_object_tio(obj);
      const hv = lib.dwg_object_get_handle_object(obj)?.value;
      const h = hv == null ? null : normH(Number(hv).toString(16));
      if (!tio || !h) continue;
      const g = (k) => { try { return lib.dwg_dynapi_entity_data(tio, k); } catch { return undefined; } };
      if (ty === T.DWG_TYPE_WIPEOUTVARIABLES) { const v = g('display_frame'); if (v != null) wframe = Number(v) || 0; continue; }
      if (ent) {
        const cnt = Number(g('num_clip_verts')) || 0, p = g('clip_verts');
        const path = cnt > 0 && p && cnt * 16 <= heap ? (lib.dwg_ptr_to_point2d_array(p, cnt) || []).map((q) => ({ x: q.x, y: q.y })) : [];
        const ref = (k) => { try { const r = g(k); return r ? normH(lib.dwg_ref_get_id(r)) : null; } catch { return null; } };
        ents.set(h, { path, type: Number(g('clip_boundary_type')) || 1, mode: Number(g('clip_mode')) ? 1 : 0, clipping: Number(g('clipping')) || 0, def: ref('imagedef'), react: ref('imagedefreactor') });
      } else if (ty === T.DWG_TYPE_IMAGEDEF) {
        const s = g('image_size'), q = g('pixel_size');
        defs.set(h, { h0: h, path: cleanPath(g('file_path')), w: s?.x || 0, h: s?.y || 0, px: q?.x || 0, py: q?.y || 0, loaded: Number(g('is_loaded')) || 0, units: Number(g('resunits')) || 0 });
      } else vars = { h, frame: Number(g('image_frame')) || 0, quality: Number(g('image_quality')) || 0, units: Number(g('units')) || 0 };
    } catch { /* tek kayıt okunamadı */ }
  }
  if (!ents.size && !defs.size) return null;
  const D = db?.objects?.DICTIONARY || [];
  let dh = null;
  for (const d of D) for (const [k, h] of Object.entries(d?.entries || {})) if (up(k) === 'ACAD_IMAGE_DICT') dh = normH(h);
  const dd = dh && D.find((d) => normH(d?.handle) === dh);
  for (const [k, h] of Object.entries(dd?.entries || {})) { const n2 = normH(h); if (n2) dict.set(n2, k); }
  return { ents, defs, dict, vars, wframe };
}

/** Okunan bilgiyi dönüştürücünün varlıklarına işle. Dönüş: ayrıştırıcı çıktısının 'raster' alanı */
export function applyImages(db, info) {
  if (!info) return null;
  const { ents, defs, dict, vars, wframe } = info;
  const keyOf = (d) => dict.get(d.h0) || stemOf(d.path) || 'IMAGE';
  const one = (e) => {
    if (!e || (e.type !== 'IMAGE' && e.type !== 'WIPEOUT')) return;
    const o = ents.get(normH(e.handle));
    if (!o) { if (e.type === 'IMAGE') { e.clippingBoundaryPath = []; e.countBoundaryPoints = 0; e.clipping = 0; } return; }
    e.clippingBoundaryPath = o.path; e.countBoundaryPoints = o.path.length; e.clippingBoundaryType = o.type; e.clipMode = o.mode;
    if (o.clipping !== undefined) e.clipping = o.clipping;
    if (e.type === 'WIPEOUT' && wframe === 0) e._frame = false; // WIPEOUTFRAME = 0: maskenin çerçevesi çizilmez
    if (e.type !== 'IMAGE') return;
    const d = o.def && defs.get(o.def);
    if (d) e._idef = { key: keyOf(d), ...d };
    if (o.react) e.imageDefReactorHandle = o.react;
  };
  for (const e of db.entities || []) one(e);
  for (const b of db.tables?.BLOCK_RECORD?.entries || []) for (const e of b?.entities || []) { one(e); if (e?.type === 'WIPEOUT' && /^\*D/i.test(b.name || '')) e._frame = false; } // ölçü yazısının zemini çerçevesizdir
  const used = new Set([...ents.values()].map((o) => o.def));
  return { vars, unused: [...defs.values()].filter((d) => !used.has(d.h0)).map((d) => ({ key: keyOf(d), ...d })) };
}
