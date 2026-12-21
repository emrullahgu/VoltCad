// Ü0 güvenlik Y-3: .lsp / .scr onaysız çalışmaz, kütüphaneye otomatik yüklemesiz eklenir, betikten kaydetme sorulur
// (src/lispguard.js saf mantık, src/ext-api.js lispOpenAllowed, src/ext/pluginhost.js lispOpenGuard, src/main.js çağıranlar)
// ve belge düzeyinde bırakma engeli (Y-1, src/dropguard.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as G from '../src/lispguard.js';
import * as E from '../src/ext-api.js';
import { CommandEngine } from '../src/cmdengine.js';
import { dropDecision, installDropGuard, isEditable, carriesFiles } from '../src/dropguard.js';

const src = (f) => fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
const quiet = async (fn) => { const w = console.warn; console.warn = () => {}; try { return await fn(); } finally { console.warn = w; } };

test('decideExecOpen: SECURELOAD 0 yükler, güvenilir özet yükler, 1 sorar, 2 engeller', () => {
  assert.equal(G.decideExecOpen({ secureload: 0, hash: 'h' }), 'load');
  assert.equal(G.decideExecOpen({ secureload: 1, hash: 'h', trusted: ['h'] }), 'load');
  assert.equal(G.decideExecOpen({ secureload: 2, hash: 'h', trusted: new Set(['h']) }), 'load');
  assert.equal(G.decideExecOpen({ secureload: 1, hash: 'h', trusted: ['x'] }), 'ask');
  assert.equal(G.decideExecOpen({ secureload: 2, hash: 'h', trusted: [] }), 'block');
  assert.equal(G.decideExecOpen({}), 'ask', 'varsayılan SECURELOAD 1');
  assert.equal(G.decideExecOpen({ secureload: 1, hash: '', trusted: [''] }), 'ask', 'boş özet güvenilir sayılmaz');
});

test('decideExecOpen: TRUSTEDPATHS içindeki dosya SECURELOAD 1 ve 2\'de sorulmadan yüklenir (AutoCAD)', () => {
  assert.equal(G.decideExecOpen({ secureload: 1, hash: 'h', trusted: [], inTrustedPath: true }), 'load', 'SECURELOAD 1: güvenilir konum sorulmaz');
  assert.equal(G.decideExecOpen({ secureload: 2, hash: 'h', trusted: [], inTrustedPath: true }), 'load', 'SECURELOAD 2: güvenilir konum yüklenir');
  assert.equal(G.decideExecOpen({ secureload: 1, hash: 'h', trusted: [], inTrustedPath: false }), 'ask');
  assert.equal(G.decideExecOpen({ secureload: 2, hash: 'h', trusted: [], inTrustedPath: false }), 'block');
  assert.equal(G.decideExecOpen({ secureload: 2, hash: 'h', trusted: [], inTrustedPath: 'evet' }), 'block', 'yalnız true kabul edilir');
});

test('execInTrustedPath: dosyanın klasörü TRUSTEDPATHS ile denetlenir', () => {
  const tp = 'C:\\Firma\\LISP\\...;D:\\Betikler;/home/u/lisp';
  assert.equal(G.execInTrustedPath('C:\\Firma\\LISP\\yeni.lsp', tp), true, 'klasörün kendisi');
  assert.equal(G.execInTrustedPath('c:/firma/lisp/alt/x.lsp', tp), true, '"\\..." alt klasörü kapsar, harf duyarsız');
  assert.equal(G.execInTrustedPath('D:\\Betikler\\toplu.scr', tp), true);
  assert.equal(G.execInTrustedPath('D:\\Betikler\\alt\\toplu.scr', tp), false, '"\\..." yoksa alt klasör kapsanmaz');
  assert.equal(G.execInTrustedPath('/home/u/lisp/a.lsp', tp), true);
  assert.equal(G.execInTrustedPath('C:\\Indirilenler\\yeni.lsp', tp), false, 'listede olmayan klasör');
  assert.equal(G.execInTrustedPath('C:\\FirmaDegil\\LISP\\x.lsp', tp), false, 'önek çakışması');
  assert.equal(G.execInTrustedPath('C:\\Firma\\LISP\\..\\..\\Kotu\\x.lsp', tp), false, '".." kaçışı');
  assert.equal(G.execInTrustedPath('yeni.lsp', tp), false, 'yol yok (tarayıcı)');
  assert.equal(G.execInTrustedPath(null, tp), false);
  assert.equal(G.execInTrustedPath('', tp), false);
  assert.equal(G.execInTrustedPath('C:\\Firma\\LISP\\', tp), false, 'dosya adı yok');
  assert.equal(G.execInTrustedPath('C:\\Firma\\LISP\\yeni.lsp', ''), false, 'TRUSTEDPATHS boş');
  assert.equal(G.execInTrustedPath('C:\\Firma\\LISP\\yeni.lsp', [{ path: 'c:/firma/lisp', recursive: false }]), true, 'ayrıştırılmış girdiler');
});

