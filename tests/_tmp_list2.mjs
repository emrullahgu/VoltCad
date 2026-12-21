import fs from 'node:fs';
const EXT_DIR = new URL('../src/ext/', import.meta.url);
const { registry } = await import('../src/ext-api.js');
for (const f of fs.readdirSync(EXT_DIR).filter((x) => x.endsWith('.js')).sort()) await import(new URL(f, EXT_DIR));
const cmdNames = new Set(Object.values(registry.commands));
console.log('ACTIONS/TOOLS not commands:', [...Object.keys(registry.actions), ...Object.keys(registry.tools)].filter((n) => !cmdNames.has(n)).join(' '));
