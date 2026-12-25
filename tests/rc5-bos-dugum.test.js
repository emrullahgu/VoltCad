// rc5 denemesi: DOSYARAPORU "nullnullnull" yazıyordu. DOM'un append / replaceChildren işlevi null'ı "null" yazısı olarak ekler
// (h() ise atlar); koşullu öğe doğrudan DOM çağrısına null ile verilmez, boş dizgi verilir.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAst } from 'vite';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const DOM = new Set(['append', 'prepend', 'replaceChildren', 'before', 'after', 'replaceWith']);
const nully = (n) => !!n && ((n.type === 'Literal' && n.value === null && !n.regex) || (n.type === 'Identifier' && n.name === 'undefined')
  || (n.type === 'ConditionalExpression' && (nully(n.consequent) || nully(n.alternate))) || (n.type === 'LogicalExpression' && (n.operator === '&&' || nully(n.right)))
  || (n.type === 'SpreadElement' && (n.argument.type === 'ArrayExpression' ? n.argument.elements.some(nully) : mapNull(n.argument))));
/** ...liste.map((x) => (koşul ? öğe : null)) */
const mapNull = (c) => c.type === 'CallExpression' && c.callee.property?.name === 'map' && c.arguments[0]?.type === 'ArrowFunctionExpression' && nully(c.arguments[0].body);
export function nullAppends(src) {
  const out = [];
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && DOM.has(n.callee.property.name)) for (const a of n.arguments) if (nully(a)) out.push(`${src.slice(0, a.start).split('\n').length}: ${src.slice(a.start, a.start + 60)}`);
    for (const k in n) walk(n[k]);
  };
  walk(parseAst(src));
  return out;
}

test('DOM ekleme çağrılarına null verilmez', () => {
  assert.equal(nullAppends("f.append(a, b ? h('p') : null, ...[c ? d : null], ...e.map((x) => (x ? h(x) : null)), g && h('i'));").length, 4);
  assert.deepEqual(nullAppends("f.append(a, b ? h('p') : '', h('p', {}, c ? d : null), ...[c ? d : null].filter(Boolean));"), []);
  const bad = [];
  const dir = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) dir(p); else if (/\.m?js$/.test(e.name)) for (const x of nullAppends(fs.readFileSync(p, 'utf8'))) bad.push(`${path.relative(SRC, p).replaceAll('\\', '/')}:${x}`); } };
  dir(SRC);
  assert.deepEqual(bad, []);
});
