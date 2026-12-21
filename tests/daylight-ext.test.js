// Gün ışığı eklentisi (src/ext/daylight.js, src/ext/daylightreport.js; Dalga 4 dl-ui). Kabul (plan §3, dl-ui):
//   GUNISIGI/DAYLIGHT kayıtlı, panel oluşur; motor kayıt noktası çalışır (sahte motor); .vcad gidiş-dönüşünde ayarlar
//   korunur (DC matrisi saklanmaz); iklim verisi yokken açık hata; boş veriyle rapor çökmez; web yapısında işçi yüklenir
//   (vite build duman testi). Sahte ana makine: tests/radiosity-ext.test.js deseni. EPW'ler KURGUSALDIR.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { registry, setHost, registerDaylightEngine, daylightEngines, registerWeatherSource } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { roomDF } from '../src/daylight/df.js';
import { parseEpw } from '../src/pv/weather.js';
import { daylightSeries, medianDiffuseIlluminance } from '../src/daylight/epwillum.js';
import '../src/ext/room.js';
import {
  _internal as X, sanitizeSettings, settingsSig, resolveClimate, roomDaylightGeometry, computeRoom, serializeResult, restoreResult, drawingEntities,
  displayField, isoLevels, DEFAULTS, LAYER_COLOR, LAYER_ISO,
} from '../src/ext/daylight.js';
import { buildDaylightModel, buildDaylightPdf, daylightCsv, writeDaylightSection } from '../src/ext/daylightreport.js';
import { tmpDir } from './_env.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pl = (pts, closed = true, extra = {}) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: closed ? 1 : 0, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })), ...extra });

function node(tag, attrs, ...kids) {
  return { tag, attrs: attrs || {}, style: {}, value: attrs?.value ?? '', kids: kids.flat().filter((k) => k != null), textContent: '', className: '',
    replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } };
}
function find(n, pred) {
  if (!n || typeof n !== 'object') return null;
  if (pred(n)) return n;
  for (const k of n.kids || n.items || []) { const r = find(k, pred); if (r) return r; }
  return null;
}
const textOf = (n) => (n == null ? '' : typeof n === 'string' ? n : (n.textContent || '') + (n.kids || []).map(textOf).join(''));
const button = (f, label) => find({ kids: f.items }, (n) => n.tag === 'button' && textOf(n) === label);

function setup({ project = { ext: {} } } = {}) {
  const doc = new CadDocument();
  doc.units = 4; // mm
  const msgs = [], toasts = [], saved = [];
  const ed = {
    doc, sel: new Set(), tool: null, app: { message: (m, bad) => msgs.push([m, !!bad]) },
    run(name) { const n = registry.commands[String(name).toUpperCase()] || name; return registry.actions[n]?.(this, this.app); },
  };
  const H = {
    app: ed.app, editor: ed, get doc() { return doc; }, get modelDoc() { return doc; }, h: node, toast: (m, bad) => toasts.push([m, !!bad]),
    project: () => project, saveProject: () => {}, unitMm: () => 1, renderLayers: () => {}, clicks: [],
    saveBlob: async (name, data) => { saved.push([name, data]); },
    openDlg: (build) => new Promise((resolve) => {
      const f = { items: [], append(...x) { this.items.push(...x.flat().filter((k) => k != null)); } };
      let done = false;
      build(f, (v) => { if (!done) { done = true; resolve(v); } }, () => {});
      H.lastDlg = f;
      const c = H.clicks.shift();
      if (typeof c === 'function') c(f);
      if (!done) { done = true; resolve(null); }
    }),
  };
  setHost(H);
  X.resetFallback();
  return { doc, ed, H, msgs, toasts, project, saved };
}

/** 4 × 5 m oda (mm), H 3 m, güney duvarında 2 × 1,2 m pencere (denizlik 0,9 m), τ verilen */
function addRoom(doc, { tau = 1, rho = {}, window = true } = {}) {
  doc.addEntities('oda', [pl([[0, 0], [4000, 0], [4000, 5000], [0, 5000]], true, { layer: 'E-AYD-ODA', _room: { n: 'Ofis', H: 3, wp: 0.85, rc: 0.7, rw: 0.5, rf: 0.2, ...rho } })]);
  if (window) doc.addEntities('pencere', [pl([[1000, 0], [3000, 0]], false, { layer: 'E-AYD-ODA', _roomop: { k: 'w', s: 0.9, t: 2.1, tau, rho: 0.1 } })]);
}
const rooms = (doc) => X.roomsById(doc);

