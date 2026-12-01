// TALEP (2e-11) inceleme düzeltmeleri: geçersiz kural düzenlemesi profili silmez, geçersiz kayıtlı profil korunur ve
// uyarılır, k = 0 panoda yük akışı bara katsayısı 0, yer adı içeren aydınlatma/priz devreleri doğru sınıflanır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setHost } from '../src/ext-api.js';
import { demandRead, demandState, copyProfile, render, normalizeState, readView, profileWarnings, deleteProfile } from '../src/ext/demand.js';
import { computeLoadFlow } from '../src/ext/loadflow.js';
import { CadDocument } from '../src/document.js';
import { computeProject } from '../src/panel.js';
import { classify } from '../src/demand.js';
import { buildingProject, buildingNet } from './netmodel-fixtures.js';

function setup(project = buildingProject()) {
  const doc = new CadDocument();
  doc.net = buildingNet();
  const msgs = [];
  const mk = (tag, attrs, kids) => ({ tag, attrs: attrs || {}, kids, replaceChildren(...k) { this.kids = k.flat(); }, append(...k) { this.kids.push(...k.flat()); } });
  const h = (tag, attrs, ...kids) => mk(tag, attrs, kids.flat().filter((k) => k != null));
  setHost({
    app: { message: (m) => msgs.push(m), fileName: 'deneme.dxf' }, editor: { run() {} }, renderer: { request() {} },
    get doc() { return doc; }, get modelDoc() { return doc; }, h, $: () => ({ style: {} }), toast: (m, bad) => msgs.push((bad ? '!' : '') + m), fmt: (v, d = 2) => (+v).toFixed(d),
    project: () => project, saveProject() {}, saveBlob: async () => {},
  });
  return { project, msgs, mk };
}
const text = (n) => (n == null ? '' : typeof n === 'string' || typeof n === 'number' ? String(n) : Array.isArray(n) ? n.map(text).join('') : (n.kids || []).map(text).join(''));
const find = (n, pred, out = []) => { if (n && typeof n === 'object') { if (pred(n)) out.push(n); for (const k of n.kids || []) find(k, pred, out); } return out; };
const rulesRow = (el, i) => find(find(el, (n) => n.attrs?.['data-demand'] === 'rules')[0], (n) => n.tag === 'tr')[i + 1]; // 0: başlık

test('geçersiz kural düzenlemesi kullanıcı profilini değiştirmez ve silmez (kademe ve sabit katsayı)', () => {
  const { project, msgs, mk } = setup();
  const cp = copyProfile('tr-ic-tesisler');
  demandState().profile = cp.id;
  const el = mk('div', {}, []);
  render(el);
  const before = JSON.stringify(project.ext.demand.userProfiles[0].rules.konut);
  // Konut (ilk sınıf) kademe metni: azalan sınır parseSteps'ten geçer ama doğrulamadan geçmez
  const inp = find(rulesRow(el, 0), (n) => n.tag === 'input')[0];
  inp.attrs.onchange({ target: { value: '8:0,6; 5:0,4' } });
  assert.ok(msgs.some((m) => /^!Kural geçersiz/.test(m)), msgs.join('|'));
  assert.equal(demandState().userProfiles.length, 1, 'profil silinmemeli');
  assert.equal(project.ext.demand.userProfiles.length, 1);
  assert.equal(JSON.stringify(project.ext.demand.userProfiles[0].rules.konut), before, 'kural değişmemeli');
  assert.equal(computeProject(project.list, project.source).get('ADP-A').demand?.profileId, cp.id);
  // sabit katsayı > 2 (Aydınlatma, ikinci sınıf)
  const aydBefore = JSON.stringify(project.ext.demand.userProfiles[0].rules.aydinlatma);
  const k = find(rulesRow(el, 1), (n) => n.tag === 'input')[0];
  k.attrs.onchange({ target: { value: '3' } });
  assert.equal(JSON.stringify(project.ext.demand.userProfiles[0].rules.aydinlatma), aydBefore);
  assert.equal(demandRead().userProfiles.length, 1);
  // geçerli değişiklik uygulanır
  find(rulesRow(el, 1), (n) => n.tag === 'input')[0].attrs.onchange({ target: { value: '0.9' } });
  assert.equal(project.ext.demand.userProfiles[0].rules.aydinlatma.factor, 0.9);
});

