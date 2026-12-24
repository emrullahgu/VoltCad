import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as P from '../src/palettes.js';
import { CadDocument } from '../src/document.js';
import { Lisp, PAUSE } from '../src/lisp.js';
import { CommandEngine } from '../src/cmdengine.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { ACI } from '../src/colors.js';
import { ezdxfPython, tmpDir } from './_env.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);

// ---------------------------------------------------------------- makro ayrıştırma
test('makro: tek sözcük, LISP (çok satır / aynı satırda iki ifade), betik satırı, açıklama', () => {
  const r = P.parseMacro('; açıklama\n\nL\n(setq a 1) (princ a)\n(defun c:x ()\n  (princ "a)")\n)\nRECTANG 0,0 420,297\n');
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.steps.map((s) => s.t), ['word', 'lisp', 'lisp', 'lisp', 'script']);
  assert.equal(r.steps[0].text, 'L');
  assert.equal(r.steps[1].src, '(setq a 1)');
  assert.equal(r.steps[2].src, '(princ a)');
  assert.equal(r.steps[3].src, '(defun c:x ()\n  (princ "a)")\n)'); // dize içindeki ")" sayılmaz
  assert.equal(r.steps[3].line, 5);
  assert.deepEqual(r.steps[4].tokens, ['RECTANG', '0,0', '420,297']);
  assert.equal(r.steps[4].line, 8);
});

test('makro: betik belirteçleri — çift boşluk = Enter, \\ = duraklama, tırnaklı metin, satır içi LISP', () => {
  const s = P.parseMacro('TEXT 0,0 2.5 0 "Ana  pano"').steps[0];
  assert.deepEqual(s.tokens, ['TEXT', '0,0', '2.5', '0', 'Ana  pano']);
  assert.deepEqual(P.parseMacro('CIRCLE \\ 50').steps[0].tokens, ['CIRCLE', { pause: true }, '50']);
  assert.deepEqual(P.parseMacro('MOVE L  0,0 10,0').steps[0].tokens, ['MOVE', 'L', '', '0,0', '10,0']);
  const l = P.parseMacro('CIRCLE (list 0 0) 5').steps[0].tokens;
  assert.deepEqual(l, ['CIRCLE', { lisp: '(list 0 0)' }, '5']);
  assert.deepEqual(P.parseMacro('TEXT 0,0 2.5 0 "a ""b"""').steps[0].tokens.at(-1), 'a "b"');
});

test('makro: AutoCAD CUI biçimi (^C^C, ; = Enter, \\ = duraklama)', () => {
  let r = P.parseMacro('^C^C_LINE;0,0;100,0;;');
  assert.deepEqual(r.steps, [{ t: 'cancel', line: 1 }, { t: 'script', tokens: ['_LINE', '0,0', '100,0', ''], line: 1 }]);
  r = P.parseMacro('^C^C_circle \\_d \\');
  assert.deepEqual(r.steps[1].tokens, ['_circle', { pause: true }, '_d', { pause: true }]);
  r = P.parseMacro('^C^C_PLINE;');                  // yalnız komut → etkileşimli
  assert.deepEqual(r.steps[1], { t: 'word', text: 'PLINE', line: 1 });
  r = P.parseMacro('^C^C(command "ZOOM" "E")');
  assert.deepEqual(r.steps.map((x) => x.t), ['cancel', 'lisp']);
  assert.equal(P.parseMacro('^P^C^C_LINE').steps.length, 2);
});

test('makro: *^C^C yineleme ve $M= (DIESEL) adımı', () => {
  let r = P.parseMacro('*^C^C_LINE');
  assert.equal(r.repeat, true); assert.deepEqual(r.steps.map((x) => x.t), ['cancel', 'word']);
  assert.equal(P.parseMacro('^C^C_LINE').repeat, false);
  assert.match(P.describeMacro('*^C^C_LINE').steps.at(-1), /yinele/);
  r = P.parseMacro("^C^C$M=$(if,$(getvar,orthomode),'_orthomode;0,'_orthomode;1)");
  assert.deepEqual(r.steps.map((x) => x.t), ['cancel', 'diesel']);
  const env = { getvar: () => '1' };
  assert.deepEqual(P.expandDieselStep(r.steps[1], env).map((x) => x.tokens), [["'_orthomode", '0']]);
  const evil = P.parseMacro('^C^C-LAYER;S;$M=$(getvar,dwgname);;').steps[1];
  assert.deepEqual(P.expandDieselStep(evil, { getvar: () => 'a;ERASE' })[0].tokens.slice(0, 4), ['-LAYER', 'S', 'a', 'ERASE'], 'boşluk da ayırıcıdır; ayrı komut satırı oluşmaz');
  assert.throws(() => P.expandDieselStep(P.parseMacro('$M=$(getvar,dwgname)').steps[0], { getvar: () => '(startapp)' }), /LISP/);
});

