// Harmonik analizi çıktıları: SVG grafikleri, çizim varlıkları → DXF 2004 (ezdxf recover denetimi + libredwg geri okuma),
// elektrik raporu bölümü (PdfDoc → PDF metni) ve eklenti kayıtları.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { analyze, spectrumSvg, impedanceSvg, harmonicEntities, harmonicsReport, summaryLines, DEFAULTS, LAYER } from '../src/harmonics.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { registry, setHost } from '../src/ext-api.js';
import { ezdxfPython, hasPdftotext, pythonWith, tmpDir, tmpFile } from './_env.js';

const EZPY = ezdxfPython();
const hasEzdxf = !!EZPY;
const hasPoppler = hasPdftotext();

/** Örnek: 1000 kVA / %6 trafo, 300 kvar kondansatör (h_r ≈ 7,45), ideal 6 darbeli sürücü + LED grubu (3. harmonik) */
const sample = () => ({
  ...structuredClone(DEFAULTS), Qc: 300, RX: 0.1, IL: 900, PECR: 0.1, cableOf: 1,
  loads: [
    { name: 'Sürücü <A&B>', n: 2, mode: 'I', I1: 250, cos: 0.95, spec: '6p', pct: {} },
    { name: 'LED', n: 1, mode: 'P', P: 60, cos: 0.9, spec: 'table', pct: { 3: 25, 5: 10, 9: 5 } },
  ],
});

test('SVG grafikleri: geçerli XML, kaçışlı metin, sınır işaretleri ve rezonans çizgisi', () => {
  const r = analyze(sample());
  assert.ok(r.ok, r.errors?.join());
  const s = spectrumSvg(r);
  assert.ok(s.startsWith('<svg xmlns="http://www.w3.org/2000/svg"') && s.endsWith('</svg>'));
  assert.equal((s.match(/<path /g) || []).length, r.rows.filter((x) => x.I > 0).length); // her harmonik için bir çubuk
  assert.ok(s.includes('IEEE 519 bireysel sınır'));
  assert.ok(!/NaN|undefined|Infinity/.test(s));
  const z = impedanceSvg(r, { theme: 'light' });
  assert.ok(z.includes('h_r = 7,45'), 'rezonans işareti');
  assert.ok(z.includes('fill="#ffffff"'), 'açık tema arka planı');
  assert.ok(!/NaN|undefined/.test(z));
  // ezdxf yoksa bile XML ayrıştırması python ile yapılabilir mi? (yalnız python varsa)
  // (SVG'ler komut satırı yerine geçici dosyadan okunur: Windows'ta argüman uzunluğu sınırı — ENAMETOOLONG)
  const PYX = pythonWith('xml.dom.minidom');
  if (PYX) {
    const dir = tmpDir('vc-harm-svg-');
    const fa = path.join(dir, 's.svg'), fb = path.join(dir, 'z.svg');
    fs.writeFileSync(fa, s); fs.writeFileSync(fb, z);
    const ok = execFileSync(PYX, ['-I', '-c', 'import sys,xml.dom.minidom as m\nfor a in sys.argv[1:]: m.parse(a)\nprint("ok")', fa, fb]).toString().trim();
    fs.rmSync(dir, { recursive: true, force: true });
    assert.equal(ok, 'ok');
  }
});

test('Çizim varlıkları: türler, katman ve özet metni', () => {
  const r = analyze(sample());
  const ents = harmonicEntities(r, { at: [1000, 2000], th: 2.5 });
  const types = {};
  for (const e of ents) types[e.type] = (types[e.type] || 0) + 1;
  assert.equal(types.MTEXT, 1);
  assert.ok(types.LWPOLYLINE >= 4 && types.LINE > 20 && types.TEXT > 40, JSON.stringify(types));
  assert.ok(ents.every((e) => e.layer === LAYER));
  const mt = ents.find((e) => e.type === 'MTEXT');
  assert.ok(mt.text.startsWith('HARMONİK ANALİZİ\\P'));
  assert.ok(mt.text.includes('THDi = %'));
  for (const e of ents) for (const p of [e.startPoint, e.endPoint, e.insertionPoint, ...(e.vertices || [])]) if (p) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y), JSON.stringify(e).slice(0, 120));
  assert.equal(summaryLines({ ...r, ieee: { ...r.ieee, missing: [], tddOk: false } }).length, 5);
  assert.ok(summaryLines(analyze({ ...sample(), Qc: '', IL: 900, loads: [{ name: 'A', n: 1, mode: 'I', I1: 60, cos: 1, spec: '12p', pct: {} }] })).some((s) => /^IEEE 519: KONTROL EDİLEMEDİ/.test(s)), 'S"kQ girilmedi: çizimdeki not olumlu okunmaz');
});

