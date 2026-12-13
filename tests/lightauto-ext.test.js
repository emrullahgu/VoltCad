// lightauto eklentisi (src/ext/lightauto.js): sahte ana makineyle ARMYERLES, ACILYERLES, ACILBELGE; tek geri alma adımı,
// .vcad / DXF XDATA kalıcılığı, rapor kaynakları ve PDF belge paketi. Veriler kurgusaldır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registry, setHost } from '../src/ext-api.js';
import '../src/ext/room.js';
import * as LA from '../src/ext/lightauto.js';
import * as EM from '../src/ext/emergency.js';
import { state as reportsState } from '../src/ext/reports.js';
import { CadDocument } from '../src/document.js';
import { entityXdataItems } from '../src/dxfcompat.js';

function setup() {
  const doc = new CadDocument();
  const project = { ext: {} };
  const msgs = [];
  const ed = { doc, sel: new Set(), ucs: { a: 0 }, run(n) { const a = registry.commands[String(n).toUpperCase()] || n; return registry.actions[a]?.(this, H.app); } };
  const H = {
    app: { inLayout: false, message: (m) => msgs.push(m), fileName: 'deneme.vcad' }, editor: ed, get doc() { return doc; }, get modelDoc() { return doc; },
    h: () => ({ append() {}, replaceChildren() {} }), toast: (m) => msgs.push(m), openDlg: () => Promise.resolve(null),
    project: () => project, saveProject() {}, unitMm: () => 1, saveBlob() {},
  };
  ed.app = H.app;
  setHost(H);
  return { doc, ed, H, project, msgs };
}
const pl = (pts, closed = false, extra = {}) => ({ type: 'LWPOLYLINE', layer: '0', flag: closed ? 1 : 0, vertices: pts.map(([x, y]) => ({ x, y })), ...extra });
const ins = (name, x, y, extra = {}) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 600, yScale: 600, zScale: 600, rotation: 0, ...extra });
const formsMap = () => Object.fromEntries(fs.readdirSync('forms/emergency').filter((f) => f.endsWith('.vform')).map((f) => [`../../forms/emergency/${f}`, fs.readFileSync(`forms/emergency/${f}`, 'utf8')]));
const inserts = (doc, flag) => [...doc.items.values()].map((it) => it.e).filter((e) => e.type === 'INSERT' && e[LA.FLAG] === flag);

test('komut adları (Türkçe + İngilizce), menü, XDATA alanı, belge kancası, rapor kaynakları', () => {
  for (const [c, a] of [['ARMYERLES', 'la_layout'], ['ARMYERLEŞ', 'la_layout'], ['LIGHTLAYOUT', 'la_layout'], ['AUTOLUM', 'la_layout'],
    ['ACILYERLES', 'la_emerg'], ['ACİLYERLEŞ', 'la_emerg'], ['EMLAYOUT', 'la_emerg'], ['ACILBELGE', 'la_doc'], ['EMDOC', 'la_doc'], ['ACILTESTKAYIT', 'la_testlog'], ['EMTESTLOG', 'la_testlog']]) {
    assert.equal(registry.commands[c], a, c);
    assert.equal(typeof registry.actions[a], 'function');
  }
  for (const k of ['ARMYERLES', 'ACILYERLES', 'ACILBELGE']) assert.ok(registry.menu.some((m) => m.kbd === k), k);
  assert.ok(registry.nativeHooks.some((h) => h.key === 'lightauto'));
  for (const k of ['acil_armaturler', 'acil_test_defteri', 'acil_ozerklik']) assert.equal(typeof registry.reportSources[k]?.rows, 'function', k);
  const f = registry.xdataFields.find((x) => x.key === LA.FLAG);
  assert.equal(f.get({ [LA.FLAG]: 'g' }), 'g');
  assert.equal(f.get({ [LA.FLAG]: 'x' }), undefined);
  const back = {}; f.set(back, 'e'); assert.equal(back[LA.FLAG], 'e');
  assert.ok(entityXdataItems(new CadDocument(), { type: 'INSERT', name: 'A', [LA.FLAG]: 'e' }, new Map()).some(([c, v]) => c === 1000 && v === LA.FLAG));
});

