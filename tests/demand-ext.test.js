// TALEP eklentisi (src/ext/demand.js): kayıtlar, proje durumu, panel.js kancası, yük akışı / kayıp raporu beslemesi,
// profil içe/dışa aktarma, sekme, rapor bölümü, CSV, LISP
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost, getDemandSummary } from '../src/ext-api.js';
import {
  demandRead, demandState, computeDemand, importProfile, copyProfile, deleteProfile, render, reportSection, exportCsv,
  sendToTransformerSelection, panelHook, profileJson, allProfiles, normalizeState, readView,
} from '../src/ext/demand.js';
import { computeLoadFlow } from '../src/ext/loadflow.js';
import { computeAll } from '../src/ext/losses.js';
import { CadDocument } from '../src/document.js';
import { computeProject, newPanel } from '../src/panel.js';
import { buildingProject, buildingNet } from './netmodel-fixtures.js';

function setup(project = buildingProject()) {
  const doc = new CadDocument();
  doc.net = buildingNet();
  const msgs = [], saved = [];
  const mk = (tag, attrs, kids) => ({ tag, attrs: attrs || {}, kids, replaceChildren(...k) { this.kids = k.flat(); }, append(...k) { this.kids.push(...k.flat()); } });
  const h = (tag, attrs, ...kids) => mk(tag, attrs, kids.flat().filter((k) => k != null));
  const H = {
    app: { message: (m) => msgs.push(m), fileName: 'deneme.dxf' }, editor: { run() {} }, renderer: { request() {} },
    get doc() { return doc; }, get modelDoc() { return doc; }, h, $: () => ({ style: {} }), toast: (m, bad) => msgs.push((bad ? '!' : '') + m), fmt: (v, d = 2) => (+v).toFixed(d),
    project: () => project, saveProject() {}, saveBlob: async (...a) => saved.push(a),
  };
  setHost(H);
  return { doc, project, H, msgs, saved, mk };
}
const text = (n) => (n == null ? '' : typeof n === 'string' || typeof n === 'number' ? String(n) : Array.isArray(n) ? n.map(text).join('') : (n.kids || []).map(text).join(''));
const find = (n, pred, out = []) => { if (n && typeof n === 'object') { if (pred(n)) out.push(n); for (const k of n.kids || []) find(k, pred, out); } return out; };
const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);

test('komutlar, menü, sekme, dışa aktarma, rapor, özet kaynağı ve LISP kayıtlı', () => {
  for (const c of ['TALEP', 'TALEPKATSAYISI', 'YUKOZETI', 'YÜKÖZETİ', 'DEMAND', 'DEMANDFACTOR', 'LOADSUMMARY']) assert.equal(registry.commands[c], 'demand', c);
  for (const c of ['TALEPCSV', 'LOADSUMMARYCSV']) assert.equal(registry.commands[c], 'demandcsv', c);
  assert.equal(registry.commands.TALEPPROFIL, 'demandprofile');
  assert.ok(registry.actions.demand && registry.actions.demandcsv && registry.actions.demandprofile);
  assert.ok(registry.menu.some((m) => /TALEP/.test(m.label)));
  assert.ok(registry.tabs.some((t) => t.key === 'demand'));
  assert.ok(registry.exportItems.some((m) => /Yük özeti/.test(m.label)));
  assert.ok(registry.reportSections.includes(reportSection));
  assert.ok(registry.demandSummarySources.length >= 1);
});

test('profil seçilmeden proje eski davranışta; salt okuma eklenti verisi oluşturmaz', () => {
  const { project } = setup();
  const ref = computeProject(project.list, project.source);
  assert.equal([...ref.values()].some((r) => 'demand' in r), false);
  assert.equal(panelHook(project.list[0], ref.get(project.list[0].name).rows), null);
  demandRead();
  computeDemand();
  getDemandSummary();
  assert.equal(project.ext?.demand, undefined);
});

