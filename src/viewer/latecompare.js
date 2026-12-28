// Web görüntüleyici: karşılaştırma hesabı ve PDF raporu ilk yüklemede inmez. Derleme (src/viewer/manifest.js VIEWER_IMPORTS)
// src/ext/compare.js'in compare.js, boqcost.js ve comparereport.js içe aktarmalarını buraya yönlendirir. Hesap işlevleri
// KARŞILAŞTIR komutu loadCompare() ile yükledikten sonra kullanılır (src/viewer/app.js); açılışta yalnız KINDS gerekir.

/** src/compare.js KINDS ile aynı olmalı (tests/web-viewer-ilkyukleme.test.js) */
export const KINDS = ['added', 'deleted', 'modified', 'moved', 'props'];

export let compareDocs, acceptOps, revcloudEntities, compareCsv, summaryText, describeChange, entityLabel, fmtValue, docFromNative, panelsOfNative,
  KIND_LABEL, KIND_COLOR, MATCH_LABEL, PROP_GROUPS, COMPARE_DEFAULTS, extrasOfNative, buildComparePdf;

/** Değiştirilebilir yükleyici (testler) */
export const loader = { load: () => Promise.all([import('../compare.js'), import('../boqcost.js'), import('../comparereport.js')]) };

export async function loadCompare() {
  const [C, B, R] = await loader.load();
  ({ compareDocs, acceptOps, revcloudEntities, compareCsv, summaryText, describeChange, entityLabel, fmtValue, docFromNative, panelsOfNative,
    KIND_LABEL, KIND_COLOR, MATCH_LABEL, PROP_GROUPS, COMPARE_DEFAULTS } = C);
  ({ extrasOfNative } = B);
  ({ buildComparePdf } = R);
}
