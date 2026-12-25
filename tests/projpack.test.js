// Ü8A tek tık proje dosyası: PDF birleştirici (src/pdfmerge.js), paketleyici (src/projpack.js) ve PROJEPAKET bölümleri (src/ext/projpack.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { buildPdf } from '../src/pdf.js';
import { parsePdf, mergePdfs, pdfPageCount, rawValue } from '../src/pdfmerge.js';
import { selectedParts, mergePartPref, buildProjectPackage, placeFiles, safeName, sectionDir, indexCsv, indexRows, sha256Hex, PACK_SCHEMA } from '../src/projpack.js';
import { CadDocument } from '../src/document.js';
import { newPanel } from '../src/panel.js';
import { registry, setHost, registerPackPart } from '../src/ext-api.js';

const latin = (u8) => Buffer.from(u8).toString('latin1');
async function mkPdf(n, title) {
  const D = new PdfDoc({ title, header: title });
  for (let i = 0; i < n; i++) { if (i) D.newPage(); D.bookmark(`${title} ${i + 1}`); D.heading(`${title} — ${i + 1}`); D.para('Çğış ÖÜ deneme'); }
  return D.build();
}

test('parsePdf: VoltCAD PDF sayfaları, katalog ve sayfa ağacı', async () => {
  const P = parsePdf(await mkPdf(3, 'A'));
  assert.equal(P.pages.length, 3);
  assert.ok(P.objects.has(P.root));
  assert.equal(pdfPageCount(new Uint8Array([1, 2, 3])), null);
  assert.throws(() => parsePdf(new TextEncoder().encode('merhaba')), /PDF/);
});

test('rawValue: sözlük, dizi, başvuru ve ad değerleri', () => {
  const d = '<< /Type /Page /Resources << /Font << /F1 3 0 R >> >> /MediaBox [0 0 595 842] /Parent 2 0 R /Rotate 90 >>';
  assert.equal(rawValue(d, 'Resources'), '<< /Font << /F1 3 0 R >> >>');
  assert.equal(rawValue(d, 'MediaBox'), '[0 0 595 842]');
  assert.equal(rawValue(d, 'Parent'), '2 0 R');
  assert.equal(rawValue(d, 'Rotate'), '90');
  assert.equal(rawValue(d, 'CropBox'), null);
});

test('mergePdfs: sayfa sırası, başlangıçlar, ana hat ve iç bağlantı', async () => {
  const a = await mkPdf(2, 'A'), b = await mkPdf(3, 'B');
  const m = mergePdfs([{ bytes: a, title: 'Birinci' }, { bytes: b, title: 'İkinci' }], { title: 'Birleşik', links: [{ page: 0, rect: [10, 10, 100, 30], dest: 4 }, { page: 0, rect: [0, 0, 1, 1], dest: 99 }] });
  assert.deepEqual(m.starts, [0, 2]);
  assert.equal(m.pageCount, 5);
  const P = parsePdf(m.bytes);
  assert.equal(P.pages.length, 5);
  const s = latin(m.bytes);
  assert.match(s, /\/Outlines \d+ 0 R \/PageMode \/UseOutlines/);
  assert.equal((s.match(/\/Subtype \/Link/g) || []).length, 1, 'geçersiz hedefli bağlantı atlanır');
  // her sayfanın üstü yeni sayfa ağacı
  for (const no of P.pages) assert.match(P.objects.get(no).dict, /\/Parent 2 0 R/);
  // bağlantı 5. sayfayı hedefler
  const link = [...P.objects.values()].find((o) => /\/Subtype \/Link/.test(o.dict));
  assert.match(link.dict, new RegExp(`/Dest \\[${P.pages[4]} 0 R`));
  // içerik akışları bozulmadan taşınır (uzunluk doğru)
  for (const no of P.pages) { const c = /\/Contents (\d+) 0 R/.exec(P.objects.get(no).dict); assert.ok(P.objects.get(+c[1]).stream.length > 0); }
});

