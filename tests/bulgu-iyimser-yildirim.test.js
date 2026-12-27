// Saklanan yıldırım analizi sonucu, girdisi (çubuk, iletken, çatı, kesit, LPS sınıfı) değişince rapora "korunuyor" yazmaz
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kur, dugme, bekle, El } from './_bosdeger.js';
import { registry } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { ROD_BLOCK, LAYERS, ensureLpsBlock, makeInsert } from '../src/lightning.js';
import { lpsCtxFindings } from '../src/rules/calc.js';

const once = registry.reportSections.length;
await import('../src/ext/lightning.js');
const bolum = registry.reportSections[once];
El.prototype.showModal ||= () => {};

const kare = (a, layer = '0') => ({ type: 'LWPOLYLINE', layer, flag: 1, vertices: [[0, 0], [a, 0], [a, a], [0, a]].map(([x, y]) => ({ x, y })) });
const cizgi = (x1, y1, x2, y2, layer = '0') => ({ type: 'LINE', layer, startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 } });
const cubuk = (x, y, h = 6) => makeInsert(ROD_BLOCK, x, y, 500, LAYERS.rod, { YK_H: `h=${h} m` });

function ortam(ents, st = {}) {
  const doc = new CadDocument(); doc.units = 4; ensureLpsBlock(doc, ROD_BLOCK);
  const ids = doc.addEntities('x', ents), project = { list: [], cur: 0, ext: { lightning: { cls: 'IV', hRod: 6, refZ: '', Hb: '', downMode: 'equal', kmKey: 'solid', km: '', kcMode: 'table', nDown: '', kc: '', l: '', dist: '', report: true, last: {}, ...st } } };
  const H = kur({ project, doc });
  H.app.inLayout = false; H.editor.sel = new Set(ids);
  const calistir = async (ad) => { registry.actions[ad](H.editor, H.app); await bekle(); dugme(H.form, /Çizime işle|yerleştir/i).fire('click'); await bekle(); };
  const rapor = () => { const s = [], ctx = { issues: [], findings: [] }; bolum({ heading() {}, kv() {}, table() {}, space() {}, para: (x) => s.push(x) }, ctx); return { s: s.join('\n'), ctx }; };
  const kural = () => lpsCtxFindings({ project, doc: H.doc, entities: () => [] });
  return { doc, ids, project, H, L: project.ext.lightning, calistir, rapor, kural };
}
const durum = (o, re, eski) => {
  const { s, ctx } = o.rapor();
  if (!eski) { assert.match(s, re); assert.ok(!ctx.issues.length, ctx.issues.join()); assert.ok(!o.kural().length); return; }
  assert.doesNotMatch(s, re); assert.match(s, /KONTROL EDİLEMEDİ/);
  assert.ok(ctx.findings.some((f) => f.code === 'LPS.STALE' && f.severity === 'unchecked'), JSON.stringify(ctx.findings));
  assert.ok(o.kural().some((f) => f.code === 'LPS.STALE'));
};

test('plan: çubuk silinince, alçaltılınca, çatı büyüyünce ya da sınıf ağırlaşınca "korunuyor" yazılmaz; geri alınca yeniden geçerli', async () => {
  const re = /referans düzlemi yuvarlanan küreye karşı korunuyor/;
  const o = ortam([kare(10000), cubuk(0, 0), cubuk(10000, 0), cubuk(10000, 10000), cubuk(0, 10000)]);
  await o.calistir('lps_plan');
  assert.equal(o.L.last.plan.protected, true); durum(o, re, false);
  o.doc.deleteIds('sil', [o.ids[1]]); durum(o, re, true);
  o.doc.undo(); durum(o, re, false);
  o.doc.modifyIds('h', [o.ids[2]], (e) => { e.attribs[0].text = 'h=1 m'; }); durum(o, re, true);
  o.doc.undo(); durum(o, re, false);
  o.doc.modifyIds('çatı', [o.ids[0]], (e) => { e.vertices[1].x = e.vertices[2].x = 60000; }); durum(o, re, true);
  o.doc.undo(); durum(o, re, false);
  o.L.cls = 'I'; durum(o, re, true);
  o.L.cls = 'IV'; durum(o, re, false);
  // ilgisiz nesne eklemek sonucu bozmaz
  o.doc.addEntities('y', [cizgi(1000, 1000, 2000, 2000)]); durum(o, re, false);
});

test('ağ, kesit ve iniş: girdi değişince sonuç kontrol edilemedi', async () => {
  const ag = ortam([kare(10000), kare(10000, LAYERS.cond)]);
  await ag.calistir('lps_mesh');
  assert.equal(ag.L.last.mesh.pass, true); durum(ag, /Ağ yöntemi koşulu sağlanıyor/, false);
  ag.doc.deleteIds('sil', [ag.ids[1]]); durum(ag, /Ağ yöntemi koşulu sağlanıyor/, true);

  const k = ortam([cizgi(0, 0, 0, 3000), cizgi(0, 3000, 4000, 3000), cizgi(4000, 3000, 4000, 0), cizgi(0, 3000, 0, 8000, LAYERS.rod), cizgi(4000, 3000, 4000, 8000, LAYERS.rod)]);
  await k.calistir('lps_section');
  assert.equal(k.L.last.section.protected, true); durum(k, /Kesitte küre yapıya değmiyor/, false);
  k.doc.addEntities('baca', [cizgi(2000, 3000, 2000, 9000)]); durum(k, /Kesitte küre yapıya değmiyor/, true); // sonradan çizilen yapı

  const i = ortam([kare(20000)]);
  await i.calistir('lps_down');
  assert.ok(i.L.last.down.n >= i.L.last.down.nReq); assert.ok(!i.rapor().ctx.issues.length);
  const inis = [...i.doc.items].filter(([, it]) => it.e.type === 'INSERT').map(([id]) => id);
  i.doc.deleteIds('sil', inis.slice(0, 2));
  const r = i.rapor(); assert.match(r.s, /KONTROL EDİLEMEDİ/); assert.ok(r.ctx.findings.some((f) => f.code === 'LPS.STALE'));
});

test('girdi izi olmayan eski kayıt: olumlu yargı yazılmaz; olumsuz sonuç bildirilmeye devam eder', () => {
  const o = ortam([kare(10000)]);
  o.L.last.plan = { cls: 'IV', R: 60, nRods: 4, heights: '', roofArea: 1, area: 0, ratio: 0, pairs: 0, pairsBad: 0, protected: true };
  assert.doesNotMatch(o.rapor().s, /karşı korunuyor/); assert.match(o.rapor().s, /KONTROL EDİLEMEDİ/);
  o.L.last.plan.protected = false; o.L.last.plan.area = 3;
  assert.match(o.rapor().s, /korunmayan alan var/); assert.ok(o.rapor().ctx.findings.some((f) => f.code === 'LPS.PLAN'));
});
