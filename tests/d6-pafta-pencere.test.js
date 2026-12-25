// PLOT penceresi: paftada çerçeve, önizlemeden kopya sayısı, ters çıktının kısmi önizlemesi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { line, model, sheet, layCtx, plotOps, near } from './fixtures/d6-pafta.mjs';
import { setHost } from '../src/ext-api.js';
import { defaultPageSetup, layoutDefault } from '../src/plot/pagesetup.js';
import { drawn, streams } from './fixtures/pdfread.mjs';

class El {
  constructor(tag, attrs = {}, kids = []) { this.tag = tag; this.style = {}; this.kids = []; this.ev = {}; for (const [k, v] of Object.entries(attrs || {})) if (k !== 'style') this[k] = v; this.append(...kids); if (tag === 'select') this.value ??= this.options.find((o) => o.selected)?.value ?? this.options[0]?.value; }
  append(...k) { this.kids.push(...k.filter((x) => x != null && x !== '')); }
  replaceChildren(...k) { this.kids = []; this.append(...k); }
  prepend(...k) { this.kids.unshift(...k); }
  addEventListener(n, f) { (this.ev[n] ||= []).push(f); }
  setAttribute(k, v) { this[k] = v; }
  get options() { return this.all((k) => k.tag === 'option'); }
  all(p) { return this.kids.flatMap((k) => (k instanceof El ? [...(p(k) ? [k] : []), ...k.all(p)] : [])); }
  get txt() { return this.kids.map((k) => (k instanceof El ? k.txt : String(k))).join(''); }
  find(p) { return this.all(p)[0] || null; }
}
globalThis.document = { createElementNS: (_n, t) => new El(t), getElementById: () => null };
const prints = [];
globalThis.window = { desktop: { isDesktop: true, call: async (_m, f, a) => (f === 'print' ? (prints.push(a), { ok: true }) : []) } };
const plot = await import('../src/ext/plot.js');

test('Paftada "Çerçeve": çerçeve çizilir, kırpılan nesne uyarılır; antet seçeneği tek başına paftayı kırpmaz', async () => {
  const d = sheet(420, 297, [line(50, 5, 100, 5)]), f = await plotOps(d, layoutDefault({ frame: true }), layCtx(d));
  assert.equal(f.P.layout.clipped, true); assert.ok(f.P.layout.warnings.includes('clipped'));
  const xs = f.S.at(-1).pts[0].map((p) => p[0]), ys = f.S.at(-1).pts[0].map((p) => p[1]);
  near(Math.min(...xs), 10); near(Math.max(...xs), 410); near(Math.min(...ys), 10); near(Math.max(...ys), 287);
  const ok = sheet(420, 297, [line(50, 50, 100, 50), line(500, 0, 600, 0)]); assert.equal((await plotOps(ok, layoutDefault({ frame: true }), layCtx(ok))).P.layout.clipped, false, 'kâğıdın yanındaki nesne kırpma sayılmaz');
  const t = await plotOps(d, layoutDefault({ titleBlock: true }), layCtx(d)); assert.deepEqual(t.P.opts.margins, [0, 0, 0, 0]); assert.equal(t.P.layout.clipped, false); assert.equal(t.S.length, 1);
});
const setup = (d) => { let form, res; const forms = []; setHost({ app: { message() {}, fileName: 'a.dwg' }, doc: d, modelDoc: d, unitMm: () => 1, renderer: { viewRect: () => [0, 0, 10, 10] }, toast() {}, h: (t, a, ...k) => new El(t, a, k.flat()),
  openDlg: (b) => new Promise((r) => { form = new El('form'); res = r; b(form, r, () => {}); forms.push(form); }) }); return { forms, wait: async (n) => { for (let i = 0; i < 300 && forms.length < n; i++) await new Promise((r) => setTimeout(r, 10)); assert.ok(forms.length >= n, 'pencere açılmadı'); return forms[n - 1]; } }; };
const btn = (f, t) => f.find((e) => e.tag === 'button' && e.txt === t), copiesOf = (f) => f.find((e) => e.tag === 'label' && e.txt === 'Kopya sayısı').find((e) => e.tag === 'input');
test('Önizlemeden yazdırma kopya sayısını taşır; önizleme kapatılınca pencerede kalır', async () => {
  const d = model([line(0, 0, 100, 50)]), W = setup(d);
  plot.plotDialog(undefined, { setup: defaultPageSetup({ device: 'printer:HP' }) });
  copiesOf(await W.wait(1)).value = '3'; btn(W.forms[0], 'Önizleme…').onclick();
  btn(await W.wait(2), 'Kapat').onclick();
  assert.equal(String(copiesOf(await W.wait(3)).value), '3'); btn(W.forms[2], 'Önizleme…').onclick();
  btn(await W.wait(4), 'Yazdır').onclick();
  for (let i = 0; i < 300 && !prints.length; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(prints[0].copies, 3);
});
test('Ters çevrilmiş çıktı: kısmi önizleme PDF\'teki yeri gösterir', async () => {
  const d = model([line(0, 0, 50, 30)]), s = defaultPageSetup({ frame: false, titleBlock: false, upsideDown: true, center: false, offset: [20, 10], scale: 1, paper: 'A4', margins: [5, 0, 0, 0] });
  const r = await plotOps(d, s), P = r.S[0].pts[0];
  const el = plot.partialPreviewEl(r.P.layout, 297), b = el.kids.filter((k) => k.tag === 'rect').at(-1), m = el.kids.filter((k) => k.tag === 'rect').at(-2); // 1 px = 1 mm
  near(b.x, Math.min(P[0][0], P[1][0])); near(210 - b.y - b.height, Math.min(P[0][1], P[1][1])); near(m.x, 0); near(m.width, 292);
});
