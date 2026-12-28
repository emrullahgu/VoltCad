// rc.8 eğimli arazi, paket 2: nokta dosyası (NCN / XYZ / CSV / TXT) ve LandXML okuma. Örnek dosyalar burada üretilir; gerçek
// Netcad ve haritacı dosyasıyla denenmedi (docs/features/pvterrain.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sniffPoints, readPoints, readLandXml, pointEntities, faceEntities, decodeTerrainText } from '../src/pv/terrainio.js';

const close = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);
const read = (text, o = {}) => { const s = sniffPoints(text); return { s, r: readPoints(text, s.map, { sep: s.sep, header: s.header, ...o }) }; };
/** 5 × 5 noktalık TM sahası */
const FIELD = Array.from({ length: 25 }, (_, i) => ({ no: `P${i + 1}`, e: 482000.123 + 20 * (i % 5), n: 4420000.456 + 20 * Math.floor(i / 5), z: 951.23 + 0.1 * i, d: ['AĞAÇ', 'ŞEV ÜSTÜ', 'Yol kenarı', '', 'Direk'][i % 5] }));
const f3 = (v, dec) => v.toFixed(3).replace('.', dec);
const file = (row, { eol = '\r\n', head = '' } = {}) => head + FIELD.map(row).join(eol) + eol;

test('tasarım sınamaları: boşluklu ondalık virgül, ters sıra, kotsuz satır', () => {
  const a = read('P1 482000,123 4420000,456 951,23');
  assert.deepEqual(a.r.pts, [{ no: 'P1', x: 482000.123, y: 4420000.456, z: 951.23, desc: '' }]);
  assert.equal(a.s.sure, true);
  const b = read('P2;4420001.5;482001.5;950');
  assert.equal(b.s.sure, true);
  assert.deepEqual(b.s.map, { x: 2, y: 1, no: 0, z: 3 });
  assert.deepEqual([b.r.pts[0].x, b.r.pts[0].y, b.r.pts[0].z], [482001.5, 4420001.5, 950]);
  const c = read('3 100 200');
  assert.deepEqual(c.r.pts, [{ no: '3', x: 100, y: 200, z: null, desc: '' }]);
  assert.equal(c.r.noZ, 1);
  assert.equal(c.s.sure, false);
});

test('NCN sütun sıraları ve ayraçlar: her biri aynı sahayı verir', () => {
  const V = {
    'no Y X Z': file((p) => `${p.no}  ${f3(p.e, '.')}  ${f3(p.n, '.')}  ${f3(p.z, '.')}  ${p.d}`),
    'no X Y Z (ters)': file((p) => `${p.no} ${f3(p.n, '.')} ${f3(p.e, '.')} ${f3(p.z, '.')} ${p.d}`),
    'noktalı virgül, ondalık virgül': file((p) => [p.no, f3(p.e, ','), f3(p.n, ','), f3(p.z, ','), p.d].join(';')),
    'sekme': file((p) => [p.no, f3(p.e, ','), f3(p.n, ','), f3(p.z, ','), p.d].join('\t'), { eol: '\n' }),
    'virgül, ondalık nokta': file((p) => [p.no, f3(p.e, '.'), f3(p.n, '.'), f3(p.z, '.'), p.d].join(','), { eol: '\r' }),
    'virgül + boşluk': file((p) => [p.no, f3(p.e, '.'), f3(p.n, '.'), f3(p.z, '.'), p.d].join(', ')),
    'tırnaklı CSV': file((p) => [p.no, f3(p.e, ','), f3(p.n, ','), f3(p.z, ','), p.d].map((c) => `"${c}"`).join(';')),
    'başlıklı': file((p) => [p.no, f3(p.n, ','), f3(p.e, ','), f3(p.z, ','), p.d].join(';'), { head: 'Nokta No;X (Yukarı);Y (Sağa);Kot;Açıklama\r\n' }),
  };
  for (const [name, text] of Object.entries(V)) {
    const { s, r } = read(text);
    assert.equal(s.sure, true, name);
    assert.deepEqual(r.bad, [], name);
    assert.equal(r.pts.length, 25, name);
    assert.equal(r.lines, r.pts.length + r.bad.length + r.head, name);
    r.pts.forEach((p, i) => { close(p.x, +FIELD[i].e.toFixed(3)); close(p.y, +FIELD[i].n.toFixed(3)); close(p.z, +FIELD[i].z.toFixed(3)); assert.equal(p.no, FIELD[i].no, name); assert.equal(p.desc, FIELD[i].d, name); });
    assert.equal(s.sample.length, 8);
  }
});

