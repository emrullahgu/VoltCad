// DWG yerinde kayıt (Ü2.6 üretim) — "özgün DWG sürümüyle geri kaydet" yolu.
// Girdi: DWG'den açılmış çizimin özgün baytları + nesne işlemleri (plan.js'in VoltCAD belgesinden çıkardığı):
//   {op: 'modify', h, type: 'LINE', p1, p2} · {op: 'add', type: 'LINE', p1, p2, layer: <katman tutamacı>, color?} · {op: 'delete', h}
// Akış: oturum aç (R2000 → InplaceR2000, R2010/2013/2018 → InplaceR2010) → işlemler hep-ya-hiç → yaz → kap denetimi → LibreDWG ile
// bağımsız yeniden okuma ve envanter karşılaştırması. HERHANGİ bir adım tutmazsa sonuç {ok:false} olur ve hiçbir bayt yazılmaz:
// çağıran mevcut yazıcıya (DXF 2004 → DWG R2000, src/ext/dwgout.js) düşer ve kullanıcıya nedenini bildirir.
// LibreDWG örneği verilmezse yazım yapılmaz (doğrulanmamış DWG yazılmaz).
// Saf modül (DOM yok): işçi (src/dwgwriter.worker.js) ve testler kullanır. Belge: docs/features/dwg-yerinde.md
import { dwgVersionOf } from './r2000file.js';
import { InplaceR2000, ENTITY_TYPES } from './edit.js';
import { InplaceR2010, R2010_VERSIONS, R2010_DELETABLE } from './r2010edit.js';
import { verifyContainer, verifyWithLibredwg, libredwgSnapshot } from './verify.js';
import { T } from '../r2000spec.js';
import { N_, interpolate } from '../../i18n.js';

/** Sürüm etiketleri */
export const VERSION_LABELS = { AC1012: 'R13', AC1014: 'R14', AC1015: 'R2000', AC1018: 'R2004', AC1021: 'R2007', AC1024: 'R2010', AC1027: 'R2013', AC1032: 'R2018' };
/** Yerinde kayıt desteklenen sürümler (üretim) */
export const INPLACE_VERSIONS = ['AC1015', ...R2010_VERSIONS];
/** Sınanmış sürümler (örnek dosyayla): diğerleri kod düzeyinde destekli, örnek yok */
export const INPLACE_TESTED = ['AC1015', 'AC1032'];

/** Sürüm desteği: {ok, version, label, reason?} */
export function inplaceSupport(versionOrBytes) {
  const v = typeof versionOrBytes === 'string' ? versionOrBytes : dwgVersionOf(versionOrBytes);
  const label = VERSION_LABELS[v] || v;
  if (INPLACE_VERSIONS.includes(v)) return { ok: true, version: v, label, tested: INPLACE_TESTED.includes(v) };
  const reason = v === 'AC1021' ? N_('R2007 (AC1021) kabı desteklenmiyor')
    : v === 'AC1018' ? N_('R2004 (AC1018) nesne biçimi için yerinde yazıcı yok')
      : (v === 'AC1012' || v === 'AC1014') ? N_('R13/R14 için yerinde yazıcı yok')
        : interpolate(N_('Tanınmayan DWG sürümü: {version}'), { version: v });
  return { ok: false, version: v, label, reason };
}

/** R2000'de silinebilen basit varlık türleri (R2010 listesiyle aynı) */
const R2000_DELETABLE = R2010_DELETABLE;

/**
 * İşlemleri oturuma uygula (hep-ya-hiç) ve baytları üret. Doğrulama YAPMAZ (saveInplace yapar).
 * @returns {{bytes, session, expect, added: [{index, h}]}}
 */
