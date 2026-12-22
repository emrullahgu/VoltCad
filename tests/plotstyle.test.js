// Ü4.4 çizim stili tabloları (CTB/STB): ayrıştırıcı, yazıcı, model ve PDF uygulaması.
// Tüm fikstürler bu dosyada üretilir (gerçek AutoCAD tablosu kullanılmaz).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {
  adler32, parsePlotStyleText, serializePlotStyleText, tableFromTree, treeFromTable, unwrapPia, wrapPia, magicFor, HEADER_LEN,
  readPlotStyleFile, writePlotStyleFile, readPlotStyleFileSync, writePlotStyleFileSync, cp1254Encode, cp1254Decode,
} from '../src/plotstyle/format.js';
import {
  OBJ, LINEWEIGHTS_MM, FIXED_LINETYPES, makeStyle, makeTable, builtinTables, rgbToColor, colorToHex, hexToColor, styledColor, styledLineweight,
  styledDash, pdfCap, pdfJoin, styledFill, makeStyler, aciOf, pdfFillPattern, cloneTable, isObjColor, OBJ_COLOR2,
} from '../src/plotstyle/model.js';
import { CadDocument } from '../src/document.js';
import { ACI, ACI_TWIN, nearestAci } from '../src/colors.js';
import { plotPdf } from '../src/pdf.js';

const syncOpts = { inflate: (b) => new Uint8Array(zlib.inflateSync(b)), deflate: (b) => new Uint8Array(zlib.deflateSync(b)) };
const strip = (T) => { const c = JSON.parse(JSON.stringify(T)); delete c.builtin; delete c.checksumOk; return c; };

// AutoCAD'in yazdığına benzeyen, elle yazılmış küçük bir CTB gövdesi (CRLF, girinti, kapanışsız tırnak, sondaki NUL)
function sampleCtbText() {
  const L = ['description="Deneme tablosu', 'aci_table_available=TRUE', 'scale_factor=2.0', 'apply_factor=TRUE', 'custom_lineweight_display_units=0', 'aci_table{'];
  for (let i = 0; i < 3; i++) L.push(` ${i}="Color_${i + 1}`);
  L.push('}', 'plot_style{');
  const red = rgbToColor(10, 20, 30);
  L.push(' 0{', '  name="Color_1', '  localized_name="Color_1', '  description="', `  color=${red}`, `  mode_color=${red}`, '  color_policy=1',
    '  physical_pen_number=0', '  virtual_pen_number=0', '  screen=50', '  linepattern_size=0.5', '  linetype=1', '  adaptive_linetype=TRUE',
    '  lineweight=13', '  fill_style=66', '  end_style=2', '  join_style=1', ' }');
  L.push(' 1{', '  name="Color_2', '  color=-1', '  color_policy=3', '  screen=100', '  linetype=31', '  lineweight=0', '  fill_style=73', '  end_style=4', '  join_style=5', ' }');
  L.push('}', 'custom_lineweight_table{');
  LINEWEIGHTS_MM.forEach((v, i) => L.push(` ${i}=${v.toFixed(2)}`));
  L.push('}');
  return L.join('\r\n') + '\r\n\0';
}
function packSync(kind, text) {
  const raw = cp1254Encode(text);
  return wrapPia(kind, new Uint8Array(zlib.deflateSync(raw)), raw.length);
}

test('adler32 bilinen değer', () => {
  assert.equal(adler32(new TextEncoder().encode('Wikipedia')), 0x11e60398);
  assert.equal(adler32(new Uint8Array(0)), 1);
  const big = new Uint8Array(100000).fill(255);
  const z = zlib.deflateSync(big); // zlib akışının son 4 baytı açılmış verinin adler32'sidir (büyük uç)
  assert.equal(adler32(big), z.readUInt32BE(z.length - 4));
});

