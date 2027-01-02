// Bütün giriş noktaları tek tabloda: menü, şerit, bağlam sekmesi, Modüller, araç çubuğu, sağ tık. Komut var mı, yazısı doğru mu, çevrili mi, F1 doğru sayfayı mı açar?
// Yapı denetimleri (rest boş, her palet açılır, kısayollar) tests/u5-menu.test.js'te; belge ↔ komut uyumu tests/bulgu-belge.test.js'te.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { cizim } from './_senaryo.js';
import { menuModel } from '../src/ext/menus.js';
import { registry } from '../src/ext-api.js';
import { COMMANDS, resolveCommand, isKnownCommand } from '../src/editor.js';
import * as SP from '../src/ui/menu/spec.js';
import { cleanLabel } from '../src/ui/menu/model.js';
import { currentEntries } from '../src/ext/touchpalette.js';
import { commandInfo } from '../src/help/shortcuts.js';
import { createHelpSearcher } from '../src/agent/tools/help.js';
import { buildHelpIndex } from '../tools/build-help-index.mjs';
import { classifyCommand } from '../src/review/mode.js';
import { buildCanvasMenu } from '../src/cmdline/ctxmenu.js';
import { PALETTES } from '../src/ui/dock/palettes.js';

cizim();
const ROOT = new URL('../', import.meta.url), read = (p) => fs.readFileSync(new URL(p, ROOT), 'utf8');
const m = menuModel(), key = (c) => String(resolveCommand(c));
const LISP = new Set(['APPLOAD', 'SCRIPT', 'RSCRIPT', 'RESUME']); // src/main.js app.lispCommand
const exists = (c) => LISP.has(c) || isKnownCommand(key(c));
const E = []; // { yer, tab, t: yazı, c: komut }
m.each((c, it, p) => E.push({ yer: p.join(' > '), tab: 'menü', t: Array.isArray(it) ? it[1] : m.label(c), c }));
for (const r of [...m.ribbon(), ...SP.CONTEXT.map((x) => m.contextTab(x.id))]) for (const p of r.panels) for (const i of p.items) E.push({ yer: `${r.id}/${p.id}`, tab: r.id, t: i.label, c: i.cmd });
for (const i of m.modules().items) E.push({ yer: 'Modüller > ' + i.group, tab: 'modül', t: i.label, c: i.cmd });
const src = read('src/main.js').replace(/\r/g, ''), at = src.indexOf('const TOOLBAR = [');
const TOOLBAR = new Function('t', 'return ' + src.slice(at + 16, src.indexOf('\n];', at) + 2))((x) => x).filter((x) => Array.isArray(x));
const CAT = Object.fromEntries(fs.readdirSync(new URL('src/locales/', ROOT)).filter((x) => !x.includes('.')).map((l) => [l, Object.assign({}, ...fs.readdirSync(new URL(`src/locales/${l}/`, ROOT)).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(read(`src/locales/${l}/${f}`))))]));

test('her öğenin komutu vardır', () => {
  assert.ok(E.length > 900, String(E.length));
  assert.deepEqual(E.filter((e) => !exists(e.c)).map((e) => `${e.yer}: ${e.c}`), []);
  assert.ok(TOOLBAR.length > 35, String(TOOLBAR.length));
  assert.deepEqual(TOOLBAR.map((x) => x[0]).filter((c) => c !== 'select' && c[0] !== '@' && !isKnownCommand(c)), []);
});

test('menüde ve aynı şerit sekmesinde aynı yazı iki ayrı iş yapmaz', () => {
  const by = new Map();
  for (const e of E) { const k = `${e.tab}|${cleanLabel(e.t).toLocaleLowerCase('tr')}`; by.set(k, (by.get(k) || new Map()).set(key(e.c), `${e.yer} ${e.c}`)); }
  assert.deepEqual([...by].filter(([, s]) => s.size > 1).map(([k, s]) => `${k}: ${[...s.values()].join(' / ')}`), []);
});

test('yazı, açılan paletin adıdır; araç çubuğundaki kısaltma o aracı başlatır', () => {
  const pal = E.filter((e) => key(e.c).startsWith('palet:')); assert.ok(pal.length);
  for (const e of pal) { const ad = PALETTES[key(e.c).slice(6)]?.label; if (ad) assert.ok(cleanLabel(ad).startsWith(cleanLabel(e.t)) || cleanLabel(ad).toLocaleLowerCase('tr').includes(cleanLabel(e.t).toLocaleLowerCase('tr')), `${e.yer}: ${e.t} → ${ad}`); }
  const bad = [], also = { dimrad: ['dimdia'] }; // tek düğme, iki ölçü: "Yarıçap / çap"
  for (const [c, , ti] of TOOLBAR) for (const a of (/\(([^)]*)\)/.exec(ti)?.[1] || '').split(/[,/]/).map((s) => s.trim()).filter((s) => /^[A-Z0-9]+$/.test(s))) if (key(a) !== c && !also[c]?.includes(key(a))) bad.push(`${ti}: ${a} = ${key(a)}, düğme ${c}`);
  assert.deepEqual(bad, []);
});

test('sağ tık menüsündeki her komut vardır', () => {
  for (const mode of ['default', 'edit', 'command']) {
    let n = 0;
    const walk = (list) => list.forEach((x) => { if (x === '-') return; n++; if (x.items) walk(x.items); else if (x.act?.cmd) assert.ok(exists(x.act.cmd), `${mode}: ${x.label} ${x.act.cmd}`); });
    walk(buildCanvasMenu(mode, { has: exists, selCount: 1, canUndo: 1, canRedo: 1, last: 'line', history: ['LINE'], pointPrompt: true })); assert.ok(n > 2, mode);
  }
});