test('makro: hatalar satır numarasıyla bildirilir', () => {
  assert.deepEqual(P.parseMacro('L\n(foo').errors, [{ line: 2, msg: 'kapanmamış parantez' }]);
  assert.equal(P.parseMacro('(princ "abc)').errors[0].msg, 'kapanmamış tırnak (")');
  assert.match(P.parseMacro('LINE\n*^C^CLINE').errors[0].msg, /ilk satırda/);
  assert.match(P.parseMacro('$P1=*').errors[0].msg, /menü ifadeleri/);
  assert.match(P.parseMacro('$M=$(getvar,clayer').errors[0].msg, /parantez/);
  assert.match(P.parseMacro('\\').errors[0].msg, /komut adıyla/);
  assert.match(P.parseMacro('TEXT 0,0 1 0 "abc').errors[0].msg, /tırnak/);
  assert.equal(P.describeMacro('PL\n(x').errors[0], 'satır 2: kapanmamış parantez');
});

test('makro: değer girişi tanıma (etkin komuta gönderilecek)', () => {
  for (const w of ['0,0', '@100<90', '250', '-5.5,3', '*0,0', '@*10,0', '.5']) assert.ok(P.isValueWord(w), w);
  for (const w of ['L', 'PL', 'symbol:VC_SPOT', 'A90', '-LAYER']) assert.ok(!P.isValueWord(w), w);
});

// ---------------------------------------------------------------- makrolar gerçek LISP + betik motoruyla
function engineHost() {
  const doc = new CadDocument();
  const editor = {
    currentLayer: '0', currentColor: 256, sel: new Set(),
    newEntityProps() { if (!doc.layers.has(this.currentLayer)) doc.addLayer(this.currentLayer); return { layer: this.currentLayer, colorIndex: this.currentColor, isVisible: true }; },
    defaultTextHeight: () => 2.5, tol: () => 0.5, selectionChanged() {}, hitTest: () => null, boxSelect: () => [],
  };
  const out = [];
  const host = { doc, editor, print: (s) => out.push(s), getPoint: async () => null, getString: async () => null, getSelection: async () => [] };
  const lisp = new Lisp(host);
  const eng = new CommandEngine({ ...host, evalLisp: (s) => lisp.evalString(s), runLispCommand: (n) => lisp.runCommand(n) });
  host.command = (a) => eng.run(a);
  /** etkileşimsiz adımları çalıştırır (UI'daki çalıştırıcının LISP/betik kısmı); sözcük adımlarını döndürür */
  const run = async (text) => {
    const { steps, errors } = P.parseMacro(text);
    assert.deepEqual(errors, []);
    const words = [];
    for (const s of steps) {
      if (s.t === 'lisp') await lisp.evalString(s.src);
      else if (s.t === 'script') await eng.run(s.tokens.map((t) => (t?.pause ? PAUSE : t)));
      else if (s.t === 'word') words.push(s.text);
    }
    return words;
  };
  return { doc, editor, out, run };
}

test('varsayılan makrolar: A3 çerçevesi ISO 216 A3 = 420 × 297 mm, çizim birimine (INSUNITS) çevrilir', async () => {
  const a3 = P.defaultPalettes()[1].items.find((i) => i.id === 'd_a3');
  // mm → 420×297; m → 0,42×0,297; inç → 420/25,4 × 297/25,4; µm → 420000×297000; birimsiz → 1 birim = 1 mm (uyarıyla)
  for (const [units, w, hh] of [[4, 420, 297], [6, 0.42, 0.297], [1, 420 / 25.4, 297 / 25.4], [13, 420000, 297000], [0, 420, 297]]) {
    const { doc, out, run } = engineHost();
    doc.units = units;
    await run(a3.macro);
    const e = [...doc.items.values()].map((it) => it.e).find((x) => x.type === 'LWPOLYLINE');
    assert.ok(e && (e.flag & 1), 'INSUNITS ' + units);
    const v = e.vertices.map((p) => [p.x, p.y]);
    assert.deepEqual(v[0], [0, 0]);
    close(v[2][0], w, 1e-9 * w); close(v[2][1], hh, 1e-9 * hh);
    assert.equal(/1 birim = 1 mm/.test(out.join('')), units === 0, 'birimsiz uyarısı ' + units);
  }
});

test('varsayılan makrolar: "Linye çiz" — LISP katmanı oluşturur (ACI 1), betik geçerli yapar, PL etkileşimli kalır', async () => {
  const { doc, editor, run } = engineHost();
  const linye = P.defaultPalettes()[0].items.find((i) => i.id === 'd_linye');
  const words = await run(linye.macro);
  assert.equal(editor.currentLayer, 'E-LINYE');
  assert.equal(doc.layers.get('E-LINYE').color, ACI[1]);
  assert.deepEqual(words, ['PL']);
  // ikinci çalıştırmada mevcut katmanın rengi değiştirilmez
  doc.layers.get('E-LINYE').color = '#123456'; editor.currentLayer = '0';
  await run(linye.macro);
  assert.equal(doc.layers.get('E-LINYE').color, '#123456');
  assert.equal(editor.currentLayer, 'E-LINYE');
});

