// İkinci inceleyicinin 22–34. bulguları ve 1–21 onarımlarının denetimi (KAK tipi, isteğe bağlı sınırlar). Projeler KURGUSALDIR; beklenen değerler elle hesaplanmıştır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { newPanel, computeProject, panelStatus } from '../src/panel.js';
import { protectionCheck } from '../src/net/protection.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { electricalReport } from '../src/elreport.js';
import { sectionErrors } from '../src/rules/calcfind.js';
import { quantityDiff } from '../src/progress/revdiff.js';
import { manualItem } from '../src/progress/contract.js';
import { defaultProgress, normalizeProgress, computeAll, setLocked } from '../src/progress/model.js';
import { progressSheets } from '../src/progress/workbook.js';
import { solutionUf } from '../src/ext/radiosity.js';
import { solveRoom, sceneScale, sceneSignature } from '../src/light/radiosity.js';
import { buildRoom } from '../src/light/room.js';
import { prepareScene } from '../src/light/illum.js';
import { createStudy, computeStudy } from '../src/ext/scenes.js';
import { cmdObtrusive, LAYER } from '../src/ext/outdoor.js';
import { taskSurfaces } from '../src/light/calcsurf.js';
import { circuitInrush, maxDriversPerMcb, DEFAULT_INRUSH } from '../src/light/energy.js';
import { typeRecord } from '../src/light/lightreport.js';
import { satisfies } from '../src/store/semver.js';
import { addFile } from '../src/light/phfile.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';
import { plantProject, plantNet } from './gridconn-fixtures.js';

const yakin = (a, b, e, m = '') => assert.ok(Math.abs(a - b) <= e, `${m} ${a}, beklenen ${b} ± ${e}`);

test('ana KAK tipi: sıradan binada şarj, ısı pompası ve klima yanlış alarm üretmez; tahmin edilen tür seçilince satır kalkar', () => {
  const dv = (no, desc, o = {}) => ({ no, desc, kind: 'diger', phase: 'L1', P: 1, cos: 0.95, L: 10, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16, rcd: true, rcdIdn: 30, rcdType: 'A', ...o });
  const bina = (...c) => [{ ...newPanel(), name: 'ADP', mainRcd: 300, mainRcdType: 'A', mainRcdS: true, circuits: [dv('1', 'Merdiven aydınlatma', { kind: 'aydinlatma' })] }, { ...newPanel(), name: 'D1', parent: 'ADP', circuits: c }];
  const ust = (...c) => { const l = bina(...c), s = protectionCheck({ list: l }).filter((x) => x.code === 'PROT.RCDUPTYPE').map((x) => `${x.refs.panel} ${x.severity}`); const p = computeProject(l), w = panelStatus(l[0], p.get('ADP')).level.filter((q) => q.code === 'PROT.RCDUPTYPE').map((q) => (q.bad ? 'ADP error' : 'ADP unchecked')); assert.deepEqual(w, s, 'pencere = denetim'); return s; };
  assert.deepEqual(ust(dv('1', 'Priz', { kind: 'priz' }), dv('2', 'Isı pompası', { phase: '3F' }), dv('3', 'Klima'), dv('4', 'Kombi'), dv('5', 'Çamaşır makinesi')), []);
  // 6 mA DC algılamalı (RDC-DD) duvar ünitesi: IEC 60364-7-722'ye göre A tipi yeter
  assert.deepEqual(ust(dv('1', 'Araç şarj ünitesi', { phase: '3F', rcd6dc: true })), []);
  assert.deepEqual(ust(dv('1', 'Araç şarj ünitesi', { phase: '3F', rcdType: 'B' })), ['ADP error']); // düzgün DC 300 mA A tipini körleştirir
  assert.deepEqual(ust(dv('1', 'Inverter klima')), ['ADP unchecked']); // tür açıklamadan tahmin
  assert.deepEqual(ust(dv('1', 'Inverter klima', { loadType: 'electronic' })), []);
});

