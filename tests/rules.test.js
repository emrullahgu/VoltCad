// Kural motoru (src/rules.js) ve yerleşik paketler (src/rules/*.js): bulgu şeması, facet/kısıt anlamı, paket doğrulama,
// panel.js rowIssues bağdaştırıcısının eski çıktıyla birebir aynılığı, netgraph bulgularının taşınması, durumlar ve CSV.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluate, createContext, listPacks, getPack, registerPack, unregisterPack, validatePack, parsePackJson, matchRestriction, evalFacet,
  makeFinding, findingId, formatMessage, normSeverity, normState, hash36, reconcile, filterFindings, countFindings, findingsCsv,
  newIgnoreStore, ignoreFinding, unignoreFinding, parseIgnoreStore, mergeIgnoreStores, ignoreKeysForUid, addIgnoreKeys, resolveRefs,
  describeFacet, SEVERITIES, toNum,
} from '../src/rules.js';
import { ROW_RULES } from '../src/rules/panel-rows.js';
import drawingPack from '../src/rules/drawing.js';
import { examplePanel, computePanel, computeProject, rowIssues, rowLimits, kindOf, rcdOf, rcdLabel, KINDS } from '../src/panel.js';
import { buildNetGraph } from '../src/netgraph.js';
import { CadDocument } from '../src/document.js';
import { fixture, panel } from './netgraph-fixtures.js';

// ---------------------------------------------------------------- eski rowIssues (dalga-1) — birebir kopya, karşılaştırma için
const nf = (v, d = 2) => (v == null || !isFinite(+v) ? '?' : (+v).toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: d }));
function legacyRowIssues(pn, row) {
  const issues = [];
  const L = row.lim != null || row.limT !== undefined ? { lim: row.lim, limT: row.limT } : rowLimits(pn, row);
  const lim = L.lim ?? +pn.limit, limT = L.limT ?? (+pn.limitTotal > 0 ? +pn.limitTotal : null);
  const EPS = 1e-9;
  if (row.warnIn) issues.push({ kind: 'In', text: `In ${row.InUsed} A < Ib ${nf(Math.max(row.I, row.Imax || 0), 1)} A (In ≥ Ib sağlanmıyor)` });
  if (row.okIz === false) issues.push({ kind: 'Iz', text: `In ${row.InUsed} A > Iz′ ${nf(row.IzC, 1)} A (In ≤ Iz′ sağlanmıyor${row.Sin ? `; en az ${nf(row.Sin, 1)} mm²` : ''})` });
  if (row.needIz) issues.push({ kind: 'IzEl', text: `Iz′ elle girilmeli${row.needIzWhy ? ` (${row.needIzWhy})` : ''}` });
  if (lim > 0 && row.pct > lim + EPS) issues.push({ kind: 'e', text: `%e ${nf(row.pct, 2)} > sınır %${nf(lim, 1)}${row.kind && KINDS[row.kind] ? ` (${KINDS[row.kind].toLocaleLowerCase('tr')})` : ''} (en az ${nf(row.Se, 1)} mm²)` });
  if (limT > 0 && row.cum != null && row.cum > limT + EPS) issues.push({ kind: 'cum', text: `kaynaktan Σ%e ${nf(row.cum, 2)} > sınır %${nf(limT, 1)}` });
  if (row.loop && row.loop.ok === false && !row.loop.viaRcd) issues.push({ kind: 'loop', text: `Zs·Ia = ${nf(row.loop.Zs, 3)} Ω × ${nf(row.loop.Ia, 0)} A = ${nf(row.loop.Zs * row.loop.Ia, 0)} V > U0 = ${pn.U1 || 230} V (otomatik kesme sağlanmıyor; en büyük boy ${nf(row.loop.Lmax, 0)} m)` });
  if (row.loop?.viaRcd) issues.push({ kind: 'loopRcd', warn: true, text: `MCB ile otomatik kesme sağlanmıyor (Zs·Ia = ${nf(row.loop.Zs * row.loop.Ia, 0)} V > U0); ${rcdLabel(row)} KAK ile sağlanır — yalnız TN-S (PE ayrı) bölümde geçerlidir (IEC 60364-4-41 411.4.5)` });
  if (!row.virtual && kindOf(row) === 'priz') {
    const r = rcdOf(row);
    if (!r) issues.push({ kind: 'rcd', text: 'Priz devresinde ≤ 30 mA KAK yok (IEC 60364-4-41 411.3.3 ek koruma)' });
    else if (r.IdN > 30) issues.push({ kind: 'rcd', text: `Priz devresinde KAK ${r.IdN} mA > 30 mA (411.3.3 ek koruma için ≤ 30 mA)` });
  }
  if (row.motor) {
    if (!row.motor.ok) issues.push({ kind: 'motor', text: `Kalkışta açma riski: Ist ≈ ${nf(row.motor.kst, 1)} × ${nf(row.I, 1)} = ${nf(row.motor.Ist, 0)} A; ${row.curve || 'B'}${row.InUsed} ani açmama sınırı ${nf(row.motor.noTrip, 0)} A < 1,2·Ist — D eğrisi, daha büyük In veya motor koruma şalteri seçin` });
    if (row.etaAssumed) issues.push({ kind: 'eta', warn: true, text: `Motor verimi girilmedi: η = ${nf(row.eta, 2)} kabul edildi (Pel = P/η)` });
  }
  if (row.kgMissing) issues.push({ kind: 'kg', warn: true, text: 'Gömülü döşemede gruplama katsayısı (B.52.18/19) girilmedi: kg = 1 ile Iz′ yalnız üst sınırdır, In ≤ Iz′ doğrulanamadı' }); // metin: denetim yapılamadı
  return issues;
}

