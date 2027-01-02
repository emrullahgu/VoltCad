// Çizimden alınan panoda okunamayan alan: rc.8 hesabının kardeş ekranları da varsayılanı kanıt saymaz; VoltCAD'in kendi şeması yeniden okunur.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { panelProject } from '../src/samples/panel.js';
import { sampleDoc, put } from '../src/samples/common.js';
import { computeProject, panelEntities, lowP } from '../src/panel.js';
import { dimensionProject } from '../src/net/dimension.js';
import { rowWithstand } from '../src/net/withstand.js';
import { penCheck } from '../src/net/protection.js';
import { panelLosses, fillDefaults } from '../src/thermal.js';
import { networkLosses, fillDefaults as lossDefaults } from '../src/losses.js';
import { projectBoq } from '../src/boq.js';
import { dissect } from '../src/crosscheck/values.js';
import { readSummary } from '../src/crosscheck/words.js';
import { startCheck } from '../src/crosscheck/run.js';
import { buildProposal } from '../src/readpanel.js';

const by = (l, n) => l.find((p) => p.name === n);
/** Örnek projede bir alanı "çizimden okunamadı" yapar */
const lost = (pano, no, k, o = {}) => { const { list, source } = panelProject(), p = by(list, pano), c = no ? p.circuits.find((x) => x.no === no) : p; c[k] = ''; if (k === 'mat') c.cable = c.cable.replace(/^[A-Z0-9-]+ /i, ''); c.read = { lack: [k], fields: {} }; Object.assign(c, o); return { list, source, p, c }; };
const boyut = ({ list, source }, pano, no) => { const x = dimensionProject({ list, source }, { settings: {}, checkOnly: true }).rows.find((q) => q.pano === pano && String(q.no) === no); return Object.fromEntries(['c1', 'c2', 'c3', 'c4'].map((k) => [k, x.criteria[k].status])); };

test('BOYUTLANDIR: okunamayan iletken cinsi, KAK, döşeme ve faz "uygun" sayılmaz, yanlış "uygun değil" de çıkmaz', () => {
  const want = boyut(panelProject(), 'TP-1', '5');
  for (const k of ['mat', 'rcd', 'phase']) { const q = boyut(lost('TP-1', '5', k), 'TP-1', '5'); assert.ok(Object.values(q).includes('unchecked'), `${k} ${JSON.stringify(q)}`); for (const c of Object.keys(q)) assert.ok(q[c] === want[c] || q[c] === 'unchecked', `${k} ${c}: ${q[c]} / ${want[c]}`); }
  const m = lost('TP-1', null, 'method'); assert.equal(boyut(m, 'TP-1', '5').c1, 'unchecked');
});

test('kısa devre dayanımı ve PEN: bakırla bulunan "uygun", cins okunamadıysa kontrol edilmemiştir', () => {
  const { p, c } = lost('TP-1', '5', 'mat'), a = { pn: p, Ik: 1, IkLow: 0.5, IkTop: 1, src: true }, ref = rowWithstand({ ...a, row: { ...c, InUsed: c.In, read: undefined } }).status;
  assert.equal(rowWithstand({ ...a, row: { ...c, InUsed: c.In } }).status, ref === 'ok' ? 'unchecked' : ref);
  const pen = { S: 10, cable: '4x10', read: { lack: ['mat'], fields: {} } };
  assert.equal(penCheck(pen, 'TN-C')?.status, 'unchecked'); assert.notEqual(penCheck({ ...pen, read: undefined }, 'TN-C')?.status, 'unchecked');
});

test('ısı, kayıp ve metraj: okunamayan değer sessizce varsayılmaz', () => {
  const { list, source, p } = lost('TP-1', '5', 'mat'), R = computeProject(list, source);
  assert.equal(panelLosses(p, R.get('TP-1'), fillDefaults({})).rows.find((r) => r.key === 'w:5')?.eksik, true);
  const warn = (l, s) => networkLosses(l, computeProject(l, s), lossDefaults({})).warnings.filter((w) => /bakır sayıldı/.test(w));
  assert.deepEqual([warn(list, source).length, warn(panelProject().list, source).length], [1, 0]);
  const q = lost('TP-1', '5', 'phase'); assert.match(JSON.stringify(projectBoq(q.list, null, q.source)), /çizimden okunamayan ve girilmeyen devreler: TP-1\/5/);
  assert.doesNotMatch(JSON.stringify(projectBoq(panelProject().list, null, source)), /okunamayan/);
});

test('eşzamanlılık okunamadıysa yazılan talep gücü alt sınırdır ve çizimden geri okunurken değer sanılmaz', async () => {
  const { list, source, p } = lost('TP-1', null, 'ks'), r = computeProject(list, source).get('TP-1');
  assert.equal(lowP(r, '2'), '≥ 2'); assert.equal(lowP({}, '2'), '2');
  const doc = sampleDoc('ks', 4, []); p.mainIn = ''; put(doc, panelEntities(doc, p, [0, 0], 2.5, list, source).entities);
  const P = buildProposal((await startCheck(doc, { raw: true, spaces: [''] }).done).docs);
  assert.deepEqual(P.boards.map((B) => B.name.v), ['TP-1'], 'şemanın başlığı uzakta kalsa da pano tektir');
  assert.equal(P.boards[0].head.ks.v, null);
  assert.ok(!readSummary('Talep gücü: ≥ 7,5 kW').demand); assert.ok(readSummary('Talep gücü: 7,5 kW').demand);
});

test('"%e=1,2 L3": düşümün en büyük olduğu faz devrenin fazı değildir', () => {
  assert.equal(dissect('3x2,5 %e=1,2 L3').phase?.v ?? null, null);
  assert.equal(dissect('1,5 kW L3').phase.v.ph, 'L3');
});
