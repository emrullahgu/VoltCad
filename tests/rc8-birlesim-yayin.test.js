// rc.8 birleştirme: PUBLISH'e eklenen çizim kendi sayfa ayarıyla ve "çizdirilmez" katmanları olmadan basılır (açık çizimle aynı sayfa); "DWG (özgün sürüm)"de resim kırpma köşeleri
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { registry, setHost, getHost } from '../src/ext-api.js';
import { runPublish } from '../src/ext/publish.js';
import { setCurrentPageSetup, normalizePageSetup, setDocPageSetups, docPageSetups } from '../src/plot/pagesetup.js';
import { canonicalContent } from '../src/dxfident.js';
import { makeImage } from '../src/raster/image.js';
import { makePdfUnderlay } from '../src/raster/pdfunder.js';
import { snapshotDoc, planInplace } from '../src/dwg/inplace/plan.js';
import { saveInplace } from '../src/dwg/inplace/save.js';
import { verifyWithLibredwg, recordComparer } from '../src/dwg/inplace/verify.js';
import { parseDrawing } from '../src/parsecore.js';

const env = await createEnv(), P = (x, y) => ({ x, y, z: 0 }), DIR = 'D:\\proje\\u\\';
const cizgi = (layer, x) => ({ type: 'LINE', layer, colorIndex: 256, startPoint: P(x, 0), endPoint: P(x, 100) });
const metin = (b) => Buffer.from(b).toString('latin1').replace(/\/(CreationDate|ModDate) \([^)]*\)/g, '').replace(/\/ID \[[^\]]*\]/g, '');
function cizim() {
  const d = new CadDocument(); d.name = 'ek.dxf'; d.addLayer('GIZLI', '#ff0000'); d.layers.get('GIZLI').plot = false;
  d.addEntities('x', [cizgi('0', 0), cizgi('GIZLI', 50)]);
  d.layouts = [{ name: 'P1', entities: [cizgi('0', 20), cizgi('GIZLI', 40)], viewports: [], min: P(0, 0), max: P(420, 297) }];
  setCurrentPageSetup(d, 'P1', normalizePageSetup({ paper: 'A4', landscape: false, area: 'extents', scale: 2, center: true }));
  setCurrentPageSetup(d, null, normalizePageSetup({ paper: 'A2', landscape: true, area: 'extents', scale: 5, center: true }));
  const st = docPageSetups(d); st.named.Kucuk = { ...normalizePageSetup({ paper: 'A5', landscape: true, area: 'extents', scale: 2 }), model: false }; setDocPageSetups(d, st);
  return d;
}
const satir = (src, layout, x = {}) => ({ id: 's', include: true, ...(src ? { src: 'file', file: src } : { src: 'current' }), layout, label: 'x', setup: {}, ...x });

test('PUBLISH: eklenen çizimin paftası ve modeli kendi sayfa ayarıyla basılır, açık çizimdekiyle aynıdır; "çizdirilmez" katman basılmaz', async () => {
  const eski = getHost();
  try {
    for (const b of ['dxf', 'dwg']) {
      const ad = `ek.${b}`, d = cizim(), bytes = b === 'dxf' ? new TextEncoder().encode(writeDxf2004(d, {})) : (await writeDwgFromDxf(writeDxf2004(d, DWG_DXF_OPTS), { lib: env.lib, backend: 'js', dwgType: 0 })).bytes;
      const saved = [], proj = { ext: {}, meta: {} }, ana = new CadDocument(); ana.name = 'ana.dxf'; ana.addEntities('x', [cizgi('0', 0)]);
      const H = { modelDoc: ana, doc: ana, project: () => proj, saveProject() {}, toast() {}, saveBlob: async (n, q) => { saved.push(new Uint8Array(await q.arrayBuffer())); return n; },
        app: { fileName: 'ana.dxf', filePath: 'D:\\baska\\ana.dxf', message() {}, parseCad: async (n, buf) => ({ db: parseDrawing(env.lib, env.consts, n, buf) }) } };
      globalThis.window = { requestAnimationFrame: (f) => setTimeout(f, 0), desktop: { isDesktop: true, call: async (m) => (m === 'fonts' ? [] : null), openPath: async (p) => (p === DIR + ad ? { name: ad, path: p, data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) } : null) } };
      const l = registry.inits; registry.inits = []; setHost(H); registry.inits = l;
      const isler = [['P1', {}], [null, {}], ['P1', { setup: { named: 'Kucuk' } }]];
      for (const [k, x] of isler) await runPublish([satir(DIR + ad, k, x)], { title: 'x' });
      await runPublish([satir(DIR + ad, 'P1')], { title: 'x', options: { pageSetups: false } });
      await runPublish([satir(DIR + ad, 'P1')], { title: 'x', options: { skipNoPlot: false } });
      const o = openDocument(env, ad, bytes).doc; o.name = ad; Object.assign(H, { modelDoc: o, doc: o }); Object.assign(H.app, { fileName: ad, filePath: DIR + ad });
      assert.equal(o.layers.get('GIZLI').plot, false, b);
      for (const [k, x] of isler) await runPublish([satir(null, k, x)], { title: 'x' });
      const kutu = (q) => metin(q).match(/\/MediaBox ?\[([^\]]*)\]/)[1].trim().split(/\s+/).map((v) => Math.round(+v));
      assert.deepEqual([0, 1, 2].map((i) => kutu(saved[i]).slice(2)), [[595, 842], [1684, 1191], [595, 420]], b);
      for (const i of [0, 1, 2]) assert.equal(metin(saved[i]), metin(saved[i + 5]), `${b}: ${i}. sayfa açık çizimdekiyle aynı`);
      assert.ok(metin(saved[4]).length > metin(saved[0]).length, `${b}: "çizdirilmez" katman yalnız seçenek kapatılınca basılır`);
      assert.notDeepEqual(kutu(saved[3]).slice(2), [595, 842], `${b}: seçenek kapalıyken paftanın ayarı kullanılmaz`);
    }
  } finally { const l = registry.inits; registry.inits = []; setHost(eski); registry.inits = l; delete globalThis.window; }
});

