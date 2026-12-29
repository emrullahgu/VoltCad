// GPT tam denetim 19, bulgu 4-7, 11-13 ve 16-18: patlayıcı ortam, yıldırım, topraklama, ihracat sınırı.
// Beklenen değerler elle hesaplanmıştır (hesap satırları yanlarında).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { prepared, release, settle } from './_geri-duzenek.js';
import { settleSide } from '../src/sidestate.js';
import { registry } from '../src/ext-api.js';
import { evaluate } from '../src/rules.js';
import * as AX from '../src/ext/atex.js';
import { newSource, normalizeState, editSource, normalizeEx, checkEquipment, combineRequirement, CATEGORY_EPL, EPL_RANK } from '../src/atex.js';
import { sourceLoops, insideLoops, zoneEntities, auditDrawing } from '../src/atex-zones.js';
import { sectionAnalysis, LAYERS, ROD_BLOCK, ensureLpsBlock, makeInsert } from '../src/lightning.js';
import { lpsStale } from '../src/lightning/fresh.js';
import { readOwner } from '../src/ext/lightning.js';
import { riskR1, protectionSelection, sampleInput } from '../src/lightning/risk.js';
import { DEFAULTS as EG, egCalc } from '../src/ext/earthgrid.js';
import { gridEntities, gridNoteStale, rectFrame } from '../src/earthgrid.js';
import '../src/ext/earthlp.js';
import { checkPoints, resolveUTp, evaluateEarthing } from '../src/earthing/method.js';
import { CadDocument } from '../src/document.js';
import { dxfRoundtrip } from './_senaryo-denetim.js';
import { plantModel } from './gridconn-fixtures.js';
import { assessDg, dgCsv } from '../src/net/dergen.js';

after(release);
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const poly = (v, layer = 'DUVAR', flag = 1) => ({ type: 'LWPOLYLINE', layer, colorIndex: 256, flag, vertices: v.map(([x, y, b]) => ({ x, y, bulge: b || 0 })) });
const kare = (x, y, a) => [[x, y], [x + a, y], [x + a, y + a], [x, y + a]];
const ins = (x, y, exMark) => ({ e: { type: 'INSERT', name: 'VC_PRIZ', layer: '0', insertionPoint: { x, y, z: 0 }, exMark }, id: 1, sheet: 'Model' });
/** Model metre, pencereler sahte DOM'da */
async function dunya(ext = {}) {
  const W = await prepared(); W.host.unitMm = () => 1000; Object.assign(W.project.ext ||= {}, ext); settleSide(W.doc); W.onSave = () => settleSide(W.doc);
  W.sec = (ids) => { W.ed.sel.clear(); for (const i of ids) W.ed.sel.add(i); };
  W.dug = (re) => W.dlg.querySelectorAll('button').find((b) => re.test(b.textContent));
  W.al = (k, v) => W.dlg.querySelector(`[data-${k}="${v}"]`);
  return W;
}

