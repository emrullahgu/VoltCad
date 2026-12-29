// rc.8 elektrik denemesi: enerji sınıfı / I²t / Icn ekranda girilir ve her yerde aynı yargıya gider; ayarlı şalterin Ir değeri belgelerde yazılır;
// eski "UYGUN" yazısı yenilenir; güvenlik devresi adları; "Yalnız büyüt" koruma iletkenini küçültmez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kur, bekle, El } from './_bosdeger.js';
import { CadDocument } from '../src/document.js';
import { getHost, setHost, registry } from '../src/ext-api.js';
import { cizim } from './_senaryo.js';
import '../src/ext/netmodel.js';
import '../src/ext/undo.js';
import { settleSide } from '../src/sidestate.js';
import { computeProject, newPanel, panelCsv, panelEntities, riserEntities, panelStatus, mainSelDevice } from '../src/panel.js';
import { dimensionProject, applyDimension } from '../src/net/dimension.js';
import { newTccDevice } from '../src/tcc/devices.js';
import { selectivity, setDeviceCatalog } from '../src/selectivity.js';
import { parseI2t, fillEnergyClass } from '../src/net/letinput.js';
import { withstandNote, icnBadText } from '../src/rules/panel-level.js';
import { panelMark, PLACED_FLAG } from '../src/panelmark.js';
import { evaluate, createContext } from '../src/rules.js';
import '../src/ext/cabinet.js';
import { electricalReport } from '../src/elreport.js';
import { fireFindings, safetyCategory, FIRE_CODES } from '../src/rules/fire.js';
import { circuitPlan } from '../src/datagrid.js';
import { applyDevice } from '../src/catalog.js';
import { initPanelUI, panelDialog } from '../src/ui/panel-ui.js';
import { t } from '../src/i18n.js';

const dev = (o = {}) => ({ no: '1', desc: 'Yük', kind: 'diger', phase: 'L1', P: 1, cos: 1, L: 15, S: 2.5, mat: 'Cu', cable: 'NYM 3x2,5', curve: 'C', In: 16, rcd: true, rcdIdn: 30, rcdType: 'A', ...o });
const proje = (row = {}, pn = {}) => ({ source: null, list: [{ ...newPanel(), name: 'A', sys: 'TN-S', method: 'C', Icn: 6, Ze: 0.1, Ik3: 5, mainIn: 40, feeder: { cable: 'NYY 5x16', L: 1, S: 16, mat: 'Cu' }, ...pn, circuits: [dev(row)] }] });
const wst = (P, i = 0) => { const r = computeProject(P.list, null).get('A').rows[i], d = dimensionProject(P, { checkOnly: true, net: null }).rows.find((x) => x.pano === 'A' && x.no === String(r.no)); assert.equal(d.criteria.c2.status, r.wst.status, 'PANO = BOYUTLANDIR'); return [r.wst.status, r.wst.why ?? null]; };

test('enerji sınıfı 3 ve I²t devreden okunur; bilinmeyen, 1 ve 2 kanıt vermez', () => {
  // (115·2,5)² = 82 656 A²s; C16, 6 kA, sınıf 3: 40 000 A²s; 10 kA: 80 000; 1,5 mm²: 29 756
  assert.deepEqual(wst(proje()), ['unchecked', 'I2T']);
  assert.deepEqual(wst(proje({ ecl: 3 })), ['ok', null]);
  assert.deepEqual(wst(proje({ ecl: 3, Icn: 10 })), ['ok', null]);
  for (const ecl of [1, 2]) assert.deepEqual(wst(proje({ ecl })), ['unchecked', 'CLS']);
  assert.deepEqual(wst(proje({ ecl: 3, S: 1.5, cable: 'NYM 3x1,5' })), ['unchecked', 'CLS']);
  assert.deepEqual(wst(proje({ ecl: 3 }, { Icn: 15 })), ['unchecked', 'CLSICN']);
  assert.equal(wst(proje({ ecl: 3 }, { Icn: '' }))[0], 'unchecked', 'Icn bilinmiyor');
  assert.deepEqual(wst(proje({ ecl: 3, Icn: 6 }, { Icn: '' })), ['ok', null], 'Icn devrede yazılı');
  assert.deepEqual(wst(proje({ i2t: 35000 })), ['ok', null]);
  assert.deepEqual(wst(proje({ i2t: 90000 })), ['bad', null]);
  const P = proje({ ecl: 1 }); assert.match(withstandNote(computeProject(P.list, null).get('A'), t), /üreticinin I²t değeri gerekli/);
});