test('her menü komutunun inceleme modunda izinli mi yasak mı olduğu bellidir', () => {
  assert.deepEqual([...new Set(E.map((e) => e.c))].filter((c) => classifyCommand(key(c)) == null && !LISP.has(c)), []); // betik komutları sınıfsızdır: yasak sayılır
});

test('menü, şerit ve araç çubuğu yazıları 12 dilde vardır', () => {
  const same = new Set(['PLC', 'ATEX', 'LENI / LPD', 'String', 'PAN / OND', 'IFC', '.vcad', 'DWG', 'PNG', 'SVG', 'Dil / Language']); // her dilde aynı yazılan kısaltmalar
  const raw = new Set(TOOLBAR.map((x) => x[2])), add = (x) => typeof x === 'string' && raw.add(x);
  const walk = (its) => { for (const i of its || []) { if (Array.isArray(i)) add(i[1]); else if (i?.label) { add(i.label); walk(i.items); } } };
  for (const x of SP.MENUS) { add(x.label); walk(x.items); }
  for (const x of [...SP.RIBBON, ...SP.CONTEXT]) { add(x.label); x.panels.forEach((p) => { add(p.label); walk(p.items); }); (x.fields || []).forEach((f) => add(f[1])); }
  [...Object.values(SP.SHORT_LABELS), ...Object.values(SP.HELP), ...SP.COMMAND_MODULES.map((g) => g.label)].forEach(add);
  const composed = registry.menu.filter((x) => /^3B( katı)?: .+ \([A-Z0-9]+\)$/.test(x.label)).map((x) => x.label); // t('3B katı: {label} ({cmd})') ile kurulur, parçaları çevrilidir
  for (const x of [...registry.menu, ...registry.exportItems]) if (!composed.includes(x.label)) add(x.label);
  assert.equal(Object.keys(CAT).length, 12); assert.ok(raw.size > 1000, String(raw.size));
  const bad = []; for (const [l, c] of Object.entries(CAT)) for (const k of raw) if (!same.has(k) && !c[k]) bad.push(`${l}: ${k}`);
  assert.deepEqual(bad, []);
});

// F1: komut → docs/features sayfası
const F1 = {
  SEMBOLLER: 'paletler-cekirdek', TUR: 'ornek-cizimler', ORNEK: 'ornek-cizimler', PANOISI: 'thermal', HARMONIK: 'harmonics', LAYOUTNEW: 'pafta', LAYOUT: 'pafta', ANTET: 'pafta', MVIEW: 'pafta', PUBLISH: 'publish',
  LINETYPE: 'textltype', STYLE: 'textltype', HIDE: 'model3d', UCS: 'koordinat-girisi', DELCON: 'constraints2', DYNBLOCK: 'blocks', INSERT: 'blocks', APPLOAD: 'autolisp', PLOT: 'plot', PROJEPAKET: 'projpack', COPYCLIP: 'pano',
  KORUMA: 'mvprot', DIMSTYLE: 'dimstyle', XREF: 'xref', CUI: 'cui', OPTIONS: 'options', DIL: 'i18n', TESISATDENETIM: 'autocircuit', AUTODEVRE: 'autocircuit', PARSELOKU: 'harita-vaziyet',
};
test('F1: her menü komutunun yardım sayfası vardır; listedekiler kendi sayfasını açar', () => {
  const h = createHelpSearcher(buildHelpIndex()), none = [], bad = [];
  const page = (c) => { const k = (commandInfo(key(c), [COMMANDS, registry.commands])?.names || [c]).find((x) => h.hasCommand(x)); return k ? h.search(k, { limit: 3 })[0].file.replace(/^docs\/features\/|\.md$/g, '') : null; };
  for (const c of new Set(E.map((e) => e.c))) if (!page(c)) none.push(c);
  assert.deepEqual(none.sort(), ['ID', 'ZE']); // iki harfli komut dizine girmez (tools/build-help-index.mjs)
  for (const [c, f] of Object.entries(F1)) if (page(c) !== f) bad.push(`${c}: ${page(c)}, beklenen ${f}`);
  assert.deepEqual(bad, []);
});

test('belgede geçen her komuta menüden ya da komut aramasından ulaşılır', () => {
  const al = new Set(currentEntries().flatMap((x) => [...x.aliases])), names = new Set(buildHelpIndex().docs.flatMap((d) => d.commands || []));
  assert.ok(names.size > 1500, String(names.size));
  assert.deepEqual([...names].filter((c) => !al.has(c) && !m.placed.has(key(c))), []);
});

test('deneme görevlerinde yazan menü yolları o komutu açar', () => {
  const at = new Map(E.filter((e) => e.tab === 'menü').map((e) => [`${e.yer} > ${e.t}`, key(e.c)]));
  for (const [yol, c] of Object.entries({
    'Dosya > Yeni…': 'NEW', 'Çiz > Dikdörtgen': 'RECTANG', 'Görünüm > Yakınlaştır > Tümünü göster': 'ZE', 'Dosya > VoltCAD projesi (.vcad) olarak kaydet…': null, 'Elektrik > Aydınlatma > Aydınlatma hesabı': 'AYD',
    'Elektrik > Tek hat ve pano > Pano cetveli / tek hat': 'PANO', 'Elektrik > Tesisat ve linye > Linye / devre çiz ve ata': 'DEVRE', 'Hesap > Gerilim düşümü ve kesit': 'GERILIMDUSUMU', 'Dosya > Yazdır / ölçekli PDF…': 'PLOT',
    'Dosya > Aç…': 'OPEN', 'Elektrik > Güneş enerjisi (GES) > FV string boyutlandırma…': 'STRING',
  })) { assert.ok(at.has(yol), yol); if (c) assert.equal(at.get(yol), key(c), yol); }
});
