// Ortak çalışma eklenti alanı kuralları — saf, DOM yok, CRDT'den bağımsız. src/collab/model.js ve src/ext-api.js
// (registerCollabField) AYNI kuralları buradan alır: iki kopya birbirinden ayrışamaz.
//
// Kapsamlar:
//   doc      .vcad docExt[key]
//   project  .vcad üst düzey alanı (vcad'in kendi alanları ve kullanıcıya özgü alanlar hariç)
//   entity   nesne özelliği e[key] — nesne kaydında kendi alan grubu 'f:<key>'. Geometri asla bölünmemeli (iki eşin
//            düzenlemesi geometride karışmamalı), bu yüzden yalnız eklenti ad alanındaki anahtarlar kabul edilir:
//            '_' ile başlayan (ör. '_circuit') ya da 'eklenti.alan' biçiminde noktalı anahtar. Çekirdeğin geometriye
//            bağlı '_' alanları (dönüşüm, çoklu çizgi, ölçü ilişkisi …) ayrıca yasaktır.
import { t } from '../i18n.js';

/** Görünüm (s) grubundaki nesne alanları */
export const STYLE_KEYS = Object.freeze(['layer', 'colorIndex', 'color', 'trueColor', 'colorName', 'lineType', 'lineTypeScale', 'lineweight', 'transparency', 'isVisible']);
/** Metin (x) grubundaki nesne alanları */
export const TEXT_KEYS = Object.freeze(['text', 'styleName']);
/** Çekirdeğin geometriyle birlikte bütün kalması gereken '_' alanları (eklenti alanı olarak kaydedilemez) */
export const CORE_GEOMETRY_EXT_KEYS = Object.freeze(['_xf', '_ml', '_mlr', '_lar', '_native', '_xclip', '_hatchOrigin', '_hex', '_anno', '_dimTxt', '_dimAsz', '_dv', '_txtPt', '_brk', '_ovr', '_jogPt', '_hassoc', '_hsrc', '_dassoc']);
/** vcad'in kendi üst düzey alanları (eklenti 'project' alanı bunları kullanamaz) */
export const VCAD_KEYS = Object.freeze(['format', 'version', 'uid', 'units', 'ltscale', 'header', 'layers', 'ltypes', 'textStyles', 'psltscale',
  'blocks', 'entities', 'constraints', 'idMap', 'groups', 'layouts', 'docExt']);
/** Kullanıcıya/oturuma özgü üst düzey alanlar: hiçbir zaman senkronize edilmez (görünüm, UCS, kayıt zamanı) */
export const LOCAL_KEYS = Object.freeze(['view', 'ucs', 'saved', 'app']);

/** Kapsama göre yerleşik (kaydedilemez) anahtarlar */
export const RESERVED = Object.freeze({
  doc: Object.freeze([]),
  project: Object.freeze([...VCAD_KEYS, ...LOCAL_KEYS]),
  entity: Object.freeze(['uid', 'type', ...STYLE_KEYS, ...TEXT_KEYS, ...CORE_GEOMETRY_EXT_KEYS]),
});
const RES = { doc: new Set(RESERVED.doc), project: new Set(RESERVED.project), entity: new Set(RESERVED.entity) };
const KEY_RE = /^[A-Za-z_$][\w$.-]{0,63}$/;
// eklenti ad alanı: '_x…' ya da 'eklenti.alan'
const ENTITY_NS_RE = /^(?:_[\w$.-]+|[A-Za-z$][\w$-]*\.[\w$.-]*[\w$-])$/;

/** Ortak çalışma alanı tanımını doğrular ve normalleştirir: {key, scope, label}. Geçersizse Error. */
export function normalizeCollabField(f) {
  const key = f?.key;
  if (typeof key !== 'string' || !KEY_RE.test(key)) throw new Error(t('Ortak çalışma alanı: geçersiz anahtar'));
  const scope = f.scope ?? 'doc';
  if (!Object.hasOwn(RES, scope)) throw new Error(t('Ortak çalışma alanı: geçersiz kapsam {scope}', { scope: String(scope) }));
  if (RES[scope].has(key)) throw new Error(t('Ortak çalışma alanı: {key} yerleşik bir alandır', { key }));
  if (scope === 'entity' && !ENTITY_NS_RE.test(key)) throw new Error(t('Ortak çalışma alanı: nesne alanı {key} eklenti ad alanında olmalı (alt çizgiyle başlamalı ya da eklenti.alan biçiminde)', { key }));
  return { key, scope, label: f.label };
}

/** Alan tanımları → kapsam başına anahtar kümeleri {doc, project, entity} */
export function fieldSets(fields = []) {
  const doc = new Set(), project = new Set(), entity = new Set();
  for (const f of fields || []) { const n = normalizeCollabField(f); ({ doc, project, entity })[n.scope].add(n.key); }
  return { doc, project, entity };
}

const okEntityKey = new Map();
/** CRDT'den gelen 'f:<key>' adı geçerli bir eklenti nesne alanı mı (kötü niyetli/bozuk eş 'f:vertices' yazamasın) */
export function validEntityFieldKey(key) {
  let ok = okEntityKey.get(key);
  if (ok === undefined) {
    ok = typeof key === 'string' && KEY_RE.test(key) && !RES.entity.has(key) && ENTITY_NS_RE.test(key);
    if (okEntityKey.size < 4096) okEntityKey.set(key, ok);
  }
  return ok;
}
