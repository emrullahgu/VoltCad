// Örnek proje: açılır, kaydet / yeniden aç sonrası aynıdır, cetveli çizimle uyuşur, pakete girer, kopya olarak açılır.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { decodeVcad, encodeVcad } from '../src/vcadfile.js';
import { CadDocument } from '../src/document.js';
import { collectCircuits, routeLengths, syncPanel } from '../src/electrical.js';
import { auditInstallation } from '../src/autocircuit.js';
import { computeProject, rowIssues } from '../src/panel.js';
import { runPrecheck } from '../src/precheck.js';
import { registry } from '../src/ext-api.js';
import { sampleCopy, SAMPLE_PATH } from '../src/sampleproject.js';
import { buildSample, CIRCUITS } from '../tools/ornek-proje.mjs';
import { isExcludedPublic, VIEWER_EXCLUDED_EXT } from '../src/viewer/manifest.js';
import { classifyAsset } from '../src/pwa/plan.js';
import { layoutPage } from '../src/plot/layoutpage.js';
import { plotPdf } from '../src/pdf.js';

const url = new URL('../public/' + SAMPLE_PATH, import.meta.url);
const bytes = fs.readFileSync(url);
for (const f of fs.readdirSync(new URL('../src/ext/', import.meta.url)).filter((x) => x.endsWith('.js'))) await import('../src/ext/' + f);
const open = (b) => { const o = decodeVcad(new Uint8Array(b)).obj, doc = new CadDocument(); doc.loadNative(o, 'x.vcad'); return { o, doc, project: o.panels }; };
const plain = (v) => JSON.parse(JSON.stringify(v));
const shape = (doc) => ({ ents: doc.order.map((id) => plain(doc.items.get(id).e)), layers: plain([...doc.layers.values()]), blocks: [...doc.blocks.keys()].sort(), layouts: doc.layouts.map((L) => [L.name, L.viewports.length, L._doc ? L._doc.items.size : L.entities.length]), dim: plain(doc._dimStyles), pages: plain(doc._pageSetups) });

test('dosya açılır: duvar, oda, kapı, sembol, pano, ölçü, pafta ve antet var', () => {
  const { doc, project } = open(bytes);
  const es = [...doc.items.values()].map((i) => i.e), on = (l) => es.filter((e) => e.layer === l).length;
  for (const l of ['M-DUVAR', 'M-KAPI', 'M-PENCERE', 'E-AYD-ODA', 'E-AYDINLATMA', 'E-PRIZ', 'E-PANO', 'E-LINYE', 'OLCU', 'E-TEK-HAT', 'E-CETVEL']) assert.ok(on(l) > 0, l);
  assert.equal(on('0'), 0);
  assert.ok(es.some((e) => e.type === 'DIMENSION'));
  assert.equal(doc.layouts.length, 2);
  for (const L of doc.layouts) {
    const pd = doc.paperDoc(L), tb = [...pd.items.values()].map((i) => i.e).find((e) => e.name === 'VC_ANTET');
    const v = Object.fromEntries(tb.attribs.map((a) => [a.tag, typeof a.text === 'object' ? a.text.text : a.text]));
    for (const k of ['PROJE', 'YER', 'MUELLIF', 'YAPI_SAHIBI', 'PAFTA_ADI', 'PAFTA_NO', 'OLCEK', 'TARIH']) assert.ok(v[k], `${L.name} ${k}`);
    for (const k of ['PROJE', 'YER', 'MUELLIF', 'YAPI_SAHIBI', 'CIZEN', 'KONTROL']) assert.match(v[k], /ÖRNEK/, k);
  }
  assert.equal(project.list.length, 1);
});

test('kaydedip yeniden açınca aynı çizim ve aynı pano gelir', () => {
  const a = open(bytes);
  const { data } = encodeVcad(a.doc.toNative({ panels: a.project, app: 'VoltCAD' }));
  const b = open(typeof data === 'string' ? new TextEncoder().encode(data) : data);
  assert.deepEqual(shape(b.doc), shape(a.doc));
  assert.deepEqual(b.project, a.project);
  assert.equal(b.doc.uid, a.doc.uid);
});

test('pano cetveli çizimle uyuşur', () => {
  const { doc, project } = open(bytes), pn = project.list[0];
  assert.equal(auditInstallation(doc, project, { unitM: 0.001 }).total, 0);
  const { circuits, unassigned } = collectCircuits(doc), drawn = [...circuits.values()];
  assert.deepEqual(unassigned, []);
  assert.ok(drawn.every((c) => c.pano === pn.name));
  assert.deepEqual(drawn.map((c) => String(c.devre)).sort(), pn.circuits.map((c) => c.no).sort());
  assert.equal(pn.circuits.length, CIRCUITS.length);
  assert.ok(routeLengths(doc, 0.001));
  // cetveli çizimden yeniden eşitlemek hiçbir güç ve uzunluğu değiştirmez
  const again = structuredClone(pn); syncPanel(again, doc, 0.001, {});
  assert.deepEqual(again.circuits.map((c) => [c.no, c.P, c.L]), pn.circuits.map((c) => [c.no, c.P, c.L]));
  for (const c of pn.circuits) {
    const src = CIRCUITS.find((x) => x.no === c.no);
    assert.ok(Math.abs(c.P - src.loads.reduce((s, l) => s + l[4], 0) / 1000) < 1e-6, `devre ${c.no} gücü`);
    assert.ok(Math.abs(c.P - circuits.get('DP-1/' + c.no).W / 1000) < 1e-6);
    for (const k of ['desc', 'phase', 'cos', 'L', 'cable', 'S', 'curve', 'In', 'rcdIdn']) assert.ok(c[k], `devre ${c.no}: ${k}`);
  }
  // paftadaki cetvel yazıları da aynı devreleri gösterir
  const txt = new Set([...doc.items.values()].filter((i) => i.e.layer === 'E-CETVEL').map((i) => i.e.text));
  for (const c of pn.circuits) assert.ok(txt.has(c.desc), c.desc);
});

