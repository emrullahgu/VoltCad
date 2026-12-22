// agent-docs-help: yerel yardım dizini (tools/build-help-index.mjs) ve `search_help` ajan aracı (src/agent/tools/help.js).
// Kabul (Dalga 4 planı §3): "armatür yerleştir" ve "kablo kesiti" sorguları doğru belgeyi ilk 3 sonuçta döndürür;
// dizin üretimi belirlenimcidir. Ağ yok.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpDir } from './_env.js';
import {
  foldText, stem, tokenize, encodePostings, decodePostings, checkHelpIndex, createHelpSearcher, createSearchHelpTool,
  formatHelpResults, SEARCH_HELP_SCHEMA, HELP_INDEX_FORMAT, HELP_INDEX_VERSION, MAX_LIMIT, MAX_PER_FILE, NO_RESULT_NOTE,
} from '../src/agent/tools/help.js';
import { buildHelpIndex, serializeHelpIndex, splitSections, tableRows, mdToText, slug, scanCommands, OUT_REL, EXCLUDED_DOCS } from '../tools/build-help-index.mjs';
import { createToolRegistry } from '../src/agent/registry.js';
import { validate } from '../src/agent/schema.js';
import { executeToolCall } from '../src/agent/loop.js';
import { CadDocument } from '../src/document.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUILDER = path.join(ROOT, 'tools', 'build-help-index.mjs');
const liveIdx = buildHelpIndex({ root: ROOT });
const liveText = serializeHelpIndex(liveIdx);
const committedText = fs.readFileSync(path.join(ROOT, OUT_REL), 'utf8').replace(/\r\n/g, '\n');
const committedIdx = JSON.parse(committedText);

const top = (searcher, q, n = 3) => searcher.search(q).slice(0, n).map((r) => r.file);

// ------------------------------------------------------------------ sözcük işleme

test('foldText: Türkçe küçük harf + ASCII katlama', () => {
  assert.equal(foldText('ARMATÜR'), 'armatur');
  assert.equal(foldText('İŞLETME Iİ'), 'isletme ii');
  assert.equal(foldText('Çığ Öğüş'), 'cig ogus');
  assert.equal(foldText('Café'), 'cafe');
  assert.equal(foldText(null), '');
});

test('tokenize: durak sözcükleri atılır, ilk 5 harf kök, sayı kesilmez', () => {
  assert.deepEqual(tokenize('Kablo kesiti ve kesitleri için'), ['kablo', 'kesit', 'kesit']);
  assert.deepEqual(tokenize('armatür yerleştir'), tokenize('ARMATUR YERLESTIR'));
  assert.deepEqual(tokenize('armatür yerleştir'), ['armat', 'yerle']);
  assert.deepEqual(tokenize('IEC 60364-5-52 a'), ['iec', '60364', '52']);
  assert.equal(stem('123456789'), '123456789');
  assert.deepEqual(tokenize(''), []);
});

// ------------------------------------------------------------------ sözcük listesi kodlaması

test('encodePostings / decodePostings: gidiş-dönüş ve bozuk girdi', () => {
  const list = [[0, 1], [3, 1], [10, 4], [400, 37]];
  const s = encodePostings(list);
  assert.equal(s, '0 3 7.4 ' + (390).toString(36) + '.' + (37).toString(36));
  assert.deepEqual(decodePostings(s), list.flat());
  assert.deepEqual(decodePostings('5'), [5, 1]);
  for (const bad of ['', '1 0', '1..2', 'A', '1.0', '1 -2', '1.2.3', null, 3]) assert.equal(decodePostings(bad), null, String(bad));
  assert.throws(() => encodePostings([[3, 1], [3, 1]]));
  assert.throws(() => encodePostings([[3, 0]]));
});

// ------------------------------------------------------------------ dizin üretimi (Markdown ayrıştırma)

