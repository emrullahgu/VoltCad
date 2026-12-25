// rc5 denemesi: önizleme penceresi dardı, Sığdır'ın etkisi yoktu; antette "~1:1" (gerçek 1:0,72); iki paftaya aynı dosya adı
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { plotPage, plotPdf } from '../src/pdf.js';
import { fitScaleText } from '../src/scalelist.js';
import { outputName } from '../src/plot/plotcalc.js';
import { normalizePageSetup } from '../src/plot/pagesetup.js';
import { setHost } from '../src/ext-api.js';

class El {
  constructor(tag, attrs = {}, kids = []) { this.tag = tag; this.style = {}; this.kids = []; for (const [k, v] of Object.entries(attrs || {})) if (k !== 'style') this[k] = v; else this.css = v; this.append(...kids); }
  append(...k) { this.kids.push(...k.filter((x) => x != null && x !== '')); }
  get txt() { return this.kids.map((k) => (k instanceof El ? k.txt : String(k))).join(''); }
  find(p) { for (const k of this.kids) if (k instanceof El) { if (p(k)) return k; const r = k.find(p); if (r) return r; } return null; }
}
const cls = new Set();
globalThis.document = { createElementNS: (_n, t) => new El(t), getElementById: (id) => (id === 'dlg' ? { classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c) } } : null) };
const plot = await import('../src/ext/plot.js');
const mkDoc = (w, h) => { const d = new CadDocument(); d.units = 4; d.addEntities('t', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: w, y: h, z: 0 } }]); return d; };

test('önizleme geniş pencerede açılır, sayfa görünen alana sığar, kapanınca pencere eski genişliğine döner', async () => {
  const doc = mkDoc(100, 50);
  let form, seen;
  setHost({ app: { message() {}, fileName: 'a.dwg' }, doc, modelDoc: doc, unitMm: () => 1, renderer: { viewRect: () => [0, 0, 10, 10] }, h: (t, a, ...k) => new El(t, a, k.flat()),
    openDlg: (build) => new Promise((res) => { seen = cls.has('wide'); form = new El('form'); build(form, res, () => {}); }) });
  const done = plot.fullPreview(undefined, normalizePageSetup({ paper: 'A3', landscape: true, area: 'extents' }));
  for (let i = 0; i < 100 && !form; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(seen, true);
  const img = form.find((e) => e.tag === 'img'), pane = form.find((e) => e.kids.includes(img));
  assert.match(pane.css, /width:100%/, 'görüntü alanı pencereyi aşmaz: sığdırma görünen genişliğe göre hesaplanır');
  pane.clientWidth = 1000; pane.clientHeight = 600;
  form.find((e) => e.tag === 'button' && e.txt === 'Sığdır').onclick();
  assert.ok(parseFloat(img.style.width) <= 960 && parseFloat(img.style.height) <= 560 && parseFloat(img.style.width) > 700);
  form.find((e) => e.tag === 'button' && e.txt === 'Kapat').onclick();
  assert.equal(await done, 'close');
  assert.equal(cls.has('wide'), false);
});

test('kâğıda sığdırmada antet gerçek ölçeği yazar', async () => {
  assert.deepEqual([0.72, 0.718, 1.04, 4.96, 33.36, 249.7, 1].map(fitScaleText), ['~1:0,72', '~1:0,72', '~1:1', '~1:5', '~1:33,4', '~1:250', '~1:1']);
  const o = { window: [0, 0, 270, 100], paper: 'A3', landscape: true, unitMm: 1, fitPad: 0, title: { drawing: 'x' } };
  const pg = await plotPage(mkDoc(270, 100), o);
  assert.equal(pg.scaleText, fitScaleText(270 / 400));
  assert.match(pg.scaleText, /^~1:0,6[78]$/);
  assert.equal((await plotPdf(mkDoc(270, 100), { ...o, scaleN: 50 })).scaleText, '1:50');
});

test('önerilen çıktı adı pafta adını içerir', () => {
  const s = normalizePageSetup({ paper: 'A3', scale: 1 });
  assert.equal(outputName('Örnek proje', s, 'pdf', 'TESİSAT PLANI'), 'Örnek proje_TESİSAT PLANI_A3_1-1.pdf');
  assert.notEqual(outputName('p', s, 'pdf', 'P1'), outputName('p', s, 'pdf', 'P2'));
  assert.equal(outputName('p', s, 'pdf', null), 'p_A3_1-1.pdf');
  assert.equal(outputName('p', s, 'pdf', 'a/b'), 'p_a_b_A3_1-1.pdf');
});