/** Kurgusal EPW: bütün gündüz saatlerinde DHI 120 W/m², DNI 0 (kapalı gök) */
function flatEpw() {
  const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const head = ['LOCATION,Ornekkent,-,TUR,Kurgusal,000000,39.93,32.86,3.0,900.0', 'DESIGN CONDITIONS,0', 'TYPICAL/EXTREME PERIODS,0', 'GROUND TEMPERATURES,0',
    'HOLIDAYS/DAYLIGHT SAVINGS,No,0,0,0', 'COMMENTS 1,Kurgusal', 'COMMENTS 2,', 'DATA PERIODS,1,1,Data,Sunday, 1/ 1,12/31'];
  const rows = [];
  for (let mo = 1; mo <= 12; mo++) for (let d = 1; d <= DAYS[mo - 1]; d++) for (let hr = 1; hr <= 24; hr++) {
    const day = hr >= 7 && hr <= 18;
    const f = [2023, mo, d, hr, 60, '?9?9?9?9E0?9?9?9?9?9?9?9?9?9?9?9?9?9?9?9*9*9?9?9?9', 15, 8, 44, 91000, 9999, 9999, 300,
      day ? 120 : 0, 0, day ? 120 : 0, 999999, 999999, 999999, 9999, 180, 3.2, 5, 5, 20, 77777, 9, 999999999, 10, 0.1, 0, 88, 0.2, 0, 1];
    rows.push(f.join(','));
  }
  return [...head, ...rows].join('\r\n');
}

// ---------------------------------------------------------------- kayıt ve panel

test('GUNISIGI / DAYLIGHT kayıtlı; rapor komutu, menü, nativeHook, rapor bölümü ve AYDRAPOR katkısı', () => {
  for (const c of ['GUNISIGI', 'GÜNIŞIĞI', 'DAYLIGHT', 'DAYLIGHTFACTOR', 'GUNISIGIRAPOR', 'DAYLIGHTREPORT']) assert.ok(registry.commands[c], c);
  assert.equal(registry.commands.GUNISIGI, 'daylight');
  assert.ok(registry.actions.daylight && registry.actions.daylightreport);
  assert.ok(registry.menu.some((m) => m.kbd === 'GUNISIGI'));
  assert.ok(registry.nativeHooks.some((h) => h.key === 'daylight'));
  assert.ok(registry.lightReportParts.some((p) => p.key === 'daylight'));
  assert.ok(daylightEngines().some((e) => e.id === 'df-fast'), 'yerleşik motor');
  assert.equal(daylightEngines()[0].id, 'df-fast', 'order 0 önce');
});

test('GUNISIGI: oda yoksa açık ileti; oda varsa panel oluşur (motor seçimi, iklim durumu, düğmeler)', async () => {
  const { doc, ed, H, msgs } = setup();
  await ed.run('GUNISIGI');
  assert.match(msgs.at(-1)[0], /önce ODA/);
  addRoom(doc);
  await ed.run('DAYLIGHT');
  const f = H.lastDlg;
  assert.ok(f, 'panel açıldı');
  const txt = textOf({ kids: f.items });
  assert.match(txt, /Gün ışığı faktörü \(GUNISIGI\)/);
  assert.match(txt, /Hızlı DF/);
  assert.match(txt, /İklim verisi yok/, 'iklim durumu açık hata gösterir');
  for (const b of ['Hesapla', 'İptal', 'Yanlış renk çiz', 'Eş-DF eğrileri çiz', 'Rapor (PDF)', 'CSV', 'Kapat']) assert.ok(button(f, b), b);
  assert.match(txt, /Henüz gün ışığı sonucu yok/);
});

