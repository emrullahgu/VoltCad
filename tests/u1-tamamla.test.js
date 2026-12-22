// Ü1.4: komut satırı otomatik tamamlama, AutoCorrect, geçmiş, F2 geçmiş penceresi satırları ve LOGFILEON günlük dosyası.
// Saf mantık src/cmdline/autocomplete.js; ana süreç electron/ipc/cmdlog.cjs (gerçek geçici klasörde).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { appIpc } from './_ipc-event.js';
import { tmpDir } from './_env.js';
import { buildEntries } from '../src/touch/palette.js';
import { COMMANDS } from '../src/editor.js';
import {
  AC, AUTOCOMPLETEMODE_DEFAULT, TIER, defaultSearchOptions, normalizeSearchOptions, buildIndex, suggest, isKnownInput, damerau,
  maxTypoDistance, corrections, parseCorrections, learnCorrection, autoCorrected, parseUsage, bumpUsage, parseHistory, pushHistory,
  historyStep, preferLearned, typedPart, pushLine, searchLines, promptLine, logHeader, logBaseName,
} from '../src/cmdline/autocomplete.js';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const LOG = require('../electron/ipc/cmdlog.cjs');
const { createHub } = require('../electron/ipc/_hub.cjs');

const commands = buildEntries({
  core: COMMANDS, ext: { PSPACE: 'pspace', MSPACE: 'mspace', COPYHIST: 'copyhist' },
  labels: { line: 'Çizgi', circle: 'Daire', copy: 'Kopyala' }, labelsSrc: { line: 'Çizgi', circle: 'Daire', copy: 'Kopyala' },
  lisp: ['C:ZZTOP', 'C:PRIZSAY'], extraLabels: { APPLOAD: 'LISP yükle' },
});
const sysvars = [{ name: 'ORTHOMODE', desc: 'Dik' }, { name: 'OSMODE' }, { name: 'DYNMODE' }, { name: 'CLAYER' }, { name: 'DWGNAME', readOnly: true }];
const IDX = buildIndex({ commands, sysvars, blocks: ['PRIZ', 'ANAHTAR_PRIZ', 'Lamba'], layers: ['0', 'E-PRIZ', 'Aydınlatma'] });
const texts = (q, o) => suggest(IDX, q, o).map((s) => `${s.kind}:${s.text}`);

test('öneriler: tam takma ad önce, sonra önek; yazılan alt çizgi / nokta öneki korunur', () => {
  const r = suggest(IDX, 'L');
  assert.equal(r[0].text, 'L'); assert.equal(r[0].tier, TIER.exact); assert.equal(r[0].target, 'line'); assert.equal(r[0].full, 'LINE');
  assert.ok(r.slice(1).every((s) => s.tier === TIER.prefix));
  assert.ok(texts('LI').includes('command:LINE'));
  assert.equal(suggest(IDX, '_LIN')[0].text, '_LINE');
  assert.equal(suggest(IDX, '.LIN')[0].text, '.LINE');
  assert.deepEqual(suggest(IDX, ''), []);
  assert.deepEqual(suggest(IDX, '   '), []);
});

test('öneriler: Türkçe katlama (çizgi = CIZGI = ÇİZGİ), açıklamadan arama, LISP C: komutları', () => {
  assert.equal(suggest(IDX, 'çizgi')[0].target, 'line');
  assert.equal(suggest(IDX, 'CİZ')[0].target, 'line');
  assert.ok(suggest(IDX, 'kopyala').some((s) => s.target === 'copy' && s.tier === TIER.label)); // "Kopyala" açıklaması
  const z = suggest(IDX, 'ZZT');
  assert.equal(z[0].kind, 'lisp'); assert.equal(z[0].text, 'ZZTOP'); assert.equal(z[0].target, 'lisp:ZZTOP');
  assert.ok(isKnownInput(IDX, 'zztop')); assert.ok(isKnownInput(IDX, '_LINE')); assert.ok(isKnownInput(IDX, 'orthomode')); assert.ok(isKnownInput(IDX, 'appload'));
  assert.ok(!isKnownInput(IDX, 'LIEN')); assert.ok(!isKnownInput(IDX, 'PRIZ')); // blok adı komut değildir
});