test('girilen devre Icn değeri kesme kapasitesi denetimine de girer ve kaynağı doğru yazılır', () => {
  const P = proje({ Icn: 4.5 }), r = computeProject(P.list, null).get('A');
  assert.match(icnBadText(P.list[0], r, String, t), /girilen Icn: devre 1/);
});

const iki = (f = {}) => ({ source: null, list: [{ ...newPanel(), name: 'A', sys: 'TN-S', Ze: 0.05, Ik3: 5, Icn: 6, mainIn: 63, circuits: [dev()], feeder: { cable: 'NYY 5x25', L: 1, S: 25, mat: 'Cu' } },
  { ...newPanel(), name: 'T', parent: 'A', sys: 'TN-S', Icn: 6, mainIn: 25, circuits: [dev({ In: 10 })], feeder: { cable: 'NYY 5x4', L: 10, S: 4, mat: 'Cu', curve: 'C', In: 25, ...f } }] });
test('tali pano beslemesinin sınıfı ve I²t değeri üst panoda kullanılır', () => {
  const i = 1; // →T satırı; (115·4)² = 211 600; C25 sınıf 3, 6 kA: 52 000
  assert.equal(wst(iki(), i)[0], 'unchecked'); assert.equal(wst(iki({ ecl: 3 }), i)[0], 'ok'); assert.equal(wst(iki({ i2t: 60000 }), i)[0], 'ok');
});

test('pano işlemi yalnız boş ve uygun alanlara yazar', () => {
  const P = iki(), A = P.list[0]; A.circuits.push(dev({ no: '2', ecl: 1 }), dev({ no: '3', curve: 'D' }), dev({ no: '4', In: 80, S: 25 }));
  const res = () => computeProject(P.list, null).get('A');
  assert.equal(fillEnergyClass(A, res(), P.list, 3), 3); // devre 1, →T, ana şalter C63
  assert.deepEqual(A.circuits.map((c) => c.ecl), [3, 1, undefined, undefined]); assert.equal(P.list[1].feeder.ecl, 3); assert.equal(A.mainEcl, 3);
  assert.equal(P.list[1].circuits[0].ecl, undefined); assert.equal(fillEnergyClass(A, res(), P.list, 2), 0);
});

test('I²t girişi: birim tahmin edilmez', () => {
  for (const [s, v] of [['35000', 35000], ['35.000', 35000], ['35 kA²s', 35000], ['12,5 kA2s', 12500], ['800 A²s', 800], ['', null]]) assert.deepEqual(parseI2t(s), { v }, s);
  for (const [s, err] of [['35', 'unit'], ['35.000 kA²s', 'unit'], ['abc', 'num'], ['-5000', 'num'], ['0', 'num'], ['35 k', 'num']]) assert.deepEqual(parseI2t(s), { err }, s);
});

test('ana şalterin sınıfı ve I²t değeri üstteki sigortayla seçicilikte kullanılır', () => {
  const up = newTccDevice('FUSE', { In: 160, fuseClass: 'gG' }), sec = (o) => selectivity(up, mainSelDevice({ ...newPanel(), mainIn: 32, mainCurve: 'C', Icn: 6, ...o }, 32), 3900, { Un: 400 }).level; up.device.fuseSys = 'NH';
  assert.notEqual(sec({}), 'tam'); assert.equal(sec({ mainEcl: 3 }), 'tam'); assert.equal(sec({ mainI2t: 45000 }), 'tam'); assert.notEqual(sec({ mainEcl: 1 }), 'tam');
});

test('önceki şalterin değeri yeni şaltere kalmaz: katalog kaydı, VERITABLO, BOYUTLANDIR', () => {
  const c = dev({ ecl: 3, i2t: 35000 }), ch = applyDevice(c, { id: 'K', kind: 'MCB', electrical: { In: [16], Icn_kA: 6 }, trip: { params: { curve: 'C' } } });
  assert.equal(c.ecl, undefined); assert.equal(c.i2t, undefined); assert.ok(ch.some((x) => x.field === 'i2t'));
  const P = proje({ i2t: 35000 }), pl = circuitPlan(P, [{ key: '0|0', row: { pi: 0, ci: 0 }, fields: { In: { to: 25 } } }]);
  assert.ok('i2t' in pl.patches[0].set && pl.patches[0].set.i2t === undefined);
  const Q = proje({ i2t: 35000, P: 5, S: 6, cable: 'NYM 3x6' }), R = dimensionProject(Q, { net: null, settings: { sizeDevice: true } }); const [d0] = applyDimension(Q, R); assert.equal(d0.i2tOld, 35000);
  assert.ok(Q.list[0].circuits[0].In > 16); assert.equal(Q.list[0].circuits[0].i2t, undefined);
});

