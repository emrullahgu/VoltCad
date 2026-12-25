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

// ---- bağımsız inceleme (r6): aşağıdaki durumlar LibreDWG'yi askıda bırakıyor ya da çizimi uyarısız eksik / boş açtırıyordu
const LAYOUT = fs.readFileSync(new URL('../samples/layout_test.dxf', import.meta.url), 'latin1');
const pairs = (...a) => enc([...a.flat(), '0', 'EOF', ''].join('\n'));
const SEC = (n, ...a) => ['0', 'SECTION', '2', n, ...a.flat(), '0', 'ENDSEC'];
const LINE1 = ['0', 'LINE', '8', 'Duvar', '10', '0', '20', '0', '11', '1', '21', '1'], CIRCLE1 = ['0', 'CIRCLE', '8', '0', '10', '0', '20', '0', '40', '2'];

test('görsel stil kaydının ortası silinmişse okuma askıda kalmaz', () => {
  const i = LAYOUT.indexOf('\n  2\nOverhangOff\n'), mid = LAYOUT.indexOf('16777215\n', i); assert.ok(i > 0 && mid > i);
  const d = open(enc(LAYOUT.slice(0, i + 9) + LAYOUT.slice(mid))); // tür ve sayım alanı yok, 176 dizisi duruyor
  assert.equal(d.entities.length, 10);
  assert.equal(open(enc(LAYOUT)).damage, undefined);
});

test('kayıtta önce bozuk sayı, sonra satır kayması: kayıt bütünüyle atılır, kalan satır düzeni kaymaz', () => {
  const i = LAYOUT.indexOf(' 45\n0.0\n 46\n', LAYOUT.indexOf('\nEZ_M_1_H25_CM\n')); assert.ok(i > 0);
  const r = repairDxf(enc(LAYOUT.slice(0, i) + ' 45\n0.0\x0b 46\n' + LAYOUT.slice(i + 12)));
  const L = dec(r.bytes).split(/\r?\n/);
  for (let k = 0; k + 1 < L.length; k += 2) assert.match(L[k], /^\s*-?\d+$/, 'satır ' + k);
  assert.equal(r.dropped, 1); assert.equal(dec(r.bytes).includes('EZ_M_1_H25_CM\n 70'), false);
  assert.equal(open(r.bytes).entities.length, 10);
});

test('$DWGCODEPAGE içermeyen R2007+ DXF boş ve bozuk adlarla açılmaz', () => {
  const s = LAYOUT.replace('  9\n$DWGCODEPAGE\n  3\nANSI_1252\n', ''); assert.notEqual(s, LAYOUT);
  const d = open(enc(s)), full = open(enc(LAYOUT));
  assert.equal(d.damage, undefined); assert.equal(d.entities.length, 10);
  assert.deepEqual(d.blocks.map((b) => b.name), full.blocks.map((b) => b.name));
  assert.equal(d.srcDxf?.text ?? s, s); // kaynak belgeye ek yazılmaz
});

test('yalnız ENTITIES içeren geçerli DXF (AutoCAD açar) eksiksiz açılır, hasar sayılmaz', () => {
  for (const [what, b] of Object.entries({
    'yalnız ENTITIES': pairs(SEC('ENTITIES', LINE1, CIRCLE1)), 'boş BLOCKS': pairs(SEC('HEADER', ['9', '$ACADVER', '1', 'AC1009']), SEC('BLOCKS'), SEC('ENTITIES', LINE1, CIRCLE1)),
    'R2000 başlığı': pairs(SEC('HEADER', ['9', '$ACADVER', '1', 'AC1015']), SEC('ENTITIES', LINE1, CIRCLE1)),
  })) { const d = open(b); assert.equal(d.entities.length, 2, what); assert.equal(d.damage, undefined, what); }
  const empty = open(pairs(SEC('HEADER'), SEC('TABLES'), SEC('BLOCKS'), SEC('ENTITIES'))); assert.equal(empty.entities.length, 0); assert.equal(empty.damage, undefined);
});

test('bölüm içindeki açıklama (999) sonraki nesneleri yutturmaz ve hasar sayılmaz', () => {
  const b = pairs(['999', 'baş'], SEC('ENTITIES', ['999', 'ara'], LINE1, ['999', '0'], CIRCLE1, ['999', 'son']));
  const d = open(b); assert.equal(d.entities.length, 2); assert.equal(d.damage, undefined);
  assert.equal(repairDxf(b).status, 'clean');
});

