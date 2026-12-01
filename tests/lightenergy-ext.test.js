// Aydınlatma enerjisi eklentisi (src/ext/lightenergy.js): sahte ana makineyle komut kayıtları, armatür gücü (fotometri dosyası /
// kullanıcı değeri), devre bağlı yükü, AYDGUCYAZ (geri alınabilir), sürücü ani akımı kural paketi, FOTOMETRİ sonucu → LPD,
// SAHNE çalışmasından LENI bölgesi ve sahne programı, rapor bölümü ve diyaloglar. Veriler sentetiktir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost, publishLightResult } from '../src/ext-api.js';
import '../src/ext/scenes.js';
import '../src/ext/lightenergy.js';
import {
  store, collectLums, writeLumPower, energyCheck, lpdFromResult, zonesFromStudies, addStudyZones, addResultZones, computeLeni,
  circuitSummary, typePower, leafDriver, parseSchedule, mcbResolver,
} from '../src/ext/lightenergy.js';
import { stateOf } from '../src/ext/scenes.js';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { newPanel } from '../src/panel.js';
import { addFile } from '../src/light/phfile.js';
import { getPack, evaluate, createContext } from '../src/rules.js';
import { getAttr } from '../src/electrical.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const isoText = (watt = 36) => ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map(() => 100)], flux: 10000, sets: [{ flux: 10000, watt }] });

function el(tag, attrs = {}, ...kids) {
  return { tag, attrs, kids: kids.flat().filter((k) => k != null), value: attrs.value ?? '', checked: !!attrs.checked,
    append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); }, replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, click() {} };
}
const text = (n) => (n == null ? '' : typeof n === 'string' || typeof n === 'number' ? String(n) : (n.kids || []).map(text).join('') + (n.textContent && !n.kids?.length ? n.textContent : ''));
function find(n, pred, out = []) { if (n && typeof n === 'object') { if (pred(n)) out.push(n); for (const k of n.kids || []) find(k, pred, out); } return out; }
const button = (root, label) => find(root, (n) => n.tag === 'button' && text(n).includes(label))[0];

function setup({ watt = 36 } = {}) {
  const doc = new CadDocument();
  ensureSymbolBlock(doc, 'VC_ARMATUR_PANEL');
  const project = { ext: {}, list: [] };
  const msgs = [], dialogs = [];
  const ed = { doc, sel: new Set(), ucs: { a: 0 }, run(n) { const a = registry.commands[String(n).toUpperCase()] || n; return registry.actions[a]?.(this, H.app); } };
  const H = {
    app: { inLayout: false, message: (m, bad) => msgs.push(bad ? `!${m}` : m) }, editor: ed, get doc() { return doc; }, get modelDoc() { return doc; },
    h: el, toast: (m, bad) => msgs.push(bad ? `!${m}` : m), fmt: (v, d = 2) => (Number.isFinite(+v) ? (+v).toFixed(d) : '—'), renderLayers() {},
    openDlg: (build) => new Promise((resolve) => { const f = el('form'); dialogs.push(f); build(f, resolve, () => {}); }),
    project: () => project, saveProject() {}, unitMm: () => 1,
  };
  ed.app = H.app;
  setHost(H);
  const S = { params: { Hm: 2.8, wp: 0.8, MF: 0.8, spacing: 1, defType: 'A' }, runs: [], calc: {}, files: {}, types: [], blockMap: {} };
  S.types.push({ id: 'A', hash: addFile(S, 'iso.ldt', isoText(watt)), phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0, emitW: 0 });
  project.ext.photometry = S;
  return { doc, ed, H, project, msgs, dialogs, S };
}
const at = (pano, devre, more = []) => [{ type: 'ATTRIB', tag: 'PANO', text: pano }, { type: 'ATTRIB', tag: 'DEVRE', text: devre }, ...more];
const ins = (x, y, extra = {}) => ({ type: 'INSERT', layer: 'E-AYDINLATMA', colorIndex: 256, name: 'VC_ARMATUR_PANEL', insertionPoint: { x, y, z: 0 }, xScale: 600, yScale: 600, zScale: 600, rotation: 0, ...extra });
const room = () => ({ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }] });
function panel(rows) {
  const pn = newPanel();
  pn.name = 'P1';
  pn.circuits = rows.map(([no, curve, In]) => ({ no, desc: 'Aydınlatma', kind: 'aydinlatma', phase: 'L1', P: 0.1, cos: 0.95, L: 10, cable: 'NYM 3x1,5', S: 1.5, curve, In, rcd: false }));
  return pn;
}
function build(o) {
  const ctx = setup(o);
  ctx.ids = ctx.doc.addEntities('armatür', [ins(1000, 1000, { attribs: at('P1', '1') }), ins(3000, 1000, { attribs: at('P1', '1') }), ins(2000, 3000, { attribs: at('P1', '2') }), room()]);
  return ctx;
}

