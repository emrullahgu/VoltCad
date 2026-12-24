// İkinci inceleme bulguları: kaydı olmayan FV modülleri metrajda, 800 V evirici AC SPD'si, ayrı saat sütunlu 15 dk yük
// profili, baştaki boş satırlı LM-63-2019 dosyası. Veriler kurgusaldır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { parseIes } from '../src/photometry.js';
import { parsePhotometryEx, addFile, typesFromLibrary } from '../src/light/phfile.js';
import { prepareScene, illuminanceAt } from '../src/light/illum.js';
import { sceneSignature, sceneScale } from '../src/light/radiosity.js';
import { typesFingerprint, hashStr } from '../src/light/scenes.js';
import { acSide, ELEC_DEFAULTS } from '../src/pv/elecdesign.js';
import { parseLoadCsv } from '../src/pv/selfuse.js';
import * as pvl from '../src/ext/pvlayout.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';

test('GES metrajı: yerleşim kaydı silinmiş / projesiz DXF modülleri ve MINSERT dizileri kaybolmaz', () => {
  const doc = new CadDocument(), project = { list: [], ext: {} };
  setHost({ editor: { doc, sel: new Set() }, renderer: { request() {} }, doc, modelDoc: doc, project: () => project, saveProject() {}, unitMm: () => 1000, toast() {}, h: () => ({}), renderLayers() {} });
  const L = pvl.newLayout({ boundary: [[0, 0], [30, 0], [30, 20], [0, 20]], obstacles: [], paths: [] });
  const n = pvl.placeLayout(doc, L).res.layout.totals.modules;
  assert.ok(n > 0);
  const free = (ls) => pvl.pvBoq(doc, ls).rows.find((r) => r.item === 'FV modülü (yerleşim kaydı olmayan)')?.qty ?? 0;
  assert.equal(free([L]), 0);
  assert.equal(free([]), n); // skipBlocks bu bloğu genel metrajdan da çıkarır: burada sayılmazsa hiç görünmez
  const m = doc.order.map((id) => doc.items.get(id).e).find((e) => e.type === 'INSERT');
  doc.addEntities('dizi', [{ ...structuredClone(m), uid: undefined, pvLayout: undefined, columnCount: 4, rowCount: 3, columnSpacing: 2, rowSpacing: 3 }]);
  assert.equal(free([L]), 12);
});

test('GESDC: 800 V eviricide AC SPD Uc sınırı 1,1·800/√3 = 508,1 V (275 V SPD uygun değil); 400 V\'ta 253 V kalır', () => {
  const run = (inv, ac = {}) => acSide(inv, 1, { ...ELEC_DEFAULTS.ac, spd: { type: '2', Uc: 275, Up: 1.5 }, ...ac }, { lps: false }).spd;
  const uc = (s) => s.checks.find((c) => c.code === 'PVE.AC.SPD.UC');
  const hv = run({ Pac_max_W: 250000, Vac_V: 800, phases: 3 });
  assert.ok(Math.abs(hv.UcMin - 508.07) < 0.01, String(hv.UcMin)); assert.equal(uc(hv).ok, false);
  assert.ok(Math.abs(run({ Pac_max_W: 250000, Vac_V: 800, phases: 3 }, { sys: 'IT' }).UcMin - 800) < 1e-6);
  for (const inv of [{ Pac_max_W: 50000, Vac_V: 400, phases: 3 }, { Pac_max_W: 50000, phases: 3 }, { Pac_max_W: 5000, Vac_V: 230, phases: 1 }]) {
    const s = run(inv); assert.ok(Math.abs(s.UcMin - 253) < 1e-9); assert.equal(uc(s).ok, true);
  }
});

test('yük profili: tarih ve saat ayrı sütunda, 15 / 30 dk adım; "24:00" gün sonudur; saat numarası eskisi gibi', () => {
  const p2 = (x) => String(x).padStart(2, '0');
  for (const step of [15, 30]) {
    const k = 1440 / step, rows = Array.from({ length: k }, (_, i) => `01.02.2023;${p2(Math.floor((i * step) / 60))}:${p2((i * step) % 60)};${i < k / 24 ? 2 : 1}`);
    const r = parseLoadCsv(`Tarih;Saat;kWh\n${rows.join('\n')}`, { tz: 3 });
    assert.equal(r.n, 24); assert.equal(r.t[0], Date.UTC(2023, 0, 31, 21));
    assert.equal(r.values[0], (2 * 60) / step); assert.equal(r.values[23], 60 / step);
  }
  const e = parseLoadCsv(`Tarih;Saat;kWh\n${Array.from({ length: 24 }, (_, i) => `01.02.2023;${p2(i + 1)}:00;1`).join('\n')}`, { tz: 0 });
  assert.equal(e.t[23], Date.UTC(2023, 1, 2));
  const h = parseLoadCsv(`Tarih;Saat;kWh\n${Array.from({ length: 24 }, (_, i) => `01.02.2023;${i};1`).join('\n')}`, { tz: 0 });
  assert.equal(h.t[7], Date.UTC(2023, 1, 1, 7)); assert.equal(h.annual_kWh, 24);
  assert.throws(() => parseLoadCsv('Tarih;Saat;kWh\n01.02.2023;xx;1\n01.02.2023;yy;1'), /Zaman okunamadı/);
});

