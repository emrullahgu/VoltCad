// Proje dosyasındaki (.vcad) ticari veri: ne var, onsuz kopya nasıl yazılır — saf mantık, DOM yok.
// Başkasına giden .vcad kopyaları (PROJEPAKET, TICARISIZKOPYA, şablon) burayı kullanır; kullanıcının kendi kaydı her zaman tamdır.
// Pano cetvelleri, hesap girdileri ve çizim kopyada aynen kalır. Belge: docs/features/projpack.md
import { t, N_ } from './i18n.js';

const some = (v) => (Array.isArray(v) ? v.length > 0 : v && typeof v === 'object' ? Object.values(v).some(some) : v != null && v !== '' && v !== false);
/** Para alanı: adındaki bir sözcük fiyat / tutar / maliyet / tarife / fatura demekse (katalog kaydı, kayıp / reaktif hesabı, teklifler, eklentiler).
 *  Yeni bir para alanı bu sözcüklerden birini taşımalıdır; tests/gem20a-para.test.js denetler */
const MONEY = /^(prices?|priced|costs?|amounts?|invoices?|tariffs?|discounts?|fees?|(fiyat|tutar|bedel|maliyet|tarife|fatura|ucret|iskonto|teklif)[a-zığüşöç]*)$/;
export const isMoneyKey = (k) => String(k).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[\s_.-]+/).some((w) => MONEY.test(w));
/** fn(nesne, anahtar): değeri olan her para alanı (değeri liste / nesne olabilir) */
function prices(o, fn) {
  if (!o || typeof o !== 'object') return;
  for (const [k, v] of Object.entries(o)) if (typeof v !== 'boolean' && isMoneyKey(k) && some(v)) fn(o, k); else if (v && typeof v === 'object') prices(v, fn);
}
export const hasPrices = (o) => { let n = 0; prices(o, () => n++); return n > 0; };
/** Para gösteren rapor şablonu: hak ediş kaynağı ya da sütunu para alanı */
export const isMoneyForm = (f) => f?.source === 'progress' || !!f?.columns?.some?.((c) => isMoneyKey(c?.field ?? c?.key ?? ''));
const BUILTIN_FORMS = new Set(['cihaz-listesi', 'icindekiler', 'kablo-damar-plani', 'kablo-listesi', 'klemens-plani', 'malzeme-listesi', 'pano-cetveli', 'revizyon-listesi', 'sayfa-listesi', 'tel-listesi']);
const REPORT_LAYER = 'VC-RAPOR'; // src/reports.js ile aynı
/** Para gösteren şablondan üretilmiş rapor paftası mı. _vcReport işareti; işaretsiz (DXF'ten açılmış) paftada ad + içerik.
 *  Şablonu silinmiş raporun ne gösterdiği bilinmez: projede hak ediş varken pafta fiyatlı sayılır */