// ---------------- 4
test('4: alan kaynağının yay parçası bölgede kalır (iki yön, daire, öteleme, projeyi yeniden açma)', () => {
  const kaynak = (pts, r) => normalizeState(JSON.parse(JSON.stringify({ sources: [newSource({ kind: 'area', pts, zones: [{ zone: '2', r_m: r }] })] }))).sources[0];
  const ic = (s, x, y) => insideLoops(sourceLoops(s, s.zones[0].r_m).loops, x, y);
  // ilk kenar (0,0)-(10,0) dışa yarım daire: merkez (5,0), R = 5 → en alt (5,−5)
  const D = [[0, 0, 1], [10, 0], [10, 10], [0, 10]], T = [[0, 10], [10, 10], [10, 0, -1], [0, 0]]; // T: aynı biçim ters yön
  for (const p of [D, T]) {
    assert.equal(ic(kaynak(p, 0), 5, -2), true); assert.equal(ic(kaynak(p, 0), 5, -4.9), true); assert.equal(ic(kaynak(p, 0), 5, -5.1), false);
    assert.equal(ic(kaynak(p, 2), 5, -6.9), true, '5 + 2 = 7 m'); assert.equal(ic(kaynak(p, 2), 5, -7.1), false);
  }
  // içe yay: (5,2) yarım dairenin içinde, yani alanın dışında
  assert.equal(ic(kaynak([[0, 0, -1], [10, 0], [10, 20], [0, 20]], 0), 5, 2), false);
  // iki yaydan tam daire, R = 5
  const daire = AX.sourceFromEntity(poly([[0, 0, 1], [10, 0, 1]])); assert.equal(daire.kind, 'area');
  assert.equal(ic(kaynak(daire.pts, 0), 5, 4.9), true); assert.equal(ic(kaynak(daire.pts, 1), 5, -5.9), true); assert.equal(ic(kaynak(daire.pts, 1), 5, -6.1), false);
  // ekipman listesi: (5,−2)'deki cihaz bölgededir
  const s = kaynak(D, 0), { ents } = zoneEntities(s, { toM: 1 });
  const a = auditDrawing({ entities: [...ents.map((e, i) => ({ e, id: 'z' + i, sheet: 'Model' })), ins(5, -2)], state: normalizeState({ sources: [s] }) });
  assert.equal(a.rows.length, 1);
});
test('4 eki: madde ya da bölge değişince "doğrulandı" düşer, tek geri al ikisini de getirir', async () => {
  const yeni = () => newSource({ id: 'S1', kind: 'point', pts: [[0, 0]], substance: { group: 'IIB', ait_C: 280, lfl_pct: 3 }, zones: [{ zone: '2', r_m: 1, est: { verified: true } }, { zone: '1', r_m: 0.5, est: { verified: true } }] });
  const v = (fn) => { const s = yeni(); editSource(s, fn); return s.zones.map((z) => z.est?.verified); };
  assert.deepEqual(v((s) => { s.name = 'x'; }), [true, true]); assert.deepEqual(v((s) => { s.grade = 'primary'; }), [true, true]);
  assert.deepEqual(v((s) => { s.substance = { ...s.substance, lfl_pct: 1 }; }), [false, false]);
  assert.deepEqual(v((s) => { s.zones[1].zone = '0'; }), [true, false]);
  const W = await dunya({ atex: normalizeState({ sources: [yeni()] }) }), S = () => W.project.ext.atex.sources[0];
  registry.actions.atex_zone(W.ed, W.app); await settle();
  const n = W.doc.undoStack.length, g = W.al('ex', 'S1-lfl_pct'); g.value = '1'; g.fire('change');
  await new Promise((r) => setTimeout(r, 300)); settleSide(W.doc);
  assert.deepEqual([S().substance.lfl_pct, S().zones[0].est.verified], [1, false]); assert.ok(!W.al('ex', 'S1-v0').checked); assert.equal(W.doc.undoStack.length, n + 1);
  W.doc.undo(); assert.deepEqual([S().substance.lfl_pct, S().zones[0].est.verified], [3, true]);
});

// ---------------- 5
test('5: 5 mm üstü toz tabakası ve eksik TCL / T5mm "uygun" olmaz; aşım yine aşımdır', () => {
  const sat = (sub, ex) => { const s = newSource({ id: 'S1', kind: 'point', pts: [[0, 0]], substance: sub, zones: [{ zone: '21', r_m: 3 }] }); return auditDrawing({ entities: [...zoneEntities(s).ents.map((e, i) => ({ e, id: 'z' + i, sheet: 'Model' })), ins(1, 0, ex)], state: normalizeState({ sources: [s] }) }).rows[0]; };
  const M = { group: 'IIIC', tcl_C: 300, t5_C: 250 }, ex = 'Ex tb IIIC T135°C Db'; // sınır min(⅔·300 = 200, 250 − 75 = 175) = 175 °C ≥ 135
  assert.equal(sat({ ...M, layer_mm: 5 }, ex).status, 'ok');
  const k = sat({ ...M, layer_mm: 10 }, ex); assert.equal(k.status, 'partial'); assert.match(k.result, /^Kontrol edilemedi/); assert.equal(k.checks.dust.tempOk, null);
  assert.equal(sat({ ...M, layer_mm: 10 }, 'Ex tb IIIC T180°C Db').status, 'fail', '180 > 175');
  assert.equal(sat({ group: 'IIIC', tcl_C: 300 }, ex).status, 'partial', 'T5mm yok');
  assert.equal(sat({ group: 'IIIC', tcl_C: 300, layer_mm: 0 }, ex).status, 'ok', 'tabaka yok');
  assert.equal(sat({ group: 'IIIC', t5_C: 250 }, ex).status, 'partial', 'TCL yok');
});

