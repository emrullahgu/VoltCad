// Gizleyici, isteği kuran gerçek yoldan sınanır: çizim → okuma araçları → runAgent → createPrivateProvider → sağlayıcıya giden gövde.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRedactor, scan } from '../src/agent/redact.js';
import { createPrivateProvider } from '../src/agent/consent.js';
import { runAgent, userMessage } from '../src/agent/loop.js';
import { createToolRegistry } from '../src/agent/registry.js';
import { createCadReadTools } from '../src/agent/tools/cad-read.js';
import { makeDocView, summarizeDrawing, limitResult } from '../src/agent/context.js';
import { buildContextText } from '../src/agent/prompt-tr.js';
import { CadDocument } from '../src/document.js';
import { isImperial, UNIT_METERS } from '../src/units.js';
import { layoutUnitsOf } from '../src/plot/pagesetup.js';
import { LISP_VARS } from '../src/lispvars.js';
import { styleTable } from '../src/table/model.js';

const NAMES = {
  tr: ['Işıl Çiftçi', 'Yiğit İpekçi', 'Öztürk İnşaat', 'Kılıçoğlu', 'Şahin'], en: ["Iris O'Brien", 'Whitfield Lighting'], de: ['Jürgen Weiß', 'Müller Gebäudetechnik'],
  fr: ['Éloïse Lefèvre', 'Crépin Électricité'], es: ['Íñigo Muñoz', 'Ibáñez Iluminación'], it: ['Niccolò Cantù', 'Bianchi Impianti'], 'pt-BR': ['João Magalhães', 'Conceição Elétrica'],
  pl: ['Łukasz Wiśniewski', 'Żółkiewski Oświetlenie'], ru: ['Фёдор Королёв', 'Ильин Электрика'], ar: ['أحمد الخطيب', 'المصري للإنارة'], 'zh-CN': ['华强照明', '东方电气'], ja: ['山田電気', 'ヤマダ工業'], ko: ['김철수 전기', '한빛 조명'],
};
const plain = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/ı/g, 'i').replace(/ł/g, 'l').replace(/Ł/g, 'L');
const FORMS = [(s) => s, (s) => s.toLocaleUpperCase('tr'), (s) => s.toLocaleLowerCase('tr'), (s) => s.toUpperCase(), (s) => s.toLowerCase(), (s) => s.toUpperCase().toLowerCase(),
  (s) => s.normalize('NFD'), (s) => s.toLocaleUpperCase('tr').normalize('NFD'), (s) => (/[ㄱ-힣\u3040-\u30ff]/.test(s) ? s : plain(s).toUpperCase())];
const first = (s) => { const g = [...new Intl.Segmenter().segment(s)].map((x) => x.segment); return [g[0], g.slice(1).join('')]; };
const FRAMES = [
  (v) => ['Not ', v, ' (zemin)'], (v) => ['', v, "'ın panosu"], (v) => ['%%u', v, '%%u'], (v) => ['{\\fArial|b1|i0;', v, '}\\Psatır'], (v) => ['bir\\P', v, '\\Piki'],
  (v) => ['a ', v.replace(/ /g, '\n'), ' b'], (v) => ['a ', v.replace(/ /g, ' {\\H2.5;'), '} b'], (v) => ['a ', first(v).join('{\\H0.8x;'), '} b'], (v) => ['a ', first(v).join('\u00AD'), ' b'],
  (v) => ['', v.replace(/ /g, '_'), '_E-101.dwg'], (v) => ['E-', v.replace(/ /g, '-'), '-PRIZ'], (v) => ['Rev ', v, '2026.dwg'], (v) => ['www.', v.replace(/ /g, ''), '.com'],
];
const bare = (s) => plain(s).toLowerCase().replace(/\\[a-z][^;\\{}]{0,20};|\\p/g, ' ').replace(/[^\p{L}]/gu, '');

