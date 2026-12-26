// Fransızca inceleme bulguları: iki anlamlı kısa anahtarlar bağlamla ayrılır; çeviri yanlış anlam taşımaz.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadCatalogs, extractCalls } from '../tools/i18n-extract.mjs';
import { addCatalog, setLang, setOutLang } from '../src/i18n.js';

const root = new URL('..', import.meta.url), read = (p) => readFileSync(new URL(p, root), 'utf8');
const cats = loadCatalogs(process.cwd());
const LANGS12 = ['ar', 'de', 'en', 'es', 'fr', 'it', 'ja', 'ko', 'pl', 'pt-BR', 'ru', 'zh-CN'];
const CTX = '\u0004';

/** [bağlam, metin, bağlamlı Fransızca, çıplak Fransızca, çağrı yerleri] */
const SPLIT = [
  ['sekme', 'Model', 'Objet', 'Modèle', ['main.js', 'ext/publish.js', 'ext/refdes.js', 'ext/review.js', 'ext/views.js', 'precheck.js', 'reports.js']],
  ['kağıt yönü', 'Yatay', 'Paysage', 'Horizontale', ['ext/plot.js', 'ext/publish.js']], ['kağıt yönü', 'Dikey', 'Portrait', null, ['ext/plot.js', 'ext/publish.js']],
  ['3B', 'Silindir', 'Cylindre', 'Cylindrique', ['ext/solid3dcmds.js']],
  ['sargı', 'Bağlantı', 'Couplage', 'Raccordement', ['ext/mvprot.js', 'ext/unbal.js', 'net/unbal.js', 'net/loadflow.js']],
  ['şebeke', 'Bağlantı noktası', 'Point de raccordement', 'Borne', ['ext/gridconn.js', 'net/dergen.js']],
  ['aydınlatma', 'Adımlar: {steps}', 'Étapes : {steps}', 'Pas : {steps}', ['ext/lightauto.js']],
  ['sayı', 'Damar', 'Conducteurs', 'Conducteur', ['ext/schemnet.js', 'reports.js', 'catalog-import.js', 'formtexts.js']],
  ['tel ucu', 'Kaynak', 'Origine', 'Source', ['ext/schemnet.js', 'reports.js', 'cabinet/vwire.js', 'ext/vwire.js', 'formtexts.js']],
  ['tel ucu', 'Hedef', 'Destination', 'Cible', ['ext/schemnet.js', 'reports.js', 'cabinet/vwire.js', 'ext/vwire.js', 'formtexts.js']],
  ['elektrik', 'Kaynak', 'Source', 'Source', ['elreport.js', 'panel.js', 'export/net/doccsv.js', 'ext/dcsys.js', 'ext/gridconn.js', 'ext/loadflow.js', 'ext/sc2.js']],
  ['aydınlatma', 'Mahal', 'Local', 'Espace', ['ext/lightreport.js', 'light/lightreport.js']],
  ['vektör', 'Normal', 'Normale', 'Normal', ['props/registry.js']],
  ['pano', 'Poz', 'Repère', 'Code article', ['cabinet.js', 'ext/cabinet.js']], ['pano', 'Sıra', 'Rangée', 'N°', ['ext/cabcheck.js']],
  ['pano', 'Modül', 'Modules', 'Module', ['cabinet.js', 'ext/cabinet.js', 'catalog-import.js']], ['pano', 'modül', 'modules', 'module', ['ext/cabinet.js']],
  ['sayı', 'adet', 'nombre', 'pcs', ['ext/harmonics.js', 'ext/autocircuit.js']], ['kesit', 'standart', 'normalisée', 'normalisé', ['ui/calc-panel.js']],
  ['topraklama', 'Sistem', 'Schéma (SLT)', 'Système', ['ext/dimension.js', 'ext/netmodel.js', 'ext/pvelec.js', 'ext/sc2.js', 'net/dimension.js', 'net/shortcircuit.js']],
  ['bina', 'Pencere', 'Fenêtre', 'Fenêtre', ['ifc/spaces.js', 'light/room.js', 'ext/outdoor.js', 'ext/ifc.js']],
  ['koruma', 'Arıza', 'Défaut', 'Défaut', ['ext/mvprot.js']], ['renk', 'Palet', 'Palette', 'Palette', ['ext/lightviz.js', 'ext/lightreport.js']],
  ['akü', 'Bölüm', 'Section', 'Section', ['ext/dcsys.js']], ['işaret', 'Aydınlatma', 'Éclairage', 'Éclairage', ['ext/emergency.js']],
  ['tel ucu', 'çıplak', 'nu', 'nue', ['cabinet/vwire.js']],
  ['hizalama', 'Sağ', 'Droite', 'Droite', ['ext/blocks.js', 'ext/hatch2.js', 'props/registry.js', 'ui/tablestyle.js']], ['hizalama', 'Sol', 'Gauche', 'Gauche', ['ext/blocks.js', 'ext/hatch2.js', 'props/registry.js', 'ui/tablestyle.js']],
];
test('iki anlamlı anahtarlar: çağrı yeri bağlamlı, 12 dilde çeviri var, çıplak hâlin tek çevirisi var', () => {
  for (const [ctx, msg, fr, bare, files] of SPLIT) {
    const key = ctx + CTX + msg;
    for (const f of files) assert.ok(extractCalls(read('src/' + f)).some((c) => c.key === key), `${f}: '${ctx}', '${msg}' yok`);
    for (const l of LANGS12) assert.ok(cats[l].merged[key], `${l}: ${ctx}|${msg} çevrilmemiş`);
    assert.equal(cats.fr.merged[key].replace(/[\u00a0\u202f]/g, ' '), fr); if (bare) assert.equal(cats.fr.merged[msg].replace(/[\u00a0\u202f]/g, ' '), bare);
    if (bare) for (const l of LANGS12) assert.ok(new Set(Object.values(cats[l].groups).filter((g) => msg in g).map((g) => g[msg])).size === 1, `${l}: ${msg} birden çok çeviri`);
  }
  // çevirisi dilden dile ayrışan anlamlar
  const m = (l, c, k) => cats[l].merged[c + CTX + k];
  assert.equal(m('ja', 'bina', 'Pencere'), '窓'); assert.equal(cats.ja.merged.Pencere, 'ウィンドウ');
  assert.equal(m('ru', 'koruma', 'Arıza'), 'КЗ'); assert.equal(m('de', 'pano', 'Modül'), 'TE'); assert.equal(cats['zh-CN'].merged['Modül'], '组件');
  assert.equal(m('ja', 'hizalama', 'Sağ'), '右'); assert.equal(m('zh-CN', 'renk', 'Palet'), '调色板');
});

