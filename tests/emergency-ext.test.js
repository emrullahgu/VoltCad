// EN 1838 acil aydınlatma eklentisi (src/ext/emergency.js): sahte ana makineyle etiketleme, denetim, kural motoru,
// .vcad / DXF XDATA kalıcılığı. Veriler kurgusaldır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import * as EM from '../src/ext/emergency.js';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { entityXdataItems } from '../src/dxfcompat.js';
import { evaluate, getPack } from '../src/rules.js';
import { addFile } from '../src/light/phfile.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';

const near = (a, b, tol = 1e-3) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `beklenen ${b}, bulunan ${a}`);
const lam = (F, h, r) => (F * h * h) / (Math.PI * (h * h + r * r) ** 2);

function setup(projectExt = {}) {
  const doc = new CadDocument();
  ensureSymbolBlock(doc, 'VC_ACIL_AYD'); ensureSymbolBlock(doc, 'VC_ARMATUR_PANEL');
  const project = { ext: projectExt };
  const msgs = [];
  const ed = { doc, sel: new Set(), ucs: { a: 0 }, run(n) { const a = registry.commands[String(n).toUpperCase()] || n; return registry.actions[a]?.(this, H.app); } };
  const H = {
    app: { inLayout: false, message: (m) => msgs.push(m) }, editor: ed, get doc() { return doc; }, get modelDoc() { return doc; },
    h: () => ({ append() {}, replaceChildren() {} }), toast: (m) => msgs.push(m), openDlg: () => Promise.resolve(null),
    project: () => project, saveProject() {}, unitMm: () => 1, saveBlob() {},
  };
  ed.app = H.app;
  setHost(H);
  return { doc, ed, H, project, msgs };
}
const ins = (name, x, y, extra = {}) => ({ type: 'INSERT', layer: 'E-ACIL', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 600, yScale: 600, zScale: 600, rotation: 0, ...extra });
const pl = (pts, closed = false) => ({ type: 'LWPOLYLINE', layer: '0', flag: closed ? 1 : 0, vertices: pts.map(([x, y]) => ({ x, y })) });

test('komut adları (Türkçe + İngilizce), menü, kural paketi ve DXF XDATA alanı', () => {
  for (const [c, a] of [['KACISYOLU', 'em_route'], ['KAÇIŞYOLU', 'em_route'], ['ESCAPEROUTE', 'em_route'], ['ANTIPANIK', 'em_antipanic'], ['ANTİPANİK', 'em_antipanic'],
    ['YUKSEKRISK', 'em_highrisk'], ['HIGHRISK', 'em_highrisk'], ['ISARETKONTROL', 'em_signs'], ['SIGNCHECK', 'em_signs'], ['ACILDENETIM', 'em_check'], ['ACILTIP', 'em_type'], ['VURGUNOKTA', 'em_point'], ['ACILKURAL', 'em_rules']]) {
    assert.equal(registry.commands[c], a, c);
    assert.equal(typeof registry.actions[a], 'function');
  }
  assert.ok(registry.menu.some((m) => m.kbd === 'KACISYOLU'));
  const p = getPack('en1838');
  assert.ok(p && p.rules.every((r) => r.scope === 'project' && typeof r.check === 'function'));
  const f = registry.xdataFields.find((x) => x.key === '_acil');
  const e = { type: 'LWPOLYLINE', _acil: { k: 'route', w: 1.5, junk: 1, ad: 'K1' } };
  assert.equal(f.get(e), JSON.stringify({ k: 'route', w: 1.5, ad: 'K1' }));
  const back = {}; f.set(back, f.get(e));
  assert.deepEqual(back._acil, { k: 'route', w: 1.5, ad: 'K1' });
  assert.equal(f.get({ _acil: { k: 'route' } }), undefined, 'genişliksiz kaçış yolu geçersiz');
  assert.equal(f.get({ _acil: { k: 'zzz' } }), undefined);
  assert.equal(EM.sanitizeTag({ k: 'emphasis', t: 'yangin', az: '90' }).az, 90);
  assert.equal(EM.sanitizeTag({ k: 'emphasis', t: 'yok' }), null);
  assert.ok(entityXdataItems(new CadDocument(), e, new Map()).some(([c, v]) => c === 1000 && v === '_acil'));
});