test('numarasız XYZ, açıklaması sonda, tam sayı nokta numarası ve dilim önekli sağa değer', () => {
  assert.deepEqual(sniffPoints(file((p) => `${f3(p.e, '.')} ${f3(p.n, '.')} ${f3(p.z, '.')}`)).map, { x: 0, y: 1, z: 2 });
  assert.deepEqual(sniffPoints(file((p) => `${f3(p.n, '.')};${f3(p.e, '.')};${f3(p.z, '.')};${p.no}`)).map, { x: 1, y: 0, z: 2, desc: 3 });
  const id = file((p, i) => `${482001 + i};${f3(p.e, ',')};${f3(p.n, ',')};${f3(p.z, ',')}`); // numara da sağa değer aralığında
  assert.deepEqual([sniffPoints(id).map, sniffPoints(id).sure], [{ x: 1, y: 2, no: 0, z: 3 }, true]);
  const z8 = read(file((p) => `${p.no} ${f3(39e6 + p.e, '.')} ${f3(p.n, '.')} ${f3(p.z, '.')}`));
  assert.equal(z8.s.sure, true); assert.equal(z8.r.pts[0].x, 39482000.123);
});

test('yerel koordinat: sıra dosyadaki gibi, kesin değil; ızgara dosyasında ilk sütun numara sayılmaz', () => {
  const loc = sniffPoints('1 1000.5 2000.5 100.1\n2 1010.5 2000.5 100.2\n3 1020.5 2010.5 100.3');
  assert.equal(loc.sure, false); assert.deepEqual(loc.map, { x: 1, y: 2, no: 0, z: 3 }); assert.ok(loc.why);
  assert.deepEqual(sniffPoints('0 0 950\n0 10 951\n10 0 952\n10 10 953').map, { x: 0, y: 1, z: 2 });
  const h = sniffPoints('No;Kuzey;Doğu;Kot\nA;10,5;20,5;1,5\nB;11,5;30,5;1,6');
  assert.deepEqual(h.map, { x: 2, y: 1, no: 0, z: 3 }); assert.equal(h.sure, false); assert.equal(h.header, true);
  // başlık sayılarla çelişirse kesin değildir
  assert.equal(sniffPoints('No;Doğu;Kuzey;Kot\n1;4420000,5;482000,5;950\n2;4420010,5;482010,5;951').sure, false);
});

test('hiçbir satır sessizce düşmez: okunamayan, kotsuz ve kaymış satır', () => {
  const L = FIELD.map((p) => `${p.no} ${f3(p.e, ',')} ${f3(p.n, ',')} ${f3(p.z, ',')} ${p.d}`);
  L[3] = 'P4 482060,123 442OO00,456 951,53'; // O harfi
  L[7] = 'P8 482040,123 4420020,456 Yol kenarı'; // kotsuz
  L[9] = 'P 10 482080,123 4420020,456 952,13'; // adı boşluklu: sütunlar kayar
  L[11] = 'P12 482020,123 4420040,456 95l,23'; // l harfi
  L[12] = 'P13 482040,123 4420040,456 99999';
  const { r } = read(L.join('\n') + '\n\n\x1A');
  assert.deepEqual(r.bad.map((b) => b.line), [4, 10, 12, 13]);
  assert.ok(r.bad.every((b) => b.why && b.text));
  assert.equal(r.pts.length, 21); assert.equal(r.noZ, 1); assert.equal(r.lines, 25);
  const q = r.pts.find((p) => p.no === 'P8');
  assert.equal(q.z, null); assert.equal(q.desc, 'Yol kenarı');
  assert.equal(pointEntities(r.pts, { k: 1, layer: 'ARAZI-NOKTA' }).length, 20); // kotsuz nokta çizilmez
  // noktalı virgülde boş kot alanı sütun kaydırmaz
  assert.deepEqual(readPoints('P1;482000,1;4420000,2;;AĞAÇ', { no: 0, x: 1, y: 2, z: 3, desc: 4 }, { sep: ';' }).pts, [{ no: 'P1', x: 482000.1, y: 4420000.2, z: null, desc: 'AĞAÇ' }]);
});

test('virgül hem ayraç hem ondalık ise tahmin yapılmaz; eksik ya da çift sütun seçimi okumaz', () => {
  const s = sniffPoints('482000,123,4420000,456,951,230\n482010,123,4420010,456,952,230');
  assert.deepEqual([s.map, s.sure], [{}, false]);
  for (const m of [{}, { x: 1 }, { x: 1, y: 1 }, { x: 0, y: 1, z: 1 }]) { const r = readPoints('1 2 3', m, { sep: ' ' }); assert.equal(r.pts.length, 0); assert.equal(r.errors.length, 1); }
  assert.equal(readPoints('1 2 3', { x: 0, y: 1 }, { sep: ' ', k: 0 }).errors.length, 1);
  for (const x of ['', '\n\n', 'merhaba dünya', '\0\0\x01']) { const q = sniffPoints(x); assert.deepEqual([q.map, q.sure], [{}, false]); }
});