test('varsayılan makrolar: nesne sayısı LISP makrosu', async () => {
  const { doc, out, run } = engineHost();
  doc.addEntities('x', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 0 } }, { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 0, y: 1 } }]);
  await run(P.defaultPalettes()[1].items.find((i) => i.id === 'd_sayi').macro);
  assert.match(out.join(''), /Çizimdeki nesne sayısı: 2/);
  const { out: out2, run: run2 } = engineHost();
  await run2(P.defaultPalettes()[1].items.find((i) => i.id === 'd_sayi').macro);
  assert.match(out2.join(''), /nesne sayısı: 0/);
});

test('CUI makrosu betik motorunda: ^C^C_LINE;0,0;100,0;; tek çizgi', async () => {
  const { doc, run } = engineHost();
  await run('^C^C_LINE;0,0;100,0;;');
  const ls = [...doc.items.values()].map((it) => it.e).filter((e) => e.type === 'LINE');
  assert.equal(ls.length, 1);
  assert.deepEqual([ls[0].startPoint.x, ls[0].startPoint.y, ls[0].endPoint.x, ls[0].endPoint.y], [0, 0, 100, 0]);
});

// ---------------------------------------------------------------- varsayılanlar ve doğrulama
test('varsayılan paletler: "Elektrik" ve "Sık komutlar"; tüm öğeler geçerli, kimlikler benzersiz, makrolar hatasız', () => {
  const d = P.defaultPalettes();
  assert.deepEqual(d.map((p) => p.name), ['Elektrik', 'Sık komutlar']);
  const ids = new Set();
  for (const p of d) for (const it of p.items) {
    assert.ok(!ids.has(it.id), 'yinelenen kimlik ' + it.id); ids.add(it.id);
    const s = P.sanitizeItem(it, (w) => assert.fail(w));
    assert.deepEqual(s, it);
    if (it.kind === 'macro') assert.deepEqual(P.parseMacro(it.macro).errors, [], it.label);
  }
  assert.ok(d[0].items.some((i) => i.kind === 'symbol' && i.symbol === 'VC_PRIZ_TOPRAKLI'));
  assert.ok(d[0].items.some((i) => i.kind === 'preset' && i.layer === 'E-PRIZ' && i.layerColor === '#ff7f00'));
  assert.ok(d[1].items.some((i) => i.macro === 'PL'));
  // her çağrı yeni kopya
  d[0].items.length = 0;
  assert.ok(P.defaultPalettes()[0].items.length > 10);
});

test('öğe doğrulama: geçersiz tür/sembol/katman atılır, sayılar ve renkler sınırlanır', () => {
  const w = [];
  const warn = (x) => w.push(x);
  assert.equal(P.sanitizeItem({ kind: 'xyz' }, warn), null);
  assert.equal(P.sanitizeItem({ kind: 'symbol', symbol: 'YOK' }, warn), null);
  assert.equal(P.sanitizeItem({ kind: 'preset', layer: 'A/B' }, warn), null);
  assert.equal(P.sanitizeItem({ kind: 'macro', macro: '   ' }, warn), null);
  assert.equal(w.length, 4);
  const s = P.sanitizeItem({ kind: 'symbol', symbol: 'vc_spot' });
  assert.equal(s.symbol, 'VC_SPOT'); assert.equal(s.label, 'Spot / tavan armatürü');
  const pr = P.sanitizeItem({ kind: 'preset', layer: 'E-PRIZ', color: 999, layerColor: 'kırmızı' });
  assert.equal(pr.color, 256); assert.equal(pr.layerColor, '#ff7f00');
  assert.equal(P.sanitizeItem({ kind: 'preset', layer: 'X', color: '3' }).color, 3);
  const m = P.sanitizeItem({ kind: 'macro', macro: '\r\nPL\r\n', label: 'a\nb' });
  assert.equal(m.macro, '\nPL\n'); assert.equal(m.label, 'a b');
  assert.equal(P.sanitizeItem({ kind: 'macro', macro: 'L', id: '<script>' }).id.includes('<'), false);
});

test('depo: bozuk veri varsayılana döner, kayıt / okuma gidiş-dönüş, kota hatası bildirilir', () => {
  const mem = new Map();
  const st = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  let r = P.loadAll(st);
  assert.equal(r.store.palettes.length, 2); assert.deepEqual(r.warnings, []);
  r.store.palettes[0].name = 'Benim';
  const sc = [{ combo: 'Ctrl+Shift+X', label: 'Linye', macro: 'PL' }];
  assert.deepEqual(P.saveAll(st, r.store, sc), { ok: true });
  const r2 = P.loadAll(st);
  assert.equal(r2.store.palettes[0].name, 'Benim');
  assert.deepEqual(r2.shortcuts, sc);
  mem.set(P.STORAGE_KEYS.palettes, '{bozuk');
  const r3 = P.loadAll(st);
  assert.equal(r3.store.palettes[0].name, 'Elektrik');
  assert.match(r3.warnings[0], /bozuk/);
  const full = { getItem: () => null, setItem: () => { const e = new Error('exceeded the quota'); e.name = 'QuotaExceededError'; throw e; } };
  const s = P.saveAll(full, r.store, []);
  assert.equal(s.ok, false); assert.match(s.error, /doldu/);
});