test('mergePdfs: iç içe sayfa ağacından miras öznitelikler sayfaya kopyalanır', () => {
  const enc = new TextEncoder();
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 200 100] >>',
    '<< /Type /Pages /Parent 2 0 R /Kids [4 0 R] /Count 1 /Resources << /Font << /F1 6 0 R >> >> >>',
    '<< /Type /Page /Parent 3 0 R /Contents 5 0 R >>',
    null,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let s = '%PDF-1.4\n';
  const off = [];
  objs.forEach((o, i) => {
    off[i + 1] = s.length;
    if (o) s += `${i + 1} 0 obj\n${o}\nendobj\n`;
    else { const st = 'BT /F1 12 Tf 10 10 Td (x) Tj ET'; s += `${i + 1} 0 obj\n<< /Length 12 0 R >>\nstream\n${st}\nendstream\nendobj\n12 0 obj\n${st.length}\nendobj\n`; }
  });
  s += `trailer\n<< /Size 13 /Root 1 0 R >>\nstartxref\n0\n%%EOF\n`;
  const m = mergePdfs([{ bytes: enc.encode(s), title: 'X' }]);
  const P = parsePdf(m.bytes);
  const pg = P.objects.get(P.pages[0]).dict;
  assert.match(pg, /\/MediaBox \[0 0 200 100\]/);
  assert.match(pg, /\/Resources << \/Font << \/F1 \d+ 0 R >> >>/);
  const c = /\/Contents (\d+) 0 R/.exec(pg);
  assert.equal(latin(P.objects.get(+c[1]).stream), 'BT /F1 12 Tf 10 10 Td (x) Tj ET');
});

test('mergePdfs: şifreli ve nesne akışlı PDF reddedilir', () => {
  const enc = new TextEncoder();
  const base = '%PDF-1.5\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n';
  assert.throws(() => parsePdf(enc.encode(base + 'trailer\n<< /Root 1 0 R /Encrypt 9 0 R >>\nstartxref\n0\n%%EOF')), /Şifreli/);
  assert.throws(() => parsePdf(enc.encode(base + '3 0 obj\n<< /Type /ObjStm /N 1 /First 4 /Length 3 >>\nstream\nabc\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\nstartxref\n0\n%%EOF')), /akışlı/);
});

test('safeName ve bölüm klasörleri ASCII', () => {
  assert.equal(safeName('Yılmaz Konutu: Ğ/Ş*Ü.pdf'), 'Yilmaz_Konutu_G_S_U.pdf');
  assert.equal(safeName('   '), 'dosya');
  assert.equal(sectionDir('drawing'), '01_Cizim');
  assert.equal(sectionDir('bilinmeyen'), '07_Diger');
  for (const k of ['drawing', 'sheets', 'calc', 'reports', 'boq', 'revisions', 'other']) assert.match(sectionDir(k), /^0\d_[A-Za-z0-9_.-]+$/);
});

test('placeFiles: bölüm sırası, aynı ad çakışması, PDF tanıma', async () => {
  const pdf = await mkPdf(1, 'P');
  const pl = placeFiles([
    { section: 'boq', name: 'metraj.csv', data: 'a' },
    { section: 'drawing', name: 'çizim.dxf', data: '0\nEOF\n' },
    { section: 'boq', name: 'metraj.csv', data: 'b' },
    { section: 'xyz', name: 'rapor.pdf', data: pdf },
    { section: 'calc', name: '', data: 'yok sayılır' },
  ]);
  assert.deepEqual(pl.map((p) => p.path), ['01_Cizim/cizim.dxf', '05_Metraj_ve_kesif/metraj.csv', '05_Metraj_ve_kesif/metraj_2.csv', '07_Diger/rapor.pdf']);
  assert.deepEqual(pl.map((p) => p.isPdf), [false, false, false, true]);
  assert.equal(pl[0].kind, 'DXF');
});

