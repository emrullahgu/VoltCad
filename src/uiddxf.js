// Kalıcı UID'lerin DXF 2004'te saklanması — saf mantık, DOM yok (kayıt: src/ext/vcad2.js).
//  - Model/pafta ve blok içi nesneler: 'VOLTCAD' APPID'li XDATA'da "_uid" anahtarı (1000 "_uid" + 1000 <uid>);
//    yazım/geri okuma src/dxfcompat.js'nin XDATA altyapısıyla (registerXdataField) yapılır.
//  - Katman, blok ve belge: OBJECTS bölümünde kök sözlüğe (named object dictionary) bağlı "VOLTCAD_UID" XRECORD'u.
//    Kayıt başına: 70 tür (0 katman, 1 blok, 2 belge, 3 ayar) · 2 ad · 320 tablo kaydı tutamacı (varsa) · 1 UID.
//    Geri okumada önce tutamaçla eşlenir (AutoCAD'de yeniden adlandırılan katman/blok da UID'sini korur), yoksa adla.
// Bu modül parser.worker.js'ten de içe aktarılır (uidTableFromLibredwg): ağır modül içe aktarmayın.
import { insertAll } from './dxf/pushall.js';
import { newUid, validUid, ensureDocUids } from './uid.js';
import { textSizeOf, isTemplateSize } from './props/current.js';
import { N_ } from './i18n.js';

export const UID_XRECORD = 'VOLTCAD_UID';
export const UID_XDATA_KEY = '_uid';
const KIND = { layer: 0, block: 1, doc: 2, set: 3 };

/** DXF yazımında UID'ler yazılsın mı (DXFUID: 1/0 — kapatılırsa XDATA ve XRECORD eklenmez) */
export const dxfUidOptions = { enabled: true };

const decodeDxfText = (s) => String(s ?? '').replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
const up = (s) => String(s ?? '').toUpperCase();

// ---------------------------------------------------------------- okuma (libredwg-web çıktısı)

/** XRECORD veri çiftleri ({code, value}) → {doc, layers:[{name, handle, uid}], blocks:[…], textSize?} */
export function parseUidRecords(data) {
  const out = { doc: null, layers: [], blocks: [] };
  let cur = null;
  const flush = () => {
    if (cur?.kind === KIND.set && cur.name === 'TEXTSIZE' && +cur.uid > 0) out.textSize = +cur.uid;
    if (cur && validUid(cur.uid)) {
      if (cur.kind === KIND.doc) out.doc = cur.uid;
      else if (cur.kind === KIND.layer) out.layers.push(cur);
      else if (cur.kind === KIND.block) out.blocks.push(cur);
    }
    cur = null;
  };
  for (const p of Array.isArray(data) ? data : []) {
    const c = p?.code, v = p?.value;
    if (c === 70) { flush(); cur = { kind: Number(v), name: '', handle: null, uid: null }; continue; }
    if (!cur) continue;
    if (c === 2) cur.name = decodeDxfText(v);
    else if (c === 320) cur.handle = v == null || v === '' ? null : up(v);
    else if (c === 1) cur.uid = String(v ?? '');
  }
  flush();
  return out;
}

/** libredwg-web db.objects → UID tablosu (yoksa / okunamazsa null) — parser.worker.js'te çağrılır */
export function uidTableFromLibredwg(objects) {
  try {
    let h = null;
    for (const d of objects?.DICTIONARY || []) {
      const v = d?.entries?.[UID_XRECORD];
      if (v != null) { h = up(v); break; }
    }
    if (!h) return null;
    const x = (objects.XRECORD || []).find((r) => up(r?.handle) === h);
    return x ? parseUidRecords(x.data) : null;
  } catch { return null; }
}

/**
 * Yükleme kancası (dxfcompat'ın XDATA geri yüklemesinden SONRA): katman/blok/belge UID'leri XRECORD'dan,
 * blok içi nesnelerin UID'leri XDATA'dan (readXdata: e → Map|null, ör. dxfcompat.voltcadXdata); ardından
 * eksikler atanır, yinelenenler (ör. AutoCAD'de COPY ile XDATA'sı kopyalanmış nesneler) yenilenir.
 */
export function applyDxfUids(db, doc, readXdata = null) {
  const t = db?.uids || null;
  const rep = { layers: 0, blocks: 0, blockEntities: 0, doc: false, assigned: 0, duplicates: 0 };
  doc.uid = validUid(t?.doc) ? t.doc : newUid(); // aynı belge nesnesi yeniden yüklenir: önceki çizimin UID'si kalmasın
  rep.doc = validUid(t?.doc);
  if (t) {
    const byName = (map, name) => {
      if (map.has(name)) return map.get(name);
      const u = up(name);
      for (const [k, v] of map) if (up(k) === u) return v;
      return null;
    };
    const handles = (list) => { const m = new Map(); for (const x of list || []) if (x?.handle != null) m.set(up(x.handle), x.name); return m; };
    const lh = handles(db.layers), bh = handles(db.blocks);
    const apply = (recs, hmap, map, key) => {
      const done = new Set();
      for (const r of recs) {
        const nm = (r.handle && hmap.get(r.handle)) ?? r.name;
        const o = byName(map, nm) || (nm !== r.name ? byName(map, r.name) : null);
        if (!o || done.has(o)) continue;
        o.uid = r.uid; done.add(o); rep[key]++;
      }
    };
    apply(t.layers, lh, doc.layers, 'layers');
    apply(t.blocks, bh, doc.blocks, 'blocks');
  }
  if (readXdata) {
    for (const b of doc.blocks.values()) for (const x of b?.entities || []) {
      let u = null;
      try { u = readXdata(x)?.get?.(UID_XDATA_KEY); } catch { /* bozuk XDATA */ }
      if (validUid(u)) { x.uid = u; rep.blockEntities++; }
    }
  }
  const r = ensureDocUids(doc);
  rep.assigned = r.assigned; rep.duplicates = r.duplicates;
  return rep;
}