export function buildInplace(srcBytes, ops) {
  const sup = inplaceSupport(srcBytes);
  if (!sup.ok) throw new Error(sup.reason);
  const s = sup.version === 'AC1015' ? new InplaceR2000(srcBytes) : new InplaceR2010(srcBytes);
  const expect = { modified: [], added: [], removed: [] };
  const added = [];
  const run = () => {
    ops.forEach((op, index) => {
      if (op.op === 'modify') {
        if (op.type !== 'LINE') throw new Error(interpolate(N_('Desteklenmeyen değişiklik: {type}'), { type: op.type }));
        if (s instanceof InplaceR2000) {
          const i = s.open(op.h);
          if (i.type !== T.LINE) throw new Error(interpolate(N_('{h} bir LINE değil'), { h: hexs(op.h) }));
          s.modify(op.h, (o) => { o.p1 = pt(op.p1); o.p2 = pt(op.p2); });
        } else s.modifyLine(op.h, (o) => { o.p1 = pt(op.p1); o.p2 = pt(op.p2); });
        expect.modified.push({ h: op.h, type: 'LINE', p1: pt(op.p1), p2: pt(op.p2) });
      } else if (op.op === 'add') {
        if (op.type !== 'LINE') throw new Error(interpolate(N_('Desteklenmeyen ekleme: {type}'), { type: op.type }));
        const color = op.color == null ? 256 : op.color;
        const h = s instanceof InplaceR2000
          ? s.addLine(pt(op.p1), pt(op.p2), { layer: op.layer || 0, color })
          : s.addLine(pt(op.p1), pt(op.p2), { layer: op.layer || 0, color });
        added.push({ index, h });
        expect.added.push({ h, type: 'LINE', p1: pt(op.p1), p2: pt(op.p2) });
      } else if (op.op === 'delete') {
        if (s instanceof InplaceR2000) {
          const i = s.open(op.h);
          if (!R2000_DELETABLE.has(i.type) || !ENTITY_TYPES.has(i.type)) throw new Error(interpolate(N_('{h}: bu varlık türünün silinmesi yerinde kayıtta desteklenmiyor'), { h: hexs(op.h) }));
        }
        s.deleteEntity(op.h);
        expect.removed.push(op.h);
      } else throw new Error(interpolate(N_('Bilinmeyen işlem: {op}'), { op: String(op.op) }));
    });
  };
  s.atomic(run);
  // eklenen tutamaçlar silinmiş olabilir (aynı planda ekle + sil): beklentiden çıkar
  const live = new Set(s.add.map((a) => a.h));
  expect.added = expect.added.filter((a) => live.has(a.h));
  const res = s.save();
  return { bytes: res.bytes, session: s, expect, added };
}

const pt = (p) => ({ x: +p?.x || 0, y: +p?.y || 0, z: +p?.z || 0 });
const hexs = (h) => Number(h).toString(16).toUpperCase();

/**
 * Üretim girişi: yerinde yaz + iki aşamalı doğrulama.
 * @param {Uint8Array} srcBytes özgün DWG
 * @param {object[]} ops nesne işlemleri
 * @param {{lib: object}} opt LibreDWG örneği (zorunlu)
 * @returns {{ok: true, bytes, version, added, report} | {ok: false, stage, reason, problems?}}
 */
export function saveInplace(srcBytes, ops, { lib } = {}) {
  const t0 = Date.now();
  const sup = inplaceSupport(srcBytes);
  if (!sup.ok) return { ok: false, stage: 'version', version: sup.version, label: sup.label, reason: sup.reason };
  if (!lib) return { ok: false, stage: 'verify', version: sup.version, label: sup.label, reason: N_('LibreDWG doğrulayıcısı yok; doğrulanmamış DWG yazılmaz') };
  let built;
  try { built = buildInplace(srcBytes, ops); } catch (err) { return { ok: false, stage: 'build', version: sup.version, label: sup.label, reason: String(err?.message || err) }; }
  const cont = verifyContainer(srcBytes, built.bytes, built.session);
  if (!cont.ok) return { ok: false, stage: 'container', version: sup.version, label: sup.label, reason: N_('Kap denetimi tutmadı; yerinde yazım iptal edildi'), problems: cont.problems };
  let lv;
  try { lv = verifyWithLibredwg(lib, srcBytes, built.bytes, built.expect, { srcSnap: libredwgSnapshot(lib, srcBytes) }); } catch (err) { return { ok: false, stage: 'libredwg', version: sup.version, label: sup.label, reason: String(err?.message || err) }; }
  if (!lv.ok) return { ok: false, stage: 'libredwg', version: sup.version, label: sup.label, reason: N_('LibreDWG yeniden okuması beklenenle uyuşmadı; yerinde yazım iptal edildi'), problems: lv.problems };
  return {
    ok: true, bytes: built.bytes, version: sup.version, label: sup.label, tested: sup.tested, added: built.added,
    report: { modified: built.expect.modified.length, added: built.expect.added.length, removed: built.expect.removed.length, preserved: cont.preserved, total: cont.total, objects: lv.objects, delta: lv.delta, ms: Date.now() - t0 },
  };
}