/** Belirlenimli sözde rastgele (mulberry32) */
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pick = (r, arr) => arr[Math.floor(r() * arr.length)];

function randomPanel(r, i) {
  const pn = examplePanel();
  pn.name = `P${i}`;
  pn.Ze = pick(r, ['', 0.2, 0.8, 2.5, 6]);
  pn.limitTotal = pick(r, ['', 2, 4]);
  pn.method = pick(r, ['C', 'B1', 'D1', 'E']);
  pn.kgBuried = pick(r, ['', '', 0.8]);
  pn.mainIn = pick(r, ['', 10, 63]);
  pn.circuits = Array.from({ length: 6 }, (_, k) => ({
    no: String(k + 1), desc: '', kind: pick(r, ['aydinlatma', 'priz', 'motor', 'diger', undefined]), phase: pick(r, ['L1', 'L2', 'L3', '3F']),
    P: +(r() * 12).toFixed(2), cos: pick(r, [0.8, 0.9, 1]), L: Math.round(r() * 120), cable: pick(r, ['NYM 3x1,5', 'NYY 5x4', 'H07RN-F 3x2,5', 'N2XH 3x6']),
    S: pick(r, [1.5, 2.5, 4, 6, 10]), mat: pick(r, ['Cu', 'Cu', 'Al']), curve: pick(r, ['B', 'C', 'D']), In: pick(r, [0, 0, 6, 16, 32]),
    rcd: r() < 0.6, rcdIdn: pick(r, [10, 30, 100, 300]), rcdType: 'A', eta: pick(r, [undefined, 0.9]), kst: pick(r, [undefined, 6, 8]),
    Iz: pick(r, [undefined, undefined, 25]), group: pick(r, [undefined, 3]),
  }));
  return pn;
}

// sonradan eklenen satır kuralları (girdi, kablo adı, numara, dengesizlik, boy, kst kabulü) eski kopyada yok
const NEW_KINDS = new Set(['data', 'cable', 'dup', 'cumUnb', 'len', 'miss', 'kst', 'loopCmin', 'curveTyp', 'wst']);
const oldIssues = (pn, row) => rowIssues(pn, row).filter((x) => !NEW_KINDS.has(x.kind)).map(({ unk, ...x }) => x); // unk: "kontrol edilemedi" işareti sonradan eklendi