test('kendi listem, 13 dil: öznitelik, metin, katman, dosya adı ve anahtarda hiçbir yazım sağlayıcıya gitmez; çevresi bozulmaz', async () => {
  let total = 0;
  for (const [lang, terms] of Object.entries(NAMES)) {
    const eastern = /^(ar|zh-CN|ja|ko)$/.test(lang), cases = [];
    for (const term of terms) for (const form of eastern ? FORMS.slice(0, 1) : FORMS) for (const frame of FRAMES) cases.push(...[0, 1, 2, 3].slice(0, eastern ? 4 : 2).map((k) => ({ term, via: (cases.length + k) % 4, f: frame(form(term)) })));
    total += cases.length;
    const doc = new CadDocument();
    doc.name = `${terms[0].toLocaleUpperCase('tr').replace(/ /g, '_')}.dwg`;
    doc.addEntities('t', cases.map(({ via, f }, x) => {
      const text = f.join('');
      return via === 0 ? { type: 'TEXT', layer: '0', text, startPoint: { x, y: 0 }, textHeight: 1 } : via === 1 ? { type: 'MTEXT', layer: '0', text, insertionPoint: { x, y: 0 }, textHeight: 1 }
        : via === 2 ? { type: 'INSERT', layer: '0', name: 'B', insertionPoint: { x, y: 0 }, attribs: [{ tag: 'FIRMA', text }] } : { type: 'LINE', layer: text, startPoint: { x, y: 0 }, endPoint: { x, y: 1 } };
    }));
    const ents = [...doc.items.values()].map((it) => it.e), reg = createToolRegistry();
    for (const t of createCadReadTools({ budget: 1e6 })) reg.register({ ...t, maxResultBytes: 4 << 20 });
    reg.register({ name: 'by_layer', title: 'x', kind: 'read', description: 'x', input_schema: { type: 'object', properties: {} }, run: async () => Object.fromEntries(ents.map((e) => [e.layer, 1])) });
    const calls = [['by_layer', {}]];
    for (let i = 0; i < ents.length; i += 50) calls.push(['get_entities', { uids: ents.slice(i, i + 50).map((e) => e.uid) }]);
    const sent = [], red = createRedactor({ custom: terms });
    const inner = { complete: async (q) => (sent.push(structuredClone(q)), sent.length > 1 ? { content: [{ type: 'text', text: 'tamam' }], stop: 'end_turn' } : { content: calls.map(([name, input], i) => ({ type: 'tool_use', id: 'c' + i, name, input })), stop: 'tool_use' }) };
    const res = await runAgent({ provider: createPrivateProvider(inner, { redactor: red }), tools: reg, doc, view: makeDocView(doc), maxToolCallsPerTurn: 500, messages: [userMessage(terms.join('\n'), { context: buildContextText(summarizeDrawing(doc)) })] });
    const results = (ms) => ms.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b.type === 'tool_result').map((b) => JSON.parse(b.content));
    const out = results(sent.at(-1).messages), raw = results(res.messages);
    assert.deepEqual(red.restoreValue(out), raw, `${lang}: geri açılınca aynı`);
    const rows = out.slice(1).flatMap((r) => r.entities);
    assert.equal(rows.length, cases.length);
    const check = (o, f) => { assert.match(o, /\[GIZLI_\d+\]/, `${lang}: ${f.join('')} → ${o}`); assert.equal(bare(o.replace(/\[GIZLI_\d+\]/g, ' ')), bare(f[0] + ' ' + f[2]), `${lang}: ${f.join('')} → ${o}`); };
    rows.forEach((r, i) => check(cases[i].via === 2 ? r.attribs[0].text : cases[i].via === 3 ? r.layer : r.text, cases[i].f));
    for (const k of Object.keys(out[0])) if (k !== '0') assert.match(k, /\[GIZLI_/, `anahtar: ${k}`);
    const head = bare(JSON.stringify(sent[0].messages));
    for (const t of terms) assert.ok(!head.includes(bare(t)), `${lang}: ilk ileti ${t}`);
  }
  assert.ok(total >= 2000, String(total));
});

test('kendi listem: benzer ama ilgisiz sözcük ve sayı değişmez', () => {
  const r = createRedactor({ custom: ['Şen', 'Öz', 'Demir', 'Şahin', 'Ak Su', 'علي', 'Королёв', '이수', '34567', '12-34', 'ヤマダ'] });
  for (const x of ['sen gel', 'oz', 'özet', 'demirci', 'şahinler', 'aksu', 'على', 'Королёвский', '이수하는', '34567.5', '12.34567', '12.34 m', 'ヤマダイ', 'uid34567x']) assert.equal(r.redactText(x), x);
});