// ---------------- 6
test('6: kategori ile yazılı EPL çelişirse uygun denmez (gaz ve toz, bütün çiftler); olağan dışı geçerli işaretler geçer', () => {
  const ZONE = { Ga: '0', Gb: '1', Gc: '2', Da: '20', Db: '21', Dc: '22' };
  const req = (z) => combineRequirement([{ zone: z, substance: { group: +z < 3 ? 'IIC' : 'IIIC', ait_C: 200, tcl_C: 450, t5_C: 300 } }]);
  for (const D of ['G', 'D']) for (const c of ['1', '2', '3']) for (const l of ['a', 'b', 'c']) for (const z of ['a', 'b', 'c']) {
    const cat = c + D, epl = D + l, w = D === 'G' ? `II ${cat} Ex ia IIC T4 ${epl}` : `II ${cat} Ex ta IIIC T80°C ${epl}`;
    const r = checkEquipment(normalizeEx(w), req(ZONE[D + z])), low = Math.min(EPL_RANK[CATEGORY_EPL[cat]], EPL_RANK[epl]), need = EPL_RANK[D + z];
    const beklenen = low < need ? 'error' : CATEGORY_EPL[cat] !== epl ? 'unchecked' : undefined;
    assert.equal(r.issues[0]?.severity, beklenen, `${w} · Bölge ${ZONE[D + z]}`);
  }
  for (const w of ['II 1/2G Ex db IIC T4 Ga/Gb', 'II 2(1)G Ex db [ia Ga] IIC T4 Gb', 'I M2 / II 2G Ex db I Mb / Ex db IIC T4 Gb', 'II 2G Ex eb IIC T4 Gb / II 3G Ex ec IIC T4 Gc', 'II 2GD Ex db IIC T4 Gb Ex tb IIIC T80°C Db', 'II 2G/2D Ex db IIC T4 Gb Ex tb IIIC T80°C Db', 'II 2G Ex d IIC T4', 'Ex db IIC T4 Gb'])
    assert.deepEqual(checkEquipment(normalizeEx(w), req('1')).issues, [], w);
  assert.equal(checkEquipment(normalizeEx('II 3(1)G Ex db [ia Ga] IIC T4 Gb'), req('1')).ok, false);
  // katalog alanı işaretteki kategoriyle karşılaştırılır
  assert.equal(checkEquipment(normalizeEx({ marking: 'II 3G Ex ec IIC T4', gas: { epl: 'Gb', group: 'IIC', tclass: 'T4' } }), req('1')).ok, false);
});

// ---------------- 7
test('7: zemin seçeneği kapalıyken en alt kottaki düz çatı yapıdır; yalnız çatı seçiliyse seçenek açıkken de', () => {
  const cati = [{ a: [0, 10], b: [20, 10] }], uc = (x, h) => ({ a: [x, 10], b: [x, 10 + h], lps: true });
  for (const ground of [false, true]) {
    const r = sectionAnalysis(cati, 45, { ground }); assert.equal(r.ok, true); assert.equal(r.protected, false); assert.ok(r.structTouches.length);
    // iki kenarda uç, d = 20: sehim p = 45 − √(45² − 10²) = 1,125 m; h = 2 ≥ p korunur, h = 1 < p korunmaz
    for (const [hu, ok] of [[2, true], [1, false]]) assert.equal(sectionAnalysis([...cati, uc(0, hu), uc(20, hu)], 45, { ground }).protected, ok, `h = ${hu}`);
    assert.equal(sectionAnalysis([...cati, uc(10, 2)], 45, { ground }).protected, false, 'ortadaki uç çatı kenarını yandan korumaz');
  }
  // alçak düz çatı + duvar + yüksek çatı, uç yalnız yüksekte
  const L = [{ a: [-40, 5], b: [0, 5] }, { a: [0, 5], b: [0, 10] }, { a: [0, 10], b: [2, 10] }, { a: [1, 10], b: [1, 14], lps: true }];
  const a = sectionAnalysis(L, 45, { ground: false }), b = sectionAnalysis(L, 45, { ground: true });
  assert.equal(a.protected, false); assert.equal(a.lowIs, 'struct'); assert.equal(b.lowIs, 'ground'); assert.equal(b.nLow, 1);
  assert.equal(sectionAnalysis([{ a: [0, 0], b: [20, 0], ground: true }, { a: [5, 0], b: [5, 4], lps: true }], 45).ok, false, 'yalnız zemin ve uç');
  assert.deepEqual(lpsStale({ cls: 'III', last: { section: { cls: 'III', protected: true, height: 0 } } }, null), { section: 'none' }, 'eski sürümün düz çatı sonucu');
});

