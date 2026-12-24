// Entegrasyon: tüm eklentiler birlikte yüklüyken (main.js'teki gibi) tek bir "her şey" çizimi —
// ilişkili dizi, WIPEOUT, GROUP, 3DFACE/kalınlık, XDATA'lı güzergâh, ARC_DIMENSION, tablo, yazı stili, karmaşık çizgi tipi,
// dinamik blok, öznitelikli sembol, antet (pafta), DIMENSION, topraklama ağı ve fotometri çıktısı.
// DXF 2004 → ezdxf recover (0 hata) → LibreDWG ile geri okuma (parser.worker.js ile aynı yol + yükleme kancaları);
// .vcad (toNative / loadNative) gidiş-dönüşü; PDF çizim çıktısı ve elektrik hesap raporu (eklenti bölümleri dahil).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { enrichTables } from '../src/textltype.js';
import { groupsFromLibredwg, liveIds } from '../src/groups.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { registry, setHost } from '../src/ext-api.js';
import { ensureDynamicSymbol } from '../src/symbols.js';
import { TB_NAME } from '../src/titleblock.js';
import { kitchenSink } from './integration-fixtures.js';
import { plotPdf } from '../src/pdf.js';
import { examplePanel } from '../src/panel.js';
import { electricalReport } from '../src/elreport.js';
import { ezdxfPython, hasPdftotext, hasPdfinfo, pdfPageInfo, tmpDir } from './_env.js';

// main.js gibi tüm eklentileri yükle (import.meta.glob ile aynı: alfabetik)
const EXT_DIR = new URL('../src/ext/', import.meta.url);
for (const f of fs.readdirSync(EXT_DIR).filter((x) => x.endsWith('.js')).sort()) await import(new URL(f, EXT_DIR));

const EZPY = ezdxfPython(); const ez = !!EZPY;
const poppler = hasPdftotext();
const tmp = tmpDir('vc-integ-');
const lib = await LibreDwg.create((await import('node:url')).fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');

/** parser.worker.js ile aynı: convert + enrichTables + normalize + gruplar → CadDocument.load (yükleme kancaları çalışır) */
function loadDxfText(txt, name = 'geri.dxf') {
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  assert.ok(ptr, 'LibreDWG okuyamadı');
  const db = lib.convert(ptr);
  try { enrichTables(lib, ptr, db, Dwg_Object_Type); } catch { /* yok say */ }
  lib.dwg_free(ptr);
  normalizeLibredwg(db);
  const d = new CadDocument();
  d.load({
    header: { INSUNITS: db.header?.INSUNITS, LTSCALE: db.header?.LTSCALE, PSLTSCALE: db.header?.PSLTSCALE },
    layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries, styles: db.tables.STYLE?.entries || [],
    blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })),
    layouts: (db.objects?.LAYOUT || []).map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit })),
    entities: db.entities, groups: groupsFromLibredwg(db.objects),
  }, name);
  return d;
}

const AUDIT_PY = `import ezdxf, sys, json
from ezdxf import recover
from collections import Counter
d, a = recover.readfile(sys.argv[1])
m = d.modelspace()
c = Counter(e.dxftype() for e in m)
xd = sum(1 for e in m if e.has_xdata('VOLTCAD'))
blk = {b.name: Counter(e.dxftype() for e in b) for b in d.blocks}
out = {"ver": d.dxfversion, "errors": [str(x.message) for x in a.errors], "fixes": [str(x.message) for x in a.fixes],
  "types": dict(c), "xdata": xd, "groups": {n: len(list(g)) for n, g in d.groups},
  "styles": sorted(s.dxf.name for s in d.styles), "ltypes": sorted(l.dxf.name for l in d.linetypes),
  "layouts": [l.name for l in d.layouts], "thick": sorted(round(e.dxf.thickness, 3) for e in m if e.dxf.hasattr('thickness') and e.dxf.thickness),
  "minsert": [(e.dxf.name, e.dxf.row_count, e.dxf.column_count) for e in m.query('INSERT') if e.dxf.row_count > 1 or e.dxf.column_count > 1],
  "nestedInserts": {b.name: [x.dxf.name for x in b.query('INSERT')] for b in d.blocks if b.name.upper().startswith('VC_ARRAY')}}
print(json.dumps(out, ensure_ascii=False))`;
function audit(txt, tag) {
  const f = path.join(tmp, `${tag}.dxf`);
  fs.writeFileSync(f, txt, 'latin1');
  return JSON.parse(execFileSync(EZPY, ['-c', AUDIT_PY, f]).toString());
}

