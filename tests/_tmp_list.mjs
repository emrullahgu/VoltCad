import fs from 'node:fs';
const EXT_DIR = new URL('../src/ext/', import.meta.url);
const { registry } = await import('../src/ext-api.js');
const { COMMANDS } = await import('../src/editor.js');
const own = {};
for (const f of fs.readdirSync(EXT_DIR).filter((x) => x.endsWith('.js')).sort()) {
  const before = new Set(Object.keys(registry.commands));
  await import(new URL(f, EXT_DIR));
  for (const [a, n] of Object.entries(registry.commands)) if (!before.has(a)) (own[n] ||= { f, a: [] }).a.push(a);
}
const core = {};
for (const [a, n] of Object.entries(COMMANDS)) (core[n] ||= []).push(a);
const out = { core, ext: own };
fs.writeFileSync(process.argv[2], JSON.stringify(out, null, 1));
console.log(Object.keys(core).length, Object.keys(own).length);