test('metin ayrıştırıcı: bloklar, dizgi, sayı, mantıksal; tanınmayan satır atlanır', () => {
  const tr = parsePlotStyleText('a="x y\nb=TRUE\nc=-1.5\nblk{\n 0{\n  n="İç\n }\n}\nçöp satır\n__proto__=1\n');
  assert.equal(tr.a, 'x y');
  assert.equal(tr.b, true);
  assert.equal(tr.c, -1.5);
  assert.equal(tr.blk[0].n, 'İç');
  assert.equal(Object.getPrototypeOf(tr), Object.prototype);
  assert.ok(!Object.hasOwn(tr, '__proto__'));
  // kapanmamış blok dosya sonunda kapanır
  assert.deepEqual(parsePlotStyleText('x{\n y=1\n'), { x: { y: 1 } });
  // ağaç → metin → ağaç
  const t2 = parsePlotStyleText(serializePlotStyleText(tr));
  assert.deepEqual(t2, tr);
  assert.match(serializePlotStyleText({ scale_factor: 1 }), /scale_factor=1\.0/);
});

test('örnek CTB (eşzamanlı zlib): alanlar okunur, 255 stile tamamlanır', () => {
  const bytes = packSync('ctb', sampleCtbText());
  const info = unwrapPia(bytes);
  assert.equal(info.kind, 'ctb');
  assert.equal(info.checksumOk, true);
  const T = readPlotStyleFileSync(bytes, { name: 'C:\\tablolar\\deneme.ctb', ...syncOpts });
  assert.equal(T.kind, 'ctb');
  assert.equal(T.name, 'deneme.ctb');
  assert.equal(T.description, 'Deneme tablosu');
  assert.equal(T.scaleFactor, 2);
  assert.equal(T.applyFactor, true);
  assert.equal(T.styles.length, 255);
  const s = T.styles[0];
  assert.equal(colorToHex(s.color), '#0a141e');
  assert.equal(s.screen, 50);
  assert.equal(s.linetype, 1);
  assert.equal(styledLineweight(T, s), 0.5);
  assert.equal(s.fill, 66);
  assert.equal(s.endStyle, 2);
  assert.equal(s.joinStyle, 1);
  assert.equal(T.styles[1].colorPolicy, 3);
  assert.equal(T.styles[254].name, 'Color_255');
  assert.equal(T.styles[254].color, OBJ.COLOR);
  assert.equal(T.checksumOk, true);
});

test('yazıcı → okuyucu: tüm varsayılan tablolar kayıpsız gidiş-dönüş (eşzamanlı ve akış)', async () => {
  for (const B of builtinTables()) {
    const bytes = writePlotStyleFileSync(B, syncOpts);
    assert.equal(new TextDecoder('latin1').decode(bytes.subarray(0, 48)), magicFor(B.kind));
    const dv = new DataView(bytes.buffer, bytes.byteOffset);
    assert.equal(dv.getUint32(56, true), bytes.length - HEADER_LEN, 'sıkıştırılmış uzunluk');
    const raw = zlib.inflateSync(bytes.subarray(HEADER_LEN));
    assert.equal(dv.getUint32(52, true), raw.length, 'açılmış uzunluk');
    assert.equal(raw[raw.length - 1], 0, 'sonda NUL');
    assert.equal(dv.getUint32(48, true), adler32(bytes.subarray(HEADER_LEN)), 'sağlama toplamı');
    const back = readPlotStyleFileSync(bytes, { name: B.name, ...syncOpts });
    assert.deepEqual(strip(back), strip(B), B.name);
    // akış API'si (DecompressionStream / CompressionStream)
    const b2 = await writePlotStyleFile(B);
    const back2 = await readPlotStyleFile(b2, { name: B.name });
    assert.deepEqual(strip(back2), strip(B), B.name + ' (akış)');
  }
});

test('STB: Normal ilk stildir; Türkçe adlar cp1254 ile korunur; tür başlıktan', () => {
  const stb = builtinTables().find((x) => x.kind === 'stb');
  assert.equal(stb.styles[0].name, 'Normal');
  const bytes = writePlotStyleFileSync(stb, syncOpts);
  const raw = zlib.inflateSync(bytes.subarray(HEADER_LEN));
  assert.ok(raw.includes(0xdd), 'İ → 0xDD (cp1254)');
  const back = readPlotStyleFileSync(bytes, { name: 'x.bin', ...syncOpts });
  assert.equal(back.kind, 'stb');
  assert.ok(back.styles.some((s) => s.name === 'İnce'));
  assert.equal(cp1254Decode(cp1254Encode('ğüşıöçĞÜŞİÖÇ')), 'ğüşıöçĞÜŞİÖÇ');
  // Normal yoksa başa eklenir
  const t = makeTable({ kind: 'stb', styles: [{ name: 'A' }] });
  assert.deepEqual(t.styles.map((s) => s.name), ['Normal', 'A']);
  // treeFromTable: STB'de aci_table yok
  assert.equal(treeFromTable(stb).aci_table, undefined);
  assert.equal(treeFromTable(stb).aci_table_available, false);
});

