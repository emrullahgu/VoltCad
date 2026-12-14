// Kural paketi "drawing": çizim nesnesi denetimleri — YALNIZ VERİ (JSON ile birebir aynı yapı; işlev yok).
// Kullanıcı JSON paketleri de bu biçimdedir (KURALYUKLE / RULELOAD). Facet modeli: src/rules.js başlığı, docs/features/rules.md
import { t } from '../i18n.js';
export default {
  id: 'drawing', name: t('Çizim nesneleri'), version: '1', source: 'schem',
  desc: t('Elektrik sembollerinin öznitelik ve katman denetimleri (bildirime dayalı örnek paket)'),
  rules: [
    {
      code: 'DRW.GUC', scope: 'load', severity: 'info',
      title: t('Yük sembolünde GUC özniteliği boş'),
      requirements: [{ facet: 'prop', name: 'gucMissing', value: true, cardinality: 'prohibited' }],
      message: t('{label}: GUC özniteliği boş — bağlı güç hesabında 0 W sayılır'),
      fix: t('Sembolün GUC özniteliğine gücü (W) yazın'),
    },
    {
      code: 'DRW.GUCNUM', scope: 'entity', severity: 'warning',
      title: t('GUC özniteliği sayı değil'),
      applicability: [{ facet: 'entity', value: 'INSERT' }, { facet: 'attr', name: 'GUC', value: { pattern: '.*\\S.*' } }],
      requirements: [{ facet: 'attr', name: 'GUC', value: { pattern: '\\s*[0-9]+([.,][0-9]+)?\\s*' } }],
      message: t('{block}: GUC özniteliği yalın sayı değil ("{attr:GUC}") — hesapta yalnız baştaki sayı W olarak alınır (birim / çarpan yok sayılır; sayıyla başlamıyorsa 0 W)'),
      fix: t('GUC özniteliğine yalnız sayı (W) yazın; birim (W, kW) eklemeyin, kW değerini W\'a çevirin; ondalık ayırıcı virgül ya da nokta olabilir'),
    },
    {
      code: 'DRW.LAYER', scope: 'entity', severity: 'info',
      title: t('Elektrik sembolü E- katmanında değil'),
      applicability: [{ facet: 'entity', value: 'INSERT' }, { facet: 'attr', name: 'PANO', value: { pattern: '.*\\S.*' } }],
      requirements: [{ facet: 'layer', value: { pattern: 'E-.*' } }],
      message: t('{block} sembolü "{layer}" katmanında (E-… elektrik katmanları önerilir)'),
      fix: t('Sembolü ilgili E-… katmanına taşıyın (Özellikler sekmesi)'),
    },
  ],
};