test('orta-dize araması INPUTSEARCHOPTIONS ayarı; sistem değişkenleri ayarla ve AUTOCOMPLETEMODE 16 bitiyle kapanır', () => {
  assert.ok(texts('SPACE').includes('command:PSPACE') && texts('SPACE').includes('command:MSPACE'));
  const noMid = suggest(IDX, 'SPACE', { options: { ...defaultSearchOptions(), midstring: false } });
  assert.ok(!noMid.some((s) => s.tier === TIER.mid)); // yalnız yazım düzeltmesi olarak (PSPACE 1 harf uzakta) kalabilir
  // AutoCAD bit anlamları: 16 değişkenleri hariç tutar, 32 gecikmedir (orta-dize değil)
  assert.ok(suggest(IDX, 'SPACE', { mode: AUTOCOMPLETEMODE_DEFAULT | AC.DELAY }).some((s) => s.tier === TIER.mid));
  assert.ok(texts('MODE').includes('sysvar:OSMODE'));
  assert.ok(!texts('MODE', { options: { ...defaultSearchOptions(), sysvars: false } }).some((s) => s.startsWith('sysvar:')));
  assert.ok(!texts('MODE', { mode: AUTOCOMPLETEMODE_DEFAULT | AC.NOSYSVARS }).some((s) => s.startsWith('sysvar:'))); // (setvar "AUTOCOMPLETEMODE" 31)
  assert.ok(!texts('OSMODD', { mode: 31 }).some((s) => s.startsWith('sysvar:'))); // düzeltme adayı olarak da yok
  assert.ok(texts('OSMODD').includes('sysvar:OSMODE'));
  const p = texts('PRIZ');
  assert.ok(p.indexOf('lisp:PRIZSAY') < p.indexOf('block:ANAHTAR_PRIZ')); // önek, orta-dizeden önce
  assert.equal(p[0], 'block:PRIZ'); // tam ad
  assert.ok(p.includes('layer:E-PRIZ'));
  assert.ok(!texts('PRIZ', { options: { ...defaultSearchOptions(), blocks: false } }).some((s) => s.startsWith('block:')));
  assert.ok(!texts('PRIZ', { options: { ...defaultSearchOptions(), content: false } }).some((s) => s.startsWith('block:') || s.startsWith('layer:')));
  assert.ok(suggest(IDX, 'aydin', { limit: 50 }).some((s) => s.kind === 'layer' && s.text === 'Aydınlatma')); // katman adı Türkçe katlanır
  // istem bağlamı: yalnız katman
  assert.deepEqual(texts('E', { kinds: ['layer'] }), ['layer:E-PRIZ']);
});

test('sıralama: aynı basamakta kullanım sıklığı, sonra tür ve uzunluk; usageSort kapalıyken sıklık yok sayılır', () => {
  const plain = suggest(IDX, 'COP').map((s) => s.target);
  assert.equal(plain[0], 'copy'); // COPY kısa
  const used = suggest(IDX, 'COP', { usage: { copyhist: 5 } }).map((s) => s.target);
  assert.equal(used[0], 'copyhist');
  const off = suggest(IDX, 'COP', { usage: { copyhist: 5 }, options: { ...defaultSearchOptions(), usageSort: false } }).map((s) => s.target);
  assert.equal(off[0], 'copy');
  // aynı hedef bir kez; sınır
  const all = suggest(IDX, 'C', { limit: 50 });
  assert.equal(new Set(all.map((s) => s.kind + s.target)).size, all.length);
  assert.equal(suggest(IDX, 'C', { limit: 4 }).length, 4);
  // komut ile aynı adlı değişken ayrı öneri olmaz
  const ix = buildIndex({ commands: buildEntries({ core: { ORTHOMODE: 'orthocmd' } }), sysvars: [{ name: 'ORTHOMODE' }] });
  assert.deepEqual(suggest(ix, 'ORTHOM').map((s) => s.kind), ['command']);
});

test('AutoCorrect: Damerau-Levenshtein, yazım hatası önerileri (LIEN → LINE, CIRLCE → CIRCLE)', () => {
  assert.equal(damerau('LIEN', 'LINE'), 1); // bitişik harf yer değiştirme tek adım
  assert.equal(damerau('CIRLCE', 'CIRCLE'), 1);
  assert.equal(damerau('kitten', 'sitting'), 3);
  assert.equal(damerau('', 'abc'), 3);
  assert.equal(damerau('abc', 'abc'), 0);
  assert.ok(damerau('abcdefgh', 'zz', 2) > 2);
  assert.equal(maxTypoDistance(2), 0); assert.equal(maxTypoDistance(4), 1); assert.equal(maxTypoDistance(7), 2);
  assert.equal(corrections(IDX, 'LIEN')[0].text, 'LINE'); // LEN de 1 uzaklıkta ama uzunluk farkı var
  assert.equal(corrections(IDX, 'CIRLCE')[0].text, 'CIRCLE');
  assert.deepEqual(corrections(IDX, 'LX'), []); // kısa girdide düzeltme yok
  const s = suggest(IDX, 'CIRLCE');
  assert.equal(s[0].tier, TIER.correct); assert.equal(s[0].text, 'CIRCLE');
  assert.deepEqual(suggest(IDX, 'CIRLCE', { options: { ...defaultSearchOptions(), autocorrect: false } }), []);
  assert.deepEqual(suggest(IDX, 'CIRLCE', { kinds: ['layer'] }), []); // istemde düzeltme yok
});

