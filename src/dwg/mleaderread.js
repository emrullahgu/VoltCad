// MULTILEADER / LEADER okuma eki: libredwg-web'in eksik ya da bozuk verdiği alanlar dosya belleğinden tamamlanır.
//   - R2004 ve öncesinde MULTILEADER yazısı UTF-16 sanılıyor ("xx\P…" → Çince harfler): baytlar kod sayfasıyla çözülür. DXF okuyucusu yazıyı
//     her sürümde bayt olarak saklar: R2007+ DXF'te de aynı hata vardı, UTF-16 sonu arandığından yazının ardındaki bellek de okunuyordu
//   - tutamaçla verilen ok bloğu, içerik bloğu, yazı stili ve MLEADERSTYLE adları (e._mlr) — nesne tablodan bağımsız çizilir
//   - MLEADERSTYLE tablosu (out.mlstyles) · LEADER ok boyu ve bloğu (e._lar: DIMASZ × DIMSCALE, DIMLDRBLK)
// dwg_free'den ÖNCE çağrılır (fixMLeaderTexts); resolveMLeaders yalnız dönüştürülmüş veriyi kullanır. DOM yok.
// SPDX-License-Identifier: GPL-3.0-or-later
import { foreignInsert } from '../mleaderdraw.js';
import { codepageLabel, xdataTagsFromLibredwg } from '../dxfpass.js';

const CP = { 28: 1250, 29: 1251, 30: 1252, 32: 1253, 33: 1254, 34: 1255, 35: 1256, 36: 1257, 44: 1258, 37: 874, 38: 932, 39: 936, 40: 949, 41: 950, 42: 1361 };
const MAX_TEXT = 1 << 20;
const hex = (v) => { if (v == null) return ''; try { return (typeof v === 'bigint' ? v : typeof v === 'number' ? BigInt(Math.round(v)) : BigInt('0x' + String(v).trim())).toString(16).toUpperCase(); } catch { return ''; } };
const unescU = (s) => s.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
const isML = (e) => e?.type === 'MULTILEADER' || e?.type === 'MLEADER';

/** Kod sayfalı (R2004 ve öncesi) bayt dizisi → metin; \U+XXXX açılır */
export function decodeCp(bytes, label = 'windows-1252') {
  let d; try { d = new TextDecoder(label); } catch { d = new TextDecoder('windows-1252'); }
  return unescU(d.decode(bytes));
}
function cString(lib, p) {
  const out = [];
  for (let at = p; out.length < MAX_TEXT; at += 64) {
    const b = lib.dwg_ptr_to_unsigned_char_array(at, 64) || [];
    const k = b.indexOf(0);
    if (k >= 0) { for (let i = 0; i < k; i++) out.push(b[i]); break; }
    if (!b.length) break;
    for (const x of b) out.push(x);
  }
  return Uint8Array.from(out);
}
/** R2004 ve öncesi: her MULTILEADER'ın yazısı ve blok öznitelikleri → Map(tutamaç → {text?, labels?: []}) */
export function readMLeaderTexts(lib, ptr, T, label) {
  const out = new Map(), N = lib.dwg_get_num_objects(ptr) || 0;
  const off = (c, f) => lib.dwg_dynapi_subclass_field_offset(c, f), str = (at) => { const p = lib.dwg_ptr_to_uint32_t_array(at, 1)?.[0]; return p ? decodeCp(cString(lib, p), label) : ''; };
  for (let i = 0; i < N; i++) {
    try {
      const o = lib.dwg_get_object(ptr, i);
      if (!o || lib.dwg_object_get_fixedtype(o) !== T.DWG_TYPE_MULTILEADER) continue;
      const h = hex(lib.dwg_object_get_handle_object(o).value), tio = lib.dwg_object_to_entity_tio(o);
      const ctx = tio + lib.dwg_dynapi_entity_field_offset(tio, 'ctx'), v = (f) => lib.dwg_dynapi_subclass_value(ctx, 'MLEADER_AnnotContext', f);
      const rec = {}, has = (r) => !!Number(r?.data ?? r);
      if (has(v('has_content_txt'))) rec.text = str(ctx + off('MLEADER_AnnotContext', 'content') + off('MLEADER_Content_MText', 'default_text'));
      const n = Number(lib.dwg_dynapi_entity_data(tio, 'num_blocklabels')) || 0, lp = lib.dwg_dynapi_entity_data(tio, 'blocklabels'), sz = lib.dwg_dynapi_subclass_size('LEADER_BlockLabel');
      if (n > 0 && lp) { rec.labels = []; for (let k = 0; k < Math.min(n, 1000); k++) rec.labels.push(str(lp + k * sz + off('LEADER_BlockLabel', 'label_text'))); }
      if (h) out.set(h, rec);
    } catch { /* tek nesne okunamadı: dönüştürücünün verdiği kalır */ }
  }
  return out;
}
const eachEntity = (db, fn) => { for (const e of db.entities || []) fn(e); for (const b of db.tables?.BLOCK_RECORD?.entries || []) for (const e of b.entities || []) fn(e); };