test('panelde Hesapla → sonuç tablosu; çizime yanlış renk ve eş-DF', async () => {
  const { doc, ed, H } = setup();
  addRoom(doc, { tau: 1 });
  let pending = null;
  H.clicks.push((f) => { pending = button(f, 'Hesapla').attrs.onclick(); });
  await ed.run('GUNISIGI');
  await pending;
  const f = H.lastDlg;
  const m = X.resultMap(doc);
  assert.equal(m.size, 1);
  const r = [...m.values()][0];
  assert.equal(r.engine, 'df-fast');
  assert.ok(r.stats.count >= 12 && r.stats.mean > 1, `DF ${r.stats.mean}`);
  assert.match(textOf({ kids: f.items }), /Ofis/);
  const before = doc.items.size;
  button(f, 'Yanlış renk çiz').attrs.onclick();
  assert.ok(doc.layers.has(LAYER_COLOR));
  const mid = doc.items.size;
  assert.ok(mid > before, 'SOLID hücreleri ve lejant');
  button(f, 'Eş-DF eğrileri çiz').attrs.onclick();
  assert.ok(doc.layers.has(LAYER_ISO));
  assert.ok(doc.items.size > mid, 'eş-DF eğrileri');
  const isoEnts = [...doc.items.values()].map((it) => it.e).filter((e) => e.layer === LAYER_ISO);
  assert.ok(isoEnts.some((e) => e.type === 'TEXT' && /%$/.test(e.text)), 'eğri etiketi DF %');
  // çizim birimi mm: SOLID'ler oda içinde (0…4000, 0…5000 mm)
  for (const it of doc.items.values()) {
    const e = it.e;
    if (e.layer !== LAYER_COLOR || e.type !== 'SOLID' || e.corner1.x > 4100) continue;
    assert.ok(e.corner1.x >= 400 - 1e-6 && e.corner2.x <= 3600 + 1e-6, 'kenar şeridi 0,5 m dışında hücre yok');
  }
});

// ---------------------------------------------------------------- hesap doğruluğu (hızlı DF ↔ df.js roomDF)

test('hızlı DF motoru: kutu odada df.js roomDF ile aynı (IRC, Littlefair, ızgara değerleri)', async () => {
  const { doc } = setup();
  addRoom(doc, { tau: 0.7 });
  const room = [...rooms(doc).values()][0];
  const S = sanitizeSettings({ border: 0.5, spacing: 0.5 });
  const r = await computeRoom(room, S);
  const ref = roomDF({ width: 4, depth: 5, height: 3, rho: { floor: 0.2, wall: 0.5, ceiling: 0.7, glass: 0.1 }, windows: [{ wall: 'south', u0: 1, u1: 3, z0: 0.9, z1: 2.1, tau: 0.7 }] },
    { spacing: 0.5, border: 0.5, z: 0.85 });
  assert.ok(Math.abs(r.irc - ref.irc) < 1e-9, `IRC ${r.irc} ↔ ${ref.irc}`);
  assert.ok(Math.abs(r.avg - ref.averageDF) < 1e-9, `Littlefair ${r.avg} ↔ ${ref.averageDF}`);
  assert.equal(r.stats.count, ref.df.length);
  // aynı noktalar (hücre merkezi, şerit içi): değerler sıralı olarak eşleşir
  const a = [...r.field.values].filter(Number.isFinite).sort((x, y) => x - y), b = [...ref.df].sort((x, y) => x - y);
  for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-9, `nokta ${i}: ${a[i]} ↔ ${b[i]}`);
  assert.ok(Math.abs(r.stats.mean - ref.stats.mean) < 1e-9);
});

test('geometri: pencere yok → DF 0 ve uyarı; τ = 0 pencere atlanır; iki duvarda pencere uyarısı; şerit çok genişse açık hata', async () => {
  const { doc } = setup();
  addRoom(doc, { window: false });
  let room = [...rooms(doc).values()][0];
  const r = await computeRoom(room, DEFAULTS);
  assert.equal(r.stats.max, 0);
  assert.ok(r.warnings.some((w) => /pencere yok/.test(w)));
  doc.addEntities('p0', [pl([[1000, 0], [2000, 0]], false, { layer: 'E-AYD-ODA', _roomop: { k: 'w', tau: 0 } }), pl([[4000, 1000], [4000, 2000]], false, { layer: 'E-AYD-ODA', _roomop: { k: 'w' } }),
    pl([[1000, 5000], [2000, 5000]], false, { layer: 'E-AYD-ODA', _roomop: { k: 'w' } })]);
  room = [...rooms(doc).values()][0];
  const g = roomDaylightGeometry(room, DEFAULTS);
  assert.equal(g.windows.length, 2, 'τ = 0 atlandı');
  assert.ok(g.warnings.some((w) => /τ = 0/.test(w)));
  assert.ok(g.warnings.some((w) => /2 duvarda/.test(w)));
  assert.throws(() => roomDaylightGeometry(room, { border: 2.6 }), (e) => e.code === 'dl/grid-empty');
});

