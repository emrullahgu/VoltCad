// Gemini görev 20: fiyat listesi kaldırma (fire, işçilik), kesintisiz hak edişte dönem KDV'si, metraj farkı XLSX toplamı
import test from 'node:test';
import assert from 'node:assert/strict';
import { kur, yaz, dugme, bekle } from './_bosdeger.js';
import { registry } from '../src/ext-api.js';
import { defaultState } from '../src/boqcost.js';
import { compute, addList } from '../src/ext/boqcost.js';
import '../src/ext/progress.js';
import { manualItem } from '../src/progress/contract.js';
import { normalizeProgress, computeAll, setLocked } from '../src/progress/model.js';
import { progressSheets } from '../src/progress/workbook.js';
import { quantityDiff } from '../src/progress/revdiff.js';
import { checkFormulas } from '../src/progress/xlsxf.js';
import { CadDocument } from '../src/document.js';

test('fiyat listesi kaldırılınca yalnız fire ve işçilik değişiyorsa pencere "değişmez" demez', async () => {
  const csv = (...r) => ['Poz No;Tanım;Birim;Birim Fiyat;Fire;İşçilik', ...r].join('\n'), ek = (item) => ({ id: item, cat: 'Ek kalemler', item, unit: 'm', qty: 100, panel: '' });
  const project = { list: [], cur: 0, source: null, ext: { boqcost: { ...defaultState(), vatOn: false, extra: [ek('Kablo'), ek('Boru'), ek('Tel')] } } }, H = kur({ project });
  const el = H.h('div'); document.body.append(el); const ciz = () => { registry.tabs.find((x) => x.key === 'boqcost').render(el); return el; };
  addList(csv('K1;Kablo;m;30;0;10', 'K2;Boru;m;5;0;10', 'K3;Tel;m;2;0;0'), 'bir'); await bekle(); addList(csv('K1;Kablo;m;30;5;10', 'K2;Boru;m;5;0;40', 'K3;Tel;m;2;0;0'), 'iki'); await bekle();
  if (H.form) dugme(H.form, /kalsın/)?.click(); await bekle();
  assert.equal(compute().cost.subtotal, 3700); ciz();
  H.onay = true; H.sorular.length = 0; dugme(el, /^Kaldır$/).click(); await bekle(); ciz();
  assert.match(H.sorular[0], /Fire ya da işçilik payı değişecek kalem: 2\. Ara toplam: 3\.700,00 TRY → 3\.850,00 TRY/); assert.doesNotMatch(H.sorular[0], /değişmez|Fiyatı değişecek/);
  assert.equal(compute().cost.subtotal, 3850);
  const m = el.querySelectorAll('[data-moved]').map((x) => x.textContent); assert.equal(m.length, 2, m.join()); assert.ok(m.some((x) => /Tutarı değişti: tutar 3\.000,00.* → tutar 3\.150,00.*fire 150,00/.test(x)), m.join());
});

test('kesinti tanımlı değilken de dönemin KDV oranı görünür ve girilince hesaba geçer; onaylı dönemde girdi yoktur', async () => {
  const it = manualItem({ poz: 'P1', desc: 'Kablo', unit: 'm', qty: 100, price: 10 });
  const progress = normalizeProgress({ contract: { items: [it] }, periods: [{ no: 1, date: '2026-01-31', cum: { [it.id]: 100 } }], template: { vatPct: 20, deductions: [] } });
  const project = { list: [], cur: 0, source: null, ext: { progress } }, H = kur({ project, doc: new CadDocument() }), el = H.h('div'); document.body.append(el);
  const ciz = () => registry.tabs.find((x) => x.key === 'progress').render(el); ciz(); dugme(el, /^İcmal$/).click(); ciz();
  const giris = el.querySelectorAll('label').find((x) => /KDV % \(dönem\)/.test(x.textContent)); assert.ok(giris, 'alan var'); assert.doesNotMatch(el.textContent, /kesinti tutarları/);
  yaz(giris.parentNode.querySelectorAll('input').at(-1), '10');
  assert.equal(computeAll(project.ext.progress).icmal[0].now.pay, 1100);
  setLocked(project.ext.progress, project.ext.progress.periods[0], true); ciz(); assert.ok(project.ext.progress.periods[0].locked); assert.ok(!el.querySelectorAll('label').some((x) => /KDV % \(dönem\)/.test(x.textContent)));
});

test('metraj farkı XLSX: değişmeyen kalemler listelenmese de toplam formülü ve artış yüzdesi tutar', () => {
  const r = (key, qty) => ({ key, cat: 'Kablo', item: key, unit: 'm', qty }), A = [r('a', 10), r('b', 100)], B = [r('a', 15), r('b', 100)], prices = new Map([['a', { price: 10, poz: '1' }], ['b', { price: 10, poz: '2' }]]);
  const st = normalizeProgress({ contract: { items: [manualItem({ poz: 'P1', desc: 'x', unit: 'm', qty: 1, price: 1 })] }, periods: [{ no: 1, date: '2026-01-31' }] });
  const say = (keepSame) => { const S = progressSheets(st, computeAll(st), { diff: { d: quantityDiff(A, B, { prices, keepSame }), label: 'x' } }), c = checkFormulas(S); assert.deepEqual([c.errors, c.mismatches], [[], []]); return S.find((s) => /Metraj farkı/.test(s.name)).rows; };
  const gizli = say(false), tam = say(true), son = (R) => R.at(-1).find((x) => x?.f).v;
  assert.ok(Math.abs(son(gizli) - 50 / 1100) < 1e-9); assert.equal(son(tam), son(gizli));
  assert.ok(gizli.some((x) => x[1] === 'Değişmeyen kalemler (listelenmedi)')); assert.ok(!tam.some((x) => x[1] === 'Değişmeyen kalemler (listelenmedi)'));
});