test('DXF 2004: ezdxf recover denetimi 0 hata ve libredwg ile geri okuma', { skip: !hasEzdxf && 'ezdxf yok' }, async () => {
  const r = analyze(sample());
  const doc = new CadDocument();
  doc.addLayer(LAYER, '#ff7fbf');
  const ents = harmonicEntities(r, { at: [0, 0], th: 250 });
  doc.addEntities('harmonik', ents);
  const txt = writeDxf2004(doc);
  const file = tmpFile(`voltcad-harmonics-${process.pid}.dxf`);
  fs.writeFileSync(file, txt, 'latin1');
  const py = `import sys,json
from ezdxf import recover
doc, auditor = recover.readfile(sys.argv[1])
msp = doc.modelspace()
c = {}
for e in msp: c[e.dxftype()] = c.get(e.dxftype(), 0) + 1
print(json.dumps({"ver": doc.dxfversion, "errors": [str(x.message) for x in auditor.errors], "types": c,
  "layers": [l.dxf.name for l in doc.layers], "mtext": [e.plain_text() for e in msp.query("MTEXT")]}))`;
  const res = JSON.parse(execFileSync(EZPY, ['-c', py, file]).toString());
  fs.rmSync(file, { force: true });
  const want = {};
  for (const e of ents) want[e.type] = (want[e.type] || 0) + 1;
  assert.equal(res.ver, 'AC1018');
  assert.deepEqual(res.errors, []);
  assert.deepEqual(res.types, want);
  assert.ok(res.layers.includes(LAYER));
  assert.ok(res.mtext[0].includes('HARMONİK ANALİZİ') && res.mtext[0].includes('Ω'), res.mtext[0]);
  // libredwg (projenin okuyucusu) ile geri okuma
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  const raw = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const d2 = new CadDocument();
  d2.load({ header: raw.header, layers: raw.tables.LAYER.entries, ltypes: raw.tables.LTYPE.entries, blocks: raw.tables.BLOCK_RECORD.entries, entities: raw.entities }, 'geri.dxf');
  const back = {};
  for (const it of d2.items.values()) back[it.e.type] = (back[it.e.type] || 0) + 1;
  assert.deepEqual(back, want);
  const mt = [...d2.items.values()].find((it) => it.e.type === 'MTEXT').e;
  assert.ok(String(mt.text).includes('THDi = %'), mt.text);
  assert.ok([...d2.items.values()].every((it) => it.e.layer === LAYER));
});

test('Rapor bölümü: PdfDoc ile PDF metni ve uygunsuzluk listesi', { skip: !hasPoppler && 'poppler yok' }, async () => {
  const D = new PdfDoc({ header: 'VoltCAD — harmonik' });
  const issues = [];
  const r = harmonicsReport(D, sample(), { issues });
  assert.ok(r.ok);
  const file = tmpFile(`voltcad-harmonics-${process.pid}.pdf`);
  fs.writeFileSync(file, await D.build());
  const txt = execFileSync('pdftotext', ['-layout', file, '-']).toString();
  fs.rmSync(file, { force: true });
  for (const s of ['Harmonik analizi', 'IEEE 519', 'Paralel rezonans', 'FHL', 'Imax(pu)', 'Ek E', 'Kabuller', 'Harmonik akım spektrumu', 'teoriktir'])
    assert.ok(txt.includes(s), `eksik: ${s}`);
  assert.ok(issues.some((t) => t.includes('rezonans')), issues.join(' | '));
  assert.ok(issues.some((t) => t.includes('TDD')), issues.join(' | '));
  // hatalı girdi
  const D2 = new PdfDoc();
  const iss2 = [];
  harmonicsReport(D2, { Un: 400, src: 'sk', Sk: '', loads: [] }, { issues: iss2 });
  assert.equal(iss2.length, 1);
});

test('Eklenti kayıtları: Hesap türü, komutlar, menü, araç ve yalnız işaretliyse rapor', async () => {
  const before = registry.reportSections.length;
  await import('../src/ext/harmonics.js');
  assert.equal(registry.reportSections.length, before + 1);
  assert.ok(registry.calcs.some((c) => c.key === 'harmonics'));
  for (const a of ['HARMONIK', 'HARMONİK', 'HARMONICS', 'THD']) assert.equal(registry.commands[a], 'harmonics');
  assert.ok(registry.actions.harmonics && registry.tools.harmonicsplace);
  assert.ok(registry.menu.some((m) => m.kbd === 'HARMONIK'));
  const section = registry.reportSections[before];
  const proj = { list: [], ext: {} };
  setHost({ project: () => proj });
  const log = [];
  const rec = { heading: (t) => log.push(['h', t]), para: (t) => log.push(['p', t]), kv: () => log.push(['kv']), table: () => log.push(['t']), text() {}, rect() {}, line() {}, ensure() {}, space() {}, ml: 20, cw: 175, y: 250 };
  section(rec, { issues: [] });
  assert.equal(log.length, 0); // veri yok
  proj.ext.harmonics = { ...sample(), report: false };
  section(rec, { issues: [] });
  assert.equal(log.length, 0); // işaretli değil
  proj.ext.harmonics.report = true;
  const issues = [];
  section(rec, { issues });
  assert.match(log[0][1], /Harmonik analizi/);
  assert.ok(issues.length >= 1);
  setHost(null);
});