/** @param {{version: string, codepage?: string|number}} o version: AC1015 / AC1018 …; codepage: 'ANSI_1254' ya da DWG kod sayfası numarası; dxf: kaynak DXF (her sürümde bayt) */
export function fixMLeaderTexts(db, lib, ptr, T, { version = '', codepage = '', dxf = false } = {}) {
  if (!dxf && (!version || version >= 'AC1021')) return 0;
  let any = false; eachEntity(db, (e) => { any ||= isML(e); });
  if (!any) return 0;
  const label = codepageLabel(typeof codepage === 'number' ? `ANSI_${CP[codepage] || 1252}` : codepage), map = readMLeaderTexts(lib, ptr, T, label), seen = new Set();
  let n = 0;
  eachEntity(db, (e) => {
    if (!isML(e) || seen.has(e)) return;
    seen.add(e);
    const r = map.get(hex(e.handle));
    if (!r) return;
    if (r.text != null) { e.textContent = r.text; n++; }
    (e.blockAttributes || []).forEach((a, i) => { if (r.labels?.[i] != null) a.text = r.labels[i]; });
  });
  return n;
}

/** CMC renk alanı → ham renk; dönüştürücü yöntem baytını işaretli okuduğu için ACI / gerçek / katman renklerini Bloktan sanıyor */
const rawColor = (c) => { const v = c?.rgb, m = (v >>> 24) & 255; return v != null && m >= 0xc0 && m <= 0xc8 ? v | 0 : null; };
/** MULTILEADER ve MLEADERSTYLE renkleri (bütün sürümler) dosya belleğinden; dwg_free'den önce */
export function fixMLeaderColors(db, lib, ptr, T) {
  const ents = new Map(), stys = new Map((db.objects?.MLEADERSTYLE || []).map((s) => [hex(s.handle), s]));
  eachEntity(db, (e) => { if (isML(e)) { const h = hex(e.handle); if (ents.has(h)) ents.get(h).add(e); else ents.set(h, new Set([e])); } });
  if (!ents.size && !stys.size) return 0;
  const N = lib.dwg_get_num_objects(ptr) || 0, F = { leaderLineColor: 'line_color', textColor: 'text_color', blockContentColor: 'block_color' };
  let n = 0;
  for (let i = 0; i < N; i++) {
    try {
      const o = lib.dwg_get_object(ptr, i), ty = o && lib.dwg_object_get_fixedtype(o), ent = ty === T.DWG_TYPE_MULTILEADER;
      if (!ent && (ty !== T.DWG_TYPE_MLEADERSTYLE || ty === undefined)) continue;
      const h = hex(lib.dwg_object_get_handle_object(o).value), to = ent ? [...(ents.get(h) || [])] : stys.has(h) ? [stys.get(h)] : [];
      if (!to.length) continue;
      const tio = ent ? lib.dwg_object_to_entity_tio(o) : lib.dwg_object_to_object_tio(o), get = (f) => rawColor(lib.dwg_dynapi_entity_data(tio, f));
      for (const [k, f] of Object.entries(F)) { const v = get(f); if (v != null) { for (const e of to) e[k] = v; n++; } }
      if (ent && to[0].hasMText) {
        const c = tio + lib.dwg_dynapi_entity_field_offset(tio, 'ctx') + lib.dwg_dynapi_subclass_field_offset('MLEADER_AnnotContext', 'content');
        const bg = rawColor(lib.dwg_dynapi_subclass_data(c, 'MLEADER_Content_MText', 'bg_color'));
        if (bg != null) for (const e of to) e.textBackgroundColor = bg;
      }
    } catch { /* tek nesne okunamadı */ }
  }
  return n;
}