// ---------------------------------------------------------------- motor kayıt noktası

test('motor kayıt noktası: sahte motor seçilir, işi alır, sonucu kullanılır; geçersiz kayıt ve yinelenen id reddedilir', async () => {
  const { doc, ed, H } = setup();
  addRoom(doc);
  assert.throws(() => registerDaylightEngine({ id: '', run() {} }), /geçersiz id/);
  assert.throws(() => registerDaylightEngine({ id: 'x-bad' }), /run/);
  assert.throws(() => registerDaylightEngine({ id: 'df-fast', run() {} }), /zaten kayıtlı/);
  const jobs = [];
  const off = registerDaylightEngine({
    id: 'test-sahte', label: 'Sahte motor', order: 50,
    run: async (job, ctx) => {
      jobs.push(job);
      ctx.onProgress?.(1, 2);
      const k = job.points.length / 3;
      // DC matrisi gibi büyük ek veri: .vcad'e yazılmamalı
      return { values: Float64Array.from({ length: k }, (_, i) => 1 + (i % 3)), dc: new Float32Array(100000).fill(7), note: 'sahte' };
    },
  });
  try {
    assert.ok(daylightEngines().some((e) => e.id === 'test-sahte'));
    X.store().engine = 'test-sahte';
    let pending = null;
    H.clicks.push((f) => { pending = button(f, 'Hesapla').attrs.onclick(); });
    await ed.run('GUNISIGI');
    await pending;
    assert.equal(jobs.length, 1);
    const job = jobs[0];
    assert.equal(job.room.name, 'Ofis');
    assert.ok(job.points instanceof Float64Array && job.points.length % 3 === 0);
    assert.equal(job.windows.length, 1);
    assert.deepEqual(job.normal, [0, 0, 1]);
    assert.ok(job.irc > 0 && job.geometry.windowArea > 2.39 && job.geometry.windowArea < 2.41);
    const r = [...X.resultMap(doc).values()][0];
    assert.equal(r.engine, 'test-sahte');
    assert.equal(r.stats.min, 1); assert.equal(r.stats.max, 3);
    assert.equal(r.note, 'sahte');
    assert.match(textOf({ kids: H.lastDlg.items }), /Sahte motor/);
    // yanlış sayıda değer → açık hata
    const off2 = registerDaylightEngine({ id: 'test-eksik', run: async () => ({ values: [1, 2] }) });
    const room = [...rooms(doc).values()][0];
    await assert.rejects(computeRoom(room, { engine: 'test-eksik' }), (e) => e.code === 'dl/engine-result');
    off2();
    await assert.rejects(computeRoom(room, { engine: 'yok-boyle' }), (e) => e.code === 'dl/engine');
  } finally { off(); X.store().engine = 'df-fast'; }
  assert.ok(!daylightEngines().some((e) => e.id === 'test-sahte'), 'çıkış işlevi kaydı siler');
});

// ---------------------------------------------------------------- .vcad gidiş-dönüşü

