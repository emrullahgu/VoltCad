// Sembol / blok ve metraj kalemi adlarının GÖSTERİMDE çevirisi. Blok adı (VC_…), görünürlük durumu adı ve metraj satır
// anahtarı ("kategori|kalem") Türkçe kaynak metin olarak saklanır; bu yardımcılar yalnız ekrana basılacak metni verir.
// Kullanıcının blok adları ve kendi dinamik bloklarının durum adları çevrilmez.
import { SYMBOLS, DYNAMIC_SYMBOLS, RENAMED_LABELS } from './symbols.js';
import { blockLabel } from './count.js';
import { t, tc } from './i18n.js';
import { tData, dataSource } from './i18n-data.js';

const BY_NAME = new Map([...SYMBOLS, ...DYNAMIC_SYMBOLS].map((s) => [s.name, s]));
const DYN = new Map(DYNAMIC_SYMBOLS.map((d) => [d.name, d]));

// tek sözcükler başka anlamda da anahtar olduğundan (Anahtar → Key) bağlamlıdır
const BASE = {
  Priz: () => tc('sembol', 'Priz'), Anahtar: () => tc('sembol', 'Anahtar'), Armatür: () => tc('sembol', 'Armatür'), 'Koruma elemanı': () => tc('sembol', 'Koruma elemanı'),
};
const STATE = {
  Topraklı: () => tc('sembol', 'Topraklı'), Çift: () => tc('sembol', 'Çift'), Etanj: () => tc('sembol', 'Etanj'), Trifaze: () => tc('sembol', 'Trifaze'),
  Adi: () => tc('sembol', 'Adi'), Komütatör: () => tc('sembol', 'Komütatör'), Vavien: () => tc('sembol', 'Vavien'), Buton: () => tc('sembol', 'Buton'),
  'LED panel': () => tc('sembol', 'LED panel'), Lineer: () => tc('sembol', 'Lineer'), Spot: () => tc('sembol', 'Spot'), Aplik: () => tc('sembol', 'Aplik'), Acil: () => tc('sembol', 'Acil'),
  MCB: () => tc('sembol', 'MCB'), KAK: () => tc('sembol', 'KAK'), Sigorta: () => tc('sembol', 'Sigorta'), Kontaktör: () => tc('sembol', 'Kontaktör'),
};
const own = (o, k) => (Object.prototype.hasOwnProperty.call(o, k) ? o[k]() : null);

/** VoltCAD sembolünün palet adı ("Priz (dinamik)" dahil); başka bloklarda blok adı */
export const symText = (name) => { const s = BY_NAME.get(name); return s ? t(s.label) : String(name ?? ''); };
/** Sayım / metrajdaki ad: dinamik sembolde "(dinamik)" eki olmadan */
export const blockText = (name) => (DYN.has(name) ? own(BASE, blockLabel(name)) ?? blockLabel(name) : symText(name));
/** Görünürlük durumu adı; yalnız VoltCAD'in dinamik sembollerinde çevrilir */
export const stateText = (name, state) => (DYN.get(name)?.states.some((s) => s[0] === state) ? own(STATE, state) ?? state : String(state ?? ''));
/** Sayım satırı metni: "Priz — Topraklı" */
export const countText = (x) => (x?.state ? `${blockText(x.name)} — ${stateText(x.name, x.state)}` : blockText(x?.name));

const LABEL_NAME = new Map([...BY_NAME.values()].map((s) => [blockLabel(s.name), s.name]));
for (const [old, now] of RENAMED_LABELS) LABEL_NAME.set(old, LABEL_NAME.get(now));
// Metrajın kendi ürettiği kalem adları (src/boqcost.js, src/boq.js). Yalnız bunlar çevrilir: "motor" ya da "priz" adlı
// kullanıcı bloğu ve kullanıcının kural adı, başka bir veri metniyle aynı yazılsa da olduğu gibi kalır.
const BOQ_SRC = new Set([
  'Dağıtım panosu', 'Kablo kanalı / tava', 'Boru', 'Otomatik sigorta (MCB) {c} A {p}', 'Kaçak akım rölesi (KAK) {i} mA {x} tipi {p}',
  'Kaçak akım rölesi (KAK) {i} mA {x} tipi 4P (pano girişi)', 'Pano ana şalteri {a} A', 'Kaçak akım korumalı otomatik sigorta (RCBO) {c} A {i} mA {x} tipi {p}', 'Aşırı gerilim koruma cihazı (SPD) Tip {type}',
  'Transformatör {S} kVA', 'Jeneratör {S} kVA', 'Kesintisiz güç kaynağı (KGK) {S} kVA', 'FV evirici {S} kVA', 'Depolama eviricisi {S} kVA',
]);
const boqText = (s) => (BOQ_SRC.has(dataSource(s)) ? tData(s) : s);
/** Metraj kalemi adı (satır anahtarındaki Türkçe metin) → gösterim: sembol, "Sembol — Durum", "Kural — KATMAN", MCB / KAK / pano */
export function itemText(item) {
  const s = String(item ?? '');
  if (LABEL_NAME.has(s)) return blockText(LABEL_NAME.get(s));
  const shown = boqText(s);
  if (shown !== s) return shown;
  const i = s.indexOf(' — ');
  if (i <= 0) return s;
  const head = s.slice(0, i), tail = s.slice(i + 3), name = LABEL_NAME.get(head);
  return name ? `${blockText(name)} — ${stateText(name, tail)}` : `${boqText(head)} — ${tail}`;
}
/** Metraj biriminin gösterimi (saklanan: 'adet', 'takım', 'götürü'; m, kg, m² evrenseldir) */
export const unitText = (u) => (u === 'adet' ? t('adet') : u === 'takım' ? t('takım') : u === 'götürü' ? t('götürü') : String(u ?? ''));