test('kapsayıcı hataları ve sınırlar', async () => {
  assert.throws(() => unwrapPia(new Uint8Array(10)), /kısa/);
  const bad = new Uint8Array(100); bad.set(new TextEncoder().encode('NOTAPIAFILE'));
  assert.throws(() => unwrapPia(bad), /PIA/);
  const pc3 = new Uint8Array(100); pc3.set(new TextEncoder().encode('PIAFILEVERSION_2.0,PC3VER1,compress\r\npmzlibcodec'));
  assert.throws(() => unwrapPia(pc3), /PC3/);
  // bozuk sağlama toplamı: okunur ama işaretlenir
  const bytes = packSync('ctb', sampleCtbText());
  bytes[48] ^= 0xff;
  const T = readPlotStyleFileSync(bytes, syncOpts);
  assert.equal(T.checksumOk, false);
  // bozuk zlib gövdesi: akış API'si hata verir
  const junk = wrapPia('ctb', new Uint8Array([1, 2, 3, 4, 5, 6]), 6);
  await assert.rejects(readPlotStyleFile(junk));
  // sıkıştırılmış uzunluk tutarsızsa dosyanın geri kalanı kullanılır
  const ok = packSync('stb', 'description="x\naci_table_available=FALSE\nplot_style{\n 0{\n  name="Normal\n }\n}\n');
  new DataView(ok.buffer).setUint32(56, 999999, true);
  assert.equal(readPlotStyleFileSync(ok, syncOpts).kind, 'stb');
});

test('renk kodlaması ve stil doğrulama', () => {
  assert.equal(colorToHex(-1), null);
  assert.equal(colorToHex(rgbToColor(255, 0, 0)), '#ff0000');
  assert.equal(rgbToColor(255, 255, 255), -1023410177); // 0xC2FFFFFF işaretli
  assert.equal(colorToHex(hexToColor('#12ab34')), '#12ab34');
  assert.equal(colorToHex((0xc3000001 | 0)), '#ff0000', 'ACI indeksli renk');
  const s = makeStyle({ screen: 500, linetype: 99, lineweight: -3, fill: 10, endStyle: 9, joinStyle: 7 });
  assert.equal(s.screen, 100);
  assert.equal(s.linetype, 31);
  assert.equal(s.lineweight, 0);
  assert.equal(s.fill, 64);
  assert.equal(s.endStyle, 4);
  assert.equal(s.joinStyle, 5);
  assert.equal(FIXED_LINETYPES.length, 31);
  const c = cloneTable(builtinTables()[0], { name: 'kopya' });
  assert.equal(c.name, 'kopya.ctb');
  assert.equal(c.builtin, undefined);
});

test('uygulama: renk, yoğunluk, gri ton, kalınlık, çizgi tipi, uç/birleşim, dolgu', () => {
  const st = makeStyle({ color: rgbToColor(255, 0, 0), screen: 50 });
  assert.equal(styledColor(st, '#00ff00'), '#ff8080');
  assert.equal(styledColor(makeStyle({ colorPolicy: 2 }), '#ff0000'), '#4c4c4c');
  assert.equal(styledColor(makeStyle({}), '#123456'), '#123456');
  assert.equal(styledColor(makeStyle({ screen: 0 }), '#000000'), '#ffffff');
  const T = makeTable({ kind: 'ctb', applyFactor: true, scaleFactor: 2 });
  assert.equal(styledLineweight(T, makeStyle({ lineweight: 0 })), null);
  assert.equal(styledLineweight(T, makeStyle({ lineweight: 8 })), 0.25);
  assert.equal(styledLineweight(T, makeStyle({ lineweight: 200 })), null, 'aralık dışı = nesne');
  assert.equal(styledDash(T, makeStyle({})), undefined);
  assert.equal(styledDash(T, makeStyle({ linetype: 0 })), null);
  assert.deepEqual(styledDash(T, makeStyle({ linetype: 1 })), [12, 6]);
  assert.equal(styledDash(T, makeStyle({ linetype: 3 })).length % 2, 0);
  assert.equal(pdfCap(makeStyle({ endStyle: 0 })), 0);
  assert.equal(pdfCap(makeStyle({ endStyle: 1 })), 2);
  assert.equal(pdfCap(makeStyle({})), null);
  assert.equal(pdfJoin(makeStyle({ joinStyle: 1 })), 2);
  assert.equal(styledFill(makeStyle({ fill: 66 })), 'crosshatch');
  assert.equal(styledFill(makeStyle({ fill: 64 })), null);
  const ops = pdfFillPattern('crosshatch', [0, 0, 100, 50], 72 / 25.4);
  assert.match(ops, / S/);
  assert.equal(pdfFillPattern('yok', [0, 0, 1, 1], 1), '');
  assert.ok(pdfFillPattern('checkerboard', [0, 0, 1e6, 1e6], 72 / 25.4).split(' m ').length <= 4002, 'çizgi sınırı');
});