test('başlık kapalı okunursa başlık okunamayan satır olarak görünür; birim çarpanı', () => {
  const text = 'No;Y;X;Z\n1;482000123;4420000456;951230\n';
  const r = readPoints(text, { no: 0, x: 1, y: 2, z: 3 }, { sep: ';', k: 0.001 });
  assert.deepEqual(r.bad.map((b) => b.line), [1]);
  close(r.pts[0].x, 482000.123, 1e-6); close(r.pts[0].y, 4420000.456, 1e-6); close(r.pts[0].z, 951.23, 1e-6);
  assert.equal(readPoints(text, { no: 0, x: 1, y: 2, z: 3 }, { sep: ';', k: 0.001, header: true }).head, 1);
});

test('metin kodlaması: UTF-8, windows-1254, UTF-16', () => {
  const s = 'P1;482000,1;4420000,2;951,2;ŞEV ÜSTÜ ağaç İğde ı';
  const w1254 = Uint8Array.from([...s].map((c) => ({ Ş: 0xde, Ü: 0xdc, ğ: 0xf0, ç: 0xe7, İ: 0xdd, ı: 0xfd }[c] ?? c.charCodeAt(0))));
  const u16 = new Uint8Array(2 + 2 * s.length); u16.set([0xff, 0xfe]); [...s].forEach((c, i) => { u16[2 + 2 * i] = c.charCodeAt(0) & 255; u16[3 + 2 * i] = c.charCodeAt(0) >> 8; });
  for (const b of [new TextEncoder().encode(s), new TextEncoder().encode('\uFEFF' + s), w1254, u16, w1254.buffer]) assert.equal(decodeTerrainText(b), s);
});

test('bozuk büyük girdi süreyi patlatmaz', () => {
  const t0 = performance.now();
  for (const x of ['<!--'.repeat(1e5), '<P '.repeat(1e5), '"'.repeat(1e5), '1;'.repeat(1e5), '\x1a'.repeat(1e5) + 'x', ' '.repeat(1e5) + 'x']) { assert.equal(readLandXml(`<LandXML>${x}</LandXML>`).ok, false); read(x); }
  assert.ok(performance.now() - t0 < 5000);
});

// ---------------------------------------------------------------- LandXML
const P = (id, n, e, z) => `<P id="${id}">${n} ${e} ${z}</P>`;
const xml = (body, units = '<Units><Metric areaUnit="squareMeter" linearUnit="meter" elevationUnit="meter"/></Units>') => `<?xml version="1.0" encoding="UTF-8"?>
<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2" date="2026-12-28">${units}${body}</LandXML>`;
const PN = `<Pnts>${P(1, 4420000, 482000, 951)}${P(2, 4420000, 482010, 952)}${P(3, 4420010, 482000, 953)}${P(7, 4420010, 482010, 954)}</Pnts>`;
const surf = (faces, pnts = PN, name = 'Mevcut zemin') => `<Surfaces><Surface name="${name}"><SourceData/><Definition surfType="TIN">${pnts}<Faces>${faces}</Faces></Definition></Surface></Surfaces>`;

test('LandXML 1.2: kuzey doğu kot sırası, gizli yüz, 3DFACE', () => {
  const r = readLandXml(xml(`<!-- <P id="9">bozuk</P> -->${surf('<F n="2 0 0">1 2 3</F><F i="1">2 7 3</F>')}`));
  assert.deepEqual(r.errors, []); assert.equal(r.ok, true); assert.equal(r.unit, 'meter'); assert.equal(r.k, 1);
  const s = r.surfaces[0];
  assert.deepEqual([...s.pts.slice(0, 3)], [482000, 4420000, 951]);
  assert.deepEqual([s.name, [...s.tri], s.hidden], ['Mevcut zemin', [0, 1, 2], 1]);
  const f = faceEntities(s, { k: 0.001, layer: 'ARAZI-YUZEY' }); // mm çizim
  assert.equal(f.length, 1); assert.equal(f[0].type, '3DFACE');
  close(f[0].corner2.x, 482010000, 1e-6); close(f[0].corner3.z, 953000, 1e-6);
  assert.deepEqual(f[0].corner4, f[0].corner3); assert.notEqual(f[0].corner4, f[0].corner3); assert.equal(f[0].pvTerrain, undefined);
});

