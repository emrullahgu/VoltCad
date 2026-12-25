// r5-plot dördüncü inceleme: PLOT ile PUBLISH aynı ayardan aynı sonucu verir; boş alan saklanmaz; basılamayan resim, kullanılamayan
// yazdırma alanı ve "?" basılan karakter gizlenmez; hiç açılmamış paftanın / eklenen çizimin resmi basılır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { kur, yaz, dugme, alan, bekle } from './_bosdeger.js';
import { readPdf, allText } from './_pdfread.js';
import * as X from './raster-fixture.js';
import { CadDocument } from '../src/document.js';
import { plotDialog, pageSetupManager, runPlot, plotContext } from '../src/ext/plot.js';
import '../src/ext/images.js';
import { runPublish } from '../src/ext/publish.js';
import { layoutPage } from '../src/plot/layoutpage.js';
import { pageSpec, publishJob, sheetsForDoc } from '../src/plot/publish.js';
import { pdfOptions } from '../src/plot/plotcalc.js';
import { currentPageSetup, setCurrentPageSetup, layoutDefault, normalizePageSetup, putNamedPageSetup, docPageSetups, freeSetupName } from '../src/plot/pagesetup.js';
import { plotSteps, initialState, applyAnswer } from '../src/plot/cmdline.js';
import { plotPdf, plotPage } from '../src/pdf.js';
import { makeImage } from '../src/raster/image.js';
import { rasterState } from '../src/raster/state.js';

const line = (x0, y0, x1, y1) => ({ type: 'LINE', layer: '0', startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 } });
const text = (s) => ({ type: 'TEXT', layer: '0', text: s, startPoint: { x: 0, y: 0 }, endPoint: { x: 0, y: 0 }, textHeight: 40, rotation: 0 });
const pafta = (entities, w = 420, h = 297) => ({ name: 'P', tab: 1, min: { x: 0, y: 0 }, max: { x: w, y: h }, entities, viewports: [] });
const mk = (...e) => { const d = new CadDocument(); d.units = 4; d.addEntities('t', e.length ? e : [line(0, 0, 100, 50)]); return d; };
const tick = async (n = 30) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 1)); };
const latin = async (b) => Buffer.from(await b.arrayBuffer()).toString('latin1');

function png(w, h) {
  const T = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = T[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), o = Buffer.alloc(b.length + 8); o.writeUInt32BE(d.length, 0); b.copy(o, 4); o.writeUInt32BE(crc(b), b.length + 4); return o; };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(Buffer.alloc((w * 3 + 1) * h, 0))), chunk('IEND', Buffer.alloc(0))]));
}

test('mm paftada unutulmuş inç kodu: PLOT ve PUBLISH aynı ölçekte basar', async () => {
  const d = mk(); d.layouts = [pafta([line(10, 10, 110, 10)])];
  setCurrentPageSetup(d, 'P', layoutDefault({ units: 'in', paper: 'A3' }));
  const pub = layoutPage(d, d.layouts[0]).opts, pd = d.paperDoc(d.layouts[0]);
  const plot = pdfOptions(d, currentPageSetup(d, 'P'), { layout: { name: 'P', limits: [0, 0, 420, 297], paperDoc: pd, viewports: [] }, modelDoc: d }).opts;
  assert.equal(pub.unitMm, 1); assert.equal(plot.unitMm, 1); assert.deepEqual(plot.offset, pub.offset);
  const inc = mk(); inc.layouts = [pafta([line(0, 0, 1, 0)], 17, 11)]; // gerçek inç paftası inç kalır
  setCurrentPageSetup(inc, 'P', layoutDefault({ units: 'in', paper: 'ANSI_B' }));
  assert.equal(pdfOptions(inc, currentPageSetup(inc, 'P'), { layout: { name: 'P', limits: [0, 0, 17, 11], paperDoc: inc.paperDoc(inc.layouts[0]), viewports: [] }, modelDoc: inc }).opts.unitMm, 25.4);
});