test('dışa / içe aktarma: gidiş-dönüş, birleştirmede ad ve kimlik çakışması, değiştirme', () => {
  const store = P.defaultStore();
  const sc = [{ combo: 'Alt+P', label: 'Priz', itemId: 'd_vc_priz_topraklı'.replace('ı', 'i') }];
  const txt = P.exportPalettes(store, sc);
  const o = JSON.parse(txt);
  assert.equal(o.format, 'voltcad-palettes'); assert.equal(o.version, 1);
  const parsed = P.parsePaletteFile(txt);
  assert.equal(parsed.palettes.length, 2); assert.deepEqual(parsed.shortcuts, sc); assert.deepEqual(parsed.warnings, []);
  const merged = P.mergePalettes(store, parsed.palettes, 'merge');
  assert.deepEqual(merged.palettes.map((p) => p.name), ['Elektrik', 'Sık komutlar', 'Elektrik (2)', 'Sık komutlar (2)']);
  const allIds = merged.palettes.flatMap((p) => [p.id, ...p.items.map((i) => i.id)]);
  assert.equal(new Set(allIds).size, allIds.length);
  assert.ok(merged.idMap.d_vc_priz_toprakli && merged.idMap.d_vc_priz_toprakli !== 'd_vc_priz_toprakli');
  assert.equal(merged.active, store.active);
  const rep = P.mergePalettes(store, [parsed.palettes[1]], 'replace');
  assert.deepEqual(rep.palettes.map((p) => p.name), ['Sık komutlar']);
  assert.equal(rep.active, 'pal_sik');
  // tek palet nesnesi ve hatalı biçimler
  assert.equal(P.parsePaletteFile(JSON.stringify({ name: 'X', items: [{ kind: 'macro', macro: 'L' }] })).palettes[0].items.length, 1);
  assert.throws(() => P.parsePaletteFile('[]'), /palet dosyası değil/);
  assert.throws(() => P.parsePaletteFile('{'), /JSON/);
  const newer = P.parsePaletteFile(JSON.stringify({ format: 'voltcad-palettes', version: 9, palettes: [] }));
  assert.match(newer.warnings[0], /daha yeni/);
  // yalnız bir palet: kısayollar dahil edilmez
  const one = JSON.parse(P.exportPalettes(store, sc, { onlyId: 'pal_sik' }));
  assert.equal(one.palettes.length, 1); assert.equal(one.shortcuts, undefined);
});

test('yardımcılar: benzersiz ad, dizide taşıma, JSON güvenli kopya', () => {
  assert.equal(P.uniqueName('Palet', ['Palet', 'Palet (2)']), 'Palet (3)');
  assert.equal(P.uniqueName('Palet (2)', ['Palet (2)']), 'Palet (3)');
  assert.deepEqual(P.moveInArray([1, 2, 3], 0, 1), [2, 1, 3]);
  assert.deepEqual(P.moveInArray([1, 2, 3], 2, 1), [1, 2, 3]);
  assert.deepEqual(P.jsonSafe({ a: new Float64Array([1, 2]), f: () => 1, n: NaN, b: 3n, m: new Map() }), { a: [1, 2], n: 0, b: 3 });
  const cyc = {}; cyc.self = cyc;
  assert.throws(() => P.jsonSafe(cyc), /döngüsel/);
});

// ---------------------------------------------------------------- kısayollar
test('kısayol: olaydan ad (fiziksel harf tuşu), Meta = Ctrl, yalnız değiştirici = null', () => {
  assert.equal(P.comboFromEvent({ key: 'X', code: 'KeyX', ctrlKey: true, shiftKey: true }), 'Ctrl+Shift+X');
  assert.equal(P.comboFromEvent({ key: '≈', code: 'KeyX', altKey: true }), 'Alt+X');           // Alt yazılan karakteri değiştirse de
  assert.equal(P.comboFromEvent({ key: 'x', code: 'KeyX', metaKey: true }), 'Ctrl+X');
  assert.equal(P.comboFromEvent({ key: '!', code: 'Digit1', ctrlKey: true, shiftKey: true }), 'Ctrl+Shift+1');
  assert.equal(P.comboFromEvent({ key: 'i', code: 'Quote', ctrlKey: true }), 'Ctrl+İ');           // Türkçe Q: "i" tuşu
  assert.equal(P.comboFromEvent({ key: 'F9', code: 'F9' }), 'F9');
  assert.equal(P.comboFromEvent({ key: '+', code: 'NumpadAdd', ctrlKey: true }), 'Ctrl+Num+');
  assert.equal(P.comboFromEvent({ key: 'Shift', code: 'ShiftLeft', shiftKey: true }), null);
  assert.equal(P.comboFromEvent({ key: 'ArrowUp', code: 'ArrowUp', altKey: true }), 'Alt+Up');
});