test('AutoCorrect belleği: aynı düzeltme eşik kadar seçilince kendiliğinden düzelir; başka hedef sayacı sıfırlar', () => {
  let m = {};
  let r = learnCorrection(m, 'lien', 'LINE', 3); m = r.mem; assert.equal(r.auto, false);
  assert.equal(autoCorrected(m, 'LIEN', 3), null);
  r = learnCorrection(m, 'LIEN', 'LINE', 3); m = r.mem;
  r = learnCorrection(m, 'LİEN', 'LINE', 3); m = r.mem; assert.equal(r.auto, true); // İ katlanır
  assert.equal(autoCorrected(m, 'lien', 3), 'LINE');
  r = learnCorrection(m, 'LIEN', 'LIST', 3); m = r.mem;
  assert.equal(m.LIEN.n, 1); assert.equal(autoCorrected(m, 'LIEN', 3), null);
  assert.equal(learnCorrection({}, 'LINE', 'line').auto, false); // kendisine düzeltme kaydedilmez
  assert.deepEqual(parseCorrections('bozuk{'), {});
  assert.deepEqual(parseCorrections({ A: { to: 'LINE', n: 'x' }, B: null, C: { to: '' } }), { A: { to: 'LINE', n: 1 } });
  assert.deepEqual(parseCorrections(JSON.stringify({ lien: { to: 'LINE', n: 4 } })), { LIEN: { to: 'LINE', n: 4 } });
});

test('AutoCorrect belleği listede: öğrenilen hedef en yakın aday olmasa da ilk sırada (LIEN → LEN, LINE değil)', () => {
  const base = suggest(IDX, 'LIEN');
  assert.equal(base[0].text, 'LINE'); // uzaklık 1, aynı uzunluk
  assert.ok(base.some((s) => s.text === 'LEN'));
  const mem = { LIEN: { to: 'LEN', n: 3 } };
  const r = preferLearned(base, IDX, 'LIEN', mem);
  assert.equal(r[0].text, 'LEN'); assert.equal(r[0].learned, true); assert.equal(r[0].tier, TIER.correct);
  assert.equal(r.filter((s) => s.target === r[0].target).length, 1);
  assert.equal(r.length, base.length);
  // seçilince sayaç LEN için artar (LINE'a sıfırlanmaz)
  assert.deepEqual(learnCorrection(mem, 'LIEN', r[0].text).mem.LIEN, { to: 'LEN', n: 4 });
  // öneki korur; eşik altında / AutoCorrect kapalı / bilinen girdi: liste değişmez
  assert.equal(preferLearned(suggest(IDX, '_LIEN'), IDX, '_LIEN', mem)[0].text, '_LEN');
  assert.equal(preferLearned(base, IDX, 'LIEN', { LIEN: { to: 'LEN', n: 2 } }), base);
  assert.equal(preferLearned(base, IDX, 'LIEN', mem, { options: { ...defaultSearchOptions(), autocorrect: false } }), base);
  const l = suggest(IDX, 'LINE');
  assert.equal(preferLearned(l, IDX, 'LINE', { LINE: { to: 'LEN', n: 9 } }), l);
  // hedef listede yoksa dizinden eklenir; dizinde de yoksa liste aynı kalır
  const far = preferLearned(base, IDX, 'LIEN', { LIEN: { to: 'ZZTOP', n: 3 } });
  assert.equal(far[0].target, 'lisp:ZZTOP'); assert.equal(far[0].text, 'ZZTOP');
  assert.equal(preferLearned(base, IDX, 'LIEN', { LIEN: { to: 'YOKKOMUT', n: 3 } }), base);
  assert.equal(preferLearned(base, IDX, 'LIEN', { LIEN: { to: 'OSMODE', n: 3 } }, { mode: 31 }), base); // değişkenler hariç
});

test('gecikmeli liste: satır içi eklenen seçili kuyruk çıkarılınca yazılan karşılaştırılır', () => {
  assert.equal(typedPart('LINE', 2, 4), 'LI'); // LI|NE
  assert.equal(typedPart('LIM', 3, 3), 'LIM'); // eski "LI" listesi LIM için kullanılmaz
  assert.equal(typedPart('  LIM ', 0, 0), 'LIM');
  assert.equal(typedPart('LINE', 1, 2), 'LINE'); // seçim sonda değil
  assert.equal(typedPart(undefined), '');
});

