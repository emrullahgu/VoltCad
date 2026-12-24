// r6 bozuk-dosya: kesik / kaymış DXF onarımı (src/dxf/repair.js) — önceden uyarısız eksik açılıyordu
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { repairDxf, repairDxfText, binaryDxfToText, isBinaryDxf } from '../src/dxf/repair.js';
import { parseDrawing } from '../src/parsecore.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDxf } from '../src/dxfwriter.js';
import { CadDocument } from '../src/document.js';
import { fuzzLibreDwg } from './fuzz/targets.mjs';

const enc = (s) => new Uint8Array(Buffer.from(s, 'latin1')), dec = (u) => Buffer.from(u).toString('latin1');
const { lib, consts } = await fuzzLibreDwg();
const open = (u8) => { const { log, warn, error } = console; console.log = console.warn = console.error = () => {}; try { return parseDrawing(lib, consts, 'x.dxf', u8.slice().buffer); } finally { Object.assign(console, { log, warn, error }); } };
const line = (x, layer = '0') => ({ type: 'LINE', layer, startPoint: { x, y: 0, z: 0 }, endPoint: { x: x + 1, y: 2.5, z: 0 } });
const doc = new CadDocument();
doc.addEntities('ç', Array.from({ length: 40 }, (_, i) => line(i)));
const FULL = writeDxf2004(doc), N = 40;

test('sağlam DXF (örnekler ve kendi yazdıklarımız): baytlar aynen, uyarı yok', () => {
  const all = [FULL, writeDxf(doc)].map((s) => new TextEncoder().encode(s));
  for (const n of ['example_2000.dxf', 'layout_test.dxf', 'test3d.dxf']) all.push(new Uint8Array(fs.readFileSync(new URL('../samples/' + n, import.meta.url))));
  for (const b of all) {
    const r = repairDxf(b);
    assert.equal(r.status, 'clean'); assert.equal(r.bytes, b);
    const d = open(b);
    assert.equal(d.damage, undefined); assert.ok(d.entities.length >= 10);
  }
});

test('kesik DXF: tamamlanmış nesnelerin hepsi açılır, yarım son nesne atılır, bildirilir', () => {
  const lines = [...FULL.matchAll(/\n\s*0\r?\nLINE\r?\n/g)].map((m) => m.index);
  assert.equal(lines.length, N);
  const d = open(enc(FULL.slice(0, lines[25] + 60)));
  assert.equal(d.entities.length, 25);
  assert.equal(d.damage.truncated, true); assert.equal(d.damage.dropped, 1);
});

test('silinen / eklenen / çöp satır: yalnız o nesne kaybolur', () => {
  const L = FULL.split('\n'), i = L.findIndex((x, k) => /^LINE/.test(x) && k > L.length / 2) + 9;
  for (const f of [(a) => a.splice(i, 1), (a) => a.splice(i, 0, 'çöp\x01'), (a) => { a[i - 1] = '\x00\x00\xff'; a[i] = '\xfe'; }]) {
    const a = L.slice(); f(a);
    const d = open(enc(a.join('\n')));
    assert.equal(d.entities.length, N - 1); assert.equal(d.damage.dropped, 1); assert.equal(d.damage.truncated, false);
  }
});

test('okunamayan sayı: 0 yazılır, nesne sayılıp bildirilir, sonrası okunur', () => {
  const at = FULL.lastIndexOf('\n 21') > 0 ? FULL.lastIndexOf('\n 21') : FULL.lastIndexOf('\n21');
  const e1 = FULL.indexOf('\n', at + 1), e2 = FULL.indexOf('\n', e1 + 1);
  const d = open(enc(FULL.slice(0, e1 + 1) + '1.2#.5' + FULL.slice(e2)));
  assert.equal(d.entities.length, N); assert.equal(d.damage.badNumbers, 1);
});