test('kısayol: yazılı biçim ölçünlenir', () => {
  assert.equal(P.normalizeCombo(' shift + ctrl + x '), 'Ctrl+Shift+X');
  assert.equal(P.normalizeCombo('cmd+alt+f2'), 'Ctrl+Alt+F2');
  assert.equal(P.normalizeCombo('Ctrl++'), 'Ctrl+Plus');
  assert.equal(P.normalizeCombo('ctrl+num+'), 'Ctrl+Num+');
  assert.equal(P.normalizeCombo('Alt+boşluk'), 'Alt+Space');
  assert.equal(P.normalizeCombo('Ctrl+'), null);
  assert.equal(P.normalizeCombo('Ctrl+Shift'), null);
  assert.equal(P.normalizeCombo('Hyper+X'), null);
  assert.equal(P.normalizeCombo('Ctrl+XY'), null);
});

test('kısayol: mevcut VoltCAD / tarayıcı kısayolları, AltGr ve değiştiricisiz tuşlar reddedilir', () => {
  const bad = (c, re) => { const v = P.validateCombo(c); assert.equal(v.ok, false, c); assert.match(v.reason, re, c); };
  for (const c of ['Ctrl+S', 'Ctrl+Shift+S', 'Ctrl+O', 'Ctrl+P', 'Ctrl+Z', 'Ctrl+Shift+Z', 'Ctrl+Y', 'Ctrl+A', 'Ctrl+F', 'F3', 'F5', 'F7', 'F8', 'F10', 'F11', 'F12', 'Esc', 'Enter', 'Space', 'Del']) bad(c, /VoltCAD kısayolu/);
  for (const c of ['Ctrl+W', 'Ctrl+T', 'Ctrl+N', 'Ctrl+Tab', 'Ctrl+F5', 'Ctrl+R', 'Ctrl+C', 'Ctrl+V', 'Alt+F4', 'Alt+Left', 'Ctrl+4', 'Ctrl+Plus', 'Ctrl+-']) bad(c, /Tarayıcı/);
  // main.js harfi büyük/küçük ayırmadan denetler; gripsqp Ctrl+Shift+A = grup seçimi
  for (const c of ['Ctrl+Shift+A', 'Ctrl+Shift+O', 'Ctrl+Shift+P', 'Ctrl+Shift+F', 'Ctrl+Shift+Y']) bad(c, /VoltCAD kısayolu/);
  // Ü5.1 palet kısayolları: palet adıyla; Alt+rakam yalnız tarayıcıda ayrılmış (masaüstünde serbest)
  for (const c of ['Ctrl+0', 'Ctrl+1', 'Ctrl+2', 'Ctrl+3', 'Ctrl+8', 'Ctrl+9', 'Ctrl+Shift+H']) bad(c, /VoltCAD kısayolu/);
  assert.match(P.validateCombo('Ctrl+1').reason, /Özellikler/);
  assert.equal(P.dockShortcuts(true)['Alt+3'], 'Araç paletleri'); assert.equal(P.dockShortcuts(false)['Alt+3'], undefined);
  const lost = []; // önceden atanmış çakışan kısayol uyarıyla atlanır (sessizce değil)
  assert.equal(P.sanitizeShortcuts([{ combo: 'Ctrl+Shift+H', macro: 'L' }], (m) => lost.push(m)).length, 0);
  assert.match(lost[0], /Ctrl\+Shift\+H.*Tüm paletleri gizle/);
  assert.match(P.validateCombo('Ctrl+Shift+S').reason, /Farklı kaydet/);
  bad('Ctrl+Alt+Q', /AltGr/);
  bad('Shift+X', /Ctrl veya Alt/); bad('X', /Ctrl veya Alt/); bad('Shift+1', /Ctrl veya Alt/);
  for (const c of ['Ctrl+Shift+X', 'Alt+P', 'F2', 'Shift+F9', 'Ctrl+K', 'Ctrl+Shift+L', 'Alt+1']) assert.equal(P.validateCombo(c).ok, true, c);
  const ex = [{ combo: 'Ctrl+Shift+X', label: 'Linye' }];
  const dup = P.validateCombo('ctrl+shift+x', ex);
  assert.equal(dup.ok, false); assert.match(dup.reason, /zaten atanmış: Linye/);
  assert.equal(P.validateCombo('Ctrl+Shift+X', ex, 0).ok, true); // kendisini düzenlerken
});