test('kayıtlar: LENI / AYDGUCYAZ / SURUCUDENETIM / LPD (Türkçe takma adlar), kural paketi, menü, rapor bölümü', () => {
  for (const c of ['LENI', 'AYDENERJI', 'AYDINLATMAENERJISI', 'LIGHTENERGY']) assert.equal(registry.commands[c], 'lightenergy');
  for (const c of ['AYDGUCYAZ', 'ARMATURGUCYAZ', 'ARMATÜRGÜÇYAZ', 'LUMPOWERWRITE']) assert.equal(registry.commands[c], 'lumpowerwrite');
  for (const c of ['SURUCUDENETIM', 'SÜRÜCÜDENETİM', 'ANIAKIM', 'INRUSHCHECK']) assert.equal(registry.commands[c], 'inrushcheck');
  for (const c of ['LPD', 'GUCYOGUNLUGU', 'GÜÇYOĞUNLUĞU']) assert.equal(registry.commands[c], 'lpdlist');
  assert.ok(getPack('aydinlatma-enerji'));
  assert.ok(registry.menu.some((m) => m.kbd === 'LENI'));
  for (const a of ['lightenergy', 'lumpowerwrite', 'inrushcheck', 'lpdlist']) assert.equal(typeof registry.actions[a], 'function');
});

test('armatür gücü: fotometri dosyasındaki giriş gücü, kullanıcı değeri öncelikli; devre bağlı yükü', () => {
  const { doc, project } = build();
  const lums = collectLums(doc);
  assert.equal(lums.length, 3);
  assert.deepEqual(lums.map((l) => l.P), [36, 36, 36]);
  assert.deepEqual(lums.map((l) => `${l.pano}/${l.devre}`), ['P1/1', 'P1/1', 'P1/2']);
  assert.ok(lums.every((l) => l.declared === null));
  store().typeP.A = 40;
  assert.deepEqual(collectLums(doc).map((l) => l.P), [40, 40, 40]);
  assert.equal(typePower(null), null);
  assert.ok(project.ext.lightenergy, 'proje verisinde (.vcad) saklanır');
});

test('gücü bilinmeyen tip: GUCBILINMIYOR bulgusu, AYDGUCYAZ yazmaz', () => {
  const { doc } = build({ watt: 0 });
  const lums = collectLums(doc);
  assert.ok(lums.every((l) => l.P === null && l.unknownP === 1));
  const f = energyCheck(doc);
  assert.ok(f.some((x) => x.code === 'AYD.GUCBILINMIYOR'));
  assert.equal(writeLumPower(doc).written, 0);
});

test('AYDGUCYAZ: GUC özniteliği armatür gücüyle yazılır, tek adımda geri alınır; bulgular kapanır', () => {
  const { doc, ed, msgs, ids } = build();
  let f = energyCheck(doc);
  assert.deepEqual(f.filter((x) => x.code === 'AYD.GUCYOK').map((x) => x.refs.circuit).sort(), ['1', '2']);
  ed.run('AYDGUCYAZ');
  assert.match(msgs.at(-1), /3 armatürün GUC/);
  assert.equal(getAttr(doc.items.get(ids[0]).e, 'GUC'), '36');
  f = energyCheck(doc);
  assert.equal(f.filter((x) => /^AYD\.GUC/.test(x.code)).length, 0);
  // seçimle yalnız bir armatür
  doc.undo();
  assert.equal(getAttr(doc.items.get(ids[0]).e, 'GUC') || '', '');
  ed.sel = new Set([ids[2]]);
  ed.run('AYDGUCYAZ');
  assert.equal(getAttr(doc.items.get(ids[2]).e, 'GUC'), '36');
  assert.equal(getAttr(doc.items.get(ids[0]).e, 'GUC') || '', '');
  // ikinci çalıştırma: değişiklik yok
  assert.equal(writeLumPower(doc, [ids[2]]).written, 0);
});