test('panel.js rowIssues bağdaştırıcısı eski çıktıyla birebir aynı (rastgele 240 pano + fikstür projesi)', () => {
  const r = rng(20261130);
  let rows = 0, issues = 0;
  for (let i = 0; i < 40; i++) {
    const pn = randomPanel(r, i);
    for (const row of computePanel(pn).rows) {
      rows++;
      const a = oldIssues(pn, row), b = legacyRowIssues(pn, row);
      issues += b.length;
      assert.deepEqual(a, b);
      // satırdan sınır alanları silinince rowLimits yolu da aynı
      const bare = { ...row }; delete bare.lim; delete bare.limT;
      assert.deepEqual(oldIssues(pn, bare), legacyRowIssues(pn, bare));
    }
  }
  const fx = fixture();
  const list = fx.list.filter((p) => p.name !== 'LA' && p.name !== 'LB');
  for (const [name, res] of computeProject(list, fx.project.source)) {
    const pn = list.find((p) => p.name === name);
    for (const row of res.rows) { rows++; assert.deepEqual(oldIssues(pn, row), legacyRowIssues(pn, row)); }
  }
  assert.ok(rows > 200 && issues > 100, `${rows} satır, ${issues} uygunsuzluk`);
  // tüm satır kuralları en az bir kez tetiklendi
  const kinds = new Set();
  const r2 = rng(7);
  for (let i = 0; i < 60; i++) { const pn = randomPanel(r2, i); for (const row of computePanel(pn).rows) for (const x of rowIssues(pn, row)) kinds.add(x.kind); }
  for (const k of ['In', 'Iz', 'IzEl', 'e', 'loop', 'loopRcd', 'rcd', 'motor', 'eta', 'kg']) assert.ok(kinds.has(k), k);
});

test('satır kuralları: kodlar benzersiz, madde ve öneri var', () => {
  const codes = ROW_RULES.map((r) => r.code);
  assert.equal(new Set(codes).size, codes.length);
  for (const r of ROW_RULES) {
    assert.match(r.code, /^PNL\./);
    assert.ok(r.fix, r.code);
    if (r.kind !== 'eta') assert.match(r.clause, /IEC|İç Tesisler/, r.code);
  }
});

// ---------------------------------------------------------------- şema
test('bulgu şeması: alanlar, şiddet / durum normalleştirme, kararlı kimlik', () => {
  assert.equal(normSeverity('warn'), 'warning');
  assert.equal(normSeverity('Hata'), 'error');
  assert.equal(normSeverity('dimfail'), 'dimfail');
  assert.equal(normSeverity('???'), 'warning');
  assert.equal(normState('new'), 'open');
  assert.equal(normState('fixed'), 'fixed');
  assert.deepEqual(SEVERITIES, ['error', 'dimfail', 'warning', 'info', 'unchecked']);
  const uid = '0'.repeat(25);
  const f = makeFinding({ message: 'x', refs: { uids: [uid], panel: 'TP-1', circuit: 3, ents: [{ sheet: 'Model', id: 7, uid }] }, data: { a: 1 } }, { code: 'T.A', severity: 'warn', clause: 'IEC 60364-4-41 411.3.3', fix: 'düzelt' }, { id: 'p', source: 'dim' });
  for (const k of ['id', 'code', 'severity', 'message', 'text', 'pack', 'source', 'rule', 'clause', 'fix', 'fixCmd', 'state', 'mode', 'refs', 'uid', 'data']) assert.ok(k in f, k);
  assert.equal(f.severity, 'warning');
  assert.equal(f.state, 'open');
  assert.equal(f.refs.circuit, '3');
  assert.deepEqual(f.uid, [uid]);
  assert.equal(f.text, f.message);
  assert.equal(f.id, findingId('T.A', { uids: [uid], panel: 'TP-1', circuit: '3' }));
  assert.match(f.id, /^T\.A@[0-9a-z]{7,}$/);
  assert.equal(hash36('abc'), hash36('abc'));
  assert.notEqual(hash36('abc'), hash36('abd'));
  // UID yoksa kimlik nesne kimliğinden
  assert.notEqual(findingId('X', { ents: [{ sheet: 'Model', id: 1 }] }), findingId('X', { ents: [{ sheet: 'Model', id: 2 }] }));
});