// Not: libredwg-web INSERT'e ait ATTRIB'leri ayrıca üst düzey nesne olarak da verir; bu kopyaların atılması
// wf/dxfcompat-v2 ve wf/textltype-v2 dallarında (normalize.js) — sayımda ATTRIB dışarıda tutulur.
const typesOf = (d) => { const c = {}; for (const it of d.items.values()) if (it.e.type !== 'ATTRIB') c[it.e.type] = (c[it.e.type] || 0) + 1; return c; };
const find = (d, pred) => [...d.items.values()].map((it) => it.e).filter(pred);

// ------------------------------------------------------------------------------------------------

test('eklenti kayıtları: komut adları çekirdek ile ve birbirleriyle çakışmıyor, DXF kancaları sıralı', async () => {
  const { COMMANDS } = await import('../src/editor.js');
  const shadow = Object.keys(registry.commands).filter((k) => COMMANDS[k]);
  assert.deepEqual(shadow, [], `çekirdek komutlarınca gölgelenen eklenti adları: ${shadow.join(', ')}`);
  // GROUP gözlemcisi tüm diğer yazıcılardan önce çalışmalı (XDATA sarmalayıcısı dahil)
  assert.equal(registry.dxfWriters[0].name, 'groupDxfObserver');
  assert.ok(registry.dxfWriters.some((f) => f.name === 'writeWithXdata'));
  assert.ok(registry.dxfWriters.some((f) => f.name === 'wipeoutDxfWriter'));
});

test('her şey çizimi → DXF 2004: ezdxf recover 0 hata, tüm nesne türleri ve tablolar yazılır', { skip: !ez && 'ezdxf yok' }, () => {
  const { doc } = kitchenSink();
  const txt = writeDxf2004(doc);
  const r = audit(txt, 'kitchen');
  console.log('ezdxf:', JSON.stringify(r));
  assert.equal(r.ver, 'AC1018');
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.fixes, []);
  for (const t of ['WIPEOUT', '3DFACE', 'ARC_DIMENSION', 'DIMENSION', 'INSERT', 'LWPOLYLINE', 'HATCH', 'MTEXT', 'TEXT']) assert.ok(r.types[t] > 0, `${t} yazılmadı`);
  assert.deepEqual(r.groups, { 'LINYE-TP1-3': 2, 'MASKE-3B': 2 });
  assert.ok(r.xdata >= 3, 'güzergâh, etiket ve dinamik blok XDATA');
  assert.ok(r.styles.includes('ROMANS'));
  assert.ok(r.ltypes.includes('GAS_LINE'));
  assert.ok(r.layouts.includes('PAFTA-01'));
  assert.deepEqual(r.thick, [1200, 2800, 3000]);
  assert.equal(r.minsert.length, 2, 'iki ilişkili dizi MINSERT olarak');
  assert.ok(Object.values(r.nestedInserts).some((n) => n.includes('VC_DIN_PRIZ_Etanj')), 'blok içindeki dinamik ekleme duruma özel statik bloğa');
  assert.ok(Object.values(r.nestedInserts).every((n) => !n.includes('VC_DIN_PRIZ')), 'tüm durumları taşıyan görünürlük bloğuna başvuru yok');
});