test('DWG R14 ve öncesi: biçimde "çizdirilmez" bayrağı yoktur, katmanlar basılır; R2000\'de bayrak okunur', () => {
  const u = new Uint8Array(fs.readFileSync(new URL('../samples/example_2000.dwg', import.meta.url))), r14 = u.slice(); r14.set(new TextEncoder().encode('AC1014'));
  const FS = env.lib.wasmInstance.FS, yaz = FS.writeFile;
  const bayrak = (b) => parseDrawing(env.lib, env.consts, 'x.dwg', b.slice().buffer).layers.find((x) => x.name === 'Defpoints').plotFlag;
  assert.equal(bayrak(u), 0);
  try { FS.writeFile = (n) => yaz.call(FS, n, u); assert.equal(bayrak(r14), 1); } finally { FS.writeFile = yaz; } // R14 örneği yok: okuyucuya özgün içerik verilir, yalnız sürüm bilgisi değişir
});

test('"DWG (özgün sürüm)": resim ve PDF altlığı olan VoltCAD DWG\'sine çizgi eklenir; kırpma köşesi gerçekten değişirse reddedilir', async () => {
  const pr = { layer: '0', colorIndex: 256 };
  const yaz = async (w) => { const d = new CadDocument(); d.name = 'alt.dxf'; d.addEntities('x', [{ type: 'LINE', ...pr, startPoint: P(0, 0), endPoint: P(100, 0) }, makePdfUnderlay({ path: '.\\plan.pdf', key: 'plan - 1', page: 1, wpt: 1191, hpt: 842, x: 0, y: 50, scale: 25.4, props: pr }), { ...makeImage({ path: '.\\res.png', key: 'res', w: 60, h: 40, x: 500, y: 0, width: 230, props: pr }), clipping: 1, clippingBoundaryType: 1, clippingBoundaryPath: [{ x: -0.5, y: -0.5 }, { x: w, y: 39.5 }] }]); return (await writeDwgFromDxf(writeDxf2004(d, DWG_DXF_OPTS), { lib: env.lib, backend: 'js', dwgType: 0 })).bytes; };
  const bytes = await yaz(59.5), { doc, db } = openDocument(env, 'a.dwg', bytes), once = [...doc.items.values()].map((i) => canonicalContent(i.e)), snap = snapshotDoc(doc, { version: db.dwgSource.version, layers: db.layers });
  assert.ok(db.entities.some((e) => e.type === 'IMAGE'));
  doc.addEntities('çiz', [{ type: 'LINE', ...pr, startPoint: P(1, 0), endPoint: P(9, 9) }]); const plan = planInplace(doc, snap); assert.deepEqual(plan.reasons, []);
  const r = saveInplace(bytes, plan.ops, { lib: env.lib }); assert.ok(r.ok, `${r.reason} ${JSON.stringify(r.problems || '')}`);
  const now = [...openDocument(env, 'a.dwg', r.bytes).doc.items.values()].map((i) => canonicalContent(i.e)); assert.equal(now.length, once.length + 1); for (const s of once) assert.ok(now.includes(s), s.slice(0, 200));
  const b2 = await yaz(30.5), v = verifyWithLibredwg(env.lib, bytes, b2, {}, { compare: recordComparer(bytes, b2) }); assert.equal(v.ok, false); assert.match(v.problems.join(), /Düzenlenmeyen varlık değişti/);
});