// ---------------------------------------------------------------- kısıt + facet
test('kısıtlar: eşitlik, enumeration, pattern (tam eşleşme), min/max, uzunluk', () => {
  assert.ok(matchRestriction('1,5', 1.5));
  assert.ok(matchRestriction(true, true));
  assert.ok(!matchRestriction('true ', true));
  assert.ok(matchRestriction('E-PRIZ', { pattern: 'E-.*' }));
  assert.ok(!matchRestriction('XE-PRIZ', { pattern: 'E-.*' }), 'kalıp baştan sona eşleşmeli');
  assert.ok(matchRestriction('B', { enumeration: ['B', 'C'] }));
  assert.ok(!matchRestriction('D', { enumeration: ['B', 'C'] }));
  assert.ok(matchRestriction('10', { min: 10, max: 20 }));
  assert.ok(!matchRestriction('10', { minExclusive: 10 }));
  assert.ok(!matchRestriction('abc', { min: 0 }));
  assert.ok(matchRestriction('abc', { minLength: 2, maxLength: 3 }));
  assert.ok(!matchRestriction('abcd', { maxLength: 3 }));
  assert.ok(matchRestriction('x', { not: 'y' }));
  assert.ok(!matchRestriction('x', { pattern: '(' }), 'geçersiz kalıp eşleşmez');
  assert.ok(Number.isNaN(toNum('12abc')));
  assert.equal(toNum('2,5'), 2.5);
});

test('facet kardinalitesi (IDS): required / optional / prohibited', () => {
  const t = (props, attrs = {}) => ({ type: 'INSERT', label: 'S', get: (k) => props[k], attr: (k) => (k in attrs ? attrs[k] : null) });
  const req = { facet: 'attr', name: 'GUC', value: { min: 0 } };
  assert.equal(evalFacet(t({}, { GUC: '100' }), req), true);
  assert.equal(evalFacet(t({}, {}), req), false, 'required: yoksa başarısız');
  assert.equal(evalFacet(t({}, {}), { ...req, cardinality: 'optional' }), true, 'optional: yoksa geçer');
  assert.equal(evalFacet(t({}, { GUC: 'x' }), { ...req, cardinality: 'optional' }), false, 'optional: varsa kısıt');
  assert.equal(evalFacet(t({}, { GUC: '5' }), { facet: 'attr', name: 'GUC', cardinality: 'prohibited' }), false);
  assert.equal(evalFacet(t({}, {}), { facet: 'attr', name: 'GUC', cardinality: 'prohibited' }), true);
  assert.equal(evalFacet(t({ warnMain: true }), { facet: 'prop', name: 'warnMain', value: true, cardinality: 'prohibited' }), false);
  assert.equal(evalFacet(t({ warnMain: false }), { facet: 'prop', name: 'warnMain', value: true, cardinality: 'prohibited' }), true);
  // uygulanabilirlikte eksik değer eşleşmez (optional olsa da)
  assert.equal(evalFacet(t({}, {}), { ...req, cardinality: 'optional' }, 'applicability'), false);
  assert.equal(evalFacet(t({ layer: 'E-PRIZ' }), { facet: 'layer', value: { pattern: 'E-.*' } }), true);
  assert.equal(evalFacet(t({}), { facet: 'entity', value: 'INSERT' }), true);
  assert.match(describeFacet({ facet: 'attr', name: 'GUC', cardinality: 'prohibited' }), /GUC özniteliği bulunmamalı/);
});

test('ileti şablonu: alan, ondalık, öznitelik, eksik değer', () => {
  const t = { label: 'TP-1', get: (k) => ({ main: 16, It: 17.456, 'feeder.cable': undefined, name: 'TP-1' }[k] ?? (k === 'feeder.cable' ? 'NYY' : undefined)), attr: (k) => (k === 'GUC' ? 'abc' : null) };
  assert.equal(formatMessage('{name}: {main} A < {It:1} A ({attr:GUC}) {yok} {label}', t), 'TP-1: 16 A < 17,5 A (abc) — TP-1');
});