test('her şey çizimi → DXF 2004 → LibreDWG ile geri okuma: nesne sayıları ve VoltCAD alanları korunur', () => {
  const { doc } = kitchenSink();
  const before = typesOf(doc);
  const d = loadDxfText(writeDxf2004(doc));
  const after = typesOf(d);
  console.log('önce:', JSON.stringify(before), '\nsonra:', JSON.stringify(after));
  // yazımda dönüşenler: ACAD_TABLE → INSERT (*U), DIMENSION arclen → ARC_DIMENSION → geri DIMENSION
  for (const t of ['WIPEOUT', '3DFACE', 'LWPOLYLINE', 'HATCH', 'MTEXT', 'TEXT', 'ARC', 'CIRCLE', 'LINE', 'DIMENSION']) assert.equal(after[t], before[t], `${t} sayısı`);
  assert.equal(after.INSERT, before.INSERT + before.ACAD_TABLE, 'INSERT (+ tablo)');
  // XDATA: güzergâh ve etiket ilişkisi, dinamik blok durumu
  assert.equal(find(d, (e) => e._circuit === 'TP-1/3').length, 1);
  assert.equal(find(d, (e) => e._circuitLabel === 'TP-1/3').length, 1);
  const dyn = find(d, (e) => e.type === 'INSERT' && e.name === 'VC_DIN_PRIZ');
  assert.equal(dyn.length, 1, 'dinamik blok eklemesi geri kurulur');
  assert.equal(dyn[0]._state, 'Çift');
  assert.ok(d.blocks.get('VC_DIN_PRIZ')?._vis, 'dinamik blok görünürlük durumları geri kurulur');
  // öznitelikler
  const pr = find(d, (e) => e.type === 'INSERT' && e.name === 'VC_PRIZ_TOPRAKLI')[0];
  assert.deepEqual(Object.fromEntries((pr.attribs || []).map((a) => [a.tag, typeof a.text === 'object' ? a.text.text : a.text])), { PANO: 'TP-1', DEVRE: '3', GUC: '300' });
  // ilişkili diziler (MINSERT): satır/sütun/aralık
  const mins = (x) => find(x, (e) => e.type === 'INSERT' && ((e.rowCount || 1) > 1 || (e.columnCount || 1) > 1));
  const key = (e) => [e.rowCount, e.columnCount, e.rowSpacing, e.columnSpacing];
  assert.deepEqual(mins(d).map(key).sort(), [[2, 3, 1500, 2000], [1, 2, 0, 1000]].sort());
  // blok içindeki dinamik priz yalnız kendi durumunu (Etanj) çizer: geri okunan dizinin ilkel sayısı özgünüyle aynı
  // (önceden görünürlük bloğunun tüm durumları DXF'e yazılıyor, geri okununca üst üste çiziliyordu)
  const prims = (x) => [...x.items.values()].filter((it) => (it.e.columnCount || 1) === 2 && (it.e.rowCount || 1) === 1).map((it) => it.prims.length);
  assert.deepEqual(prims(d), prims(doc), 'dizideki dinamik blok tüm durumları üst üste çizmemeli');
  const solo = new CadDocument(); ensureDynamicSymbol(solo, 'VC_DIN_PRIZ');
  const [sid] = solo.addEntities('x', [{ type: 'INSERT', layer: '0', name: 'VC_DIN_PRIZ', _state: 'Etanj', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 200, yScale: 200, zScale: 200, rotation: 0 }]);
  assert.ok(prims(d)[0] < 2 * 20 && prims(d)[0] >= 2 * solo.items.get(sid).prims.length, 'yalnız Etanj durumu (+ etiket)');
  // kalınlık (libredwg-web 0.9.4 LINE/CIRCLE/ARC kalınlığını aktarmaz — docs/features/model3d.md; LWPOLYLINE aktarılır),
  // 3DFACE köşesi, yazı stili, çizgi tipi
  assert.deepEqual(find(d, (e) => e.thickness).map((e) => [e.type, e.thickness, e.elevation]), [['LWPOLYLINE', 3000, 150]]);
  assert.equal(find(d, (e) => e.type === '3DFACE')[0].corner3.z, 500);
  assert.ok(d.textStyles.get('ROMANS'));
  assert.equal(find(d, (e) => e.type === 'TEXT' && e.styleName === 'ROMANS').length, 1);
  assert.equal(d.ltypes.get('GAS_LINE')?.elems?.[1]?.text, 'GAS');
  // gruplar
  assert.deepEqual([...d.groups.values()].map((g) => [g.name, liveIds(d, g).length, g.selectable !== false]).sort(), [['LINYE-TP1-3', 2, true], ['MASKE-3B', 2, false]]);
  // yay uzunluğu ölçüsü geri kurulur
  assert.equal(find(d, (e) => e.type === 'DIMENSION' && e._kind === 'arclen').length, 1);
  // pafta + antet (_autoScale XDATA)
  assert.equal(d.layouts.length, 1);
  const tb = d.layouts[0].entities.find((e) => e.type === 'INSERT' && e.name === TB_NAME);
  assert.ok(tb, 'antet paftada');
  assert.equal(tb._autoScale, '1:100');
});

