// Kaynak denetimi: çalışma anında patlayan ad hataları (derleme bunları yakalamaz).
//   1. tanımsız ad: içe aktarılmamış işlev (HATCH penceresi patternDesc yüzünden açılmıyordu)
//   2. gölgelenen çeviri işlevi: for (const t of …) { … t('…') } (DEVRE penceresi bu yüzden açılmıyordu)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAst } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const GLOBALS = new Set([...Object.getOwnPropertyNames(globalThis), ...`window document navigator localStorage sessionStorage indexedDB IDBKeyRange self location Image FileReader OffscreenCanvas createImageBitmap
  ResizeObserver MutationObserver IntersectionObserver requestAnimationFrame cancelAnimationFrame HTMLElement HTMLCanvasElement ImageData PointerEvent MouseEvent KeyboardEvent WheelEvent InputEvent DragEvent
  history caches clients importScripts postMessage devicePixelRatio matchMedia getComputedStyle innerWidth innerHeight DOMParser XMLSerializer Path2D FontFace CSS Node Element HTMLInputElement HTMLSelectElement
  HTMLTextAreaElement Worker visualViewport ClipboardItem addEventListener removeEventListener getSelection XMLHttpRequest DataTransfer SVGElement undefined`.split(/\s+/)]);
const I18N = new Set(['t', 'tn', 'tc', 'tOut']);

const names = (p, o = []) => {
  if (!p) return o;
  if (p.type === 'Identifier') o.push(p.name);
  else if (p.type === 'ObjectPattern') p.properties.forEach((x) => names(x.value || x.argument, o));
  else if (p.type === 'ArrayPattern') p.elements.forEach((x) => names(x, o));
  else if (p.type === 'AssignmentPattern') names(p.left, o);
  else if (p.type === 'RestElement') names(p.argument, o);
  return o;
};
const kids = (n, fn) => { for (const k in n) { const v = n[k]; if (Array.isArray(v)) { for (const x of v) if (typeof x?.type === 'string') fn(x, k); } else if (typeof v?.type === 'string') fn(v, k); } };
const isFn = (n) => /Function/.test(n.type);
const vars = (n, o) => { if (isFn(n)) return; if (n.type === 'VariableDeclaration' && n.kind === 'var') n.declarations.forEach((d) => names(d.id, o)); kids(n, (x) => vars(x, o)); };
const decl = (body, o) => {
  for (const s of body) {
    const b = /^Export(Named|Default)/.test(s.type) ? s.declaration || s : s;
    if (b.type === 'VariableDeclaration') b.declarations.forEach((d) => names(d.id, o));
    else if (/^(Function|Class)Declaration$/.test(b.type) && b.id) o.push(b.id.name);
    else if (b.type === 'ImportDeclaration') b.specifiers.forEach((x) => o.push(x.local.name));
  }
};

/** Ad görünürse döngü değişkeni mi (true / false), görünmüyorsa undefined */
const look = (S, x) => { for (; S; S = S.up) if (S.m.has(x)) return S.m.get(x); return undefined; };

/** Kaynak metindeki ad hataları → ['satır: açıklama'] */
export function nameErrors(src) {
  const out = new Set(), at = (n, m) => out.add(`${src.slice(0, n.start).split('\n').length}: ${m}`);
  const use = (n, S) => { if (look(S, n.name) === undefined && !GLOBALS.has(n.name)) at(n, `${n.name} tanımsız`); };
  const walk = (n, sc) => {
    if (n.type === 'Identifier') { use(n, sc); return; }
    if (['ImportDeclaration', 'ExportAllDeclaration', 'MetaProperty', 'BreakStatement', 'ContinueStatement'].includes(n.type)) return;
    if (n.type === 'ExportNamedDeclaration') { if (n.declaration) walk(n.declaration, sc); else if (!n.source) n.specifiers.forEach((x) => use(x.local, sc)); return; }
    const o = [], loop = [];
    if (isFn(n)) { n.params.forEach((p) => names(p, o)); if (n.type === 'FunctionExpression' && n.id) o.push(n.id.name); vars(n.body, o); if (n.type !== 'ArrowFunctionExpression') o.push('arguments'); }
    else if (n.type === 'Program') { decl(n.body, o); n.body.forEach((b) => vars(b, o)); }
    else if (n.type === 'BlockStatement' || n.type === 'StaticBlock') decl(n.body, o);
    else if (n.type === 'SwitchStatement') n.cases.forEach((c) => decl(c.consequent, o));
    else if (/^Class/.test(n.type) && n.id) o.push(n.id.name);
    else if (n.type === 'CatchClause') names(n.param, o);
    const l = n.type === 'ForStatement' ? n.init : n.type === 'ForOfStatement' || n.type === 'ForInStatement' ? n.left : null;
    if (l?.type === 'VariableDeclaration') decl([l], loop);
    let S = sc;
    if (o.length || loop.length) { S = { up: sc, m: new Map([...o.map((x) => [x, false]), ...loop.map((x) => [x, true])]) }; }
    if (n.type === 'CallExpression' && I18N.has(n.callee.name) && look(S, n.callee.name) && typeof n.arguments[0]?.value === 'string') at(n, `${n.callee.name} döngü değişkeniyle gölgelenmiş`);
    kids(n, (x, k) => {
      if (k === 'property' && n.type === 'MemberExpression' && !n.computed) return;
      if (k === 'key' && !n.computed && ['Property', 'MethodDefinition', 'PropertyDefinition'].includes(n.type)) return;
      if (k === 'label') return;
      walk(x, S);
    });
  };
  walk(parseAst(src), null);
  return [...out];
}

test('kaynakta tanımsız ad ve gölgelenmiş çeviri çağrısı yok', () => {
  assert.deepEqual(nameErrors("const a = [];\nfor (const t of a) { a.push(t('x')); }"), ['2: t döngü değişkeniyle gölgelenmiş']);
  assert.deepEqual(nameErrors('import { a } from "./a.js";\nexport const f = ({ b = 1 }) => a(b, eksik);'), ['2: eksik tanımsız']);
  assert.deepEqual(nameErrors("export function f(t) { x: for (const y of [1]) { if (y) break x; } return { t: t('x') }; }"), []);
  const bad = [];
  const dir = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) dir(p); else if (/\.m?js$/.test(e.name)) for (const x of nameErrors(fs.readFileSync(p, 'utf8'))) bad.push(`${path.relative(ROOT, p).replaceAll('\\', '/')}:${x}`); } };
  dir(ROOT);
  assert.deepEqual(bad, []);
});
