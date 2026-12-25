// r6-pafta dördüncü bağımsız inceleme (devam): SAYFA penceresi — boş / aralık dışı ızgara alanları (sahte DOM, gerçek pencere kodu)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kur, yaz, dugme, bekle } from './_bosdeger.js';
import { registry } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { GRID_LAYER } from '../src/projstruct.js';
import '../src/ext/refdes.js';
import { importDefs } from '../src/content.js';
import { layoutPage, layoutPageUnitMm } from '../src/plot/layoutpage.js';
import { vpScaleN } from '../src/layout/vp.js';

async function sayfa() {
  const doc = new CadDocument();
  doc.layouts = [{ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [], viewports: [] }];
  const pd = doc.paperDoc(doc.layouts[0]), H = kur({ doc: pd, extra: { modelDoc: doc } });
  Object.assign(H.app, { inLayout: true, layoutIndex: 0 });
  registry.actions.refdesSheet(H.editor); await bekle();
  const num = H.form.querySelectorAll('input').filter((x) => x.getAttribute('type') === 'number'), chk = H.form.querySelectorAll('input').filter((x) => x.getAttribute('type') === 'checkbox');
  const [cols, rows, margin] = num, [use, draw] = chk;
  use.checked = true; draw.checked = true;
  const ok = async () => { dugme(H.form, /^Tamam$/).click(); await bekle(); };
  return { doc, pd, H, cols, rows, margin, use, ok, grid: () => doc.vcRefdes?.sheets?.P1?.grid, texts: () => [...pd.items.values()].filter((it) => it.e.layer === GRID_LAYER && it.e.type === 'TEXT').length };
}

test('SAYFA: boş ya da aralık dışı sütun / satır kaydedilmez; değer istenir, pencere açık kalır', async () => {
  for (const [k, v] of [['cols', ''], ['cols', '0'], ['cols', '200'], ['cols', '2.5'], ['rows', ''], ['rows', '25'], ['margin', '-5'], ['margin', '200']]) {
    const w = await sayfa(), at = `${k}=${v}`;
    yaz(w[k], v); await w.ok();
    assert.equal(w.H.kapandi, false, at); assert.equal(w.grid(), undefined, at); assert.equal(w.texts(), 0, at);
    assert.match(w.H.form.textContent, k === 'cols' ? /1–99 arasında tam sayı/ : k === 'rows' ? /1–24 arasında tam sayı/ : /Geçersiz sayı/, at);
  }
});

test('SAYFA: kaydedilen ızgara paftaya çizilenle aynıdır; boş kenar payı 0; ızgara kapalıyken alanlar sorulmaz', async () => {
  const w = await sayfa();
  yaz(w.cols, '10'); yaz(w.rows, '4'); await w.ok();
  assert.equal(w.H.kapandi, true); assert.deepEqual(w.grid(), { cols: 10, rows: 4 }); assert.equal(w.texts(), 2 * 10 + 2 * 4);
  const o = await sayfa();
  o.use.checked = false; yaz(o.cols, ''); await o.ok();
  assert.equal(o.H.kapandi, true); assert.equal(o.grid(), undefined); assert.equal(o.texts(), 0);
});

test('başka birimli çizimden pafta: sayfa ayarı kayıtlı değilse de kâğıt birimi ve 1:N ölçeği korunur', () => {
  const mk = (units) => {
    const d = new CadDocument(); d.units = units;
    d.layouts = [{ name: 'P', tab: 1, min: { x: 0, y: 0 }, max: { x: 11, y: 8.5 }, entities: [{ type: 'LINE', layer: '0', startPoint: { x: 1, y: 1, z: 0 }, endPoint: { x: 8, y: 8, z: 0 } }],
      viewports: [{ type: 'VIEWPORT', layer: '0', viewportCenter: { x: 5, y: 4, z: 0 }, width: 8, height: 6, viewHeight: 60, displayCenter: { x: 0, y: 0 }, targetPoint: { x: 0, y: 0, z: 0 } }] }];
    return d;
  };
  const src = mk(1), dst = new CadDocument(); dst.units = 4; dst.layouts = [];
  const page = (d) => { const o = layoutPage(d, d.layouts[0]).opts; return [o.paper, o.landscape, o.unitMm]; }, was = page(src);
  const res = importDefs(dst, src, 'layouts', ['P']), vp = dst.layouts[0].viewports[0];
  assert.equal(layoutPageUnitMm(dst, 'P'), 25.4);
  assert.ok(Math.abs(vpScaleN(vp, 1 / 25.4) - 10) < 1e-9); // elle: 60 inç / 6 inç = 1:10
  assert.deepEqual(page(dst), was);
  assert.equal(res.pages[0][0], 'P'); assert.equal(res.pages[0][1].units, 'in'); // yinelemede yeniden yazılır (src/ext/contentsrc.js)
  assert.equal(src._pageSetups, undefined); // kaynak değişmez
  const mm = mk(4); mm.layouts[0].max = { x: 420, y: 297 };
  const d2 = new CadDocument(); d2.units = 1; d2.layouts = []; importDefs(d2, mm, 'layouts', ['P']);
  assert.equal(layoutPageUnitMm(d2, 'P'), 1); assert.equal(d2._pageSetups, undefined);
});