test('her şey çizimi → .vcad (toNative / JSON / loadNative) → DXF 2004: aynı içerik, ezdxf 0 hata', { skip: !ez && 'ezdxf yok' }, () => {
  const { doc } = kitchenSink();
  doc.paperDoc(doc.layouts[0]); // pafta açılmış (layout._doc) — toNative pafta belgesinden yazar
  const json = JSON.stringify(doc.toNative({ app: 'VoltCAD' }));
  const d = new CadDocument();
  d.loadNative(JSON.parse(json), 'geri.vcad');
  assert.deepEqual(typesOf(d), typesOf(doc));
  // ilkeller (görünüm) birebir: her nesnenin sınır kutusu aynı
  const boxes = (x) => x.order.map((id) => x.items.get(id).bbox?.map((v) => +v.toFixed(6)) ?? null);
  assert.deepEqual(boxes(d), boxes(doc));
  assert.deepEqual([...d.groups.values()].map((g) => [g.name, liveIds(d, g).length, g.selectable !== false]).sort(), [['LINYE-TP1-3', 2, true], ['MASKE-3B', 2, false]]);
  assert.ok(d.textStyles.get('ROMANS') && d.ltypes.get('GAS_LINE')?.elems, 'stil ve karmaşık çizgi tipi');
  assert.ok(d.blocks.get('VC_DIN_PRIZ')?._vis, 'dinamik blok');
  assert.equal(d.layouts[0].entities.length, 1);
  assert.equal(d.layouts[0].viewports.length, 1);
  // ikinci kuşak: .vcad'den DXF — ilk DXF ile aynı nesne türleri, denetim temiz
  const r1 = audit(writeDxf2004(doc), 'v1'), r2 = audit(writeDxf2004(d), 'v2');
  assert.deepEqual(r2.errors, []); assert.deepEqual(r2.fixes, []);
  assert.deepEqual(r2.types, r1.types);
  assert.deepEqual(r2.groups, r1.groups);
  assert.equal(r2.xdata, r1.xdata);
});

test('DXF → geri oku → tekrar DXF: ikinci kuşak ezdxf 0 hata, nesne türleri değişmez (çoğalma yok)', { skip: !ez && 'ezdxf yok' }, () => {
  const { doc } = kitchenSink();
  const r1 = audit(writeDxf2004(doc), 'g1');
  const d = loadDxfText(writeDxf2004(doc));
  const r2 = audit(writeDxf2004(d), 'g2');
  assert.deepEqual(r2.errors, []); assert.deepEqual(r2.fixes, []);
  const strip = (t) => { const c = { ...t }; delete c.TEXT; return c; }; // libredwg ATTRIB kopyaları (bkz. typesOf notu) TEXT olarak yazılabilir
  assert.deepEqual(strip(r2.types), strip(r1.types));
  assert.deepEqual(r2.groups, r1.groups);
  assert.deepEqual(r2.nestedInserts, r1.nestedInserts);
  assert.equal(r2.xdata, r1.xdata);
});

