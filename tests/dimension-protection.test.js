// Koruma kural paketi (2c-8): Tablo 41.1, sistem tipi çözümü, KAK tipi / seçiciliği, TN-C, TT, IT, SPD — src/net/protection.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  disconnectTime, isFinalCircuit, DISCONNECT_TIMES, earthingResolver, requiredRcdType, loadTypeOf, rcdSelectivity, protectionCheck, protectionPack,
  spdOf, spdUpEff, UW_KV, normalizeProtSettings,
} from '../src/net/protection.js';
import { newPanel } from '../src/panel.js';
import { evaluate } from '../src/rules.js';

const codes = (out) => out.map((f) => f.code);
function pn(name, o = {}, circuits = []) {
  const p = newPanel();
  Object.assign(p, { name, mainRcd: '', ...o });
  p.circuits = circuits;
  return p;
}

test('Tablo 41.1: TN / TT kesme süreleri, dağıtım devresi, son devre sınırı', () => {
  assert.deepEqual(DISCONNECT_TIMES.map((r) => [r.TN, r.TT]), [[0.8, 0.3], [0.4, 0.2], [0.2, 0.07], [0.1, 0.04]]);
  assert.equal(disconnectTime('TN-S', 230).t, 0.4);
  assert.equal(disconnectTime('TT', 230).t, 0.2);
  assert.equal(disconnectTime('TN-C', 400).t, 0.2);
  assert.equal(disconnectTime('TT', 400).t, 0.07);
  assert.equal(disconnectTime('TN-S', 110).t, 0.8);
  assert.equal(disconnectTime('TN-S', 480).t, 0.1);
  assert.equal(disconnectTime('TN-S', 230, { final: false }).t, 5);
  assert.equal(disconnectTime('TT', 230, { final: false }).t, 1);
  assert.equal(disconnectTime('IT', 230).t, 0.4); // açık iletken bölümler birlikte topraklı: TN sütunu
  assert.equal(disconnectTime('IT', 230, { itSeparate: true }).t, 0.2);
  // 2017: prizli devre ≤ 63 A, diğer ≤ 32 A; 2005: hepsi ≤ 32 A; tali pano beslemesi dağıtım devresidir
  assert.equal(isFinalCircuit({ kind: 'priz' }, 50), true);
  assert.equal(isFinalCircuit({ kind: 'priz' }, 50, { finalLimit: '2005' }), false);
  assert.equal(isFinalCircuit({ kind: 'diger' }, 40), false);
  assert.equal(isFinalCircuit({ virtual: true }, 16), false);
});

test('sistem tipi: pano > ağ barası > üst pano > kaynak > kabul', () => {
  const list = [pn('A'), pn('B', { parent: 'A' }), pn('C', { parent: 'B', sys: 'TT' }), pn('D', { parent: 'C' })];
  let of = earthingResolver({ list }, null);
  assert.deepEqual([of('A').sys, of('A').assumed], ['TN-S', true]);
  assert.equal(of('C').sys, 'TT');
  assert.equal(of('D').sys, 'TT');
  of = earthingResolver({ list }, { grid: { earthing: 'TN-C-S' }, buses: [{ name: 'B', sys: 'IT' }] });
  assert.equal(of('A').sys, 'TN-C-S');
  assert.equal(of('B').sys, 'IT');
  assert.equal(of('C').sys, 'TT');
});

test('KAK tipi: yük türünden (VFD 3F → B, 1F → F, EV → B / A + RDC-DD, FV → B, elektronik → A)', () => {
  assert.equal(loadTypeOf({ desc: 'Pompa frekans çevirici' }), 'vfd');
  // "çevirici" içindeki "evirici" FV eviricisi sanılmaz
  for (const desc of ['Solar pompa frekans çevirici', 'FV frekans çevirici']) assert.equal(loadTypeOf({ desc }), 'vfd', desc);
  for (const desc of ['Solar evirici', 'FV çevirici']) assert.equal(loadTypeOf({ desc }), 'pv', desc);
  assert.equal(requiredRcdType({ desc: 'Fan VFD', phase: '3F' }).type, 'B');
  assert.equal(requiredRcdType({ desc: 'Fan VFD', phase: 'L1' }).type, 'F');
  const ev = requiredRcdType({ desc: 'Elektrikli araç şarj ünitesi', phase: '3F' });
  assert.equal(ev.type, 'B'); assert.match(ev.alt, /RDC-DD/);
  assert.equal(requiredRcdType({ desc: 'FV evirici' }).type, 'B');
  assert.equal(requiredRcdType({ desc: 'Priz', kind: 'priz' }).type, 'A');
  assert.equal(requiredRcdType({ desc: 'X', loadType: 'vfd', phase: '3F' }).type, 'B');
});

test('KAK seçiciliği: üst S tipi ve IΔn oranı ≥ 3', () => {
  assert.equal(rcdSelectivity({ IdN: 300, S: true }, { IdN: 30 }).ok, true);
  assert.equal(rcdSelectivity({ IdN: 100, S: true }, { IdN: 30 }).ok, true); // 3,33
  assert.equal(rcdSelectivity({ IdN: 300, S: false }, { IdN: 30 }).ok, false);
  const r = rcdSelectivity({ IdN: 60, S: true }, { IdN: 30 });
  assert.equal(r.ok, false); assert.equal(r.ratio, 2);
});