test('blok ve bölüm kapanışı bozuk bölgede kaldıysa sonraki içerik bloğa gömülmez', () => {
  const s = ['0', 'SECTION', '2', 'BLOCKS', '0', 'BLOCK', '2', 'B', '0', 'LINE', '8', '0', '0', 'SECTION', '2', 'ENTITIES', '0', 'LINE', '8', '0', '10', '1.0', '0', 'ENDSEC', '0', 'EOF', ''].join('\n');
  // sağlam sayı/ad düzeni ama ENDBLK / ENDSEC yok
  const out = dec(repairDxfText(enc(s)).bytes);
  assert.match(out, /ENDBLK\s+0\s+ENDSEC\s+0\s+SECTION/);
});

test('yalnız CR/LF, BOM, sonda boş satır ve EOF sonrası veri olağan sayılır', () => {
  for (const s of [FULL.replace(/\r\n/g, '\n'), '\uFEFF' + FULL, FULL + '\r\n\r\n \x1a']) assert.equal(repairDxf(new TextEncoder().encode(s)).status, 'clean');
});

test('ikili DXF: metne çevrilip okunur; kesik olanda okunabilen kısım + bildirim', () => {
  const T = dec(enc(FULL)).split(/\r?\n/), parts = [enc('AutoCAD Binary DXF\r\n\x1a\0')];
  for (let i = 0; i + 1 < T.length; i += 2) {
    const c = +T[i], v = T[i + 1], b = Buffer.alloc(2); b.writeUInt16LE(c); parts.push(b);
    const real = (c >= 10 && c < 60) || (c >= 110 && c < 150) || (c >= 210 && c < 240) || (c >= 1010 && c < 1060) || (c >= 460 && c < 470);
    const w = (c >= 60 && c < 80) || (c >= 170 && c < 180) || (c >= 270 && c < 290) || (c >= 370 && c < 390) || (c >= 400 && c < 410) || (c >= 1060 && c < 1071);
    const l = (c >= 90 && c < 100) || (c >= 420 && c < 430) || (c >= 440 && c < 460) || c === 1071;
    if (real) { const x = Buffer.alloc(8); x.writeDoubleLE(+v); parts.push(x); } else if (w) { const x = Buffer.alloc(2); x.writeInt16LE(+v); parts.push(x); } else if (l) { const x = Buffer.alloc(4); x.writeInt32LE(+v); parts.push(x); } else if (c >= 290 && c < 300) parts.push(Buffer.from([+v])); else if ((c >= 310 && c < 320) || c === 1004) { const x = Buffer.from(v.trim(), 'hex'); parts.push(Buffer.from([x.length]), x); } else parts.push(Buffer.from(v, 'latin1'), Buffer.from([0]));
  }
  const bin = new Uint8Array(Buffer.concat(parts));
  assert.equal(isBinaryDxf(bin), true);
  assert.match(dec(binaryDxfToText(bin)).slice(-20), /EOF/);
  const d = open(bin);
  assert.equal(d.entities.length, N); assert.equal(d.damage, undefined);
  const e = d.entities[7]; assert.deepEqual([e.startPoint.x, e.endPoint.y], [7, 2.5]);
  const cut = open(bin.slice(0, bin.length * 0.9 | 0));
  assert.equal(cut.damage.truncated, true); assert.ok(cut.entities.length <= N);
});

test('tek karakteri bozuk kayıt / tutamaç / blok adı / kod sayfası: okuyucu sessizce atlasa da çizim eksik diye bildirilir', () => {
  const S = fs.readFileSync(new URL('../samples/test3d.dxf', import.meta.url), 'latin1');
  assert.equal(open(enc(S)).damage, undefined);
  const flip = (find, to, from = 0) => { const i = S.indexOf(find, from); assert.ok(i > 0, find); return S.slice(0, i) + to + S.slice(i + find.length); };
  const ents = S.indexOf('ENTITIES');
  for (const [what, s] of [
    ['alt sınıf adı', flip('AcDbFace', 'AcDbFAce', ents)], ['varlık adı', flip('\nLINE\n', '\nLIN3\n', ents)], ['tutamaç', flip('\n330\n', '\n330\n#', ents)],
    ['bölüm adı', flip('ENTITIES', 'ENT1TIES')], ['blok adı', flip('AcDbBlockBegin\n  2\n*M', 'AcDbBlockBegin\n  2\nPM')], ['kod sayfası', flip('ANSI_1252', 'ANSI(1252')], ['kod sayfası değişkeni', flip('$DWGCODEPAGE', '$DWGCODEPAGO')], ['blok kaydı', flip('AcDbBlockTableRecord', 'AcDbBlNckTableRecord')],
  ]) {
    let d; try { d = open(enc(s)); } catch (e) { assert.match(e.message, /okunamadı/, what); continue; } // hiç açılmıyorsa hata iletisi verilir
    assert.ok(d.damage?.critical || d.damage?.dropped, what + ': ' + JSON.stringify(d.damage));
  }
});

