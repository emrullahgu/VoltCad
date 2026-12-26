// Aydınlatma: hesap yüzeyi adı ve acil denetim işaretleyicisi belgenin çıktı dilinde; rapor ayarı yüzeyde kalır (pro-dil 7, 8, 9)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setLang, setOutLang, addCatalog } from '../src/i18n.js';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { _internal as LC } from '../src/ext/lightcalc.js';
import { currentModel, _internal as LR } from '../src/ext/lightreport.js';
import { markerEntities, docState, analyze } from '../src/ext/emergency.js';
import { toFindings } from '../src/light/emergency.js';

const en = Object.assign({}, ...fs.readdirSync('src/locales/en').filter((f) => f.endsWith('.json') && f[0] !== '_').map((f) => JSON.parse(fs.readFileSync(`src/locales/en/${f}`, 'utf8'))));
addCatalog('en', en);
const dilde = (ui, out, fn) => { setLang(ui, { persist: false }); setOutLang(out); try { return fn(); } finally { setLang('tr', { persist: false }); setOutLang(null); } };

function setup() {
  const doc = new CadDocument(), project = { ext: {} };
  doc.units = 6;
  setHost({ doc, modelDoc: doc, app: { fileName: 'k.vcad' }, editor: { doc, sel: new Set() }, project: () => project, saveProject() {}, toast() {}, unitMm: () => 1000, h: () => ({}) });
  const sq = (x) => ({ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [[x, 0], [x + 2, 0], [x + 2, 2], [x, 2]].map(([a, b]) => ({ x: a, y: b })), _calcsurf: { r: 'task', o: 'h', z: 0.75 } });
  const ids = doc.addEntities('s', [sq(0), sq(10)]);
  const uid = ids.map((id) => doc.items.get(id).e.uid);
  const rec = (i, role = 'task') => LC.cleanResult({ uid: role === 'task' ? uid[i] : `${uid[i]}:${role}`, parent: role === 'task' ? null : uid[i], name: 'eski ad', base: null, no: i + 1, role, orient: 'h', measure: 'Eh', n: 4, Em: 400, Emin: 300, Emax: 500, Uo: 0.75, g2: 0.6, area: 4, MF: 0.8 });
  doc._lightcalc = { results: [rec(0), rec(0, 'surround'), rec(1)] };
  return { doc, project, uid, rec };
}

test('adsız yüzeyin sonuç adı çıktı dilinde kurulur, dil değişince güncellenir', () => {
  const { doc } = setup();
  const names = () => LC.liveResults(doc).map((r) => r.name);
  assert.deepEqual(dilde('tr', 'en', names), ['Task area 1', `Task area 1 — ${en['yakın çevre']}`, 'Task area 2']);
  assert.deepEqual(dilde('en', 'tr', names), ['Görev alanı 1', 'Görev alanı 1 — yakın çevre', 'Görev alanı 2']);
  // kullanıcının verdiği ad ve eski kayıt değişmez
  doc._lightcalc.results[0].base = 'Masa'; doc._lightcalc.results[1].base = 'Masa';
  delete doc._lightcalc.results[2].no;
  assert.deepEqual(dilde('tr', 'en', names), ['Masa', `Masa — ${en['yakın çevre']}`, 'eski ad']);
  // .vcad gidiş-dönüşü
  assert.equal(LC.cleanResult(JSON.parse(JSON.stringify(doc._lightcalc.results[1]))).no, 1);
});

test('çizime yazılan özet çıktı dilinde', () => {
  setup();
  const s = { orient: 'h', role: 'task', loops: [[0, 0, 1, 0, 1, 1, 0, 1]], O: [0, 0, 0], U: [1, 0, 0], V: [0, 1, 0], N: [0, 0, 1] };
  const row = { s, checks: [], name: 'Görev alanı 1', nameOut: 'Task area 1', r: { measure: 'Eh', grid: { pts: [] }, values: [], stats: { Em: 1, Emin: 1, Emax: 1, Uo: 1, g2: 1 } } };
  assert.match(dilde('tr', 'en', () => LC.resultEntities([row], 1, {}))[0].text, /^Task area 1 /);
});

