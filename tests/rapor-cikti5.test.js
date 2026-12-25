// Belge çıktıları 5 (üçüncü bağımsız inceleme): iş akışları komut katmanından uçtan uca (RAPORPAFTA → kaydet, RAPORXLSX,
// PROJEPAKET). Çok satırlı rapor paftası olan çizim DXF'e yazılır; cihaz sınıf adları belge dilinde, uyarılar ekran dilinde.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { addCatalog, setLang, setOutLang } from '../src/i18n.js';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { classInfo } from '../src/refdes.js';
import { CLASS_TEXTS, classOut } from '../src/formtexts.js';
import { SOURCES, revisionsFromTable } from '../src/reports.js';
import { writeXlsx, readWorkbook } from '../src/xlsx.js';
import { buildProjectPackage } from '../src/projpack.js';
import { manualItem } from '../src/progress/contract.js';
import { computeQuantities, normalizePeriods } from '../src/progress/periods.js';
import { toOut } from '../src/i18nout.js';
import { registry, setHost, registerPackPart } from '../src/ext-api.js';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
for (const c of ['en', 'de']) for (const f of fs.readdirSync(new URL(`../src/locales/${c}/`, import.meta.url))) if (f.endsWith('.json') && !f.startsWith('_')) addCatalog(c, JSON.parse(read(`../src/locales/${c}/${f}`)));
const langs = async (ui, out, fn) => { setLang(ui, { persist: false }); setOutLang(out); try { return await fn(); } finally { setLang('tr', { persist: false }); setOutLang(''); } };
const line = (i) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: i % 400, y: 0, z: 0 }, endPoint: { x: i % 400, y: 280, z: 0 } });
/** Bağımsız DXF okuma: BLOCK adı → içindeki LINE sayısı */
function linesPerBlock(dxf) {
  const L = dxf.split(/\r?\n/), out = {}; let cur = null, inBlock = false;
  for (let i = 0; i + 1 < L.length; i += 2) {
    const c = L[i].trim(), v = L[i + 1];
    if (c === '0') { if (v === 'BLOCK') { inBlock = true; cur = null; } else if (v === 'ENDBLK' || v === 'ENDSEC') { inBlock = false; cur = null; } else if (v === 'LINE' && cur) out[cur]++; } else if (c === '2' && inBlock && cur === null) { cur = v; out[cur] = 0; }
  }
  return out;
}

test('ikinci ve sonraki paftada on binlerce nesne (uzun rapor paftası): DXF yazılır, hiçbir nesne düşmez', () => {
  const doc = new CadDocument(), N = 25000;
  doc.addEntities('x', [line(1)]);
  const lay = (name, n) => ({ name, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: Array.from({ length: n }, (_, i) => line(i)), viewports: [] });
  doc.layouts = [lay('A', 3), lay('B', N), lay('C', 7), ...Array.from({ length: 1500 }, (_, i) => lay(`S${i}`, 1))];
  const n = linesPerBlock(writeDxf2004(doc));
  assert.equal(n['*Paper_Space0'], N);
  assert.equal(n['*Paper_Space1'], 7);
  assert.equal(n['*Paper_Space1501'], 1);
});

test('cihaz ve malzeme listesi: IEC 81346-2 sınıf adı belge dilinde; projenin kendi sınıf adı çevrilmez', async () => {
  const T = JSON.parse(read('../data/iec81346-2.json')), en = JSON.parse(read('../src/locales/en/u-r6-rapor-cikti.json'));
  for (const x of [...T.siniflar, ...T.altSiniflar]) { assert.ok(CLASS_TEXTS.has(x.ad), `${x.kod}: "${x.ad}" src/formtexts.js'te yok`); assert.ok(en[x.ad], x.ad); }
  const doc = new CadDocument(); ensureSymbolBlock(doc, 'VC_PRIZ_TOPRAKLI');
  doc.addEntities('x', [{ type: 'INSERT', name: 'VC_PRIZ_TOPRAKLI', layer: '0', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0 }]);
  for (const ui of ['tr', 'en', 'de']) await langs(ui, 'en', () => {
    assert.equal(SOURCES.devices.rows({ doc, data: {} })[0].clsName, 'Connecting electrical energy', ui);
    assert.equal(SOURCES.bom.rows({ doc, data: {} }, {})[0].kindLabel, 'Connecting electrical energy', ui);
    assert.equal(classOut('Benim sınıfım'), 'Benim sınıfım');
  });
  await langs('en', 'tr', () => assert.equal(SOURCES.devices.rows({ doc, data: {} })[0].clsName, classInfo('XD').ad));
});

