// Jenerik şema makrolarını (data/macros/generic/*.vmac) üretir: VoltCAD'in kendi kurgusal çizimleri, üretici verisi yok.
// Kullanım: node tools/macros-generic.mjs            (dosyaları yazar)
//           node tools/macros-generic.mjs --check    (dosyalar güncel mi; değilse çıkış kodu 1)
// Çizimler src/macros.js captureMacro ile "kaydedilir" (MAKROKAYDET ile aynı yol); böylece örnekler biçimin canlı testidir.
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CadDocument } from '../src/document.js';
import { SCHEM_SYMBOLS, ensureSymbolBlock } from '../src/symbols.js';
import { ensureData, setSheet } from '../src/projstruct.js';
import { setAttr } from '../src/devices.js';
import { captureMacro, serializeVmac, normalizeMacro, macroNet } from '../src/macros.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'data', 'macros', 'generic');
const SOURCE = 'VoltCAD jenerik örnek (kurgusal; üretici / standart grafiği ya da verisi içermez)';
const CREATED = '2026-12-05T00:00:00.000Z';
const S = 10; // sembol ölçeği (uçlar ±5)
const LAYER = 'E-KUMANDA', SLD = 'E-TEKHAT';

/** Çizim kurucu: sayfa P1 (A3) üzerinde, (ox, oy) kökünden göreli koordinatlar; her parça kimlik listesine eklenir */
export function sheet() {
  const doc = new CadDocument();
  for (const s of SCHEM_SYMBOLS) ensureSymbolBlock(doc, s.name);
  ensureSymbolBlock(doc, 'VC_KONTAKTOR'); ensureSymbolBlock(doc, 'VC_MOTOR'); ensureSymbolBlock(doc, 'VC_MCB'); ensureSymbolBlock(doc, 'VC_KAK'); ensureSymbolBlock(doc, 'VC_PRIZ_TOPRAKLI');
  doc.layouts.push({ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, viewports: [], entities: [] });
  const d = ensureData(doc);
  setSheet(d, 'P1', { pageNo: '1', grid: { cols: 8, rows: 6 } });
  const pd = doc.paperDoc(doc.layouts[0]);
  return { doc, pd };
}
export function drawer(pd, ox, oy) {
  const ids = [];
  const add = (e) => { const [id] = pd.addEntities('örnek', [e]); ids.push(id); return id; };
  const P = (x, y) => ({ x: ox + x, y: oy + y, z: 0 });
  const api = {
    ids,
    sym(name, x, y, attrs = {}, extra = {}) {
      const e = { type: 'INSERT', layer: extra.layer || LAYER, colorIndex: 256, name, insertionPoint: P(x, y), xScale: S, yScale: S, rotation: extra.rotation || 0, ...extra };
      delete e.layer; e.layer = extra.layer || LAYER;
      for (const [k, v] of Object.entries(attrs)) setAttr(e, k, v);
      return add(e);
    },
    wire(pts, color = '', layer = LAYER) {
      const extra = color ? { _wire: { color } } : {};
      if (pts.length === 2) return add({ type: 'LINE', layer, colorIndex: 256, startPoint: P(...pts[0]), endPoint: P(...pts[1]), ...extra });
      return add({ type: 'LWPOLYLINE', layer, colorIndex: 256, flag: 0, vertices: pts.map(([x, y]) => ({ ...P(x, y), bulge: 0 })), ...extra });
    },
    text(s, x, y, h = 2.5, layer = LAYER) { return add({ type: 'TEXT', layer, colorIndex: 256, text: s, startPoint: P(x, y), textHeight: h, rotation: 0 }); },
    /** üstten gelen besleme (kesinti noktası ters: ucu aşağıda) */
    feed(name, x, y) { return api.sym('VC_KESINTI', x, y, { KESINTI: name }, { rotation: Math.PI }); },
    /** alta giden dönüş (kesinti noktası: ucu yukarıda) */
    sink(name, x, y) { return api.sym('VC_KESINTI', x, y, { KESINTI: name }); },
  };
  return api;
}