test('LandXML birimi: milimetre, foot, USSurveyFoot; yazılı değilse kullanıcıdan', () => {
  const at = (u, o) => readLandXml(xml(surf('<F>1 2 3</F>'), u), o);
  close(at('<Units><Metric linearUnit="millimeter"/></Units>').surfaces[0].pts[0], 482);
  close(at('<Units><Metric linearUnit="centimeter"/></Units>').k, 0.01);
  close(at('<Units><Imperial linearUnit="foot"/></Units>').k, 0.3048, 0);
  close(at('<Units><Imperial linearUnit="USSurveyFoot"/></Units>').k, 1200 / 3937, 0);
  const q = at('');
  assert.deepEqual([q.ok, q.unit, q.k], [true, null, null]); assert.equal(q.notes.length, 1);
  assert.throws(() => faceEntities(q.surfaces[0], { k: 1, layer: 'A' }), RangeError); // birimsiz yüzey çizilmez
  const z = at('', { k: 0.001 });
  assert.deepEqual([z.unit, z.k], [null, 0.001]); close(z.surfaces[0].pts[0], 482);
  assert.equal(at(undefined, { k: 0.001 }).k, 1); // dosyadaki birim geçerlidir
  assert.ok(at('<Units><Metric linearUnit="meter" elevationUnit="feet"/></Units>').notes.length);
});

test('LandXML: eksik ya da bozuk içerik reddedilir, eksik yüzey verilmez', () => {
  const good = xml(surf('<F>1 2 3</F>'));
  const bad = {
    'başka XML': '<?xml version="1.0"?><kml><P id="1">1 2 3</P></kml>', 'XML değil': 'P1 482000 4420000 951',
    'eksik kimlik': xml(surf('<F>1 2 3</F><F>1 2 99</F>')), 'dört köşeli yüz': xml(surf('<F>1 2 3 7</F>')),
    'kotsuz nokta': xml(surf('<F>1 2 3</F>', PN.replace('482010 952', '482010'))), 'bozuk sayı': xml(surf('<F>1 2 3</F>', PN.replace('951', '95l'))),
    'yinelenen kimlik': xml(surf('<F>1 2 3</F>', PN.replace('</Pnts>', `${P(3, 1, 2, 3)}</Pnts>`))),
    'yarım dosya': good.slice(0, good.indexOf('<Faces>')), 'bozuk etiket': xml(surf('<F>1 2 3</F>', PN.replace('</Pnts>', '<P id=8>1 2 3</P></Pnts>'))), 'boş': xml(''),
  };
  for (const [n, x] of Object.entries(bad)) { const r = readLandXml(x); assert.equal(r.ok, false, n); assert.equal(r.errors.length, 1, n); assert.equal(r.surfaces.length + r.points.length, 0, n); }
  assert.ok(readLandXml(bad['eksik kimlik']).errors[0].includes('99'));
});

test('LandXML: yalnız CgPoints, üçgensiz yüzey, tümü gizli yüzey, ters yazılmış koordinat', () => {
  const r = readLandXml(xml('<CgPoints><CgPoint name="N1" desc="Poligon">4420000 482000 951</CgPoint><CgPoint name="N2">4420001 482001</CgPoint></CgPoints>'));
  assert.deepEqual(r.points, [{ no: 'N1', x: 482000, y: 4420000, z: 951, desc: 'Poligon' }, { no: 'N2', x: 482001, y: 4420001, z: null, desc: '' }]);
  assert.equal(r.notes.length, 1);
  const q = readLandXml(xml('<Surfaces><Surface name="A"><SourceData><DataPoints><PntList3D>4420000 482000 951 4420001 482001 952</PntList3D></DataPoints></SourceData></Surface></Surfaces>'));
  assert.equal(q.points.length, 2); assert.equal(q.points[1].x, 482001); assert.equal(q.notes.length, 1);
  assert.equal(readLandXml(xml(surf('<F i="1">1 2 3</F>'))).ok, false);
  const s = readLandXml(xml(surf('<F>1 2 3</F>', `<Pnts>${P(1, 482000, 4420000, 951)}${P(2, 482010, 4420000, 951)}${P(3, 482000, 4420010, 951)}</Pnts>`)));
  assert.equal(s.ok, true); assert.equal(s.notes.length, 1);
});

test('nokta nesneleri: çizim birimi, yazı ayrı katmanda', () => {
  const E = pointEntities([{ no: 'P1', x: 482000.5, y: 4420000.25, z: 951.5, desc: 'AĞAÇ' }, { no: 'P2', x: 1, y: 2, z: 0, desc: '' }], { k: 0.01, layer: 'ARAZI-NOKTA', labels: true });
  assert.deepEqual(E.map((e) => e.type), ['POINT', 'POINT', 'TEXT', 'TEXT']);
  close(E[0].position.x, 48200050, 1e-6); close(E[0].position.z, 95150, 1e-6);
  assert.equal(E[2].text, 'P1 AĞAÇ'); assert.equal(E[2].layer, 'ARAZI-NOKTA-NO'); assert.equal(E[2].textHeight, 100);
  assert.throws(() => pointEntities([], { k: 0, layer: 'A' }), RangeError);
});