test('çizdirici: CTB ACI ile, STB nesne > katman > Normal', () => {
  const [mono, gray, , pen, stb] = builtinTables();
  const S = makeStyler(mono);
  assert.equal(aciOf('#ff0000'), 1);
  assert.equal(aciOf('#ffffff'), 7);
  assert.equal(S.color(S.resolve({ hex: '#ff0000' }), '#ff0000'), '#000000');
  const G = makeStyler(gray);
  assert.equal(G.color(G.resolve({ hex: '#0000ff' }), '#0000ff'), '#1d1d1d');
  const P = makeStyler(pen);
  assert.equal(P.lineweight(P.resolve({ hex: '#0000ff' })), 0.7);
  assert.equal(P.color(P.resolve({ hex: ACI8() }), ACI8()), '#666666');
  const N = makeStyler(stb, { layerStyles: { DUVAR: 'Kalın' } });
  assert.equal(N.resolve({ layer: 'DUVAR' }).name, 'Kalın');
  assert.equal(N.resolve({ layer: 'DUVAR', styleName: 'ince' }).name, 'İnce', 'nesne stili öncelikli, büyük/küçük harf duyarsız');
  assert.equal(N.resolve({ layer: 'DUVAR', styleName: 'ByLayer' }).name, 'Kalın');
  assert.equal(N.resolve({ layer: 'X' }).name, 'Normal');
  assert.equal(N.resolve({ layer: 'X', styleName: 'Olmayan' }).name, 'Normal');
});
const ACI8 = () => '#808080';

// ---------------------------------------------------------------- PDF
function contentOf(bytes) {
  const s = Buffer.from(bytes).toString('latin1');
  const out = [];
  let i = 0;
  for (;;) {
    const a = s.indexOf('stream\n', i);
    if (a < 0) break;
    const b = s.indexOf('\nendstream', a);
    const head = s.slice(Math.max(0, a - 80), a);
    const data = Buffer.from(bytes.subarray(a + 7, b));
    out.push(/FlateDecode/.test(head) ? zlib.inflateSync(data).toString('latin1') : data.toString('latin1'));
    i = b + 10;
  }
  return out.join('\n');
}
function testDoc() {
  const doc = new CadDocument();
  doc.addLayer('KIRMIZI', '#ff0000');
  doc.addLayer('MAVI', '#0000ff');
  doc.addEntities('test', [
    { type: 'LWPOLYLINE', layer: 'KIRMIZI', flag: 0, vertices: [{ x: 0, y: 0 }, { x: 100, y: 0 }] },
    { type: 'SOLID', layer: 'MAVI', corner1: { x: 0, y: 10 }, corner2: { x: 50, y: 10 }, corner3: { x: 0, y: 40 }, corner4: { x: 50, y: 40 } },
  ]);
  return doc;
}
const plotOpts = (extra = {}) => ({ window: [0, 0, 100, 50], paper: 'A4', landscape: true, scaleN: null, mono: false, lineMm: 0.18, useLw: false, title: null, plotStyle: null, ...extra });