// ---------------------------------------------------------------- paket doğrulama
test('paket doğrulama ve JSON paketi (işlev yasak, kalıp derlenir)', () => {
  assert.deepEqual(validatePack(JSON.parse(JSON.stringify(drawingPack)), { allowCode: false }), []);
  for (const p of listPacks()) assert.deepEqual(validatePack(p), [], p.id);
  assert.ok(validatePack({ id: 'a b', rules: [] }).some((e) => /kimliği/.test(e)));
  const bad = { id: 'u', rules: [
    { code: 'U.1', scope: 'nope', requirements: [{ facet: 'prop', name: 'x' }] },
    { code: 'U.1', scope: 'entity', requirements: [{ facet: 'attr', value: { pattern: '(' } }] },
    { code: 'U.3', scope: 'entity', severity: 'felaket', requirements: [{ facet: 'zzz' }] },
    { code: 'U.4', scope: 'entity' },
    { code: 'U.5', scope: 'entity', requirements: [{ facet: 'prop', name: 'x', cardinality: 'bazen', value: { min: 'a' } }] },
  ] };
  const errs = validatePack(bad).join('\n');
  for (const re of [/kapsam/, /tekrarlanıyor/, /geçersiz kalıp/, /name gerekli/, /şiddet/, /facet/, /requirements/, /kardinalite/, /min sayı/]) assert.match(errs, re);
  const js = parsePackJson('{"id":"x","rules":[{"code":"X.1","scope":"entity","requirements":[{"facet":"layer","value":"0"}]}]}');
  assert.equal(js.errors.length, 0);
  assert.equal(js.pack.user, true);
  assert.match(parsePackJson('{').errors[0], /JSON okunamadı/);
  assert.ok(validatePack({ id: 'f', rules: [{ code: 'F.1', scope: 'entity', check: () => null }] }, { allowCode: false }).some((e) => /işlev/.test(e)));
  assert.throws(() => registerPack({ id: 'bozuk', rules: [{ code: 'B', scope: 'x' }] }), /geçersiz/);
});

// ---------------------------------------------------------------- değerlendirme
test('fikstür: netgraph bulguları NET.* olarak, pano satırları rowIssues ile aynı, döngüde kısmi hesap', () => {
  const fx = fixture();
  const res = evaluate({ doc: fx.doc, project: fx.project });
  assert.deepEqual(res.errors, []);
  const G = buildNetGraph(fx.doc, fx.project);
  const net = res.findings.filter((f) => f.pack === 'net');
  assert.equal(net.length, G.issues.length);
  for (const i of G.issues) assert.ok(net.some((f) => f.code === `NET.${i.kind.toUpperCase()}` && f.message === i.text && f.severity === i.severity), i.kind);
  const dc = net.find((f) => f.code === 'NET.DRIVERCONFLICT');
  assert.ok(dc.refs.uids.length >= 2 && dc.refs.ents.length >= 2);
  const nip = net.find((f) => f.code === 'NET.NOTINPANEL');
  assert.equal(nip.refs.panel, 'TP-2'); assert.equal(nip.refs.circuit, '9');
  assert.equal(net.find((f) => f.code === 'NET.MISSINGPARENT').refs.panel, 'TP-X');
  // döngü: hesap kısmi yapılır ve PNL.CALC raporlanır
  const calc = res.findings.find((f) => f.code === 'PNL.CALC');
  assert.match(calc.message, /döngüsü.*LA, LB hesaba katılmadı/);
  // pano satırı bulguları rowIssues ile birebir
  const list = fx.list.filter((p) => p.name !== 'LA' && p.name !== 'LB');
  const P = computeProject(list, fx.project.source);
  const rowCodes = new Set(ROW_RULES.map((r) => r.code));
  for (const [name, r] of P) {
    const pn = list.find((p) => p.name === name);
    for (const row of r.rows) {
      const want = rowIssues(pn, row).map((x) => x.text).sort();
      const got = res.findings.filter((f) => rowCodes.has(f.code) && f.refs.panel === name && f.refs.circuit === String(row.no)).map((f) => f.message).sort();
      assert.deepEqual(got, want, `${name}/${row.no}`);
    }
  }
  // çizim paketi: GUC'suz priz, E- dışı katman
  assert.ok(res.findings.some((f) => f.code === 'DRW.GUC'));
  assert.ok(res.findings.some((f) => f.code === 'DRW.LAYER' && f.refs.uids.length === 1));
  assert.equal(res.counts.open, res.findings.length);
  // sıralama: önce hata
  const ranks = res.findings.map((f) => SEVERITIES.indexOf(f.severity));
  assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b));
});

