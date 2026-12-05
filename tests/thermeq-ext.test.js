// OGKABLO / TRAFOYASLANMA eklentisi (src/ext/thermeq.js): komutlar, kalıcılık, hesap sekmesi, rapor, kural paketi
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { thermState, txInput, projectTxData, openCable, openAging, SAMPLE_CABLES } from '../src/ext/thermeq.js';
import { PACK, circuitGuard, feederGuard, cableStudyFindings, agingFindings } from '../src/rules/mvcable.js';
import { evaluate, getPack } from '../src/rules.js';
import { CadDocument } from '../src/document.js';
import { newPanel } from '../src/panel.js';

function project() {
  const p = newPanel();
  p.name = 'ADP';
  p.circuits = [
    { no: '1', desc: 'OG çıkış', kind: 'diger', phase: '3F', P: 200, cos: 0.9, L: 100, cable: 'N2XSY 3x1x95/16 12/20 kV', S: 95, curve: 'C', In: 0 },
    { no: '2', desc: 'Priz', kind: 'priz', phase: 'L1', P: 2, cos: 0.9, L: 20, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16 },
  ];
  return { list: [p], source: { SkQ: 250, Sr: 630, uk: 6, Pk: 6.5, P0: 0.9, Ur: 400 } };
}
function setup() {
  const doc = new CadDocument();
  const P = project();
  const msgs = [], saved = [];
  const mk = (tag, attrs, kids) => ({ tag, attrs: attrs || {}, kids, classList: { add() {}, remove() {} }, replaceChildren(...k) { this.kids = k.flat(); }, append(...k) { this.kids.push(...k.flat()); } });
  const h = (tag, attrs, ...kids) => mk(tag, attrs, kids.flat().filter((k) => k != null));
  let built = null;
  const H = {
    app: { message: (m) => msgs.push(m), fileName: 'deneme.dxf' }, editor: { run() {} }, renderer: { request() {} },
    get doc() { return doc; }, get modelDoc() { return doc; }, h, $: () => ({ style: {}, classList: { add() {}, remove() {} } }), toast: (m) => msgs.push(m), fmt: (v, d = 2) => (+v).toFixed(d),
    project: () => P, saveProject() {}, saveBlob: async (...a) => saved.push(a),
    openDlg: (build) => new Promise((resolve) => { const f = mk('form', {}, []); built = f; build(f, resolve, () => {}); resolve(null); }),
  };
  setHost(H);
  return { doc, P, H, msgs, saved, form: () => built };
}
const text = (n) => (n == null ? '' : typeof n === 'string' || typeof n === 'number' ? String(n) : Array.isArray(n) ? n.map(text).join('') : (n.kids || []).map(text).join(''));

test('komutlar, menü, hesap türü ve kural paketi kayıtlı', () => {
  for (const c of ['OGKABLO', 'OGAMPASITE', 'MVCABLE', 'CABLERATING']) assert.equal(registry.commands[c], 'ogkablo', c);
  for (const c of ['TRAFOYASLANMA', 'TRAFOYAŞLANMA', 'TRAFOISIL', 'XFMRAGING', 'TXAGING']) assert.equal(registry.commands[c], 'trafoyaslanma', c);
  assert.ok(registry.actions.ogkablo && registry.actions.trafoyaslanma);
  assert.ok(registry.menu.some((m) => m.kbd === 'OGKABLO') && registry.menu.some((m) => m.kbd === 'TRAFOYASLANMA'));
  assert.ok(registry.calcs.some((c) => c.key === 'thermeq'));
  assert.equal(getPack('thermeq'), PACK);
  assert.ok(SAMPLE_CABLES.length >= 5);
});

test('durum project.ext.thermeq içinde; etütler ve trafo girdisi tamamlanır', () => {
  const { P } = setup();
  const st = thermState();
  assert.equal(P.ext.thermeq, st);
  assert.equal(st.studies.length, 1);
  assert.equal(st.tx.input.profile.length, 24);
  st.studies[0].Iload = 400;
  assert.equal(thermState().studies[0].Iload, 400);
  // JSON gidiş-dönüş (.vcad)
  const back = JSON.parse(JSON.stringify(P.ext.thermeq));
  assert.equal(back.studies[0].cable.S, 240);
});