test('proje profili: tüm panolara uygulanır, yük akışı ve özet beslenir; pano "yok" seçimi eski yolu korur', () => {
  const { project } = setup();
  const lf0 = computeLoadFlow();
  const P0 = [...lf0.L.S.sources.values()].reduce((s, x) => s + (x.P || 0), 0);
  const st = demandState();
  assert.equal(project.ext.demand, st);
  st.profile = 'genel-sabit';
  const res = computeProject(project.list, project.source);
  for (const p of project.list) assert.ok(res.get(p.name).demand, p.name);
  // panolar 'diger' sınıfı (genel-sabit 0,8) ve tali (0,9); fikstür ks = 1 → talep düşer
  const lf1 = computeLoadFlow();
  assert.notEqual(lf1, lf0, 'demand durumu önbellek anahtarında');
  const P1 = [...lf1.L.S.sources.values()].reduce((s, x) => s + (x.P || 0), 0);
  assert.ok(P1 < P0 - 1e-6, `yük akışı kaynak gücü azalmalı (${P0} → ${P1})`);
  const sum = getDemandSummary();
  assert.equal(sum.panels.length, project.list.length);
  assert.ok(sum.building.anyProfile && sum.building.anyVerify);
  const adp = project.list.find((p) => p.name === 'ADP-B');
  adp.demand = { profile: 'yok' };
  assert.equal('demand' in computeProject(project.list, project.source).get('ADP-B'), false);
  delete adp.demand;
  st.profile = '';
  assert.equal([...computeProject(project.list, project.source).values()].some((r) => 'demand' in r), false);
});

test('KAYIPRAPOR trafo seçimine bina talebi aktarılır; otomatik yükte de talep kullanılır', () => {
  const { project } = setup();
  demandState().profile = 'genel-sabit';
  const auto = computeAll();
  const { sum } = computeDemand();
  near(auto.net.Sload, sum.building.Sd, 1e-6, 'kayıp raporu trafo yükü = Σ kök pano talep kVA');
  const kva = sendToTransformerSelection();
  assert.equal(project.ext.losses.sel.load, 'manual');
  near(kva, sum.building.Sd, 1e-9); // yuvarlanmaz: sınırdaki trafo bir küçüğe düşerdi
  assert.equal(computeAll().loadKVA, kva);
  const t = computeDemand().trafo;
  assert.ok(t.ok && t.Sr > 0);
});

test('kullanıcı profili içe aktarma, kopyalama, silme ve dışa aktarma', () => {
  const { project } = setup();
  const bad = importProfile('{ bozuk');
  assert.equal(bad.ok, false);
  assert.match(bad.errors[0], /JSON/);
  assert.equal(importProfile({ id: 'x', name: 'X', rules: { priz: { method: 'nope' } } }).ok, false);
  const ok = importProfile(JSON.stringify({ id: 'benim', name: 'Benim kümem', rules: { priz: { method: 'byLoad', steps: [{ upTo: 3, factor: 1 }, { upTo: null, factor: 0.5 }] } } }));
  assert.equal(ok.ok, true);
  assert.equal(project.ext.demand.userProfiles.length, 1);
  const clash = importProfile({ id: 'tr-ic-tesisler', name: 'Gölge', rules: {} });
  assert.equal(clash.profile.id, 'tr-ic-tesisler-kullanici');
  assert.ok(clash.warnings.some((w) => /çakıştı/.test(w)));
  const cp = copyProfile('tr-ic-tesisler');
  assert.equal(cp.id, 'tr-ic-tesisler-kopya');
  assert.equal(cp.builtin, undefined);
  assert.equal(allProfiles().length, 3 + 3);
  // normalize: geçersiz kullanıcı profilleri SİLİNMEZ (bozuk .vcad); okuma görünümü onları hesaptan çıkarır
  assert.equal(normalizeState({ userProfiles: [{ id: '', name: '' }, ok.profile] }).userProfiles.length, 2);
  assert.equal(readView({ userProfiles: [{ id: '', name: '' }, ok.profile] }).userProfiles.length, 1);
  project.list[0].demand = { profile: 'benim' };
  demandState().profile = 'benim';
  const live = project.ext.demand.userProfiles[0];
  assert.ok(computeProject(project.list, project.source).get(project.list[0].name).demand);
  demandRead();
  assert.equal(demandState().userProfiles[0], live, 'okuma/normalize düzenlenen profil nesnesini değiştirmez');
  assert.equal(deleteProfile('benim'), true);
  assert.equal(demandState().profile, '');
  assert.equal(project.list[0].demand.profile, undefined);
  assert.equal(deleteProfile('benim'), false);
  const js = JSON.parse(profileJson(cp));
  assert.equal(js.format, 'voltcad-demand-profile');
  assert.equal('builtin' in js, false);
});