// ---------------------------------------------------------------- DOL yol verme (doğrudan yol verme)
export function buildDol() {
  const { doc, pd } = sheet();
  const A = drawer(pd, 40, 250);
  // güç devresi
  ['L1', 'L2', 'L3'].forEach((n, i) => { const x = 10 * i; A.feed(n, x, 0); A.wire([[x, -5], [x, -15]]); A.sym('VC_KONTAK_GUC', x, -20, { DT: '-Q1', BN: `${2 * i + 1}-${2 * i + 2}` }); });
  A.wire([[0, -25], [0, -38], [8, -38], [8, -45]]);
  A.wire([[10, -25], [10, -45]]);
  A.wire([[20, -25], [20, -38], [12, -38], [12, -45]]);
  A.sym('VC_MOTOR_SEMA', 10, -50, { DT: '-M1' });
  A.text('{$P}', 16, -52);
  A.text('{$IN}', 24, -21, 2);
  // kumanda devresi
  A.feed('L1', 40, 0);
  A.wire([[40, -5], [40, -10]]);
  A.sym('VC_BUTON_NC', 40, -15, { DT: '-S1', BN: '11-12' });
  A.wire([[40, -20], [40, -25]]);
  A.sym('VC_BUTON_NO', 40, -30, { DT: '-S2', BN: '13-14' });
  A.wire([[40, -35], [40, -40]]);
  A.sym('VC_BOBIN', 40, -45, { DT: '-Q1', BN: 'A1-A2', KONTAKLAR: '3P+2NO' }, { _dtClass: 'QA' });
  A.wire([[40, -50], [40, -55]]);
  A.sink('N', 40, -60);
  A.sym('VC_KONTAK_NO', 50, -30, { DT: '-Q1', BN: '13-14' });
  A.wire([[50, -25], [50, -22], [40, -22]]);
  A.wire([[50, -35], [50, -38], [40, -38]]);
  A.sym('VC_KONTAK_NO', 60, -30, { DT: '-Q1', BN: '23-24' });
  A.wire([[60, -25], [60, -22], [50, -22]]);
  A.wire([[60, -35], [60, -40]]);
  A.sym('VC_LAMBA', 60, -45, { DT: '-H1', BN: 'X1-X2' });
  A.wire([[60, -50], [60, -53], [40, -53]]);
  // B: tek hat görünüşü (aynı cihazlar)
  const B = drawer(pd, 40 + 100, 250);
  B.wire([[0, -5], [0, -15]], '', SLD);
  B.sym('VC_KONTAKTOR', 0, -20, { DT: '-Q1' }, { layer: SLD });
  B.wire([[0, -25], [0, -41]], '', SLD);
  B.sym('VC_MOTOR', 0, -45, { DT: '-M1' }, { layer: SLD });
  B.text('{$P}', 6, -46, 2.5, SLD);
  const params = [
    { key: 'P', label: 'Motor gücü', unit: '', default: '4 kW' },
    { key: 'IN', label: 'Motor anma akımı', unit: '', default: '8,5 A' },
  ];
  const valueSets = [
    { key: '2k2', label: '2,2 kW (örnek)', values: { P: '2,2 kW', IN: '5 A' } },
    { key: '4k0', label: '4 kW (örnek)', values: { P: '4 kW', IN: '8,5 A' } },
    { key: '7k5', label: '7,5 kW (örnek)', values: { P: '7,5 kW', IN: '15 A' } },
  ];
  const a = captureMacro(doc, pd, A.ids, {
    name: 'DOL yol verme (doğrudan)', category: 'motor', source: SOURCE, now: CREATED, base: { x: 40, y: 250 },
    desc: 'Doğrudan yol verme: ana kontaktör -Q (3 kutup), motor -M, durdurma -S (açan) / başlatma -S (kapayan) butonları, mühürleme kontağı ve çalışıyor lambası -H. Besleme L1, L2, L3 ve N kesinti noktalarıyla gelir. Koruma (motor koruma şalteri / aşırı yük rölesi) üst devrede varsayılmıştır. Değerler örnektir; kurgusaldır.',
    variant: { key: 'A', label: 'Çok hatlı (güç + kumanda)' }, params, valueSets,
  });
  const b = captureMacro(doc, pd, B.ids, { into: a.macro, variant: { key: 'B', label: 'Tek hat' }, base: { x: 140, y: 250 } });
  const m = b.macro;
  m.defaultValueSet = '4k0';
  return finish(m);
}