test('ölçüler: DXF → LibreDWG → DXF ikinci kuşakta tür korunur (açı/koordinat doğrusala dönmez, yarıçap/çap patlatılmaz)', { skip: !ez && 'ezdxf yok' }, () => {
  const doc = new CadDocument();
  const P = { layer: 'OLCU', colorIndex: 256, text: '', _dimTxt: 100, _dimAsz: 80 };
  doc.addEntities('ölçüler', [
    { type: 'DIMENSION', _native: true, ...P, subDefinitionPoint1: { x: 0, y: 0 }, subDefinitionPoint2: { x: 3000, y: 0 }, definitionPoint: { x: 3000, y: -500 }, rotationAngle: 0, dimensionType: 0 },
    { type: 'DIMENSION', _native: true, ...P, subDefinitionPoint1: { x: 0, y: 0 }, subDefinitionPoint2: { x: 3000, y: 1000 }, definitionPoint: { x: 2900, y: 1300 }, dimensionType: 1 },
    { type: 'DIMENSION', _native: true, _kind: 'rad', ...P, centerPoint: { x: 10000, y: 0 }, arcPoint: { x: 10707, y: 707 }, radius: 1000 },
    { type: 'DIMENSION', _native: true, _kind: 'dia', ...P, centerPoint: { x: 14000, y: 0 }, arcPoint: { x: 14707, y: 707 }, radius: 1000 },
    { type: 'DIMENSION', _native: true, _kind: 'ang', ...P, centerPoint: { x: 0, y: 5000 }, firstPoint: { x: 1000, y: 5000 }, arcPoint: { x: 0, y: 6000 }, textPoint: { x: 800, y: 5800 } },
    { type: 'DIMENSION', _native: true, _kind: 'ord', _axis: 'X', ...P, basePoint: { x: 0, y: 0 }, firstPoint: { x: 500, y: 300 }, textPoint: { x: 500, y: 900 } },
    { type: 'DIMENSION', _native: true, _kind: 'ord', _axis: 'Y', ...P, basePoint: { x: 0, y: 0 }, firstPoint: { x: 500, y: 300 }, textPoint: { x: 1200, y: 300 } },
  ]);
  const PY = `import ezdxf, sys, json
from ezdxf import recover
d, a = recover.readfile(sys.argv[1])
dims = [(e.dxf.dimtype & 0x4F, [round(v, 3) for v in e.dxf.defpoint.xy]) for e in d.modelspace().query('DIMENSION')]
print(json.dumps({"errors": [str(x.message) for x in a.errors], "dims": sorted(dims), "lines": len(d.modelspace().query('LINE'))}))`;
  const run = (txt, tag) => { const f = path.join(tmp, `${tag}.dxf`); fs.writeFileSync(f, txt, 'latin1'); return JSON.parse(execFileSync(EZPY, ['-c', PY, f]).toString()); };
  const g1 = run(writeDxf2004(doc), 'dim1');
  const g2 = run(writeDxf2004(loadDxfText(writeDxf2004(doc))), 'dim2');
  assert.deepEqual(g1.errors, []); assert.deepEqual(g2.errors, []);
  assert.deepEqual(g1.dims.map((x) => x[0]).sort(), [0, 1, 3, 4, 5, 6, 6 | 64].sort());
  assert.deepEqual(g2.dims, g1.dims, 'ölçü türleri ve tanım noktaları ikinci kuşakta aynı');
  assert.equal(g2.lines, 0, 'ölçü patlatılmamalı');
});

