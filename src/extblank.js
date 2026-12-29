// Projedeki eklenti kaydı (ext-api extData) yalnız açılmış pencerenin başlangıç değerleri mi, yoksa kullanıcı bir şey girmiş mi? DXF / DWG'ye
// kaydederken yalnız girilen veri adıyla söylenir (src/tabs/projects.js projectParts). Birim kaydını registerExtBlank ile bir kez tanıtır.
import { setProbe } from './ext-api.js';

const BLANKS = {};
/** open: kaydı açan (yoksa kuran, eksik alanları dolduran) işlev. clean(kayıt): kullanıcının girmediği bölümü atılmış kopya */
export function registerExtBlank(key, open, clean = null) { BLANKS[key] = { open, clean }; }
const unset = (x) => x == null || x === '' || (typeof x === 'object' && Object.values(x).every(unset));
const sameAs = (a, b) => (a && typeof a === 'object' ? unset(a) || (!!b && typeof b === 'object' && Array.isArray(a) === Array.isArray(b) && (!Array.isArray(a) || a.length === b.length) && Object.keys(a).every((k) => sameAs(a[k], b[k]))) : unset(a) ? unset(b) : a === b);
/** Kayıtta başlangıç değerlerinden başka bir şey yok mu (dosyadan gelen, "başlangıç" izi taşımayan kayıtta da). Silinmiş başlangıç değeri kullanıcı girdisidir */
export function extUnused(key, data) {
  const B = BLANKS[key], p = {};
  if (!B || !data) return false;
  const old = setProbe(p);
  try { B.open(); return sameAs({ ...(B.clean ? B.clean(data) : data), v: null, schema: null }, { ...p[key], v: null, schema: null }); } catch { return false; } finally { setProbe(old); }
}
