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
      message: t('{label}: GUC özniteliği boş, gücü bilinmiyor — bağlı güç eksik kalır; cetvele aktarılan devre "kontrol edilemedi" olur'),
      fix: t('Sembolün GUC özniteliğine gücü (W) yazın'),
    },
    {
      code: 'DRW.GUCNUM', scope: 'entity', severity: 'warning',
      title: t('GUC özniteliği okunamıyor'),
      applicability: [{ facet: 'entity', value: 'INSERT' }, { facet: 'attr', name: 'GUC', value: { pattern: '.*\\S.*' } }],
      requirements: [{ facet: 'attr', name: 'GUC', value: { pattern: '\\s*[0-9.,]*[0-9]\\s*([kK]?[wW])?\\s*' } }],
      message: t('{block}: GUC özniteliği okunamıyor ("{attr:GUC}") — güç hesaba katılmaz'),
      fix: t('GUC özniteliğine gücü W olarak ya da birimiyle yazın (ör. 300 veya 1,2 kW)'),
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
