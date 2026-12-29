// Yıldırımdan korunma eklentisi: kayıtlar, yükseklik girdisi ayrıştırma ve elektrik raporu bölümü (sahte host ile).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { hasPdftotext, tmpDir } from './_env.js';
import { CadDocument } from '../src/document.js';
import { ROD_BLOCK, DOWN_BLOCK, LAYERS, ensureLpsBlock, makeInsert } from '../src/lightning.js';

const before = { rs: registry.reportSections.length, boq: registry.boqSections.length };
const ext = await import('../src/ext/lightning.js');

test('kayıtlar: YK komut grubu, Hesap türü, rapor ve metraj kancaları', () => {
  const c = registry.commands;
  assert.equal(c.YK, 'lps_hub'); assert.equal(c.YILDIRIM, 'lps_hub');
  assert.equal(c.YKCUBUK, 'lps_rod'); assert.equal(c['YKÇUBUK'], 'lps_rod');
  assert.equal(c.YKPLAN, 'lps_plan'); assert.equal(c.YKKESIT, 'lps_section'); assert.equal(c.YKUC, 'lps_secrod');
  assert.equal(c.YKAG, 'lps_mesh'); assert.equal(c.YKINIS, 'lps_down'); assert.equal(c['YKİNİŞ'], 'lps_down');
  assert.equal(c.YKAYIRMA, 'lps_sep'); assert.equal(c.YKMETRAJ, 'lps_boq');
  for (const a of ['lps_plan', 'lps_section', 'lps_mesh']) assert.ok(registry.needsSel.has(a), a);
  for (const t of ['lps_rodplace', 'lps_secrodplace', 'lps_downpick']) assert.equal(typeof registry.tools[t], 'function', t);
  assert.ok(registry.calcs.some((x) => x.key === 'lightning'));
  assert.equal(registry.reportSections.length, before.rs + 1);
  assert.equal(registry.boqSections.length, before.boq + 1);
});

test('yükseklik girdisi: "3", "2.5", "H=2,5" kabul; "x,y" koordinatı yükseklik sayılmaz', () => {
  const { parseH } = ext;
  assert.equal(parseH('3'), 3); assert.equal(parseH('2.5'), 2.5); assert.equal(parseH('H=2,5'), 2.5); assert.equal(parseH('y 4'), 4);
  assert.ok(Number.isNaN(parseH('30000,0'))); assert.ok(Number.isNaN(parseH('0,0'))); assert.ok(Number.isNaN(parseH('abc')));
});

test('MINSERT çubuk eklemesi her satır/sütun öğesi için ayrı uç verir (dönüşle)', () => {
  const e = { ...makeInsert(ROD_BLOCK, 100, 0, 1, LAYERS.rod, { YK_H: 'h=2 m' }, Math.PI / 2), columnCount: 3, columnSpacing: 10, rowCount: 2, rowSpacing: 5 };
  const r = ext.rodsOf(7, e);
  assert.equal(r.length, 6);
  // 90° dönüş: sütun ekseni +Y, satır ekseni −X → (100 − 5j; 10i)
  assert.deepEqual(r.map((o) => [Math.round(o.x * 1e9) / 1e9, Math.round(o.y * 1e9) / 1e9]), [[100, 0], [100, 10], [100, 20], [95, 0], [95, 10], [95, 20]]);
  assert.ok(r.every((o) => o.hM === 2 && o.id === 7));
  assert.deepEqual(ext.rodsOf(1, { type: 'LINE' }), []);
});