test('kâğıt değişince eski kâğıdın kenar boşluğu kalmaz: -PLOT, diyalog ve PUBLISH aynı; aynı kâğıt seçilirse korunur', async () => {
  const m = [6, 18, 6, 18], base = layoutDefault({ paper: 'A3', margins: m });
  const step = plotSteps().find((s) => s.key === 'paper');
  const cmd = (v) => { const st = initialState(base, 'P'); assert.ok(applyAnswer(step, st, { type: 'value', value: v }).ok); return st.setup; };
  const d = mk(); d.layouts = [pafta([line(0, 0, 10, 0)])]; setCurrentPageSetup(d, 'P', base);
  const pub = (paper) => pageSpec({ layout: 'P', setup: { paper } }, d).opts.margins;
  assert.equal(cmd('A4').margins, null); assert.deepEqual(pub('A4'), [0, 0, 0, 0]);
  assert.deepEqual(cmd('A3').margins, m); assert.deepEqual(pub('A3'), m);
  const H = kur({ doc: d }); let out = null;
  const ac = async (v) => { plotDialog(H, { mode: 'setup', setup: base, onResult: (s) => { out = s; } }); await bekle(); yaz(H.form.querySelectorAll('select').find((s) => s.options.some((o) => o.value === 'CUSTOM')), v); dugme(H.form, /^Tamam$/).click(); return out; };
  assert.equal((await ac('A4')).margins, null); assert.deepEqual((await ac('A3')).margins, m);
});

test('PLOT: boş ya da geçersiz ölçekle basılmaz; eski ölçek sessizce kullanılmaz', async () => {
  const d = mk(), H = kur({ doc: d }); let out = null;
  plotDialog(H, { mode: 'setup', setup: normalizePageSetup({ scale: 50 }), onResult: (s) => { out = s; } }); await bekle();
  const ozel = H.form.querySelectorAll('input').find((x) => /1:75/.test(x.getAttribute('placeholder') || '')), sec = ozel.parentNode.querySelector('select');
  yaz(sec, 'custom');
  for (const v of ['', 'abc']) { yaz(ozel, v, 'input'); dugme(H.form, /^Tamam$/).click(); assert.equal(H.kapandi, false, v); assert.equal(out, null); assert.match(H.form.textContent, /Ölçek geçersiz/); }
  assert.ok(H.toasts.some(([m, e]) => e && /Ölçek geçersiz/.test(m)));
  yaz(ozel, '1:75', 'input'); dugme(H.form, /^Tamam$/).click(); assert.equal(out.scale, 75);
});

test('PLOT: boş çizgi kalınlığı ve DPI kayıtlı değeri değiştirmez', async () => {
  const d = mk(), H = kur({ doc: d }); let out = null;
  plotDialog(H, { mode: 'setup', setup: normalizePageSetup({ lineMm: 0.35, dpi: 600 }), onResult: (s) => { out = s; } }); await bekle();
  const lw = alan(H.form, /Varsayılan çizgi kalınlığı/), dpi = alan(H.form, /DPI/);
  yaz(lw, ''); yaz(dpi, ''); assert.equal(lw.value, '0.35'); assert.equal(dpi.value, '600');
  dugme(H.form, /^Tamam$/).click(); assert.equal(out.lineMm, 0.35); assert.equal(out.dpi, 600);
});

test('PUBLISH: Kiril yazı sistem yazı tipi olmadan da PLOT gibi basılır; "Gömme" kipinde "?" olanlar bildirilir', async () => {
  const d = mk(text('Щит')), H = kur({ doc: d }); delete globalThis.window?.desktop;
  const list = sheetsForDoc(d);
  assert.equal((await runPublish(list)).missing, '');
  assert.match(await latin(H.files.at(-1)[1]), /\/FL \d+ 0 R/);
  assert.equal((await runPublish(list, { options: { output: 'separate' } })).missing, '');
  assert.deepEqual([...(await runPublish(list, { options: { fontMode: 'off' } })).missing].sort(), [...'Щит'].sort());
});

test('PUBLISH: sayfa ayarındaki alan kullanılamadıysa bildirilir', async () => {
  const d = mk(); kur({ doc: d }); d.layouts = [pafta([line(0, 0, 10, 0)])];
  setCurrentPageSetup(d, 'P', layoutDefault({ area: 'view', view: 'YOK' }));
  const list = sheetsForDoc(d);
  assert.deepEqual((await runPublish(list)).areasMissing, [list[0].label]);
  setCurrentPageSetup(d, 'P', layoutDefault());
  assert.deepEqual((await runPublish(list)).areasMissing, []);
});

test('okunamayan resim: PLOT ve PUBLISH "hazır" derken gizlemez; görüntüler kapalıyken uyarı yok', async () => {
  const bad = { type: 'IMAGE', layer: '0', position: { x: 0, y: 0 }, uPixel: { x: 1, y: 0 }, vPixel: { x: 0, y: 1 }, imageSize: { x: 10, y: 10 }, _src: 'data:image/png;base64,AAAA' };
  const d = mk(bad), H = kur({ doc: d });
  assert.equal(await runPlot(normalizePageSetup({}), plotContext(H), H), true);
  assert.ok(H.toasts.some(([m, e]) => e && /1 resim okunamadı/.test(m)), JSON.stringify(H.toasts));
  assert.equal((await runPublish(sheetsForDoc(d))).images, 1);
  assert.equal((await runPublish(sheetsForDoc(d), { options: { images: false } })).images, 0);
});