test('PDF: tablo yokken eski çıktı; monochrome siyah, grayscale gri', async () => {
  const doc = testDoc();
  const plain = contentOf((await plotPdf(doc, plotOpts())).bytes);
  assert.match(plain, /1 0 0 RG/);
  assert.match(plain, /0 0 1 rg/);
  const [mono, gray] = builtinTables();
  const m = contentOf((await plotPdf(doc, plotOpts({ plotStyle: mono }))).bytes);
  assert.doesNotMatch(m, /1 0 0 RG/);
  assert.match(m, /0 0 0 RG/);
  assert.match(m, /0 0 0 rg/);
  const g = contentOf((await plotPdf(doc, plotOpts({ plotStyle: makeStyler(gray) }))).bytes);
  assert.match(g, /0\.298 0\.298 0\.298 RG/);
  // tablo varken mono bayrağı yok sayılır
  const v = contentOf((await plotPdf(doc, plotOpts({ mono: true, plotStyle: builtinTables()[2] }))).bytes);
  assert.match(v, /1 0 0 RG/);
});

test('PDF: kalınlık, sabit çizgi tipi, uç/birleşim ve dolgu deseni uygulanır', async () => {
  const doc = testDoc();
  const T = makeTable({ kind: 'ctb', name: 'x.ctb' });
  T.styles[0] = makeStyle({ name: 'Color_1', lineweight: 17, linetype: 1, endStyle: 0, joinStyle: 1 }); // kırmızı: 0,70 mm, kesikli, düz uç, kesik birleşim
  T.styles[4] = makeStyle({ name: 'Color_5', fill: 66, color: rgbToColor(0, 0, 0) }); // mavi: kafes dolgu, siyah
  const c = contentOf((await plotPdf(doc, plotOpts({ plotStyle: T }))).bytes);
  assert.match(c, /1\.984 w/, '0,70 mm = 1,984 pt');
  assert.match(c, /\[17\.008 8\.504\] 0 d/, 'Dashed: 6/3 mm');
  assert.match(c, /\n0 J/);
  assert.match(c, /\n2 j/);
  assert.match(c, /W\* n 0 0 0 RG/, 'dolgu deseni kırpılarak çizilir');
  assert.doesNotMatch(c, /0 0 1 rg/, 'düz mavi dolgu yerine desen');
});

test('PDF: EXT.plotStyleFor sağlayıcısı (plotStyle verilmezse)', async () => {
  const { registry } = await import('../src/ext-api.js');
  const prev = registry.plotStyleFor;
  try {
    registry.plotStyleFor = () => builtinTables()[0];
    const o = plotOpts(); delete o.plotStyle;
    const c = contentOf((await plotPdf(testDoc(), o)).bytes);
    assert.doesNotMatch(c, /1 0 0 RG/);
    registry.plotStyleFor = () => { throw new Error('bozuk'); };
    const c2 = contentOf((await plotPdf(testDoc(), o)).bytes);
    assert.match(c2, /1 0 0 RG/, 'sağlayıcı hatası tabloyu kapatır');
  } finally { registry.plotStyleFor = prev; }
});

