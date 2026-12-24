// Metraj ve sayımda standart sembol adı belge dilindedir; içindekiler ek sayfaya taşınca kitap sayfa numaraları doğru kalır
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { setLang, setOutLang, addCatalog, _resetI18n } from '../src/i18n.js';
import { CadDocument } from '../src/document.js';
import { projectBoq } from '../src/boq.js';
import { countBlocks, countCsv, tableData } from '../src/count.js';
import { parseVform, composeBook, SOURCES } from '../src/reports.js';

const load = (c) => { for (const f of readdirSync(new URL(`../src/locales/${c}/`, import.meta.url))) if (f.endsWith('.json') && !f.startsWith('_')) addCatalog(c, JSON.parse(readFileSync(new URL(`../src/locales/${c}/${f}`, import.meta.url), 'utf8'))); };
const ins = (name, x) => ({ type: 'INSERT', layer: '0', name, insertionPoint: { x, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0 });

test('standart sembol adı her arayüz / belge dili çiftinde belge dilinde; kullanıcının blok adı çevrilmez', () => {
  _resetI18n(); for (const c of ['en', 'de']) load(c);
  const doc = new CadDocument();
  for (const n of ['VC_PRIZ_TOPRAKLI', 'Kablo']) doc.blocks.set(n, { name: n, basePoint: { x: 0, y: 0 }, entities: [] });
  doc.addEntities('x', [ins('VC_PRIZ_TOPRAKLI', 1), ins('Kablo', 2)]);
  const want = { tr: 'Topraklı priz', en: 'Earthed socket-outlet', de: 'Schutzkontaktsteckdose' };
  try {
    for (const ui of ['tr', 'en', 'de']) for (const out of ['tr', 'en', 'de']) {
      setLang(ui, { persist: false }); setOutLang(out);
      assert.deepEqual(projectBoq([], doc).rows.map((r) => r.item).sort(), [want[out], 'Kablo'].sort(), `metraj ${ui} → ${out}`);
      const csv = countCsv(countBlocks(doc, {}));
      assert.ok(csv.replaceAll('","', '";"').includes(`"VC_PRIZ_TOPRAKLI";"${want[out]}"`) && /"Kablo"[;,]"Kablo"/.test(csv), `sayım ${ui} → ${out}\n${csv}`);
    }
  } finally { _resetI18n(); }
});

test('dinamik sembolün adı ve durumu sayım CSV ve tablosunda belge dilinde; çevirisi eksikse ad yine çevrilir', () => {
  _resetI18n(); for (const c of ['en', 'de']) load(c);
  const doc = new CadDocument();
  for (const n of ['VC_DIN_KORUMA', 'VC_DIN_PRIZ', 'Kablo']) doc.blocks.set(n, { name: n, basePoint: { x: 0, y: 0 }, entities: [] });
  doc.addEntities('x', [{ ...ins('VC_DIN_KORUMA', 1), _state: 'Sigorta' }, { ...ins('VC_DIN_PRIZ', 2), _state: 'Topraklı' }, { ...ins('Kablo', 3), _state: 'Sigorta' }]);
  const res = countBlocks(doc, {}), at = (n) => res.rows.findIndex((r) => r.name === n);
  try {
    for (const ui of ['tr', 'en']) {
      setLang(ui, { persist: false }); setOutLang('en');
      const lines = countCsv(res).split('\r\n').slice(1).map((l) => l.replaceAll('"', '').split(/[;,]/));
      assert.deepEqual(lines[at('VC_DIN_KORUMA')].slice(0, 3), ['VC_DIN_KORUMA', 'Protective device', 'fuse']);
      assert.deepEqual(lines[at('Kablo')].slice(0, 3), ['Kablo', 'Kablo', 'Sigorta'], 'kullanıcının bloğu');
      assert.equal(tableData(res)[at('VC_DIN_PRIZ')][1], 'Socket-outlet — earthed');
    }
    setOutLang('tr'); assert.deepEqual(tableData(res).map((r) => r[1]).sort(), res.rows.map((r) => r.label).sort());
    setOutLang('de'); assert.doesNotMatch(tableData(res)[at('VC_DIN_PRIZ')][1], /^Priz/);
  } finally { _resetI18n(); }
});

const form = (id, columns = null) => {
  const f = JSON.parse(readFileSync(new URL(`../forms/${id}.vform`, import.meta.url), 'utf8'));
  return parseVform(JSON.stringify(columns ? { ...f, columns } : f), { sources: SOURCES }).form;
};
const drawings = (n, pageNo, sheet = (i) => `P${i}`) => Array.from({ length: n }, (_, i) => ({ sheet: sheet(i), title: `Pafta ${i}`, pageNo: pageNo(i) }));
function checkBook(book) {
  let at = 0;
  for (const p of book.parts) { assert.equal(p.start, at, p.title); assert.equal(p.count, p.rep ? p.rep.pageCount : 1); at += p.count; }
  assert.equal(book.pageCount, at);
  const rest = book.parts.slice(1);
  assert.deepEqual(book.parts[0].rep.rows.map((r) => [r.page, r._bookPage]), rest.map((p) => [p.start + 1, p.start]));
  for (const p of rest) if (p.sheet) assert.equal(book.sheetPage.get(p.sheet), p.start);
}

test('içindekiler: uzun sayfa tanımı satırı sarınca sayfa numaraları yeni sayfa sayısına göredir', () => {
  const book = composeBook([], {}, { tocForm: form('icindekiler'), drawings: drawings(30, (i) => `ANA DAĞITIM PANOSU BESLEME ${i}`) });
  assert.ok(book.parts[0].count > 1); checkBook(book);
});

test('içindekiler: pafta adı sütunu ve basamak artışı da sayfa sayısına girer', () => {
  const cols = (field, w) => [{ field: 'title', header: 'Başlık', w: 100 }, { field, header: 'S', w }];
  checkBook(composeBook([], {}, { tocForm: form('icindekiler', cols('sheet', 15)), drawings: drawings(30, () => '', (i) => `KUVVETLİ AKIM TESİSATI PLANI ${i}`) }));
  for (let n = 1; n < 140; n += 6) checkBook(composeBook([], {}, { tocForm: form('icindekiler', cols('page', 4)), drawings: drawings(n, () => '') }));
});