test('pano düzeyi bildirime dayalı kurallar: ana şalter, besleme Iz, kesme kapasitesi', () => {
  const pn = examplePanel();
  pn.mainIn = 6; pn.Ik3 = 10; pn.Icn = 6;
  pn.feeder = { cable: 'NYY 5x1,5', L: 30, S: 1.5, mat: 'Cu' };
  const res = evaluate({ project: { list: [pn] } }, { packs: ['panel'] });
  const main = res.findings.find((f) => f.code === 'PNL.MAIN');
  assert.match(main.message, /^Ana şalter 6 A < talep akımı \(Ib = [\d,]+ A, en yüklü faz [\d,]+ A\)$/);
  assert.equal(main.refs.panel, 'TP-1');
  assert.equal(main.clause, 'IEC 60364-4-43 433.1 (Ib ≤ In)');
  assert.ok(res.findings.some((f) => f.code === 'PNL.ICN' && /Ik3 10 kA > Icn 6 kA/.test(f.message)));
  pn.mainIn = 250; pn.feeder.S = 1.5;
  const r2 = evaluate({ project: { list: [pn] } }, { packs: ['panel'] });
  assert.ok(r2.findings.some((f) => f.code === 'PNL.FEEDIZ' && /NYY 5x1,5: ana şalter 250 A > Iz′/.test(f.message)));
  assert.ok(!r2.findings.some((f) => f.code === 'PNL.MAIN'));
  // IzEl → unchecked
  pn.circuits[0].mat = 'Al';
  const r3 = evaluate({ project: { list: [pn] } }, { packs: ['panel'] });
  assert.equal(r3.findings.find((f) => f.code === 'PNL.IZEL').severity, 'unchecked');
});

test('kararlı kimlik, yok sayma, düzeldi durumu, süzgeç ve sayım', () => {
  const fx = fixture();
  const input = { doc: fx.doc, project: fx.project };
  const a = evaluate(input);
  const b = evaluate(input);
  assert.deepEqual(a.findings.map((f) => f.id).sort(), b.findings.map((f) => f.id).sort(), 'aynı girdi → aynı kimlikler');
  const target = a.findings.find((f) => f.code === 'NET.EMPTYCIRCUIT');
  const st = newIgnoreStore();
  ignoreFinding(st, target, 'bilerek boş');
  const c = evaluate(input, { ignored: st, prev: a.findings });
  assert.equal(c.findings.find((f) => f.id === target.id).state, 'ignored');
  assert.equal(c.counts.ignored, 1);
  assert.equal(c.counts.warning, a.counts.warning - 1);
  // sorunu gider: ADP/2 devresine güç ver → bulgu "düzeldi"
  fx.list[0].circuits[1].P = 1;
  const d = evaluate(input, { ignored: st, prev: a.findings });
  const fixed = d.findings.find((f) => f.id === target.id);
  assert.equal(fixed.state, 'fixed');
  assert.equal(d.findings.at(-1).state, 'fixed', 'düzelenler sonda');
  const e = evaluate(input, { prev: d.findings });
  assert.ok(!e.findings.some((f) => f.state === 'fixed' && f.id === target.id), 'düzelen bir sonraki turda düşer');
  assert.equal(evaluate(input, { prev: a.findings, keepFixed: false }).findings.filter((f) => f.state === 'fixed').length, 0);
  // kapatılan kuralın / paketin eski bulguları "düzeldi" sayılmaz
  const off = evaluate(input, { prev: a.findings, disabledPacks: new Set(['drawing']), disabledRules: new Set(['NET']) });
  assert.ok(!off.findings.some((f) => f.state === 'fixed' && (f.pack === 'drawing' || f.pack === 'net')));
  // süzgeç
  const errs = filterFindings(a.findings, { severities: ['error'] });
  assert.ok(errs.length && errs.every((f) => f.severity === 'error'));
  assert.ok(filterFindings(a.findings, { packs: ['drawing'], text: 'katman' }).every((f) => f.code === 'DRW.LAYER'));
  assert.ok(filterFindings(a.findings, { text: 'tp-2/9' }).some((f) => f.code === 'NET.NOTINPANEL'));
  assert.equal(countFindings([{ severity: 'error', state: 'open' }, { severity: 'error', state: 'ignored' }]).error, 1);
  // reconcile Map / nesne ile de çalışır
  assert.equal(reconcile([{ id: 'x' }], [], new Map([['x', 1]]))[0].state, 'ignored');
});