test('sekme: ayarlar, pano tablosu, bina özeti, sınıf açılımı ve profil kuralları; değişiklikler projeye yazılır', () => {
  const { project, mk } = setup();
  const el = mk('div', {}, []);
  render(el);
  const prof = find(el, (n) => n.tag === 'select' && n.attrs['data-k'] === 'profile')[0];
  assert.ok(prof);
  prof.attrs.onchange({ target: { value: 'genel-sabit' } });
  assert.equal(project.ext.demand.profile, 'genel-sabit');
  assert.ok(find(el, (n) => n.attrs?.['data-demand'] === 'panels').length);
  assert.match(text(find(el, (n) => n.attrs?.['data-demand'] === 'building')[0]), /talep/);
  assert.match(text(find(el, (n) => n.attrs?.['data-demand'] === 'trafo')[0]), /Trafo önerisi/);
  assert.match(text(el), /kullanıcı doğrulamalı/);
  assert.equal(find(el, (n) => n.tag === 'details').length, project.list.length);
  // pano sınıfı ve adet
  const pcls = find(el, (n) => n.attrs?.['data-panel'] === 'TP-1')[0];
  find(pcls, (n) => n.attrs?.['data-k'] === 'pcls')[0].attrs.onchange({ target: { value: 'konut' } });
  const tp1 = project.list.find((p) => p.name === 'TP-1');
  assert.equal(tp1.demand.cls, 'konut');
  const pu = find(find(el, (n) => n.attrs?.['data-panel'] === 'TP-1')[0], (n) => n.attrs?.['data-k'] === 'punits')[0];
  pu.attrs.onchange({ target: { value: '4' } });
  assert.equal(tp1.demand.units, 4);
  // devre sınıfı geçersiz kılma
  const det = find(el, (n) => n.attrs?.['data-demand-panel'] === 'TP-1')[0];
  find(det, (n) => n.attrs?.['data-k'] === 'ccls')[0].attrs.onchange({ target: { value: 'mutfak' } });
  assert.equal(tp1.circuits[0].loadClass, 'mutfak');
  // kural tablosu: kullanıcı kopyası düzenlenebilir
  find(el, (n) => n.attrs?.['data-act'] === 'copy')[0].attrs.onclick();
  const rules = find(el, (n) => n.attrs?.['data-demand'] === 'rules')[0];
  assert.ok(rules);
  const methodSel = find(rules, (n) => n.tag === 'select')[0];
  methodSel.attrs.onchange({ target: { value: 'byCount' } });
  const up = project.ext.demand.userProfiles.at(-1);
  assert.equal(up.rules.konut.method, 'byCount');
  assert.deepEqual(up.rules.konut.steps, [{ upTo: 8, factor: 0.6 }, { upTo: null, factor: 0.4 }], 'kademeler korunur');
  assert.equal(up.rules.konut.basis, undefined);
  const rules2 = find(el, (n) => n.attrs?.['data-demand'] === 'rules')[0];
  find(rules2, (n) => n.tag === 'select')[1].attrs.onchange({ target: { value: 'constant' } }); // aydınlatma zaten sabit
  find(rules2, (n) => n.tag === 'select')[0].attrs.onchange({ target: { value: 'largestMotor' } });
  assert.deepEqual({ ...up.rules.konut }, { method: 'largestMotor', largest: 1.25, factor: 1 });
  // eski davranış seçeneği
  find(el, (n) => n.tag === 'select' && n.attrs['data-k'] === 'profile')[0].attrs.onchange({ target: { value: '' } });
  assert.equal(project.ext.demand.profile, '');
});