test('ARMYERLES: 10×8 m oda → Em ≥ 500, U0 ≥ 0,6; armatürler tek commit; yeniden çalıştırmada yinelenmez', () => {
  const { doc, ed } = setup();
  const [r] = doc.addEntities('oda', [pl([[0, 0], [10000, 0], [10000, 8000], [0, 8000]], true)]);
  const calc = LA.cmdLayout(ed, [r], { E: 500, U0min: 0.6, MF: 0.8 });
  const row = calc.rows[0];
  assert.ok(row.res.ok && row.res.verify.Em >= 500 && row.res.verify.U0 >= 0.6, row.err || JSON.stringify(row.res?.verify));
  assert.equal(inserts(doc, 'g').length, 0, 'yalnız hesap: çizim değişmez');
  const n0 = doc.undoStack.length;
  const p1 = LA.cmdLayout(ed, [r], { place: true });
  assert.equal(doc.undoStack.length, n0 + 1, 'tek geri alma adımı');
  assert.equal(p1.placed, row.res.n);
  const g = inserts(doc, 'g');
  assert.equal(g.length, row.res.n);
  assert.ok(g.every((e) => e.layer === LA.GEN_LAYER && e.name === 'VC_ARMATUR_PANEL' && Math.abs(e._illum.z - 3) < 1e-9 && e._illum.t === undefined));
  assert.ok(g.every((e) => e.insertionPoint.x > 0 && e.insertionPoint.x < 10000 && e.insertionPoint.y > 0 && e.insertionPoint.y < 8000));
  assert.ok(doc.blocks.has('VC_ARMATUR_PANEL'));
  const p2 = LA.cmdLayout(ed, [r], { place: true });
  assert.equal(p2.removed, row.res.n);
  assert.equal(inserts(doc, 'g').length, row.res.n, 'değiştir: eski otomatik armatürler silindi');
  assert.equal([...doc.items.values()].filter((it) => it.e.type === 'MTEXT' && it.e[LA.FLAG] === 'g').length, 1);
  doc.undo();
  assert.equal(inserts(doc, 'g').length, row.res.n);
  doc.undo();
  assert.equal(inserts(doc, 'g').length, 0);
  assert.throws(() => LA.cmdLayout(ed, [], {}), /oda/);
});

test('ARMYERLES: döndürülmüş oda — ızgara oda kenarlarına paralel, armatürler oda içinde', () => {
  const { doc, ed } = setup();
  const a = Math.PI / 6, c = Math.cos(a), s = Math.sin(a);
  const R = ([x, y]) => [x * c - y * s + 2000, x * s + y * c + 1000];
  const [r] = doc.addEntities('oda', [pl([[0, 0], [12000, 0], [12000, 6000], [0, 6000]].map(R), true)]);
  const out = LA.cmdLayout(ed, [r], { place: true, E: 300, U0min: 0.4 });
  assert.ok(out.rows[0].res.ok);
  const g = inserts(doc, 'g');
  assert.ok(g.length > 0 && g.every((e) => Math.abs(e.rotation - a) < 1e-9));
  const ring = [[0, 0], [12000, 0], [12000, 6000], [0, 6000]].map(R).flat();
  assert.ok(g.every((e) => LA._internal.insideRingFlat(e.insertionPoint.x, e.insertionPoint.y, ring)));
});

test('ACILYERLES: etiketli kaçış yolu + yangın ekipmanı → yerleşim sonrası ACILDENETIM bulgusu 0; tek commit; _acil/_illum', () => {
  const { doc, ed } = setup();
  doc.addEntities('girdi', [
    pl([[0, 0], [22000, 0], [22000, 14000]], false, { _acil: { k: 'route', w: 1.2, ad: 'K1' } }),
    ins('YANGIN_DOLABI', 11000, 1500, { _acil: { k: 'emphasis', t: 'yangin', ad: 'YD-1' } }),
    ins('KAPI', 22000, 14500, { _acil: { k: 'emphasis', t: 'cikis', ad: 'Çıkış' } }),
  ]);
  const n0 = doc.undoStack.length;
  const r = LA.cmdEmergency(ed, { place: true });
  assert.ok(r.placed > 0);
  assert.equal(doc.undoStack.length, n0 + 1, 'tek geri alma adımı');
  assert.ok(r.res.ok, r.res.findings.map((f) => f.message).join(' | '));
  const bad = r.check.findings.filter((f) => f.severity === 'error' || f.severity === 'warning');
  assert.deepEqual(bad.map((f) => f.message), [], 'ACILDENETIM (ext/emergency.js) sonucu');
  assert.equal(r.check.nLum, r.placed);
  const em = inserts(doc, 'e');
  assert.equal(em.length, r.placed);
  assert.ok(em.every((e) => e.name === 'VC_ACIL_AYD' && e.layer === LA.EM_LAYER && e._acil.k === 'lum' && e._acil.ad && EM.isEmergencyInsert(e)));
  assert.ok(em.some((e) => /yön değişimi/i.test(e._acil.ad)));
  assert.ok(em.every((e) => Math.abs(e._illum.z - 2.8) < 1e-9));
  // ikinci çalıştırma: mevcut armatürler yeterli → yeni armatür yok
  const again = LA.cmdEmergency(ed, { place: true });
  assert.equal(again.placed, 0);
  assert.equal(doc.undoStack.length, n0 + 1);
  assert.throws(() => LA.cmdEmergency({ doc: new CadDocument() }, {}), /KACISYOLU/);
});