// ---------------------------------------------------------------- yazma (dxf2004.js eklenti arayüzü w)

/** Sembol tablosundaki kayıtlar: AD (büyük harf, DXF kodlu) → tutamaç */
function tableHandles(w, table, type) {
  const { P } = w, m = new Map();
  let r;
  try { r = w.tableRange(table); } catch { return m; }
  if (!r || r.s < 0) return m;
  for (let i = r.s + 1; i < r.e; i++) {
    if (P[i][0] !== 0 || P[i][1] !== type) continue;
    let h = null, n = null;
    for (let j = i + 1; j < r.e && P[j][0] !== 0; j++) {
      if (P[j][0] === 5 && h == null) h = String(P[j][1]);
      else if (P[j][0] === 2 && n == null) n = String(P[j][1]);
    }
    if (h && n != null) m.set(up(n), h);
  }
  return m;
}

/** XRECORD veri çiftleri ([[kod, değer], …]) */
export function uidRecordPairs(doc, enc, layerHandles = new Map(), blockHandles = new Map()) {
  const out = [[70, String(KIND.doc)], [2, ''], [1, doc.uid]], ts = textSizeOf(doc);
  if (isTemplateSize(ts)) out.push([70, String(KIND.set)], [2, 'TEXTSIZE'], [1, String(ts)]); // başlıktaki aynı değer dokunulmamış varsayılan sayılmasın
  const rec = (kind, name, uid, hmap) => {
    if (!validUid(uid)) return;
    const n = enc(name);
    out.push([70, String(kind)], [2, n]);
    const h = hmap.get(up(n));
    if (h) out.push([320, h]);
    out.push([1, uid]);
  };
  for (const L of doc.layers.values()) rec(KIND.layer, L.name, L.uid, layerHandles);
  // _table: açılışta tablodan türeyen *U bloğu (dxfcompat tableToInsert); tablo değişmediyse kaynak yamasında bu blok yazılmaz, tutamacı gösterilmez
  for (const [name, b] of doc.blocks) if (!/^\*(model|paper)_space/i.test(name) && !b?._table) rec(KIND.block, name, b?.uid, blockHandles);
  return out;
}

/** registerDxfFinalizer: kök sözlüğe "VOLTCAD_UID" girdisi + XRECORD */
export function writeUidXrecord(w) {
  if (!dxfUidOptions.enabled) return false;
  const { P, find, doc } = w;
  ensureDocUids(doc);
  const os = find((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1]?.[1] === 'OBJECTS');
  if (os < 0) return false;
  const root = find((p) => p[0] === 0 && (p[1] === 'DICTIONARY' || p[1] === 'ACDBDICTIONARYWDFLT'), os);
  if (root < 0 || P[root + 1]?.[0] !== 5) return false;
  const rootH = String(P[root + 1][1]);
  let re = root + 1; while (re < P.length && P[re][0] !== 0) re++;
  for (let i = root + 1; i < re; i++) if (P[i][0] === 3 && P[i][1] === UID_XRECORD) return false; // zaten var
  const h = w.H();
  const data = uidRecordPairs(doc, w.enc, tableHandles(w, 'LAYER', 'LAYER'), tableHandles(w, 'BLOCK_RECORD', 'BLOCK_RECORD'));
  P.splice(re, 0, [3, UID_XRECORD], [350, h]);
  const oe = find((p) => p[0] === 0 && p[1] === 'ENDSEC', os);
  insertAll(P, oe, [[0, 'XRECORD'], [5, h], [102, '{ACAD_REACTORS'], [330, rootH], [102, '}'], [330, rootH], [100, 'AcDbXrecord'], [280, '1']].concat(data));
  return true;
}

const ensured = new WeakSet();
/** XDATA alanı tanımı (registerXdataField): model/pafta ve blok içi nesnelerde "_uid" */
export const uidXdataField = {
  key: UID_XDATA_KEY,
  label: N_('Kalıcı kimlik (UID)'), // gösterimde t() (worker da içe aktarır)
  inBlocks: true,
  get(e, doc, w) {
    if (!dxfUidOptions.enabled) return undefined;
    // her DXF yazımının (w) başında bir kez: çalışma sırasında oluşan katman/blok/blok içi nesnelere UID atanır
    if (w && doc && !ensured.has(w)) { ensured.add(w); ensureDocUids(doc); }
    return validUid(e?.uid) ? e.uid : undefined;
  },
  set(e, v) { if (validUid(v)) e.uid = v; },
};