/** Masaüstü köprüsü: files {yol: bayt} */
function masaustu(files, reads = []) {
  return { isDesktop: true, call: async (ns, m, a) => {
    if (ns === 'images' && m === 'read') { reads.push(a); const p = a.paths.find((x) => files[x.toLowerCase()]); return p ? { path: p, bytes: files[p.toLowerCase()] } : null; }
    return [];
  } };
}
const resim = (path) => makeImage({ path, w: 8, h: 4, x: 10, y: 10, width: 80 });

test('hiç açılmamış paftadaki resim dosyası (antet logosu) ilk çıktıda da basılır', async () => {
  const d = mk(), H = kur({ doc: d }); d.layouts = [pafta([resim('logo.png')])];
  H.app.filePath = 'C:\\p\\a.dwg';
  globalThis.window.desktop = masaustu({ 'c:\\p\\logo.png': png(8, 4) });
  try {
    const p = layoutPage(d, d.layouts[0]);
    const s = Buffer.from((await plotPdf(p.doc, p.opts)).bytes).toString('latin1');
    assert.match(s, /\/Subtype \/Image \/Width 8 \/Height 4/);
    assert.ok(![...rasterState(d.blocks).files.values()].some((r) => r.st === 'want'));
  } finally { delete globalThis.window.desktop; }
});

test('PUBLISH: eklenen çizimin resmi kendi klasöründen basılır; dosya yoksa bildirilir', async () => {
  const cur = mk(), H = kur({ doc: cur }); H.app.filePath = 'C:\\p\\a.dwg';
  const files = { 'd:\\baska\\logo.png': png(8, 4) }, reads = [], P = 'D:\\baska\\ek.dxf';
  H.app.parseCad = async () => ({ db: X.parse(X.rasterDxf({ path1: '.\\logo.png' }), 'ek.dxf') });
  globalThis.window.desktop = { ...masaustu(files, reads), openPath: async (p) => ({ name: 'ek.dxf', path: p, data: new Uint8Array([files[Object.keys(files)[0]] ? 1 : 2]).buffer }) };
  const sheet = { id: 'e', src: 'file', file: P, layout: null, label: 'ek', include: true, setup: {} };
  try {
    const r = await runPublish([sheet]);
    assert.match(await latin(H.files.at(-1)[1]), /\/Subtype \/Image \/Width 8 \/Height 4/);
    assert.ok(reads.length && reads.every((q) => q.host === P), 'eklenen çizimin klasörü');
    assert.equal(r.images, 1, 'ikinci resim (logo.jpg) yok: sayılır');
  } finally { delete globalThis.window.desktop; await tick(5); }
});

test('adlandırılmış inç ayarı: PUBLISH ile PLOT aynı ölçekte basar (paftanın kendi ayarı mm ya da yok)', () => {
  for (const own of [null, 'mm', 'in']) for (const [units, mm] of [['in', 25.4], ['mm', 1]]) {
    const d = mk(); d.layouts = [pafta([line(0, 0, 1, 0)], 17, 11)];
    if (own) setCurrentPageSetup(d, 'P', layoutDefault({ units: own, paper: 'ANSI_B' }));
    const setup = putNamedPageSetup(d, 'N', layoutDefault({ units, paper: 'ANSI_B' })), pd = d.paperDoc(d.layouts[0]);
    const plot = pdfOptions(d, setup, { layout: { name: 'P', limits: [0, 0, 17, 11], paperDoc: pd, viewports: [] }, modelDoc: d }).opts;
    const pub = pageSpec({ layout: 'P', setup: { named: 'N' } }, d).opts;
    assert.deepEqual([pub.unitMm, plot.unitMm], [mm, mm], `${own} / ${units}`); // 1 inç = 25,4 mm
  }
});

