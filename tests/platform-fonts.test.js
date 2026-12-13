// Çoklu platform (arayüz): yazı tipi yığınları (macOS/Linux yedekleri, Türkçe glif kapsamı), tuval yazı tipi genişletme
// ve kaynak kodda platforma bağlı kalıpların merkezileştirildiğine dair durağan denetimler.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { UI_FONT, MONO_FONT, CAD_SANS, withFallbacks } from '../src/fontstack.js';
import { DEFAULT_FONT, fontFor } from '../src/textltype.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const fams = (stack) => stack.split(',').map((f) => f.trim().replace(/^['"]|['"]$/g, ''));
function jsFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...jsFiles(p)); else if (/\.js$/.test(e.name)) out.push(p);
  }
  return out;
}

test('arayüz yığını: Windows (Segoe UI önce), macOS ve Linux yedekleri; genel aile sonda', () => {
  const f = fams(UI_FONT);
  assert.equal(f[0], 'Segoe UI'); // Windows görünümü değişmez
  for (const x of ['system-ui', '-apple-system', 'BlinkMacSystemFont', 'SF Pro Text', 'Helvetica Neue', 'Ubuntu', 'Cantarell', 'Noto Sans', 'DejaVu Sans', 'Liberation Sans']) assert.ok(f.includes(x), x);
  assert.equal(f.at(-1), 'sans-serif');
});

test('eş aralıklı yığın: SF Mono, Menlo, Consolas, DejaVu Sans Mono, Liberation Mono', () => {
  const f = fams(MONO_FONT);
  for (const x of ['ui-monospace', 'SF Mono', 'Menlo', 'Consolas', 'DejaVu Sans Mono', 'Liberation Mono']) assert.ok(f.includes(x), x);
  assert.ok(f.indexOf('SF Mono') < f.indexOf('Consolas')); // Windows'ta SF Mono/Menlo yok → Consolas (eskisi gibi)
  assert.equal(f.at(-1), 'monospace');
});

test('style.css: değişkenler fontstack.js ile aynı; gövde ve eş aralıklı metin değişkeni kullanır', () => {
  const css = read('src/style.css');
  assert.ok(css.includes(`--font-ui: ${UI_FONT};`));
  assert.ok(css.includes(`--font-mono: ${MONO_FONT};`));
  assert.match(css, /body \{[^}]*font: 13px\/1\.4 var\(--font-ui\)/);
  assert.ok(!/ui-monospace, Consolas, monospace/.test(css), 'eski Windows-yalnız yığın kalmamalı');
});

test('CAD yazısı: Arial yoksa (Linux) metrik eşi Liberation Sans / Arimo; Türkçe kapsamlı son yedekler', () => {
  const f = fams(CAD_SANS);
  assert.equal(f[0], 'Arial');
  assert.deepEqual(f.slice(1, 3), ['Liberation Sans', 'Arimo']);
  assert.ok(f.includes('Helvetica') && f.includes('DejaVu Sans'));
});