test('scriptPreview: ilk satırlar, kalan sayısı, QSAVE / SAVE ve LISP uyarıları', () => {
  const p = G.scriptPreview('LINE\r\n0,0\r\n100,0\r\n\r\nQSAVE\r\n\r\n', 3);
  assert.equal(p.text, 'LINE\n0,0\n100,0');
  assert.equal(p.total, 5, 'sondaki boş satırlar sayılmaz');
  assert.equal(p.more, 2);
  assert.equal(p.saves, true);
  assert.equal(p.lisp, false);
  assert.equal(G.scriptPreview('_.qsave').saves, true);
  assert.equal(G.scriptPreview('-SAVEAS\n2018\nC:\\x.dwg').saves, true);
  assert.equal(G.scriptPreview('(command "_QSAVE")').saves, true);
  assert.equal(G.scriptPreview('(setq a 1)\nLINE 0,0 1,1 ').lisp, true);
  assert.equal(G.scriptPreview('SAVETIME\nLAYER\nSAVEFILEPATH').saves, false, 'benzer adlı komutlar kaydetme sayılmaz');
  assert.equal(G.scriptPreview('x'.repeat(500)).text.length, 201, 'uzun satır kırpılır');
  assert.equal(G.scriptPreview('').total, 1);
  assert.equal(G.scriptPreview(null).text, '');
  assert.equal(G.lispSaves('(defun c:x () (command "QSAVE"))'), true);
  assert.equal(G.lispSaves('(defun c:x () (princ))'), false);
});

test('libUpsert: yeni LISP kaydı otomatik yüklemeye eklenmez; var olanın seçimi korunur', () => {
  const lib0 = [{ name: 'a.lsp', code: '1', autoload: true, time: 1 }, { name: 'b.lsp', code: '2', autoload: false, time: 1 }];
  const l1 = G.libUpsert(lib0, 'yeni.lsp', '(princ)', 5);
  assert.deepEqual(l1.at(-1), { name: 'yeni.lsp', code: '(princ)', autoload: false, time: 5 });
  assert.equal(lib0.length, 2, 'girdi değişmez');
  const l2 = G.libUpsert(l1, 'a.lsp', '(new)', 6);
  assert.deepEqual(l2[0], { name: 'a.lsp', code: '(new)', autoload: true, time: 6 });
  assert.equal(G.libUpsert(l2, 'b.lsp', 'x', 7)[1].autoload, false);
  assert.equal(G.libUpsert(null, 'c.lsp', 'x', 1)[0].autoload, false);
  assert.equal(G.libUpsert([{ name: 'd.lsp', autoload: 'evet' }], 'd.lsp', 'x', 1)[0].autoload, false, 'yalnız gerçek true korunur');
});

test('createSaveGate: oturum izni yalnız bellekte', () => {
  const g = G.createSaveGate();
  assert.equal(g.allowed, false);
  g.allowSession();
  assert.equal(g.allowed, true);
  g.reset();
  assert.equal(g.allowed, false);
  assert.equal(G.createSaveGate().allowed, false, 'her oturum kendi kapısı');
});