test('paket / kural seçimi ve hatalı kuralın yalıtılması', () => {
  const fx = fixture();
  const only = evaluate({ doc: fx.doc, project: fx.project }, { packs: ['drawing'] });
  assert.ok(only.findings.every((f) => f.pack === 'drawing'));
  const noLayer = evaluate({ doc: fx.doc, project: fx.project }, { packs: ['drawing'], disabledRules: new Set(['DRW.LAYER']) });
  assert.ok(!noLayer.findings.some((f) => f.code === 'DRW.LAYER'));
  const noPanel = evaluate({ doc: fx.doc, project: fx.project }, { disabledPacks: new Set(['panel', 'net']) });
  assert.ok(noPanel.findings.every((f) => f.pack === 'drawing'));
  registerPack({ id: 'zz-patlak', rules: [{ code: 'ZZ.1', scope: 'project', check: () => { throw new Error('bom'); } }, { code: 'ZZ.2', scope: 'project', check: () => ({ message: 'çalıştı' }) }] });
  try {
    const r = evaluate({ project: { list: [] } }, { packs: ['zz-patlak'] });
    assert.deepEqual(r.errors.map((e) => e.rule), ['ZZ.1']);
    assert.equal(r.findings.length, 1);
    assert.equal(r.findings[0].message, 'çalıştı');
  } finally { unregisterPack('zz-patlak'); }
  assert.equal(getPack('zz-patlak'), null);
});

test('kullanıcı JSON paketi: nesne kapsamı, katman/blok/öznitelik facetleri', () => {
  const doc = new CadDocument();
  const ids = doc.addEntities('t', [
    { type: 'LINE', layer: 'E-PRIZ', colorIndex: 256, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 0, z: 0 } },
    { type: 'LINE', layer: 'MIMARI', colorIndex: 256, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 1, z: 0 } },
    { type: 'CIRCLE', layer: 'E-PRIZ', colorIndex: 256, center: { x: 0, y: 0, z: 0 }, radius: 1 },
  ]);
  const { pack } = parsePackJson(JSON.stringify({ id: 'ofis', name: 'Ofis standardı', rules: [
    { code: 'OFS.LINE', scope: 'entity', severity: 'warning', applicability: [{ facet: 'entity', value: { enumeration: ['LINE', 'LWPOLYLINE'] } }],
      requirements: [{ facet: 'layer', value: { pattern: 'E-.*' } }], message: '{type} çizgisi {layer} katmanında' },
    { code: 'OFS.DEF', scope: 'entity', severity: 'info', applicability: [{ facet: 'entity', value: 'CIRCLE' }], requirements: [{ facet: 'prop', name: 'radius', value: { min: 2 } }] },
  ] }));
  registerPack(pack, { allowCode: false });
  try {
    const r = evaluate({ doc, project: null }, { packs: ['ofis'] });
    assert.equal(r.findings.length, 2);
    const l = r.findings.find((f) => f.code === 'OFS.LINE');
    assert.equal(l.message, 'LINE çizgisi MIMARI katmanında');
    assert.equal(l.refs.ents[0].id, ids[1]);
    assert.equal(l.refs.uids[0], doc.items.get(ids[1]).e.uid);
    assert.match(r.findings.find((f) => f.code === 'OFS.DEF').message, /radius alanı ≥ 2/);
  } finally { unregisterPack('ofis'); }
});