test('withFallbacks: belge yığını korunur, metrik eşler ve genel aileden önce son yedekler eklenir', () => {
  const d = fams(withFallbacks(DEFAULT_FONT));
  assert.deepEqual(d.slice(0, 4), ['Arial', 'Liberation Sans', 'Arimo', 'Helvetica']);
  assert.ok(d.indexOf('Segoe UI') > 0 && d.includes('DejaVu Sans'));
  assert.equal(d.at(-1), 'sans-serif');
  assert.equal(new Set(d.map((x) => x.toLowerCase())).size, d.length, 'yineleme yok');

  const serif = fams(withFallbacks(fontFor('times.ttf').family));
  assert.deepEqual(serif.slice(0, 3), ['Times New Roman', 'Liberation Serif', 'Tinos']);
  assert.equal(serif.at(-1), 'serif');
  const mono = fams(withFallbacks(fontFor('monotxt.shx').family));
  assert.ok(mono.includes('Liberation Mono') && mono.at(-1) === 'monospace');
  assert.ok(fams(withFallbacks(fontFor('calibri.ttf').family)).includes('Carlito'));
  // bilinmeyen TrueType: dosya adı ailesi önce, sonra varsayılan yedekler
  const unk = fams(withFallbacks(fontFor('isocpeur.ttf').family));
  assert.equal(unk[0].toLowerCase(), fontFor('isocpeur.ttf').family.split(',')[0].replace(/"/g, '').toLowerCase());
  assert.equal(fams(withFallbacks('')).at(-1), 'sans-serif');
  assert.equal(fams(withFallbacks("'3of9 Barcode'"))[0], '3of9 Barcode');
  assert.ok(withFallbacks("'3of9 Barcode'").startsWith("'3of9 Barcode'"), 'rakamla başlayan aile tırnaklı');
  assert.equal(withFallbacks(DEFAULT_FONT), withFallbacks(DEFAULT_FONT)); // önbellek
});

test('tuval yazı tipi dizesi geçerli: tek tırnaklı aileler, ctx.font sözdizimi', () => {
  const s = `12px ${withFallbacks(DEFAULT_FONT)}`;
  assert.match(s, /^12px [A-Za-z'][^"]*sans-serif$/);
  assert.ok(!s.includes('"'));
});

test('kaynak: tuvalde yalın "Arial" yazı tipi kalmadı (Linux\'ta Arial yok)', () => {
  const bad = [];
  for (const f of jsFiles(SRC)) {
    const t = fs.readFileSync(f, 'utf8');
    for (const m of t.matchAll(/\.font\s*=\s*[`'"][^`'"\n]*\bArial\b[^`'"\n]*[`'"]/g)) bad.push(`${path.relative(ROOT, f)}: ${m[0]}`);
  }
  assert.deepEqual(bad, []);
});

test('kaynak: platform algılama yalnız src/platform.js içinde', () => {
  const bad = [];
  for (const f of jsFiles(SRC)) {
    if (path.basename(f) === 'platform.js' && path.dirname(f) === SRC) continue;
    const t = fs.readFileSync(f, 'utf8');
    if (/navigator\.(platform|userAgentData)|process\.platform/.test(t)) bad.push(path.relative(ROOT, f));
  }
  assert.deepEqual(bad, []);
});

test('kaynak: uygulama kısayolları "e.ctrlKey || e.metaKey" yerine isMod / isModClick kullanır', () => {
  const allowed = new Set(['src/palettes.js']); // kısayol kaydı: ⌘ kalıcı olarak "Ctrl" adıyla saklanır (bilinçli)
  const bad = [];
  for (const f of jsFiles(SRC)) {
    const rel = path.relative(ROOT, f).replace(/\\/g, '/');
    if (allowed.has(rel)) continue;
    const t = fs.readFileSync(f, 'utf8');
    if (/\be\.ctrlKey\s*\|\|\s*e\.metaKey\b/.test(t)) bad.push(rel);
  }
  assert.deepEqual(bad, []);
});

test('withFallbacks: CSS anahtar sözcüğü adlı aileler (initial, default…) tırnaklı kalır; genel aileler tırnaksız', () => {
  for (const kw of ['Initial', 'inherit', 'unset', 'revert', 'Default', 'revert-layer']) {
    const out = withFallbacks(`"${kw}", Arial`);
    assert.ok(out.startsWith(`'${kw}', 'Arial'`), out);
  }
  const d = withFallbacks(fontFor('default.ttf').family);
  assert.ok(/^'default'/i.test(d), d);
  // her aile ya tırnaklı ya da bilinen genel aile (ctx.font sözdizimi)
  for (const f of withFallbacks('"Segoe UI", system-ui, Arial, Sans-Serif').split(', ')) {
    assert.ok(/^'[^'"]+'$/.test(f) || ['system-ui', '-apple-system', 'sans-serif'].includes(f), f);
  }
  assert.ok(withFallbacks('Arial, Sans-Serif').endsWith(', sans-serif'));
});
