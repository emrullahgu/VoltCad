// İşlem API'si v1 — UID anahtarlı, toplu, tek geri alma adımlı belge düzenleme (saf mantık, DOM yok).
// Kayıt / arayüz: src/ext/journal.js; sürümlü genel API: src/ext-api.js getApi(); belgeler: docs/features/journal.md.
//
// İşlem (op) biçimi — düz JSON, nesneler kalıcı UID ile (src/uid.js) anılır:
//   {op:'add', entity:{type, layer, …}, uid?}             nesne ekler (uid verilmezse yeni UID; verilirse korunur)
//   {op:'mod', uid, patch:{k: v | null}}                  sığ birleştirme; null değerli anahtar silinir
//   {op:'mod', uid, entity:{…}}                           nesneyi tümüyle değiştirir (UID aynı kalır)
//   {op:'del', uid}                                       nesneyi siler
//   {op:'setvar', name, value}                            sistem değişkeni (LTSCALE, INSUNITS, PSLTSCALE + registerSysvar kayıtları)
//   {op:'layer', name, props?, replace?}                  katman oluştur / özellik değiştir (replace: tüm nesne yeniden yazılır)
//   {op:'layer', name, delete:true, soft?}                boş katmanı siler (soft: silinemezse sessizce atlanır)
//   {op:'block', name, def:{basePoint, entities, …}}      blok tanımı oluştur / değiştir
//   {op:'block', name, delete:true, soft?}                başvurulmayan bloğu siler
//   {op:'order', uids:[…], soft?}                         çizim sırası: listedekiler bu sırayla başa, kalanlar eski sırayla sonra
//
// Anlam (FreeCAD doCommand → MacroManager ve Onshape "microversion" fikirlerinden esinlenildi; kod alınmadı):
//  - Toplu işlem ATOMİKTİR: önce sanal durum üzerinde sırayla doğrulanır; tek hata varsa hiçbir şey uygulanmaz.
//  - Aynı UID'ye yapılan ardışık işlemler birleştirilir (add + mod → add, add + del → hiçbir şey, del + add → mod).
//  - Uygulama TEK geri alma adımıdır (document.commit); katman / değişken / blok / sıra değişiklikleri kancalarla aynı adımdadır.
//  - dryRun: belge değişmez; özet ve ters işlemler yine üretilir (önizleme / AI ajanı onayı için).
//  - Ters işlemler (inverse): uygulanınca belge önceki durumuna döner (geri al ile aynı sonuç, fakat yeni bir adım olarak).
import { validUid, newUid } from './uid.js';
import { safeJson } from './histstore.js';
import { t, tn } from './i18n.js';

export const OPS_VERSION = 1;
export const OP_KINDS = ['add', 'mod', 'del', 'setvar', 'layer', 'block', 'order'];