test('proje paketi: ekranda gösterilen uyarı arayüz dilinde, belge dilinde değil', async () => {
  const bad = [{ name: 'a.pdf', data: new TextEncoder().encode('%PDF-1.4 bozuk'), section: 'calc', mime: 'application/pdf' }];
  await langs('tr', 'en', async () => assert.match((await buildProjectPackage({ meta: { project: 'P' }, files: bad })).warnings[0], /birleşik PDF'e eklenemedi/));
  await langs('en', 'tr', async () => assert.doesNotMatch((await buildProjectPackage({ meta: { project: 'P' }, files: bad })).warnings[0], /eklenemedi/));
  const { makePackage } = await import('../src/ext/projpack.js');
  const doc = new CadDocument(), quiet = console.error;
  registerPackPart({ key: 'bozuk', label: 'Bozuk', section: 'other', order: 1, build: async () => { throw new Error('x'); } });
  setHost({ modelDoc: doc, project: () => ({ list: [], meta: {} }), app: { fileName: 'a.dwg' } });
  console.error = () => {};
  try { await langs('tr', 'en', async () => assert.deepEqual((await makePackage({ keys: ['bozuk'] })).warnings, ['Bozuk: üretilemedi (x)'])); } finally {
    console.error = quiet; setHost(null); registry.packParts.splice(registry.packParts.findIndex((p) => p.key === 'bozuk'), 1);
  }
});

test('hak ediş uyarısındaki yüzde: ekranda arayüz, belgede belge dilinin ondalığı ve binlik ayırıcısıyla', async () => {
  const it = manualItem({ poz: 'P1', desc: 'x', unit: 'm', qty: 8, price: 1 });
  const warn = (value) => computeQuantities({ currency: 'TRY', items: [it] }, normalizePeriods([{ no: 1, date: '2026-01-31', lines: [{ itemId: it.id, value }] }])).periods[0].warnings.join();
  await langs('tr', 'en', () => { // 16,5 / 8 = %206,25; 100 / 8 = %1250
    assert.match(warn(16.5), /\(%206,3\)/); assert.match(warn(100), /\(%1\.250,0\)/);
    assert.match(toOut(warn(16.5)), /\(206\.3%\)/); assert.match(toOut(warn(100)), /\(1,250\.0%\)/);
  });
  await langs('en', 'de', () => { assert.match(warn(100), /\(1,250\.0%\)/); assert.match(toOut(warn(100)), /\(1\.250,0\s%\)/); });
});

test('XLSXAL: Excel tarih hücresi revizyon listesine tarih olarak girer ("46027" değil)', () => {
  // Excel 1900 düzeni: 1 = 1900-01-01, 25569 = 1970-01-01, 46027 = 2026-01-05 (46027 − 25569 = 20458 gün)
  const wb = readWorkbook(writeXlsx([{ name: 'R', rows: [['Rev', 'Tarih', 'Açıklama'], ['A', 46027, 'x'], [2, 46027.75, 5], ['C', 2026, ''], ['D', '05.01.2026', '']] }]));
  assert.deepEqual(revisionsFromTable(wb.sheets[0].rows).map((r) => [r.rev, r.date, r.desc]), [['A', '2026-01-05', 'x'], ['2', '2026-01-05', '5'], ['C', '2026', ''], ['D', '05.01.2026', '']]);
});