test('ext-api lispOpenAllowed: koruyucu yoksa RET; biri reddeder ya da hata verirse RET', async () => {
  const saved = E.registry.lispOpenGuards.splice(0);
  try {
    assert.equal(await quiet(() => E.registry.lispOpenAllowed({ kind: 'lsp', name: 'a.lsp', code: '(princ)' })), false, 'güvenli varsayılan');
    const seen = [];
    const off = E.registerLispOpenGuard(async (r) => { seen.push(r.kind); return true; });
    assert.equal(await E.lispOpenAllowed({ kind: 'scr', name: 'a.scr', code: 'LINE' }), true);
    assert.deepEqual(seen, ['scr']);
    E.registerLispOpenGuard(() => { throw new Error('bozuk'); });
    assert.equal(await quiet(() => E.lispOpenAllowed({ kind: 'save' })), false);
    E.registry.lispOpenGuards.length = 0;
    E.registerLispOpenGuard(() => false);
    assert.equal(await E.lispOpenAllowed(null), false);
    off();
    assert.throws(() => E.registerLispOpenGuard(null), /fn gerekli/);
  } finally { E.registry.lispOpenGuards.length = 0; E.registry.lispOpenGuards.push(...saved); }
});

test('pluginhost lispOpenGuard (DOM yok): güvenilmeyen LISP / betik ve betikten kayıt reddedilir; SECURELOAD=2 engeller', async () => {
  const PH = await import('../src/ext/pluginhost.js');
  assert.ok(E.registry.lispOpenGuards.includes(PH.lispOpenGuard), 'koruyucu kayıtlı');
  const toasts = [];
  E.setHost({ doc: { emit() {} }, editor: {}, toast: (m, err) => toasts.push([m, !!err]) });
  // varsayılan SECURELOAD=1: soru sorulamaz → yüklenmez
  assert.equal(await PH.lispOpenGuard({ kind: 'lsp', name: 'hesap.lsp', code: '(command "QSAVE")' }), false);
  assert.equal(await PH.lispOpenGuard({ kind: 'scr', name: 'toplu.scr', code: 'ERASE ALL\n\nQSAVE' }), false);
  assert.equal(await PH.lispOpenGuard({ kind: 'save', name: 'pano.dxf', path: 'C:\\proje\\pano.dxf' }), false);
  assert.equal(await PH.lispOpenGuard({ kind: 'bilinmeyen', name: 'x' }), false);
  assert.equal(await PH.lispOpenGuard(null), false);
  assert.equal(await E.registry.lispOpenAllowed({ kind: 'lsp', name: 'hesap.lsp', code: '(princ)' }), false, 'ext-api üzerinden de');
  assert.equal(toasts.length, 0, 'SECURELOAD=1: engel iletisi yok (soru sorulur)');
});

test('CommandEngine: QSAVE / SAVE onay sorusunu bekler; ret çizimi kaydetmez', async () => {
  const order = [];
  let allow = false;
  const app = { save: async () => { order.push('soru'); await new Promise((r) => setTimeout(r, 5)); if (allow) order.push('kaydedildi'); return allow; } };
  const eng = new CommandEngine({ doc: {}, editor: {}, app, runLispCommand: async (n) => { order.push('komut:' + n); return true; } });
  await eng.run(['QSAVE', 'SONRAKI']);
  assert.deepEqual(order, ['soru', 'komut:SONRAKI'], 'ret: kayıt yok, betik sürer; soru beklenir');
  order.length = 0; allow = true;
  await eng.run(['_.SAVE', 'SONRAKI']);
  assert.deepEqual(order, ['soru', 'kaydedildi', 'komut:SONRAKI']);
});

