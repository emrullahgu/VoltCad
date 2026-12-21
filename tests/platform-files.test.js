// Çoklu platform (arayüz): macOS NFD dosya adları, iki ayraçlı yol bölme, büyük/küçük harf duyarsız uzantı, her işletim
// sisteminde geçerli kayıt adı, satır sonu (\r\n, \n, tek \r) toleranslı ayrıştırıcılar ve DXF tek-CR onarımı.
// Dosya sistemi kullanılmaz (geçici klasör / dış araç yok); her şey bellekte.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { nfc, baseName, dirName, extOf, hasExt, stemOf, nameKey, sameName, safeFileName, normalizeEol, splitLines, stripBom, fixLoneCr } from '../src/filename.js';
import { setPlatform } from '../src/platform.js';
import { samePath, baseName as coBaseName } from '../src/checkout.js';
import { samePath as xrefSamePath } from '../src/xref.js';
import { parseScript } from '../src/cmdengine.js';
import { read as lispRead, LFile } from '../src/lisp.js';
import { importPoints } from '../src/pdfimport.js';
import { parseCsv } from '../src/prices.js';
import { parseTsv } from '../src/ui/grid.js';
import { readDxfText } from '../src/dxfpass.js';
import { writeDxf } from '../src/dxfwriter.js';
import { CadDocument } from '../src/document.js';

afterEach(() => setPlatform(null));

// "Şalter Çizimi Ğ.dxf" macOS dosya seçicisinden ayrışık (NFD) gelir
const NFC_NAME = 'Şalter Çizimi Ğİöü.dxf';
const NFD_NAME = NFC_NAME.normalize('NFD');

test('NFD → NFC: görüntü, karşılaştırma ve uzantı denetimi', () => {
  assert.notEqual(NFD_NAME, NFC_NAME);
  assert.ok(NFD_NAME.length > NFC_NAME.length);
  assert.equal(nfc(NFD_NAME), NFC_NAME);
  assert.equal(baseName('/Users/emre/Masaüstü/'.normalize('NFD') + NFD_NAME), NFC_NAME);
  assert.ok(sameName(NFD_NAME, NFC_NAME));
  assert.ok(sameName('PANO.DXF', 'pano.dxf'));
  assert.equal(nameKey(NFD_NAME), nameKey(NFC_NAME));
  assert.equal(extOf(NFD_NAME), 'dxf');
  assert.equal(stemOf(NFD_NAME), 'Şalter Çizimi Ğİöü');
  assert.equal(nfc(null), '');
});

test('baseName / dirName: hem / hem \\ ayraçları; sondaki ayraç', () => {
  assert.equal(baseName('C:\\Projeler\\Konut\\pano.dxf'), 'pano.dxf');
  assert.equal(baseName('/home/emre/projeler/pano.dxf'), 'pano.dxf');
  assert.equal(baseName('C:/Projeler/karışık\\yol/pano.dwg'), 'pano.dwg');
  assert.equal(baseName('\\\\sunucu\\paylasim\\a.vcad'), 'a.vcad');
  assert.equal(baseName('/home/emre/klasor/'), 'klasor');
  assert.equal(baseName('yalniz-ad.dxf'), 'yalniz-ad.dxf');
  assert.equal(baseName(''), '');
  assert.equal(dirName('/home/emre/pano.dxf'), '/home/emre');
  assert.equal(dirName('C:\\a\\b.dxf'), 'C:\\a');
  assert.equal(dirName('b.dxf'), '');
  // checkout.js baseName da aynı (NFC)
  assert.equal(coBaseName('/Users/x/'.normalize('NFD') + NFD_NAME), NFC_NAME);
  assert.equal(coBaseName('C:\\x\\y\\pano.dxf'), 'pano.dxf');
});

test('extOf / hasExt / stemOf: büyük/küçük harf duyarsız', () => {
  assert.equal(extOf('PANO.DXF'), 'dxf');
  assert.equal(extOf('Pano.Rev.Dwg'), 'dwg');
  assert.equal(extOf('C:\\a.b\\dosya'), ''); // klasördeki nokta uzantı değil
  assert.equal(extOf('/home/u/.bashrc'), ''); // gizli dosya
  assert.equal(extOf('ad.'), '');
  assert.ok(hasExt('A.DWG', 'dwg', 'dxf'));
  assert.ok(hasExt('a.Dxf', ['.DXF']));
  assert.ok(!hasExt('a.dxf.bak', 'dxf'));
  assert.equal(stemOf('C:\\a\\Pano.Rev.dxf'), 'Pano.Rev');
  assert.equal(stemOf('Pano.png', ['dxf']), 'Pano.png');
  assert.equal(stemOf('README'), 'README');
});