// ---------------- 11
test('11: patlama riski seçili ama işaret boşsa RC, RM, RW, RZ yine R1\'e katılır ve söylenir', () => {
  const inp = sampleInput(); delete inp.sample; inp.NG = 1; inp.measures = { lps: 'I', peb: 'I' }; Object.assign(inp.zones[0], { rf: 'ex1', LF: 'ex', LO: 'ex' });
  // AD = 15·20 + 6·6·35 + 9π·36 = 2577,876 m² → ND = 2,577876e-3; AM = 1000·35 + π·500² = 820398,16 → NM = 0,82039816
  // RC = ND·1·0,1; RM = NM·(1/2,5)²·0,1; RW = (0,04 + 0,02)·0,1; RZ = (4·0,3 + 2·0,5)·0,1
  // RA = ND·0,02·1e-4; RB = ND·0,02·(0,1·0,1); RU = 0,06·0,01·1e-4; RV = 0,06·0,01·0,01
  const ND = 2.577876e-3, NM = 0.82039816, R1 = ND * 0.1 + NM * 0.016 + 0.006 + 0.22 + ND * 0.02 * 1e-4 + ND * 0.02 * 0.01 + 6e-8 + 6e-6;
  near(R1, 0.23939, 1e-5);
  const r = riskR1(inp); near(r.R1, R1, 1e-6); assert.equal(r.tolerable, false); assert.ok(r.warnings.some((w) => /işaretli değil/.test(w)));
  near(riskR1({ ...inp, special: true }).R1, r.R1, 1e-12); assert.equal(protectionSelection(inp).base.tolerable, false);
  for (const k of [{ rf: 'ex1', LF: 'other', LO: 'none' }, { rf: 'ord', LF: 'ex', LO: 'none' }, { rf: 'ord', LF: 'other', LO: 'ex' }]) { // her tek seçim: LO = 0,1 → RC aynı
    const x = structuredClone(inp); Object.assign(x.zones[0], k); const q = riskR1(x); near(q.comp.RC, ND * 0.1, 1e-6); assert.equal(q.special, true); assert.ok(q.warnings.length);
  }
  const y = sampleInput(); y.special = true; near(riskR1(y).comp.RC, 4 * ND * 0.1, 1e-6); // işaret var, LO seçilmemiş
  const o = sampleInput(); assert.equal(riskR1(o).special, false); assert.deepEqual(riskR1(o).warnings, []); // olağan örnek değişmez
});

