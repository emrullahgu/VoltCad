// rc.5: Arapça PDF metninde sayı birimiyle, bağıntı ayraçlarıyla birlikte kalır (src/pdftext.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { visualOrder, wrapUnits, isolateRuns, textUnits, setPdfFontProvider } from '../src/pdftext.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { parseTTF } from '../src/ttf.js';
import { readPdf, LIBERATION } from './_pdfread.js';

const v = (s) => visualOrder(s, true);

test('sayı + birim ve bağıntı Arapça satırda bölünmez', () => {
  assert.equal(v('אב: 400 V (3-ph) / 230 V (1-ph), 50 Hz'), '400 V (3-ph) / 230 V (1-ph), 50 Hz :בא');
  assert.equal(v('אב 16.39 kW × ks 0.6 גד'), 'דג 16.39 kW × ks 0.6 בא');
  assert.equal(v('0.35 Ω, I"k1min = 0.591 kA — אב'), 'בא — 0.35 Ω, I"k1min = 0.591 kA');
  assert.equal(v('אב R = 25 / (56 · 1.5) = 0.2976 Ω (גד)'), '(דג) R = 25 / (56 · 1.5) = 0.2976 Ω בא');
  assert.equal(v('אב 5 °C'), '5 °C בא');
});
test('eşi parçanın dışında kalan ayraç, uçtaki noktalama ve karşılaştırma imi temel yöndedir', () => {
  assert.equal(v('אב (IEC 60909 גד).'), '.(דג IEC 60909) בא');
  assert.equal(v('אב ≤ 5 A'), '5 A ≥ בא');
  assert.equal(v('אב L1؛ L2'), 'L2 ؛L1 בא');
});
test('işaret sayısından ayrılmaz; tire ile bağlı ad temel yöndedir', () => {
  assert.equal(v('אב -5 A'), '-5 A בא');
  assert.equal(v('אב ±10% גד'), 'דג ±10% בא');
  assert.equal(v('אב-1'), '1-בא');
});
test('Arap rakamı soldan sağa okunur; temel yönü soldan sağa olan satır değişmez', () => {
  assert.equal(v('אב ٣٤'), '٣٤ בא');
  assert.equal(visualOrder('L1 (3x2.5)', true), 'L1 (3x2.5)');
  assert.equal(visualOrder('MCB אב 16'), 'MCB 16 בא');
});
test('Arapça paragraf "400 | V" ya da kısa ayraçlı bağıntının ortasından kırılmaz; metin aynen kalır', () => {
  const s = 'אבגד 400 V (Σe = 1.1 ≤ 6.5%) דהוז';
  for (let w = 4000; w < 16000; w += 250) {
    const L = wrapUnits(s, w);
    assert.equal(L.join(' '), s);
    assert.ok(!L.some((x) => /\u00a0/.test(x)));
    if (w >= textUnits('400 V')) assert.ok(L.some((x) => x.includes('400 V')), `${w}: ${L.join('|')}`);
    if (w >= textUnits('(Σe = 1.1 ≤ 6.5%)') + 1) assert.ok(L.some((x) => x.includes('(Σe = 1.1 ≤ 6.5%)')), `${w}: ${L.join('|')}`);
  }
  assert.deepEqual(wrapUnits('aa 400 V', textUnits('aa 400')), ['aa 400', 'V'], 'Latin metinde kırma eskisi gibi');
});
test('görüntü yolu: Latin parça yön yalıtımıyla sarılır', () => {
  assert.equal(isolateRuns('אב 400 V (3-ph).'), 'אב \u2066400 V (3-ph)\u2069.');
  assert.equal(isolateRuns('400 V'), '400 V');
});
test('Arapça PDF sayfasında "400 V (3-ph)" yan yana basılır', async () => {
  const lib = parseTTF(new Uint8Array(fs.readFileSync(LIBERATION)));
  setPdfFontProvider(async () => [lib]);
  try {
    const D = new PdfDoc({ chrome: false, lang: 'ar' });
    D.para('אב 400 V (3-ph) / 230 V');
    const line = (await readPdf(await D.build())).pages[0].items.map((i) => i.s).join('');
    assert.match(line.replace(/\s+/g, ' '), /400 V \(3-ph\) \/ 230 V/);
  } finally { setPdfFontProvider(null); }
});