test('silinen baytlar iki kaydı ya da bölümü birleştirmişse bildirilir', () => {
  const E = LAYOUT.indexOf('\nBLOCKS\n'), cut = (from, to, at = 0) => { const i = LAYOUT.indexOf(from, at), j = LAYOUT.indexOf(to, i + from.length); assert.ok(i > 0 && j > i, from); return LAYOUT.slice(0, i) + LAYOUT.slice(j); };
  for (const [what, s] of [
    ['iki VIEWPORT', (() => { const i = LAYOUT.indexOf('  0\nVIEWPORT\n', E), v = '  0\nVIEWPORT\n'; return LAYOUT.slice(0, i) + LAYOUT.slice(i + v.length); })()],
    ['iki harfi silinmiş alt sınıf', LAYOUT.replace('AcDbViewport', 'AcDbewport')],
    ['başlık ile tablolar', cut('  9\n$DWFFRAME\n', '330\n0\n100\nAcDbSymbolTable\n')],
    ['katman tablosu', cut('  2\nLAYER\n', '  2\nSTYLE\n')],
    ['blok kaydının alt sınıfı', LAYOUT.replace('AcDbSymbolTableRecord\n100\nAcDbBlockTableRecord', 'AcDbTableRecord')],
    ['bloksuz tablo', dec(pairs(SEC('HEADER', ['9', '$ACADVER', '1', 'AC1015']), SEC('TABLES', ['0', 'TABLE', '2', 'LAYER', '70', '1', '0', 'LAYER', '2', '0', '70', '0', '62', '7', '6', 'CONTINUOUS', '0', 'ENDTAB']),
      SEC('BLOCKS', ...['*Model_Space', '*Paper_Space', 'K'].map((n) => ['0', 'BLOCK', '8', '0', '2', n, '70', '0', '10', '0', '20', '0', '3', n, '1', '', ...(n === 'K' ? CIRCLE1 : []), '0', 'ENDBLK', '8', '0'])), SEC('ENTITIES', LINE1)))],
  ]) { assert.ok(E > 0); assert.notEqual(s, LAYOUT, what); const d = open(enc(s)); assert.ok(d.damage, what); }
});

test('derecesi bozulmuş eğri bütün çizimi açılamaz yapmaz: yalnız o nesne atlanır ve bildirilir', () => {
  const S = fs.readFileSync(new URL('../samples/example_2000.dxf', import.meta.url), 'latin1'), i = S.indexOf('AcDbSpline', S.indexOf('ENTITIES'));
  const d = open(enc(S.slice(0, i) + S.slice(i).replace(/(\r\n 71\r\n) *3\r\n/, (_, a) => a + '   400\r\n')));
  assert.equal(d.entities.length, 64);
  assert.deepEqual(d.warnings.filter((w) => w.code === 'badEntity'), [{ code: 'badEntity', n: 1 }]);
});

// ---- ikinci inceleme
const rows = (s) => s.split(/\r?\n/);
const addVal = (s, code, v) => { const L = rows(s), i = L.indexOf('AcDbEntity', L.indexOf('ENTITIES')); L.splice(i + 1, 0, code, v); return L.join('\r\n'); };

test('tam sayı bekleyen yerde "1.0" ya da çöp: ardındaki nesneler kaybolmaz', () => {
  for (const [code, v, bad] of [['62', '1.0', 0], ['62', '1E2', 0], ['370', '25.', 0], ['62', 'x', 1], ['62', '', 1], ['420', '1.5', 1]]) {
    const d = open(enc(addVal(FULL, code, v)));
    assert.equal(d.entities.length, N, code + '=' + v);
    assert.equal(d.damage?.badNumbers || 0, bad, code + '=' + v);
    if (v === '1E2') assert.equal(d.entities[0].colorIndex, 100);
  }
});