test('.vcad gidiş-dönüşü: ayarlar korunur, sonuç geri yüklenir, motorun ek verisi (DC matrisi) saklanmaz', async () => {
  const project = { ext: {} };
  const { doc } = setup({ project });
  addRoom(doc);
  const S = X.store();
  Object.assign(S, { spacing: 0.4, border: 0.3, maintenance: 0.9, frame: 0.8, obstructionAngle: 15, unit: 'lux', palette: 'cividis', iso: '1; 2', thresholds: [2, 4] });
  S.climate.source = 'manual'; S.climate.manual = '14000';
  const off = registerDaylightEngine({ id: 'test-dc', needsClimate: false, run: async (job) => ({ values: new Float64Array(job.points.length / 3).fill(2.5), dc: new Float32Array(5000).fill(1), sunCoeff: [1, 2, 3] }) });
  try {
    S.engine = 'test-dc';
    const room = [...rooms(doc).values()][0];
    const r = await computeRoom(room, S);
    X.resultMap(doc).set(r.roomId, r);
    // proje (ayarlar) ve belge (sonuçlar) JSON'a yazılıp okunur — .vcad'in iki parçası
    const native = JSON.parse(JSON.stringify(doc.toNative({ panels: project })));
    assert.ok(native.docExt.daylight, 'docExt.daylight yazıldı');
    const raw = JSON.stringify(native.docExt.daylight);
    assert.ok(!/"dc"|sunCoeff/.test(raw), 'DC matrisi / ek veri saklanmaz');
    assert.ok(raw.length < 4000, `küçük kayıt (${raw.length} B)`);
    const doc2 = new CadDocument();
    doc2.loadNative(native, 'kopya.vcad');
    const project2 = { ext: JSON.parse(JSON.stringify(native.panels.ext)) };
    const { H } = setup({ project: project2 });
    void H;
    const S2 = X.store();
    for (const k of ['spacing', 'border', 'maintenance', 'frame', 'obstructionAngle', 'unit', 'palette', 'iso', 'engine']) assert.deepEqual(S2[k], S[k], k);
    assert.deepEqual(S2.thresholds, [2, 4]);
    assert.deepEqual(S2.climate, { source: 'manual', manual: '14000' });
    assert.equal(settingsSig(S2), settingsSig(S));
    const m2 = X.resultMap(doc2);
    assert.equal(m2.size, 1);
    const r2 = [...m2.values()][0];
    assert.equal(r2.roomName, 'Ofis'); assert.equal(r2.engine, 'test-dc');
    assert.ok(Math.abs(r2.stats.mean - 2.5) < 1e-6);
    assert.equal(r2.dc, undefined);
    assert.equal(X.staleReason(r2, rooms(doc2), S2), '', 'aynı oda + aynı ayarlar → geçerli');
    S2.border = 0.1;
    assert.equal(X.staleReason(r2, rooms(doc2), S2), 'hesap ayarları değişti');
  } finally { off(); }
});

test('ayar temizleme: bilinmeyen alan atılır, aralık dışı değer varsayılana döner, oda kimliği prototipe yazmaz', () => {
  const s = sanitizeSettings({ engine: 'kötü id!', sky: 'perez', spacing: -1, maintenance: 2, unit: 'cd', palette: 'yok', thresholds: [0, 'a', 3, 3, 150], extra: 1,
    rooms: JSON.parse('{"__proto__": {"skip": true}, "a1": {"skip": true}, "a2": {"skip": false}}'), climate: { source: 'x', manual: 5 } });
  assert.equal(s.engine, 'df-fast'); assert.equal(s.sky, 'cie-overcast'); assert.equal(s.spacing, 0); assert.equal(s.maintenance, 1);
  assert.equal(s.unit, 'df'); assert.equal(s.palette, 'viridis'); assert.deepEqual(s.thresholds, [3]); assert.equal(s.extra, undefined);
  assert.equal(Object.getPrototypeOf(s.rooms), null); assert.ok(s.rooms.a1.skip); assert.equal(s.rooms.a2, undefined);
  assert.equal({}.skip, undefined);
  assert.deepEqual(s.climate, { source: 'weather', manual: '5' });
  // geçersiz kayıt geri yüklenmez
  assert.equal(restoreResult(null), null);
  assert.equal(restoreResult({ roomId: 'a', field: { nx: 2, ny: 2, v: 'bozuk' } }), null);
});

// ---------------------------------------------------------------- iklim verisi

test('iklim verisi yokken açık hata: lx gösterimi, iklim isteyen motor, elle değer geçersiz', async () => {
  const { doc } = setup();
  addRoom(doc);
  assert.throws(() => resolveClimate({}), (e) => e.code === 'dl/no-climate' && /IKLIMVERISI/.test(e.message));
  assert.throws(() => resolveClimate({ climate: { source: 'manual', manual: 'abc' } }), (e) => e.code === 'dl/manual');
  assert.throws(() => resolveClimate({ climate: { source: 'manual', manual: '-5' } }), (e) => e.code === 'dl/manual');
  const room = [...rooms(doc).values()][0];
  let called = false;
  const off = registerDaylightEngine({ id: 'test-yillik', needsClimate: true, run: async (job) => { called = true; return { values: new Float64Array(job.points.length / 3) }; } });
  try {
    await assert.rejects(computeRoom(room, { engine: 'test-yillik' }), (e) => e.code === 'dl/no-climate');
    assert.equal(called, false, 'motor iklimsiz çalıştırılmaz');
    const r = await computeRoom(room, { engine: 'test-yillik', climate: { source: 'manual', manual: '15000' } });
    assert.equal(called, true); assert.equal(r.stats.max, 0);
    assert.throws(() => displayField(r, { unit: 'lux' }), (e) => e.code === 'dl/no-climate');
    assert.throws(() => drawingEntities([r], { unit: 'lux' }), (e) => e.code === 'dl/no-climate');
  } finally { off(); }
});