test('safeFileName: Windows, macOS ve Linux için geçerli kayıt adı', () => {
  assert.equal(safeFileName('Pano: A/B <1>?.dxf'), 'Pano_ A_B _1__.dxf');
  assert.equal(safeFileName('rapor.pdf. '), 'rapor.pdf');
  assert.equal(safeFileName('CON'), '_CON');
  assert.equal(safeFileName('nul.txt'), '_nul.txt');
  assert.equal(safeFileName(''), 'cizim');
  assert.equal(safeFileName('...', 'x'), 'x');
  assert.equal(safeFileName(NFD_NAME), NFC_NAME);
  assert.equal(safeFileName('a\u0007b\n.csv'), 'a_b_.csv');
  const long = safeFileName('ç'.repeat(300) + '.xlsx');
  assert.ok(long.length <= 200 && long.endsWith('.xlsx'));
});

test('samePath (checkout): ayraç + NFC; Windows yolu her platformda harf duyarsız, Linux yolu duyarlı', () => {
  for (const p of ['win', 'mac', 'linux']) {
    setPlatform(p);
    assert.ok(samePath('C:\\Proje\\A.DXF', 'c:/proje/a.dxf'), p);
    assert.ok(samePath('/Users/e/' + NFD_NAME, '/Users/e/' + NFC_NAME), p);
    assert.ok(samePath('/home/e/a.dxf', '/home/e/a.dxf/'), p);
  }
  setPlatform('linux'); assert.ok(!samePath('/home/e/A.dxf', '/home/e/a.dxf'));
  setPlatform('mac'); assert.ok(samePath('/Users/e/A.dxf', '/Users/e/a.dxf'));
  assert.ok(xrefSamePath('/Users/e/' + NFD_NAME, '/Users/e/' + NFC_NAME));
  assert.ok(xrefSamePath('C:\\X\\' + NFD_NAME.toUpperCase(), 'c:/x/' + NFC_NAME.toUpperCase().toLowerCase()));
});

test('normalizeEol / splitLines / stripBom: \\r\\n, \\n ve tek \\r', () => {
  assert.equal(normalizeEol('a\r\nb\rc\nd'), 'a\nb\nc\nd');
  assert.deepEqual(splitLines('a\r\nb\rc\nd'), ['a', 'b', 'c', 'd']);
  assert.deepEqual(splitLines('a\r\n\r\nb'), ['a', '', 'b']);
  assert.equal(stripBom('\ufeffX'), 'X');
  assert.equal(stripBom('X'), 'X');
});

const EOLS = { crlf: '\r\n', lf: '\n', cr: '\r' };

test('SCR betiği: üç satır sonu biçimi aynı belirteçleri verir', () => {
  const src = ['LINE', '0,0', '100,0', '', '; açıklama', 'CIRCLE 50,50 10', '(setq a 1)'];
  const ref = parseScript(src.join('\n'));
  assert.ok(ref.includes('LINE') && ref.includes('CIRCLE') && ref.some((t) => t?.lisp === '(setq a 1)'));
  for (const [k, eol] of Object.entries(EOLS)) assert.deepEqual(parseScript(src.join(eol)), ref, k);
});

test('LSP okuyucu: tek \\r satır sonunda ; açıklaması sonraki satırı yutmaz', () => {
  const src = ['; VoltCAD örnek', '(defun c:a () (princ "x"))', '; son'];
  const ref = lispRead(src.join('\n'));
  for (const [k, eol] of Object.entries(EOLS)) assert.deepEqual(lispRead(src.join(eol)), ref, k);
  assert.ok(ref.length > 0);
  // LISP dosya okuma (open/read-line): satırlar
  for (const eol of Object.values(EOLS)) assert.deepEqual(new LFile('a.txt', 'r', ['x', 'y', 'z'].join(eol)).lines, ['x', 'y', 'z']);
});

