// r6 hesap-ileri üçüncü inceleme: okunamayan akü girdileri, harmonik tablosunda negatif değer, büyük projede motor kalkışı belleği
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sizeBattery } from '../src/dc/battery.js';
import { upsAutonomy, upsRequired } from '../src/dc/ups.js';
import { registry, setHost } from '../src/ext-api.js';
import '../src/ext/harmonics.js';
import { buildNetModel } from '../src/net/model.js';
import { buildNetGraph } from '../src/netgraph.js';
import { newPanel } from '../src/panel.js';
import { runMotorStart } from '../src/net/motorstart.js';

test('akü / KGK: dolu ama okunamayan çarpan ya da sıcaklık sessizce varsayılana dönmez; boş alan varsayılandır', () => {
  const p = { periods: [{ A: 20, M: 60 }] };
  for (const k of ['DM', 'AF', 'Tt', 'T_C']) {
    const r = sizeBattery({ ...p, [k]: '1,x' });
    assert.equal(r.ok, false, k); assert.ok(r.errors.some((e) => e.includes('1,x')), r.errors.join());
    for (const v of ['', null, undefined]) assert.equal(sizeBattery({ ...p, [k]: v }).ok, true, `${k} boş`);
  }
  const u = { P_W: 10000, n: 240, C_Ah: 100, t_min: 10 };
  assert.ok(upsAutonomy(u).ok && upsRequired(u).ok);
  for (const k of ['eta', 'Vend', 'k', 'H_h', 'AF', 'Tt', 'strings']) { assert.equal(upsAutonomy({ ...u, [k]: 'x' }).ok, false, k); assert.equal(upsRequired({ ...u, [k]: 'x' }).ok, false, k); }
});

test('HARMONIK spektrum tablosu: negatif Ih/I1 ekranda dururken 0 sayılmaz, hata gösterilir', () => {
  const node = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, style: {}, kids: kids.flat().filter((k) => k != null), replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } });
  const all = (n, f, out = []) => { if (n && typeof n === 'object') { if (f(n)) out.push(n); (n.kids || []).forEach((k) => all(k, f, out)); } return out; };
  const text = (n) => (n == null ? '' : typeof n !== 'object' ? String(n) : (n.kids || []).map(text).join(' '));
  const project = { list: [], ext: { harmonics: { loads: [{ name: 'Y', n: 1, mode: 'I', I1: 100, cos: 1, spec: 'table', pct: { 5: 20 } }] } } };
  const old = [globalThis.DOMParser, globalThis.document];
  globalThis.DOMParser = class { parseFromString() { return { documentElement: node('svg') }; } };
  globalThis.document = { importNode: (x) => x, adoptNode: (x) => x };
  try {
    setHost({ h: node, $: () => null, toast() {}, fmt: String, project: () => project, saveProject() {}, editor: {}, app: {} });
    const view = registry.calcs.find((c) => c.key === 'harmonics').render();
    const inp = all(view, (n) => n.attrs?.['data-h'] === '7')[0];
    assert.ok(inp, 'h = 7 alanı');
    inp.attrs.oninput({ target: { value: '-20' } });
    assert.match(text(view), /h = 7 için okunamayan ya da negatif/);
    inp.attrs.oninput({ target: { value: '' } });
    assert.doesNotMatch(text(view), /okunamayan ya da negatif/);
  } finally { [globalThis.DOMParser, globalThis.document] = old; }
});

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