test('iklim verisi: IKLIMVERISI serisinden Ev,d,med (dl-climate ile aynı); elle değer; lx gösterimi = DF · Ev,d,med / 100', async () => {
  const { doc } = setup();
  addRoom(doc);
  const w = parseEpw(flatEpw());
  const off = registerWeatherSource(() => ({ id: 'k1', name: 'Ornekkent', weather: w }));
  try {
    const c = resolveClimate({});
    const ref = medianDiffuseIlluminance(daylightSeries(w));
    assert.equal(c.source, 'weather'); assert.equal(c.name, 'Ornekkent');
    assert.ok(c.Evdmed > 0); assert.equal(c.Evdmed, ref.Evdmed);
    const room = [...rooms(doc).values()][0];
    const r = await computeRoom(room, {});
    const df = displayField(r, { unit: 'df' }), lx = displayField(r, { unit: 'lux' });
    for (let i = 0; i < df.values.length; i++) if (Number.isFinite(df.values[i])) assert.ok(Math.abs(lx.values[i] - (df.values[i] * c.Evdmed) / 100) < 1e-9);
    assert.equal(resolveClimate({ climate: { source: 'manual', manual: '12500' } }).Evdmed, 12500);
    assert.ok(isoLevels([lx], { unit: 'lux' }).length > 0, 'lx için otomatik düzeyler');
  } finally { off(); }
});

// ---------------------------------------------------------------- rapor

test('boş veriyle rapor çökmez: model, PDF, CSV, rapor bölümü, GUNISIGIRAPOR', async () => {
  const M = buildDaylightModel({});
  assert.equal(M.empty, true); assert.deepEqual(M.rows, []);
  assert.match(M.climateLine, /İklim verisi yok/);
  const pdf = await buildDaylightPdf(M);
  assert.ok(pdf.length > 500); assert.equal(String.fromCharCode(...pdf.slice(0, 5)), '%PDF-');
  const csv = daylightCsv(M);
  assert.equal(csv.trim().split(/\r\n/).length, 1, 'yalnız başlık');
  assert.equal(buildDaylightModel({ results: [null, {}], settings: null }).rows.length, 0, 'bozuk sonuçlar atlanır');
  // ana makinesiz / sonuçsuz durumda bölüm ve komut
  const { ed, saved } = setup();
  const bytes = await ed.run('GUNISIGIRAPOR');
  assert.ok(bytes.length > 500); assert.equal(saved.length, 1); assert.match(saved[0][0], /gunisigi_raporu\.pdf$/);
  const calls = [];
  const D = { heading: (s) => calls.push(['h', s]), para: (s) => calls.push(['p', s]), table: () => calls.push(['t']), kv: () => calls.push(['kv']) };
  for (const fn of registry.reportSections) fn(D, {});
  assert.ok(!calls.some((c) => c[0] === 'h' && /Gün ışığı/.test(c[1])), 'sonuç yokken proje raporuna bölüm yazılmaz');
  writeDaylightSection(D, M);
  assert.ok(calls.some((c) => c[0] === 'p' && /hesabı yapılmamış/.test(c[1])));
  assert.deepEqual(registry.lightReportParts.find((p) => p.key === 'daylight').assume(), []);
});