test('kısayol: liste doğrulama, birleştirme ve olay süzgeci', () => {
  const w = [];
  const list = P.sanitizeShortcuts([
    { combo: 'ctrl+shift+x', macro: 'PL' }, { combo: 'Ctrl+S', macro: 'L' }, { combo: 'Ctrl+Shift+X', macro: 'C' },
    { combo: 'Alt+P', itemId: 'd_vc_spot', label: 'Spot' }, { combo: 'F2', macro: '  ' }, null,
  ], (x) => w.push(x));
  assert.deepEqual(list, [{ combo: 'Ctrl+Shift+X', label: '', macro: 'PL' }, { combo: 'Alt+P', label: 'Spot', itemId: 'd_vc_spot' }]);
  assert.equal(w.length, 3);
  const m = P.mergeShortcuts(list, [{ combo: 'Alt+P', macro: 'L' }, { combo: 'F2', macro: 'L' }]);
  assert.deepEqual(m.map((b) => b.combo), ['Ctrl+Shift+X', 'Alt+P', 'F2']);
  assert.equal(P.findShortcut(list, 'Alt+P').itemId, 'd_vc_spot');
  assert.equal(P.findShortcut([{ combo: 'Ctrl+S', macro: 'L' }], 'Ctrl+S'), null); // ayrılmış tuş asla eşleşmez
  const ev = (o) => ({ key: 'x', code: 'KeyX', ...o });
  assert.equal(P.shortcutApplies(ev({ ctrlKey: true }), null), true);
  assert.equal(P.shortcutApplies(ev({ ctrlKey: true }), 'cmd'), true);
  assert.equal(P.shortcutApplies(ev({}), 'cmd'), false);                 // komut satırında harf yazılır
  assert.equal(P.shortcutApplies(ev({ ctrlKey: true }), 'text'), false); // diğer metin alanları
  assert.equal(P.shortcutApplies({ key: 'F2', code: 'F2' }, 'cmd'), true);
  assert.equal(P.shortcutApplies(ev({ ctrlKey: true, altKey: true, getModifierState: (k) => k === 'AltGraph' }), null), false);
  assert.equal(P.shortcutApplies(ev({ ctrlKey: true, repeat: true }), null), false);
});

test('kısayol: QWERTY dışı yerleşimde (Türkçe F) yazılan karaktere göre ayrılmış tuşlar da korunur', () => {
  // Türkçe F klavyede "S" harfi fiziksel olarak KeyM konumunda: main.js e.key ile Ctrl+S (kaydet) olarak işler
  const fS = { key: 's', code: 'KeyM', ctrlKey: true };
  assert.equal(P.comboFromEvent(fS), 'Ctrl+M');
  assert.equal(P.typedComboFromEvent(fS), 'Ctrl+S');
  assert.deepEqual(P.reservedFor(fS), { combo: 'Ctrl+S', reason: 'VoltCAD kısayolu: DXF kaydet' });
  assert.equal(P.reservedFor({ key: 'A', code: 'KeyU', ctrlKey: true, shiftKey: true }).combo, 'Ctrl+Shift+A');
  assert.equal(P.reservedFor({ key: 'w', code: 'Comma', ctrlKey: true }).combo, 'Ctrl+W');
  assert.equal(P.reservedFor({ key: 'X', code: 'KeyX', ctrlKey: true, shiftKey: true }), null);
  assert.equal(P.reservedFor({ key: 'F4', code: 'F4' }), null);
  assert.equal(P.reservedFor({ key: 'F9', code: 'F9' }).combo, 'F9', 'Ü1.8: F9 yakalama (SNAP)');
  assert.equal(P.reservedFor({ key: 'F5', code: 'F5' }).combo, 'F5');
  assert.equal(P.typedComboFromEvent({ key: 'Shift', code: 'ShiftLeft', shiftKey: true }), null);
});

// ---------------------------------------------------------------- bloklar
function blockDoc() {
  const doc = new CadDocument();
  doc.units = 4; // mm
  doc.addLayer('E-PANO', '#ff00ff', { lt: 'DASHED' });
  doc.blocks.set('KUTU', { name: 'KUTU', basePoint: { x: 0, y: 0, z: 0 }, handle: 'AB', bmpPreview: 'xx', entities: [
    { type: 'LWPOLYLINE', layer: 'E-PANO', handle: '1F', ownerBlockRecordSoftId: '1E', flag: 1, vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 2, y: 0, bulge: 0 }, { x: 2, y: 1, bulge: 0 }, { x: 0, y: 1, bulge: 0 }] },
  ] });
  doc.blocks.set('*D7', { name: '*D7', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 0, z: 0 } }] });
  doc.blocks.set('PANO_A', { name: 'PANO_A', basePoint: { x: 5, y: 5, z: 0 }, entities: [
    { type: 'INSERT', layer: '0', name: 'KUTU', insertionPoint: { x: 5, y: 5, z: 0 }, xScale: 1, yScale: 1, rotation: 0 },
    { type: 'DIMENSION', layer: 'OLCU', name: '*D7', definitionPoint: { x: 0, y: 0, z: 0 } },
    { type: 'ATTDEF', layer: '0', tag: 'AD', text: 'TP-1', startPoint: { x: 6, y: 5 }, endPoint: { x: 6, y: 5 }, textHeight: 0.5, rotation: 0, flags: 0 },
    { type: 'ATTDEF', layer: '0', tag: 'SABIT', text: 'X', startPoint: { x: 5, y: 5 }, textHeight: 0.5, flags: 2 },
    { type: 'TEXT', layer: '0', text: '<script>alert(1)</script>', startPoint: { x: 5, y: 7 }, textHeight: 0.4, rotation: 0 },
  ] });
  doc.addLayer('OLCU', '#00ff00');
  return doc;
}

