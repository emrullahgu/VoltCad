// Veri metinlerinin gösterimde çevirisi (src/i18n-data.js, src/symtext.js): data/** ve src/rules/*.json içindeki Türkçe
// adlar yabancı arayüzde çevrilmiş gösterilir; saklanan değer ve kullanıcı metni değişmez.
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { addCatalog, setLang, _resetI18n } from '../src/i18n.js';
import { tData, isDataText, matchesShown, dataTexts } from '../src/i18n-data.js';
import { symText, blockText, stateText, countText, itemText, unitText } from '../src/symtext.js';
import { SYMBOLS, DYNAMIC_SYMBOLS } from '../src/symbols.js';
import { blockLabel } from '../src/count.js';
import { searchCatalog, recordText, recordSummary } from '../src/catalog.js';
import { looksTurkish, placeholders } from '../tools/i18n-extract.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const LANGS = ['ar', 'de', 'en', 'es', 'fr', 'it', 'ja', 'ko', 'pl', 'pt-BR', 'ru', 'zh-CN'];
const json = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const src = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const catalogs = Object.fromEntries(LANGS.map((l) => {
  const dir = path.join(ROOT, 'src/locales', l);
  return [l, Object.assign({}, ...fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => json(`src/locales/${l}/${f}`)))];
}));
const use = (l) => { addCatalog(l, catalogs[l]); setLang(l, { persist: false }); };
const generic = fs.readdirSync(path.join(ROOT, 'data/catalog/generic')).flatMap((f) => json(`data/catalog/generic/${f}`).items);

beforeEach(() => _resetI18n());
after(() => _resetI18n());

test('kayıtlı her veri metni ve sembol adı 12 dilde çevrili, yer tutucular aynı', () => {
  const { exact, templates } = dataTexts();
  const labels = [...SYMBOLS, ...DYNAMIC_SYMBOLS].map((s) => s.label);
  for (const l of LANGS) {
    const c = catalogs[l];
    const missing = [...exact, ...templates, ...labels].filter((k) => !c[k]);
    assert.deepEqual(missing, [], l);
    for (const k of templates) assert.deepEqual([...placeholders(c[k])].sort(), [...placeholders(k)].sort(), `${l}: ${k}`);
    for (const d of DYNAMIC_SYMBOLS) for (const [st] of d.states) if (looksTurkish(st)) assert.ok(c[`sembol\u0004${st}`], `${l}: ${d.name} ${st}`);
  }
});

test('jenerik katalog: açıklama, kaynak ve standart metinleri tanınır; İngilizcede Türkçe kalmaz', () => {
  use('en');
  for (const r of generic) {
    for (const s of [r.description, r.source?.ref, r.source?.standard, r.source?.note]) {
      if (!s || !looksTurkish(s)) continue;
      assert.ok(isDataText(s), `${r.id}: ${s}`);
      assert.ok(!looksTurkish(tData(s)), `${r.id}: ${tData(s)}`);
    }
  }
  assert.equal(tData('Jenerik MCB 1P B eğrisi 10 kA (IEC 60898-1)'), 'Generic MCB 1P B curve 10 kA (IEC 60898-1)');
});

test('dağıtılan kural kümelerinin gösterilen alanları tanınır', () => {
  const bad = [];
  const need = (f, s) => { if (typeof s === 'string' && looksTurkish(s) && !isDataText(s) && !catalogs.en[s]) bad.push(`${f}: ${s}`); };
  for (const f of fs.readdirSync(path.join(ROOT, 'data/demand'))) {
    const j = json(`data/demand/${f}`);
    for (const s of [j.name, j.source, ...(j.notes || [])]) need(f, s);
    for (const r of Object.values(j.rules || {})) need(f, r?.note);
  }
  const reg = json('data/regs/tr-lisanssiz.json');
  need('tr-lisanssiz', reg.name);
  for (const f of fs.readdirSync(path.join(ROOT, 'data/regs/harmonic-limits'))) need(f, json(`data/regs/harmonic-limits/${f}`).name);
  for (const f of fs.readdirSync(path.join(ROOT, 'data/regs/earthing'))) { const j = json(`data/regs/earthing/${f}`); for (const k of ['ad', 'surum', 'kaynak_madde', 'aciklama']) need(f, j[k]); }
  for (const f of fs.readdirSync(path.join(ROOT, 'data/macros/generic'))) { const j = json(`data/macros/generic/${f}`); need(f, j.name); need(f, j.description); }
  for (const f of fs.readdirSync(path.join(ROOT, 'data/plc-addr'))) { const j = json(`data/plc-addr/${f}`); need(f, j.name); need(f, j.desc); }
  for (const x of json('data/io-typicals.json').typicals) need('io-typicals', x.label);
  for (const x of json('data/atex/ornek-maddeler.json').items) need('ornek-maddeler', x.name);
  assert.deepEqual(bad, []);
});