test('geçersiz kayıtlı profil silinmez: hesapta kullanılmaz, uyarı ve silme düğmesi gösterilir', () => {
  const { project, mk } = setup();
  const bad = { id: 'bozuk', name: 'Bozuk', rules: { priz: { method: 'constant', factor: 3 } } };
  project.ext = { demand: { profile: 'bozuk', userProfiles: [bad] } };
  project.list[0].demand = { profile: 'bozuk' };
  assert.equal(normalizeState({ userProfiles: [bad, null, 5] }).userProfiles.length, 1, 'yalnız nesne olmayanlar atılır');
  demandState();
  assert.equal(project.ext.demand.userProfiles[0], bad, 'durum normalize edilince kayıtlı profil korunur');
  const v = readView(project.ext.demand);
  assert.equal(v.userProfiles.length, 0);
  assert.equal(v.invalidProfiles.length, 1);
  assert.equal(v.invalidProfiles[0].id, 'bozuk');
  const w = profileWarnings(demandRead(), project.list);
  assert.ok(w.some((x) => /Bozuk.*geçersiz/.test(x)), w.join('|'));
  assert.ok(w.some((x) => /bulunamadı.*ADP-A/.test(x)), w.join('|'));
  assert.equal(computeProject(project.list, project.source).get('ADP-A').demand, undefined, 'geçersiz profil hesapta yok (eski ks yolu)');
  const el = mk('div', {}, []);
  render(el);
  assert.match(text(el), /geçersiz ve hesapta KULLANILMIYOR/);
  const del = find(el, (n) => n.attrs?.['data-act'] === 'delete-invalid')[0];
  assert.ok(del);
  del.attrs.onclick();
  assert.equal(project.ext.demand.userProfiles.length, 0);
  assert.equal(project.ext.demand.profile, '');
  assert.equal(project.list[0].demand.profile, undefined);
  assert.equal(deleteProfile('bozuk'), false);
  assert.deepEqual(profileWarnings(demandRead(), project.list), []);
});

test('yük akışı: talep etkin k = 0 olan pano (yalnız yedek devre) bara katsayısı 0, pano ks\'ine düşmez', () => {
  const { project } = setup();
  demandState().profile = 'genel-sabit';
  const tp2 = project.list.find((p) => p.name === 'TP-2');
  tp2.circuits[0].desc = 'Yedek';
  const res = computeProject(project.list, project.source).get('TP-2');
  assert.equal(res.demand.k, 0);
  assert.equal(res.Pt, 0);
  const lf = computeLoadFlow();
  const node = lf.L.net.nodes.find((n) => n.id === 'P:TP-2');
  assert.ok(node, 'TP-2 barası');
  assert.equal(node.ks, 0);
  const P0 = [...lf.L.S.sources.values()].reduce((s, x) => s + (x.P || 0), 0);
  tp2.circuits[0].desc = 'Devre 1';
  const P1 = [...computeLoadFlow().L.S.sources.values()].reduce((s, x) => s + (x.P || 0), 0);
  assert.ok(P1 > P0 + 1, `yedek devre yük akışında yük olmamalı (${P0} < ${P1})`);
});

test('sınıflandırma: yer adı içeren aydınlatma/priz devreleri devre türünü korur; cihaz adları ve yedek önceliklidir', () => {
  assert.equal(classify({ desc: 'Mutfak aydınlatma', P: 2, kind: 'aydinlatma' }), 'aydinlatma');
  assert.equal(classify({ desc: 'Mutfak aydınlatma', P: 2 }), 'aydinlatma');
  assert.equal(classify({ desc: 'Kazan dairesi aydınlatma' }), 'aydinlatma');
  assert.equal(classify({ desc: 'Asansör kabin aydınlatması' }), 'aydinlatma');
  assert.equal(classify({ desc: 'Mutfak priz' }), 'priz');
  assert.equal(classify({ desc: 'Asansör kuyusu priz', kind: 'priz' }), 'priz');
  assert.equal(classify({ desc: 'Fırın prizi' }), 'mutfak');
  assert.equal(classify({ desc: 'Klima prizi' }), 'hvac');
  assert.equal(classify({ desc: 'Termosifon priz' }), 'isitma');
  assert.equal(classify({ desc: 'Yedek aydınlatma' }), 'yedek');
  // aydınlatma/priz olmayan devrelerde açıklamadan tahmin aynen sürer
  assert.equal(classify({ desc: 'Mutfak' }), 'mutfak');
  assert.equal(classify({ desc: 'Asansör motoru', kind: 'motor' }), 'asansor');
  assert.equal(classify({ desc: 'Kazan' }), 'isitma');
});
