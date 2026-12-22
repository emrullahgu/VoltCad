// PLOT penceresinde seçilen CTB/STB tablosu gerçek tabloya bağlanır (Ü4.3 ↔ Ü4.4)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plotStyleFor } from '../src/plot/plotcalc.js';
import { setPlotStyleProvider, plotStyleNames } from '../src/ext-api.js';

test('plotStyleFor: kayıtlı CTB sağlayıcıdan gelir; bilinmeyen tablo missing, kapalıysa null', () => {
  const S = { resolve() { return null; }, kind: 'ctb' };
  setPlotStyleProvider((doc, o) => (o.plotTable === 'ofis.ctb' ? S : null), () => ['ofis.ctb']);
  try {
    assert.deepEqual(plotStyleNames(), ['ofis.ctb']);
    assert.equal(plotStyleFor('ofis.ctb', { plotStyles: true }).plotStyle, S);
    assert.equal(plotStyleFor('yok.ctb', { plotStyles: true }).missing, true);
    assert.equal(plotStyleFor('ofis.ctb', { plotStyles: false }).plotStyle, null);
    assert.equal(plotStyleFor('monochrome.ctb').colorMode, 'mono');
  } finally { setPlotStyleProvider(null); }
});
