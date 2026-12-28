// Doğrudan Türkçe yazılmış kullanıcı metinleri: çeviriden geçer (12 dil), Türkçe metin aynı kalır
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { addCatalog, setLang } from '../src/i18n.js';
import { evalCal } from '../src/cmdline/cal.js';
import { validateSchema } from '../src/catalog.js';
import { buildRegions } from '../src/region.js';
import { renameNode } from '../src/projstruct.js';
import { checkEx } from '../src/atex.js';

const R = new URL('../src/', import.meta.url), oku = (f) => readFileSync(new URL(f, R), 'utf8');
for (const f of readdirSync(new URL('locales/en/', R))) addCatalog('en', JSON.parse(oku('locales/en/' + f)));
const en = (fn) => { setLang('en', { persist: false }); try { return fn(); } finally { setLang('tr', { persist: false }); } };
const hata = (fn) => { try { fn(); } catch (e) { return e.message; } return null; };

test('hesap makinesi, katalog, bölge, yapı düğümü ve Ex denetimi iletileri arayüz dilinde', () => {
  assert.equal(en(() => hata(() => evalCal('2+'))), 'incomplete expression'); assert.equal(hata(() => evalCal('1/0')), 'sonuç sayı değil');
  assert.equal(evalCal('dist([0,0],[3,4])*2'), 10);
  const s = { type: 'string', minLength: 3 };
  assert.match(validateSchema('a', s)[0].msg, /^en az 3 karakter$/); assert.doesNotMatch(en(() => validateSchema('a', s)[0].msg), /karakter/);
  const papyon = [{ id: 1, e: { type: 'LWPOLYLINE', flag: 1, vertices: [[0, 0], [10, 10], [10, 0], [0, 7]].map(([x, y]) => ({ x, y, bulge: 0 })) } }];
  assert.equal(buildRegions(papyon).rejected[0].why, 'kendini kesiyor'); assert.equal(en(() => buildRegions(papyon).rejected[0].why), 'self-intersecting');
  const d = () => ({ nodes: [{ p: '=', code: 'A' }, { p: '=', code: 'B' }], sheets: {} });
  assert.equal(renameNode(d(), '=', 'A', 'B').error, '=B zaten var'); assert.equal(en(() => renameNode(d(), '=', 'A', 'B').error), '=B already exists');
  assert.ok(en(() => checkEx({ ex: { gas: {} } })).errors.some((e) => e.msg === 'group required'));
});

test('pencerelerde doğrudan Türkçe yazılmış metin kalmadı (elle doğrulanan liste)', () => {
  const L = { 'cabinet.js': ["|| 'Ek cihaz'"], 'cabinet/checks.js': ["|| 'Ek cihaz'"], 'hygiene.js': ["['sonlu olmayan"], 'ext/hygiene.js': ['`Kilitli katmanlardaki', '`Tolerans <', "label: 'Proje temizliği'"], 'ext/mvprot.js': ['`Koordinasyon (', ", '+ AG kesici'"], 'ext/netmodel.js': ["' kilitli'"], 'ext/tccview.js': [", 'kilit')"],
    'ext/plc.js': ['} cihaz`'], 'ext/plcpages.js': ['} makrosu`', '} kural`'], 'ext/pluginhost.js': ['} kuruldu`', "btn('Anahtarlar"], 'ext/losses.js': ["' besleme'", ", '+ Basamak')", 'kademe: ${'], 'ext/datagrid.js': ["message: 'Bu kaynak", "'Rapor sorgusu' }"],
    'ext/checkout.js': ["}), 'Devral'"], 'ext/dwgout.js': ["label: 'DWG (deneysel)"], 'ext/palettes.js': ['`Palet: ', "' kopya'", '` · birim'], 'main.js': ['`Koordinat: '], 'ui/calc-panel.js': ["[2, '2 (1 faz)'"], 'export3d.js': ["label: 'glTF ikili", "label: 'STL ikili"] };
  for (const [f, a] of Object.entries(L)) { const s = oku(f); for (const x of a) assert.ok(!s.includes(x), `${f}: ${x}`); }
});