test('ayarlar: INPUTSEARCHOPTIONS kaydı doğrulanır, eksik alan varsayılan', () => {
  const d = defaultSearchOptions();
  assert.deepEqual(normalizeSearchOptions(null), d);
  assert.deepEqual(normalizeSearchOptions({ autocorrect: 'evet', correctAfter: 99, limit: 1 }), d);
  const o = normalizeSearchOptions({ autocorrect: false, correctAfter: 5, layers: false, limit: 20 });
  assert.equal(o.autocorrect, false); assert.equal(o.correctAfter, 5); assert.equal(o.layers, false); assert.equal(o.limit, 20); assert.equal(o.blocks, true);
  assert.equal(AUTOCOMPLETEMODE_DEFAULT, 15); // AutoCAD ilk değeri
  assert.deepEqual({ ...AC }, { ON: 1, APPEND: 2, LIST: 4, ICONS: 8, NOSYSVARS: 16, DELAY: 32 });
  assert.equal(d.midstring, true);
  assert.equal(normalizeSearchOptions({ midstring: false }).midstring, false);
});

test('kullanım sayıları ve geçmiş: kayıt doğrulama, en yeni başta, tekrarı başa taşı, sınır', () => {
  let u = bumpUsage({}, 'line'); u = bumpUsage(u, 'line'); u = bumpUsage(u, 'circle');
  assert.deepEqual(u, { line: 2, circle: 1 });
  assert.deepEqual(parseUsage('{"line":3,"x":-1,"y":"a"}'), { line: 3 });
  assert.deepEqual(parseUsage('['), {});
  let h = pushHistory([], 'L'); h = pushHistory(h, 'C'); h = pushHistory(h, 'L'); h = pushHistory(h, '  ');
  assert.deepEqual(h, ['L', 'C']);
  assert.equal(pushHistory(['a', 'b', 'c'], 'd', 3).length, 3);
  assert.deepEqual(parseHistory('["L", 5, "", "C"]'), ['L', 'C']);
  assert.deepEqual(parseHistory('{'), []);
  // Yukarı: daha eski; Aşağı: daha yeni; -1 düzenlenen satır
  assert.equal(historyStep(['a', 'b'], -1, 1), 0);
  assert.equal(historyStep(['a', 'b'], 1, 1), 1);
  assert.equal(historyStep(['a', 'b'], 0, -1), -1);
  assert.equal(historyStep(['a', 'b'], -1, -1), -1);
  assert.equal(historyStep([], -1, 1), -1);
});

test('geçmiş penceresi satırları ve günlük biçimi', () => {
  const lines = [];
  for (let i = 0; i < 12; i++) pushLine(lines, { text: 'satır ' + i, kind: 'line' }, 10);
  assert.equal(lines.length, 10); assert.equal(lines[0].text, 'satır 2');
  pushLine(lines, { text: 'ÇİZGİ — Sonraki noktayı belirtin: 10,10', kind: 'input' }, 10);
  assert.deepEqual(searchLines(lines, 'cizgi'), [9]);
  assert.deepEqual(searchLines(['a', 'B'], 'b'), [1]);
  assert.deepEqual(searchLines(lines, ''), []);
  assert.equal(promptLine('Komut:', ' L '), 'Komut: L');
  assert.equal(promptLine('Komut:', ''), 'Komut:');
  assert.equal(promptLine('', 'x'), 'x');
  assert.equal(logHeader(new Date(2026, 11, 22, 9, 5, 7), 'pano.dwg'), '[ VoltCAD - 22.12.2026 09:05:07 - pano.dwg ]');
  assert.equal(logHeader(new Date(2026, 0, 1), 'a\nb'), '[ VoltCAD - 01.01.2026 00:00:00 - a b ]');
  assert.equal(logBaseName('C:\\proje\\..\\kat:1$.dwg'), 'kat_1_');
  assert.equal(logBaseName('/x/y/plan.DXF'), 'plan');
  assert.equal(logBaseName('...'), 'Drawing1');
  assert.equal(LOG.safeBase('C:\\proje\\..\\kat:1$.dwg'), logBaseName('C:\\proje\\..\\kat:1$.dwg')); // iki taraf aynı ad
});