/** Tutamaçları adlara çevirir; MLEADERSTYLE tablosunu ve LEADER oklarını ekler. nameOf: stil tutamacı → ad (ACAD_MLEADERSTYLE sözlüğü) */
export function resolveMLeaders(out, db, nameOf = {}) {
  const blk = new Map(), sty = new Map(), ds = new Map(), attdef = new Map(), defs = new Map((out.blocks || []).map((b) => [b.name, b]));
  for (const b of db.tables?.BLOCK_RECORD?.entries || []) { blk.set(hex(b.handle), b.name); for (const e of b.entities || []) if (e.type === 'ATTDEF') attdef.set(hex(e.handle), String(e.tag ?? '')); }
  for (const s of db.tables?.STYLE?.entries || []) sty.set(hex(s.handle), s.name);
  for (const d of db.tables?.DIMSTYLE?.entries || []) ds.set(String(d.name ?? '').trim().toUpperCase(), d);
  const style = new Map();
  for (const s of db.objects?.MLEADERSTYLE || []) {
    const h = hex(s.handle), name = nameOf[h] || '';
    if (!name) continue;
    style.set(h, name);
    (out.mlstyles ||= []).push({ ...s, name, arrow: blk.get(hex(s.arrowheadId)) || '', block: blk.get(hex(s.blockContentId)) || '', tstyle: sty.get(hex(s.textStyleId)) || '' });
  }
  const seen = new Set();
  eachEntity(db, (e) => {
    if (seen.has(e)) return;
    seen.add(e);
    if (isML(e)) {
      const r = { arrow: blk.get(hex(e.arrowheadId)) || '', tstyle: sty.get(hex(e.textStyleId)) || '', style: style.get(hex(e.leaderStyleId)) || '' };
      const b = e.hasBlock ? blk.get(hex(e.blockContent?.blockContentId ?? e.blockContentId)) : null;
      if (b) { r.block = b; r.attrs = Object.fromEntries((e.blockAttributes || []).map((a) => [attdef.get(hex(a.id)), String(a.text ?? '')]).filter(([k]) => k)); }
      e._mlr = Object.fromEntries(Object.entries(r).filter(([, v]) => v));
      const ins = b && foreignInsert(e, defs);
      if (ins) e._mlr.ins = ins; // blok içerik eklemesi: sonraki işlemler blok tablosu gerektirmez
    } else if (e.type === 'LEADER') {
      const d = ds.get(String(e.styleName ?? '').trim().toUpperCase()) || {}, v = { DIMASZ: d.DIMASZ, DIMSCALE: d.DIMSCALE, DIMLDRBLK: typeof d.DIMLDRBLK === 'string' && !/^[0-9A-F]+$/i.test(d.DIMLDRBLK) ? d.DIMLDRBLK : blk.get(hex(d.DIMLDRBLK)) || '' };
      const x = xdataTagsFromLibredwg(e.xdata), at = x.findIndex((p, i) => p[0] === 1001 && String(p[1]).toUpperCase() === 'ACAD' && x[i + 1]?.[1] === 'DSTYLE');
      if (at >= 0) for (let i = at + 3; i + 1 < x.length && x[i][0] === 1070; i += 2) { if (+x[i][1] === 41) v.DIMASZ = +x[i + 1][1]; else if (+x[i][1] === 40) v.DIMSCALE = +x[i + 1][1]; else if (+x[i][1] === 341) v.DIMLDRBLK = blk.get(hex(x[i + 1][1])) || ''; }
      const a = (+v.DIMASZ >= 0 && v.DIMASZ != null ? +v.DIMASZ : 2.5) * (+v.DIMSCALE > 0 ? +v.DIMSCALE : 1);
      if (v.DIMASZ != null || v.DIMLDRBLK) e._lar = { s: a, ...(v.DIMLDRBLK ? { b: v.DIMLDRBLK } : {}) };
    }
  });
}
/** libredwg DICTIONARY nesnelerinden MLEADERSTYLE adları: {tutamaç: ad} */
export function mleaderStyleNames(db) {
  const want = new Set((db.objects?.MLEADERSTYLE || []).map((s) => hex(s.handle))), out = {};
  for (const d of db.objects?.DICTIONARY || []) for (const [k, v] of Object.entries(d.entries || {})) { const h = hex(v?.handle ?? v), n = hex(k); if (want.has(h)) out[h] = String(k); else if (want.has(n)) out[n] = String(v); }
  return out;
}