test('blok yükü: iç içe bloklar, anonim ölçü bloğu, katmanlar; sahiplik tutamaçları atılır', () => {
  const p = P.serializeBlock(blockDoc(), 'PANO_A');
  assert.equal(p.name, 'PANO_A');
  assert.deepEqual(p.basePoint, { x: 5, y: 5, z: 0 });
  assert.deepEqual(p.deps.map((d) => d.name).sort(), ['*D7', 'KUTU']);
  assert.deepEqual(p.layers, [{ name: 'E-PANO', color: '#ff00ff', lt: 'DASHED' }, { name: 'OLCU', color: '#00ff00' }]);
  assert.equal(p.units, 4);
  const kutu = p.deps.find((d) => d.name === 'KUTU');
  assert.equal(kutu.entities[0].handle, undefined); assert.equal(kutu.entities[0].ownerBlockRecordSoftId, undefined);
  assert.equal(kutu.bmpPreview, undefined);
  assert.deepEqual(P.sanitizeBlockPayload(JSON.parse(JSON.stringify(p))), p); // JSON gidiş-dönüş kararlı
  assert.throws(() => P.serializeBlock(blockDoc(), 'YOK'), /bulunamadı/);
  assert.throws(() => P.serializeBlock(blockDoc(), '*D7'), /anonim/);
  const x = blockDoc(); x.blocks.get('KUTU').flags = 4;
  assert.throws(() => P.serializeBlock(x, 'KUTU'), /XREF/);
});

test('blok yükü başka çizime: tanımlar + katmanlar eklenir, anonim ad çakışması yeniden adlandırılır, aynı adlı blok korunur', () => {
  const p = P.serializeBlock(blockDoc(), 'PANO_A');
  const t = new CadDocument();
  t.blocks.set('*D7', { name: '*D7', basePoint: { x: 0, y: 0, z: 0 }, entities: [] }); // hedefte başka bir *D7
  t.blocks.set('*D12', { name: '*D12', basePoint: { x: 0, y: 0, z: 0 }, entities: [] });
  const r = P.installBlock(t, p);
  assert.deepEqual(r.renamed, { '*D7': '*D13' });
  assert.deepEqual(r.added.sort(), ['*D13', 'KUTU', 'PANO_A']);
  assert.deepEqual(r.layersAdded, ['E-PANO', 'OLCU']);
  assert.equal(t.layers.get('E-PANO').color, '#ff00ff'); assert.equal(t.layers.get('E-PANO').lt, 'DASHED');
  assert.equal(t.blocks.get('PANO_A').entities[1].name, '*D13');   // başvuru güncellendi
  assert.equal(t.blocks.get('*D7').entities.length, 0);            // hedefin kendi bloğu bozulmadı
  assert.equal(r.conflict, false);
  // ikinci ekleme: hiçbir şey eklenmez (yetim anonim blok da oluşmaz), yeniden adlandırılmış başvuru çakışma sayılmaz
  const n0 = t.blocks.size;
  const r2 = P.installBlock(t, p);
  assert.deepEqual(r2.kept, ['PANO_A']); assert.deepEqual(r2.added, []);
  assert.equal(r2.conflict, false);
  assert.equal(t.blocks.size, n0);
  // adlı iç blok hedefte zaten varsa korunur
  const v = new CadDocument();
  v.blocks.set('KUTU', { name: 'KUTU', basePoint: { x: 0, y: 0, z: 0 }, entities: [] });
  const r4 = P.installBlock(v, p);
  assert.ok(r4.kept.includes('KUTU')); assert.equal(v.blocks.get('KUTU').entities.length, 0);
  // aynı adlı farklı blok: çizimdeki korunur, çakışma bildirilir; redefine ile değiştirilir
  const u = new CadDocument();
  u.blocks.set('PANO_A', { name: 'PANO_A', basePoint: { x: 0, y: 0, z: 0 }, entities: [] });
  const r3 = P.installBlock(u, p);
  assert.equal(r3.conflict, true); assert.equal(u.blocks.get('PANO_A').entities.length, 0);
  P.installBlock(u, p, { redefine: true });
  assert.equal(u.blocks.get('PANO_A').entities.length, 5);
});

test('birim dönüşümü (INSUNITS): mm→m 0,001; in→mm 25,4; ft→in 12; bilinmeyen/birimsiz 1', () => {
  close(P.unitFactor(4, 6), 0.001);
  close(P.unitFactor(1, 4), 25.4);
  close(P.unitFactor(2, 1), 12);
  close(P.unitFactor(6, 5), 100);
  close(P.unitFactor(13, 4), 0.001);              // µm → mm
  close(P.unitFactor(3, 6), 1609.344);           // uluslararası mil = 5280 ft = 1609,344 m
  close(P.unitFactor(9, 4), 0.0254);             // mil (thou) = 0,001 in
  close(P.unitFactor(10, 2), 3);                 // yd = 3 ft
  assert.equal(P.unitFactor(0, 4), 1);
  assert.equal(P.unitFactor(4, 4), 1);
  close(P.unitFactor(21, 6), 1200 / 3937);       // ABD ölçme fiti (r5-birimler: 1–24 tanımlı)
  assert.equal(P.unitFactor(99, 4), 1);          // tanımsız kod: çarpan yok → 1 (uyarıyla)
  assert.equal(P.unitUnconverted(99, 4), true);
  assert.equal(P.unitUnconverted(0, 4), false);  // birimsiz: AutoCAD gibi ölçeklenmez, uyarı yok
  assert.equal(P.unitUnconverted(4, 6), false);
});