test('hesap ve ön kontrol: hata yok; Ze bilgisi ve (hesap uyarısı isteyen profilde) kanıtlanamayan kısa devre dayanımı uyarısı kalır', () => {
  const { doc, project } = open(bytes), pn = project.list[0];
  const res = computeProject(project.list, null), r = res.get('DP-1');
  for (const row of r.rows) assert.deepEqual(rowIssues(pn, row), [], row.no);
  assert.ok(!r.warnMain);
  for (const profile of ['genel', 'edas', 'belediye']) {
    const p = runPrecheck({ doc, project: { list: project.list, source: null, meta: project.meta }, profile });
    const w = p.items.filter((i) => i.rule === 'PRE.CALC'); // örnekte I²t verisi yok: uyarı doğrudur, başka hesap uyarısı olmamalı
    assert.deepEqual(p.items.filter((i) => i.rule !== 'PRE.CALC').map((i) => [i.severity, i.rule]), [['info', 'PRE.CALC.MANUAL']], profile);
    assert.deepEqual(w.map((i) => [i.severity, i.data.rule]), profile === 'edas' ? [['warning', 'PNL.WSTUNK']] : [], profile);
  }
});

test('odalar: her odanın kapısı var, oda modeli uyarı vermez', async () => {
  const { doc } = open(bytes);
  const { collectRooms } = await import('../src/ext/room.js');
  const R = collectRooms(doc, 0.001);
  assert.equal(R.length, 7);
  for (const x of R) { assert.ok(x.room, x.warnings.join()); assert.deepEqual(x.warnings, []); assert.ok(x.room.openings.some((o) => o.kind === 'door'), x.room.name); }
});

test('betik depodaki dosyayı yeniden üretir ve paftalar PDF olarak çizilir', async () => {
  const s = await buildSample({ seed: true }), a = open(bytes), b = open(s.bytes);
  assert.deepEqual(b.project, a.project);
  assert.equal(b.doc.items.size, a.doc.items.size);
  for (const L of a.doc.layouts) {
    const p = layoutPage(a.doc, L), pdf = await plotPdf(p.doc, p.opts);
    assert.equal(p.opts.paper, 'A3');
    assert.ok(pdf.bytes.length > 10000, L.name);
  }
});

test('kopya: yeni kimlik, yol yok, kaynak baytlar değişmez', async () => {
  const before = Buffer.from(bytes);
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const c1 = sampleCopy(ab), c2 = sampleCopy(ab);
  assert.notEqual(c1.uid, c2.uid);
  assert.equal(open(c1.data).doc.uid, c1.uid);
  assert.ok(Buffer.from(ab).equals(before));
  const { openSample } = await import('../src/ext/sampleproject.js');
  const calls = [], H = { toast: (m, e) => calls.push(['toast', !!e]), openVcad: async (...a) => { calls.push(a); H.modelDoc = open(a[1]).doc; } };
  globalThis.document ??= { baseURI: 'http://localhost/' };
  const seen = [];
  assert.equal(await openSample(H, async (u) => { seen.push(u); return { ok: true, arrayBuffer: async () => ab }; }), true);
  assert.ok(seen[0].endsWith('/' + SAMPLE_PATH));
  assert.match(calls[0][0], /\.vcad$/);
  assert.equal(calls[0][2], null); // yol yok: kaydet ad sorar
  assert.equal(await openSample(H, async () => ({ ok: false, status: 404 })), false);
  assert.deepEqual(calls.at(-1), ['toast', true]);
});

test('erişim ve paket: düğme, komut, dist kapsamı, görüntüleyicide yok', () => {
  const root = new URL('../', import.meta.url), read = (f) => fs.readFileSync(new URL(f, root), 'utf8');
  assert.match(read('index.html'), /id="emptySample"/);
  assert.equal(registry.commands.ORNEKPROJE, 'sampleproject');
  assert.ok(JSON.parse(read('package.json')).build.files.includes('dist/**/*')); // public/ → dist/ (Vite)
  assert.equal(classifyAsset({ fileName: SAMPLE_PATH }).tier, 'core'); // çevrimdışı açılır
  assert.ok(isExcludedPublic(SAMPLE_PATH));
  assert.ok(VIEWER_EXCLUDED_EXT.includes('sampleproject.js'));
});

test('açılan proje değiştirilmiş görünmez (eklenti kancası çizim değişkeni yazsa da)', async () => {
  const { registerNativeHook } = await import('../src/ext-api.js');
  registerNativeHook({ key: 'test-dirty', save: () => undefined, load: (d) => { d.dirty = true; } });
  assert.equal(open(bytes).doc.dirty, false);
});
