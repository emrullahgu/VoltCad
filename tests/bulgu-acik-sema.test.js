// Yeniden üretilen şema / PLC sayfası: tel numaraları ve etiketleri aynı tellerde kalır (src/wirecarry.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { generate } from '../src/schemgen.js';
import { generatePages } from '../src/plc/pages.js';
import { buildSchemNet } from '../src/schemnet.js';
import { planWireNumbers, wireNumberChanges, WNO_LAYER } from '../src/wirenum.js';
import { commitAcross } from '../src/multicommit.js';
import { newId } from '../src/editor.js';
import * as P from '../src/plc.js';

const MOTOR = [1, 2, 3, 4].map((n) => ({ panel: 'MCC', no: String(n), name: `Pompa ${n}`, load: 'motor', pKw: 7.5 }));
const numarala = (md, opt = {}) => { const sn = buildSchemNet(md), plan = planWireNumbers(sn, opt); commitAcross(md, wireNumberChanges(sn, plan, { newId }).per, 'TELNUM'); return plan; };
/** Numaralı teller: sayfa içindeki sahip + geometri → no; etiketler: metin @ yer */
const teller = (md, isaret) => { const o = new Map(); for (const L of md.layouts) for (const { e } of md.paperDoc(L).items.values()) if (e._wire?.no) o.set(`${String(e[isaret]).split(':')[1] ?? L.name}|${JSON.stringify(e.vertices || [e.startPoint, e.endPoint])}`, e._wire.no); return o; };
const etiket = (md) => md.layouts.flatMap((L) => [...md.paperDoc(L).items.values()].map((i) => i.e).filter((e) => e.layer === WNO_LAYER).map((e) => `${L.name} ${e.text} ${e.startPoint.x.toFixed(2)} ${e.startPoint.y.toFixed(2)}`)).sort();

test('SEMAURET yeniden çalışınca tel numaraları ve etiketleri kalır; "koru" ile numaralama hiçbir teli değiştirmez', () => {
  const md = new CadDocument(); generate(md, { circuits: MOTOR }); numarala(md);
  const no0 = teller(md, '_sg'), et0 = etiket(md); assert.ok(no0.size > 20 && et0.length > 20, `${no0.size} ${et0.length}`);
  const r = generate(md, { circuits: MOTOR.map((c) => ({ ...c, name: c.name + ' yeni', pKw: 9 })) });
  assert.ok(r.removed.length && !r.kept.length); assert.deepEqual(r.warnings, []);
  assert.deepEqual(teller(md, '_sg'), no0); assert.deepEqual(etiket(md), et0);
  const sn = buildSchemNet(md), plan = planWireNumbers(sn, { keep: true }); let n = 0;
  for (const c of wireNumberChanges(sn, plan, { newId }).per.values()) n += c.length;
  assert.equal(n, 0, 'etiketler yeni tellere bağlı, numaralar aynı');
  generate(md, { circuits: MOTOR }); assert.deepEqual(teller(md, '_sg'), no0, 'numaralı sayfa elle değişmiş sayılmaz');
});

test('araya devre girince numaralar devresiyle kayar; çizimi değişen devrenin numarası başka tele geçmez, bildirilir', () => {
  const md = new CadDocument(); generate(md, { circuits: MOTOR }); numarala(md);
  const devre = (k) => md.layouts.flatMap((L) => [...md.paperDoc(L).items.values()].map((i) => i.e).filter((e) => e._sg?.endsWith(`:MCC/${k}`) && e._wire?.no).map((e) => e._wire.no)).sort();
  const once = [1, 2, 3, 4].map(devre); assert.ok(once.every((x) => x.length > 3));
  const r = generate(md, { circuits: [{ panel: 'MCC', no: '0', name: 'Yeni', load: 'motor', pKw: 7.5 }, ...MOTOR.map((c) => (c.no === '3' ? { ...c, pKw: 2.2 } : c))] });
  assert.deepEqual([1, 2, 4].map(devre), [once[0], once[1], once[3]]); assert.deepEqual(devre(0), []); assert.deepEqual(devre(3), []);
  assert.ok(r.warnings.some((w) => w.includes('TELNUM')), r.warnings.join());
  const sn = buildSchemNet(md), plan = planWireNumbers(sn, { keep: true });
  assert.equal(plan.renewed, 0, 'aynı numara iki iletkende değil');
});

test('PLCSAYFA yeniden çalışınca kanal tellerinin numarası kalır', () => {
  let m = P.addStation(P.emptyModel(), { name: 'A1', dt: '-A1' }); m = P.addCard(m, m.stations[0].uid, { kind: 'DI', channels: 32, dt: '-K10' });
  const md = new CadDocument(); md.vcPlc = m; generatePages(md); numarala(md);
  const no0 = teller(md, '_plcpg'), et0 = etiket(md); assert.ok(no0.size > 32, String(no0.size));
  md.vcPlc = P.setPoint(m, { card: m.cards[0].uid, ch: 3 }, { symbol: 'M1', comment: 'Pompa' });
  const r = generatePages(md); assert.equal(r.kept.length, 0); assert.deepEqual(r.warnings, []);
  assert.deepEqual(teller(md, '_plcpg'), no0); assert.deepEqual(etiket(md), et0);
});
