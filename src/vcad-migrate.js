// .vcad (VoltCAD yerel proje) sürümleri ve göç (migration) zinciri — saf mantık, DOM yok.
//
// Sürüm geçmişi:
//   1  (0.8 ve öncesi) — nesneler oturum kimliğiyle (idMap) eşlenir, kalıcı kimlik yok.
//   2  — her nesne / blok içi nesne / katman / blok ve belge kalıcı UID taşır (src/uid.js); dosya JSON ya da zip
//        kapsayıcı olabilir (src/vcadfile.js). v1 alanları (idMap, constraints, groups…) aynen korunur.
//
// Yeni bir sürüm eklemek için: VCAD_VERSION'ı bir artırın ve MIGRATIONS[eski] = (o) => {…} ekleyin.
// Göç fonksiyonu nesneyi yerinde günceller (ya da yenisini döner); sürüm numarasını zincir kendisi yazar.
// Zincir her açılışta eskiden yeniye adım adım çalışır: v1 → v2 → v3 …
import { newUid, validUid, uniqueUids } from './uid.js';
import { normalizeHatchEdges } from './normalize.js';
import { t } from './i18n.js';

export const VCAD_FORMAT = 'voltcad';
export const VCAD_VERSION = 2;

/** Dosyanın sürümü (alan yoksa 1: ilk sürüm "version" yazmayabilirdi) */
export function vcadVersionOf(o) {
  const v = o?.version;
  return v == null ? 1 : Number(v);
}

const list = (a) => (Array.isArray(a) ? a : []);

/** Proje nesnesindeki UID'li varlık kümeleri: [katmanlar], [bloklar], her blok içi, model + paftalar (tek kapsam) */
function uidScopes(o) {
  const blocks = list(o.blocks).filter((b) => b && typeof b === 'object');
  const space = [...list(o.entities), ...list(o.layouts).flatMap((l) => list(l?.entities))];
  return [list(o.layers), blocks, ...blocks.map((b) => list(b.entities)), space];
}

/** v2 değişmezi: belge + tüm kümelerde geçerli ve kapsam içinde benzersiz UID. @returns {{assigned, duplicates}} */
export function repairUids(o, rep = { assigned: 0, duplicates: 0 }) {
  if (!validUid(o.uid)) { o.uid = newUid(); rep.assigned++; }
  for (const s of uidScopes(o)) uniqueUids(s, new Set(), rep);
  return rep;
}

/** Göç fonksiyonları: MIGRATIONS[n](o, rep) sürüm n'deki nesneyi n+1'e taşır (rep: {assigned, duplicates} sayacı) */
export const MIGRATIONS = {
  /** v1 → v2: kalıcı UID'ler atanır (mevcut, geçerli ve benzersiz "uid" alanları korunur) */
  1: (o, rep) => { repairUids(o, rep); return o; },
};

/**
 * Proje nesnesini güncel sürüme taşır (yerinde). Biçim dışı ya da bu sürümden yeni dosyada açıklayıcı hata fırlatır.
 * @returns {object} güncel sürümdeki nesne (o.version === VCAD_VERSION)
 */
export function migrateVcad(o, info = null) {
  if (!o || typeof o !== 'object' || Array.isArray(o) || o.format !== VCAD_FORMAT) throw new Error(t('VoltCAD proje dosyası değil'));
  const from = vcadVersionOf(o);
  if (!Number.isInteger(from) || from < 1) throw new Error(t('Geçersiz .vcad sürümü: {v}', { v: String(o.version) }));
  if (from > VCAD_VERSION) throw Object.assign(new Error(t('Bu proje daha yeni bir VoltCAD sürümüyle kaydedilmiş (.vcad v{from}); bu sürüm en çok v{max} açabilir. Programı güncelleyin.', { from, max: VCAD_VERSION })), { code: 'newer' });
  let v = from;
  const rep = { assigned: 0, duplicates: 0 };
  while (v < VCAD_VERSION) {
    const fn = MIGRATIONS[v];
    if (typeof fn !== 'function') throw new Error(t('.vcad v{v} → v{next} dönüşümü tanımlı değil', { v, next: v + 1 }));
    o = fn(o, rep) || o;
    v++;
    o.version = v;
  }
  // güncel sürümde de değişmez denetlenir (elle düzenlenmiş / bozuk dosya: eksik ya da yinelenen UID onarılır)
  repairUids(o, rep);
  for (const l of [o.entities, ...list(o.layouts).map((x) => x?.entities), ...list(o.blocks).map((x) => x?.entities)]) for (const e of list(l)) if (e?.type === 'HATCH') normalizeHatchEdges(e); // eski sürümde ham okunmuş kenarlar
  if (info && typeof info === 'object') Object.assign(info, { from, to: VCAD_VERSION, migrated: from !== VCAD_VERSION, ...rep });
  return o;
}