// ---------------- 12
test('12: bir satırı bozuk UTp eğrisi bütünüyle reddedilir; eski eğri ve yazılan metin kalır', async () => {
  for (const s of ['0,1 500\n1 BAD', '0,1 500 7', '0,5 200\n0,5 100', '', '1 -5']) assert.ok(checkPoints(s).errors.length, s);
  assert.deepEqual(checkPoints('0,1 500\n0.5;200\n1\t100'), { points: [[0.1, 500], [0.5, 200], [1, 100]], errors: [] });
  const W = await dunya({ earthing: { method: 'en50522', profiles: {} } }), P = () => W.project.ext.earthing.profiles.en50522;
  registry.actions.earthmethod(); await settle();
  const yaz = (s) => { W.al('em', 'points').value = s; W.al('em', 'apply').click(); };
  yaz('0,1 500\n0,5 200\n1 100'); assert.deepEqual(P().noktalar, [[0.1, 500], [0.5, 200], [1, 100]]);
  const v = W.al('em', 'verified'); v.checked = true; v.fire('change'); assert.equal(P().kullanici_dogruladi, true);
  yaz('0,1 500\n0,5 200\n1 BAD');
  assert.deepEqual(P().noktalar, [[0.1, 500], [0.5, 200], [1, 100]]); assert.equal(P().kullanici_dogruladi, true, 'kabul edilmeyen metin doğrulamayı düşürmez');
  assert.equal(W.al('em', 'points').value, '0,1 500\n0,5 200\n1 BAD'); assert.match(W.al('em', 'msg').textContent, /Kaydedilmedi.*1 BAD/);
});
test('12 eki: 10 s\'den önce biten eğrinin ötesinde "uygun" yok; aşım aşımdır, tam eğride değişmez', () => {
  const ov = (n) => ({ noktalar: n, kullanici_dogruladi: true }), K = [[0.1, 500], [0.5, 200]];
  const u = resolveUTp({ method: 'en50522', tf: 1, override: ov(K) }); near(u.UTp, 200); assert.equal(u.beyond, true);
  assert.equal(resolveUTp({ method: 'en50522', tf: 20, override: ov([...K, [10, 85]]) }).beyond, false);
  const ev = (UT) => evaluateEarthing({ method: 'en50522', tf: 1, override: ov(K), UT }).ok; assert.equal(ev(150), null); assert.equal(ev(250), false);
  const st = { ...EG, IG: 400, tf: 1, ts: 0.5 }, es = (n) => ({ method: 'en50522', profiles: { en50522: ov(n) } });
  // bulgunun ağı: Em = 157,04 V; ucu kesik eğride UTp ≤ 200 V bilinir, 100 V sınırlı tam eğride uygunsuz
  const a = egCalc(st, es(K)), b = egCalc(st, es([...K, [1, 100]])); near(a.Em, 157.04, 1e-4);
  assert.equal(a.verdict.etty, null); assert.equal(a.safe, false); assert.equal(a.undetermined, true); assert.equal(b.verdict.etty, false); assert.equal(b.undetermined, false);
  const kod = (e) => evaluate({ doc: null, project: { list: [], ext: { earthgrid: { ...st, report: true }, earthing: e } } }, { packs: ['earthlp'] }).findings.map((f) => `${f.code} ${f.severity}`);
  assert.deepEqual(kod(es(K)), ['TOPRAK.GIRDI unchecked']); assert.deepEqual(kod(es([...K, [1, 100]])), ['TOPRAK.UTP error']);
});

// ---------------- 13
test('13: her ihracat kuralı kendi sınırıyla, GESBAGLANTI ayarı ayrıca denetlenir', () => {
  const { M } = plantModel({}, { bess: 0 });
  const K = (a, b, x = {}) => assessDg({ M, settings: { customRegs: { checks: [{ id: 'A', kind: 'exportLimit', value: a }, { id: 'B', kind: 'exportLimit', value: b }] }, ...x } });
  const ozet = (A) => [...A.checks.map((c) => [c.value, c.ok]), A.export.limit, A.export.ok, A.issues.filter((i) => i.code === 'GEN.EXPORT').length];
  const r = K(150, 10); assert.ok(r.export.P > 80 && r.export.P < 95); // bulgu: 88,75 kW
  assert.deepEqual(ozet(r), [[150, true], [10, false], 10, false, 1]); assert.match(dgCsv(r), /\bB;[^\n]*UYGUN DEĞİL/);
  assert.deepEqual(ozet(K(10, 150)), [[10, false], [150, true], 10, false, 1]);
  assert.deepEqual(ozet(K(150, 200, { exportLimit: 20 })), [[150, true], [200, true], 20, false, 1], 'ayar kuraldan sıkı');
  assert.deepEqual(ozet(K(150, 10, { exportLimit: 1000 })), [[150, true], [10, false], 10, false, 1], 'gevşek ayar kuralı geçersiz kılmaz');
  assert.deepEqual(ozet(K(150, null, { exportLimit: 20 })), [[150, true], [20, false], 20, false, 1], 'boş kural ayarı kullanır, tek bulgu');
  assert.deepEqual(ozet(K(150, 200)), [[150, true], [200, true], 150, true, 0]);
});