test('buildProjectPackage: ZIP yapısı, manifest SHA-256, dizin CSV ve birleşik PDF sayfa aralıkları', async () => {
  const files = [
    { section: 'calc', name: 'hesap.pdf', data: await mkPdf(3, 'Hesap'), title: 'Elektrik hesap raporu' },
    { section: 'drawing', name: 'cizim.dxf', data: '0\nSECTION\n0\nEOF\n', title: 'Çizim' },
    { section: 'sheets', name: 'paftalar.pdf', data: await mkPdf(2, 'Pafta'), title: 'Paftalar' },
    { section: 'other', name: 'bozuk.pdf', data: new TextEncoder().encode('%PDF-1.4\nbozuk') },
  ];
  const r = await buildProjectPackage({ meta: { project: 'Yılmaz Konutu', date: '2026-12-22' }, files, revisions: [{ rev: 'A', date: '2026-12-01', desc: 'İlk' }, { rev: 'B', date: '2026-12-20', desc: 'Pano' }], mtime: new Date(2026, 11, 22) });
  assert.equal(r.zipName, 'Yilmaz_Konutu_proje_dosyasi.zip');
  assert.equal(r.warnings.length, 1, 'bozuk PDF birleşik PDF dışında kalır');
  const z = unzipSync(r.zip);
  for (const k of ['00_DIZIN.pdf', '00_DIZIN.csv', 'manifest.json', '01_Cizim/cizim.dxf', '02_Paftalar/paftalar.pdf', '03_Hesaplar/hesap.pdf', '07_Diger/bozuk.pdf', r.pdfName]) assert.ok(z[k], k);
  const man = JSON.parse(strFromU8(z['manifest.json']));
  assert.equal(man.schema, PACK_SCHEMA);
  assert.equal(man.files.length, 4);
  const dxf = man.files.find((f) => f.path === '01_Cizim/cizim.dxf');
  assert.equal(dxf.sha256, await sha256Hex(z['01_Cizim/cizim.dxf']));
  assert.equal(man.combinedPdf.name, r.pdfName);
  // birleşik PDF: kapak + dizin (2 s.) + pafta (2) + hesap (3)
  const P = parsePdf(r.pdf);
  assert.equal(P.pages.length, 2 + 2 + 3);
  const rows = Object.fromEntries(r.rows.map((x) => [x.path, x]));
  assert.deepEqual([rows['02_Paftalar/paftalar.pdf'].from, rows['02_Paftalar/paftalar.pdf'].to], [3, 4]);
  assert.deepEqual([rows['03_Hesaplar/hesap.pdf'].from, rows['03_Hesaplar/hesap.pdf'].to], [5, 7]);
  assert.equal(rows['07_Diger/bozuk.pdf'].from, null);
  // dizinden pafta ve hesap sayfalarına iki iç bağlantı
  const s = latin(r.pdf);
  assert.equal((s.match(/\/Subtype \/Link/g) || []).length, 2);
  const csv = strFromU8(z['00_DIZIN.csv']);
  assert.match(csv, /03_Hesaplar\/hesap\.pdf/);
  assert.match(csv, /5–7/);
});

test('buildProjectPackage: yalnız ZIP (birleşik PDF yok) ve yalnız PDF', async () => {
  const files = [{ section: 'calc', name: 'h.pdf', data: await mkPdf(1, 'H') }];
  const a = await buildProjectPackage({ meta: { project: 'P' }, files, combined: false });
  assert.equal(a.pdf, null);
  assert.equal(a.rows[0].from, null);
  assert.ok(!Object.keys(unzipSync(a.zip)).some((k) => /proje_dosyasi\.pdf$/.test(k)));
  const b = await buildProjectPackage({ meta: { project: 'P' }, files, zip: false });
  assert.equal(b.zip, null);
  assert.equal(parsePdf(b.pdf).pages.length, 3);
});

test('dizin uzayınca sayfa numaraları kayar (çok dosyalı paket)', async () => {
  const one = await mkPdf(1, 'X');
  const files = Array.from({ length: 60 }, (_, i) => ({ section: 'reports', name: `r${i}.pdf`, data: one, title: `Rapor ${i}` }));
  const r = await buildProjectPackage({ meta: { project: 'Büyük' }, files, zip: false });
  const P = parsePdf(r.pdf);
  const idxPages = P.pages.length - 60;
  assert.ok(idxPages >= 3, 'kapak + çok sayfalı dizin');
  assert.equal(r.rows[0].from, idxPages + 1);
  assert.equal(r.rows[59].from, idxPages + 60);
});