test('hesap raporu: girilmemiş isteğe bağlı sınır "eksik girdi" sayılmaz ama adıyla yazılır; gerçek eksik girdi sayılır', async () => {
  await import('../src/ext/gridconn.js');
  const bolum = registry.reportSections.at(-1), project = plantProject(), doc = new CadDocument(); doc.net = plantNet(); project.ext = { gridconn: {} };
  const rapor = async (fns) => {
    const log = [], save = registry.reportSections.splice(0); registry.reportSections.push(...fns);
    class Doc extends PdfDoc { para(s, ...a) { log.push(String(s)); return super.para(s, ...a); } heading(s, ...a) { log.push(String(s)); return super.heading(s, ...a); } }
    setHost({ project: () => project, doc, modelDoc: doc, editor: { doc } });
    try { await electricalReport([], { project: 'P', date: '2026-12-28' }, {}, { Doc }); } finally { registry.reportSections.splice(0, registry.reportSections.length, ...save); setHost(null); }
    return { log, son: log.slice(log.findIndex((s) => /^4\. Sonuç/.test(s)) + 1) };
  };
  const r = await rapor([bolum]), satir = r.son.filter((s) => /isteğe bağlı koşullar/.test(s));
  assert.equal(satir.length, 1, JSON.stringify(r.son)); assert.ok(!r.son.some((s) => s.startsWith('• ') && /değer girilmemiş/.test(s)));
  // adlar: kural kümesinde değeri boş olan denetimlerin hepsi
  const { computeGridConn } = await import('../src/ext/gridconn.js');
  setHost({ project: () => project, doc, modelDoc: doc, editor: { doc } });
  const bos = computeGridConn().A.issues.filter((i) => i.code === 'GEN.REG.UNSET'); setHost(null);
  assert.ok(bos.length >= 1); for (const b of bos) { assert.equal(b.severity, 'unchecked', 'pencerede kontrol edilemedi kalır'); assert.ok(satir[0].includes(b.optional), b.optional); }
  // gerçek eksik girdi sonuçta sayılır; ctx.optional vermeyen çağıran hiçbir şey kaybetmez
  const q = await rapor([(D, ctx) => sectionErrors(ctx, 'X', [{ severity: 'unchecked', text: 'kablo boyu yok' }])]);
  assert.ok(q.son.includes('• X: kablo boyu yok')); assert.ok(!q.son.some((s) => /isteğe bağlı/.test(s)));
  const c = { issues: [], findings: [] }; sectionErrors(c, 'X', [{ severity: 'unchecked', text: 'sınır yok', optional: 'S1' }]); assert.deepEqual(c.issues, ['X: sınır yok']);
});

test('22: değişmeyen kalem yuvarlama farkı kadar tutar farkı üretmez', () => {
  const satir = (qty) => [{ key: 'k', cat: 'Kablolar', item: 'NYY 4x240', unit: 'm', qty }], prices = new Map([['k', { price: 10000, poz: 'P' }]]);
  // elle: 10,0004 ve 10,0001 m → 3 hanede 10,000 m × 10 000 = 100 000,00; fark 0 (eskiden 100 004 − 100 001 = −3)
  for (const keepSame of [false, true]) { const r = quantityDiff(satir(10.0004), satir(10.0001), { prices, keepSame }); assert.deepEqual([r.totals.old, r.totals.new, r.totals.d], [100000, 100000, 0]); assert.equal(r.counts.changed, 0); }
});

test('23: onaylı hak edişin ataşmanı onay anındaki poz, tanım ve birimi yazar', () => {
  const st = normalizeProgress(defaultProgress()); st.contract.items.push(manualItem({ poz: 'ESKI-1', desc: 'eski tanım', unit: 'm', qty: 100, price: 10 }));
  const it = st.contract.items[0]; st.periods.push({ no: 1, cum: { [it.id]: 50 } }); normalizeProgress(st); setLocked(st, st.periods[0], true);
  Object.assign(it, { poz: 'YENI-2', desc: 'yeni tanım', unit: 'ad' });
  const oku = (re) => JSON.stringify(progressSheets(st, computeAll(st), { upTo: 0 }).find((s) => re.test(s.name)).rows);
  for (const re of [/^Ataşman/, /^Hak ?ediş 1/i]) { assert.match(oku(re), /ESKI-1/, String(re)); assert.doesNotMatch(oku(re), /YENI-2|yeni tanım/, String(re)); }
  setLocked(st, st.periods[0], false); assert.match(oku(/^Ataşman/), /YENI-2/);
});