// ---------------- 16, 17
const FR = rectFrame(kare(0, 0, 70).map(([x, y]) => ({ x, y })));
test('16: güncel not varken çelişen eski not da bildirilir (pencere, MESAJLAR)', async () => {
  const st = { ...EG, UTp: 1000, IG: 100, report: true }, W = await dunya({ earthgrid: st });
  const not = (IG) => W.doc.addEntities('ağ', gridEntities(FR, egCalc({ ...st, IG })).ents.filter((e) => e.type === 'MTEXT'));
  const [eski] = not(3000); not(100);
  assert.deepEqual(gridNoteStale(W.doc, egCalc(st)), [eski]);
  const bul = () => evaluate({ doc: W.doc, project: W.project }, { packs: ['earthlp'] }).findings.filter((f) => f.code === 'TOPRAK.NOT').map((f) => f.severity);
  assert.deepEqual(bul(), ['unchecked']); W.doc.deleteIds('sil', [eski]); assert.deepEqual(bul(), []);
});
test('17: TOPRAKAG penceresinde Vazgeç projeyi değiştirmez; Ağı çiz ölçüleri yazar', async () => {
  const W = await dunya({ earthgrid: { ...EG, report: true } }), [id] = W.doc.addEntities('d', [poly(kare(500, 500, 40))]);
  const once = JSON.stringify(W.project.ext), ac = async () => { W.sec([id]); registry.actions.earthgrid(W.ed, W.app); await settle(); };
  const oyna = () => { const g = W.al('k', 'IG'); g.value = '50'; g.fire('input'); const m = W.al('k', 'earthMethod'); m.value = 'manual'; m.fire('change'); };
  await ac(); assert.match(W.dlg.textContent, /40 × 40/); oyna(); W.dug(/^Vazgeç$/).click(); await new Promise((r) => setTimeout(r, 300));
  assert.equal(JSON.stringify(W.project.ext), once);
  await ac(); oyna(); W.al('eg', 'place').click(); await settle();
  const g = W.project.ext.earthgrid; assert.deepEqual([g.Lx, g.Ly, g.IG, W.project.ext.earthing.method], [40, 40, 50, 'manual']);
});

// ---------------- 18
test('18: YKPLAN yalnız seçilen çatının çıktısını siler; sahipsiz eski çıktı sorulmadan silinmez; Vazgeç sınıfı değiştirmez', async () => {
  const W = await dunya({ lightning: { cls: 'III' } }), { doc } = W; ensureLpsBlock(doc, ROD_BLOCK);
  const [A, B, ra, rb] = doc.addEntities('ç', [poly(kare(1000, 0, 10)), poly(kare(1020, 0, 10)), makeInsert(ROD_BLOCK, 1005, 5, 1, LAYERS.rod, { YK_H: 'h=2 m' }), makeInsert(ROD_BLOCK, 1025, 5, 1, LAYERS.rod, { YK_H: 'h=2 m' })]);
  const daire = () => doc.order.map((i) => doc.items.get(i).e).filter((e) => e.layer === LAYERS.prot).map((e) => e.center.x).sort();
  const plan = async (ids, f = () => {}) => { W.sec(ids); registry.actions.lps_plan(W.ed, W.app); await settle(); f(); if (W.dlg) W.al('yk', 'plan-place').click(); await settle(); };
  await plan([A, ra]); await plan([B, rb]); assert.deepEqual(daire(), [1005, 1025]);
  await plan([A, ra]); assert.deepEqual(daire(), [1005, 1025], 'yeniden hesap kendi çıktısının yerine geçer');
  assert.equal(W.doc.order.filter((i) => doc.items.get(i).e.layer === LAYERS.note).length, 2);
  // çatı çıktısıyla birlikte 15 m yukarı kopyalandı: aslının yeniden hesabı kopyaya dokunmaz
  const kopya = doc.order.map((i) => doc.items.get(i).e).filter((e) => e._yko && Math.abs(e.center?.x - 1005) < 1).map((e) => ({ ...structuredClone(e), uid: undefined, center: { ...e.center, y: e.center.y + 15 } }));
  const [k] = doc.addEntities('kopya', kopya); await plan([A, ra]); assert.ok(doc.items.has(k)); doc.deleteIds('sil', [k]);
  // eski sürümün işaretsiz çıktısı
  const [e] = doc.addEntities('eski', [{ type: 'CIRCLE', layer: LAYERS.prot, colorIndex: 256, center: { x: 1006, y: 5, z: 0 }, radius: 13 }]);
  await plan([A, ra]); assert.ok(doc.items.has(e));
  await plan([A, ra], () => { const c = W.al('yk', 'del-unknown'); assert.ok(!c.checked); c.checked = true; c.fire('change'); }); assert.ok(!doc.items.has(e)); assert.deepEqual(daire(), [1005, 1025]);
  await plan([A, ra], () => { assert.equal(W.al('yk', 'del-unknown'), null); const s = W.al('yk', 'cls'); s.value = 'I'; s.fire('change'); W.dug(/^Vazgeç$/).click(); });
  assert.equal(W.project.ext.lightning.cls, 'III');
  const m = doc.order.map((i) => doc.items.get(i).e._yko).find(Boolean), x = registry.xdataFields.find((q) => q.key === 'ykout'), h = {};
  x.set(h, x.get({ _yko: m })); assert.deepEqual(h._yko, m); assert.ok(x.get({ _yko: m }).length <= 240); assert.equal(readOwner('{bozuk'), null);
  // işaret .vcad ve DXF gidiş-dönüşünde kalır
  const say = (d) => d.order.map((i) => d.items.get(i).e).filter((q) => q._yko).length, n = say(doc); assert.ok(n >= 4);
  const v = new CadDocument(); v.loadNative(JSON.parse(JSON.stringify(doc.toNative({}))), 'a.vcad'); assert.equal(say(v), n);
  const c = new CadDocument(); c.units = 6; for (const l of [LAYERS.prot, LAYERS.note]) c.addLayer(l, '#ffffff');
  c.addEntities('x', doc.order.map((i) => doc.items.get(i).e).filter((q) => q._yko).map((q) => structuredClone(q))); assert.equal(say(await dxfRoundtrip(c)), n);
});
test('18: YKKESIT ve YKAG da yalnız kendi çıktısını siler', async () => {
  const W = await dunya({ lightning: { cls: 'III' } }), { doc } = W;
  const [p, q, c, d] = doc.addEntities('ç', [poly([[2000, 0], [2000, 8], [2010, 8], [2010, 0]], 'DUVAR', 0), poly([[2030, 0], [2030, 8], [2040, 8], [2040, 0]], 'DUVAR', 0), poly(kare(3000, 0, 20)), poly(kare(3025, 0, 20))]);
  const say = (L) => doc.order.filter((i) => doc.items.get(i).e.layer === L).length;
  const cal = async (a, id, b) => { W.sec([id]); registry.actions[a](W.ed, W.app); await settle(); W.al('yk', b).click(); await settle(); };
  await cal('lps_section', p, 'section-place'); const n = say(LAYERS.trace); await cal('lps_section', q, 'section-place'); assert.equal(say(LAYERS.trace), 2 * n);
  await cal('lps_section', p, 'section-place'); assert.equal(say(LAYERS.trace), 2 * n);
  await cal('lps_mesh', c, 'mesh-place'); const m = say(LAYERS.meshBad); assert.ok(m > 0); await cal('lps_mesh', d, 'mesh-place'); assert.equal(say(LAYERS.meshBad), 2 * m);
  await cal('lps_mesh', c, 'mesh-place'); assert.equal(say(LAYERS.meshBad), 2 * m);
});

