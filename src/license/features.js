// Komut → özellik eşlemesi (hangi komut hangi kademe özelliğini ister) — saf veri ve mantık.
// İlk liste plan §2.2'deki "Pro / Electrical: elektrik hesap ve rapor modülleri" ve "katalog ve fiyat veri akışı"
// satırlarından seçilmiş ileri hesap komutlarıdır (iç eylem adları, src/ext/*.js registerCommand ikinci bağımsız değişkeni).
// Temel elektrik çizimi, sembol, pano cetveli, gerilim düşümü, kablo kesiti gibi günlük işler bilinçli olarak listede YOK:
// Standard da elektrik çizim aracıdır. Kesin liste sahibin ürün kararıdır (bkz. docs/features/hesap-yetki.md "Açık kararlar").
// Diğer birimler kendi komutlarını registerFeatureCommand ile ekler (src/ext-api.js "Ü6: hesap-yetki" bloğu).
import { isFeature } from './plans.js';

export const DEFAULT_FEATURE_COMMANDS = Object.freeze({
  'elec.calc': Object.freeze([
    // IEEE 1584 ark parlaması
    'arcflash', 'arclabel', 'arclabelpdf', 'arccsv',
    // harmonik, harmonik yük akışı, yük akışı
    'harmonics', 'harmflow', 'harmflowcsv', 'loadflow', 'loadflowcsv',
    // motor kalkışı, arıza simülasyonu, OG koruma, TCC
    'motorstart', 'motorstartcsv', 'faultsim', 'faultscan', 'faultclear', 'mvprot', 'tccview',
    // topraklama ağı, pano ısıl, bara kuvveti
    'earthgrid', 'panelheat', 'busbarforce',
    // aydınlatma hesap yüzeyi / UGR / rapor
    'calcsurf', 'calcsurfrun', 'ugrpoint', 'ugrtable', 'lightreport',
    // GES verim ve elektrik tasarımı
    'pvyield', 'pvselfuse', 'pvelec', 'pvsld', 'pvtrreport',
    // rapor kitabı (çok bölümlü hesap raporu)
    'reportsBook',
  ]),
  'data.catalog': Object.freeze(['boqcost', 'pricelist', 'costmatch', 'costexport', 'costxlsx', 'costpdf', 'costword']),
});

/** Eşleme kaydı (değiştirilebilir). register(feature, names) → çıkış işlevi; featureOf(name) → özellik ya da null */
export function createFeatureMap(seed = DEFAULT_FEATURE_COMMANDS) {
  const map = new Map();
  const add = (feature, names) => { for (const n of [].concat(names)) if (typeof n === 'string' && n) map.set(n, feature); };
  for (const [f, names] of Object.entries(seed)) add(f, names);
  return {
    register(feature, names) {
      if (!isFeature(feature)) throw new Error(`Bilinmeyen özellik: ${feature}`);
      const list = [].concat(names).filter((n) => typeof n === 'string' && n);
      const prev = list.map((n) => [n, map.get(n)]);
      add(feature, list);
      return () => { for (const [n, p] of prev) { if (p === undefined) map.delete(n); else map.set(n, p); } };
    },
    featureOf: (name) => map.get(String(name ?? '')) || null,
    entries: () => [...map.entries()],
  };
}