export function isMoneySheet(L, ext) {
  const forms = ext?.reports?.forms || {}, id = L?._vcReport;
  if (id) return id in forms ? isMoneyForm(forms[id]) : !BUILTIN_FORMS.has(id) && !String(id).startsWith('tablo-') && some(ext?.progress?.contract?.items);
  const name = String(L?.name || '').replace(/ \d+$/, '');
  if (!Object.entries(forms).some(([k, f]) => isMoneyForm(f) && name === `RAPOR ${k.toUpperCase()}`) || L.viewports?.length) return false;
  const ents = L._doc?.items ? [...L._doc.items.values()].map((it) => it?.e || it) : L.entities || [];
  return ents.length > 0 && ents.every((e) => e?.layer === REPORT_LAYER);
}
/** Çizimin fiyat gösteren rapor paftaları olmayan görünümü (çizim değişmez): {doc, cut: çıkarılan paftalar} */
export function withoutMoneySheets(doc, ext) {
  const ls = doc?.layouts || [], cut = ls.filter((L) => isMoneySheet(L, ext));
  return { doc: cut.length ? Object.assign(Object.create(doc), { layouts: ls.filter((L) => !cut.includes(L)) }) : doc, cut };
}
const moneyForms = (x) => Object.values(x.reports?.forms || {}).some(isMoneyForm);
const OWN = new Set(['boqcost', 'progress', 'budget', 'catalog', 'reactive']);
const PARTS = [
  [N_('fiyat listeleri ve tedarikçi notları'), (x) => some(x.boqcost?.lists)],
  [N_('keşif / maliyet eşlemeleri, kurlar ve elle eklenen kalemler'), (x) => ['map', 'extra', 'rates', 'ratesBy', 'catWaste'].some((k) => some(x.boqcost?.[k]))],
  [N_('sözleşme ve hak ediş verisi'), (x) => { const p = x.progress; return some([p?.contract?.items, p?.contract?.baseline, p?.contract?.name, p?.periods, p?.template?.deductions, p?.template?.esc?.terms, p?.lastDiff].filter(some)) || some(p?.meta); }],
  [N_('fiyat listesi sütun eşlemeleri'), (x) => some(x.budget?.profiles)],
  [N_('katalog kayıtlarındaki fiyatlar'), (x) => hasPrices(x.catalog)],
  [N_('reaktif ceza hesabının fatura verisi'), (x) => some(x.reactive?.rows) || hasPrices(x.reactive)],
  [N_('trafo teklifleri'), (x) => some(x.losses?.alternatives)],
  [N_('fiyat gösteren rapor şablonları ve paftaları'), (x, n) => moneyForms(x) || !!n.layouts?.some((L) => isMoneySheet(L, x))],
  [N_('hesap girdilerindeki birim fiyatlar'), (x) => Object.entries(x).some(([k, v]) => !OWN.has(k) && hasPrices(v))],
];

/** native: .vcad içeriği (CadDocument.toNative) ya da {panels: pano projesi} → bulunan ticari veri bölümlerinin adları (T: çevirmen) */
export function commercialParts(native, T = t) {
  const x = native?.panels?.ext;
  return x && typeof x === 'object' ? PARTS.filter(([, has]) => has(x, native)).map(([label]) => T(label)) : [];
}

/** Başkasına verilecek kopya bulut bağı taşımaz: kopyayı açıp kaydeden, asıl bulut projesinin üzerine yazardı (verilen nesne değişmez) */
export function withoutLink(native) {
  if (!native?.docExt?.cloud) return native;
  const { cloud, ...docExt } = native.docExt;
  return { ...native, docExt };
}
/** Kayıp hesabı verisi fiyatsız: birim fiyatlar, iskonto oranı ve trafo teklifleri çıkar; teknik girdiler kalır */
export function lossesWithoutPrices(o) {
  const c = structuredClone(o); prices(c, (x, k) => { delete x[k]; });
  if (c.alternatives) c.alternatives = [];
  if (c.toc) delete c.toc.rate;
  return c;
}

/** Ticari verisi çıkarılmış kopya (verilen nesne değişmez). Metrajın fiyatsız kuralları (iç içe blok, kanal / boru katmanları) kalır */
export function withoutCommercial(native) {
  const src = native?.panels?.ext;
  if (!src || typeof src !== 'object') return native;
  const { progress, boqcost, reactive, ...rest } = src, ext = structuredClone(rest);
  if (boqcost) ext.boqcost = structuredClone(Object.fromEntries(['v', 'nested', 'linear', 'linearRules'].filter((k) => k in boqcost).map((k) => [k, boqcost[k]])));
  if (ext.budget?.profiles) ext.budget.profiles = {};
  if (ext.losses) ext.losses = lossesWithoutPrices(ext.losses);
  if (ext.reports?.forms) ext.reports.forms = Object.fromEntries(Object.entries(ext.reports.forms).filter(([, f]) => !isMoneyForm(f)));
  prices(ext, (o, k) => { delete o[k]; });
  const out = { ...native, panels: { ...native.panels, ext } };
  if (native.layouts?.some((L) => isMoneySheet(L, src))) out.layouts = native.layouts.filter((L) => !isMoneySheet(L, src));
  // DXF / DWG'den gelen *Model_Space / *Paper_Space kayıtlarındaki nesne listesi yükleme anınındır (silinen paftayı da taşır); güncel içerik entities ve layouts'tadır
  if (native.blocks) out.blocks = native.blocks.map((b) => (/^\*(model|paper)_space/i.test(b?.name || '') && b.entities?.length ? { ...b, entities: [] } : b));
  return out;
}