// PDF başlığı ve sayfa sayısı saf JS ile her ortamda; pdftotext ayrıştırması yalnız poppler varken.
test('PDF çizim çıktısı: model (1:100) ve pafta (antet + görünüm penceresi) hatasız', async (t) => {
  const { doc } = kitchenSink();
  const m = await plotPdf(doc, { window: doc.extents(false), paper: 'A3', landscape: true, scaleN: null, mono: false, lineMm: 0.18, useLw: true, title: { project: 'Entegrasyon', drawing: 'Her şey' } });
  const L = doc.layouts[0];
  const p = await plotPdf(doc.paperDoc(L), { layout: { viewports: L.viewports, modelDoc: doc }, window: [0, 0, 420, 297], paper: 'A3', landscape: true, scaleN: 1, margin: 0, noFrame: true, mono: true, lineMm: 0.2, useLw: false, title: null });
  for (const [tag, bytes] of [['model', m.bytes], ['pafta', p.bytes]]) {
    const f = path.join(tmp, `${tag}.pdf`);
    fs.writeFileSync(f, bytes);
    assert.equal(Buffer.from(bytes.slice(0, 5)).toString('latin1'), '%PDF-');
    assert.equal(pdfPageInfo(bytes).count, 1);
    if (hasPdfinfo()) assert.match(execFileSync('pdfinfo', [f], { stdio: ['ignore', 'pipe', 'pipe'] }).toString(), /Pages:\s+1/);
    if (poppler) execFileSync('pdftotext', [f, '-'], { stdio: ['ignore', 'pipe', 'pipe'] }); // ayrıştırma hatası fırlatır
  }
  if (!poppler) { t.skip('poppler yok: metin denetimleri atlandı (sayfa sayısı denetlendi)'); return; }
  const txt = execFileSync('pdftotext', [path.join(tmp, 'model.pdf'), '-']).toString();
  assert.ok(txt.includes('Şalter odası'), 'stilli yazı PDF metninde');
});

test('elektrik hesap raporu: pano cetveli + eklenti bölümleri (topraklama ağı, fotometri) hatasız', { skip: !poppler && 'poppler yok' }, async () => {
  const st = { rho: 100, Lx: 20, Ly: 10, D: 5, h: 0.5, d: 0.01, nR: 4, Lr: 3, IG: 1000, ts: 0.5, weight: 70, report: true };
  const runs = [{ name: 'Ofis', lum: 'TEST', file: 't.ldt', nLum: 6, phi: 3600, h: 1.95, MF: 0.8, sx: 0.5, sy: 0.5, n: 120, Emin: 210, Eavg: 480, Emax: 610, U0: 0.44 }];
  const project = { ext: {} };
  setHost({ project: () => project, doc: new CadDocument(), unitMm: () => 1 });
  try {
    const pdfText = async (list, tag) => { const f = path.join(tmp, `${tag}.pdf`); fs.writeFileSync(f, await electricalReport(list, { project: 'Entegrasyon' })); return execFileSync('pdftotext', ['-layout', f, '-']).toString(); };
    // eklentiler kayıtlı ama verisi yok: boş "3A. Ek hesaplar" başlığı basılmaz
    const p0 = examplePanel(); p0.name = 'ADP';
    assert.ok(!(await pdfText([p0], 'rapor0')).includes('Ek hesaplar'), 'verisi olmayan eklenti bölümü için boş başlık');
    // eklentilerin kendi anahtarları (extData ile yazdıkları yapı): bilinmeyen anahtara yazılırsa bölüm boş kalır
    const { extData } = await import('../src/ext-api.js');
    const eg = extData('earthgrid', {}); Object.assign(eg, st);
    const ph = extData('photometry', {}); ph.runs = runs;
    const a = examplePanel(); a.name = 'ADP';
    const bytes = await electricalReport([a], { project: 'Entegrasyon' });
    const f = path.join(tmp, 'rapor.pdf');
    fs.writeFileSync(f, bytes);
    const txt = execFileSync('pdftotext', ['-layout', f, '-']).toString();
    assert.ok(txt.includes('Ek hesaplar'), 'eklenti bölüm başlığı');
    assert.ok(!txt.includes('Bölüm oluşturulamadı'), 'eklenti bölümü hata vermemeli');
    assert.ok(txt.includes('IEEE Std 80-2013'), 'topraklama ağı bölümü');
    assert.ok(txt.includes('Fotometrik hesap'), 'fotometri bölümü');
  } finally { setHost(null); }
});