test('kırpılmış metin: listedeki adın kalan başı da gizlenir', () => {
  const red = () => createRedactor({ custom: ['Yılmaz Elektrik'] });
  for (const x of ['pano YILMAZ ELE…', 'pano yılm…', 'pano Yilmaz_…', 'pano YILMAZ\n…[kırpıldı]']) assert.ok(!/y[ıi]lm/i.test(plain(red().redactText(x))), red().redactText(x));
  assert.equal(red().redactText('Yıldız … Yılmazer…'), 'Yıldız … Yılmazer…');
  const v = { not: 'x'.repeat(300), firma: 'Yılmaz Elektrik', son: 'y'.repeat(300) };
  for (let max = 380; max < 520; max++) assert.ok(!/Yıl/.test(red().redactToolText(limitResult(v, max).text)), String(max));
});

test('üst üste binen gizlemeler: artan parça açık kalmaz', () => {
  const t = (custom, x, want, before) => { const r = createRedactor({ custom }); if (before) r.redactText(before); const o = r.redactText(x); assert.equal(o, want); assert.equal(r.restoreText(o), x); };
  t(['Yılmaz Elektrik'], 'Ahmet Yılmaz Elektrik Ltd', '[GIZLI_1] Ltd', 'ÇİZEN: Ahmet Yılmaz');
  t(['Ahmet'], 'ÇİZEN: Ahmet Yılmaz kim?', 'ÇİZEN: [AD_1] kim?');
  t(['Ahmet'], 'Sn. Ahmet Yılmaz geldi', 'Sn. [AD_1] geldi');
  t(['Örnek Ltd'], 'ADRES: Örnek Ltd Sanayi Cad. 5', 'ADRES: [ILETISIM_1]');
  t(['Örnek'], 'ahmet.kaya@ornek.com', '[EPOSTA_1]');
  t([], '%%uÇİZEN: Ahmet Yılmaz%%u', '%%uÇİZEN: [AD_1]%%u');
  t([], 'KONTROL: %%uAyşe Demir%%u', 'KONTROL: %%u[AD_1]%%u');
});

test('küçük harfli IBAN: sağlamayı rastlantıyla geçen nesne UID\'si IBAN sayılmaz', () => {
  const uid = 'yl34nxfo8maiebnq19uqpy30a';
  assert.equal(createRedactor().redactText(uid), uid);
  assert.deepEqual(scan(uid), []);
});

test('uzun liste ve çok satır: gizleme makul sürede biter', () => {
  const custom = Array.from({ length: 500 }, (_, i) => `Firma${String.fromCharCode(97 + (i % 26), 97 + ((i / 26) | 0))}ç Elektrik ${i}`);
  const t0 = performance.now();
  createRedactor({ custom }).redactValue(Array.from({ length: 3000 }, (_, i) => ({ text: `Firma elektrik ${i} NYY 4x16 …` })));
  assert.ok(performance.now() - t0 < 8000);
});

test('ABD ölçme birimleri inç ailesindendir; tablo stili çizim birimine göre ölçeklenir', () => {
  for (const u of [21, 22, 23, 24]) {
    assert.ok(isImperial(u));
    assert.equal(LISP_VARS.MEASUREMENT.get({ doc: { units: u } }), 0n);
    assert.equal(layoutUnitsOf({ units: u, layouts: [{ name: 'P', min: { x: 0, y: 0 }, max: { x: 17, y: 11 } }] }, 'P'), 'in');
  }
  for (const [u, mm] of [[4, 1], [6, 1000], [7, 1e6], [10, 914.4], [14, 100], [22, 25.4000508001016]]) {
    assert.ok(Math.abs(UNIT_METERS[u] * 1000 / mm - 1) < 1e-12);
    const doc = new CadDocument(); doc.units = u;
    assert.ok(Math.abs(styleTable(doc).tbl.Standard.data.h * mm / 4.5 - 1) < 1e-9, String(u));
  }
});
