// Ü3.9 BEDIT — blok tanımını yerinde düzenleme (dinamik parametreler hariç). Saf mantık, DOM yok.
// Oturum .vcad'e de yazılır (sessionToNative): açıkken kaydedilen / kurtarılan dosyada oturum sürer, kopyalar çizime karışmaz.
// Arayüz: src/ext/blocks.js (BEDIT / BSAVE / BCLOSE) · Belge: docs/features/blocks.md · Testler: tests/block-tools.test.js, tests/block-ext.test.js
//
// Yöntem (AutoCAD REFEDIT'in "çalışma kümesi" fikri; kod alınmadı):
//   1) Başlat: tanımın nesneleri kopyalanır, seçilen eklemenin dönüşümüyle çizime konur ve "_bedit" anahtarıyla işaretlenir
//      (tek geri alma adımı). Eşit olmayan ölçekli / aynalı eklemede yalnız öteleme uygulanır (geometri bozulmasın).
//      Aynı bloğun eklemeleri oturum boyunca çizimde gizlenir (ilkel süzgeci; veri değişmez).
//   2) Kullanıcı olağan araçlarla düzenler. Çalışma kümesi = işaretli nesneler. Üyelik her yerel adımda izlenir (trackChanges):
//      yalnız ekleme yapan ya da yalnız küme nesnesi silen adımın yeni nesneleri kümeye girer; küme DIŞI bir nesneyi silip
//      yerine parça koyan adımın (KOPAR, X…) parçaları çizimde kalır. Kopya işareti taşır. Uzak eş adımları izlenmez.
//   3) Kaydet: küme ters dönüşümle blok çerçevesine alınır, tanım değiştirilir, kopyalar silinir (tek geri alma adımı);
//      tüm eklemeler yeniden çizilir. Kapat (kaydetmeden): kopyalar silinir, tanım değişmez.
import { insXY, ocsMatrix } from '../ocs.js';
import { mul, translate, rotate, scale } from '../geometry.js';
import { transformEntity } from '../document.js';
import { freshIdentity } from '../dxfident.js';
import { blockContains, allocId, attdefList } from './core.js';
import { invert } from '../blockify.js';
import { t } from '../i18n.js';
import { syncPaper } from '../annoscale.js'; // ek açıklamalı üyeler tanımdaki ölçeğinde kalır

const clone = (o) => structuredClone(o);
let keySeq = 0;

/**
 * Yerinde düzenleme dönüşümü (dünya ← blok) ve tersi.
 * @returns {{M:number[], Mi:number[], inPlace:boolean}}
 */
export function beditMatrix(blk, ins = null) {
  const bp = blk?.basePoint || { x: 0, y: 0 };
  if (!ins) { const M = translate(0, 0); return { M, Mi: M, inPlace: false }; }
  const [px, py] = insXY(ins), p = { x: px, y: py };
  const sx = ins.xScale ?? 1, sy = ins.yScale ?? 1;
  const uniform = !ocsMatrix(ins) && sx > 0 && Math.abs(sx - sy) <= 1e-9 * Math.max(1, Math.abs(sx));
  const M = uniform
    ? mul(translate(p.x, p.y), mul(rotate(ins.rotation || 0), mul(scale(sx, sy), translate(-(bp.x || 0), -(bp.y || 0)))))
    : translate(p.x - (bp.x || 0), p.y - (bp.y || 0));
  return { M, Mi: invert(M), inPlace: uniform };
}

/**
 * Oturum başlatma planı (belge değişmez).
 * @param {object} doc
 * @param {string} name
 * @param {{ins?: object|null, insId?: any, newId?: () => any}} [o]
 * @returns {{error?:string, session?:object, changes?:any[]}}
 */
export function planStart(doc, name, o = {}) {
  const blk = doc.blocks.get(name);
  if (!blk) return { error: t('Blok yok: {name}', { name }) };
  if (/^\*/.test(name)) return { error: t('Anonim / sistem blokları düzenlenemez: {name}', { name }) };
  if (blk.xref || blk._xref || (blk.flags & 4)) return { error: t('Dış başvuru bloğu BEDIT ile düzenlenemez (XREF)') };
  if (blk._vis?.states?.length) return { error: t('Görünürlük durumlu (dinamik) blok: BEDIT dinamik parametreleri desteklemez — DYNBLOCK kullanın') };
  const { M, Mi, inPlace } = beditMatrix(blk, o.ins || null);
  const key = `bedit${Date.now().toString(36)}${++keySeq}`;
  const newId = o.newId || (() => allocId(doc));
  const changes = [];
  const ids = [];
  for (const be of blk.entities || []) {
    const e = clone(be);
    freshIdentity(doc, e, { uid: true });
    transformEntity(e, M); syncPaper(e);
    e._bedit = key;
    const id = newId();
    ids.push(id);
    changes.push({ id, before: null, after: e });
  }
  const session = { key, name, M, Mi, inPlace, insId: o.insId ?? null, ids, members: new Set(ids), attdefTags: attdefList(blk).map((a) => a.tag) };
  return { session, changes };
}

