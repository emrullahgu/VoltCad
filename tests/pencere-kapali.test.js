// Eski sürümle DWG'den kaydedilmiş .vcad: yanlışlıkla kapalı saklanan pafta pencereleri açılışta sorulur, tek adımda açılır
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { getHost, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { encodeVcad, decodeVcad } from '../src/vcadfile.js';
import { suspectOff, vpOff } from '../src/layout/vp.js';

const vp = (o) => ({ type: 'VIEWPORT', layer: '0', viewportCenter: { x: 100, y: 100 }, width: 80, height: 60, viewHeight: 600, displayCenter: { x: 0, y: 0 }, statusBitFlags: 32864, ...o });
const pafta = (name, tab, ...vps) => ({ name, tab, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [], viewports: vps });
const dosya = (...L) => { const d = new CadDocument(); d.layouts.push(...L); return JSON.parse(JSON.stringify(d.toNative())); };
const bekle = (ms = 15) => new Promise((r) => setTimeout(r, ms));
const ac = async (native, cevap, dlg = null) => { const S = cizim(), soru = []; setHost({ ...getHost(), confirm: async (b, m) => { soru.push(m); return cevap; } }); if (dlg) globalThis.document = { querySelector: (q) => (q === '#dlg' ? dlg : null) }; S.doc.loadNative(decodeVcad(encodeVcad(native).data).obj, 'a.vcad'); await bekle(); return { ...S, S, soru }; };
const acik = (doc) => doc.layouts.map((L) => L.viewports.map((v) => !vpOff(v)));

test('durum = 0 ama kapalı biti olmayan pencere sorulur; Evet hepsini tek adımda açar, bilerek kapatılan kapalı kalır', async () => {
  const eski = dosya(pafta('A1', 1, vp({ status: 0 }), vp({ status: 0, off: true })), pafta('A2', 2, vp({ status: 0, off: true }), vp({ off: true, status: 1 }), vp({ status: 0, off: true, statusBitFlags: 32864 | 0x20000 }), vp({ status: 1 })));
  const { doc, soru, S } = await ac(eski, true);
  assert.equal(soru.length, 1); assert.match(soru[0], /3 pafta penceresi kapalı \(A1, A2\)/); assert.match(S.msg, /3 pafta penceresi açıldı/);
  assert.deepEqual(acik(doc), [[true, true], [true, false, false, true]]); assert.equal(doc.undoStack.length, 1);
  doc.paperDoc(doc.layouts[0]); doc.undo(); assert.deepEqual(acik(doc), [[false, false], [false, false, false, true]]);
  doc.redo(); assert.deepEqual(acik(doc), [[true, true], [true, false, false, true]]);
  assert.equal((await ac(JSON.parse(JSON.stringify(doc.toNative())), true)).soru.length, 0, 'kaydedilince bir daha sorulmaz');
});

test('Hayır: pencereler kapalı kalır, çizim değişmiş sayılmaz, kaydedilen dosyada yeniden sorulmaz; olağan dosyada soru yok', async () => {
  const { doc, soru } = await ac(dosya(pafta('A1', 1, vp({ status: 0, off: true }))), false);
  assert.equal(soru.length, 1); assert.deepEqual(acik(doc), [[false]]); assert.equal(doc.undoStack.length, 0); assert.equal(doc.dirty, false); assert.deepEqual(suspectOff(doc.layouts), []);
  assert.equal((await ac(JSON.parse(JSON.stringify(doc.toNative())), true)).soru.length, 0);
  assert.equal((await ac(dosya(pafta('A1', 1, vp({ status: 1 }), vp({ off: true, status: 1 }), vp({ off: true, statusBitFlags: undefined }))), true)).soru.length, 0);
});

test('soru, açık başka bir pencerenin üstüne binmez; o kapanınca gelir. Soru gelmeden başka çizime geçildiyse sorulmaz', async () => {
  const eskiDoc = globalThis.document, dlg = { open: true }, eski = () => dosya(pafta('A1', 1, vp({ status: 0, off: true })));
  try {
    const { soru } = await ac(eski(), true, dlg); assert.equal(soru.length, 0);
    dlg.open = false; await bekle(450); assert.equal(soru.length, 1);
    globalThis.document = eskiDoc; dlg.open = true; const b = await ac(eski(), true, dlg); getHost().modelDoc = new CadDocument(); dlg.open = false; await bekle(450); assert.equal(b.soru.length, 0);
  } finally { globalThis.document = eskiDoc; }
});