test('indexCsv ve indexRows', () => {
  const rows = indexRows([{ path: '01_Cizim/a.dxf', section: 'drawing', title: 'A; "b"', kind: 'DXF', bytes: new Uint8Array(3) }]);
  const csv = indexCsv(rows, { project: 'P' });
  assert.match(csv, /"A; ""b"""/);
  assert.equal(rows[0].size, 3);
});

test('PROJEPAKET: yerleşik bölümler sahte uygulama nesnesiyle paket üretir', async () => {
  const { makePackage, packParts, packContext } = await import('../src/ext/projpack.js');
  const doc = new CadDocument();
  doc.addEntities('x', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1000, y: 500, z: 0 } }]);
  const pn = newPanel(); pn.name = 'ADP';
  pn.circuits = [{ no: 1, desc: 'Aydınlatma', P: 1000, phase: '1F', cable: 'NYM 3x1,5', L: 20, In: 10, curve: 'B', type: 'light' }];
  const proj = { list: [pn], meta: { project: 'Test Konutu', author: 'Mühendis' } };
  setHost({ modelDoc: doc, project: () => proj, vcadData: () => doc.toNative({ panels: proj, app: 'VoltCAD' }), unitMm: () => 1, app: { fileName: 'test.dxf' } });
  try {
    const ctx = packContext();
    assert.equal(ctx.meta.project, 'Test Konutu');
    const av = Object.fromEntries(packParts(ctx).map((x) => [x.part.key, x.ok]));
    assert.equal(av.dxf, true); assert.equal(av.vcad, true); assert.equal(av.elreport, true); assert.equal(av.boq, true);
    assert.equal(av.revisions, false, 'revizyon kaydı yok');
    const r = await makePackage({ keys: ['dxf', 'vcad', 'sheets', 'elreport', 'boq'] });
    assert.deepEqual(r.warnings, []);
    const z = unzipSync(r.zip);
    const names = Object.keys(z);
    assert.ok(names.includes('01_Cizim/test.dxf'));
    assert.ok(names.includes('01_Cizim/test.vcad'));
    assert.ok(names.includes('02_Paftalar/test_paftalar.pdf'));
    assert.ok(names.includes('03_Hesaplar/test_hesap_raporu.pdf'));
    assert.ok(names.includes('05_Metraj_ve_kesif/test_metraj.csv'));
    assert.ok(names.includes('05_Metraj_ve_kesif/test_metraj.xlsx'));
    assert.match(strFromU8(z['01_Cizim/test.dxf']), /SECTION/);
    assert.ok(parsePdf(r.pdf).pages.length >= 4);
    // eklenti bölümü (ör. ön kontrol birimi) aynı anahtarla yerine geçer
    registerPackPart({ key: 'zz-test', label: 'Test', section: 'other', build: async () => [{ name: 'not.txt', data: 'merhaba' }] });
    registerPackPart({ key: 'zz-test', label: 'Test 2', section: 'other', build: async () => [{ name: 'not2.txt', data: 'merhaba' }] });
    assert.equal(registry.packParts.filter((p) => p.key === 'zz-test').length, 1);
    const r2 = await makePackage({ keys: ['zz-test'], combined: false });
    assert.ok(unzipSync(r2.zip)['07_Diger/not2.txt']);
  } finally {
    registry.packParts = registry.packParts.filter((p) => p.key !== 'zz-test');
    setHost(null);
  }
});

test('buildPdf çıktısı ile birleşik PDF sürüm başlığı', async () => {
  const pg = { W: 100, H: 100, stream: { data: new TextEncoder().encode('0 0 m 10 10 l S'), filter: '' } };
  const m = mergePdfs([{ bytes: buildPdf([pg], 'a') }, { bytes: buildPdf([pg, pg], 'b') }]);
  assert.match(latin(m.bytes.subarray(0, 9)), /^%PDF-1\.4/);
  assert.equal(parsePdf(m.bytes).pages.length, 3);
});