test('öznitelikler: ATTDEF → ATTRIB (ekleme dönüşümü elle doğrulanır), sabitler atlanır', () => {
  const b = { basePoint: { x: 5, y: 5 }, entities: blockDoc().blocks.get('PANO_A').entities };
  // ekleme (10,20), ölçek 2, açı 90°: yerel (6,5) - taban (5,5) = (1,0) → ×2 = (2,0) → 90° = (0,2) → +(10,20) = (10,22)
  const ins = { layer: 'E-PANO', insertionPoint: { x: 10, y: 20 }, xScale: 2, yScale: 2, rotation: Math.PI / 2 };
  const at = P.attribsFor(b, ins);
  assert.equal(at.length, 1);
  assert.equal(at[0].tag, 'AD'); assert.equal(at[0].text, 'TP-1'); assert.equal(at[0].layer, 'E-PANO');
  close(at[0].startPoint.x, 10); close(at[0].startPoint.y, 22);
  close(at[0].textHeight, 1.0); close(at[0].rotation, Math.PI / 2);
  // libredwg biçimi: text nesne
  const at2 = P.attribsFor({ basePoint: { x: 0, y: 0 }, entities: [{ type: 'ATTDEF', tag: 'T', text: { text: 'v', startPoint: { x: 1, y: 1 }, textHeight: 2 } }] }, { layer: 'L', insertionPoint: { x: 0, y: 0 } });
  assert.equal(at2[0].text, 'v'); close(at2[0].startPoint.x, 1); close(at2[0].textHeight, 2);
});

test('blok önizleme SVG: metin kaçışlı, görünüm kutusu kare', () => {
  const p = P.serializeBlock(blockDoc(), 'PANO_A');
  const svg = P.blockPreviewSvg(p, 40);
  assert.ok(svg.startsWith('<svg viewBox="'));
  assert.ok(!svg.includes('<script>'));
  assert.ok(svg.includes('&lt;script&gt;'));
  const vb = /viewBox="([^"]+)"/.exec(svg)[1].split(' ').map(Number);
  close(vb[2], vb[3]);
  assert.match(P.blockPreviewSvg({ name: 'BOS', entities: [] }), /viewBox="0 0 1 1"/);
});

const EZPY = ezdxfPython();
test('palet öğesiyle eklenen blok DXF 2004 çıktısında geçerli (ezdxf denetimi)', { skip: !EZPY && 'ezdxf yok' }, () => {
  const item = P.sanitizeItem({ kind: 'block', block: JSON.parse(JSON.stringify(P.serializeBlock(blockDoc(), 'PANO_A'))), scale: 2, rotation: 90 });
  const t = new CadDocument();
  t.blocks.set('*D7', { name: '*D7', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 2, y: 2, z: 0 } }] });
  const r = P.installBlock(t, item.block);
  const ins = { type: 'INSERT', layer: 'E-PANO', colorIndex: 256, name: r.name, insertionPoint: { x: 10, y: 20, z: 0 }, xScale: 2, yScale: 2, zScale: 2, rotation: Math.PI / 2, columnCount: 1, rowCount: 1 };
  ins.attribs = P.attribsFor(t.blocks.get(r.name), ins);
  t.addEntities('Palet', [ins]);
  const file = path.join(tmpDir('vc-pal-'), 'palet.dxf');
  fs.writeFileSync(file, writeDxf2004(t), 'latin1');
  const py = `import ezdxf,sys,json
from ezdxf import recover
doc, aud = recover.readfile(sys.argv[1])
ins = doc.modelspace().query("INSERT")[0]
print(json.dumps({"errors": [str(e.message) for e in aud.errors], "blocks": sorted(b.name for b in doc.blocks if not b.name.startswith("*")), "name": ins.dxf.name, "att": [(a.dxf.tag, a.dxf.text) for a in ins.attribs], "layers": [l.dxf.name for l in doc.layers]}))`;
  const a = JSON.parse(execFileSync(EZPY, ['-c', py, file]).toString());
  assert.deepEqual(a.errors, []);
  assert.equal(a.name, 'PANO_A');
  assert.ok(a.blocks.includes('PANO_A') && a.blocks.includes('KUTU'), JSON.stringify(a.blocks));
  assert.deepEqual(a.att, [['AD', 'TP-1']]);
  assert.ok(a.layers.includes('E-PANO') && a.layers.includes('OLCU'));
});