test('splitSections / tableRows / mdToText / slug', () => {
  const md = '# Başlık\n\nGiriş metni.\n\n## Komutlar\n\n| Komut | İş |\n|---|---|\n| `ARMYERLES` | Armatür **yerleşimi** |\n\n```js\nkod_dizine_girmez()\n```\n\n### Alt bölüm\n\nAlt [bağlantı](x.md) metni.\n';
  const { title, sections } = splitSections(md);
  assert.equal(title, 'Başlık');
  assert.deepEqual(sections.map((s) => s.path), ['', 'Komutlar', 'Komutlar › Alt bölüm']);
  assert.ok(!sections.some((s) => s.body.includes('kod_dizine_girmez')));
  const rows = tableRows(sections[1].body);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].cells, ['`ARMYERLES`', 'Armatür **yerleşimi**']);
  assert.equal(mdToText('Alt [bağlantı](x.md) **kalın** `kod`'), 'Alt bağlantı kalın kod');
  assert.equal(slug('Komutlar ve kullanım'), 'komutlar-ve-kullanım');
});

test('scanCommands: src/ext kayıtları + çekirdek komut tablosu + app.lispCommand', () => {
  const cmds = scanCommands(ROOT);
  assert.ok(cmds.size > 100);
  assert.equal(cmds.get('YARDIMARA'), 'agent-help');
  assert.equal(cmds.get('HELPSEARCH'), 'agent-help');
  // çekirdek (src/editor.js COMMANDS)
  for (const n of ['LINE', 'TRIM', 'COPY', 'KIRP', 'OFFSET', '3DORBIT']) assert.ok(cmds.has(n), n);
  // 3 harften kısa takma adlar alınmaz (PE iletkeni, TR … düz metinde geçer); ESC komut değil
  for (const n of ['L', 'TR', 'CO', 'PE', 'ESC']) assert.ok(!cmds.has(n), n);
  // src/main.js app.lispCommand
  for (const n of ['APPLOAD', 'PDFIMPORT']) assert.equal(cmds.get(n), 'main', n);
  // Ü4.6: PUBLISH artık src/ext/publish.js diyaloğu (eklenti takma adı app.lispCommand'dan önce çözülür)
  assert.equal(cmds.get('PUBLISH'), 'publish');
  assert.equal(cmds.get('YAYINLA'), 'publish');
});