test('25: kullanım faktörü bakım faktöründen bağımsızdır (çözüm MF 0,8, güncel sahne MF 0,6)', () => {
  const g = [], v = []; for (let a = 0; a <= 180; a += 5) { g.push(a); v.push(a <= 90 ? 1000 * Math.cos((a * Math.PI) / 180) : 0); }
  const T = [{ id: 'cos', ph: { format: 'elle', sym: 'rot', planes: [{ a: 0, v }], pa: [0], gAngles: g, absolute: true, info: {}, warnings: [] } }];
  const room = buildRoom({ ring: [0, 0, 6, 0, 6, 4, 0, 4], def: { H: 3, wp: 0.8, rc: 0.7, rw: 0.5, rf: 0.2 } }).room, sahne = (MF) => prepareScene([[1.5, 2, 3], [4.5, 2, 3]].map(([x, y, z]) => ({ x, y, z, typeId: 'cos' })), T, { MF });
  const uf = (mfCoz, mfNow) => { const sol = solveRoom(room, sahne(mfCoz), { maxSize: 0.5 }); sol.MF = mfCoz; const now = sahne(mfNow); return solutionUf(room, sol, now, sceneScale(sceneSignature(sahne(mfCoz), room.ring), sceneSignature(now, room.ring))); };
  const bir = uf(1, 1); assert.ok(bir.rad > 0.3 && bir.rad < 1.2, String(bir.rad));
  // elle: UF = (Φ_doğrudan + Φ_dolaylı) / Φ_lamba. Eski hesap MF 0,8 → 0,6'da (Φ_doğ + 4/3·Φ_dol) / Φ_lamba veriyordu
  for (const [a, b] of [[0.8, 0.8], [0.8, 0.6], [0.6, 0.8]]) { const x = uf(a, b); yakin(x.rad, bir.rad, 1e-6 * bir.rad, `MF ${a} → ${b}`); yakin(x.ap, bir.ap, 1e-6); }
});

const LDT = ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map((g) => (g < 90 ? 300 : 0))], flux: 4000 });
const ins = (x, y, name = 'VC_ARMATUR_PANEL') => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 });
function kur(ents) {
  const doc = new CadDocument(); doc.units = 6; const project = { ext: {} };
  const S = project.ext.photometry = { params: { Hm: 2.8, wp: 0.85, MF: 0.8, spacing: 0.5, defType: 'A' }, runs: [], calc: {}, files: {}, types: [], blockMap: {} };
  S.types.push({ id: 'A', hash: addFile(S, 't.ldt', LDT), phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0.6, emitW: 0.6 });
  const app = { message() {} }, ed = { doc, sel: new Set(), app };
  setHost({ app, editor: ed, doc, modelDoc: doc, toast() {}, project: () => project, saveProject() {}, unitMm: () => 1000, renderLayers() {}, renderer: { request() {} } });
  return { doc, project, ids: doc.addEntities('a', ents) };
}

test('26: SAHNE — kimliği olmayan, seçilmemiş armatür dışarıda kalır; sonradan eklenen sayılır', () => {
  const k = kur([ins(1, 1), ins(3, 1)]), ring = [0, 0, 4, 0, 4, 2, 0, 2];
  const e2 = k.doc.items.get(k.ids[1]).e; delete e2.uid; // DXF'ten gelen armatürün kimliği yok
  const st = createStudy(k.doc, [k.ids[0]], ring);
  assert.equal(st.lums.length, 1); assert.ok(e2.uid); assert.deepEqual(st.excluded, [e2.uid]);
  computeStudy(k.doc, st); assert.equal(st.lums.length, 1, 'seçilmeyen armatür hesaba girmez');
  const [id3] = k.doc.addEntities('b', [ins(2, 1)]); delete k.doc.items.get(id3).e.uid;
  computeStudy(k.doc, st); assert.equal(st.lums.length, 2, 'alana yeni giren armatür kimliği olmasa da sayılır');
  setHost(null);
});