test('kaynak trafosundan R ve proje tepe yükünden profil ölçeği', () => {
  setup();
  const d = projectTxData();
  assert.ok(Math.abs(d.R - 6.5 / 0.9) < 1e-9 && d.Sr === 630 && d.Sload > 0);
  const st = thermState();
  st.tx.peakKVA = 630;
  const inp = txInput(st.tx, d);
  assert.ok(Math.abs(Math.max(...inp.profile) - 1) < 1e-9);
  assert.ok(Math.abs(inp.params.R - 6.5 / 0.9) < 1e-9);
  st.tx.useSource = false; st.tx.peakKVA = ''; st.tx.input.params.R = '';
  assert.equal(txInput(st.tx).params.R, '');
});

test('pencereler açılır ve sonuç tablosu üretir; hesap sekmesi ve rapor bölümü', async () => {
  const { form, P } = setup();
  await openCable();
  assert.match(text(form()), /IEC 60287/);
  assert.match(text(form()), /Sürekli akım/);
  await openAging();
  assert.match(text(form()), /IEC 60076-7/);
  assert.match(text(form()), /En yüksek sıcak nokta/);
  const calc = registry.calcs.find((c) => c.key === 'thermeq').render();
  assert.match(text(calc), /A —/);
  // rapor bölümü yalnız işaretliyse
  const calls = [];
  const D = { heading: (t) => calls.push(['h', t]), kv: () => calls.push(['kv']), table: (c, rows) => calls.push(['t', rows.length]), para: (t) => calls.push(['p', t]) };
  for (const fn of registry.reportSections) { try { fn(D, {}); } catch { /* diğer bölümler */ } }
  assert.ok(!calls.some((c) => c[0] === 'h' && /IEC 60287/.test(c[1])));
  P.ext.thermeq.report = true;
  P.ext.thermeq.tx.input.params.dThetaHr = 23;
  calls.length = 0;
  for (const fn of registry.reportSections) { try { fn(D, {}); } catch { /* diğer bölümler */ } }
  assert.ok(calls.some((c) => c[0] === 'h' && /IEC 60287/.test(c[1])));
  assert.ok(calls.some((c) => c[0] === 'h' && /IEC 60076-7/.test(c[1])));
});

test('kural paketi: OG.AMPASITE (devre + besleme), OG.KABLO, TRAFO.ISIL', () => {
  const { P } = setup();
  const res = evaluate({ project: P }, { packs: ['thermeq'] });
  const og = res.findings.filter((f) => f.code === 'OG.AMPASITE');
  assert.equal(og.length, 1, JSON.stringify(res.findings.map((f) => f.message)));
  assert.equal(og[0].refs.circuit, '1');
  // Iz elle girilmişse uyarı yok
  P.list[0].circuits[0].Iz = 250;
  assert.equal(evaluate({ project: P }, { packs: ['thermeq'] }).findings.filter((f) => f.code === 'OG.AMPASITE').length, 0);
  // OG panosu (U > 1 kV): besleme kablosu
  assert.ok(feederGuard({ U: 20000, feeder: { cable: 'X' } }, { feedAmp: { IzC: 100 } }));
  assert.equal(feederGuard({ U: 400, feeder: { cable: 'NYY 4x16' } }, { feedAmp: { IzC: 100 } }), null);
  assert.equal(circuitGuard({ U: 400, U1: 230 }, { phase: 'L1', cable: 'NYM 3x2,5', IzC: 20 }), null);
  // OG.KABLO
  const st = thermState();
  st.studies[0].Iload = 2000;
  assert.equal(cableStudyFindings(st).length, 1);
  st.studies[0].Iload = 100;
  assert.equal(cableStudyFindings(st).length, 0);
  st.studies[0].Iload = 2000;
  const r2 = evaluate({ project: P }, { packs: ['thermeq'] });
  assert.ok(r2.findings.some((f) => f.code === 'OG.KABLO' && f.severity === 'error'));
  // TRAFO.ISIL: yalnız etkinse
  st.tx.input.params.dThetaHr = 23;
  st.tx.peakKVA = 1100;
  assert.equal(agingFindings(st).length, 0);
  st.tx.enabled = true;
  const af = agingFindings(st);
  assert.ok(af.length >= 1, JSON.stringify(af));
  assert.ok(evaluate({ project: P }, { packs: ['thermeq'] }).findings.some((f) => f.code === 'TRAFO.ISIL'));
});
