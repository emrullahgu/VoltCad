// qodo inceleme bulguları (çeşitli): doğrulanan hataların gerileme testleri.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { setHost } from '../src/ext-api.js';
import { _xrefInternals } from '../src/ext/xref.js';
import { buildXrefContent, attachXref } from '../src/xref.js';
import { readTableFile } from '../src/ext/reports.js';
import { revisionsFromTable } from '../src/reports.js';

const L = (x1, y1, x2, y2, layer = 'DUVAR') => ({ type: 'LINE', layer, colorIndex: 256, startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 } });
const ins = (name, x = 0) => ({ type: 'INSERT', layer: '0', name, insertionPoint: { x, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 });

// #9: DETACH, açık paftadaki eklemeleri ayrı geri alma yığınında silerdi; model geri alınınca pafta eklemeleri silik kalırdı
test('qodo #9: XREF DETACH — açık paftadaki eklemeler model ile birlikte geri alınır / yinelenir', async () => {
  const host = new CadDocument();
  host.units = 4;
  const db = { header: { INSUNITS: 4 }, layers: [{ name: 'DUVAR', colorIndex: 1 }], blocks: [], entities: [L(0, 0, 1000, 0)] };
  attachXref(host, 'PLAN', buildXrefContent(db, 'PLAN', { doc: host }), {});
  const mIds = host.addEntities('ekle', [ins('PLAN')]);
  const lay = { name: 'Pafta1', entities: [] };
  host.layouts = [lay];
  const pd = host.paperDoc(lay);
  const pIds = pd.addEntities('pafta ekle', [ins('PLAN', 500)]);
  const pUndo0 = pd.undoStack.length;
  setHost({ editor: { sel: new Set(), doc: host }, get doc() { return host; }, get modelDoc() { return host; }, confirm: async () => true, toast: () => {}, app: { message: () => {} } });
  await _xrefInternals.detachXrefs(['PLAN']);
  assert.equal(host.blocks.has('PLAN'), false);
  assert.equal(host.items.has(mIds[0]), false);
  assert.equal(pd.items.has(pIds[0]), false, 'pafta eklemesi silinir');
  host.undo();
  assert.ok(host.blocks.get('PLAN')?._xref, 'xref tanımı geri gelir');
  assert.ok(host.items.has(mIds[0]), 'model eklemesi geri gelir');
  assert.ok(pd.items.has(pIds[0]), 'açık paftadaki ekleme de aynı geri al adımıyla geri gelir');
  assert.equal(pd.undoStack.length, pUndo0, 'pafta yığınında askıda adım kalmaz');
  assert.ok(pd.items.get(pIds[0]).prims.length > 0, 'geri gelen pafta eklemesi çizilir');
  host.redo();
  assert.equal(host.blocks.has('PLAN'), false);
  assert.equal(pd.items.has(pIds[0]), false, 'yinele pafta eklemesini yeniden siler');
  host.undo();
  assert.ok(pd.items.has(pIds[0]));
});

// #9 (pafta): DETACH paftadan çalıştırılınca adım model belgesine yazılırdı; düzenleyicinin Ctrl+Z'si pafta yığınını
// geri aldığından yalnız pafta eklemesi dönerdi, xref bloğu ve model eklemesi silik kalırdı
test('qodo #9: XREF DETACH paftadan — pafta belgesinde tek geri al tüm ayırmayı döndürür', async () => {
  const host = new CadDocument();
  host.units = 4;
  const db = { header: { INSUNITS: 4 }, layers: [{ name: 'DUVAR', colorIndex: 1 }], blocks: [], entities: [L(0, 0, 1000, 0)] };
  attachXref(host, 'PLAN', buildXrefContent(db, 'PLAN', { doc: host }), {});
  const mIds = host.addEntities('ekle', [ins('PLAN')]);
  const lay = { name: 'Pafta1', entities: [] };
  host.layouts = [lay];
  const pd = host.paperDoc(lay);
  const pIds = pd.addEntities('pafta ekle', [ins('PLAN', 500)]);
  const hUndo0 = host.undoStack.length;
  setHost({ editor: { sel: new Set(), doc: pd }, get doc() { return pd; }, get modelDoc() { return host; }, confirm: async () => true, toast: () => {}, app: { message: () => {} } });
  await _xrefInternals.detachXrefs(['PLAN']);
  assert.equal(host.blocks.has('PLAN'), false);
  assert.equal(host.items.has(mIds[0]), false);
  assert.equal(pd.items.has(pIds[0]), false);
  assert.equal(pd.undoStack.at(-1).label, 'XREF ayır: PLAN');
  pd.undo();
  assert.ok(host.blocks.get('PLAN')?._xref, 'xref tanımı geri gelir');
  assert.ok(pd.items.has(pIds[0]), 'pafta eklemesi geri gelir');
  assert.ok(host.items.has(mIds[0]), 'model eklemesi aynı adımla geri gelir');
  assert.equal(host.undoStack.length, hUndo0, 'model yığınında askıda adım kalmaz');
  assert.ok(pd.items.get(pIds[0]).prims.length > 0 && host.items.get(mIds[0]).prims.length > 0, 'geri gelen eklemeler çizilir');
  pd.redo();
  assert.equal(host.blocks.has('PLAN'), false);
  assert.equal(host.items.has(mIds[0]), false, 'yinele model eklemesini yeniden siler');
  assert.equal(pd.items.has(pIds[0]), false);
  pd.undo();
  assert.ok(host.blocks.has('PLAN') && host.items.has(mIds[0]) && pd.items.has(pIds[0]));
});

// #16: CSV içe aktarma UTF-8'i hatasız (fatal olmayan) çözüyordu; Windows-1254 (Türkçe Excel) dosyada Türkçe harfler
// U+FFFD olur, "Açıklama"/"Hazırlayan" başlıkları tanınmaz ve o sütunlar boş içe aktarılırdı
test('qodo #16: revizyon CSV içe aktarma — Windows-1254 Türkçe başlık ve hücreler korunur', () => {
  const txt = 'Rev;Tarih;Açıklama;Hazırlayan\r\nA;01.02.2026;İlk çıkış ğüşöç;Işık Öztürk\r\n';
  const cp = { 'ç': 0xe7, 'ı': 0xfd, 'İ': 0xdd, 'ğ': 0xf0, 'ü': 0xfc, 'ş': 0xfe, 'ö': 0xf6, 'Ç': 0xc7, 'I': 0x49, 'Ö': 0xd6, 'Ş': 0xde, 'Ğ': 0xd0, 'Ü': 0xdc };
  const bytes = Uint8Array.from([...txt].map((ch) => cp[ch] ?? ch.charCodeAt(0)));
  const rows = readTableFile('rev.csv', bytes.buffer).sheets[0].rows;
  assert.equal(rows[0][2], 'Açıklama');
  const [r] = revisionsFromTable(rows);
  assert.equal(r.desc, 'İlk çıkış ğüşöç');
  assert.equal(r.by, 'Işık Öztürk');
  // UTF-8 dosya değişmeden okunur
  const u = readTableFile('rev.csv', new TextEncoder().encode('\ufeff' + txt).buffer).sheets[0].rows;
  assert.equal(u[0][0], 'Rev');
  assert.equal(u[1][3], 'Işık Öztürk');
});

// #19: .vcad / .xlsx arşivleri sınırsız açılıyordu (zip bombası); readWorkbook arşivi her sayfa için yeniden açıyordu
import { zipSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { decodeVcad, VCAD_ZIP_JSON } from '../src/vcadfile.js';
import { readWorkbook, writeXlsx } from '../src/xlsx.js';
import { readXlsx } from '../src/catalog-import.js';
import { unzipLimited } from '../src/zipsafe.js';
/** Merkezi dizinde (ve yerel başlıkta) adı verilen girdinin açılmış boyutunu `size` olarak bildirir (sahte büyük girdi) */
function forgeSize(zip, name, size) {
  const u8 = new Uint8Array(zip), dv = new DataView(u8.buffer), nm = strToU8(name);
  const at = (i, n) => nm.every((b, k) => u8[i + n + k] === b);
  for (let i = 0; i + 46 < u8.length; i++) {
    const sig = dv.getUint32(i, true);
    if (sig === 0x04034b50 && dv.getUint16(i + 26, true) === nm.length && at(i, 30)) dv.setUint32(i + 22, size, true);
    if (sig === 0x02014b50 && dv.getUint16(i + 28, true) === nm.length && at(i, 46)) dv.setUint32(i + 24, size, true);
  }
  return u8;
}
test('qodo #19: zip bombası — .vcad / .xlsx bildirilen boyut sınırı aşılınca açılmadan reddedilir', () => {
  const MB = 1024 * 1024;
  const vcad = forgeSize(zipSync({ [VCAD_ZIP_JSON]: strToU8('{"v":2}'), 'media/a.png': new Uint8Array(1000) }), 'media/a.png', 600 * MB);
  assert.throws(() => decodeVcad(vcad), /çok büyük/);
  const ok = decodeVcad(zipSync({ [VCAD_ZIP_JSON]: strToU8('{"v":2}') }));
  assert.equal(ok.obj.v, 2);
  const x = writeXlsx([{ name: 'S', rows: [['a', 1]] }]);
  const bomb = forgeSize(x, 'xl/worksheets/sheet1.xml', 300 * MB);
  assert.throws(() => readXlsx(bomb), /çok büyük/);
  assert.throws(() => readWorkbook(bomb), /çok büyük/);
  assert.deepEqual(readWorkbook(x).sheets[0].rows, [['a', 1]]);
  // girdi sayısı ve toplam boyut
  const many = {}; for (let i = 0; i < 6; i++) many[`f${i}.xml`] = new Uint8Array(10);
  assert.throws(() => unzipLimited(zipSync(many), { maxEntries: 5 }), /çok fazla girdi/);
  assert.throws(() => unzipLimited(zipSync(many), { maxTotalBytes: 50 }), /toplam/);
  assert.equal(Object.keys(unzipLimited(zipSync(many), { keep: (n) => n === 'f1.xml' })).length, 1);
});
