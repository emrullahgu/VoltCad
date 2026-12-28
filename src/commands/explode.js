// Ü3.4 — EXPLODE (AutoCAD davranışı) ve BURST. Geometri: src/modify.js explodeEntity, src/affine.js
// Belge: docs/features/duzenleme-secenekleri.md
//   EXPLODE: öznitelikler etiketlerine (ATTDEF) döner, polyline genişliği yitirilir; parçalanamayan her nesnenin nedeni söylenir
//   BURST:   yalnız bloklar; görünür öznitelik değerleri yazı (TEXT) olarak kalır
import { isTiltedOcs } from '../ocs.js';
import { t, tn } from '../i18n.js';
import { explodeEntity } from '../modify.js';
import { newId } from '../editor.js';
import { isXrefBlock } from '../xrefflag.js';
import { msg } from './util.js';

const hasWidth = (e) => /^(LWPOLYLINE|POLYLINE2D)$/.test(e.type) && !!(e.constantWidth || e.startWidth || e.endWidth || e.vertices?.some((v) => v.startWidth || v.endWidth));
/** Blok parçalanamadı: neden */
function insertFail(doc, e, parts) {
  const blk = doc.blocks.get(e.name);
  if (!blk) return 'missing';
  if (isTiltedOcs(e)) return 'tilted';
  if (parts) return blk.explodable === false ? 'locked' : 'empty'; // [] : "parçalanabilir" kapalı ya da blok boş
  return blk.entities?.some((x) => x.type === '3DSOLID' || x.type === 'BODY') ? 'solid' : 'large';
}
/** Parçalama planı: {done:[{id, before, parts}], fail:{neden: sayı}, widths, tags} — belge değişmez */
export function explodePlan(doc, ids, { burst = false } = {}) {
  const done = [], fail = {}, no = (k) => { fail[k] = (fail[k] || 0) + 1; };
  let widths = 0, tags = 0;
  for (const id of ids) {
    const it = doc.items.get(id), e = it?.e;
    if (!e) continue;
    if (doc.isLocked?.(it)) { no('layer'); continue; }
    if (burst ? e.type !== 'INSERT' : e.type === 'SPLINE' || e.type === 'ELLIPSE') { no(burst ? 'notBlock' : 'type'); continue; } // AutoCAD: elips ve spline parçalanmaz
    if (e.type === 'INSERT' && isXrefBlock(doc.blocks.get(e.name))) { no('xref'); continue; } // AutoCAD: dış başvuru parçalanmaz (önce Bağla)
    const parts = explodeEntity(doc, e, { attdefs: !burst });
    if (!parts?.length) { no(e.type === 'INSERT' ? insertFail(doc, e, parts) : e.type === 'HATCH' && parts === null && !e.solidFill && e.definitionLines?.length ? 'dense' : 'type'); continue; }
    if (hasWidth(e)) widths++;
    if (!burst && e.attribs?.length) tags++;
    done.push({ id, before: structuredClone(e), parts });
  }
  return { done, fail, widths, tags };
}
export function explodeCommand(ed, ids, { burst = false } = {}) {
  const { done, fail, widths, tags } = explodePlan(ed.doc, ids, { burst });
  const why = Object.entries({
    large: (n) => tn('{n} blok parçalanamayacak kadar büyük (çok fazla nesne oluşurdu); olduğu gibi bırakıldı', n),
    dense: (n) => tn('{n} tarama parçalanamadı: desen çok sık (en çok 200.000 parça); desen ölçeğini HATCHEDIT ile büyütün', n),
    solid: (n) => tn('{n} blok parçalanamadı: içindeki ACIS katısı ağa çevrilemiyor ya da blok çok büyük; olduğu gibi bırakıldı', n),
    tilted: (n) => tn('{n} blok eğik düzlemde (normali Z ekseni değil); parçalanamaz', n),
    locked: (n) => tn('{n} blok "parçalanabilir" değil (blok tanımında kapalı)', n),
    xref: (n) => tn('{n} dış referans parçalanamaz (önce XREF Bağla ile bloğa çevirin)', n),
    empty: (n) => tn('{n} blok boş', n),
    missing: (n) => tn('{n} blok tanımı çizimde yok', n),
    layer: (n) => tn('{n} nesne kilitli katmanda', n),
    type: (n) => tn('{n} nesne parçalanabilir türde değil', n),
    notBlock: (n) => tn('{n} nesne blok değil', n),
  }).filter(([k]) => fail[k]).map(([k, f]) => f(fail[k]));
  if (!done.length) { msg(ed, why.length ? why.join('; ') : t('Parçalanabilecek nesne yok (blok, polyline, ölçü, MTEXT, tarama...)'), true); return false; }
  const total = done.reduce((s, d) => s + d.parts.length, 0), n = done.length;
  ed.doc.commit(t('{n} nesne parçalandı', { n }), [...done.map((d) => ({ id: d.id, before: d.before, after: null })), ...done.flatMap((d) => d.parts.map((e) => ({ id: newId(), before: null, after: e })))]);
  const notes = [...why];
  if (widths) notes.push(tn('{n} polyline genişlik bilgisini yitirdi (Geri al ile döner)', widths));
  if (tags) notes.push(tn('{n} bloğun öznitelikleri etikete döndü (değerler yazı olarak kalsın diye BURST kullanın)', tags));
  msg(ed, [t('{n} nesne parçalandı → {length} nesne', { n, length: total }), ...notes].join('; '), why.length > 0);
  return true;
}
