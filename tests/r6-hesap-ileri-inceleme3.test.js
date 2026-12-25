// r6 hesap-ileri üçüncü inceleme: okunamayan akü girdileri, harmonik tablosunda negatif değer
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sizeBattery } from '../src/dc/battery.js';
import { upsAutonomy, upsRequired } from '../src/dc/ups.js';
import { registry, setHost } from '../src/ext-api.js';
import '../src/ext/harmonics.js';

test('akü / KGK: dolu ama okunamayan çarpan ya da sıcaklık sessizce varsayılana dönmez; boş alan varsayılandır', () => {
  const p = { periods: [{ A: 20, M: 60 }] };
  for (const k of ['DM', 'AF', 'Tt', 'T_C']) {
    const r = sizeBattery({ ...p, [k]: '1,x' });
    assert.equal(r.ok, false, k); assert.ok(r.errors.some((e) => e.includes('1,x')), r.errors.join());
    for (const v of ['', null, undefined]) assert.equal(sizeBattery({ ...p, [k]: v }).ok, true, `${k} boş`);
  }
  for (const k of ['Cref_Ah', 'Href_h']) assert.equal(sizeBattery({ ...p, [k]: 'x' }).ok, false, k);
  assert.equal(sizeBattery({ ...p, random: { A: '5,x', M: 1 } }).ok, false, 'rastgele yük sessizce atlanmaz');
  // el hesabı: F = A·Kt; 25 °C ve Tt = 1,2 oranı doğrudan kapasiteye geçer
  const a = sizeBattery({ ...p, Tt: 1, DM: 1, AF: 1 }), b = sizeBattery({ ...p, Tt: 1.2, DM: 1.1, AF: 1.25 });
  assert.ok(Math.abs(b.C / a.C - 1.2 * 1.1 * 1.25) < 1e-9);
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