test('cmdlog deposu: yalnız logs klasörüne ekler, yol veremez, büyüyünce .old.log döndürür', () => {
  const root = path.join(tmpDir('vc-cmdlog-'), 'logs');
  const st = LOG.createLogStore({ fs, root, maxFile: 64 });
  let r = st.append({ name: 'C:\\x\\pano.dwg', text: 'Komut: L\n' });
  assert.equal(r.file, 'pano.log');
  assert.equal(fs.readFileSync(path.join(root, 'pano.log'), 'utf8'), 'Komut: L\r\n');
  st.append({ name: 'pano.dwg', text: 'ikinci\n' });
  assert.equal(fs.readFileSync(path.join(root, 'pano.log'), 'utf8'), 'Komut: L\r\nikinci\r\n');
  r = st.append({ name: '../../../etc/passwd', text: 'x' });
  assert.equal(r.file, 'passwd.log');
  assert.ok(fs.existsSync(path.join(root, 'passwd.log')));
  assert.deepEqual(fs.readdirSync(path.dirname(root)), ['logs']); // klasör dışına yazılmadı
  assert.throws(() => st.append({ name: 'a', text: '' }), /geçersiz/);
  st.append({ name: 'pano', text: 'y'.repeat(60) });
  assert.ok(fs.existsSync(path.join(root, 'pano.old.log')));
  assert.equal(fs.readFileSync(path.join(root, 'pano.log'), 'utf8'), 'y'.repeat(60));
  assert.deepEqual(st.info(), { dir: root });
});

test('cmdlog IPC ad alanı: hub ile yüklenir, uygulama çerçevesinden çağrılır, şema dışı yük reddedilir', async () => {
  const ud = tmpDir('vc-cmdlog-ud-');
  const handlers = {};
  const hub = createHub({ handle: appIpc(handlers) }, { userData: () => ud, app: { on() {} } }, { log: () => {}, isTrustedSender: () => true });
  assert.ok(hub.loadDir(path.join(HERE, '..', 'electron', 'ipc')).includes('cmdlog'));
  assert.deepEqual(hub.methods('cmdlog').sort(), ['append', 'info']);
  hub.attach();
  const call = (m, p) => handlers['vc:call']({}, 'cmdlog', m, p);
  const info = await call('info', null);
  assert.equal(info.value.dir, path.join(ud, 'logs'));
  assert.equal((await call('append', { name: 'a', text: 5 })).code, 'SCHEMA');
  assert.equal((await call('append', { name: 'a', text: 'x'.repeat(LOG.MAX_APPEND + 1) })).code, 'SCHEMA');
  assert.equal((await call('append', { text: 'x' })).code, 'SCHEMA');
  const ok = await call('append', { name: 'pano.dwg', text: 'Komut: LINE\n' });
  assert.equal(ok.ok, true); assert.equal(ok.value.file, 'pano.log');
  assert.equal(fs.readFileSync(path.join(ud, 'logs', 'pano.log'), 'utf8'), 'Komut: LINE\r\n');
  assert.ok(fs.readFileSync(path.join(HERE, '..', 'electron', 'main.cjs'), 'utf8').includes("require('./ipc/cmdlog.cjs')"));
});

test('arayüz modülü: komutlar ve değişkenler kayıtlı, main.js eski otomatik tamamlamayı taşımıyor', async () => {
  const { registry } = await import('../src/ext-api.js');
  await import('../src/ext/cmdline.js');
  const { SYSVARS } = await import('../src/sysvars.js');
  for (const [a, n] of [['INPUTSEARCHOPTIONS', 'inputsearchoptions'], ['TEXTSCR', 'textscr'], ['GRAPHSCR', 'graphscr'], ['COPYHIST', 'copyhist'], ['LOGFILEON', 'logfileon'], ['LOGFILEOFF', 'logfileoff']]) {
    assert.equal(registry.commands[a], n); assert.equal(typeof registry.actions[n], 'function');
  }
  for (const v of ['AUTOCOMPLETEMODE', 'AUTOCOMPLETEDELAY', 'CLIPROMPTLINES', 'CMDINPUTHISTORYMAX', 'LOGFILEMODE', 'LOGFILEPATH', 'LOGFILENAME']) assert.ok(SYSVARS.has(v), v);
  assert.equal(SYSVARS.get('AUTOCOMPLETEMODE'), 15);
  assert.throws(() => SYSVARS.set('AUTOCOMPLETEMODE', 64));
  assert.throws(() => SYSVARS.set('LOGFILEPATH', 'C:\\Windows'));
  const main = fs.readFileSync(path.join(HERE, '..', 'src', 'main.js'), 'utf8');
  assert.ok(!/acBox|updateAutocomplete|cmdHistory/.test(main));
  assert.ok(main.includes('app.cmdline?.keydown(e)') && main.includes('app.cmdline.accept()'));
});