test('sürücü ani akımı: pano cetvelindeki MCB ile kural motoru bulgusu; üretici tablosu hata üretir', () => {
  const { doc, project, ed, msgs, dialogs } = build();
  project.list = [panel([['1', 'B', 10], ['2', 'C', 16]])];
  const S = store();
  S.drivers = [{ id: 'D1', Ipeak: 25, tw: 200, P: 36 }];
  S.typeDrv.A = { d: 'D1', n: 1 };
  const mcb = mcbResolver(createContext({ doc, project }));
  assert.deepEqual(mcb('P1', '1'), { curve: 'B', In: 10 });
  assert.equal(mcb('P1', '9'), null);
  // B10: √2·3·10 = 42,4 A < 2 × 25 A → aşım (temkinli → uyarı)
  let res = evaluate({ doc, project }, { packs: ['aydinlatma-enerji'] });
  let inr = res.findings.filter((x) => x.code === 'AYD.ANIAKIM');
  assert.equal(inr.length, 1);
  assert.equal(inr[0].refs.circuit, '1');
  assert.equal(inr[0].severity, 'warning');
  assert.equal(inr[0].pack, 'aydinlatma-enerji');
  // üretici tablosu: B10 için en çok 1 sürücü → hata
  S.drivers = [{ id: 'D1', Ipeak: 25, tw: 200, P: 36, maxPerMcb: { B10: 1 } }];
  res = evaluate({ doc, project }, { packs: ['aydinlatma-enerji'] });
  inr = res.findings.filter((x) => x.code === 'AYD.ANIAKIM');
  assert.equal(inr[0].severity, 'error');
  // SURUCU özniteliği tip atamasından önce gelir ("ID*2")
  const e = doc.items.get(doc.order[2]).e;
  e.attribs.push({ type: 'ATTRIB', tag: 'SURUCU', text: 'd1*2' });
  assert.deepEqual(collectLums(doc)[2].drivers, { D1: 2 });
  assert.deepEqual(leafDriver({ path: [e] }, 'A'), { id: 'D1', n: 2 });
  // devre özeti + diyalog
  const sum = circuitSummary(doc);
  assert.deepEqual(sum.rows.map((r) => r.key), ['P1/1', 'P1/2']);
  assert.equal(sum.rows[0].r.status, 'fail');
  assert.equal(sum.rows[1].mcb.curve, 'C');
  ed.run('SURUCUDENETIM');
  assert.ok(msgs.some((m) => /Sürücü \/ bağlı yük denetimi: 2 devre/.test(m)));
  assert.match(text(dialogs.at(-1)), /AŞIM/);
});

test('FOTOMETRİ sonucu → LPD (kanca), LPD sınır profili ve bulgu, LPD listesi, sonuçtan bölge', () => {
  const { doc, msgs, dialogs, ed } = build();
  const S = store();
  const types = [{ id: 'A', ph: { info: { sets: [{ flux: 10000, watt: 36 }] } }, lampSet: 0 }];
  const res = { source: 'FOTOMETRI', name: 'Oda 1', toM: 0.001, ring: [0, 0, 4000, 0, 4000, 4000, 0, 4000], stats: { Eavg: 300 }, instances: [{ type: types[0], typeId: 'A' }, { type: types[0], typeId: 'A' }], measure: 'Eh' };
  const r = lpdFromResult(res);
  near(r.A, 16); near(r.P, 72); near(r.lpd, 4.5); near(r.lpdn, 1.5);
  publishLightResult(res);
  assert.equal(S.results.length, 1);
  assert.match(msgs.at(-1), /LPD 4,5 W\/m²/);
  publishLightResult(res);
  assert.equal(S.results.length, 1, 'aynı ad: güncellenir');
  S.lpdUser = { profiller: { b: { ad: 'Kullanıcı büro', lpd_max: 4 } } };
  S.lpdProfile = 'b';
  assert.ok(energyCheck(doc).some((x) => x.code === 'AYD.LPD'));
  ed.run('LPD');
  assert.match(text(dialogs.at(-1)), /Oda 1/);
  assert.equal(addResultZones(), 1);
  assert.equal(S.zones[0].source, 'fotometri');
  near(S.zones[0].A, 16); near(S.zones[0].Pn, 72);
  assert.equal(addResultZones(), 1, 'ikinci kez: güncelleme, yeni bölge yok');
  assert.equal(S.zones.length, 1);
  assert.equal(lpdFromResult({ ...res, ring: [] }), null);
});