test('rapor dolu: tablo satırı, eşik payları, bayat işareti, görüntülü PDF, CSV, proje raporu bölümü, AYDRAPOR kabulü', async () => {
  const { doc, ed, saved } = setup();
  addRoom(doc);
  const room = [...rooms(doc).values()][0];
  const r = await computeRoom(room, X.store());
  X.resultMap(doc).set(r.roomId, r);
  const M = X.currentReportModel(doc);
  assert.equal(M.rows.length, 1);
  assert.equal(M.rows[0].room, 'Ofis');
  assert.deepEqual(M.thresholds, [1, 2, 3]);
  assert.ok(M.references.some((s) => /EN 17037/.test(s)));
  const pdf = await buildDaylightPdf(M, { fields: true });
  assert.ok(pdf.length > 2000);
  const csv = daylightCsv(M);
  const lines = csv.trim().split(/\r\n/);
  assert.equal(lines.length, 2); assert.match(lines[1], /^Ofis;Hızlı DF/);
  assert.equal(lines[0].split(';').length, 9 + 3);
  const calls = [];
  const D = { heading: (s) => calls.push(['h', s]), para: (s) => calls.push(['p', s]), table: (c, rows) => calls.push(['t', rows]), kv: () => {} };
  for (const fn of registry.reportSections) fn(D, {});
  assert.ok(calls.some((c) => c[0] === 'h' && /Gün ışığı faktörü raporu/.test(c[1])));
  const as = registry.lightReportParts.find((p) => p.key === 'daylight').assume();
  assert.equal(as.length, 1); assert.match(as[0], /Ofis: gün ışığı faktörü ortalama/);
  // oda değişince bayat
  for (const it of doc.items.values()) if (it.e._room) it.e._room = { ...it.e._room, H: 3.2 };
  const M2 = X.currentReportModel(doc);
  assert.equal(M2.rows[0].stale, 'oda değişti');
  assert.match(daylightCsv(M2), /Ofis \(bayat\)/);
  await ed.run('GUNISIGIRAPOR');
  assert.equal(saved.length, 1);
});

// ---------------------------------------------------------------- web yapısı: işçi (vite build duman testi)

test('web yapısında işçi yüklenir: vite build df.worker.js\'i ayrı yığın olarak üretir ve yığın ızgara hesaplar', { timeout: 180000 }, async () => {
  const { build } = await import('vite');
  const dir = tmpDir('vc-dl-ui-');
  const entry = path.join(dir, 'entry.js');
  const abs = (p) => pathToFileURL(path.join(ROOT, p)).href;
  fs.writeFileSync(entry, `import { daylightEngines } from ${JSON.stringify(abs('src/ext-api.js'))};\nimport ${JSON.stringify(abs('src/ext/daylight.js'))};\nexport const ids = daylightEngines().map((e) => e.id);\n`);
  const out = path.join(dir, 'dist');
  await build({
    configFile: false, root: dir, logLevel: 'error', publicDir: false,
    worker: { format: 'es' },
    build: { outDir: out, emptyOutDir: true, minify: false, target: 'es2022', rollupOptions: { input: entry, preserveEntrySignatures: 'strict', output: { entryFileNames: 'entry.js' } }, modulePreload: false },
  });
  const files = fs.readdirSync(path.join(out, 'assets')).filter((f) => f.endsWith('.js'));
  const wf = files.find((f) => /^df\.worker-.*\.js$/.test(f));
  assert.ok(wf, `işçi yığını üretildi: ${files.join(', ')}`);
  const main = fs.readFileSync(path.join(out, 'entry.js'), 'utf8') + files.filter((f) => f !== wf).map((f) => fs.readFileSync(path.join(out, 'assets', f), 'utf8')).join('\n');
  assert.ok(main.includes(wf), 'ana yığın işçiyi new URL(...) ile gösterir');
  // işçi yığını kendi başına çalışır: sahte self ile ızgara iletisi → done
  const msgs = [];
  const prev = globalThis.self;
  globalThis.self = { postMessage: (m) => msgs.push(m) };
  try {
    await import(pathToFileURL(path.join(out, 'assets', wf)).href);
    assert.equal(typeof globalThis.self.onmessage, 'function');
    const win = [[1, 0, 0.9], [3, 0, 0.9], [3, 0, 2.1], [1, 0, 2.1]];
    await globalThis.self.onmessage({ data: { id: 1, cmd: 'grid', points: Float64Array.from([2, 1, 0.85, 2, 3, 0.85]), windows: [{ polygon: win }], irc: 0.5, opts: {} } });
    const done = msgs.find((m) => m.type === 'done');
    assert.ok(done, JSON.stringify(msgs.map((m) => m.type)));
    assert.equal(done.result.count, 2);
    assert.ok(done.result.df[0] > done.result.df[1] && done.result.df[1] > 0.5, 'pencereye yakın nokta daha aydınlık');
  } finally { if (prev === undefined) delete globalThis.self; else globalThis.self = prev; }
});
