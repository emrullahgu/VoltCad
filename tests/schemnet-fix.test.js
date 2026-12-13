// Şema ağı (2c-11) inceleme düzeltmeleri: mevcut kabloya ekleme (damar çakışması), sayaçsız tel no biçimi, köprülenmiş kontak,
// tel listesi T bağlantısı uçları, bileşik kablo tipi, ters PE klemens türü
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setHost } from '../src/ext-api.js';
import { buildSchemNet, wireEnds } from '../src/schemnet.js';
import { parseCableType, coresText, collectCables } from '../src/cables.js';
import { planWireNumbers } from '../src/wirenum.js';
import { schemModel, schemRows, schemFindings } from '../src/schemrules.js';
import '../src/ext/vcad2.js';
import { assignCable } from '../src/ext/schemnet.js';
import { makeProject, LN, INS, POTDEF, wireAt } from './schemnet-fixture.js';
import { budget } from './_env.js';

function host(doc, cur) {
  const H = { modelDoc: doc, doc: cur, renderer: { request() {} }, toast() {}, editor: { sel: new Set(), run() {} }, app: {} };
  setHost(H);
  return H;
}

test('KABLO: diyalogdaki (eski modelden) kablo kaydıyla eklemede dolu damarlar korunur', () => {
  const { doc, pd1 } = makeProject([
    POTDEF(0, 100, 'L1'), LN(0, 100, 0, 0),
    POTDEF(20, 100, 'L2'), LN(20, 100, 20, 0),
  ], []);
  const H = host(doc, pd1);
  H.editor.sel = new Set([wireAt(pd1, 0, 100)[0]]);
  assignCable({ spec: { dt: '-W1', type: '5G1,5' } });
  const dialogCable = collectCables(doc)[0]; // diyalog açıldığında alınan kayıt (farklı nesne)
  H.editor.sel = new Set([wireAt(pd1, 20, 100)[0]]);
  assignCable({ cable: dialogCable });
  const sn = buildSchemNet(doc);
  const cores = sn.wires.map((w) => [w.potential.name, w.data?.core]).sort();
  assert.deepEqual(cores, [['L1', 'BN'], ['L2', 'BK']]);
  assert.ok(!schemFindings(doc).some((f) => f.code === 'KBL.DAMARCIFT'));
});

test('TELNUM: {N} içermeyen biçim döngüye girmez, uyarı verir', () => {
  const sn = buildSchemNet(makeProject().doc);
  const t0 = performance.now();
  const plan = planWireNumbers(sn, { scheme: 'page', format: '{S}.{C}' });
  assert.ok(performance.now() - t0 < budget(100), 'hızlı');
  assert.ok(plan.warnings.length && /\{N\}/.test(plan.warnings[0]));
  const ok = planWireNumbers(sn, { scheme: 'page' });
  assert.deepEqual(ok.warnings, []);
  assert.equal(new Set(ok.numbers.values()).size, ok.numbers.size, '{N} ile numaralar tekil');
});

test('denetim: telin üzerine bırakılan kontak (iki ucu aynı sinyalde) bildirilir', () => {
  const { doc } = makeProject([
    POTDEF(40, 300, 'L1'), LN(40, 300, 40, 100),
    INS('VC_KONTAK_NO', 40, 200, { DT: '-K1' }),
    INS('VC_BOBIN', 40, 95, { DT: '-K1' }),
  ], []);
  const f = schemFindings(doc).filter((x) => x.code === 'SCHEM.KONTAKKOPRU');
  assert.equal(f.length, 1);
  assert.match(f[0].message, /-K1/);
  // normal şemada yok
  assert.ok(!schemFindings(makeProject().doc).some((x) => x.code === 'SCHEM.KONTAKKOPRU'));
});

test('tel listesi: T bağlantılı tellerin kaynak / hedefi sinyaldeki öteki uçlardan', () => {
  const M = schemModel(makeProject().doc);
  const rows = schemRows(M).wires;
  const bound = new Set(M.sn.wires.filter((w) => w.signal.pins.length || w.signal.defs.length).map((w) => w.uid || ''));
  assert.ok(rows.filter((r) => bound.has(r.uid)).every((r) => r.from && r.to), 'boşta tel dışında hiçbir hücre boş değil');
  const w5 = M.sn.wires.find((w) => w.sheet === 'P1' && w.pts[0][0] === 40 && w.pts[0][1] === 250);
  const [from, to] = wireEnds(M.sn, w5);
  assert.equal(to, '-K1:3');
  assert.ok(from.startsWith('…') && from.includes('-X1:1') && !from.includes('-K1:3'), from);
  const w7 = M.sn.wires.find((w) => w.sheet === 'P1' && w.pts[0][0] === 100 && w.pts[0][1] === 180);
  const e7 = wireEnds(M.sn, w7);
  assert.equal(e7[0], '-H1:X2');
  assert.ok(e7[1].startsWith('…') && e7[1].includes('-K1:A2'), e7[1]);
});

test('kablo tipi: bileşik tip grupları toplanır', () => {
  const p = parseCableType('NYY-J 3x2,5 + 2x1,5');
  assert.equal(p.n, 5); assert.equal(p.cs, 2.5); assert.equal(p.pe, true);
  assert.deepEqual(p.parts, [{ n: 3, cs: 2.5 }, { n: 2, cs: 1.5 }]);
  assert.equal(coresText(p), '3x2,5+2x1,5');
  assert.equal(parseCableType('N2X2Y-J 4x10').n, 4, 'tip kodundaki sayılar atlanır');
  assert.equal(parseCableType('4x35+1x16').n, 5);
});

test('klemens: PE potansiyelinde faz / nötr türlü klemens bildirilir', () => {
  const mk = (kt) => makeProject([
    INS('VC_PE', 150, 200), LN(150, 205, 150, 230),
    INS('VC_KLEMENS', 150, 235, { DT: '-X1', BN: '2', ...(kt ? { KTUR: kt } : {}) }),
  ], []).doc;
  const pek = (d) => schemFindings(d).filter((x) => x.code === 'KLM.PETUR');
  assert.equal(pek(mk('L')).length, 1);
  assert.equal(pek(mk('N')).length, 1);
  assert.equal(pek(mk('PE')).length, 0);
  assert.equal(pek(mk('')).length, 0, 'genel klemens bildirilmez');
});
