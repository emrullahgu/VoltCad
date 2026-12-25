// Hesabın sessizce varsayılana çevirdiği pano değerleri ve kesirli paralel kablo sayısı
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newPanel, computeProject, rowStatus, panelStatus, rowIssues } from '../src/panel.js';
import { evaluate } from '../src/rules.js';

const panel = (circuits = []) => ({ ...newPanel(), name: 'D1', ks: 1, Ze: 0.2, Ik3: 4, feeder: { cable: 'NYY 5x16', L: 5, S: 16, mat: 'Cu' }, circuits });
const priz = (o) => ({ no: '1', desc: '', kind: 'priz', phase: 'L1', P: 1, L: 5, cos: 0.9, S: 2.5, In: 16, curve: 'B', cable: 'NYM 3x2,5', rcd: true, rcdIdn: 30, rcdType: 'A', ...o });
const st = (pn) => { const r = computeProject([pn]).get('D1'); return [rowStatus(pn, r.rows[0]), panelStatus(pn, r).status]; };

test('sessizce varsayılana dönen pano değeri ve kesirli kablo sayısı "Uygun" sayılmaz', () => {
  const kod = (ch, fch = {}) => { const p = { ...panel([priz()]), ...ch }; p.feeder = { ...p.feeder, ...fch }; return evaluate({ doc: null, project: { list: [p] } }, { packs: ['panel'] }).findings.filter((x) => x.code === 'PNL.PDATA'); };
  assert.deepEqual(kod({}), []); assert.deepEqual(kod({ ks: '', limitTotal: '', mainIn: '' }, { n: '' }), [], 'boş alan varsayılandır');
  for (const ch of [{ ks: -0.5 }, { ks: 0 }, { ks: '0,7' }, { mainIn: -10 }, { limitTotal: -1 }, { limit: 'a' }]) { const f = kod(ch); assert.equal(f.length, 1, JSON.stringify(ch)); assert.equal(f[0].severity, 'unchecked'); }
  assert.match(kod({ ks: -0.5 })[0].message, /ks = -0,5/);
  // 2,6 → 3 kablo: 16 mm² beslemede Iz′ 3 kat görünür
  assert.equal(st(panel([priz()]))[1], 'ok');
  for (const n of [2.6, -1]) { assert.equal(kod({}, { n }).length, 1); const p = panel([priz()]); p.feeder.n = n; assert.equal(st(p)[1], 'unchecked', String(n)); }
  const p = panel([priz({ n: 2.6 })]); assert.equal(st(p)[0], 'unchecked'); assert.ok(rowIssues(p, computeProject([p]).get('D1').rows[0]).some((i) => /tam sayı/.test(i.text)));
  for (const n of [0, 1, 2, '', null, undefined]) assert.equal(st(panel([priz({ n })]))[0], 'ok', String(n));
});