test('ACILYERLES: ODA kapıları çıkış noktası olarak eklenir (oda modeli sağlayıcısı)', () => {
  const { doc, ed } = setup();
  doc.addEntities('girdi', [
    pl([[0, 0], [10000, 0], [10000, 6000], [0, 6000]], true, { _room: { n: 'Ofis', H: 3 }, layer: 'E-AYD-ODA' }),
    { type: 'LINE', layer: '0', startPoint: { x: 9000, y: 0, z: 0 }, endPoint: { x: 9900, y: 0, z: 0 }, _roomop: { k: 'd', n: 'K1' } },
    pl([[1000, -1500], [20000, -1500]], false, { _acil: { k: 'route', w: 1.5, ad: 'Koridor' } }),
  ]);
  const inp = LA.emergencyInputs(doc, LA.docState(doc).params, 0.001);
  assert.equal(inp.routes.length, 1);
  assert.equal(inp.doors.length, 1, JSON.stringify(inp));
  const r = LA.cmdEmergency(ed, { place: true });
  assert.ok(r.res.ok);
  const d = inp.doors[0];
  assert.ok(inserts(doc, 'e').some((e) => Math.hypot(e.insertionPoint.x / 1000 - d.x, e.insertionPoint.y / 1000 - d.y) <= 2 + 1e-9));
});

test('.vcad kalıcılığı: parametreler, test kayıtları, kullanıcı doğrulamalı profil', () => {
  const { doc } = setup();
  assert.equal(LA.saveNative(doc), undefined, 'değişiklik yoksa veri yazılmaz');
  const st = LA.docState(doc);
  st.params.E = 300; st.params.use = 'konaklama'; st.params.start = '2026-01-10';
  LA.addRecord(doc, { date: '2026-02-11', kind: 'aylik', result: 'uygun', by: 'A' });
  assert.throws(() => LA.addRecord(doc, { date: 'x' }), /tarih/);
  LA.setVerified(doc, 'tr', true);
  assert.equal(LA.setUserProfile(doc, 'en', '{"surum": 1}').ok, false);
  const data = JSON.parse(JSON.stringify(LA.saveNative(doc)));
  const doc2 = new CadDocument();
  LA.loadNative(doc2, data);
  const s2 = LA.docState(doc2);
  assert.equal(s2.params.E, 300); assert.equal(s2.params.use, 'konaklama');
  assert.deepEqual(s2.records, [{ date: '2026-02-11', kind: 'aylik', result: 'uygun', by: 'A', note: '' }]);
  assert.equal(LA.profilesOf(doc2).tr.kullanici_dogruladi, true);
  assert.equal(LA.profilesOf(doc2).en.kullanici_dogruladi, false);
  LA.loadNative(doc2, { params: { MF: 7, years: 99, start: 'bozuk' }, profiles: { tr: { bozuk: 1 } } });
  assert.equal(LA.docState(doc2).params.MF, 0.8);
  assert.equal(LA.docState(doc2).params.years, 10);
  assert.equal(LA.docState(doc2).params.start, '');
  assert.equal(LA.profilesOf(doc2).tr.kullanici_dogruladi, false, 'geçersiz profil yok sayıldı');
});

test('ACILBELGE: PDF belge paketi — armatür listesi, özerklik/profil, test kayıt defteri; rapor yöneticisine kurulum', async () => {
  const { doc, ed } = setup();
  LA.setForms(formsMap());
  assert.deepEqual([...LA.FORMS.keys()], ['acil-armatur-listesi', 'acil-ozerklik', 'acil-test-defteri']);
  doc.addEntities('girdi', [pl([[0, 0], [15000, 0]], false, { _acil: { k: 'route', w: 1.2, ad: 'K1' } })]);
  const r = LA.cmdEmergency(ed, { place: true });
  const st = LA.docState(doc);
  st.params.start = '2026-01-15'; st.params.central = true; st.params.U = 24; st.params.lumW = 3;
  LA.addRecord(doc, { date: '2026-02-14', kind: 'aylik', result: 'uygun', by: 'Teknisyen' });
  const { bytes, book, data } = await LA.makeEmergencyBook();
  const part = (id) => book.parts.find((p) => p.rep?.form.id === id).rep;
  assert.equal(part('acil-armatur-listesi').rows.length, r.placed);
  assert.ok(part('acil-armatur-listesi').rows.every((x) => x.reason));
  const log = part('acil-test-defteri').rows;
  assert.equal(log[0].kind, 'gunluk', 'merkezi sistem: günlük gösterge denetimi');
  assert.ok(log.some((x) => x.result === 'Uygun' && x.by === 'Teknisyen'));
  assert.ok(part('acil-ozerklik').rows.some((x) => x.group === 'Merkezi akü' && /Ah/.test(x.value)));
  assert.ok(data.battery.Ah > 0);
  const s = Buffer.from(bytes).toString('latin1');
  assert.ok(s.startsWith('%PDF'));
  assert.equal((s.match(/\/Type \/Page /g) || []).length, book.pageCount);
  // kayıtlı rapor kaynağı belge verisini okur (RAPORLAR)
  assert.equal(registry.reportSources.acil_armaturler.rows({ doc }).length, r.placed);
  assert.equal(LA.installForms(), 3);
  assert.ok(reportsState().forms['acil-test-defteri']);
});