test('KACISYOLU: etiket (tek geri alma adımı), örnek tiple analitik değer, bulgu kural motoruna, işaretleyiciler', () => {
  const { doc, ed, msgs } = setup();
  const [a, b, d, r] = doc.addEntities('ç', [
    ins('VC_ACIL_AYD', 5000, 0), ins('VC_DIN_ARMATUR', 15000, 0, { _state: 'Acil' }), ins('VC_ARMATUR_PANEL', 10000, 0),
    pl([[0, 0], [20000, 0]]),
  ]);
  assert.ok(EM.isEmergencyInsert(doc.items.get(a).e));
  assert.ok(EM.isEmergencyInsert(doc.items.get(b).e), 'dinamik armatür "Acil" durumu');
  assert.ok(!EM.isEmergencyInsert(doc.items.get(d).e), 'normal armatür acil değil');
  const nUndo = doc.undoStack?.length;
  const { n, res } = EM.cmdRoute(ed, [r], { width: '1,2', name: 'K1' });
  assert.equal(n, 1);
  assert.deepEqual(doc.items.get(r).e._acil, { k: 'route', w: 1.2, ad: 'K1' });
  if (nUndo != null) assert.ok(doc.undoStack.length > nUndo);
  assert.equal(res.nLum, 2);
  const route = res.results.find((x) => x.kind === 'route');
  // örnek tip: Φ 200 lm Lambert, Hm 2,8 m, MF 0,8; merkez hattı ucu r = 5 m (diğer armatür 15 m)
  near(route.Emin, 0.8 * (lam(200, 2.8, 5) + lam(200, 2.8, 15)));
  assert.ok(res.findings.some((f) => f.code === 'EM.KACIS.MERKEZ' && f.refs.uids.includes(doc.items.get(r).e.uid)));
  assert.ok(res.findings.some((f) => f.code === 'EM.ORNEK'));
  assert.ok(msgs.some((m) => /EN 1838: 2 acil armatür/.test(m)));
  // işaretleyiciler: E-ACIL-HESAP katmanında, yeniden çalıştırınca yinelenmez
  const cnt = () => [...doc.items.values()].filter((it) => it.e.layer === EM.LAYER).length;
  const c1 = cnt();
  assert.ok(c1 > 0);
  EM.runAndReport(ed);
  assert.equal(cnt(), c1);
  // kural motoru: paket bulguları (proje kapsamı) aynı kimlikle
  const ev = evaluate({ doc }, { packs: ['en1838'] });
  assert.deepEqual(ev.errors, []);
  assert.ok(ev.findings.some((f) => f.code === 'EM.KACIS.MERKEZ' && f.pack === 'en1838' && /EN 1838 4\.2/.test(f.clause)));
  const ev2 = evaluate({ doc }, { packs: ['en1838'] });
  assert.deepEqual(ev2.findings.map((f) => f.id).sort(), ev.findings.map((f) => f.id).sort(), 'kararlı bulgu kimliği');
  // etiketsiz çizimde paket sessiz
  const { doc: d2 } = setup();
  assert.equal(evaluate({ doc: d2 }, { packs: ['en1838'] }).findings.length, 0);
  assert.throws(() => EM.cmdRoute(ed, [r], { width: 0 }), /genişliği/);
});