test('CSV/TXT koordinat içe aktarma: üç satır sonu biçimi', () => {
  const rows = ['No;X;Y;Z', '1;10,5;20;0', '2;30;40;1,5', '3;50;60;0'];
  for (const [k, eol] of Object.entries(EOLS)) assert.equal(importPoints(rows.join(eol)).count, 3, k);
});

test('Fiyat CSV (RFC 4180): tek \\r satırları birleştirmez; "sep=" satırı her biçimde atlanır', () => {
  const rows = ['sep=;', 'Kod;Ad;Fiyat', 'K1;"Kablo; NYY";12,5', 'K2;Sigorta;3'];
  const ref = parseCsv(rows.join('\n'));
  assert.equal(ref.length, 3);
  assert.deepEqual(ref[1], ['K1', 'Kablo; NYY', '12,5']);
  for (const [k, eol] of Object.entries(EOLS)) assert.deepEqual(parseCsv(rows.join(eol)), ref, k);
});

test('Excel TSV yapıştırma (macOS Excel panosu tek \\r kullanabilir)', () => {
  const ref = parseTsv('a\tb\nc\td');
  for (const [k, eol] of Object.entries(EOLS)) assert.deepEqual(parseTsv(`a\tb${eol}c\td`), ref, k);
});

const DXF_LINES = ['  0', 'SECTION', '  2', 'HEADER', '  9', '$ACADVER', '  1', 'AC1009', '  9', '$DWGCODEPAGE', '  3', 'ANSI_1254', '  0', 'ENDSEC', '  0', 'EOF'];
const bytes = (s) => new Uint8Array([...s].map((c) => c.charCodeAt(0)));

test('fixLoneCr: tek CR → LF; \\r\\n ve \\n aynen (aynı nesne); ikili DXF dokunulmaz', () => {
  const crlf = bytes(DXF_LINES.join('\r\n'));
  assert.equal(fixLoneCr(crlf), crlf);
  const lf = bytes(DXF_LINES.join('\n'));
  assert.equal(fixLoneCr(lf), lf);
  const cr = bytes(DXF_LINES.join('\r'));
  const fixed = fixLoneCr(cr);
  assert.notEqual(fixed, cr);
  assert.deepEqual([...fixed], [...lf]);
  // ArrayBuffer girdi → ArrayBuffer çıktı (işçiye aktarılabilir)
  const ab = fixLoneCr(cr.buffer);
  assert.ok(ab instanceof ArrayBuffer);
  assert.deepEqual([...new Uint8Array(ab)], [...lf]);
  // karışık: yalnız tek CR'ler değişir
  assert.deepEqual([...fixLoneCr(bytes('a\r\nb\rc'))], [...bytes('a\r\nb\nc')]);
  const bin = bytes('AutoCAD Binary DXF\r\n\x1a\x00\r\x05');
  assert.equal(fixLoneCr(bin), bin);
  // UTF-8 çok baytlı karakterler bozulmaz
  const u8 = new TextEncoder().encode('ŞĞİ\rçöü');
  assert.equal(new TextDecoder().decode(fixLoneCr(u8)), 'ŞĞİ\nçöü');
});

test('DXF metin okuma: CRLF, LF ve (onarılmış) CR başlığı aynı sürüm/kod sayfasıyla çözülür', () => {
  for (const [k, eol] of Object.entries(EOLS)) {
    const txt = readDxfText(fixLoneCr(bytes(DXF_LINES.join(eol))));
    assert.ok(txt && txt.includes('AC1009'), k);
  }
});

test('DXF yazma: platformdan bağımsız CRLF; yazı içindeki satır sonları kaçışlanır', () => {
  for (const p of ['win', 'mac', 'linux']) {
    setPlatform(p);
    const doc = new CadDocument();
    doc.load({ header: { INSUNITS: 4 }, layers: [{ name: '0', colorIndex: 7 }], blocks: [], ltypes: [], styles: [], entities: [
      { type: 'TEXT', layer: '0', text: 'Satır1\r\nSatır2\rSon', startPoint: { x: 0, y: 0 }, textHeight: 2 },
      { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 10, y: 0, z: 0 } }] }, 'a.dxf');
    const out = writeDxf(doc);
    assert.equal(out.replace(/\r\n/g, '').includes('\n'), false, p + ': tek LF yok');
    assert.equal(out.replace(/\r\n/g, '').includes('\r'), false, p + ': tek CR yok');
    assert.ok(out.endsWith('EOF\r\n'), p);
  }
});
