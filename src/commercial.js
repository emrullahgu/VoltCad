// Proje dosyasındaki (.vcad) ticari veri: ne var, onsuz kopya nasıl yazılır — saf mantık, DOM yok.
// Başkasına giden .vcad kopyaları (PROJEPAKET, TICARISIZKOPYA, şablon) burayı kullanır; kullanıcının kendi kaydı her zaman tamdır.
// Pano cetvelleri, hesap girdileri ve çizim kopyada aynen kalır. Belge: docs/features/projpack.md
import { t, N_ } from './i18n.js';

const some = (v) => (Array.isArray(v) ? v.length > 0 : v && typeof v === 'object' ? Object.values(v).some(some) : v != null && v !== '' && v !== false);
/** Herhangi bir eklenti verisinde birim fiyat alanı (katalog kaydı, kayıp / reaktif hesabı, trafo teklifleri, eklentiler) */
const PRICE = /price|costPer/i;
/** fn(nesne, anahtar): değeri olan her fiyat alanı */
function prices(o, fn) {
  if (!o || typeof o !== 'object') return;
  for (const [k, v] of Object.entries(o)) if (v && typeof v === 'object') prices(v, fn); else if (PRICE.test(k) && v != null && v !== '') fn(o, k);
}
export const hasPrices = (o) => { let n = 0; prices(o, () => n++); return n > 0; };
const OWN = new Set(['boqcost', 'progress', 'budget', 'catalog']);
const PARTS = [
  [N_('fiyat listeleri ve tedarikçi notları'), (x) => some(x.boqcost?.lists)],
  [N_('keşif / maliyet eşlemeleri, kurlar ve elle eklenen kalemler'), (x) => ['map', 'extra', 'rates', 'ratesBy', 'catWaste'].some((k) => some(x.boqcost?.[k]))],
  [N_('sözleşme ve hak ediş verisi'), (x) => { const p = x.progress; return some([p?.contract?.items, p?.contract?.baseline, p?.contract?.name, p?.periods, p?.template?.deductions, p?.template?.esc?.terms, p?.lastDiff].filter(some)) || some(p?.meta); }],
  [N_('fiyat listesi sütun eşlemeleri'), (x) => some(x.budget?.profiles)],
  [N_('katalog kayıtlarındaki fiyatlar'), (x) => hasPrices(x.catalog)],
  [N_('hesap girdilerindeki birim fiyatlar'), (x) => Object.entries(x).some(([k, v]) => !OWN.has(k) && hasPrices(v))],
];

/** native: .vcad içeriği (CadDocument.toNative) ya da {panels: pano projesi} → bulunan ticari veri bölümlerinin adları (T: çevirmen) */
export function commercialParts(native, T = t) {
  const x = native?.panels?.ext;
  return x && typeof x === 'object' ? PARTS.filter(([, has]) => has(x)).map(([label]) => T(label)) : [];
}

/** Başkasına verilecek kopya bulut bağı taşımaz: kopyayı açıp kaydeden, asıl bulut projesinin üzerine yazardı (verilen nesne değişmez) */
export function withoutLink(native) {
  if (!native?.docExt?.cloud) return native;
  const { cloud, ...docExt } = native.docExt;
  return { ...native, docExt };
}
/** Fiyat alanları silinmiş kopya */
export function withoutPrices(o) { const c = structuredClone(o); prices(c, (x, k) => { delete x[k]; }); return c; }

/** Ticari verisi çıkarılmış kopya (verilen nesne değişmez). Metrajın fiyatsız kuralları (iç içe blok, kanal / boru katmanları) kalır */
export function withoutCommercial(native) {
  const src = native?.panels?.ext;
  if (!src || typeof src !== 'object') return native;
  const { progress, boqcost, ...rest } = src, ext = structuredClone(rest);
  if (boqcost) ext.boqcost = structuredClone(Object.fromEntries(['v', 'nested', 'linear', 'linearRules'].filter((k) => k in boqcost).map((k) => [k, boqcost[k]])));
  if (ext.budget?.profiles) ext.budget.profiles = {};
  prices(ext, (o, k) => { delete o[k]; });
  return { ...native, panels: { ...native.panels, ext } };
}