test('27: ISIKKIRLILIGI — sıfır boylu çizgi sonraki pencerelerin yerini kaydırmaz', () => {
  const k = kur([ins(0, 0)]), P = { zone: 'E3', period: 'once', z0: 1, z1: 3, write: true, name: 'Komşu' };
  const r = cmdObtrusive({ doc: k.doc }, [[[5, 5], [5, 5]], [[10, -1], [10, 1]], [[20, -1], [20, 1]]], P);
  assert.equal(r.res.windows.length, 2);
  const L = [...k.doc.items.values()].map((x) => x.e).filter((e) => e.layer === LAYER);
  assert.deepEqual(L.filter((e) => e.type === 'LINE').map((e) => [e.startPoint.x, e.endPoint.x]), [[10, 10], [20, 20]]); // eskiden ikinci sonuç x = 10'daki çizgiye, birincisi 5,5 noktasına yazılıyordu
  const T = L.filter((e) => e.type === 'TEXT' && /Ev /.test(e.text)); assert.equal(T.length, 2); assert.ok(r.res.windows[0].EvMax > r.res.windows[1].EvMax, 'yakın pencere daha aydınlık');
  setHost(null);
});

test('28: yakın çevre ve arka plan, görev alanının ölçüm yönünü taşır', () => {
  const kare = (a, b, c, d) => [{ x: a, y: b }, { x: c, y: b }, { x: c, y: d }, { x: a, y: d }];
  const s = taskSurfaces({ r: 'task', o: 'h', z: 0.75, E: 500, U: 0.6, m: 'Esz', ma: 90, f: -1 }, { loops: [kare(4, 2, 6, 3)] }, [kare(0, 0, 10, 6)]).surfaces;
  assert.equal(s.length, 3); assert.ok(s[0].az !== 0); for (const x of s) assert.deepEqual([x.measure, x.az, x.N], [s[0].measure, s[0].az, s[0].N], x.role);
});

test('29: eşzamanlılık çarpanı 2 iken "en çok N sürücü" kararla çelişmez', () => {
  const lib = new Map([['A', { id: 'A', Ipeak: 20, tw: 200, P: 30 }], ['T', { id: 'T', maxPerMcb: { B16: 10 } }]]), mcb = { curve: 'B', In: 16 }, cfg = { ...DEFAULT_INRUSH, simultaneous: 2 };
  // elle: √2·3·16 = 67,88 A; 67,88 / (20·2) = 1,69 → 1 sürücü. Tablo: 10 / 2 = 5
  assert.equal(circuitInrush({ drivers: { A: 1 } }, lib, mcb, cfg).nMax, 1); assert.equal(circuitInrush({ drivers: { A: 1 } }, lib, mcb).nMax, 3);
  for (const id of ['A', 'T']) for (let n = 1; n <= 12; n++) for (const c of [DEFAULT_INRUSH, cfg]) { const r = circuitInrush({ drivers: { [id]: n } }, lib, mcb, c); assert.equal(r.ratio > 1 + 1e-9, n > r.nMax, `${id} ${n}`); }
  assert.equal(maxDriversPerMcb(lib.get('T'), mcb, cfg).n, 5); assert.equal(maxDriversPerMcb(lib.get('T'), mcb).n, 10); assert.equal(maxDriversPerMcb(lib.get('A'), mcb, cfg).nInrush, 1);
});

test('30: mutlak fotometride akı ölçeği rapora da girer (hesapla aynı)', () => {
  const ph = { format: 'elle', sym: 'rot', planes: [{ a: 0, v: [100, 100] }], pa: [0], gAngles: [0, 180], absolute: true, Imax: 100, info: {}, warnings: [] };
  const a = typeRecord({ id: 'A', ph }), b = typeRecord({ id: 'A', ph, fluxScale: 0.25 });
  yakin(a.lumFlux, 4 * Math.PI * 100, 0.5); yakin(b.lumFlux, a.lumFlux / 4, 1e-9); assert.equal(b.Imax, 25);
});

test('34: tire aralığı includePrerelease ile npm semver gibi davranır (bulgu gerçek değil)', () => {
  // npm semver hyphenReplace: from = `>=${from}${incPr ? '-0' : ''}` — ön sürüm alt sınırda bilerek kabul edilir
  assert.equal(satisfies('1.2.3-alpha.1', '1.2.3 - 2.0.0', { includePrerelease: true }), true); assert.equal(satisfies('1.2.3-alpha.1', '1.2.3 - 2.0.0'), false); assert.equal(satisfies('1.2.2', '1.2.3 - 2.0.0', { includePrerelease: true }), false);
});