test('"Yalnız büyüt": koruma iletkeni küçülmez', () => {
  const P = proje({ phase: '3F', kind: 'diger', P: 44.9, cos: 0.65, In: 100, S: 25, cable: 'NYY 5x25', L: 10 }, { mainIn: 125, Ik3: 6 });
  const r = dimensionProject(P, { net: null, settings: { peMode: 'table', onlyIncrease: true } }).rows[0];
  assert.ok(r.to.S * r.to.n > 25); assert.ok(r.to.Spe * r.to.n >= 25, `PE ${r.to.Spe}`);
  const s = dimensionProject(P, { net: null, settings: { peMode: 'table', onlyIncrease: false } }).rows[0]; assert.ok(s.to.Spe * s.to.n < 25);
});

test('ayarlı ana şalterin Ir değeri raporda, CSV\'de, tek hatta, cetvelde ve kolon şemasında yazılır', async () => {
  const geri = setDeviceCatalog((id) => (id === 'M' ? { id: 'M', kind: 'MCCB', partNo: 'X', electrical: { In: [100] }, trip: { kind: 'TM', params: { Ir: 0.5, Ii: 10 } } } : null));
  try {
    const P = proje({}, { mainIn: 100, mainKind: 'MCCB', mainCatalogId: 'M', mainIi: 1000 }), yaz = (E) => E.filter((e) => e.type === 'TEXT').map((e) => e.text).join('\n');
    const s = yaz(panelEntities(new CadDocument(), P.list[0], [0, 0], 1, P.list, null).entities);
    assert.match(s, /ANA ŞALTER 3x100 A, Ir = 50 A/); assert.match(s, /Ana şalter: 3x100 A, Ir = 50 A/);
    assert.match(yaz(riserEntities(new CadDocument(), P.list, [0, 0], 1, null).entities), /3x100 A, Ir = 50 A/);
    assert.match(panelCsv(P.list[0], P.list), /100 A, Ir = 50/);
    const L = []; class Doc { build() { return new Uint8Array(); } space() {} newPage() {} heading() {} para(x) { L.push(x); } kv(x) { L.push(JSON.stringify(x)); } table() {} }
    await electricalReport(P.list, {}, null, { Doc }); assert.match(L.join('\n'), /MCCB 100 A, Ii = 1\.000 A, Ir = 50 A/); assert.doesNotMatch(L.join('\n'), /BOYUTLANDIR'da denetlen/);
  } finally { geri(); }
});

test('eski sürümün düz "UYGUN" yazan cetveli eski sayılır; not yoksa işaret değişmez', () => {
  const P = proje(), pn = P.list[0], res = computeProject(P.list, null).get('A'), st = panelStatus(pn, res);
  const eski = panelMark(pn, { ...res, rows: res.rows.map(({ wst: _, ...r }) => r) }, st);
  assert.notEqual(panelMark(pn, res, st), eski);
  const Q = proje({ ecl: 3 }), q = computeProject(Q.list, null).get('A'), qs = panelStatus(Q.list[0], q);
  assert.equal(panelMark(Q.list[0], q, qs), panelMark(Q.list[0], { ...q, rows: q.rows.map(({ wst: _, ...r }) => r) }, qs));
  const S = cizim(), { doc } = S; setHost({ ...getHost(), project: () => P, saveProject() {} });
  const id = doc.addEntities('tek', panelEntities(doc, pn, [0, 0], 1, P.list, null).entities).find((i) => doc.items.get(i).e[PLACED_FLAG]);
  const bul = () => evaluate(createContext({ doc, project: P }), {}).findings.filter((x) => x.code === 'PANO.CIZIMESKI').length;
  assert.equal(bul(), 0); doc.items.get(id).e[PLACED_FLAG] = eski; assert.equal(bul(), 1);
  S.go('SEMAGUNCELLE'); assert.equal(bul(), 0);
});

test('güvenlik devresi adları ve birden çok hizmetli besleme', () => {
  const ad = (s) => safetyCategory({ desc: s })?.id ?? null;
  for (const s of ['Panik aydınlatma', 'Panik aydınlatması', 'Acil çıkış armatürleri', 'Acil yönlendirme', 'Acil durum yönlendirme levhaları', 'Çıkış armatürleri']) assert.equal(ad(s), 'acil-aydinlatma', s);
  for (const s of ['Acil anons', 'Acil anons sistemi', 'Yangın paneli']) assert.equal(ad(s), 'yangin-alarm', s);
  for (const s of ['Panik butonu', 'Acil servis priz', 'Acil çıkış kapısı motoru', 'Acil stop', 'Hol aydınlatma']) assert.equal(ad(s), null, s);
  const P = { list: [{ ...newPanel(), name: 'ADP', circuits: [] }, { ...newPanel(), name: 'YP', parent: 'ADP', feeder: { cable: 'NYY 5x16', S: 16, L: 5 }, circuits: [dev({ desc: 'Yangın pompası' }), dev({ no: '2', desc: 'Acil aydınlatma' }), dev({ no: '3', desc: 'Yangın algılama' })] }] };
  const f = fireFindings(P).find((x) => x.refs.circuit == null); assert.match(f.message, /Yangın pompası \/ sprinkler \+ /); assert.match(f.message, /Acil \/ güvenlik aydınlatması/); assert.match(f.message, /Yangın algılama/); assert.doesNotMatch(f.message, /Diğer güvenlik/);
  assert.match(FIRE_CODES['YANGIN.KABLO'].fix, /YANGINKURAL/);
});

test('MESAJLAR önerisi var olan alanı söyler', () => {
  const f = evaluate({ project: proje() }, { packs: ['panel'] }).findings.find((x) => x.code === 'PNL.WSTUNK'); assert.ok(f);
  assert.match(String(f.fix), /PANO penceresinde/); assert.doesNotMatch(String(f.fix), /TCC/);
});

test('PANO penceresi: pano işlemi tek geri alma adımı; I²t birimsiz ve oto In ile yazılmaz, In değişince silinir', async () => {
  const P = { cur: 0, ...iki() }, doc = new CadDocument(); let cur = P.list[0]; P.list[0].Icn = '';
  const save = () => registry.sideState.project(() => doc), H = kur({ project: P, doc, extra: { project: () => P, saveProject: save } }), ileti = [];
  for (const m of ['showModal', 'close']) El.prototype[m] ||= () => {};
  initPanelUI({ get project() { return P; }, get current() { return cur; }, set current(p) { cur = p; }, save, projectResult: (p) => computeProject(P.list, null).get(p.name), descendants: (n) => new Set([n]), confirm: async () => true });
  H.toast = (m) => ileti.push(m); settleSide(doc); panelDialog(); await bekle();
  const k = (key) => (key === 'i2t' ? H.form.querySelector('tbody') : H.form).querySelectorAll(`[data-k="${key}"]`), ver = async (el, v) => { el.value = v; el.fire('change'); H.form.fire('change'); await bekle(); };
  const n = doc.undoStack.length; await ver(k('boardEcl')[0], '1'); assert.equal(doc.undoStack.length, n, 'ok tuşuyla gezilen seçim yazmaz'); await ver(k('boardEcl')[0], '3'); H.form.querySelector('[data-act="boardEcl"]').fire('click'); await new Promise((r) => setTimeout(r, 30));
  assert.equal(doc.undoStack.length, n + 1); assert.deepEqual([P.list[0].circuits[0].ecl, P.list[1].feeder.ecl, P.list[0].mainEcl], [3, 3, 3]);
  doc.undo(); assert.deepEqual([P.list[0].circuits[0].ecl, P.list[1].feeder.ecl, P.list[0].mainEcl], [undefined, undefined, undefined]);
  const c = P.list[0].circuits[0]; await ver(k('i2t')[0], '35'); assert.equal(c.i2t, undefined);
  await ver(k('i2t')[0], '35 kA²s'); assert.equal(c.i2t, 35000);
  c.In = 0; await ver(k('i2t')[0], '40000'); assert.equal(c.i2t, 35000, 'In otomatikken kabul edilmez');
});

test('YANGINKURAL penceresi: tanınmayan devre "bütün devreler" listesinden elle işaretlenir', async () => {
  const P = { cur: 0, ext: {}, ...proje({ desc: 'Kapı motoru' }) }, H = kur({ project: P, doc: new CadDocument(), extra: { project: () => P, saveProject() {} } });
  for (const m of ['showModal', 'close']) El.prototype[m] ||= () => {};
  await import('../src/ext/busbar.js'); registry.actions.firerule(); await bekle();
  const f = H.form, once = JSON.stringify(P); assert.equal(f.querySelectorAll('[data-fr="table"]').length, 0); assert.equal(JSON.stringify(P), once);
  const s = f.querySelector('[data-fr="filtre"]'); s.value = '1'; s.fire('change'); await bekle();
  const tr = f.querySelector('[data-fr="table"]').querySelectorAll('tr').find((x) => /A\/1 Kapı motoru/.test(x.textContent)); assert.ok(tr);
  const k = tr.querySelector('select'); k.value = 'duman-kontrol'; k.fire('change'); await bekle();
  assert.equal(P.list[0].circuits[0].safety, 'duman-kontrol'); assert.ok(fireFindings(P).some((x) => x.code === 'YANGIN.KABLO'));
});