test('parsePdf: akış uzunluğundan sonra endstream gelmiyorsa reddedilir (doğrudan ve dolaylı)', () => {
  const mk = (len, extra = '') => new TextEncoder().encode(`%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n3 0 obj\n<< /Length ${len} >>\nstream\nabcdef\nendstream\nendobj\n${extra}trailer\n<< /Root 1 0 R >>\nstartxref\n0\n%%EOF`);
  assert.equal(latin(parsePdf(mk(6)).objects.get(3).stream), 'abcdef');
  assert.throws(() => parsePdf(mk(2)), /uzunlu/);
  assert.equal(latin(parsePdf(mk('123 0 R', '123 0 obj\n6\nendobj\n')).objects.get(3).stream), 'abcdef');
  assert.throws(() => parsePdf(mk('123 0 R', '123 0 obj\n3\nendobj\n')), /uzunlu/);
  assert.throws(() => parsePdf(mk('123 0 R')), /uzunlu/);
});

test('bölüm tercihi: sonradan uygun olan ve yeni kayıtlı bölüm varsayılanıyla gelir', () => {
  const P = (key, ok, defaultOn) => ({ part: { key, defaultOn }, ok });
  const first = [P('dxf', true, true), P('boq', true, true), P('book', true, false), P('revisions', false, true)];
  assert.deepEqual([...selectedParts(first, {})], ['dxf', 'boq']);
  const pref = mergePartPref(first, new Set(['dxf', 'book']), {});
  assert.deepEqual(pref, { on: ['book'], off: ['boq'] });
  const next = [P('dxf', true, true), P('boq', true, true), P('book', true, false), P('revisions', true, true), P('precheck', true, true)];
  assert.deepEqual([...selectedParts(next, pref)], ['dxf', 'book', 'revisions', 'precheck']);
  // o an uygun olmayan bölümün önceki tercihi korunur, uygun olanınki güncellenir
  const p2 = mergePartPref([P('boq', false, true), P('book', true, false)], new Set(), pref);
  assert.deepEqual(p2, { on: [], off: ['boq'] });
});

test('PROJEPAKET penceresi: tercih saklanır; kaydetme iptalinde başarı iletisi yok', async () => {
  const { _run } = await import('../src/ext/projpack.js');
  const doc = new CadDocument();
  doc.addEntities('x', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 10, y: 5, z: 0 } }]);
  const store = new Map(), msgs = [];
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) } });
  let ret = null, out = 'zip';
  setHost({
    modelDoc: doc, project: () => null, unitMm: () => 1, app: { fileName: 'test.dxf', message: (s, e) => msgs.push([s, e]) },
    h: (tag, a, ...kids) => ({ tag, a, kids, value: tag === 'select' ? out : '', append() {} }),
    openDlg: (fn) => new Promise((res) => {
      let ok; const visit = (n) => { if (!n?.kids) return; if (n.tag === 'button' && /primary/.test(n.a.class)) ok = n; n.kids.forEach(visit); };
      fn({ append: (...k) => k.forEach(visit) }, res, () => {}); ok.a.onclick();
    }),
    saveBlob: async (name) => (ret ? name : null),
  });
  try {
    for (out of ['zip', 'pdf']) {
      ret = null; msgs.length = 0; await _run();
      assert.ok(!msgs.some(([s]) => /hazır:/.test(s)), out + ' iptal');
      ret = true; msgs.length = 0; await _run();
      assert.ok(msgs.some(([s]) => /hazır:/.test(s)), out + ' kayıt: ' + JSON.stringify(msgs));
    }
    assert.deepEqual(JSON.parse(store.get('voltcad.projpack')), { on: [], off: [], out: 'pdf' });
  } finally {
    setHost(null);
    if (old) Object.defineProperty(globalThis, 'localStorage', old); else delete globalThis.localStorage;
  }
});