test('rapor bölümü yalnız seçenek açıkken; CSV ve LISP', async () => {
  const { project, saved } = setup();
  const calls = [];
  const D = { heading: (...a) => calls.push(['h', ...a]), table: (...a) => calls.push(['t', ...a]), para: (...a) => calls.push(['p', ...a]), kv: (...a) => calls.push(['kv', ...a]) };
  reportSection(D, {});
  assert.equal(calls.length, 0);
  const st = demandState();
  st.report = true; st.profile = 'tr-ic-tesisler';
  const issues = [];
  reportSection(D, { issues });
  assert.ok(calls.some((c) => c[0] === 'h' && /Talep katsayıları/.test(c[1])));
  assert.ok(calls.some((c) => c[0] === 't' && c[2].length === project.list.length));
  assert.ok(issues.some((i) => /doğrulanmalı/.test(i)));
  await exportCsv();
  assert.equal(saved.length, 1);
  assert.equal(saved[0][0], 'deneme_yukozeti.csv');
  assert.match(saved[0][1], /Talep kW/);
  const defs = {};
  for (const fn of registry.lispInstallers) fn({ def: (n, f) => { defs[n] = f; } }, {});
  assert.ok(defs['VC:DEMAND']);
  const sum = computeDemand().sum;
  near(defs['VC:DEMAND']([]), +sum.building.Pd.toFixed(3), 1e-9);
  near(defs['VC:DEMAND'](['TP-1']), +sum.panels.find((p) => p.name === 'TP-1').Pt.toFixed(3), 1e-9);
  assert.equal(defs['VC:DEMAND'](['YOK']), null);
});

test('daire panoları: TR konut kuralı ve kolon panosunda adede göre kullanıcı kuralı (uçtan uca)', () => {
  const flat = (name) => ({ ...newPanel(), name, parent: 'KOLON', ks: 1, demand: { cls: 'konut' }, circuits: [
    { no: '1', desc: 'Aydınlatma', phase: 'L1', P: 3, cos: 1, L: 10, S: 1.5, curve: 'B' },
    { no: '2', desc: 'Priz', phase: 'L2', P: 9, cos: 1, L: 10, S: 2.5, curve: 'B' },
  ] });
  const project = { list: [{ ...newPanel(), name: 'KOLON', ks: 1, circuits: [] }, flat('D1'), flat('D2'), flat('D3')], source: null };
  setup(project);
  const st = demandState();
  st.profile = 'tr-ic-tesisler';
  const imp = importProfile({ id: 'bina', name: 'Bina (kullanıcı)', rules: { tali: { method: 'byCount', steps: [{ upTo: 2, factor: 1 }, { upTo: null, factor: 0.7 }] } } });
  assert.ok(imp.ok);
  project.list[0].demand = { profile: 'bina' };
  const res = computeProject(project.list, null);
  for (const n of ['D1', 'D2', 'D3']) near(res.get(n).Pt, 6.4, 1e-9, n);
  near(res.get('KOLON').Pt, 3 * 6.4 * 0.7, 1e-6);
  const sum = computeDemand().sum;
  near(sum.building.installed, 36, 1e-9);
  near(sum.building.Pd, 3 * 6.4 * 0.7, 1e-6);
});