test('SAHNE çalışmasından LENI bölgesi: kontrol grubu başına anma gücü ve sahne programı', () => {
  const ctx = build();
  ctx.ed.sel = new Set(ctx.ids);
  ctx.ed.run('SAHNE');
  const study = stateOf(ctx.doc).studies.at(-1);
  assert.ok(study);
  const zs = zonesFromStudies(ctx.doc);
  assert.equal(zs.length, 1);
  near(zs[0].A, 16, 1e-9, 'alan m²');
  assert.equal(zs[0].Pn, 108);
  assert.deepEqual(zs[0].groups.map((g) => [g.id, g.P]).sort(), [['C:P1/1', 72], ['C:P1/2', 36]]);
  assert.deepEqual(zs[0].groups.map((g) => g.id).sort(), study.groups.map((g) => g.id).sort(), 'grup kimlikleri SAHNE ile aynı');
  assert.equal(addStudyZones(ctx.doc), 1);
  const S = store();
  const z = S.zones.find((x) => x.study === study.id);
  z.tD = 2000; z.tN = 0;
  let L = computeLeni(ctx.doc);
  near(L.zones[0].WL, 108 * 2000 / 1000);
  // sahne programı: Tam ışık 1000 h + kısılmış sahne 1000 h (P1/2 kapalı, P1/1 %50)
  study.scenes.push({ id: 'sc2', name: 'Kısık', def: 1, levels: { 'C:P1/1': 0.5, 'C:P1/2': 0 } });
  z.schedule = parseSchedule('Tam ışık=1000; Kısık=1000').map((x) => ({ scene: study.scenes.find((s) => s.name === x.scene)?.id || x.scene, h: x.h }));
  assert.equal(z.schedule.length, 2);
  S.defaultsUser = { karartma: { p0: 0 } };
  L = computeLeni(ctx.doc);
  assert.equal(L.zones[0].method, 'program');
  near(L.zones[0].WL, (1000 * 108 + 1000 * 72 * 0.5) / 1000);
  // kullanıcı alanları güncellemede korunur
  z.name = 'Büro A';
  addStudyZones(ctx.doc);
  assert.equal(S.zones.filter((x) => x.study === study.id).length, 1);
  assert.equal(S.zones.find((x) => x.study === study.id).name, 'Büro A');
  // çalışma silinirse basit yönteme düşülür ve bildirilir
  stateOf(ctx.doc).studies.length = 0;
  L = computeLeni(ctx.doc);
  assert.equal(L.zones[0].method, 'basit');
  assert.ok(L.issues.some((x) => x.includes('SAHNE')));
});

test('LENI diyaloğu ve rapor bölümü', async () => {
  const ctx = build();
  const S = store();
  S.zones.push({ id: 'z1', name: 'Koridor', A: 20, Pn: 100, tD: 1000, tN: 1000, fc: 'yok', parasitic: 'yok' });
  S.drivers = [{ id: 'D1', Ipeak: 10, tw: 200, P: 36 }];
  S.typeDrv.A = { d: 'D1', n: 1 };
  ctx.project.list = [panel([['1', 'B', 16], ['2', 'B', 16]])];
  ctx.ed.run('LENI');
  const dlg = ctx.dialogs.at(-1);
  assert.match(text(dlg), /Bölgeler \(LENI\)/);
  assert.match(text(dlg), /Armatür tipleri — güç ve sürücü/);
  button(dlg, 'LENI hesapla').attrs.onclick();
  assert.match(text(dlg), /Koridor/);
  assert.match(text(dlg), /10/); // LENI = 200/20
  button(dlg, 'Bölge ekle').attrs.onclick();
  assert.equal(S.zones.length, 2);
  button(dlg, 'Kurgusal örnek sürücü ekle').attrs.onclick();
  assert.ok(S.drivers.some((d) => d.sample));
  // rapor
  const out = [];
  const D = { heading: (s) => out.push(`#${s}`), para: (s) => out.push(s), table: (cols, rows) => out.push(rows.map((r) => r.join('|')).join('\n')) };
  for (const fn of registry.reportSections) { try { fn(D, {}); } catch { /* diğer bölümler */ } }
  const rep = out.join('\n');
  assert.match(rep, /Aydınlatma enerjisi — LENI, LPD ve sürücü ani akımı/);
  assert.match(rep, /Koridor/);
  assert.match(rep, /P1\/1/);
  assert.match(rep, /15193-1:2017/);
});