test('içerik özeti = karma (hash) değeri, içeriğin özeti değil', () => {
  const summary = /summary|résumé|resumen|riepilogo|zusammenfassung|podsumowanie|сводка|要約|요약|ملخص/i;
  for (const l of LANGS12) for (const g of Object.values(cats[l].groups)) if (g['İçerik özeti']) assert.doesNotMatch(g['İçerik özeti'], summary, l);
});

const forms = (v) => (typeof v === 'string' ? [v] : Object.values(v));
const fr = Object.entries(cats.fr.merged).flatMap(([k, v]) => forms(v).map((s) => [k, s]));

test('kontrol edilemeyen / yapılamadı: "bakılmadı" değil "yapılamıyor" denir (12 dil)', () => {
  const cannot = /konnte|prüfbar|could not|no se (ha|pud)|vérifiable|impossib|verificabil|verificáve|puderam|possível|można|удалось|невозможн|无法|できな|できません|不可|못한|불가|تعذ|تعذّر/i;
  for (const l of LANGS12) for (const k of ['Kontrol edilemeyen devreler (eksik veri)', ', kontrol edilemeyen: {list}']) assert.match(cats[l].merged[k], cannot, `${l}: ${k}`);
  assert.match(cats.fr.merged[fr.find(([k]) => k.startsWith('{zone}: madde verisi eksik'))[0]], /impossible/);
});

test('Fransızca: tek terim — kvar, HTA, SPF, CC/CA, kWc, ko/Mo/Go, Maj/Entrée, extension', () => {
  const B = String.raw`(?<![\p{L}\d_{/-])`, E = String.raw`(?![\p{L}\d_}-])`;
  for (const w of ['kVArh?', 'Ko', 'MT', 'IEPF', 'LPS', '[kM]?Wp', 'rpm', 'CEI', 'DC', 'écrivain', 'plugins?', 'Shift', '[0-9]+ [MG]B']) {
    assert.deepEqual(fr.filter(([, s]) => new RegExp((w.includes('[MG]') ? '' : B) + w + E, 'u').test(s.replace(/voltcad-plugin/g, ''))).map(([k, s]) => `${k} → ${s}`), [], w);
  }
  // KAK tipi AC bir tip adıdır, "CA" yapılmaz
  assert.match(cats.fr.merged['AC tipi yalnız sinüs biçimli kaçak akımı algılar'], /type AC/);
});

test('yanlış anlam: 3B tutamaç = kavrama noktası, sürücü çakışması ≠ aygıt sürücüsü, JSON anahtarı çevrilmez', () => {
  for (const l of LANGS12) {
    const m = cats[l].merged;
    assert.doesNotMatch(m['3B tutamaçla taşı'], /identifi|handle|дескриптор|句柄|ハンドル|핸들/i, l);
    assert.match(m['current: {bands, classes: [{lim (bant sayısı kadar), tdd}]}'], /^current: \{bands, classes: \[\{lim \(/, l);
    if (l !== 'en') assert.doesNotMatch(m['current: {bands, classes: [{lim (bant sayısı kadar), tdd}]}'], /one per band/, l);
    for (const k of Object.keys(m)) if (k.startsWith('NETDENETIM bulguları')) assert.doesNotMatch(m[k], /pilotes|sterownik|драйвер|드라이버/, l);
  }
});

test('istemde yazılması istenen harf klavyede var ve ayrıştırıcı kabul eder', () => {
  const src = read('src/ext/annot.js');
  assert.match(src, /\[İIL\]/); assert.match(src, /\[YC\]/);
  for (const l of LANGS12) for (const [k, v] of Object.entries(cats[l].merged)) if (k.includes('Ok ucu noktası · İ=')) assert.match(v, /· L=.*· C=/, l);
});
