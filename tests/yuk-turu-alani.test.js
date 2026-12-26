// Devrenin "Yük türü" alanı: PANO satırında liste, VERITABLO'da sütun; KAK iletisi bu alanı adıyla yazar. "oto" eskisi gibi açıklamadan tahmin eder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, openDialog, settle } from './_diyalog.js';
import { newPanel } from '../src/panel.js';
import { panelDialog } from '../src/ui/panel-ui.js';
import { LOAD_TYPES, requiredRcdType, panelProtErrors, loadTypeOf } from '../src/net/protection.js';
import { CIRCUIT_FIELDS, circuitPlan, circuitSource } from '../src/datagrid.js';

const row = (o) => ({ no: '10', desc: 'İnverter klima', kind: 'diger', phase: 'L1', P: 2, cos: 0.9, L: 15, cable: 'NYM 3x2,5', S: 2.5, curve: 'C', In: 16, rcd: true, rcdIdn: 30, rcdType: 'A', ...o });
const pano = (c) => Object.assign(newPanel(), { name: 'DP-1', circuits: [c] });
const find = (box, k) => box.querySelectorAll(`[data-k="${k}"]`)[0];

test('PANO satırı: yük türü seçilince KAK iletisi kalkar, "oto" alanı siler; ileti alanı adıyla yazar', async () => {
  const c = row(), host = setup([pano(c)]), box = await openDialog(host, () => panelDialog());
  assert.match(box.textContent, /KAK tipi A kontrol edilemedi, pano penceresindeki "Yük türü" alanından/);
  const s = find(box, 'loadType');
  assert.deepEqual(s.options.map((o) => o.getAttribute?.('value') ?? o.value), ['', ...Object.keys(LOAD_TYPES)]);
  assert.match(s.options[0].textContent, /oto \(Frekans çevirici/);
  s.value = 'electronic'; s.fire('change'); await settle();
  assert.equal(c.loadType, 'electronic'); assert.doesNotMatch(box.textContent, /KAK tipi A kontrol edilemedi/);
  s.value = ''; s.fire('change'); await settle();
  assert.ok(!('loadType' in c)); assert.match(box.textContent, /KAK tipi A kontrol edilemedi/);
});

test('araç şarjı: 6 mA DC algılama beyanı A tipini yeterli kılar, beyan yoksa ve başka yükte değişen yok', async () => {
  const err = (o) => panelProtErrors(pano(row(o)), { row: row(o) });
  assert.equal(err({ desc: 'Araç şarj', loadType: 'ev' })[0].code, 'PROT.RCDTYPE');
  assert.deepEqual(err({ desc: 'Araç şarj', loadType: 'ev', rcd6dc: true }), []);
  assert.equal(err({ desc: 'Araç şarj', loadType: 'ev', rcd6dc: true, rcdType: 'AC' })[0].code, 'PROT.RCDTYPE', 'AC tipi yetmez');
  assert.equal(requiredRcdType({ loadType: 'vfd', phase: '3F', rcd6dc: true }).type, 'B');
  const c = row({ desc: 'Araç şarj' }), host = setup([pano(c)]), box = await openDialog(host, () => panelDialog()), k = find(box, 'rcd6dc');
  assert.notEqual(k.parentNode.style.display, 'none');
  k.checked = true; k.fire('change'); await settle(); assert.equal(c.rcd6dc, true); assert.doesNotMatch(box.textContent, /KAK tipi A (?:yetersiz|kontrol)/);
  k.checked = false; k.fire('change'); assert.ok(!('rcd6dc' in c));
});

test('VERITABLO: yük türü ve 6 mA DC sütunu', () => {
  const P = { list: [pano(row())] }, f = CIRCUIT_FIELDS.find((x) => x.key === 'loadType');
  assert.deepEqual(f.options.map((o) => o.value), Object.keys(LOAD_TYPES)); assert.ok(f.nullable);
  const S = circuitSource(P), ch = (fields) => circuitPlan(P, [{ key: '0|0', row: S.rows[0], fields }]);
  const q = ch({ loadType: { to: 'pv' }, rcd6dc: { to: true } });
  assert.deepEqual(q.errors, []); assert.deepEqual(q.patches[0].set, { loadType: 'pv', rcd6dc: true });
  assert.equal(loadTypeOf({ ...row(), ...ch({ loadType: { to: null } }).patches[0].set }), 'vfd', 'boş: açıklamadan');
});