test('CLASSES kaydı olmayan eklenti nesnesi hasar sayılmaz', () => {
  const at = FULL.indexOf('ENDSEC', FULL.indexOf('ENTITIES')), i = FULL.lastIndexOf('0', at);
  const s = FULL.slice(0, i) + '0\r\nACME_WIDGET\r\n  5\r\nFFFF0\r\n100\r\nAcDbEntity\r\n  8\r\n0\r\n' + '  ' + FULL.slice(i);
  assert.equal(repairDxf(new TextEncoder().encode(s)).odd, 0);
});

test('satır düzeni bozulmayan kayıp: birleşen iki nesne, eksik koordinat, boş sektör, kaybolan stil bildirilir', () => {
  const S = fs.readFileSync(new URL('../samples/layout_test.dxf', import.meta.url), 'latin1'), at = S.indexOf('\n  2\nENTITIES\n');
  assert.equal(repairDxf(enc(S)).odd, 0);
  const cut = (from, to) => { const i = S.indexOf(from, at) + from.length, j = S.indexOf(to, i); assert.ok(i > at && j > i, from); return S.slice(0, i) + S.slice(j); };
  const cases = {
    'daire ile yazı birleşti': cut('AcDbCircle\n', '100\nAcDbText\n'), 'yarıçap yok': cut('AcDbCircle\n 10\n2500.0\n 20\n3000.0\n 30\n0.0\n', '  0\n'),
    'sıfır dolu sektör': S.slice(0, at + 40) + '\0'.repeat(512) + S.slice(at + 552), 'renk okunamıyor': S.slice(0, at) + S.slice(at).replace(' 62\n2\n', ' 62\nx\n'),
    'STYLE kaydı bozuk': S.replace('0\nSTYLE\n', '0\nSTYLF\n'),
  };
  for (const [what, s] of Object.entries(cases)) {
    assert.notEqual(s, S, what);
    const d = open(enc(s)); assert.ok(d.damage, what);
  }
});

test('LibreDWG okuyucusunu sonsuz döngüye sokan görsel stil kaydı ayıklanır', () => {
  const S = fs.readFileSync(new URL('../samples/layout_test.dxf', import.meta.url), 'latin1'), i = S.indexOf('\nVISUALSTYLE\n'), k = S.indexOf(' 70\n58\n', i) + 7;
  assert.ok(i > 0 && k > i && S.startsWith(' 90\n2\n', k));
  const r = repairDxf(enc(S.slice(0, k) + S.slice(k + 6))); // 70'ten sonraki 90 silinmiş
  assert.equal(r.status, 'repaired'); assert.equal(r.dropped, 1);
  assert.equal(dec(r.bytes).split('VISUALSTYLE').length, S.split('VISUALSTYLE').length - 1);
  assert.equal(open(r.bytes).entities.length, 10);
});

test('bozuk sayı biçimi, taşma ve erken EOF eksik çizim olarak bildirilir', () => {
  for (const value of ['1.2.3', '4e+', '1e9999', '2-3']) {
    const r = repairDxf(enc('0\nSECTION\n2\nENTITIES\n0\nPOINT\n10\n' + value + '\n20\n1\n0\nENDSEC\n0\nEOF\n'));
    assert.equal(r.badNumbers, 1, value);
    assert.match(dec(r.bytes), /10\n0\.0\n/);
  }
  assert.ok(open(enc(FULL + FULL)).damage?.critical);
});