test('4 KB\'tan uzun yazı satırı: MTEXT kayıpsız, öteki değer kısaltılıp bildirilir, ardındakiler okunur', () => {
  const ent = (type, n, unit) => ['0', type, '8', '0', '10', '1', '20', '1', '40', '2', '1', unit.repeat(n)];
  const file = (...x) => Buffer.from(['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1021', '9', '$DWGCODEPAGE', '3', 'ANSI_1254', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES', ...x, '0', 'LINE', '8', '0', '10', '1', '20', '1', '11', '2', '21', '2', '0', 'ENDSEC', '0', 'EOF', ''].join('\r\n'), 'utf8');
  for (const [n, unit] of [[4095, 'x'], [4096, 'x'], [9000, 'x'], [3000, 'ğş'], [900, 'pano ğ '], [1500, 'a\Pb']]) {
    const d = open(new Uint8Array(file(...ent('MTEXT', n, unit))));
    assert.equal(d.entities.length, 2); assert.equal(d.damage, undefined);
    assert.equal(d.entities[0].text, unit.repeat(n));
  }
  for (const n of [4095, 4096, 9000]) {
    const d = open(new Uint8Array(file(...ent('TEXT', n, 'x'))));
    assert.equal(d.entities.length, 2); assert.equal(d.entities[0].text.length, 4000); assert.equal(d.damage.critical, true);
  }
});

const sampleText = (n) => fs.readFileSync(new URL('../samples/' + n, import.meta.url), 'latin1');
const layoutOf = (d) => d.blocks.map((b) => b.name + ':' + b.entities.length).join();
/** Nesnelerin sahip (330) grubunu değiştir; null: grubu çıkar */
function owners(s, v) {
  const L = rows(s), out = []; let sec = '', done = true, group = false;
  for (let i = 0; i + 1 < L.length; i += 2) {
    const c = L[i].trim();
    if (c === '0') { done = !(sec === 'ENTITIES' || sec === 'BLOCKS') || /^(VERTEX|ATTRIB|SEQEND)$/.test(L[i + 1]); if (L[i + 1] === 'ENDSEC') sec = ''; }
    else if (c === '2' && L[i - 1] === 'SECTION') sec = L[i + 1]; else if (c === '102') group = L[i + 1][0] === '{'; else if (c === '100') done = true;
    else if (c === '330' && !done && !group) { done = true; if (v !== null) out.push(L[i], v); continue; }
    out.push(L[i], L[i + 1]);
  }
  return out.join('\r\n') + '\r\n';
}
test('sahip (330) grubu yazılmamış R2000+ DXF: blok içeriği model uzayına dökülmez', () => {
  for (const n of ['example_2000.dxf', 'layout_test.dxf']) {
    const src = sampleText(n), want = layoutOf(open(enc(src)));
    for (const v of [null, '0', '']) { const d = open(enc(owners(src, v))); assert.equal(layoutOf(d), want, n + ' ' + v); assert.equal(d.damage, undefined); }
    const d = open(enc(owners(src, 'ABCDEF'))); assert.equal(layoutOf(d), want); assert.equal(d.damage.critical, true); // tanımsız sahip: yerine konur, bildirilir
  }
});

test('bozuk alt sınıf adı, blok adı, sürüm: yalnız o kayıt etkilenir', () => {
  const src = sampleText('example_2000.dxf'), total = 65;
  const at = (rec, code, v, nth = 0) => {
    const L = rows(src); let i = L.indexOf('ENTITIES');
    for (; i < L.length; i++) if (L[i] === rec && L[i - 1].trim() === '0') break;
    for (let k = 0; ; i += 2) if (L[i + 1].trim() === code && k++ === nth) break;
    L[i + 2] = v; return open(enc(L.join('\r\n')));
  };
  for (const rec of ['SEQEND', 'LINE', 'RAY', 'HATCH', 'MLINE', 'SPLINE']) { const d = at(rec, '100', '#§'); assert.equal(d.entities.length, total, rec); assert.ok(d.damage, rec); }
  assert.equal(at('LINE', '100', 'AcDbLinf', 1).entities.length, total);
  assert.equal(at('LINE', '100', '?', 1).entities.length, total - 1);
  assert.equal(at('HATCH', '91', 'abc').entities.length, total - 1);
  const want = layoutOf(open(enc(src)));
  for (const s of [src.replace(/(\$ACADVER\s+1\s+)AC1015/, '$1AC1#15'), src.replace(/(AcDbBlockBegin\s+2\s+)\*Model_Space/i, '$1*Mod#l_Space')]) {
    assert.notEqual(s, src); const d = open(enc(s)); assert.equal(layoutOf(d), want); assert.ok(d.damage);
  }
});

test('R2007+ DXF: UTF-8 yazılar $DWGCODEPAGE ne olursa olsun doğru; ANSI baytlı dosya kod sayfasıyla', () => {
  const file = (ver, cp) => ['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', ver, ...(cp ? ['9', '$DWGCODEPAGE', '3', cp] : []), '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES', '0', 'TEXT', '8', '0', '10', '1', '20', '1', '40', '2', '1', 'Aydınlatma ğüşİ', '0', 'TEXT', '8', '0', '10', '1', '20', '1', '40', '2', '1', 'Çığ', '0', 'ENDSEC', '0', 'EOF', ''].join('\r\n');
  const texts = (b) => open(new Uint8Array(b)).entities.map((e) => e.text);
  for (const v of ['AC1021', 'AC1027', 'AC1032']) for (const cp of ['ANSI_1254', 'ANSI_1252', '']) assert.deepEqual(texts(Buffer.from(file(v, cp), 'utf8')), ['Aydınlatma ğüşİ', 'Çığ'], v + cp);
  const b = Buffer.from(file('AC1027', 'ANSI_1254'), 'utf8'); b[b.lastIndexOf(Buffer.from('ğ'))] = 0xFF; // tek bozuk bayt ötekileri bozmaz
  assert.equal(texts(b)[0], 'Aydınlatma ğüşİ');
  const map = { ğ: 0xF0, ı: 0xFD, ş: 0xFE, İ: 0xDD, ü: 0xFC, Ç: 0xC7 };
  for (const v of ['AC1015', 'AC1027']) assert.deepEqual(texts(Buffer.from([...file(v, 'ANSI_1254')].map((c) => map[c] ?? c.charCodeAt(0)))), ['Aydınlatma ğüşİ', 'Çığ'], v);
});

test('katman tablosu olmayan / eksik DXF: nesneler kendi katmanında kalır, "0"a düşmez', () => {
  const L = (l) => ['0', 'LINE', '8', l, '10', '1', '20', '0', '11', '2', '21', '5'], sec = (n, ...x) => ['0', 'SECTION', '2', n, ...x, '0', 'ENDSEC'];
  const table = ['0', 'TABLE', '2', 'LAYER', '70', '2', '0', 'LAYER', '2', '0', '70', '0', '62', '7', '6', 'CONTINUOUS', '0', 'LAYER', '2', 'DUVAR', '70', '0', '62', '3', '6', 'CONTINUOUS', '0', 'ENDTAB'];
  for (const v of ['AC1009', 'AC1015', 'AC1027', '']) for (const tables of [[], sec('TABLES'), sec('TABLES', ...table)]) {
    const d = open(new Uint8Array(Buffer.from([...(v ? sec('HEADER', '9', '$ACADVER', '1', v) : []), ...tables, ...sec('ENTITIES', ...L('DUVAR'), ...L('Kapi 1'), ...L('duvar')), '0', 'EOF', ''].join('\r\n'))));
    assert.deepEqual(d.entities.map((e) => e.layer), ['DUVAR', 'Kapi 1', 'DUVAR'], v + tables.length);
    assert.deepEqual(d.layers.map((l) => l.name), ['0', 'DUVAR', 'Kapi 1']); assert.equal(d.damage, undefined);
  }
  const d = open(new Uint8Array(fs.readFileSync(new URL('../samples/layout_test.dxf', import.meta.url)))); // örnekte tabloda olmayan katmanlar
  assert.equal(d.entities.find((e) => e.text === 'OFIS 1').layer, 'YAZI'); assert.ok(d.layers.some((l) => l.name === 'YAZI'));
});

test('UTF-8 imzalı (BOM) DXF hasarsız ve eksiksiz açılır', () => {
  for (const b of [enc(FULL), new Uint8Array(fs.readFileSync(new URL('../samples/example_2000.dxf', import.meta.url)))]) {
    const d = open(new Uint8Array([0xEF, 0xBB, 0xBF, ...b]));
    assert.equal(d.damage, undefined); assert.equal(d.entities.length, open(b).entities.length);
  }
});

test('hiçbir şey okunamayan dosya boş çizim olarak açılmaz, neden söylenir', () => {
  for (const s of ['merhaba\n'.repeat(30), FULL.slice(0, 200)]) assert.throws(() => open(enc(s)), /okunabilen çizim verisi bulunamadı/);
  assert.throws(() => open(new Uint8Array(Buffer.from('\ufeff' + FULL, 'utf16le'))), /okunabilen çizim verisi/);
});
