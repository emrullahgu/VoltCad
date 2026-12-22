// Ü3.9 BEDIT — blok tanımını yerinde düzenleme (dinamik parametreler hariç). Saf mantık, DOM yok.
// Arayüz: src/ext/blocks.js (BEDIT / BSAVE / BCLOSE) · Belge: docs/features/blocks.md · Testler: tests/block-bedit.test.js
//
// Yöntem (AutoCAD REFEDIT'in "çalışma kümesi" fikri; kod alınmadı):
//   1) Başlat: tanımın nesneleri kopyalanır, seçilen eklemenin dönüşümüyle çizime konur ve "_bedit" anahtarıyla işaretlenir
//      (tek geri alma adımı). Eşit olmayan ölçekli / aynalı eklemede yalnız öteleme uygulanır (geometri bozulmasın).
//      Aynı bloğun eklemeleri oturum boyunca çizimde gizlenir (ilkel süzgeci; veri değişmez).
//   2) Kullanıcı olağan araçlarla düzenler. Çalışma kümesi = işaretli nesneler + oturum başladıktan sonra eklenen nesneler
//      (kopyalanan işaretli nesne işareti taşır).
//   3) Kaydet: küme ters dönüşümle blok çerçevesine alınır, tanım değiştirilir, kopyalar silinir (tek geri alma adımı);
//      tüm eklemeler yeniden çizilir. Kapat (kaydetmeden): kopyalar silinir, tanım değişmez.
import { mul, translate, rotate, scale } from '../geometry.js';
import { transformEntity } from '../document.js';
import { freshIdentity } from '../dxfident.js';
import { blockContains, allocId, attdefList } from './core.js';
import { invert } from '../blockify.js';
import { t } from '../i18n.js';

const clone = (o) => structuredClone(o);
let keySeq = 0;

/**
 * Yerinde düzenleme dönüşümü (dünya ← blok) ve tersi.
 * @returns {{M:number[], Mi:number[], inPlace:boolean}}
 */
export function beditMatrix(blk, ins = null) {
  const bp = blk?.basePoint || { x: 0, y: 0 };
  if (!ins) { const M = translate(0, 0); return { M, Mi: M, inPlace: false }; }
  const p = ins.insertionPoint || { x: 0, y: 0 };
  const sx = ins.xScale ?? 1, sy = ins.yScale ?? 1;
  const uniform = sx > 0 && Math.abs(sx - sy) <= 1e-9 * Math.max(1, Math.abs(sx));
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
    transformEntity(e, M);
    e._bedit = key;
    const id = newId();
    ids.push(id);
    changes.push({ id, before: null, after: e });
  }
  const session = { key, name, M, Mi, inPlace, insId: o.insId ?? null, ids, startIds: new Set(doc.items.keys()), attdefTags: attdefList(blk).map((a) => a.tag) };
  return { session, changes };
}

/** Çalışma kümesi: işaretli nesneler + oturum sonrası eklenenler (sıra: çizim sırası) */
export function workingSet(doc, session) {
  const out = [];
  for (const id of doc.order) {
    const it = doc.items.get(id);
    if (!it) continue;
    if (it.e?._bedit === session.key || (!session.startIds.has(id) && !it.e?._bedit)) out.push(id);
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
    transformEntity(e, session.Mi);
    entities.push(e);
  }
  const def = { ...blk, basePoint: { ...(blk.basePoint || { x: 0, y: 0, z: 0 }) }, entities };
  const changes = ids.map((id) => ({ id, before: clone(doc.items.get(id).e), after: null }));
  const tagsNow = entities.filter((e) => e.type === 'ATTDEF').map((e) => String(e.tag).toUpperCase());
  const tagsChanged = tagsNow.join('\u0001') !== session.attdefTags.map((x) => String(x).toUpperCase()).join('\u0001');
  return { def, before: blk, changes, count: entities.length, tagsChanged };
}

/** Kaydetmeden kapatma planı: kopyaların (işaretli nesneler) silinmesi; oturumda eklenen yeni nesneler de silinir */
export function planDiscard(doc, session) {
  const ids = workingSet(doc, session);
  return { changes: ids.map((id) => ({ id, before: clone(doc.items.get(id).e), after: null })) };
}

/** İlkel süzgeci: oturumdaki bloğun model eklemeleri gizlenir (veri değişmez) */
export function hideFilter(session, doc) {
  return (e, prims, d) => (session && d === doc && e?.type === 'INSERT' && e.name === session.name ? [] : null);
}
