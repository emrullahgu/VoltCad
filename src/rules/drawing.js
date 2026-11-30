// Kural paketi "drawing": çizim nesnesi denetimleri — YALNIZ VERİ (JSON ile birebir aynı yapı; işlev yok).
// Kullanıcı JSON paketleri de bu biçimdedir (KURALYUKLE / RULELOAD). Facet modeli: src/rules.js başlığı, docs/features/rules.md
export default {
  id: 'drawing', name: 'Çizim nesneleri', version: '1', source: 'schem',
  desc: 'Elektrik sembollerinin öznitelik ve katman denetimleri (bildirime dayalı örnek paket)',
  rules: [
    {
      code: 'DRW.GUC', scope: 'load', severity: 'info',
      title: 'Yük sembolünde GUC özniteliği boş',
      requirements: [{ facet: 'prop', name: 'gucMissing', value: true, cardinality: 'prohibited' }],
      message: '{label}: GUC özniteliği boş — bağlı güç hesabında 0 W sayılır',
      fix: 'Sembolün GUC özniteliğine gücü (W) yazın',
    },
    {
      code: 'DRW.GUCNUM', scope: 'entity', severity: 'warning',
      title: 'GUC özniteliği sayı değil',
      applicability: [{ facet: 'entity', value: 'INSERT' }, { facet: 'attr', name: 'GUC', value: { pattern: '.*\\S.*' } }],
      requirements: [{ facet: 'attr', name: 'GUC', value: { pattern: '\\s*[0-9]+([.,][0-9]+)?\\s*' } }],
      message: '{block}: GUC özniteliği sayı değil ("{attr:GUC}") — güç 0 W sayılır',
      fix: 'GUC özniteliğine yalnız sayı (W) yazın; ondalık ayırıcı virgül ya da nokta olabilir',
    },
    {
      code: 'DRW.LAYER', scope: 'entity', severity: 'info',
      title: 'Elektrik sembolü E- katmanında değil',
      applicability: [{ facet: 'entity', value: 'INSERT' }, { facet: 'attr', name: 'PANO', value: { pattern: '.*\\S.*' } }],
      requirements: [{ facet: 'layer', value: { pattern: 'E-.*' } }],
      message: '{block} sembolü "{layer}" katmanında (E-… elektrik katmanları önerilir)',
      fix: 'Sembolü ilgili E-… katmanına taşıyın (Özellikler sekmesi)',
    },
  ],
};