// ---------------------------------------------------------------- eklenti: depo, çizim ayarı, sağlayıcı
test('eklenti: kullanıcı tablosu deposu, .vcad kancası (gömme) ve PDF sağlayıcısı', async () => {
  const mem = new Map();
  globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  try {
    const { registry } = await import('../src/ext-api.js');
    const X = await import('../src/ext/plotstyles.js');
    X._resetPlotStyleStore();
    assert.equal(registry.plotStyleFor, X.plotStyleFor);
    assert.ok(X.findTable('MONOCHROME.CTB'), 'ad büyük/küçük harf duyarsız');
    // yerleşik adla kaydedilen tablo yeniden adlandırılır
    const u = X.putUserTable(makeTable({ kind: 'ctb', name: 'monochrome.ctb' }));
    assert.equal(u.name, 'monochrome-1.ctb');
    assert.ok(JSON.parse(mem.get('voltcad.plotstyles.v1')).some((x) => x.name === 'monochrome-1.ctb'));
    // içe aktarma (akış API'si)
    const imported = await X.importTableBytes('ofis.stb', await writePlotStyleFile(makeTable({ kind: 'stb', name: 'x', styles: [{ name: 'Normal' }, { name: 'Kalem2', lineweight: 8 }] })));
    assert.equal(imported.name, 'ofis.stb');
    // çizim ayarı + kanca
    const doc = testDoc();
    X.setActiveTable(doc, 'ofis.stb');
    X.setLayerStyle(doc, 'KIRMIZI', 'Kalem2');
    const hook = registry.nativeHooks.find((hk) => hk.key === 'plotstyle');
    const saved = JSON.parse(JSON.stringify(hook.save(doc)));
    assert.equal(saved.table, 'ofis.stb');
    assert.equal(saved.layers.KIRMIZI, 'Kalem2');
    assert.equal(saved.embedded.name, 'ofis.stb', 'kullanıcı tablosu çizime gömülür');
    const S = X.plotStyleFor(doc, {});
    assert.equal(S.lineweight(S.resolve({ layer: 'KIRMIZI' })), 0.25);
    // başka makine: depo boş, tablo gömülü veriden gelir
    mem.clear(); X._resetPlotStyleStore();
    const doc2 = testDoc();
    hook.load(doc2, saved);
    assert.equal(X.plotStyleSettings(doc2).table, 'ofis.stb');
    assert.ok(X.findTable('ofis.stb'));
    const c = contentOf((await plotPdf(doc2, (() => { const o = plotOpts(); delete o.plotStyle; return o; })())).bytes);
    assert.match(c, /0\.709 w/, 'KIRMIZI katmanı Kalem2: 0,25 mm');
    // yerleşik tablo gömülmez; kapatınca ayar kalkar
    X.setActiveTable(doc2, 'grayscale.ctb');
    X.setLayerStyle(doc2, 'KIRMIZI', 'Normal');
    assert.equal(hook.save(doc2).embedded, undefined);
    X.setActiveTable(doc2, null);
    assert.equal(hook.save(doc2), undefined);
    assert.equal(X.plotStyleFor(doc2, {}), null);
    // bozuk kanca verisi
    hook.load(doc2, { table: 5, layers: { __proto__: { a: 1 }, A: 3 }, embedded: 'x' });
    assert.equal(X.plotStyleSettings(doc2).table, null);
    // pafta: model belgesinin ayarı geçerli
    const paper = new CadDocument();
    const model = testDoc(); X.setActiveTable(model, 'monochrome.ctb');
    assert.equal(X.plotStyleFor(paper, { layout: { modelDoc: model } }).table.name, 'monochrome.ctb');
    assert.equal(X.deleteUserTable('ofis.stb'), false, 'çizimden gelen tablo kullanıcı deposunda değil');
  } finally { delete globalThis.localStorage; }
});

test('eklenti: komut ve inceleme modu sınıfı', async () => {
  const { registry } = await import('../src/ext-api.js');
  await import('../src/ext/plotstyles.js');
  const { REVIEW_DENY } = await import('../src/review/mode.js');
  assert.equal(registry.commands.STYLESMANAGER, 'plotStylesManager');
  assert.equal(typeof registry.actions.plotStylesManager, 'function');
  assert.ok(REVIEW_DENY.includes('plotStylesManager'));
});

test('data/plotstyles: dağıtılan dosyalar yerleşik tablolarla aynı ve okunabilir', async () => {
  const fs = await import('node:fs');
  for (const B of builtinTables()) {
    const file = new URL(`../data/plotstyles/${B.name}`, import.meta.url);
    const bytes = new Uint8Array(fs.readFileSync(file));
    const exp = writePlotStyleFileSync(B, { deflate: (b) => new Uint8Array(zlib.deflateSync(b, { level: 9 })) });
    assert.deepEqual(bytes, exp, `${B.name} güncel değil: node tools/build-plotstyles.mjs`);
    const T = await readPlotStyleFile(bytes, { name: B.name });
    assert.deepEqual(strip(T), strip(B));
  }
});

// ---------------------------------------------------------------- inceleme düzeltmeleri
async function withStore(fn) {
  const mem = new Map();
  globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  const { registry } = await import('../src/ext-api.js');
  const X = await import('../src/ext/plotstyles.js');
  X._resetPlotStyleStore();
  try { await fn(X, registry.nativeHooks.find((hk) => hk.key === 'plotstyle')); } finally { X._resetPlotStyleStore(); delete globalThis.localStorage; }
}
const penTable = (name, lineweight) => { const T = makeTable({ kind: 'ctb', name }); T.styles[0] = makeStyle({ name: 'Color_1', lineweight }); return T; };
const redPen = (X, doc) => { const S = X.plotStyleFor(doc, {}); return S.lineweight(S.resolve({ hex: '#ff0000' })); };