test('kullanıcı metni ve Türkçe arayüz: aynen döner', () => {
  const user = ['Salon prizi', 'Yazdığım talep kuralı', 'TP-1/1 Aydınlatma', '', null, undefined, 5];
  for (const s of user) assert.equal(tData(s), s);
  use('en');
  for (const s of user) assert.equal(tData(s), s);
  assert.equal(symText('KULLANICI_BLOK'), 'KULLANICI_BLOK');
  assert.equal(stateText('KULLANICI_BLOK', 'Topraklı'), 'Topraklı', 'kullanıcının dinamik bloğundaki durum adı çevrilmez');
  assert.equal(itemText('Özel kalemim'), 'Özel kalemim');
  assert.equal(unitText('koli'), 'koli');
  setLang('tr', { persist: false });
  for (const s of dataTexts().exact) assert.equal(tData(s), s);
  for (const r of generic) assert.equal(recordText(r), String(r.description || ''));
  for (const s of SYMBOLS) assert.equal(symText(s.name), s.label);
});

test('sembol, durum ve metraj kalemi gösterimi; saklanan ad değişmez', () => {
  const dyn = DYNAMIC_SYMBOLS[0], state = dyn.states[0][0];
  const stored = `${blockLabel(dyn.name)} — ${state}`;
  assert.equal(countText({ name: dyn.name, state }), stored);
  use('en');
  assert.equal(blockLabel(dyn.name) + ' — ' + state, stored, 'sayım anahtarı Türkçe kalır');
  assert.equal(countText({ name: dyn.name, state }), `${blockText(dyn.name)} — ${stateText(dyn.name, state)}`);
  assert.ok(!looksTurkish(countText({ name: dyn.name, state })));
  assert.equal(itemText(stored), countText({ name: dyn.name, state }));
  assert.equal(unitText('adet'), 'pcs');
  assert.equal(unitText('m²'), 'm²');
  for (const s of [...SYMBOLS, ...DYNAMIC_SYMBOLS]) assert.ok(!looksTurkish(symText(s.name)), s.name);
});

test('şablon: özgül olan kazanır, ondalık ayırıcı dile uyar', () => {
  use('en');
  assert.match(itemText('Kaçak akım rölesi (KAK) 30 mA A tipi 4P (pano girişi)'), /board incomer/);
  assert.ok(!/board incomer/.test(itemText('Kaçak akım rölesi (KAK) 30 mA A tipi 2P')));
  const s = 'Jenerik sıra klemensi 2,5 mm² (genişlik 5,2 mm, tipik)';
  assert.match(tData(s), /2\.5 mm² \(width 5\.2 mm/);
  use('de');
  assert.match(tData(s), /2,5 mm² \(Breite 5,2 mm/);
});

test('arama Türkçe kaynakta da gösterilen metinde de bulur', () => {
  use('en');
  const ids = (text) => searchCatalog(generic, { text }).map((x) => x.rec.id).sort();
  const tr = ids('kontaktör'), en = ids('contactor');
  assert.ok(tr.length > 0);
  for (const id of tr) assert.ok(en.includes(id), id);
  assert.ok(matchesShown('priz', 'Priz', 'Socket-outlet') && matchesShown('socket', 'Priz', 'Socket-outlet'));
  assert.ok(matchesShown('IŞIK', 'ışık') && matchesShown('', 'x') && !matchesShown('motor', 'Priz', 'Socket-outlet'));
});

test('katalog: içe aktarılan kaydın açıklaması çevrilmez, kayıt değişmez', () => {
  use('en');
  const r = structuredClone(generic.find((x) => x.kind === 'MCB')), before = JSON.stringify(r);
  assert.notEqual(recordText(r), r.description);
  recordSummary(r);
  assert.equal(JSON.stringify(r), before);
  assert.equal(recordText({ ...r, source: { ...r.source, type: 'import' } }), r.description);
});

test('gösterim yerleri ham veri metni basmaz', () => {
  assert.doesNotMatch(src('src/ext/boqcost.js'), /COST_NOTES\.map\(\(n\) => h\('p', \{ class: 'note' \}, n\)\)/);
  assert.doesNotMatch(src('src/ext/progress.js'), /PROGRESS_NOTES[^\n]*\{ class: 'note' \}, n\)/);
  assert.doesNotMatch(src('src/ext/demand.js'), /'• ' \+ n\)/);
  for (const f of ['src/ext/atex.js', 'src/ext/plc.js', 'src/ext/earthlp.js', 'src/ext/ifcout.js']) assert.doesNotMatch(src(f), /\{\}, 'Ad'\)|L\('Ad'\)/, f);
});