test('LM-63-2019: baştaki boş satır / BOM sürüm satırını gizlemez, dosya türü kodu (1,1) şiddeti çarpmaz', () => {
  const s = 'IES:LM-63-2019\r\n[TEST] x\r\nTILT=NONE\r\n1 1000 1 3 1 1 2 0.3 1.2 0\r\n1 1.10000 10\r\n0 45 90\r\n0\r\n100 50 0\r\n';
  for (const pre of ['', '\r\n', '﻿\r\n \r\n', '\n\n']) for (const f of [parseIes, parsePhotometryEx]) assert.deepEqual(f(pre + s, 'a.ies').planes[0].v, [100, 50, 0]);
  // başlıksız (1986) dosyada balast-lamba faktörü uygulanmaya devam eder
  assert.ok(Math.abs(parseIes(`\n${s.replace(/^.*\r\n/, '')}`).planes[0].v[0] - 110) < 1e-9);
});

test('radyozite imzası: aynı tip koduyla başka fotometri dosyası / ışık yayan alan çözümü bayatlatır; yalnız MF ölçeklenir', () => {
  const mk = (hash, I, { L = 0.6, MF = 0.8 } = {}) => sceneSignature(prepareScene([{ x: 1, y: 1, z: 3, typeId: 'A' }],
    [{ id: 'A', hash, ph: { sym: 'rot', planes: [{ a: 0, v: [I, 0] }], pa: [0], gAngles: [0, 90], Imax: I, info: {} }, emitL: L, emitW: 0.6 }], { MF }));
  const a = mk('a', 100);
  assert.equal(sceneScale(a, mk('a', 100)), 1);
  assert.ok(Math.abs(sceneScale(a, mk('a', 100, { MF: 0.4 })) - 0.5) < 1e-12);
  assert.equal(sceneScale(a, mk('b', 900)), null);
  assert.equal(sceneScale(a, mk('a', 100, { L: 1.5 })), null);
  assert.equal(sceneScale(mk(undefined, 100), mk(undefined, 900)), null); // dosyasız (örnek) tip
});

test('sahne tipi parmak izi: dosyadan okunan ışık yayan alanda eksen kuralı sürümü vardır, elle girilen alanda yoktur', () => {
  const S = (emitL, emitW) => ({ types: [{ id: 'A', hash: 'h', phi: '', lampSet: 0, Hm: '', c0: 0, emitL, emitW }], blockMap: {}, params: {} });
  const old = (s) => hashStr(JSON.stringify({ types: s.types, blockMap: {}, defType: '' })); // önceki sürümün parmak izi
  assert.notEqual(typesFingerprint(S('', '')), old(S('', '')));
  assert.equal(typesFingerprint(S(1.2, 0.1)), old(S(1.2, 0.1)));
});

test('uzun EULUMDAT armatür: yakın noktada E, çizgi kaynak integraliyle %0,5 içinde (boy C90–C270)', () => {
  const li = ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map((g) => (g <= 90 ? 318 * Math.cos((g * Math.PI) / 180) : 0))], flux: 4000 }).split('\r\n');
  li[15] = '1500'; li[16] = '100';
  const lib = { types: [] };
  lib.types.push({ id: 'A', hash: addFile(lib, 'a.ldt', li.join('\r\n')) });
  const { types } = typesFromLibrary(lib);
  for (const h of [1, 1.5, 2]) {
    let s = 0; const n = 4000;
    for (let i = 0; i < n; i++) { const y = 1.5 * ((i + 0.5) / n - 0.5), d2 = 0.75 ** 2 + y * y + h * h; s += (1272 * h * h) / d2 / d2 / n; }
    const E = illuminanceAt(prepareScene([{ x: 0, y: 0, z: h, typeId: 'A' }], types, {}), [0.75, 0, 0], 'Eh');
    assert.ok(Math.abs(E / s - 1) < 0.005, `h ${h}: ${E} / ${s}`);
  }
});