test('0xC3FFFFFF (-1006632961) de nesne rengidir: dosyadan okuma, renk, gradyan', async () => {
  assert.equal(OBJ_COLOR2, 0xc3ffffff | 0);
  assert.ok(isObjColor(-1) && isObjColor(OBJ_COLOR2) && isObjColor(0xc3ffffff) && isObjColor(undefined));
  assert.ok(!isObjColor(rgbToColor(255, 255, 255)) && !isObjColor(0xc3000001 | 0));
  assert.equal(colorToHex(OBJ_COLOR2), null);
  const text = sampleCtbText().replace('  color=-1\r\n', '  color=-1006632961\r\n  mode_color=-1006632961\r\n');
  assert.match(text, /color=-1006632961/);
  const T = readPlotStyleFileSync(packSync('ctb', text), { name: 'a.ctb', ...syncOpts });
  assert.equal(T.styles[1].color, OBJ.COLOR);
  assert.equal(styledColor({ ...T.styles[1], colorPolicy: 1 }, '#ffff00'), '#ffff00');
  // normalize edilmemiş kayıtla da (pdf.js gradyan denetimi dahil) nesne rengi ve gölgeleme korunur
  const raw = makeTable({ kind: 'ctb', name: 'r.ctb' });
  for (const s of raw.styles) s.color = OBJ_COLOR2;
  const doc = testDoc();
  const fill = [...doc.items.values()].flatMap((it) => it.prims).find((p) => p.t === 'fill');
  fill.gradient = { name: 'LINEAR', angle: 0, shift: 0, c1: [255, 0, 0], c2: [0, 0, 255] };
  const c = contentOf((await plotPdf(doc, plotOpts({ plotStyle: raw }))).bytes);
  assert.match(c, /1 0 0 RG/, 'kırmızı çizgi beyaz basılmaz');
  assert.match(c, /\/Sh0 sh/, 'gradyan düz dolguya düşmez');
});

test('CTB: ikiz ACI indeksleri (10, 50, … 255) kendi stilini alır', async () => {
  assert.deepEqual([...ACI_TWIN], ACI.map((_, i) => i).filter((i) => i >= 1 && i <= 255 && nearestAci(ACI[i]) !== i));
  const T = penTable('p.ctb', 6); // 1 → 0,18
  T.styles[9] = makeStyle({ name: 'Color_10', lineweight: 13 }); // 10 → 0,50
  const S = makeStyler(T);
  assert.equal(S.lineweight(S.resolve({ hex: '#ff0000' })), 0.18);
  assert.equal(S.lineweight(S.resolve({ hex: '#ff0000', aci: 10 })), 0.5);
  assert.equal(S.resolve({ hex: '#ff0000', aci: 5 }).name, 'Color_1', 'renkle çelişen ipucu yok sayılır');
  const pen = makeStyler(builtinTables().find((b) => b.name === 'voltcad-kalem.ctb'));
  assert.equal(pen.resolve({ hex: '#ffffff', aci: 255 }).screen, 15);
  // PDF: nesne rengi 10 ve dosyadan gelen katman rengi 10
  const line = (y, extra) => ({ type: 'LINE', layer: '0', startPoint: { x: 0, y, z: 0 }, endPoint: { x: 100, y, z: 0 }, ...extra });
  const d1 = new CadDocument(); d1.addLayer('0', '#ffffff'); d1.addEntities('t', [line(5, { colorIndex: 10 })]);
  assert.match(contentOf((await plotPdf(d1, plotOpts({ plotStyle: T }))).bytes), /1\.417 w/, '0,50 mm');
  const d2 = new CadDocument();
  d2.load({ layers: [{ name: 'K10', colorIndex: 10 }, { name: 'K1', colorIndex: 1 }], entities: [line(5, { layer: 'K10', colorIndex: 256 })] }, 'x');
  assert.equal(d2.layers.get('K10').aci, 10);
  assert.ok(!('aci' in d2.layers.get('K1')), 'tekil indekslerde alan yazılmaz');
  assert.match(contentOf((await plotPdf(d2, plotOpts({ plotStyle: T }))).bytes), /1\.417 w/);
});

