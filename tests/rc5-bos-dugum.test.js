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
/** İşlevin (ok ya da function) kendi return'lerinden biri boş mu; iç işlevlerin return'leri sayılmaz */
const fnNull = (f, env) => {
  if (f.async || f.generator) return false;
  if (f.body.type !== 'BlockStatement') return nully(f.body, env);
  let hit = false;
  const walk = (n) => {
    if (hit || !n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (n !== f.body && /Function/.test(n.type || '')) return;
    if (n.type === 'ReturnStatement') { if (!n.argument || nully(n.argument, env)) hit = true; return; }
    for (const k in n) walk(n[k]);
  };
  walk(f.body);
  return hit;
};
const isFn = (n) => !!n && (n.type === 'ArrowFunctionExpression' || n.type === 'FunctionExpression' || n.type === 'FunctionDeclaration');
/** env: ad → {fn} (yerel işlev) ya da {nul: true} (varsayılanı null olan parametre) */
const nully = (n, env = new Map()) => !!n && ((n.type === 'Literal' && n.value === null && !n.regex) || (n.type === 'Identifier' && (n.name === 'undefined' || !!env.get(n.name)?.nul))
  || (n.type === 'ConditionalExpression' && (nully(n.consequent, env) || nully(n.alternate, env))) || (n.type === 'LogicalExpression' && (n.operator === '&&' || nully(n.right, env)))
  // kutu?.dugum: kutu yoksa undefined, pencerede "undefined" yazar (rc.9 PARSELOKU)
  || (n.type === 'ChainExpression' && n.expression.type === 'MemberExpression')
  || (n.type === 'SpreadElement' && (n.argument.type === 'ArrayExpression' ? n.argument.elements.some((x) => nully(x, env)) : mapNull(n.argument, env)))
  // (() => { …; return koşul ? öğe : null; })() ve null dönebilen yerel işlevin çağrısı
  || (n.type === 'CallExpression' && (isFn(n.callee) ? fnNull(n.callee, env) : n.callee.type === 'Identifier' && isFn(env.get(n.callee.name)?.fn) && calledNull(env.get(n.callee.name), env))));
/** Özyinelemeli işlev sonsuz döngüye girmesin: sonuç bir kez hesaplanır */
const calledNull = (r, env) => { if (r.res === undefined) { r.res = false; r.res = fnNull(r.fn, r.env || env); } return r.res; };
/** ...liste.map((x) => (koşul ? öğe : null)) */
const mapNull = (c, env) => c.type === 'CallExpression' && c.callee.property?.name === 'map' && isFn(c.arguments[0]) && fnNull(c.arguments[0], scope(c.arguments[0], env));
const names = (p, out = []) => {
  if (!p) return out;
  if (p.type === 'Identifier') out.push([p.name, null]);
  else if (p.type === 'AssignmentPattern') { if (p.left.type === 'Identifier') out.push([p.left.name, p.right]); else names(p.left, out); } else if (p.type === 'ObjectPattern') p.properties.forEach((q) => names(q.value || q.argument, out));
  else if (p.type === 'ArrayPattern') p.elements.forEach((q) => names(q, out)); else if (p.type === 'RestElement') names(p.argument, out);
  return out;
};
const isNull = (n) => n?.type === 'Literal' && n.value === null && !n.regex;
/** Blok / modül düzeyindeki işlevler; const f = () => … ve function f() {} */
const declare = (body, env) => {
  const out = new Map(env);
  for (const s0 of body) {
    const s = s0.type?.startsWith('Export') ? s0.declaration : s0;
    if (s?.type === 'FunctionDeclaration' && s.id) out.set(s.id.name, { fn: s });
    if (s?.type === 'VariableDeclaration') for (const d of s.declarations) for (const [k] of names(d.id)) out.set(k, s.kind === 'const' && d.id.type === 'Identifier' && isFn(d.init) ? { fn: d.init } : {});
  }
  for (const r of out.values()) if (r.fn && !r.env) r.env = out;
  return out;
};
const scope = (f, env) => { const o = new Map(env); for (const p of f.params) for (const [k, d] of names(p)) o.set(k, isNull(d) ? { nul: true } : {}); return o; };
export function nullAppends(src) {
  const out = [];
  const walk = (n, env) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach((x) => walk(x, env)); return; }
    let e = env;
    if (isFn(n)) e = scope(n, e);
    if (n.type === 'Program' || n.type === 'BlockStatement') e = declare(n.body, e);
    if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && DOM.has(n.callee.property.name)) for (const a of n.arguments) if (nully(a, e)) out.push(`${src.slice(0, a.start).split('\n').length}: ${src.slice(a.start, a.start + 60)}`);
    for (const k in n) walk(n[k], e);
  };
  walk(parseAst(src), new Map());
  return out;
}

test('DOM ekleme çağrılarına null verilmez', () => {
  assert.equal(nullAppends("f.append(a, b ? h('p') : null, ...[c ? d : null], ...e.map((x) => (x ? h(x) : null)), g && h('i'));").length, 4);
  assert.deepEqual(nullAppends("f.append(a, b ? h('p') : '', h('p', {}, c ? d : null), ...[c ? d : null].filter(Boolean));"), []);
  // YK: append içinde null dönen işlev; ODA: varsayılanı null olan parametre
  assert.equal(nullAppends("f.append((() => { const r = g(); return r ? h('p') : null; })());").length, 1);
  assert.equal(nullAppends("function dlg({ extra = null }) { f.append(extra); }").length, 1);
  assert.equal(nullAppends("const row = (x) => { if (!x) return null; return h('p'); }; f.append(row(1), h('div', {}, row(2)));").length, 1);
  assert.deepEqual(nullAppends("const row = (x) => x.map((y) => { if (!y) return null; return y; }); function d({ extra = null, z = '' }) { f.append(row(1), extra || '', z); } f.append((() => h('p'))());"), []);
  assert.equal(nullAppends("f.replaceChildren(a?.node); f.append(b?.c.d, a?.node || '', h('p', {}, a?.node));").length, 2);
  const bad = [];
  const dir = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) dir(p); else if (/\.m?js$/.test(e.name)) for (const x of nullAppends(fs.readFileSync(p, 'utf8'))) bad.push(`${path.relative(SRC, p).replaceAll('\\', '/')}:${x}`); } };
  dir(SRC);
  assert.deepEqual(bad, []);
});