function writeFixture(dir, { order = 'ab' } = {}) {
  fs.mkdirSync(path.join(dir, 'docs', 'features'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src', 'ext'), { recursive: true });
  const files = {
    'docs/features/a.md': '# Armatür yerleşimi\n\nOtomatik armatür yerleştirme.\n\n## Komutlar\n\n`ARMYERLES` komutu.\n',
    'docs/features/b.md': '# Kablo boyutlandırma\n\nKablo kesiti seçimi (S, mm²).\n',
    'README.md': '# Fikstür\n\n## Özellikler\n\n| Özellik | Belge |\n|---|---|\n| Armatür | [a](docs/features/a.md) |\n| Pano cetveli | — |\n| Yardım | [y](docs/features/agent-docs-help.md) |\n',
    'docs/features/agent-docs-help.md': '# Yardım\n\nKabul: "kablo kesiti" → b.md; "armatür yerleştir" → a.md.\n',
    'src/ext/x.js': "registerCommand(['ARMYERLES', 'LUMLAYOUT'], 'x');\n",
  };
  const keys = Object.keys(files);
  if (order === 'ba') keys.reverse(); // yazma sırası (dizin girdisi sırası) sonucu değiştirmemeli
  for (const k of keys) fs.writeFileSync(path.join(dir, k), files[k]);
}

test('belirlenimci üretim: aynı girdi → aynı bayt (dosya yazım sırasından bağımsız)', () => {
  const a = tmpDir('vc-help-a-'), b = tmpDir('vc-help-b-');
  writeFixture(a, { order: 'ab' });
  writeFixture(b, { order: 'ba' });
  const ta = serializeHelpIndex(buildHelpIndex({ root: a }));
  assert.equal(serializeHelpIndex(buildHelpIndex({ root: a })), ta);
  assert.equal(serializeHelpIndex(buildHelpIndex({ root: b })), ta);
  // depo üzerinde de iki kez üretim aynı
  assert.equal(serializeHelpIndex(buildHelpIndex({ root: ROOT })), liveText);
  // tarih/saat ya da mutlak yol yazılmaz
  assert.ok(!ta.includes(a.replace(/\\/g, '/')) && !ta.includes(a));
  assert.ok(!/20\d\d-\d\d-\d\dT/.test(ta));
});

test('fikstür dizini: README satırı belgenin giriş bölümüne eklenir, komutlar listelenir', () => {
  const dir = tmpDir('vc-help-f-');
  writeFixture(dir);
  const idx = buildHelpIndex({ root: dir });
  assert.deepEqual(checkHelpIndex(idx), []);
  // birimin kendi belgesi dizine girmez (kabul sorgularını aynen andığı için gürültü olur)
  assert.deepEqual(EXCLUDED_DOCS, ['docs/features/agent-docs-help.md']);
  assert.deepEqual(idx.sources, ['docs/features/a.md', 'docs/features/b.md', 'README.md']);
  const s = createHelpSearcher(idx);
  const r = s.search('armatür yerleştir');
  assert.equal(r[0].file, 'docs/features/a.md');
  assert.ok(s.search('ARMYERLES')[0].commands.includes('ARMYERLES'));
  assert.equal(s.search('kablo kesiti')[0].file, 'docs/features/b.md');
  // bağlantısız README satırı ayrı girdi olur; alıntı satırın konusunu (ilk hücre) da içerir
  const pano = s.search('pano cetveli')[0];
  assert.equal(pano.file, 'README.md');
  assert.match(pano.excerpt, /Pano cetveli/);
  assert.ok(!s.search('kablo kesiti armatür yerleştir', { limit: 10 }).some((x) => x.file.includes('agent-docs-help')));
});

test('başlık ağırlığı yalnız belgenin giriş girdisinde: başlığı sorguya uyan belgenin kısa bölümü öne geçmez', () => {
  const dir = tmpDir('vc-help-t-');
  fs.mkdirSync(path.join(dir, 'docs', 'features'), { recursive: true });
  const filler = 'Ayrıntılı açıklama metni bu bölümde yer alır ve konuyu adım adım anlatır. '.repeat(6);
  fs.writeFileSync(path.join(dir, 'docs', 'features', 'tava.md'),
    '# Kablo tavası ve gerilim düşümü\n\nTava birimi.\n\n## 3B görüntü\n\nTava parçası ağ olarak çizilir.\n\n## Kalıcılık\n\nEtiket saklanır.\n');
  fs.writeFileSync(path.join(dir, 'docs', 'features', 'yuk.md'),
    `# Yük akışı\n\nAğ hesabı.\n\n## Gerilim düşümü\n\nFazörsel gerilim düşümü her faz için ayrı hesaplanır. ${filler}\n`);
  const s = createHelpSearcher(buildHelpIndex({ root: dir }));
  const r = s.search('gerilim düşümü');
  const rank = (file, section) => r.findIndex((x) => x.file === file && x.section === section);
  assert.ok(rank('docs/features/yuk.md', 'Gerilim düşümü') >= 0);
  assert.ok(rank('docs/features/tava.md', '3B görüntü') < 0, JSON.stringify(r.map((x) => [x.file, x.section])));
  assert.ok(rank('docs/features/yuk.md', 'Gerilim düşümü') < Math.max(rank('docs/features/tava.md', ''), 99));
});

test('CLI: --root ile yazma ve --check (güncel 0, eski 1)', () => {
  const dir = tmpDir('vc-help-cli-');
  writeFixture(dir);
  const run = (...args) => spawnSync(process.execPath, [BUILDER, `--root=${dir}`, ...args], { encoding: 'utf8' });
  assert.equal(run('--check').status, 1, 'dizin yokken --check başarısız olmalı');
  const w = run();
  assert.equal(w.status, 0, w.stderr);
  const out = path.join(dir, OUT_REL);
  const first = fs.readFileSync(out, 'utf8');
  assert.equal(run('--check').status, 0);
  assert.equal(run().status, 0);
  assert.equal(fs.readFileSync(out, 'utf8'), first);
  fs.appendFileSync(path.join(dir, 'docs', 'features', 'b.md'), '\n## Yeni bölüm\n\nGerilim düşümü.\n');
  assert.equal(run('--check').status, 1);
});

// ------------------------------------------------------------------ kabul sorguları

for (const [name, idx] of [['depodan üretilen dizin', liveIdx], ['işlenmiş (commit) dizin', committedIdx]]) {
  test(`kabul (${name}): "armatür yerleştir" ve "kablo kesiti" doğru belgeyi ilk 3'te döndürür`, () => {
    assert.deepEqual(checkHelpIndex(idx), []);
    const s = createHelpSearcher(idx);
    for (const q of ['armatür yerleştir', 'ARMATUR YERLESTIR', 'armatür yerleşimi']) {
      assert.ok(top(s, q).includes('docs/features/lightauto.md'), `${q}: ${top(s, q)}`);
    }
    for (const q of ['kablo kesiti', 'KABLO KESITI', 'kablo kesit seçimi']) {
      assert.ok(top(s, q).includes('docs/features/dimension.md'), `${q}: ${top(s, q)}`);
    }
  });
}

test('işlenmiş dizin güncel (değilse: node tools/build-help-index.mjs)', () => {
  // Eski dizin yeni belgeleri bulamaz ve öyle dağıtılır; bu yüzden eskime atlama değil HATADIR. Belge ekleyen her
  // birleştirmeden sonra dizin yeniden üretilip işlenmelidir.
  assert.ok(committedText === liveText, `${OUT_REL} güncel değil: node tools/build-help-index.mjs çalıştırıp dosyayı işleyin`);
});

test('gerilim düşümü: konuyu anlatan loadflow bölümü ilk 3\'te; başlığı uyan belgenin kısa bölümleri (sweeptray 3B görüntü) önde değil', () => {
  const s = createHelpSearcher(liveIdx);
  const r = s.search('gerilim düşümü', { limit: MAX_LIMIT });
  const iLoad = r.findIndex((x) => x.file === 'docs/features/loadflow.md');
  assert.ok(iLoad >= 0 && iLoad < 3, JSON.stringify(r.slice(0, 5).map((x) => [x.file, x.section])));
  const iTray = r.findIndex((x) => x.file === 'docs/features/sweeptray.md' && /3B görüntü|Kalıcılık/.test(x.section));
  assert.ok(iTray < 0 || iTray > iLoad);
  // README tablosu satırlarının alıntısı boş kalmaz (konu hücresi alıntıdadır)
  for (const q of ['gerilim düşümü', 'kısa devre', 'PDF çıktı']) {
    for (const x of s.search(q, { limit: MAX_LIMIT })) assert.ok(/\p{L}{3}/u.test(x.excerpt), `${q}: ${x.title} → "${x.excerpt}"`);
  }
  // birimin kendi belgesi sonuçlarda yok
  for (const q of ['armatür yerleştir', 'kablo kesiti']) assert.ok(!s.search(q, { limit: MAX_LIMIT }).some((x) => x.file.includes('agent-docs-help')));
  // YARDIMARA, README satırından bulunur
  assert.ok(s.search('YARDIMARA').some((x) => x.commands.includes('YARDIMARA')));
});

test('arama: dosya başına en çok 2 sonuç, sınır, boş/bilinmeyen sorgu, belirlenimci sıra', () => {
  const s = createHelpSearcher(liveIdx);
  const r = s.search('armatür', { limit: MAX_LIMIT });
  assert.equal(r.length, MAX_LIMIT);
  const per = new Map();
  for (const x of r) per.set(x.file, (per.get(x.file) || 0) + 1);
  assert.ok([...per.values()].every((n) => n <= MAX_PER_FILE));
  for (let i = 1; i < r.length; i++) assert.ok(r[i - 1].score >= r[i].score);
  assert.deepEqual(s.search('armatür', { limit: MAX_LIMIT }), r);
  assert.equal(s.search('armatür', { limit: 999 }).length, MAX_LIMIT);
  assert.equal(s.search('armatür', { limit: 1 }).length, 1);
  assert.deepEqual(s.search(''), []);
  assert.deepEqual(s.search('ve ile için'), []);
  assert.deepEqual(s.search('qzxqzxqzx'), []);
  for (const x of r) {
    assert.equal(typeof x.excerpt, 'string');
    assert.ok(x.excerpt.length <= 242);
    assert.ok(Array.isArray(x.commands));
  }
});

test('checkHelpIndex: bozuk dizinleri reddeder', () => {
  assert.ok(checkHelpIndex(null).length);
  assert.ok(checkHelpIndex({ ...liveIdx, format: 'x' }).length);
  assert.ok(checkHelpIndex({ ...liveIdx, version: 2 }).length);
  assert.ok(checkHelpIndex({ ...liveIdx, docs: [{ f: 99999, len: 1 }] }).length);
  assert.ok(checkHelpIndex({ ...liveIdx, postings: { armat: '1 0' } }).length);
  assert.ok(checkHelpIndex({ ...liveIdx, postings: { armat: (liveIdx.docs.length + 5).toString(36) } }).length);
  assert.throws(() => createHelpSearcher({}));
  assert.equal(liveIdx.format, HELP_INDEX_FORMAT);
  assert.equal(liveIdx.version, HELP_INDEX_VERSION);
});

// ------------------------------------------------------------------ ajan aracı

test('search_help: kayıt, şema, çıktı biçimi, tembel ve tek seferlik yükleme', async () => {
  let loads = 0;
  const tool = createSearchHelpTool({ loadIndex: async () => { loads++; return { default: committedIdx }; } });
  const reg = createToolRegistry();
  reg.register(tool);
  const e = reg.get('search_help');
  assert.equal(e.kind, 'read');
  assert.equal(e.source, 'agent-docs-help');
  assert.equal(loads, 0, 'dizin kayıtta yüklenmemeli');
  assert.ok(validate(SEARCH_HELP_SCHEMA, { query: 'x' }).ok !== false);
  const out = await e.run({ query: 'kablo kesiti', limit: 3 });
  const out2 = await e.run({ query: 'armatür yerleştir' });
  assert.equal(loads, 1);
  assert.equal(out.count, out.results.length);
  assert.ok(out.results.length <= 3);
  assert.deepEqual(out.results.map((r) => r.rank), out.results.map((_, i) => i + 1));
  assert.ok(out.results.some((r) => r.file.startsWith('docs/features/dimension.md')));
  assert.ok(out2.results.slice(0, 3).some((r) => r.file.startsWith('docs/features/lightauto.md')));
  assert.ok(Buffer.byteLength(JSON.stringify(out2)) < e.maxResultBytes);
  const none = await e.run({ query: 'qzxqzxqzx' });
  assert.equal(none.count, 0);
  assert.equal(none.note, NO_RESULT_NOTE);
  assert.deepEqual(formatHelpResults('q', []).results, []);
});

test('search_help: yükleme hatası anlaşılır hata verir ve sonraki çağrıda yeniden denenir', async () => {
  let n = 0;
  const tool = createSearchHelpTool({ loadIndex: async () => { if (++n === 1) throw new Error('yok'); return committedIdx; } });
  await assert.rejects(() => tool.run({ query: 'kablo' }), /yok/);
  const ok = await tool.run({ query: 'kablo' });
  assert.ok(ok.count > 0);
  assert.equal(n, 2);
  assert.throws(() => createSearchHelpTool({}));
});

test('search_help: ajan döngüsünden çağrı (executeToolCall), şema dışı girdi reddedilir, ağ çağrısı yok', async () => {
  const realFetch = globalThis.fetch;
  let netCalls = 0;
  globalThis.fetch = async () => { netCalls++; throw new Error('ağ yasak'); };
  try {
    const reg = createToolRegistry();
    reg.register(createSearchHelpTool({ loadIndex: () => committedIdx }));
    const doc = new CadDocument();
    const env = { tools: reg, doc, turn: 1 };
    const good = await executeToolCall({ id: 't1', name: 'search_help', input: { query: 'armatür yerleştir' } }, env);
    assert.ok(!good.result.is_error, JSON.stringify(good.result));
    assert.match(JSON.stringify(good.result.content), /lightauto\.md/);
    const bad = await executeToolCall({ id: 't2', name: 'search_help', input: { query: '' } }, env);
    assert.equal(bad.result.is_error, true);
    const extra = await executeToolCall({ id: 't3', name: 'search_help', input: { query: 'kablo', bogus: 1 } }, env);
    assert.equal(extra.result.is_error, true);
    assert.equal(netCalls, 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});
