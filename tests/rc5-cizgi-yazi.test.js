// rc5 denemesi: yerleşik çizgi yazı tipinde Φ √ λ η Σ ve benzeri işaretler "?" çiziliyordu
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { builtinGlyph, builtinChars } from '../src/shx/builtin.js';

const g = (c) => builtinGlyph(c.codePointAt(0));
test('Yunan alfabesi, teknik işaretler, üst / alt rakamlar tanımlıdır', () => {
  const greek = 'ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩαβγδεζηθικλμνξοπρςστυφχψωάέήίόύώϊ';
  const tech = '√∞≈≠≡≤≥±×÷−·•∫∂∠⊥∥←→↑↓↔∅⌀°‰§©®½¼¾¹²³⁴⁰⁺⁻₀₁₂₃₉–—…′″‘’“”„«»¿¡ßæÆœŒłŁđĐ£¥€₺µΩ∑∏∆⏚';
  assert.deepEqual([...greek + tech].filter((c) => !g(c)?.paths.length), []);
});
test('çizgiler ızgaranın içindedir, ilerleme glifi örter, harfler birbirinden ayrıdır', () => {
  for (const c of builtinChars()) {
    const x = g(c); assert.ok(x, c); assert.ok(x.adv[0] > 0, c);
    for (const p of x.paths) for (let i = 0; i < p.length; i += 2) { assert.ok(Number.isFinite(p[i]) && p[i] >= -2 && p[i] <= x.adv[0] + 1.5, `${c} x=${p[i]} ilerleme=${x.adv[0]}`); assert.ok(p[i + 1] >= -4.6 && p[i + 1] <= 14, `${c} y=${p[i + 1]}`); }
  }
  const s = (c) => JSON.stringify(g(c).paths);
  for (const [a, b] of ['ΦO', 'λΛ', 'ηn', 'ΣE', 'σo', 'ρp', '√v', 'πn', '½¼', '¹²']) assert.notEqual(s(a), s(b), a + b);
  assert.equal(s('∑'), s('Σ')); assert.equal(s('μ'), s('µ'));
});