test('pano / devre bulgularının çizim başvuruları tembel çözülür', () => {
  const fx = fixture();
  const ctx = createContext({ doc: fx.doc, project: fx.project });
  const r = evaluate(ctx, { packs: ['panel'] });
  const f = makeFinding({ message: 'x', refs: { panel: 'TP-1', circuit: '1' } }, { code: 'T' });
  const ents = resolveRefs(f, r.ctx);
  assert.ok(ents.length >= 4, 'üç spot + güzergâh');
  assert.ok(ents.some((e) => e.id === fx.id.s1));
  const p = makeFinding({ message: 'x', refs: { panel: 'TP-1' } }, { code: 'T' });
  assert.ok(resolveRefs(p, ctx).some((e) => e.id === fx.id.pTP1));
});

test('CSV: BOM, ; ayraç, tırnak kaçışı, Türkçe başlıklar', () => {
  const f = makeFinding({ message: 'a "b"; c', refs: { panel: 'TP-1', circuit: '2' } }, { code: 'T.1', severity: 'error', clause: '411.3.3', fix: 'öneri' }, { id: 'p' });
  const csv = findingsCsv([f], { title: 'Başlık', date: '30.11.2026' });
  assert.ok(csv.startsWith('﻿"Başlık"'));
  const lines = csv.split('\r\n');
  assert.equal(lines[1], '"Tarih";"30.11.2026"');
  assert.match(lines[3], /^"Şiddet";"Durum";"Kod"/);
  assert.equal(lines[4], `"Hata";"Açık";"T.1";"p";"a ""b""; c";"TP-1";"2";"411.3.3";"öneri";"";"${f.id}"`);
});

test('yok sayma deposu: doğrulama, birleştirme, DXF XDATA anahtarları', () => {
  const u1 = 'a'.repeat(25), u2 = 'b'.repeat(25);
  const st = newIgnoreStore();
  const f1 = makeFinding({ message: 'x', refs: { uids: [u1, u2] } }, { code: 'DRW.LAYER' });
  const f2 = makeFinding({ message: 'y', refs: { uids: [u1] } }, { code: 'DRW.GUC' });
  const f3 = makeFinding({ message: 'z', refs: { panel: 'TP-1', circuit: '1' } }, { code: 'PNL.RCD' });
  for (const f of [f1, f2, f3]) ignoreFinding(st, f, 'not', '2026-11-30');
  assert.equal(ignoreKeysForUid(st, u1), `${f1.id};${f2.id}`);
  assert.equal(ignoreKeysForUid(st, u2), f1.id);
  assert.equal(ignoreKeysForUid(st, 'yok'), '');
  const back = newIgnoreStore();
  assert.equal(addIgnoreKeys(back, `${f1.id};${f2.id};bozuk anahtar`, u1), 2);
  addIgnoreKeys(back, f1.id, u2);
  assert.deepEqual(back.items[f1.id].uids, [u1, u2]);
  const parsed = parseIgnoreStore(JSON.parse(JSON.stringify({ items: { ...st.items, 'kötü': {}, 'X@1': null } })));
  assert.deepEqual(Object.keys(parsed.items).sort(), [f1.id, f2.id, f3.id].sort());
  assert.equal(parsed.items[f3.id].panel, 'TP-1');
  assert.equal(parseIgnoreStore(null).v, 1);
  const m = mergeIgnoreStores(newIgnoreStore(), parsed);
  assert.equal(Object.keys(m.items).length, 3);
  assert.equal(unignoreFinding(st, f1.id), true);
  assert.equal(unignoreFinding(st, f1.id), false);
});

test('kendi panosu olmayan devre (projede pano yok): boş proje hatasız', () => {
  const r = evaluate({ doc: null, project: { list: [panel('A', null, [['1', 1]])] } });
  assert.deepEqual(r.errors, []);
  assert.ok(r.stats.rules > 10);
  assert.equal(evaluate({}).findings.length, 0);
});