// ---------------------------------------------------------------- Yıldız / üçgen yol verme
export function buildStarDelta() {
  const { doc, pd } = sheet();
  const A = drawer(pd, 30, 270);
  ['L1', 'L2', 'L3'].forEach((n, i) => { const x = 10 * i; A.feed(n, x, 0); A.wire([[x, -5], [x, -15]]); A.sym('VC_KONTAK_GUC', x, -20, { DT: '-Q1', BN: `${2 * i + 1}-${2 * i + 2}` }); });
  A.wire([[0, -25], [0, -48], [8, -48], [8, -55]]);
  A.wire([[10, -25], [10, -55]]);
  A.wire([[20, -25], [20, -48], [12, -48], [12, -55]]);
  A.sym('VC_MOTOR_SEMA', 10, -60, { DT: '-M1' });
  A.text('{$P}', 16, -63);
  // üçgen kontaktörü -Q3: L1 → W2, L2 → U2, L3 → V2
  ['W2', 'U2', 'V2'].forEach((w, i) => {
    const x = 30 + 10 * i;
    A.sym('VC_KONTAK_GUC', x, -40, { DT: '-Q3', BN: `${2 * i + 1}-${2 * i + 2}` });
    A.wire([[x, -45], [x, -55]]);
    A.sym('VC_KLEMENS', x, -60, { DT: '-M1', BN: w });
    A.wire([[x, -65], [x, -75]]);
    A.sym('VC_KONTAK_GUC', x, -80, { DT: '-Q2', BN: `${2 * i + 1}-${2 * i + 2}` });
  });
  A.wire([[30, -35], [30, -30], [0, -30]]);
  A.wire([[40, -35], [40, -32], [10, -32]]);
  A.wire([[50, -35], [50, -34], [20, -34]]);
  // yıldız noktası
  A.wire([[30, -85], [30, -90], [50, -90], [50, -85]]);
  A.wire([[40, -85], [40, -90]]);
  // kumanda
  A.feed('L1', 80, 0);
  A.wire([[80, -5], [80, -10]]);
  A.sym('VC_BUTON_NC', 80, -15, { DT: '-S1', BN: '11-12' });
  A.wire([[80, -20], [80, -25]]);
  A.sym('VC_BUTON_NO', 80, -30, { DT: '-S2', BN: '13-14' });
  A.wire([[80, -35], [80, -40]]);
  A.sym('VC_BOBIN', 80, -45, { DT: '-Q1', BN: 'A1-A2', KONTAKLAR: '3P+1NO' }, { _dtClass: 'QA' });
  A.wire([[80, -50], [80, -90]]);
  A.sink('N', 80, -95);
  A.sym('VC_KONTAK_NO', 90, -30, { DT: '-Q1', BN: '13-14' });
  A.wire([[90, -25], [90, -22], [80, -22]]);
  A.wire([[90, -35], [90, -38], [80, -38]]);
  // zaman rölesi -K1
  A.wire([[100, -40], [100, -38], [90, -38]]);
  A.sym('VC_BOBIN', 100, -45, { DT: '-K1', BN: 'A1-A2', KONTAKLAR: '1NO+1NC' });
  A.text('{$T}', 104, -47, 2);
  A.wire([[100, -50], [100, -53], [80, -53]]);
  A.wire([[100, -38], [130, -38]]);
  // yıldız kolu: -K1 açan (gecikmeli) → -Q3 açan (kilitleme) → -Q2 bobin
  A.wire([[110, -38], [110, -40]]);
  A.sym('VC_KONTAK_NC', 110, -45, { DT: '-K1', BN: '15-16' });
  A.wire([[110, -50], [110, -55]]);
  A.sym('VC_KONTAK_NC', 110, -60, { DT: '-Q3', BN: '11-12' });
  A.wire([[110, -65], [110, -70]]);
  A.sym('VC_BOBIN', 110, -75, { DT: '-Q2', BN: 'A1-A2', KONTAKLAR: '3P+1NC' }, { _dtClass: 'QA' });
  A.wire([[110, -80], [110, -88]]);
  // üçgen kolu: -K1 kapayan (gecikmeli) → -Q2 açan (kilitleme) → -Q3 bobin
  A.wire([[130, -38], [130, -40]]);
  A.sym('VC_KONTAK_NO', 130, -45, { DT: '-K1', BN: '17-18' });
  A.wire([[130, -50], [130, -55]]);
  A.sym('VC_KONTAK_NC', 130, -60, { DT: '-Q2', BN: '11-12' });
  A.wire([[130, -65], [130, -70]]);
  A.sym('VC_BOBIN', 130, -75, { DT: '-Q3', BN: 'A1-A2', KONTAKLAR: '3P+1NC' }, { _dtClass: 'QA' });
  A.wire([[130, -80], [130, -88]]);
  A.wire([[80, -88], [130, -88]]);
  const a = captureMacro(doc, pd, A.ids, {
    name: 'Yıldız / üçgen yol verme', category: 'motor', source: SOURCE, now: CREATED, base: { x: 30, y: 270 },
    desc: 'Yıldız / üçgen yol verme: hat kontaktörü -Q (ana), yıldız kontaktörü -Q:2, üçgen kontaktörü -Q:3, zaman rölesi -K (gecikmeli açan / kapayan), karşılıklı kilitleme. Motorun ikinci sargı uçları (U2, V2, W2) motor DT\'sindeki klemens işlevleriyle gösterilir. Değerler örnektir; kurgusaldır.',
    variant: { key: 'A', label: 'Çok hatlı (güç + kumanda)' },
    params: [{ key: 'P', label: 'Motor gücü', default: '15 kW' }, { key: 'T', label: 'Yıldız süresi', default: '6 s' }],
    valueSets: [{ key: '11', label: '11 kW (örnek)', values: { P: '11 kW', T: '5 s' } }, { key: '15', label: '15 kW (örnek)', values: { P: '15 kW', T: '6 s' } }, { key: '22', label: '22 kW (örnek)', values: { P: '22 kW', T: '8 s' } }],
  });
  const m = a.macro;
  m.defaultValueSet = '15';
  return finish(m);
}