test('A0\'dan büyük pafta: proje paketi ve rapor kitabı kırpmaz ve küçültmez: kâğıt pafta boyundadır, ölçek 1:1', async () => {
  await import('../src/ext/projpack.js');
  const { makeBook } = await import('../src/ext/reports.js');
  const { unzlibSync } = await import('three/examples/jsm/libs/fflate.module.js');
  /** ilk sayfanın kâğıdı ve çizilen noktaların kapsamı (mm) */
  const box = (bytes) => {
    const s = Buffer.from(bytes).toString('latin1'), m = /MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(s), pts = [];
    for (const x of s.matchAll(/stream\r?\n/g)) {
      if (s.slice(x.index - 3, x.index) === 'end') continue;
      const a = x.index + x[0].length, raw = Buffer.from(bytes).subarray(a, s.indexOf('endstream', a));
      let c; try { c = Buffer.from(unzlibSync(new Uint8Array(raw))).toString('latin1'); } catch { c = raw.toString('latin1'); }
      for (const p of c.matchAll(/(-?[\d.]+) (-?[\d.]+) [ml]\b/g)) pts.push([+p[1], +p[2]]);
    }
    const mm = (v) => (v * 25.4) / 72, xs = pts.map((p) => mm(p[0])), ys = pts.map((p) => mm(p[1]));
    return { W: mm(+m[1]), H: mm(+m[2]), b: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
  };
  for (const [w, h, paperW, paperH] of [[900, 1100, 900, 1100], [800, 1300, 800, 1300], [1100, 900, 1100, 900], [841, 1189, 841, 1189], [1189, 841, 1189, 841]]) {
    const doc = new CadDocument();
    const L = (a, b, c, d) => ({ type: 'LINE', layer: '0', startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 } });
    doc.addEntities('x', [L(0, 0, 1, 1)]);
    doc.layouts.push({ name: 'P', tab: 1, min: { x: 0, y: 0 }, max: { x: w, y: h }, viewports: [], entities: [L(0, 0, w, 0), L(w, 0, w, h), L(w, h, 0, h), L(0, h, 0, 0)] });
    setHost({ modelDoc: doc, project: () => null, unitMm: () => 1, app: { fileName: 't.dxf' } });
    const [pack] = await registry.packParts.find((p) => p.key === 'sheets').build({ doc, meta: {}, base: 't', host: {} });
    const { bytes } = await makeBook(undefined, { forms: [], toc: false, drawings: true });
    for (const [name, data] of [['paket', pack.data], ['kitap', bytes]]) {
      const r = box(data), at = `${name} ${w}×${h}: ${JSON.stringify(r)}`;
      assert.ok(Math.abs(r.W - paperW) < 0.5 && Math.abs(r.H - paperH) < 0.5, at);
      assert.ok(r.b[0] > -0.6 && r.b[1] > -0.6 && r.b[2] < r.W + 0.6 && r.b[3] < r.H + 0.6, at);
      const k = 1; // küçültülmez
      assert.ok(Math.abs(r.b[2] - r.b[0] - w * k) < 0.6 && Math.abs(r.b[3] - r.b[1] - h * k) < 0.6, at);
    }
  }
});

test('proje paketi: DXF başlığı gerçekten yazılan sürümü söyler (2018 DXF kaynağı kendi sürümünde kalır)', async () => {
  await import('../src/ext/projpack.js');
  const { open } = await import('./raster-fixture.js'), { writeDxf2004 } = await import('../src/dxf2004.js');
  const d = new CadDocument(); d.addEntities('x', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 0, z: 0 } }]);
  const part = registry.packParts.find((p) => p.key === 'dxf');
  assert.equal((await part.build({ base: 'a', doc: d }))[0].title, 'Çizim (DXF 2004)');
  const [f] = await part.build({ base: 'a', doc: open(writeDxf2004(d, { version: 'AC1032' })) });
  assert.equal(f.title, 'Çizim (DXF 2018)'); assert.ok(f.data.slice(0, 200).includes('AC1032'));
});