// ---------------- ikinci denetim
test('6 eki: ayraçlı yazılan kategori de okunur; koruma tipi yazılı EPL\'yi sağlamıyorsa uygun denmez', () => {
  const R = { 1: { group: 'IIC', ait_C: 200 }, 2: { group: 'IIC', ait_C: 200 }, 21: { group: 'IIIC', tcl_C: 300, t5_C: 250 } };
  const s = (w, z) => { const q = checkEquipment(normalizeEx(w), combineRequirement([{ zone: String(z), substance: R[z] }])); return q.ok ? (q.issues[0]?.severity ?? 'uygun') : 'uygunsuz'; };
  const TOZ = 'Ex db IIC T4 Gb / Ex tb IIIC T80°C Db';
  assert.equal(s(`II 3G/D ${TOZ}`, 21), 'uygunsuz', '3D → Dc < Db'); assert.equal(s(`II 2G/II 3D ${TOZ}`, 21), 'uygunsuz'); assert.equal(s('II 3D/II 3G Ex db IIC T4 Gb', 1), 'uygunsuz');
  assert.equal(s('I M2 / II 2D / II 3G Ex db IIC T4 Gb', 1), 'uygunsuz');
  assert.equal(s(`II 2G/D ${TOZ}`, 21), 'uygun'); assert.equal(s(`II 2G/II 2D ${TOZ}`, 21), 'uygun'); assert.equal(s('II 1G/II 2G Ex ia/ib IIC T4 Ga/Gb', 1), 'uygun');
  // nA, ec, tc yalnız c düzeyi verir (Gc / Dc)
  for (const w of ['II 2G Ex nA IIC T4 Gb', 'Ex ec IIC T4 Gb', 'II 2G Ex nA IIC T4']) { assert.equal(s(w, 1), 'uygunsuz', w); assert.equal(s(w, 2), 'unchecked', w); }
  assert.equal(s('II 2D Ex tc IIIC T80°C Db', 21), 'uygunsuz');
  for (const w of ['Ex ia IIC T4 Gb', 'II 2G Ex d e IIC T4', 'Ex db [ic] IIC T4 Gb', 'II 2G Ex h IIC T4 Gb', 'Ex db op is IIC T4 Gb']) assert.equal(s(w, 1), 'uygun', w);
});
test('7 eki: iki ucu parapetli düz çatı da yapıdır; zemin çizgisi ve kapalı bina kesiti zemindir', () => {
  // R = 45 m, d = 20 m: sehim 1,125 m; uç tepesi çatıdan 0,3 + 0,5 = 0,8 m → küre çatıya değer; 0,3 + 1 = 1,3 m → değmez
  const P = (h, b = 0) => [{ a: [-b, 10], b: [20 + b, 10] }, ...[0, 20].flatMap((x) => [{ a: [x, 10], b: [x, 10.3] }, { a: [x, 10.3], b: [x, 10.3 + h], lps: true }])];
  const r = sectionAnalysis(P(0.5), 45); assert.equal(r.protected, false); assert.equal(r.lowIs, 'struct');
  assert.ok(r.structTouches.some((q) => q.k === 'seg' || Math.abs((q.p || q.a)[1] - 10) < 1e-9));
  assert.equal(sectionAnalysis(P(0.5, 5), 45).lowIs, 'ground', 'duvarların dışına uzanan çizgi zemindir');
  const bina = [[0, 0], [20, 0], [20, 10], [0, 10], [0, 0]], B = bina.slice(1).map((b, i) => ({ a: bina[i], b })); assert.equal(sectionAnalysis(B, 45).lowIs, 'ground');
});
test('18 eki: ortak zemin çizgisi öteki kesitin çıktısını sildirmez; silinip yeniden çizilen çatının eski çıktısı sorulur, yalnız sayılan silinir', async () => {
  const W = await dunya({ lightning: { cls: 'I' } }), { doc } = W; ensureLpsBlock(doc, ROD_BLOCK);
  const say = (L) => doc.order.filter((i) => doc.items.get(i).e.layer === L).length;
  const cal = async (a, ids, b, f = () => {}) => { W.sec(ids); registry.actions[a](W.ed, W.app); await settle(); f(); W.al('yk', b).click(); await settle(); };
  const bina = (x) => poly([[x, 0], [x, 8], [x + 10, 8], [x + 10, 0]], 'DUVAR', 0);
  const [z, p, q] = doc.addEntities('ç', [poly([[6000, 0], [6200, 0]], 'ZEMIN', 0), bina(6050), bina(6080)]);
  await cal('lps_section', [z, p], 'section-place'); const n = say(LAYERS.trace); assert.ok(n > 0);
  await cal('lps_section', [z, q], 'section-place'); assert.equal(say(LAYERS.trace), 2 * n);
  await cal('lps_section', [p, z], 'section-place'); assert.equal(say(LAYERS.trace), 2 * n, 'yeniden hesap yalnız kendi çıktısının yerine geçer');
  const cati = () => poly(kare(7000, 0, 10)), [a, uc] = doc.addEntities('ç', [cati(), makeInsert(ROD_BLOCK, 7005, 5, 1, LAYERS.rod, { YK_H: 'h=2 m' })]);
  await cal('lps_plan', [a, uc], 'plan-place'); assert.equal(say(LAYERS.prot), 1);
  doc.deleteIds('sil', [a]); const [b] = doc.addEntities('ç', [cati()]);
  // I. sınıfta kutu çatıdan 20 m taşar; 7050'deki eski daire ancak sınıf IV'e (60 m) alınınca kutuya girer: sayılmadığı için silinmez
  const [uzak] = doc.addEntities('eski', [{ type: 'CIRCLE', layer: LAYERS.prot, colorIndex: 256, center: { x: 7050, y: 5, z: 0 }, radius: 13 }]);
  await cal('lps_plan', [b, uc], 'plan-place', () => { const c = W.al('yk', 'del-unknown'); assert.ok(c && !c.checked); c.checked = true; c.fire('change'); const s = W.al('yk', 'cls'); s.value = 'IV'; s.fire('change'); });
  assert.ok(doc.items.has(uzak)); assert.equal(say(LAYERS.prot), 2);
});