// ---------------------------------------------------------------- Priz devresi
export function buildSocket() {
  const { doc, pd } = sheet();
  const A = drawer(pd, 40, 250);
  const cond = new Map(); // id → koşul
  const col = { L1: 'BN', N: 'BU', PE: 'GNYE' };
  ['L1', 'N', 'PE'].forEach((n, i) => {
    const x = 10 * i;
    if (n === 'PE') A.sym('VC_PE', x, 0, {}, { rotation: Math.PI }); else A.feed(n, x, 0);
    A.wire([[x, -5], [x, -10]], col[n]);
    A.sym('VC_KLEMENS', x, -15, { DT: '-X1', BN: String(i + 1) });
    A.wire([[x, -20], [x, -35]], col[n]);
  });
  A.text('{$IN} · {$KESIT}', 24, -17, 2);
  const tags = ['L', 'N', 'PE'];
  // prizler alt alta: her biri bir öncekinin alt uçlarından beslenir (zincirleme)
  for (let s = 1; s <= 3; s++) {
    const y = -40 - 25 * (s - 1);
    const ids = [];
    tags.forEach((t, i) => ids.push(A.sym('VC_KLEMENS', 10 * i, y, { DT: `-XD${s}`, BN: t })));
    if (s > 1) {
      tags.forEach((t, i) => ids.push(A.wire([[10 * i, y + 20], [10 * i, y + 5]], col[['L1', 'N', 'PE'][i]])));
      for (const id of ids) cond.set(id, { '>=': [{ var: 'ADET' }, s] });
    }
  }
  A.text('{$ADET} priz', 24, -42, 2);
  // B: tek hat / tesisat görünüşü
  const B = drawer(pd, 40 + 140, 250);
  const condB = new Map();
  B.wire([[0, -5], [0, -10]], '', SLD);
  B.sym('VC_MCB', 0, -15, { DT: '-F1' }, { layer: SLD });
  B.text('{$IN}', 4, -16, 2, SLD);
  const kak = [B.sym('VC_KAK', 0, -30, { DT: '-F2' }, { layer: SLD })];
  kak.push(B.wire([[0, -20], [0, -25]], '', SLD));
  for (const id of kak) condB.set(id, { '==': [{ var: 'RCD' }, 'evet'] });
  const noKak = B.wire([[0, -20], [0, -35]], '', SLD);
  condB.set(noKak, { '!=': [{ var: 'RCD' }, 'evet'] });
  B.wire([[0, -35], [0, -40], [15, -40]], '', SLD);
  for (let s = 1; s <= 3; s++) {
    const x = 15 * s;
    const ids = [B.sym('VC_PRIZ_TOPRAKLI', x, -46.1, { DT: `-XD${s}` }, { layer: SLD, xScale: 6, yScale: 6, rotation: Math.PI }), B.wire([[x, -40], [x, -44]], '', SLD)];
    if (s > 1) ids.push(B.wire([[x - 15, -40], [x, -40]], '', SLD));
    if (s > 1) for (const id of ids) condB.set(id, { '>=': [{ var: 'ADET' }, s] });
  }
  const a = captureMacro(doc, pd, A.ids, {
    name: 'Priz devresi (L, N, PE)', category: 'priz', source: SOURCE, now: CREATED, base: { x: 40, y: 250 },
    desc: 'Priz devresi: pano klemensleri -X (L, N, PE), zincirleme beslenen 1–3 priz (-XD, uçlar L / N / PE klemens işlevleri). Tek hat görünüşünde otomatik sigorta -F ve isteğe bağlı kaçak akım rölesi. ADET ve RCD değerleri koşullu nesneleri seçer. Değerler örnektir; kurgusaldır.',
    variant: { key: 'A', label: 'Çok hatlı (klemensli)' },
    params: [{ key: 'IN', label: 'Sigorta anma akımı', default: '16 A' }, { key: 'KESIT', label: 'Kablo', default: '3×2,5 mm²' }, { key: 'ADET', label: 'Priz adedi (1–3)', default: '2' }, { key: 'RCD', label: 'Kaçak akım rölesi (evet / hayır)', default: 'evet' }],
    valueSets: [
      { key: 'genel3', label: 'Genel priz hattı — 3 priz (örnek)', values: { IN: '16 A', KESIT: '3×2,5 mm²', ADET: '3', RCD: 'evet' } },
      { key: 'islak2', label: 'Islak hacim — 2 priz, KAK (örnek)', values: { IN: '16 A', KESIT: '3×2,5 mm²', ADET: '2', RCD: 'evet' } },
      { key: 'tek', label: 'Tek priz, KAK yok (örnek)', values: { IN: '16 A', KESIT: '3×2,5 mm²', ADET: '1', RCD: 'hayır' } },
    ],
  });
  for (const it of a.macro.entities) { const id = [...a.refOf].find(([, r]) => r === it.ref)?.[0]; if (cond.has(id)) it.when = cond.get(id); }
  const b = captureMacro(doc, pd, B.ids, { into: a.macro, variant: { key: 'B', label: 'Tek hat / tesisat' }, base: { x: 180, y: 250 } });
  for (const it of b.macro.entities) { const id = [...b.refOf].find(([, r]) => r === it.ref)?.[0]; if (it.variants?.includes('B') && condB.has(id)) it.when = condB.get(id); }
  const m = b.macro;
  m.defaultValueSet = 'islak2';
  return finish(m);
}

/** Değer setine bağlı başvuru ağını varsayılan değerlerle yeniden hesaplar */
function finish(m) {
  const n = normalizeMacro(m);
  for (const v of n.variants) n.net[v.key] = macroNet(n, { variant: v.key });
  return n;
}

export const GENERIC = { 'dol-yolverme.vmac': buildDol, 'yildiz-ucgen.vmac': buildStarDelta, 'priz-devresi.vmac': buildSocket };

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const check = process.argv.includes('--check');
  if (!existsSync(OUT)) mkdirSync(OUT, { recursive: true });
  let stale = 0;
  for (const [file, build] of Object.entries(GENERIC)) {
    const text = serializeVmac(build());
    const p = join(OUT, file);
    if (check) { const cur = existsSync(p) ? readFileSync(p, 'utf8').replace(/\r\n/g, '\n') : ''; /* git autocrlf */ if (cur !== text) { console.log(`güncel değil: ${file}`); stale++; } }
    else { writeFileSync(p, text); console.log(`yazıldı: ${file} (${text.length} bayt)`); }
  }
  if (stale) process.exit(1);
}
