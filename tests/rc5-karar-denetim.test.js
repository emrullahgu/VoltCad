// rc5 denemesi (karar): eksik veriyle ya da boş çizimle hiçbir denetim özeti "sorun yok / sağlanıyor / hazır" demez.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, openDialog, openTab, registry } from './_diyalog.js';
import { newPanel, exampleCircuits, computeProject } from '../src/panel.js';
import { auditInstallation } from '../src/autocircuit.js';
import { electricalAudit } from '../src/agent/tools/elec-audit.js';
import { runPrecheck, statusText } from '../src/precheck.js';
import { thermalAnalysis, advice } from '../src/thermal.js';
import { CadDocument } from '../src/document.js';
import '../src/ext/autocircuit.js';
import '../src/ext/impact.js';
import '../src/ext/refdes.js';
import '../src/ext/rules.js';
import '../src/ext/messages.js';
import '../src/ext/cabcheck.js';
import '../src/ext/cabinet.js';
import '../src/ext/thermal.js';

const act = (name) => registry.actions.get?.(name) ?? registry.actions[name];
const dlg = async (H, name) => (await openDialog(H, () => act(name)(H.editor, H.app))).textContent;
const pn = (c = {}) => ({ ...newPanel(), Ze: 0.2, Ik3: 5, feeder: { ...newPanel().feeder, L: 10 }, circuits: [{ ...exampleCircuits()[0], ...c }] });

test('TESISATDENETIM: hat boyu girilmemiş devre denetlenmedi sayılır, ✓ ve "sağlanıyor" yok', async () => {
  const H = setup([pn({ L: '' })]);
  const A = auditInstallation(H.doc, H.project());
  assert.equal(A.badRows.length, 0); assert.equal(A.uncheckedRows.length >= 1, true); assert.match(A.uncheckedRows[0].issues[0].text, /boy/i);
  const s = await dlg(H, 'installaudit');
  assert.match(s, /kontrol edilemedi/); assert.match(s, /Kontrol edilemeyen devreler/); assert.doesNotMatch(s, /sorun bulunmadı|koşulu sağlanıyor/);
  const o = electricalAudit(H.doc, H.project(), {});
  assert.ok(o.counts.unchecked_rows >= 1); assert.ok(JSON.stringify(o).includes('unchecked_rows'));
});

test('TESISATDENETIM: boş çizim → denetlenecek bir şey yok, hiçbir bölüm ✓ değil', async () => {
  const s = await dlg(setup([]), 'installaudit');
  assert.match(s, /denetlenecek bir şey yok/); assert.doesNotMatch(s, /sorun bulunmadı|✓|sağlanıyor/);
});

test('TESISATDENETIM: verisi tam cetvelde yargı sürer', async () => {
  const H = setup([pn()]); const A = auditInstallation(H.doc, H.project());
  assert.deepEqual([A.badRows.length, A.uncheckedRows.length], [0, 0], JSON.stringify([A.badRows, A.uncheckedRows]));
  assert.match(await dlg(H, 'installaudit'), /koşulu sağlanıyor/);
});

test('NETDENETIM ve DTDENETIM: boş çizimde "sorun yok" demez', async () => {
  for (const [name, re] of [['netcheck', /denetlenecek bağlantı yok/], ['refdesCheck', /denetlenecek bir şey yok/]]) {
    const s = await dlg(setup([]), name);
    assert.match(s, re, name); assert.doesNotMatch(s, /sorun yok|kaynağa bağlı/, name);
  }
});

test('ONKONTROL: boş çizim "hazır" değildir; çalışmayan madde varken de "hazır" denmez', () => {
  const r = runPrecheck({ doc: new CadDocument(), project: { list: [newPanel()], source: null, meta: {} } });
  assert.equal(r.status, 'empty'); assert.match(statusText(r), /denetlenecek bir şey yok/);
  const c = { error: 0, warning: 0, info: 0 };
  assert.doesNotMatch(statusText({ status: 'warnings', counts: c, errors: [{ code: 'X', message: 'x' }] }), /Hata yok|hazır/);
});

test('MESAJLAR: boş projede "tüm etkin kurallar sağlanıyor" demez', async () => {
  const H = setup([]); act('rulecheck')(H.editor, H.app);
  const s = (await openTab('messages')).textContent;
  assert.match(s, /denetlenecek bir şey yok/); assert.doesNotMatch(s, /sağlanıyor/);
});

test('PANOISI: 0 W ya da akımı bilinmeyen devre varken "UYGUN" yok', () => {
  const run = (p) => thermalAnalysis(p, computeProject([p], null).get(p.name), {});
  const e = run(newPanel()); assert.equal(e.r.okDev, null); assert.match(advice(e.r)[0], /KONTROL EDİLEMEDİ/);
  const m = run({ ...pn(), circuits: [exampleCircuits()[0], { ...exampleCircuits()[1], P: '' }] }); assert.notEqual(m.r.okDev, true);
  assert.equal(run(pn()).r.okDev, true);
});

test('PANODENETIM ve PANOISI: boş panoda uygun / sorun yok yazılmaz', async () => {
  for (const name of ['cabcheck', 'panelheat']) {
    const s = await dlg(setup([newPanel()]), name);
    assert.doesNotMatch(s, /çakışma: yok|UYGUN|—uygun|sorun bulunmadı/, name);
    assert.match(s, name === 'cabcheck' ? /karşılaştırılacak cihaz yok/ : /KONTROL EDİLEMEDİ/, name);
  }
});