test('koruma denetimi: KAK tipi, AC, seçicilik, üst KAK tipi körleşmesi', () => {
  const p = pn('ADP', { mainRcd: 300, mainRcdType: 'A' }, [
    { no: '1', desc: 'Asansör frekans çevirici', phase: '3F', S: 4, rcd: true, rcdIdn: 30, rcdType: 'A' },
    { no: '2', desc: 'Priz', kind: 'priz', phase: 'L1', S: 2.5, rcd: true, rcdIdn: 30, rcdType: 'AC' },
    { no: '3', desc: 'Aydınlatma', kind: 'aydinlatma', phase: 'L2', S: 1.5, rcd: true, rcdIdn: 30, rcdType: 'A' },
  ]);
  const out = protectionCheck({ list: [p] });
  const c = codes(out);
  assert.ok(c.includes('PROT.RCDTYPE')); // devre 1: A < B
  assert.ok(out.find((f) => f.code === 'PROT.RCDTYPE').message.includes('en az B'));
  assert.ok(out.some((f) => f.code === 'PROT.RCDTYPE' && f.refs.circuit === '2')); // AC < A (priz elektronik)
  assert.equal(out.filter((f) => f.code === 'PROT.RCDSEL').length, 3); // ana 300 mA S değil
  assert.ok(c.includes('PROT.RCDUPTYPE')); // ana A, alt B gerektiriyor
  p.mainRcdS = true; p.mainRcdType = 'B';
  p.circuits[0].rcdType = 'B'; p.circuits[1].rcdType = 'A';
  assert.deepEqual(protectionCheck({ list: [p] }), []);
});

test('koruma denetimi: TN-C, TT RA·IΔn, IT IMD', () => {
  const tnc = pn('A', { sys: 'TN-C', mainRcd: 300 }, [{ no: '1', phase: 'L1', S: 6, rcd: true, rcdIdn: 30, rcdType: 'A' }]);
  const c1 = codes(protectionCheck({ list: [tnc] }));
  assert.ok(c1.includes('PROT.TNC_RCD'));
  assert.ok(c1.includes('PROT.TNC_PEN')); // 6 mm² < 10 mm² Cu
  const tt = pn('T', { sys: 'TT', Ra: 2000 }, [{ no: '1', phase: 'L1', S: 2.5, rcd: true, rcdIdn: 30, rcdType: 'A' }, { no: '2', phase: 'L1', S: 2.5, rcd: false }]);
  const o2 = protectionCheck({ list: [tt] });
  const ra = o2.find((f) => f.code === 'PROT.TT_RA');
  assert.equal(ra.severity, 'error'); // 2000 × 0,03 = 60 V > 50 V
  assert.match(ra.message, /60 V > 50 V/);
  assert.ok(codes(o2).includes('PROT.TT_NORCD'));
  tt.Ra = 1000; // 30 V
  assert.ok(!codes(protectionCheck({ list: [tt] })).includes('PROT.TT_RA'));
  delete tt.Ra;
  assert.equal(protectionCheck({ list: [tt] }).find((f) => f.code === 'PROT.TT_RA').severity, 'unchecked');
  const it = pn('I', { sys: 'IT' });
  assert.ok(codes(protectionCheck({ list: [it] })).includes('PROT.IT_IMD'));
  it.imd = true;
  assert.ok(!codes(protectionCheck({ list: [it] })).includes('PROT.IT_IMD'));
});

test('SPD: Tip 1 (LPS), Up + bağlantı ≤ Uw, bağlantı ≤ 0,5 m, Uc ≥ 1,1·U0', () => {
  assert.equal(UW_KV.II, 2.5); assert.equal(UW_KV.III, 4);
  const p = pn('ADP', { spd: { type: '2', Up: 1.5, Uc: 250, lead: 1.2 } });
  assert.equal(spdUpEff(spdOf(p)), 2.7);
  const out = protectionCheck({ list: [p] }, { settings: { lps: true } });
  const c = codes(out);
  assert.ok(c.includes('PROT.SPD_TYPE'));
  assert.ok(c.includes('PROT.SPD_UP')); // 2,7 kV > 2,5 kV
  assert.ok(c.includes('PROT.SPD_LEAD'));
  assert.ok(c.includes('PROT.SPD_UC')); // 250 < 253 V
  p.spd = { type: '1+2', Up: 1.5, Uc: 275, lead: 0.4 };
  assert.deepEqual(protectionCheck({ list: [p] }, { settings: { lps: true } }), []);
  const none = pn('X');
  assert.ok(codes(protectionCheck({ list: [none] }, { settings: { spdRequired: true } })).includes('PROT.SPD_MISSING'));
  assert.equal(normalizeProtSettings({ lps: true }).spdRequired, true);
  // tali pano SPD'siz: kaynak girişi değil, uyarı yok
  const sub = pn('TP', { parent: 'X' });
  assert.equal(protectionCheck({ list: [none, sub] }, { settings: { spdRequired: true } }).filter((f) => f.code === 'PROT.SPD_MISSING').length, 1);
});

test('koruma kural paketi kural motorunda çalışır', () => {
  const p = pn('ADP', { mainRcd: 30 }, [{ no: '1', desc: 'Şarj ünitesi EV', phase: '3F', S: 6, rcd: true, rcdIdn: 30, rcdType: 'A' }]);
  const r = evaluate({ project: { list: [p], source: null } }, { packList: [protectionPack()] });
  const f = r.findings.find((x) => x.code === 'PROT.RCDTYPE');
  assert.ok(f);
  assert.equal(f.severity, 'error');
  assert.equal(f.pack, 'protection');
  assert.equal(f.refs.panel, 'ADP');
});