test('PDF: tablo etkinken nesne kalınlığı useLw kapalı olsa da çizdirilir', async () => {
  const doc = testDoc(); doc.layers.get('KIRMIZI').lw = 100;
  const V = builtinTables().find((b) => b.name === 'voltcad.ctb');
  assert.match(contentOf((await plotPdf(doc, plotOpts({ plotStyle: V }))).bytes), /2\.835 w/, '1,00 mm');
  assert.doesNotMatch(contentOf((await plotPdf(doc, plotOpts())).bytes), /2\.835 w/, 'tablo yokken eski davranış');
});

test('gömülü tablo: aynı adlı farklı tablolar karışmaz (iki çizim, kullanıcı tablosu, sonradan içe aktarma)', async () => {
  await withStore(async (X, hook) => {
    const data = (lw) => JSON.parse(JSON.stringify({ v: 1, table: 'ofis.ctb', layers: {}, embedded: penTable('ofis.ctb', lw) }));
    const A = testDoc(), B = testDoc(), A2 = testDoc();
    hook.load(A, data(6)); hook.load(B, data(13));
    assert.deepEqual([redPen(X, A), redPen(X, B)], [0.18, 0.5]);
    assert.equal(X.plotStyleSettings(B).table, 'ofis-1.ctb');
    assert.equal(hook.save(B).embedded.name, 'ofis-1.ctb');
    hook.load(A2, data(13)); // aynı içerik ikinci kez eklenmez
    assert.equal(X.plotStyleSettings(A2).table, 'ofis-1.ctb');
    // sonradan içe aktarılan aynı adlı kullanıcı tablosu açık çizimin tablosunu gölgelemez
    assert.equal(X.putUserTable(penTable('ofis.ctb', 17)).name, 'ofis-2.ctb');
    assert.equal(redPen(X, A), 0.18);
  });
  await withStore(async (X, hook) => {
    X.putUserTable(penTable('ofis.ctb', 17)); // yerel tablo 0,70
    const data = (lw) => JSON.parse(JSON.stringify({ v: 1, table: 'ofis.ctb', layers: {}, embedded: penTable('ofis.ctb', lw) }));
    const A = testDoc(), S = testDoc();
    hook.load(A, data(6));
    assert.equal(redPen(X, A), 0.18, 'yerel tablo kazanmaz');
    hook.load(S, data(17)); // yerel tabloyla aynı içerik
    assert.equal(X.plotStyleSettings(S).table, 'ofis.ctb');
    X.putUserTable(penTable('ofis.ctb', 8)); // yerel tablo düzenlendi (0,25)
    const S2 = testDoc(); hook.load(S2, data(17));
    assert.equal(redPen(X, S2), 0.7, 'gölgelenmiş eski kopyanın adına bağlanmaz');
    X.deleteUserTable('ofis.ctb');
    assert.equal(redPen(X, S), 0.7, 'yerel tablo silinince gömülü kopya sürer');
  });
});

test('düzenleme: yerleşik etkin tablo kopyaya geçer; başka tablonun üzerine onaysız yazılmaz', async () => {
  await withStore(async (X) => {
    const doc = testDoc();
    X.setActiveTable(doc, 'monochrome.ctb');
    const S = await X.saveEditedTable(doc, X.findTable('monochrome.ctb'), penTable('monochrome-1.ctb', 13));
    assert.equal(S.name, 'monochrome-1.ctb');
    assert.equal(X.plotStyleSettings(doc).table, 'monochrome-1.ctb');
    assert.equal(redPen(X, doc), 0.5);
    X.setActiveTable(doc, 'grayscale.ctb');
    await X.saveEditedTable(doc, S, penTable('monochrome-1.ctb', 6));
    assert.equal(X.plotStyleSettings(doc).table, 'grayscale.ctb', 'etkin olmayan tablo düzenlenince çizim değişmez');
    // yeniden adlandırma çakışması
    const a = X.putUserTable(penTable('a.ctb', 6)); X.putUserTable(penTable('b.ctb', 17));
    const asked = [];
    assert.equal(await X.saveEditedTable(doc, a, penTable('b.ctb', 8), (n) => { asked.push(n); return false; }), null);
    assert.deepEqual(asked, ['b.ctb']);
    assert.ok(X.findTable('a.ctb'));
    assert.equal(X.findTable('b.ctb').styles[0].lineweight, 17);
    await X.saveEditedTable(doc, a, penTable('b.ctb', 8), async () => true);
    assert.equal(X.findTable('a.ctb'), null);
    assert.equal(X.findTable('b.ctb').styles[0].lineweight, 8);
  });
});
