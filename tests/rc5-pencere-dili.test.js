// BARAKUVVET ve HARMONIK pencereleri arayüz dilinde: sabit Türkçe etiket, "%0" ve "1,0 kV" İngilizcede görünmez.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { addCatalog, getOutLang, setLang, setOutLang, t } from '../src/i18n.js';

for (const f of fs.readdirSync('src/locales/en')) if (!f.startsWith('_')) addCatalog('en', JSON.parse(fs.readFileSync('src/locales/en/' + f, 'utf8')));
setLang('en', { storage: null, persist: false });
const { registry, setHost } = await import('../src/ext-api.js');
const node = (tag, attrs, ...kids) => { const n = { tag, attrs: attrs || {}, kids: kids.flat(), append(...k) { n.kids.push(...k); }, replaceChildren(...k) { n.kids = k; }, querySelector: () => null }; return n; };
const text = (n) => (n == null ? '' : typeof n !== 'object' ? String(n) : [n.attrs?.title, n.attrs?.placeholder, ...(n.kids || []).map(text)].filter(Boolean).join(' '));
const fmt = (v, d = 2) => (v == null ? '—' : (+v).toLocaleString('en', { maximumFractionDigits: d }));
setHost({ h: node, fmt, project: () => null, saveProject() {} });
await import('../src/ext/busbar.js');
const { resultNodes } = await import('../src/ext/harmonics.js');
const { analyze, normalizeState, DEFAULTS, voltLabel } = await import('../src/harmonics.js');

test('BARAKUVVET İngilizcede Türkçe sözcük göstermez', () => {
  const s = text(registry.calcs.find((c) => c.key === 'busbar').render());
  assert.match(s, /Force: .*stress: .*support: .*frequency: /);
  assert.match(s, /Material/);
  assert.doesNotMatch(s, /Malzeme|Kuvvet|gerilme|mesnet|frekans|Esas|Rp0,2/);
});

test('HARMONIK sonuçları yüzde ve ondalığı arayüz dilinde yazar', () => {
  const st = normalizeState(structuredClone(DEFAULTS)), en = resultNodes(analyze(st)).map(text).join('\n');
  assert.match(en, /THDv = [\d.]+% [≤>] 8% \(V ≤ 1\.0 kV\)/);
  assert.match(en, /THDi =\s+[\d.]+%/);
  assert.doesNotMatch(en, /\d %|%\d|\d,\d kV/);
  const zero = text(resultNodes(analyze({ ...st, loads: st.loads.map((L) => ({ ...L, spec: 'table', pct: {} })) })));
  assert.doesNotMatch(zero, /%0/);
  setLang('tr', { storage: null, persist: false });
  assert.match(resultNodes(analyze(st)).map(text).join('\n'), /THDv = %[\d,]+ [≤>] %8 \(V ≤ 1,0 kV\)/);
  assert.equal(voltLabel({ label: '1 kV < V ≤ 69 kV' }), '1 kV < V ≤ 69 kV');
  setLang('en', { storage: null, persist: false });
});

test('HARMONIK penceresindeki grafikler belge Türkçe olsa da arayüz dilindedir', () => {
  const oldD = globalThis.document, oldP = globalThis.DOMParser;
  globalThis.document = { documentElement: { dataset: {} }, body: {}, importNode: (n) => n };
  globalThis.DOMParser = class { parseFromString(s) { return { documentElement: s }; } };
  try {
    setOutLang('tr');
    const s = text(registry.calcs.find((c) => c.key === 'harmonics').render());
    assert.match(s, /<svg/);
    assert.match(s, /Ih = [\d.]+ A, [\d.]+% I1/);
    assert.doesNotMatch(s, /%\d|AŞILDI|spektrumu|mertebesi|empedansı/);
    assert.equal(getOutLang(), 'tr'); // belge dili yerinde kalır
  } finally { setOutLang(null); globalThis.document = oldD; globalThis.DOMParser = oldP; }
});

test('eklentilerde doğrudan yazılmış düğme ve başlık sözcüğü yok', () => {
  const bad = /(?:\}\s*,|add\(|\?|\[|: ) *'(?:Uygula|Malzeme|Esas|Karakteristik|Durum|Faz|enerjisiz|Ata|Gerilim U \[kV\]|klemens)'\s*[,)\]:]/;
  for (const f of fs.readdirSync('src/ext')) fs.readFileSync('src/ext/' + f, 'utf8').split('\n').forEach((l, i) => assert.ok(!bad.test(l), `${f}:${i + 1} ${l.trim().slice(0, 120)}`));
  assert.equal(t('Uygula'), 'Apply');
});