test('fotometri tipi + acil kaydı (BLF), anti-panik, yüksek risk, vurgu noktası ve işaret kapsamı', () => {
  const ldt = ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map((g) => (g <= 90 ? 318.31 * Math.cos((g * Math.PI) / 180) : 0))], flux: 1000 });
  const S = { params: {}, files: {}, types: [], blockMap: {} };
  S.types.push({ id: 'A', hash: addFile(S, 'acil.ldt', ldt), phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0, emitW: 0 });
  const { doc, ed } = setup({ photometry: S });
  const st = EM.docState(doc);
  st.params.defType = 'A';
  st.recs.A = { blf: 0.5, durationMin: 60 };
  const lums = [];
  for (let x = 1000; x < 10000; x += 2000) for (let y = 1000; y < 8000; y += 2000) lums.push(ins('VC_ACIL_AYD', x, y));
  const ids = doc.addEntities('ç', [...lums, pl([[0, 0], [10000, 0], [10000, 8000], [0, 8000]], true), pl([[0, 0], [2000, 0], [2000, 2000], [0, 2000]], true),
    ins('YANGIN_DOLABI', 1000, 1500), ins('ACIL_YON', 9000, 4000, { rotation: -Math.PI / 2 }), pl([[1000, 4000], [9000, 4000]])]);
  const [room, task, fire, sign, line] = ids.slice(lums.length);
  const T = EM.libraryTypes(doc).types.find((t) => t.id === 'A');
  near(T.em.k, 0.5, 1e-12); assert.equal(T.em.src, 'blf');
  const r1 = EM.cmdArea(ed, [room], 'antipanic', { name: 'Salon' }).res.results.find((x) => x.kind === 'antipanic');
  assert.ok(r1.n > 0 && Number.isFinite(r1.Emin));
  assert.ok(r1.ok, `anti-panik Emin ${r1.Emin}`);
  const r2 = EM.cmdArea(ed, [task], 'highrisk', { Etask: 500, wp: 0.85 }).res.results.find((x) => x.kind === 'highrisk');
  assert.equal(r2.Ereq, 50);
  assert.deepEqual(doc.items.get(task).e._acil, { k: 'highrisk', Et: 500, wp: 0.85 });
  const r3 = EM.cmdEmphasis(ed, [fire], { kind: 'yangin', az: '' }).res.results.find((x) => x.kind === 'emphasis');
  near(r3.dist, 0.5, 1e-9);
  assert.ok(Number.isFinite(r3.E));
  assert.throws(() => EM.cmdEmphasis(ed, [fire], { kind: 'x' }), /türü/);
  // işaret (dönüş −90°: yüz −X yönüne, yolun ucunda; dönüş 0'da yüz −Y'ye bakar): h = 0,1 m içten aydınlatmalı d = 20 m
  EM.cmdRoute(ed, [line], { width: 1 });
  const res = EM.cmdSigns(ed, [sign], { h: '0,1', illum: 'ic' });
  const sg = res.results.find((x) => x.kind === 'signs');
  assert.ok(sg && sg.signs === 1 && sg.ok, JSON.stringify(sg));
  // dıştan aydınlatmalı küçük işaret: d = 100·0,02 = 2 m → kapsam eksik
  const res2 = EM.cmdSigns(ed, [sign], { h: 0.02, illum: 'dis' });
  assert.ok(res2.findings.some((f) => f.code === 'EM.ISARET.KAPSAM'));
  // süre kaydı yeterli, gerekli süre artırılınca hata
  assert.ok(!res2.findings.some((f) => f.code === 'EM.SURE'));
  st.params.requiredMin = 180;
  assert.ok(EM.analyze(doc).findings.some((f) => f.code === 'EM.SURE' && f.severity === 'error'));
});

test('.vcad: ayar / kayıt / kullanıcı tablosu gidiş-dönüş; bozuk veri temizlenir; kullanıcı tablosu sınırları değiştirir', () => {
  const { doc, ed } = setup();
  assert.equal(EM.saveNative(doc), undefined, 'değişiklik yoksa yazılmaz');
  const st = EM.docState(doc);
  st.params.MF = 0.9; st.recs.B = { blf: 0.2 };
  assert.equal(EM.setUserRules(doc, JSON.stringify({ kacis_yolu: { merkez_min_lx: 0.01, bant_min_lx: 0.01, oran_max: 1e6 } })).ok, true);
  assert.equal(EM.setUserRules(doc, '{"kacis_yolu": {"oran_max": "x"}}').ok, false);
  const data = JSON.parse(JSON.stringify(EM.saveNative(doc)));
  const d2 = new CadDocument();
  EM.loadNative(d2, data);
  assert.equal(EM.docState(d2).params.MF, 0.9);
  assert.equal(EM.docState(d2).recs.B.blf, 0.2);
  assert.equal(EM.activeRules(d2).kacis_yolu.merkez_min_lx, 0.01);
  EM.loadNative(d2, { params: { MF: 7, spacing: 'x', signIllum: 'q' }, recs: { Z: { blf: 9 } }, rules: { kacis_yolu: { oran_max: -1 } } });
  assert.equal(EM.docState(d2).params.MF, 0.8);
  assert.equal(EM.docState(d2).params.spacing, 'auto');
  assert.equal(EM.docState(d2).recs.Z.blf, null);
  assert.equal(EM.docState(d2).rules, null, 'geçersiz tablo yüklenmez');
  assert.ok(registry.nativeHooks.some((h) => h.key === 'emergency'));
  // gevşek kullanıcı tablosuyla aynı yol geçer
  const [, r] = doc.addEntities('ç', [ins('VC_ACIL_AYD', 5000, 0), pl([[0, 0], [10000, 0]])]);
  const res = EM.cmdRoute(ed, [r], { width: 1 }).res;
  assert.ok(!res.findings.some((f) => f.code.startsWith('EM.KACIS')));
});
