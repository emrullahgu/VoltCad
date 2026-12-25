// Kâğıt birimi: PLOT ile PUBLISH aynı kayıtlı ayardan aynı ölçeği verir; açıkça seçilen inç korunur, dosyada unutulmuş inç kodu iki yolda da mm'dir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { line, sheet, layCtx, plotOps, pubOps, near } from './fixtures/d6-pafta.mjs';
import { currentPageSetup, layoutDefault, layoutUnitMm, normalizePageSetup, pageSetupFromPlotSettings, pageSetupToPlotSettings, putNamedPageSetup, setCurrentPageSetup } from '../src/plot/pagesetup.js';
import { plotSteps, initialState, applyAnswer } from '../src/plot/cmdline.js';
import { len } from './fixtures/pdfread.mjs';

const mk = () => sheet(420, 297, [line(1, 1, 5, 1)]);
/** -PLOT "Kâğıt birimi" sorusuna yanıt */
const answer = (setup, r) => { const st = initialState(setup, 'P'); applyAnswer(plotSteps().find((x) => x.key === 'units'), st, r); return st.setup; };

test('-PLOT\'ta seçilen inç: PLOT ve PUBLISH aynı boyu basar', async () => {
  const d = mk(), s = answer(currentPageSetup(d, 'P'), { type: 'keyword', id: 'inches' });
  setCurrentPageSetup(d, 'P', s);
  const plot = (await plotOps(d, currentPageSetup(d, 'P'), layCtx(d))).S[0], pub = (await pubOps(d, 'P')).S[0];
  near(len(plot.pts[0]), 101.6); near(len(pub.pts[0]), 101.6);
  assert.deepEqual(pub.pts, plot.pts);
  assert.equal(layoutUnitMm(d, 'P'), 25.4, 'ölçek yazıları da aynı birimi kullanır');
  assert.equal(answer(s, { type: 'keyword', id: 'millimeters' }).units, 'mm');
});
test('Dosyada unutulmuş inç kodu (72 = 0), 420 birimlik pafta: ikisi de mm basar', async () => {
  const d = mk(), g = pageSetupToPlotSettings(layoutDefault({ units: 'in' }), { paperSpace: true });
  const s = pageSetupFromPlotSettings(g, { paperSpace: true }); assert.equal(s.units, 'in');
  setCurrentPageSetup(d, 'P', s);
  const plot = (await plotOps(d, currentPageSetup(d, 'P'), layCtx(d))).S[0], pub = (await pubOps(d, 'P')).S[0];
  near(len(plot.pts[0]), 4); assert.deepEqual(plot.pts, pub.pts);
  assert.equal(answer(currentPageSetup(d, 'P'), { type: 'enter' }).units, 'mm', 'komut satırı da mm önerir');
});
test('Adlandırılmış ayarın birimi kendi kaydından çözülür', async () => {
  const d = mk(); setCurrentPageSetup(d, 'P', layoutDefault());
  putNamedPageSetup(d, 'İnç', { ...layoutDefault({ units: 'in' }) });
  const plot = (await plotOps(d, d._pageSetups.named['İnç'], layCtx(d))).S[0], pub = (await pubOps(d, 'P', { setup: { named: 'İnç' } })).S[0];
  assert.deepEqual(pub.pts, plot.pts); near(len(pub.pts[0]), 4);
  const i = sheet(11, 8.5, [line(1, 1, 5, 1)], { units: 1 }); setCurrentPageSetup(i, 'P', layoutDefault({ units: 'in' })); putNamedPageSetup(i, 'M', layoutDefault());
  const a = (await plotOps(i, i._pageSetups.named.M, layCtx(i))).S[0], b = (await pubOps(i, 'P', { setup: { named: 'M' } })).S[0];
  assert.deepEqual(a.pts, b.pts); near(len(b.pts[0]), 4);
  assert.equal(normalizePageSetup({ units: 'mm', unitsSet: true }).unitsSet, undefined);
});