test('rapor bölümü: yalnız işaretliyse yazar; plan/ağ/iniş/ayırma sonuçları ve uygunsuzluklar', () => {
  const section = registry.reportSections[before.rs];
  const doc = new CadDocument(); doc.units = 4;
  ensureLpsBlock(doc, ROD_BLOCK); ensureLpsBlock(doc, DOWN_BLOCK);
  doc.addEntities('x', [
    makeInsert(ROD_BLOCK, 0, 0, 500, LAYERS.rod, { YK_H: 'h=2 m' }), makeInsert(ROD_BLOCK, 20000, 0, 500, LAYERS.rod, { YK_H: 'h=2 m' }),
    makeInsert(DOWN_BLOCK, 0, 0, 500, LAYERS.down, { YK_NO: 'İ1', YK_L: 'L=10 m' }),
  ]);
  const proj = { list: [], ext: {} };
  setHost({ project: () => proj, modelDoc: doc, doc, unitMm: () => 1 });
  const rec = () => { const log = []; return { log, heading: (t) => log.push(['h', t]), para: (t, pt, o) => log.push(['p', t, o?.color]), kv: (p) => log.push(['kv', p]), table: (c, rows) => log.push(['t', rows]), space() {} }; };
  let D = rec(); section(D, { issues: [] });
  assert.equal(D.log.length, 0); // durum yok → yazılmaz
  proj.ext.lightning = {
    ...structuredClone(ext.DEFAULTS), report: true, cls: 'IV', kmKey: 'solid', kcMode: 'table', nDown: 4, l: 18, dist: 0.5,
    last: {
      plan: { cls: 'III', R: 45, nRods: 4, heights: '2 m × 4', roofArea: 600, area: 125.11, ratio: 0.2085, pairs: 6, pairsBad: 4, refZ: 12, protected: false },
      mesh: { cls: 'II', w: 10, cells: 6, maxA: 10, maxB: 10, bad: 0, uncovered: 0, roofArea: 600, edgeRatio: 1, pass: true },
      down: { cls: 'III', P: 100, d: 15, nReq: 7, n: 7, mode: 'equal', maxGap: 14.29, Hb: 12 },
    },
  };
  const issues = [];
  D = rec(); section(D, { issues });
  assert.match(D.log[0][1], /IEC 62305-3:2010/);
  const kv = D.log.find((x) => x[0] === 'kv')[1];
  assert.deepEqual(kv[1], ['Yuvarlanan küre yarıçapı R', '60 m (Tablo 2)']); // LPS IV
  const paras = D.log.filter((x) => x[0] === 'p').map((x) => x[1]);
  // IET örneği: s = 0,04·(0,44/0,5)·18 = 0,6336 m ; d = 0,5 m < s → uygunsuz
  assert.ok(paras.some((t) => t.startsWith('s = ki·(kc/km)·l = 0,04·(0,44/0,5)·18 = 0,634 m') && t.includes('UYGUN DEĞİL')), JSON.stringify(paras));
  assert.ok(paras.some((t) => t.includes('korunmayan 125,11 m²')));
  assert.ok(paras.some((t) => t.includes('n = max(2; P/d yukarı yuvarlanır) = 7'))); // PDF yazı tipinde ⌈ ⌉ işaretleri yok
  // ağ ve iniş kaydı izsiz (eski sürüm): bölümde "kontrol edilemedi" yazılır, sonuca da girer
  const izsiz = (x) => `Yıldırımdan korunma (${x}): KONTROL EDİLEMEDİ: kayıt eski sürümden, analizin hangi nesnelerle yapıldığı bilinmiyor. Analizi yeniden çalıştırın.`;
  assert.deepEqual(issues.sort(), ['Yıldırımdan korunma (plan): korunmayan çatı alanı 125,11 m²', 'Yıldırımdan korunma: ayırma mesafesi d = 0,5 m < s = 0,634 m', izsiz('ağ (göz) denetimi'), izsiz('iniş iletkenleri')].sort());
  const table = D.log.find((x) => x[0] === 't')[1];
  assert.deepEqual(table.map((r) => [r[0], r[1]]), [['Yakalama çubuğu, h = 2 m', '2'], ['İniş iletkeni', '1'], ['İniş iletkeni boyu', '10']]);
  proj.ext.lightning.report = false;
  D = rec(); section(D, { issues: [] }); assert.equal(D.log.length, 0);
  setHost(null);
});

test('gerçek PDF raporu: "3A. Ek hesaplar" altında yıldırım bölümü, Türkçe ve simge karakterleri okunur', async (t) => {
  const { execFileSync } = await import('node:child_process');
  if (!hasPdftotext()) { t.skip('poppler yok'); return; }
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const { electricalReport } = await import('../src/elreport.js');
  const { examplePanel } = await import('../src/panel.js');
  const doc = new CadDocument(); doc.units = 4;
  const proj = { list: [], ext: { lightning: { ...structuredClone(ext.DEFAULTS), report: true, cls: 'II', nDown: 2, kmKey: 'air', l: 10, dist: '',
    last: { down: { cls: 'II', P: 64, d: 10, nReq: 7, n: 7, mode: 'equal', maxGap: 9.14, Hb: null } } } } };
  setHost({ project: () => proj, modelDoc: doc, doc, unitMm: () => 1 });
  const a = examplePanel(); a.name = 'ADP';
  const bytes = await electricalReport([a], { project: 'YK deneme' });
  setHost(null);
  const file = path.join(tmpDir('vc-yk-pdf-'), 'r.pdf');
  fs.writeFileSync(file, bytes);
  const txt = execFileSync('pdftotext', ['-layout', file, '-']).toString();
  const sec = txt.slice(txt.indexOf('3A. Ek hesaplar'));
  // LPS II, 2 iniş (kc = 0,66), hava (km = 1): s = 0,06·(0,66/1)·10 = 0,396 m
  for (const s of ['3A. Ek hesaplar', 'Yıldırımdan korunma — dış YKS (IEC 62305-3:2010)', '30 m (Tablo 2)', 'n = max(2; P/d yukarı yuvarlanır) = 7', 's = ki·(kc/km)·l = 0,06·(0,66/1)·10 = 0,396 m']) {
    assert.ok(sec.includes(s), `eksik: ${s}\n${sec.slice(0, 1500)}`);
  }
  assert.ok(!sec.slice(0, sec.indexOf('4. Sonuç')).includes('?'), 'desteklenmeyen karakter (?) yok');
});
