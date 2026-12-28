// DWG R2000: uygulama verisi (XDATA) grupları ve PDF altlığı çerçevesi
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { noteXdata } from '../src/ext/dwgout.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';

const env = await createEnv(), P = (x, y) => ({ x, y, z: 0 });
const BACK = env.hasFork ? ['js', 'wasm'] : ['js'];
const yaz = async (d, backend) => writeDwgFromDxf(writeDxf2004(d, DWG_DXF_OPTS), { lib: env.lib, backend, dwgType: 0, fork: backend === 'wasm' ? await env.newFork() : null });
const LN = (o = {}) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: P(0, 0), endPoint: P(5, 5), ...o });

test('birden çok uygulamanın verisi: gruplar ya ayrı yazılır ya da rapor "geçti" demez', async () => {
  for (const b of BACK) {
    const d = new CadDocument(); d.addEntities('x', [LN()]);
    let r = await yaz(d, b); noteXdata(r.check); assert.ok(r.check.ok, b + ' ' + r.check.errors.join());
    d.addEntities('y', [LN({ _pass: { xd: [[1001, 'ACAD'], [1000, 'bir'], [1001, 'BASKA'], [1000, 'iki']] } })]);
    r = await yaz(d, b); noteXdata(r.check);
    const xd = [...openDocument(env, 'k.dwg', r.bytes).doc.items.values()].at(-1).e._pass.xd, ayri = xd.filter((p) => p[0] === 1001).length === 2;
    assert.equal(r.check.ok, ayri, b); if (!ayri) assert.match(r.check.errors.join(), /XDATA.*karıştı/);
  }
});

test('PDF altlığı DWG R2000\'den geri açılır; veri parçası tam 240 karakterde bitse de', async () => {
  let tam = 0;
  for (const b of BACK) {
    const list = Array.from({ length: 260 }, (_, i) => ({ type: 'PDFUNDERLAY', layer: '0', colorIndex: 256, position: P(i, 0), uPixel: P(0.01, 0), vPixel: P(0, 0.01), imageSize: { x: 595, y: 842 }, flags: 3, clipping: 0, contrast: 100, fade: 0, clippingBoundaryPath: [],
      _idef: { key: 'k', path: '.\\' + 'a'.repeat(i) + '.pdf', page: '1' }, _und: { lay: [] } }));
    const d = new CadDocument(); d.addEntities('x', list);
    const dxf = writeDxf2004(d, DWG_DXF_OPTS); tam += (dxf.match(/\r?\n1000\r?\n[^\r\n]{240}\r?\n1001\r?\nVOLTCAD\r?\n/g) || []).length;
    const e = [...openDocument(env, 'k.dwg', (await yaz(d, b)).bytes).doc.items.values()].map((i) => i.e);
    assert.deepEqual(e.map((x) => [x.type, x._idef?.path]), list.map((x) => [x.type, x._idef.path]), b);
  }
  assert.ok(tam > 0, 'sınır durumu denendi');
});

test('antetli çizim: DWG R2000\'den alanlar ve kalıcı kimlik geri gelir, denetim geçer', async () => {
  for (const b of BACK) for (const n of [1, 190, 191, 192, 193, 194, 195, 196, 197, 198, 199, 200, 201, 202, 203, 204, 205, 206, 207, 208, 209, 210, 700]) {
    const d = new CadDocument(), v = 'a'.repeat(n);
    d.addEntities('x', [{ type: 'TEXT', layer: '0', colorIndex: 256, text: v, styleName: 'STANDARD', startPoint: P(0, 0), textHeight: 1, _fld: '%<PROJE>%', _fldv: v }]);
    const e = [...d.items.values()][0].e, r = await yaz(d, b); noteXdata(r.check);
    const g = [...openDocument(env, 'k.dwg', r.bytes).doc.items.values()][0].e;
    assert.deepEqual([r.check.ok, g._fld, g.uid], [true, '%<PROJE>%', e.uid], `${b} ${n} ${r.check.errors.join()}`);
  }
});