/** Nesne oturumun çalışma kümesinde mi (members: işareti düşmüş üyeler için yedek, ör. eşin güncellediği kopya) */
const isMember = (session, id, e) => e?._bedit === session.key || session.members.has(id);

/**
 * document.commit öncesi (registerTxHook before): bu adımda eklenen nesnelerin kümeye girip girmeyeceğini işaretler.
 * changes yerinde düzenlenir.
 */
export function trackChanges(doc, session, changes) {
  const live = (c) => doc.items.get(c.id)?.e;
  const outside = changes.some((c) => c.after == null && live(c) && !isMember(session, c.id, live(c)));
  for (const c of changes) {
    if (c.after == null) continue;
    const cur = live(c);
    if (cur) { if (isMember(session, c.id, cur) && c.after._bedit !== session.key) c.after = { ...c.after, _bedit: session.key }; continue; }
    if (c.after._bedit !== session.key) {
      if (outside) continue;
      c.after = { ...c.after, _bedit: session.key };
    }
    session.members.add(c.id);
  }
}

/** Oturumun .vcad kaydı ve geri kurulması (nesneler _bedit işaretiyle dosyadadır) */
export const sessionToNative = (s) => ({ v: 1, key: s.key, name: s.name, M: [...s.M], Mi: [...s.Mi], inPlace: !!s.inPlace, attdefTags: [...s.attdefTags] });
export function sessionFromNative(doc, d) {
  const mat = (m) => Array.isArray(m) && m.length === 6 && m.every(Number.isFinite);
  if (!d || typeof d.key !== 'string' || !d.key || !doc.blocks.has(d.name) || !mat(d.M) || !mat(d.Mi)) return null;
  const s = { key: d.key, name: d.name, M: d.M, Mi: d.Mi, inPlace: !!d.inPlace, insId: null, ids: [], members: new Set(), attdefTags: (Array.isArray(d.attdefTags) ? d.attdefTags : []).map(String) };
  s.ids = workingSet(doc, s);
  s.members = new Set(s.ids);
  return s;
}
/** Oturumu olmayan artık işaretleri kaldırır (nesneler olağan çizim nesnesi olur) */
export function clearMarks(doc, keepKey = null) {
  for (const it of doc.items.values()) if (it.e?._bedit && it.e._bedit !== keepKey) delete it.e._bedit;
}

/** Çalışma kümesi (sıra: çizim sırası) */
export function workingSet(doc, session) {
  const out = [];
  for (const id of doc.order) {
    const it = doc.items.get(id);
    if (!it) continue;
    if (isMember(session, id, it.e)) out.push(id);
  }
  return out;
}

/**
 * Kaydetme planı (belge değişmez): yeni tanım + kopyaların silinmesi.
 * @returns {{error?:string, def?:object, before?:object, changes?:any[], count?:number}}
 */
export function planSave(doc, session) {
  const blk = doc.blocks.get(session.name);
  if (!blk) return { error: t('Blok artık yok: {name}', { name: session.name }) };
  const ids = workingSet(doc, session);
  const entities = [];
  for (const id of ids) {
    const e = clone(doc.items.get(id).e);
    if (e.type === 'INSERT' && blockContains(doc.blocks, e.name, session.name)) return { error: t('"{name}" bloğu kendisini içeremez (döngüsel başvuru)', { name: session.name }) };
    delete e._bedit; delete e.uid; delete e.handle;
    for (const a of Array.isArray(e.attribs) ? e.attribs : []) { delete a.uid; delete a.handle; }
    transformEntity(e, session.Mi); syncPaper(e);
    entities.push(e);
  }
  const def = { ...blk, basePoint: { ...(blk.basePoint || { x: 0, y: 0, z: 0 }) }, entities };
  const changes = ids.map((id) => ({ id, before: clone(doc.items.get(id).e), after: null }));
  const tagsNow = entities.filter((e) => e.type === 'ATTDEF').map((e) => String(e.tag).toUpperCase());
  const tagsChanged = tagsNow.join('\u0001') !== session.attdefTags.map((x) => String(x).toUpperCase()).join('\u0001');
  return { def, before: blk, changes, count: entities.length, tagsChanged };
}

/** Kaydetmeden kapatma planı: çalışma kümesi (kopyalar + oturumda çizilip kümeye giren nesneler) silinir; başka nesneye dokunulmaz */
export function planDiscard(doc, session) {
  const ids = workingSet(doc, session);
  return { changes: ids.map((id) => ({ id, before: clone(doc.items.get(id).e), after: null })) };
}

/** İlkel süzgeci: oturumdaki bloğun model eklemeleri gizlenir (veri değişmez) */
export function hideFilter(session, doc) {
  return (e, prims, d) => (session && d === doc && e?.type === 'INSERT' && e.name === session.name ? [] : null);
}