test('AYDRAPOR ayarı yüzeyin UID\'siyle durur: dil değişince gereksinim ve "Alma" kaybolmaz', () => {
  const { project, uid } = setup();
  // eski dosya: ayar Türkçe adla saklı
  project.ext.lightreport = { rooms: { 'Görev alanı 1': { Em: 500, UGRL: 19, Ra: 80 }, 'Görev alanı 2': { skip: true } } };
  const M = currentModel();
  assert.deepEqual(M.rooms.map((r) => [r.name, r.req.Em, r.req.UGRL]), [['Görev alanı 1', 500, 19]]);
  assert.deepEqual(M.skipped.map((r) => r.name), ['Görev alanı 2']);
  assert.deepEqual(Object.keys(LR.store().rooms).sort(), uid.map((u) => `uid:${u}`).sort());
  const E = dilde('en', 'en', () => currentModel());
  assert.deepEqual(E.rooms.map((r) => [r.name, r.req.Em, r.req.UGRL, r.req.Ra]), [['Task area 1', 500, 19, 80]]);
  assert.deepEqual(E.skipped.map((r) => r.name), ['Task area 2']);
});

test('EN 1838 işaretleyicisi ve elektrik raporu bölümü çıktı dilinde', () => {
  const { doc } = setup();
  const check = { key: 'min', label: 'Çekirdek alanda Emin', labelOut: 'Emin in the core area', value: 0.32, limit: 0.5, op: '≥', ok: false, at: { x: 0, y: 0 } };
  const res = { results: [{ kind: 'antipanic', label: '', area: 4, Emin: 0.32, ratio: 2, checks: [check, { ...check, key: 'oran' }] }, { kind: 'glare', typeId: 'A', h: 2.5, Imax: 900, limit: 500, ok: false, gamma: 70, az: 0 },
    { kind: 'emphasis', point: { kind: 'yangin', label: 'Yangın #1', labelOut: 'Fire #1' }, checks: [check], ok: false }],
  issues: ['Kural tablosu doğrulanmamış (X)'], rules: { surum: 'EN 1838:2013 değerleri (2024 farkları doğrulanmalı)' } };
  const txt = dilde('tr', 'en', () => markerEntities(res, 1)).filter((e) => e.type === 'TEXT')[0].text;
  assert.equal(txt, 'Emin in the core area: 0.32');
  // rapor bölümü güncel çizimi yeniden denetler: 2,5 m yükseklikte bir acil armatür, bir kaçış yolu
  docState(doc).params.Hm = 2.5;
  doc.addEntities('acil', [{ type: 'INSERT', layer: '0', colorIndex: 256, name: 'VC_ACIL_AYD', insertionPoint: { x: 1, y: 1, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, _acil: { k: 'lum' } },
    { type: 'LWPOLYLINE', layer: '0', flag: 0, vertices: [{ x: 0, y: 1 }, { x: 2, y: 1 }], _acil: { k: 'route', w: 1 } }]);
  dilde('tr', 'en', () => analyze(doc));
  assert.ok(docState(doc).last.results.some((r) => r.kind === 'glare'), 'ön koşul: kamaşma satırı var');
  const lines = [];
  const D = { heading() {}, para: (s) => lines.push(s), table() {} };
  dilde('tr', 'en', () => { for (const fn of registry.reportSections) { const n = lines.length; try { fn(D, {}); } catch { lines.length = n; } } });
  const i = lines.findIndex((s) => /EN 1838:2013/.test(s));
  assert.ok(i >= 0);
  const all = lines.slice(i, i + 12).join('\n');
  assert.match(all, /2\.50/); assert.doesNotMatch(all, /2,50/);
  assert.doesNotMatch(all, /doğrulanmamış|doğrulanmalı|Tasarım yardımıdır/);
  assert.match(dilde('tr', 'en', () => toFindings(res.results, { out: true })).map((f) => f.message).join('\n'), /Fire #1/);
});
