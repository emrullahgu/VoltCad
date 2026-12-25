// Motor kalkışı: büyük projede bellek
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildNetModel } from '../src/net/model.js';
import { buildNetGraph } from '../src/netgraph.js';
import { newPanel } from '../src/panel.js';
import { runMotorStart } from '../src/net/motorstart.js';

const bigModel = (np) => {
  const list = Array.from({ length: np }, (_, i) => Object.assign(newPanel(), { name: i ? `DB${i}` : 'ADP', parent: i ? 'ADP' : '', feeder: { L: 20 + i, S: 25, mat: 'Cu' }, mainKind: 'MCCB', mainIn: 63,
    circuits: Array.from({ length: 8 }, (_, k) => ({ no: `${k + 1}`, desc: `C${k}`, kind: k % 4 === 3 ? 'motor' : 'priz', phase: k % 4 === 3 ? 'L1L2L3' : `L${(k % 3) + 1}`, P: k % 4 === 3 ? 4 : 2, cos: 0.85, L: 15 + k, S: 4, Spe: 4, cable: 'NYY', curve: 'C', In: 20 })) }));
  return buildNetModel({ project: { list, source: { SkQ: 500, Sr: 630, uk: 6, Pk: 6.5, Ur: 400 } }, graph: buildNetGraph(null, { list }), net: { system: 'TN-S' } });
};
test('motor kalkışı: durumlar tam çözümü saklamaz (yüzlerce motorda bellek taşıyordu); uyarı sayısı bütün yükleri kapsar', () => {
  const R = runMotorStart({ M: bigModel(12), settings: { dipOther: 0.01 } });
  assert.equal(R.cases.length, 24);
  for (const c of R.cases) {
    const maps = []; const walk = (o) => { if (!o || typeof o !== 'object') return; if (o instanceof Map) maps.push(o); else Object.values(o).forEach(walk); };
    walk(c); assert.equal(maps.length, 0, 'ham çözüm (Map) saklanmamalı');
    assert.ok(c.others.length <= 50);
    for (let i = 1; i < c.others.length; i++) assert.ok(c.others[i - 1].dip >= c.others[i].dip);
  }
  const c = R.cases.find((x) => x.othersBad.n > 50);
  assert.ok(c, 'örnek: 50\'den çok yük sınır dışı'); assert.equal(c.ok, false);
  assert.ok(R.issues.some((i) => i.code === 'msLoadDip' && i.text.includes(`${c.othersBad.n} yükte`)));
});