test('kaynak: main.js .lsp / .scr açılışını ve betikten kaydı koruyucudan geçirir; yeni kayıt autoload:false', () => {
  const m = src('main.js');
  assert.match(m, /if \(ext === 'lsp'\) \{ const code = text\(\); if \(!\(await EXT\.lispOpenAllowed\(\{ kind: 'lsp', name, code, path \}\)\)\)/);
  assert.match(m, /if \(ext === 'scr'\) \{ const code = text\(\); if \(!\(await EXT\.lispOpenAllowed\(\{ kind: 'scr', name, code, path \}\)\)\)/);
  assert.ok(!/ext === 'lsp'\) return loadLispFile/.test(m), 'onaysız yol kalmadı');
  assert.ok(!/ext === 'scr'\) return runScript/.test(m));
  assert.match(m, /app\.save = async \(\) => \{\n\s+if \(!\(await EXT\.lispOpenAllowed\(\{ kind: 'save'/);
  assert.match(m, /setLispLib\(libUpsert\(/);
  assert.ok(!/autoload: i >= 0 \? lib\[i\]\.autoload : true/.test(m), 'yeni kayıt artık autoload:true değil');
  // açılışta otomatik yükleme koruyucusu (SECURELOAD) yerinde
  assert.match(m, /f\.autoload && await EXT\.lispAutoloadAllowed\(f\.name, f\.code\)/);
  assert.match(src('cmdengine.js'), /case 'QSAVE': case 'SAVE': await this\.host\.app\?\.save\?\.\(\)/);
  assert.match(src('boot.js'), /installDropGuard\(\);/);
});

// ---------------------------------------------------------------- Y-1: belge düzeyinde bırakma engeli
function dt(types = [], files = []) { return { types, files, dropEffect: 'copy' }; }
function ev(type, { target = { tagName: 'DIV' }, data = dt(['Files'], [{ name: 'kotu.html' }]), prevented = false } = {}) {
  return { type, target, dataTransfer: data, defaultPrevented: prevented, preventDefault() { this.defaultPrevented = true; this.calls = (this.calls || 0) + 1; } };
}

test('dropDecision: işlenmemiş dosya bırakma durdurulur; uygulama işlediyse ve metin kutusuna düz metin serbest', () => {
  assert.equal(dropDecision(ev('drop')), 'block', 'kenar çubuğuna bırakılan HTML dosyası');
  assert.equal(dropDecision(ev('drop', { data: dt(['text/uri-list']) })), 'block', 'bağlantı bırakma da gezinmeye yol açar');
  assert.equal(dropDecision(ev('drop', { prevented: true })), 'pass', 'tuval / palet işledi');
  assert.equal(dropDecision(ev('drop', { target: { tagName: 'TEXTAREA' }, data: dt(['text/plain']) })), 'pass');
  assert.equal(dropDecision(ev('drop', { target: { tagName: 'INPUT', type: 'text' }, data: dt(['text/plain']) })), 'pass');
  assert.equal(dropDecision(ev('drop', { target: { tagName: 'TEXTAREA' } })), 'block', 'metin kutusuna DOSYA bırakma da gezinir');
  assert.equal(dropDecision(ev('drop', { target: { tagName: 'INPUT', type: 'file' } })), 'pass', 'dosya seçici kendisi işler');
  assert.equal(dropDecision(ev('drop', { target: { tagName: 'INPUT', type: 'checkbox' }, data: dt(['text/plain']) })), 'block');
  assert.equal(dropDecision(ev('drop', { target: { tagName: 'DIV', isContentEditable: true }, data: dt(['text/plain']) })), 'pass');
  assert.equal(dropDecision(null), 'pass');
  assert.equal(isEditable(null), false);
  assert.equal(carriesFiles({ types: [], files: [{}] }), true);
  assert.equal(carriesFiles({ get types() { throw new Error('x'); } }), true, 'okunamayan veri güvenli tarafta');
  assert.equal(carriesFiles(null), false);
});

test('installDropGuard: pencereye bir kez kurulur; dragover/drop durdurulur, dropEffect none; kaldırılabilir', () => {
  const L = {};
  const win = { addEventListener: (n, f) => { (L[n] ||= []).push(f); }, removeEventListener: (n, f) => { L[n] = (L[n] || []).filter((x) => x !== f); } };
  const off = installDropGuard(win);
  assert.equal(installDropGuard(win), off, 'ikinci kurulum aynı');
  assert.equal(L.dragover.length, 1);
  const over = ev('dragover');
  L.dragover[0](over);
  assert.equal(over.defaultPrevented, true);
  assert.equal(over.dataTransfer.dropEffect, 'none', 'imleç "bırakılamaz"');
  const drop = ev('drop');
  L.drop[0](drop);
  assert.equal(drop.defaultPrevented, true, 'tarayıcı dosyaya gezinmez');
  const handled = ev('drop', { prevented: true });
  L.drop[0](handled);
  assert.equal(handled.calls, undefined, 'uygulamanın işlediği bırakmaya dokunulmaz');
  const text = ev('drop', { target: { tagName: 'TEXTAREA' }, data: dt(['text/plain']) });
  L.drop[0](text);
  assert.equal(text.defaultPrevented, false, 'metin kutusuna metin bırakma çalışır');
  off();
  assert.equal(L.dragover.length + L.drop.length + L.dragenter.length, 0);
  assert.equal(typeof installDropGuard(null), 'function');
});