test('PUBLISH: Model antetinde tarih ve çizim adı PLOT gibi; verilen ad korunur', async () => {
  const d = mk(), H = kur({ doc: d }); H.app.fileName = 'Pano.dwg';
  setCurrentPageSetup(d, null, normalizePageSetup({ title: { project: 'X' } }));
  const s = { sheet: { label: 'a', layout: null, include: true, src: 'current' }, doc: d };
  const T = (o, sheet) => publishJob([{ ...s, sheet: { ...s.sheet, ...sheet } }], o).pages[0].opts.title;
  assert.deepEqual(T({ name: 'Pano.dwg', date: '1.2.2026' }), { project: 'X', drawing: 'Pano', author: '', date: '1.2.2026' });
  assert.equal(T({ name: 'Pano.dwg' }, { src: 'file', file: 'D:\\is\\Kat 1.dwg' }).drawing, 'Kat 1');
  await runPublish([{ ...s.sheet, setup: {} }]);
  const yayin = H.files.at(-1)[1]; await runPlot(currentPageSetup(d, null), plotContext(H), H);
  const oku = async (b) => allText(await readPdf(new Uint8Array(await b.arrayBuffer())));
  assert.match(await oku(yayin), /Pano/); assert.equal(await oku(yayin), await oku(H.files.at(-1)[1]), 'antet yazıları aynı');
  setCurrentPageSetup(d, null, normalizePageSetup({ title: { drawing: 'E-01' } }));
  assert.equal(T({ name: 'Pano.dwg' }).drawing, 'E-01');
});

test('PUBLISH: "Çizdirilmeyen katmanları atla" kapalıyken o katmanlar basılır', async () => {
  const d = mk(); d.layers.set('NP', { ...d.layers.get('0'), name: 'NP', plot: false }); d.addEntities('u', [{ ...line(0, 0, 30, 40), layer: 'NP' }]);
  const say = async (skipNoPlot) => { const p = pageSpec({ layout: null, setup: {} }, d, { options: { skipNoPlot, ocg: false } }); return ((await plotPage(p.doc, p.opts)).content.match(/ l S/g) || []).length; };
  assert.equal(await say(false), (await say(true)) + 1);
});

test('PUBLISH: boş basılan sayfa bildirilir (boş çizim, bütün katmanlar kapalı, boş pafta); dolu sayfa bildirilmez', async () => {
  const d = new CadDocument(); d.units = 4; d.layouts = [pafta([]), { ...pafta([line(0, 0, 10, 0)]), name: 'D' }]; kur({ doc: d });
  const model = { id: 'm', src: 'current', layout: null, label: 'M', include: true, setup: {} }, L = sheetsForDoc(d);
  const r = await runPublish([model, ...L]);
  assert.equal(r.pages, 3); assert.deepEqual(r.blank, ['M', L[0].label]); assert.deepEqual(r.areasMissing, []);
  const k = mk(); kur({ doc: k }); assert.deepEqual((await runPublish([model])).blank, []);
  k.layers.get('0').off = true; assert.deepEqual((await runPublish([model])).blank, ['M']);
});

test('sayfa ayarı eklerken var olan ayarın üzerine sessizce yazılmaz; seçili ayar kendi adıyla güncellenir', async () => {
  const d = mk(), H = kur({ doc: d }), P = () => docPageSetups(d).named;
  putNamedPageSetup(d, 'Ayar2', normalizePageSetup({ paper: 'A0' }));
  assert.equal(freeSetupName(d, (n) => `Ayar${n}`), 'Ayar3'); // Ayar1 silinmişti: sıradaki ad "Ayar2" değil
  const ekle = (ad) => { H.form.querySelectorAll('input').find((x) => x.getAttribute('placeholder') === 'Ayar adı').value = ad; dugme(H.form, /^Ekle…$/).click(); };
  plotDialog(H, { setup: normalizePageSetup({ paper: 'A4' }) }); await bekle();
  ekle('ayar2');
  assert.equal(P().Ayar2.paper, 'A0'); assert.deepEqual(Object.keys(P()), ['Ayar2']);
  assert.ok(H.toasts.some(([m, e]) => e && /"Ayar2" adlı sayfa ayarı zaten var/.test(m)), JSON.stringify(H.toasts));
  ekle('B'); assert.equal(P().B.paper, 'A4');
  yaz(H.form.querySelectorAll('select').find((s) => s.options.some((o) => o.value === 'CUSTOM')), 'A1'); dugme(H.form, /^Ekle…$/).click(); ekle('B'); // ilk tık ad alanını açar
  assert.equal(P().B.paper, 'A1');
  H.app.askName = async () => 'AYAR2'; H.toasts.length = 0; // yönetici: Yeni…
  pageSetupManager(H); dugme(H.form, /^Yeni…$/).click(); await tick(60);
  assert.ok(H.toasts.some(([m, e]) => e && /zaten var/.test(m))); assert.equal(P().Ayar2.paper, 'A0');
});
