// CHECKSTANDARDS: hiçbir denetim yapılmadıysa "ihlal yok" denmez. Ajan paneli: boş sınır "sınırsız" sayılmaz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kur, yaz, dugme, bekle } from './_bosdeger.js';
import { registry } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { parseStandard, serializeStandard, checkStandards, reportHtml, reportCsv, builtinStandard } from '../src/standards.js';
import '../src/ext/standards.js';
import { uiSettings, saveUiSettings } from '../src/ext/agent.js';

const olcu = () => ({ type: 'DIMENSION', layer: '0', _native: true, dimType: 'linear', p1: { x: 0, y: 0 }, p2: { x: 10, y: 0 }, pos: { x: 5, y: 5 }, textHeight: 2.5 });
const std = (check, o = {}) => { const s = parseStandard(serializeStandard(builtinStandard()), 'x'); Object.assign(s, { layers: [], linetypes: [], textStyles: [], dimStyles: [], layerMap: [] }, o); s.options = { ...(s.options || {}), check }; return s; };
const KAPALI = { layers: false, linetypes: false, textStyles: false, dimStyles: false };

test('ölçü stili tanımı yokken ölçüler "uygun" sayılmaz', () => {
  const doc = new CadDocument(); doc.addEntities('t', [olcu(), olcu()]);
  const r = checkStandards(doc, std({ ...KAPALI, dimStyles: true }));
  assert.equal(r.stats.dimension.ok, 0); assert.equal(r.stats.dimension.unchecked, 2);
  assert.doesNotMatch(reportHtml(r), /Standart ihlali yok/); assert.match(reportHtml(r), /KONTROL EDİLEMEDİ/); assert.match(reportCsv(r), /KONTROL EDİLEMEDİ/);
});
test('hiçbir denetim açık değilse temiz sonuç verilmez (HTML, CSV, pencere)', async () => {
  const doc = new CadDocument(), S = std(KAPALI), r = checkStandards(doc, S);
  assert.doesNotMatch(reportHtml(r), /class="ok"/); assert.match(reportHtml(r), /KONTROL EDİLEMEDİ/); assert.match(reportCsv(r), /KONTROL EDİLEMEDİ/);
});
test('denetim yapılmış temiz çizim: eskisi gibi "Standart ihlali yok"', () => {
  const doc = new CadDocument(), r = checkStandards(doc, std({ ...KAPALI, layers: true }, { layers: [{ name: '0' }] }));
  assert.ok(r.stats.layer.checked > 0); assert.match(reportHtml(r), /Standart ihlali yok/); assert.doesNotMatch(reportCsv(r), /KONTROL EDİLEMEDİ/);
});

test('Ajan ayarları: boş token / harcama sınırı "0: sınırsız" olarak kaydedilmez; 0 yazılabilir', async () => {
  const H = kur(); saveUiSettings({ ...uiSettings(), maxRunTokens: 5000, maxSessionTokens: 9000, maxCost: { amount: 2, currency: 'USD' } });
  const el = H.h('div'); document.body.append(el); registry.tabs.find((x) => x.key === 'agent').render(el);
  for (const k of [0, 1, 3]) {
    dugme(el, /^Ayarlar…$/).click(); await bekle();
    const n = H.form.querySelectorAll('input').filter((x) => x.getAttribute('type') === 'number');
    yaz(n[k], ''); dugme(H.form, /^Kaydet$/).click();
    assert.equal(H.kapandi, false, `alan ${k}`); assert.match(H.form.textContent, /değer girin/);
    assert.deepEqual([uiSettings().maxRunTokens, uiSettings().maxSessionTokens, uiSettings().maxCost.amount], [5000, 9000, 2]);
  }
  const n = H.form.querySelectorAll('input').filter((x) => x.getAttribute('type') === 'number');
  yaz(n[3], '0'); dugme(H.form, /^Kaydet$/).click(); assert.equal(H.kapandi, true); assert.equal(uiSettings().maxCost.amount, 0);
});
