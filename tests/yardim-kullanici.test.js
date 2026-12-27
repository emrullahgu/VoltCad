// F1, YARDIMARA ve yardımcı yalnız kullanıcı metnini gösterir: belgedeki kod yolu, test adı, kanca ve plan kodu dizine girmez;
// ayıklama sayfayı boşaltmaz. Kural: tools/build-help-index.mjs userText
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildHelpIndex, splitSections, userText, mdToText } from '../tools/build-help-index.mjs';

const ROOT = new URL('../', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, ROOT), 'utf8').replace(/\r\n/g, '\n');
const DOCS = fs.readdirSync(new URL('docs/features/', ROOT)).filter((f) => f.endsWith('.md') && f !== 'agent-docs-help.md');
const text = new Map(DOCS.map((f) => [f, read(`docs/features/${f}`)]));
const devPages = new Set(DOCS.filter((f) => !splitSections(userText(text.get(f))).sections.length).map((f) => f.slice(0, -3)));
const titleOf = (f) => (text.has(f) ? mdToText(userText(/^# .*$/m.exec(text.get(f))[0])).replace(/^# /, '') : '');

/** Kullanıcı metninde bulunamaz (three.js ve pdf.js ürün adıdır) */
const DEV = [
  /\b(?:src|tests|tools|electron|server)\/[\w.*{<-]/, /\bdocs\//, /(?<![\w./-])(?!three\.|pdf\.)[\w*./-]+\.(?:m?js|cjs|ts|test)\b/, /\b[\w-]+\.md\b/,
  /(?<![\w-])(?:Dalga \d|Ü\d+(?:\.\d+)?(?!\w)|K-[A-Z]?\d+|O-\d\b)/, /(?<![\d,.])2[a-f]-\d+/, /\(r\d\)/, /[Aa]raştırma belgesi|[Pp]lan[ıi]?n? §/,
  /\bregister[A-Z]\w+/, /\bnode (?:tools|--test)|\bnpm run\b/, /-fix\b/,
  /\b(?:docExt|extData|localStorage|sessionStorage)\b|\bproject\.ext\b/, /\b(?:compute|normalize)[A-Z]\w+/,
];
const devHits = (s) => DEV.map((r) => r.exec(s)?.[0]).filter(Boolean);

test('kullanıcı metninde kod yolu, test, kanca ve plan kodu yok', () => {
  const bad = [];
  for (const [f, md] of [...text, ['README.md', read('README.md')]]) {
    const { title, sections } = splitSections(userText(md, titleOf));
    if (!sections.length) continue;
    for (const s of [{ path: '', body: title }, ...sections]) for (const l of [s.path, ...s.body.split('\n')]) {
      if (devPages.has(/\]\(#([\w-]+)\)/.exec(l)?.[1])) continue; // README'nin geliştirici sayfasına giden satırı dizine girmez
      const h = devHits(mdToText(l)); if (h.length) bad.push(`${f} # ${s.path}: ${h.join(', ')} ← ${l.slice(0, 120)}`);
    }
  }
  assert.deepEqual(bad, []); // yeni kod notu: "## Geliştirici için" bölümüne ya da <!-- geliştirici --> … <!-- /geliştirici --> arasına
});

test('dizinde görünen başlık, bölüm ve alıntılar da temizdir; boş sonuç yoktur', () => {
  const idx = buildHelpIndex(), bad = [];
  for (const d of idx.docs) {
    const h = devHits([idx.files[d.f].title, d.section, d.excerpt].join('\n'));
    if (h.length) bad.push(`${idx.files[d.f].file} # ${d.section}: ${h.join(', ')}`);
    if (!/[\p{L}\p{N}]/u.test(d.excerpt)) bad.push(`${idx.files[d.f].file} # ${d.section}: boş alıntı`);
  }
  assert.deepEqual(bad, []);
  assert.ok(idx.docs.length > 1800, String(idx.docs.length)); // ayıklama kuralı fazlasını atarsa
});

test('sayfa boşalmaz: yalnız başlığın altında işaretli olan sayfa dizin dışıdır; işaretler eşlidir', () => {
  const inIdx = new Set(buildHelpIndex().sources), bad = [];
  for (const [f, md] of text) {
    const open = (md.match(/<!-- geliştirici -->/g) || []).length, close = (md.match(/<!-- \/geliştirici -->/g) || []).length;
    const whole = /^# [^\n]*\n\n<!-- geliştirici -->/.test(md) && !close;
    if (open !== close && !(open === close + 1)) bad.push(`${f}: ${open} açma, ${close} kapama`);
    const u = mdToText(splitSections(userText(md, titleOf)).sections.map((s) => s.body).join('\n'));
    if (whole ? u : u.length < 200) bad.push(`${f}: ${u.length} karakter`);
    if (whole === inIdx.has(`docs/features/${f}`)) bad.push(`${f}: dizin`);
  }
  assert.deepEqual(bad, []);
});

test('userText: kural örnekleri; sınır ve uyarı korunur', () => {
  const md = '# Kablo (Dalga 3, kablo)\n\nKod: `src/a.js`. Kesit seçer (`src/a.js` `sec`, Ü1.7). Sınır 5 kA (yalnız bakır; `src/b.js`).\n\n- `src/c.js`: modül\n- Uyarı: elle denetleyin.<!-- geliştirici --> `tests/x.test.js`<!-- /geliştirici -->\n\n| İş | Modül |\n|---|---|\n| Çizim | `src/d.js` |\n\n## Dosyalar\n\nGizli\n\n### Alt\n\nGizli\n\n## Sınırlar (Ü2)\n\nBkz. [b.md](b.md).\n';
  const u = userText(md, (f) => (f === 'b.md' ? 'Bara' : ''));
  assert.equal(mdToText(u), '# Kablo\nKesit seçer. Sınır 5 kA (yalnız bakır).\nUyarı: elle denetleyin.\n## Sınırlar\nBkz. "Bara".');
});

test('userText: iç ad görünmez, ayraçtaysa cümle kalır; bağıntı ve istem bloğu kalır, program kodu gider', () => {
  const T = '`';
  const u = (s) => mdToText(userText(`# A\n\n${s}\n`)).replace(/^# A\n?/, '');
  assert.equal(u(`Kanal sınırı (${T}fillMax${T}) %50. ${T}computePanel${T} sonucu kullanılır. Uyarı: elle ölçün.`), 'Kanal sınırı %50. Uyarı: elle ölçün.');
  assert.equal(u(`- ${T}project.ext.tcc${T}: kayıt\n- Sınır 5 kA (ör. ${T}acad.pgp${T}).`), 'Sınır 5 kA (ör. acad.pgp).');
  for (const s of ['aLign', 'seTtings', 'kWh', 'atan2(y; x)', 'monochrome.ctb', 'pano.dwl2', '_LINE', 'vlax-curve-getArea']) assert.equal(u(`Yazın: ${T}${s}${T}.`), `Yazın: ${s}.`);
  assert.equal(u(`${T}${T}${T}text\nIb = P / U\nYazdırılsın mı? [Evet/Hayır] <Hayır>:\n${T}${T}${T}`), 'Ib = P / U\nYazdırılsın mı? [Evet/Hayır] <Hayır>:');
  assert.equal(u(`Metin.\n\n${T}${T}${T}js\nimport x;\n${T}${T}${T}\n\n${T}${T}${T}\n{ v: 1, ad: 2 }\n${T}${T}${T}`), 'Metin.');
  assert.equal(u('[Bara](docs/features/busbar.md) ve [tablo](tablo.md).'), 'Bara ve tablo.');
});