const clone = (o) => (o == null ? o : structuredClone(o));
const isObj = (o) => o != null && typeof o === 'object' && !Array.isArray(o);
const same = (a, b) => a === b || (a != null && b != null && safeJson(a) === safeJson(b));
const TYPE_RE = /^[A-Za-z0-9_*$-]{1,64}$/;
const BAD_NAME_RE = /[<>\\/":;?*|=,`\u0000-\u001f]/;
const LAYER_BOOL = ['off', 'frozen', 'locked', 'plot'];

/** Katman / blok adı geçerli mi (AutoCAD'de yasak karakterler yok, 1–255 karakter, baş/son boşluk yok) */
export const nameOk = (n) => typeof n === 'string' && n.length > 0 && n.length <= 255 && n.trim() === n && !BAD_NAME_RE.test(n);
/** Dış başvuruya bağımlı ad ("XR|DUVAR"): DWG/DXF'te geçerlidir; iki parça da nameOk olmalı */
const xrefNameOk = (n) => typeof n === 'string' && n.length <= 255 && /^[^|]+\|[^|]+$/.test(n) && n.split('|').every(nameOk);
/** Katman adı: nameOk ya da dış başvuruya bağımlı ad (sürüm geri yükleme / günlük yeniden oynatma bunları taşır) */
export const layerNameOk = (n) => nameOk(n) || xrefNameOk(n);
/** Blok adı: nameOk, dış başvuruya bağımlı ad ya da anonim blok (*D1 ölçü, *U12, *X3 tarama, *T5 tablo, *E, *A) */
export const blockNameOk = (n) => nameOk(n) || xrefNameOk(n) || (typeof n === 'string' && /^\*[A-Za-z][0-9]{0,9}$/.test(n));

let seq = 0;
/** Belgede kullanılmayan yeni nesne kimliği (iç sayısal id; editor/arrays aralıklarından ayrı) */
function allocId(doc) {
  let id;
  do id = 3e9 + ++seq; while (doc.items.has(id));
  return id;
}

// ---------------------------------------------------------------- sistem değişkenleri
/** Belge düzeyi değişkenler (DXF başlığı: $LTSCALE, $INSUNITS, $PSLTSCALE) */
export const DOC_VARS = {
  LTSCALE: {
    type: 'real', desc: t('Genel çizgi tipi ölçeği'), get: (d) => d.ltscale ?? 1,
    normalize: (v) => { const n = Number(v); if (!(Number.isFinite(n) && n > 0)) throw new Error(t('LTSCALE sıfırdan büyük bir sayı olmalı')); return n; },
    set: (d, v) => { d.ltscale = v; },
  },
  PSLTSCALE: {
    type: 'int', desc: t('Pafta pencerelerinde çizgi tipi ölçeği (0/1)'), get: (d) => (d.psltscale === 0 ? 0 : 1),
    normalize: (v) => { const n = Number(v); if (n !== 0 && n !== 1) throw new Error(t('PSLTSCALE 0 ya da 1 olmalı')); return n; },
    set: (d, v) => { d.psltscale = v; },
  },
  INSUNITS: {
    type: 'int', desc: t('Çizim birimi (DXF 70: 4 = mm, 6 = m …)'), get: (d) => d.units ?? 4,
    normalize: (v) => { const n = Number(v); if (!(Number.isInteger(n) && n >= 0 && n <= 24)) throw new Error(t('INSUNITS 0–24 arası tamsayı olmalı')); return n; },
    set: (d, v) => { const m = d._model || d; for (const x of new Set([d, m, ...(m.layouts || []).map((l) => l._doc)])) if (x) x.units = v; if (d.header) d.header.INSUNITS = v; }, // paftada da model birimi değişir
  },
};

/**
 * Değişken bağdaştırıcısı: belge değişkenleri + registerSysvar kayıtları (ext-api registry.sysvars).
 * {has(n), get(n), normalize(n, v) (geçersizse Error), set(n, v)}
 */
export function makeVarAdapter(doc, sysvars = {}, setSysvar = null) {
  const key = (n) => String(n ?? '').toUpperCase();
  return {
    has: (n) => !!(DOC_VARS[key(n)] || sysvars[key(n)]),
    get: (n) => {
      const k = key(n);
      if (DOC_VARS[k]) return DOC_VARS[k].get(doc);
      return sysvars[k] ? sysvars[k].value : undefined;
    },
    normalize: (n, v) => {
      const k = key(n);
      if (DOC_VARS[k]) return DOC_VARS[k].normalize(v);
      const s = sysvars[k];
      if (!s) throw new Error(t('Bilinmeyen sistem değişkeni: {n}', { n }));
      if (s.readOnly) throw new Error(t('{name} salt okunurdur', { name: k }));
      return s.normalize ? s.normalize(v) : v;
    },
    set: (n, v) => {
      const k = key(n);
      if (DOC_VARS[k]) { DOC_VARS[k].set(doc, v); return v; }
      if (setSysvar) return setSysvar(k, v);
      const s = sysvars[k];
      if (s) { s.value = v; try { s.onChange?.(v); } catch { /* yok say */ } }
      return v;
    },
  };
}

// ---------------------------------------------------------------- sorgu
/** AutoCAD wcmatch alt kümesi: * ? # @ . ~ (başta: değil) ve virgülle seçenekler; büyük/küçük harf duyarsız */
export function wcmatch(str, pattern) {
  const s = String(str ?? '').toUpperCase();
  return String(pattern ?? '').toUpperCase().split(',').some((p0) => {
    let p = p0, neg = false;
    if (p.startsWith('~')) { neg = true; p = p.slice(1); }
    const re = new RegExp('^' + p.replace(/[.+^${}()|[\]\\]/g, (c) => (c === '.' ? '[^A-Za-z0-9]' : '\\' + c))
      .replace(/\*/g, '.*').replace(/\?/g, '.').replace(/#/g, '[0-9]').replace(/@/g, '[A-Za-zÇĞİÖŞÜ]') + '$', 's');
    return re.test(s) !== neg;
  });
}

/** Belgedeki nesne (UID ile): düz kopya ya da null */
export function entityByUid(doc, uid) {
  if (!validUid(uid)) return null;
  for (const it of doc.items.values()) if (it.e?.uid === uid) return clone(it.e);
  return null;
}

/**
 * Nesne sorgusu (çizim sırasıyla, düz kopyalar).
 * filter: {type, layer (wcmatch kalıbı ya da dizi), uids:[…], bbox:[x0,y0,x1,y1] (kesişim), visible:true, where:(e)=>bool, limit}
 */
export function queryEntities(doc, filter = {}) {
  const f = filter || {};
  const pat = (v) => (v == null ? null : Array.isArray(v) ? v.join(',') : String(v));
  const tp = pat(f.type), ly = pat(f.layer);
  const uids = Array.isArray(f.uids) ? new Set(f.uids) : null;
  const limit = Number.isFinite(f.limit) && f.limit >= 0 ? Math.floor(f.limit) : Infinity;
  let cand = null;
  if (Array.isArray(f.bbox) && f.bbox.length === 4) {
    const [a, b, c, d] = f.bbox.map(Number);
    const x0 = Math.min(a, c), x1 = Math.max(a, c), y0 = Math.min(b, d), y1 = Math.max(b, d);
    cand = new Set();
    for (const id of doc.query(x0, y0, x1, y1)) {
      const bb = doc.items.get(id)?.bbox;
      if (bb && bb[0] <= x1 && bb[2] >= x0 && bb[1] <= y1 && bb[3] >= y0) cand.add(id);
    }
  }
  const out = [];
  if (limit === 0) return out;
  for (const id of doc.order) {
    if (cand && !cand.has(id)) continue;
    const it = doc.items.get(id);
    const e = it?.e;
    if (!e) continue;
    if (uids && !uids.has(e.uid)) continue;
    if (tp && !wcmatch(e.type, tp)) continue;
    if (ly && !wcmatch(e.layer ?? '0', ly)) continue;
    if (f.visible && !doc.isVisible(it)) continue;
    const c = clone(e);
    if (typeof f.where === 'function') { let ok = false; try { ok = !!f.where(c); } catch { ok = false; } if (!ok) continue; }
    out.push(c);
    if (out.length >= limit) break;
  }
  return out;
}

// ---------------------------------------------------------------- doğrulama yardımcıları
function checkEntity(ent, layerExists = () => false) {
  if (!isObj(ent)) throw new Error(t('entity bir nesne olmalı'));
  if (typeof ent.type !== 'string' || !TYPE_RE.test(ent.type)) throw new Error(t('entity.type geçersiz'));
  if (ent.layer != null && !layerExists(String(ent.layer)) && !layerNameOk(String(ent.layer))) throw new Error(t('Geçersiz katman adı: {layer}', { layer: ent.layer }));
  let c;
  try { c = structuredClone(ent); } catch { throw new Error(t('entity kopyalanamıyor (işlev / özel nesne içeriyor)')); }
  if (c.layer == null || c.layer === '') c.layer = '0'; else c.layer = String(c.layer);
  return c;
}
function checkLayerProps(p) {
  if (!isObj(p)) throw new Error(t('props bir nesne olmalı'));
  if ('name' in p) throw new Error(t('Katman adı props içinde değiştirilemez'));
  if (p.color != null && !(typeof p.color === 'string' && /^#[0-9a-f]{6}$/i.test(p.color))) throw new Error(t('color "#rrggbb" biçiminde olmalı'));
  for (const k of LAYER_BOOL) if (p[k] != null && typeof p[k] !== 'boolean') throw new Error(t('{k} true/false olmalı', { k }));
  try { return structuredClone(p); } catch { throw new Error(t('props kopyalanamıyor')); }
}
const defaultLayer = (name) => ({ name, color: '#ffffff', off: false, frozen: false, locked: false });
/** Blok başvurusu taşıyan nesne tipleri (çizim: geometry.js tess — INSERT / ölçüler / tablo e.name ile; temizle: modify.js purgeInfo) */
const BLOCK_REF_TYPES = new Set(['INSERT', 'MINSERT', 'DIMENSION', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION', 'ACAD_TABLE']);
/** Bir nesnenin başvurduğu bloklar (name / blockName; DIMENSION için eski block alanı da) */
const blockRefs = (e) => (e && BLOCK_REF_TYPES.has(e.type) ? [e.name, e.blockName, e.type === 'DIMENSION' ? e.block : null].filter((x) => typeof x === 'string' && x)
  : (e?.type === 'MULTILEADER' || e?.type === 'MLEADER') && e._ml ? [e._ml.ins?.name, e._ml.block].filter((x) => typeof x === 'string' && x) : []); // d3b/annot: yerel MLEADER içerik bloğu

// ---------------------------------------------------------------- applyOps
/**
 * İşlem listesini doğrular ve (dryRun değilse) tek geri alma adımı olarak uygular.
 * opts: {dryRun, label, cmd, vars (makeVarAdapter), currentLayer, layouts (paftalar da katman/blok başvurusu için taranır)}
 * Dönüş: {ok, dryRun, noop, label, summary:{added, modified, deleted, vars, layers, blocks, order}, inverse:[ops], ids:{uid: id}}
 *        hata: {ok:false, errors:[{index, op, message}]} — belge değişmez.
 */
export function applyOps(doc, ops, opts = {}) {
  const errors = [];
  const fail = (index, message) => { errors.push({ index, op: ops?.[index]?.op ?? null, message }); };
  if (!Array.isArray(ops)) return { ok: false, errors: [{ index: -1, op: null, message: t('ops bir dizi olmalı') }] };
  const vars = opts.vars || makeVarAdapter(doc);

  // sanal durum
  let uidIndex = null;
  const findId = (uid) => {
    if (!uidIndex) { uidIndex = new Map(); for (const [id, it] of doc.items) if (it.e?.uid) uidIndex.set(it.e.uid, id); }
    return uidIndex.get(uid);
  };
  const ents = new Map(); // uid → {id, orig, e, first}
  const stateOf = (uid) => {
    let s = ents.get(uid);
    if (!s) {
      const id = findId(uid);
      const live = id != null ? doc.items.get(id)?.e : null;
      s = { id: id ?? null, orig: live || null, e: live || null, first: ents.size };
      ents.set(uid, s);
    }
    return s;
  };
  const layers = new Map(); // ad → {orig, cur (null: silinmiş), del, soft, auto}
  const layerState = (name) => {
    let s = layers.get(name);
    if (!s) { const L = doc.layers.get(name); s = { orig: L ? clone(L) : null, cur: L ? clone(L) : null, del: false, soft: false }; layers.set(name, s); }
    return s;
  };
  const blocks = new Map(); // ad → {orig, cur, del, soft}
  const blockState = (name) => {
    let s = blocks.get(name);
    if (!s) { const b = doc.blocks.get(name); s = { orig: b ?? null, cur: b ?? null, del: false, soft: false }; blocks.set(name, s); }
    return s;
  };
  const hasLayer = (n) => doc.layers.has(n) || !!layers.get(n)?.cur;
  const varset = new Map(); // AD → {orig, value}
  let order = null; // {uids, soft, index}

  ops.forEach((o, i) => {
    try {
      if (!isObj(o)) throw new Error(t('işlem bir nesne olmalı'));
      switch (o.op) {
        case 'add': {
          const ent = checkEntity(o.entity, hasLayer);
          let uid = o.uid ?? ent.uid;
          if (o.uid != null && ent.uid != null && o.uid !== ent.uid) throw new Error(t('uid ile entity.uid farklı'));
          if (uid != null && !validUid(uid)) throw new Error(t('Geçersiz UID: {uid}', { uid }));
          if (uid == null) uid = newUid();
          const s = stateOf(uid);
          if (s.e) throw new Error(t('Bu UID\'li nesne zaten var: {uid}', { uid }));
          ent.uid = uid;
          s.e = ent;
          break;
        }
        case 'mod': {
          if (!validUid(o.uid)) throw new Error(t('Geçersiz UID: {uid}', { uid: o.uid }));
          const s = stateOf(o.uid);
          if (!s.e) throw new Error(t('Nesne bulunamadı: {uid}', { uid: o.uid }));
          let next;
          if (o.entity != null) {
            next = checkEntity(o.entity, hasLayer);
            if (next.uid != null && next.uid !== o.uid) throw new Error(t('UID değiştirilemez'));
          } else if (isObj(o.patch)) {
            next = clone(s.e);
            for (const [k, v] of Object.entries(o.patch)) {
              if (k === 'uid') { if (v !== o.uid) throw new Error(t('UID değiştirilemez')); continue; }
              if (v === null || v === undefined) delete next[k]; else next[k] = v;
            }
            next = checkEntity(next, hasLayer);
          } else throw new Error(t('mod için patch ya da entity gerekli'));
          next.uid = o.uid;
          s.e = next;
          break;
        }
        case 'del': {
          if (!validUid(o.uid)) throw new Error(t('Geçersiz UID: {uid}', { uid: o.uid }));
          const s = stateOf(o.uid);
          if (!s.e) throw new Error(t('Nesne bulunamadı: {uid}', { uid: o.uid }));
          s.e = null;
          break;
        }
        case 'setvar': {
          if (typeof o.name !== 'string' || !o.name) throw new Error('name gerekli');
          const k = o.name.toUpperCase();
          if (!vars.has(k)) throw new Error(t('Bilinmeyen sistem değişkeni: {name}', { name: o.name }));
          const v = vars.normalize(k, o.value);
          const cur = varset.get(k);
          if (cur) cur.value = v; else varset.set(k, { orig: vars.get(k), value: v });
          break;
        }
        case 'layer': {
          if (!layerNameOk(o.name) && !doc.layers.has(o.name)) throw new Error(t('Geçersiz katman adı: {name}', { name: o.name }));
          const s = layerState(o.name);
          if (o.delete) {
            if (o.name === '0') throw new Error(t('0 katmanı silinemez'));
            if (o.name === opts.currentLayer) { if (o.soft) break; throw new Error(t('Geçerli katman silinemez: {name}', { name: o.name })); }
            if (!s.cur) { if (o.soft) break; throw new Error(t('Katman yok: {name}', { name: o.name })); }
            s.cur = null; s.del = true; s.soft = !!o.soft;
            break;
          }
          const p = o.props == null ? {} : checkLayerProps(o.props);
          if (o.replace) s.cur = { ...defaultLayer(o.name), ...p, name: o.name };
          else s.cur = { ...(s.cur || defaultLayer(o.name)), ...p, name: o.name };
          s.del = false;
          break;
        }
        case 'block': {
          if (!blockNameOk(o.name) && !doc.blocks.has(o.name)) throw new Error(t('Geçersiz blok adı: {name}', { name: o.name }));
          if (/^\*(model|paper)_space/i.test(o.name)) throw new Error(t('Model/kâğıt alanı blokları değiştirilemez'));
          const s = blockState(o.name);
          if (o.delete) {
            if (!s.cur) { if (o.soft) break; throw new Error(t('Blok yok: {name}', { name: o.name })); }
            s.cur = null; s.del = true; s.soft = !!o.soft;
            break;
          }
          if (!isObj(o.def)) throw new Error(t('def (blok tanımı) gerekli'));
          let def;
          try { def = structuredClone(o.def); } catch { throw new Error(t('def kopyalanamıyor')); }
          if (def.entities != null && !Array.isArray(def.entities)) throw new Error(t('def.entities bir dizi olmalı'));
          def.entities = def.entities || [];
          for (const e of def.entities) checkEntity(e, hasLayer);
          def.name = o.name;
          if (!def.basePoint) def.basePoint = { x: 0, y: 0, z: 0 };
          s.cur = def; s.del = false;
          break;
        }
        case 'order': {
          if (!Array.isArray(o.uids)) throw new Error(t('uids bir dizi olmalı'));
          for (const u of o.uids) if (!validUid(u)) throw new Error(t('Geçersiz UID: {uid}', { uid: u }));
          order = { uids: o.uids.slice(), soft: !!o.soft, index: i };
          break;
        }
        default: throw new Error(t('Bilinmeyen işlem: {op}', { op: o.op }));
      }
    } catch (err) { fail(i, err.message || String(err)); }
  });

  // ---- son durum denetimleri
  const finalLayerOf = new Set(); // son durumda nesnelerin kullandığı katmanlar
  const finalBlockRefs = new Set();
  for (const [id, it] of doc.items) {
    const u = it.e?.uid;
    const s = u ? ents.get(u) : null;
    if (s) continue;
    finalLayerOf.add(it.e?.layer ?? '0');
    for (const b of blockRefs(it.e)) finalBlockRefs.add(b);
    void id;
  }
  for (const s of ents.values()) if (s.e) { finalLayerOf.add(s.e.layer ?? '0'); for (const b of blockRefs(s.e)) finalBlockRefs.add(b); }
  // blok tanımları ve paftalar (katman / blok başvuruları)
  const blockLayerRefs = new Set();
  const finalBlocks = new Map(doc.blocks);
  for (const [n, s] of blocks) { if (s.cur) finalBlocks.set(n, s.cur); else finalBlocks.delete(n); }
  for (const b of finalBlocks.values()) for (const e of b?.entities || []) { blockLayerRefs.add(e?.layer ?? '0'); for (const r of blockRefs(e)) finalBlockRefs.add(r); }
  for (const L of opts.layouts || doc.layouts || []) {
    const list = L?._doc ? [...L._doc.items.values()].map((it) => it.e) : L?.entities || [];
    for (const e of list) { blockLayerRefs.add(e?.layer ?? '0'); for (const r of blockRefs(e)) finalBlockRefs.add(r); }
  }
  for (const [name, s] of layers) {
    if (!s.del) continue;
    const used = finalLayerOf.has(name) || blockLayerRefs.has(name);
    if (used) {
      if (s.soft) { s.cur = s.orig ? clone(s.orig) : null; s.del = false; continue; }
      fail(ops.findIndex((o) => o?.op === 'layer' && o.name === name && o.delete), t('Katman kullanımda, silinemez: {name}', { name }));
    }
  }
  for (const [name, s] of blocks) {
    if (!s.del) continue;
    if (finalBlockRefs.has(name)) {
      if (s.soft) { s.cur = s.orig; s.del = false; continue; }
      fail(ops.findIndex((o) => o?.op === 'block' && o.name === name && o.delete), t('Blok kullanımda, silinemez: {name}', { name }));
    }
  }
  // nesnelerin istediği ama olmayan katmanlar: aynı adımda oluşturulur (geri alınınca kalkar)
  for (const s of ents.values()) {
    if (!s.e) continue;
    const n = s.e.layer ?? '0';
    if (layers.get(n)?.cur || (!layers.has(n) && doc.layers.has(n))) continue;
    const ls = layerState(n);
    if (!ls.cur) { ls.cur = defaultLayer(n); ls.del = false; ls.auto = true; }
  }
  let orderList = null;
  if (order) {
    const finalUids = new Set();
    for (const it of doc.items.values()) { const u = it.e?.uid; if (u && !ents.has(u)) finalUids.add(u); }
    for (const [u, s] of ents) if (s.e) finalUids.add(u);
    const missing = order.uids.filter((u) => !finalUids.has(u));
    if (missing.length && !order.soft) fail(order.index, t('Sıralamada bulunmayan nesne: {uid}{more}', { uid: missing[0], more: missing.length > 1 ? ` (+${missing.length - 1})` : '' }));
    orderList = order.uids.filter((u) => finalUids.has(u));
  }
  if (errors.length) return { ok: false, errors };

  // ---- değişiklik listesi + özet + ters işlemler
  const changes = [];
  const summary = { added: [], modified: [], deleted: [], vars: [], layers: [], blocks: [], order: false };
  const inverse = [];
  const ids = {};
  const sorted = [...ents.entries()].sort((a, b) => a[1].first - b[1].first);
  for (const [uid, s] of sorted) {
    if (!s.orig && !s.e) continue;
    if (s.orig && s.e) {
      if (s.e === s.orig || same(s.orig, s.e)) continue;
      changes.push({ id: s.id, before: clone(s.orig), after: s.e });
      summary.modified.push(uid); ids[uid] = s.id;
      inverse.push({ op: 'mod', uid, entity: clone(s.orig) });
    } else if (s.e) {
      const id = s.id ?? allocId(doc);
      changes.push({ id, before: null, after: s.e, keepUid: true });
      summary.added.push(uid); ids[uid] = id;
      inverse.push({ op: 'del', uid });
    } else {
      changes.push({ id: s.id, before: clone(s.orig), after: null });
      summary.deleted.push(uid);
      inverse.push({ op: 'add', entity: clone(s.orig) });
    }
  }
  const varChanges = [];
  for (const [k, v] of varset) {
    if (same(v.orig, v.value)) continue;
    varChanges.push({ name: k, orig: v.orig, value: v.value });
    summary.vars.push(k);
    inverse.push({ op: 'setvar', name: k, value: v.orig });
  }
  const layerPre = [], layerPost = [];
  for (const [name, s] of layers) {
    if (s.del) {
      if (!s.orig) continue;
      layerPost.push({ name, orig: s.orig, cur: null });
      summary.layers.push(name);
      inverse.push({ op: 'layer', name, props: stripName(s.orig), replace: true });
    } else if (s.cur && !same(s.orig, s.cur)) {
      layerPre.push({ name, orig: s.orig, cur: s.cur });
      summary.layers.push(name);
      inverse.push(s.orig ? { op: 'layer', name, props: stripName(s.orig), replace: true } : { op: 'layer', name, delete: true, soft: true });
    }
  }
  const blockPre = [], blockPost = [];
  for (const [name, s] of blocks) {
    if (s.del) {
      if (!s.orig) continue;
      blockPost.push({ name, orig: s.orig, cur: null });
      summary.blocks.push(name);
      inverse.push({ op: 'block', name, def: clone(s.orig) });
    } else if (s.cur && s.cur !== s.orig && !same(s.orig, s.cur)) {
      blockPre.push({ name, orig: s.orig, cur: s.cur });
      summary.blocks.push(name);
      inverse.push(s.orig ? { op: 'block', name, def: clone(s.orig) } : { op: 'block', name, delete: true, soft: true });
    }
  }
  // sıra: ters işlem için önceki tam sıra (UID'li nesneler)
  let orderOld = null;
  if (orderList) {
    orderOld = [];
    for (const id of doc.order) { const u = doc.items.get(id)?.e?.uid; if (u) orderOld.push(u); }
    summary.order = true;
    inverse.push({ op: 'order', uids: orderOld, soft: true });
  }
  inverse.reverse();
  const label = opts.label || t('İşlem API');
  const noop = !changes.length && !varChanges.length && !layerPre.length && !layerPost.length && !blockPre.length && !blockPost.length && !orderList;
  const res = { ok: true, dryRun: !!opts.dryRun, noop, label, summary, inverse, ids };
  if (opts.dryRun || noop) return res;

  // ---- uygulama (tek geri alma adımı)
  const uidToId = () => { const m = new Map(); for (const [id, it] of doc.items) if (it.e?.uid) m.set(it.e.uid, id); return m; };
  const setLayer = (name, L) => { if (L) doc.layers.set(name, clone(L)); else doc.layers.delete(name); };
  const setBlock = (name, b) => { if (b) doc.blocks.set(name, b); else doc.blocks.delete(name); };
  const changedBlocks = new Set([...blockPre, ...blockPost].map((b) => b.name));
  const rebuildInserts = () => {
    if (!changedBlocks.size) return;
    for (const it of doc.items.values()) if (BLOCK_REF_TYPES.has(it.e?.type)) doc._build(it); // iç içe bloklar için tüm başvurular
  };
  const applyOrder = (list) => {
    const m = uidToId();
    const head = [], used = new Set();
    for (const u of list) { const id = m.get(u); if (id != null && !used.has(id)) { head.push(id); used.add(id); } }
    doc.order = [...head, ...doc.order.filter((id) => !used.has(id))];
  };
  const pre = (side) => {
    for (const l of layerPre) setLayer(l.name, side === 'after' ? l.cur : l.orig);
    for (const v of varChanges) vars.set(v.name, side === 'after' ? v.value : v.orig);
    for (const b of blockPre) setBlock(b.name, side === 'after' ? b.cur : b.orig);
  };
  const post = (side) => {
    if (orderList) applyOrder(side === 'after' ? orderList : orderOld);
    for (const l of layerPost) setLayer(l.name, side === 'after' ? null : l.orig);
    for (const b of blockPost) setBlock(b.name, side === 'after' ? null : b.orig);
  };
  const journalOps = ops.filter((o) => o && o.op !== 'add' && o.op !== 'mod' && o.op !== 'del').map(clone);
  const hooks = {
    undo: () => { post('before'); pre('before'); rebuildInserts(); },
    redo: () => { pre('after'); rebuildInserts(); post('after'); },
    journal: { cmd: opts.cmd || null, ops: journalOps, inverse: inverse.filter((o) => o.op !== 'add' && o.op !== 'mod' && o.op !== 'del') },
  };
  pre('after');
  rebuildInserts();
  doc.commit(label, changes, hooks);
  const hasPost = orderList || layerPost.length || blockPost.length;
  if (hasPost) { post('after'); rebuildInserts(); doc.emit('change'); }
  return res;
}

const stripName = (L) => { const { name, ...rest } = clone(L) || {}; void name; return rest; };

/** Özet metni: "+3 ~2 −1, 1 katman" */
export function describe(summary) {
  const p = [];
  if (summary.added?.length) p.push(`+${summary.added.length}`);
  if (summary.modified?.length) p.push(`~${summary.modified.length}`);
  if (summary.deleted?.length) p.push(`−${summary.deleted.length}`);
  if (summary.layers?.length) p.push(tn('{n} katman', '{n} katman', summary.layers.length));
  if (summary.blocks?.length) p.push(tn('{n} blok', '{n} blok', summary.blocks.length));
  if (summary.vars?.length) p.push(summary.vars.join(', '));
  if (summary.order) p.push(t('sıra'));
  return p.join(' ') || t('değişiklik yok');
}
