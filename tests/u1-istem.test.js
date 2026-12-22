// Ü1.2 (ürünleşme planı §8.1): yapılandırılmış istem API'si — AutoCAD biçimli istem metni, tıklanabilir seçenekler,
// ortak seçenek ayrıştırıcı (AutoCAD kısaltması + önek + Türkçe karşılık + takma ad + _evrensel), <varsayılan>,
// ayrı değer istemi ve bu API'ye taşınan komutlar (LINE, PLINE, CIRCLE, ARC, RECTANG, OFFSET, FILLET, TRIM, EXTEND,
// MOVE, COPY, ROTATE, SCALE, MIRROR).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { Editor, PROMPT_KEYWORDS as KW, rectVertices } from '../src/editor.js';
import { matchKeyword, keywordConflicts, kwAbbr, makeSpec, readInput, specOptions, prompt, promptTool, dispatchValue, dispatchEnter, activeSpec } from '../src/prompt.js';
import { gv, sv } from '../src/cmdvars.js';
import { offsetTool, offsetSettings } from '../src/ext/offset2d.js';
import { trimExtendTool, trimSettings } from '../src/ext/trimmodes.js';

/** FILLETRAD (Ü1.10: çizimde saklanan sistem değişkeni) */
const fr = (ed, v) => (v == null ? gv(ed, 'FILLETRAD') : sv(ed, 'FILLETRAD', v));
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const line = (x1, y1, x2, y2) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: x1, y: y1 }, endPoint: { x: x2, y: y2 } });

function mkEditor(doc = new CadDocument()) {
  const renderer = {
    canvas: { addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600,
    viewRect: () => [-10, -10, 110, 70], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y],
    request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {},
  };
  const msgs = [], prompts = [], specs = [];
  const app = { renderer, doc, message: (m, err) => msgs.push([m, !!err]), prompt: (p, spec) => { prompts.push(p); specs.push(spec || null); }, onTool() {} };
  const ed = new Editor(app);
  return { ed, doc, renderer, msgs, prompts, specs, app };
}
const ents = (doc, type) => [...doc.items.values()].map((it) => it.e).filter((e) => !type || e.type === type);

// ---------------------------------------------------------------- ortak seçenek ayrıştırıcı
test('anahtar sözcük: AutoCAD büyük harf kısaltması, önek, tam sözcük, Türkçe karşılık, takma ad, _evrensel', () => {
  const K = [{ key: 'Close', tr: 'Kapat' }, { key: 'Undo', tr: 'Geri al' }];
  for (const s of ['C', 'c', 'CL', 'clo', 'Close', 'K', 'kapat', 'KAP', '_Close', '_c']) assert.equal(matchKeyword(s, K)?.id, 'close', s);
  for (const s of ['U', 'undo', 'G', 'geri', 'Geri al', 'GERİ AL', 'geri al']) assert.equal(matchKeyword(s, K)?.id, 'undo', s);
  assert.equal(matchKeyword('_K', K), null, '_ öneki yalnız İngilizce (evrensel) anahtar sözcük');
  assert.equal(matchKeyword('X', K), null);
  assert.equal(matchKeyword('10,5', K), null, 'koordinat seçenek değil');
  assert.equal(matchKeyword('', K), null);
  // ortadaki büyük harf: kısaltma + en az o harfe kadar önek (AutoCAD acedGetKword kuralı)
  const T = [{ key: 'cuTting', tr: 'Kenarlar' }, { key: 'mOde', tr: 'Mod' }];
  assert.equal(matchKeyword('T', T)?.id, 'cutting');
  assert.equal(matchKeyword('CUT', T)?.id, 'cutting');
  assert.equal(matchKeyword('CU', T), null, 'kısaltmadan kısa önek');
  assert.equal(matchKeyword('O', T)?.id, 'mode');
  assert.equal(matchKeyword('MO', T)?.id, 'mode');
  assert.equal(matchKeyword('M', T)?.id, 'mode', 'Türkçe Mod → M');
  // rakamlı anahtar sözcük
  assert.equal(kwAbbr('3P'), '3P');
  assert.equal(matchKeyword('3p', [KW.p3, KW.p2])?.id, '3p');
  assert.equal(matchKeyword('2N', [KW.p3, KW.p2])?.id, '2p');
  assert.equal(matchKeyword('3', [KW.p3, KW.p2]), null);
  // Türkçe harf katlaması: ÇIT = CIT
  assert.equal(matchKeyword('cit', [{ key: 'Fence', tr: 'Çit' }])?.id, 'fence');
  // takma ad yalnız tam eşleşme
  assert.equal(matchKeyword('X', [KW.exit])?.id, 'exit');
});

test('anahtar sözcük: belirsizlikte arayüz dili önce gelir; aynı katmanda iki aday → eşleşme yok', () => {
  const K = [{ key: 'Edit', tr: 'Düzenle' }, { key: 'Delete', tr: 'Ekle', id: 'add' }];
  assert.equal(matchKeyword('E', K, { lang: 'tr' })?.id, 'add', 'Türkçe arayüz: Ekle');
  assert.equal(matchKeyword('E', K, { lang: 'en' })?.id, 'edit', 'İngilizce arayüz: Edit');
  assert.equal(matchKeyword('_E', K, { lang: 'tr' })?.id, 'edit', 'evrensel');
  assert.equal(matchKeyword('X', [{ key: 'Xa', id: 'a' }, { key: 'Xb', id: 'b' }]), null, 'belirsiz');
});

test('taşınan istemlerin seçenek kümelerinde kısaltma çakışması yok (Türkçe ve İngilizce arayüz)', () => {
  const sets = [[KW.close, KW.undo], [KW.chamfer, KW.fillet, KW.width], [KW.dimensions], [KW.p3, KW.p2], [KW.diameter], [KW.copy, KW.reference], [KW.points], [KW.center],
    [KW.angle], [KW.yes, KW.no], [KW.displacement, KW.mode], [KW.single, KW.multiple], [KW.exit, KW.undo], [KW.undo, KW.polyline, KW.radius, KW.multiple], [KW.radius]];
  for (const s of sets) assert.deepEqual(keywordConflicts(s), [], s.map((k) => k.key).join('/'));
});

// ---------------------------------------------------------------- istem metni ve girdi
test('istem metni AutoCAD biçiminde: "metin veya [A/B] <varsayılan>:"; İngilizce arayüzde AutoCAD anahtar sözcükleri', () => {
  const K = [KW.close, KW.undo];
  assert.equal(makeSpec('Sonraki noktayı belirtin', { title: 'ÇİZGİ', keywords: K }).text, 'ÇİZGİ — Sonraki noktayı belirtin veya [Kapat/Geri al]:');
  assert.equal(makeSpec('Dairenin yarıçapını belirtin', { keywords: [KW.diameter], default: 2.5 }).text, 'Dairenin yarıçapını belirtin veya [Çap] <2,5>:');
  assert.equal(makeSpec('Kaynak nesneler silinsin mi?', { keywords: [KW.yes, KW.no], default: 'no' }).text, 'Kaynak nesneler silinsin mi? [Evet/Hayır] <Hayır>:', '"?" ile biten istemde "veya" yok');
  assert.equal(makeSpec('İkinci noktayı belirtin', { defaultText: 'ilk noktayı yer değiştirme olarak kullan' }).text, 'İkinci noktayı belirtin <ilk noktayı yer değiştirme olarak kullan>:');
  const en = makeSpec('Specify next point', { keywords: K, default: 'undo', lang: 'en' });
  assert.match(en.text, /\[Close\/Undo\] <Undo>:$/);
  assert.equal(en.parts.filter((p) => p.kw).length, 2, 'seçenekler ayrı parçalar (tıklanabilir)');
  assert.deepEqual(specOptions(makeSpec('x', { keywords: K, default: 'close' })).map((o) => [o.label, o.short, o.submit, o.isDefault]),
    [['Kapat', 'K', '_Close', true], ['Geri al', 'G', '_Undo', false]]);
});

test('girdi ayrıştırıcı: boş = Enter, seçenek, sayı (virgüllü ondalık), tam sayı, geçersiz, nokta araca kalır', () => {
  const sp = makeSpec('Yarıçap', { keywords: [KW.diameter], inputKind: 'distance', positive: true });
  assert.deepEqual(readInput(sp, '  '), { type: 'enter' });
  assert.equal(readInput(sp, 'ç').id, 'diameter');
  assert.deepEqual(readInput(sp, '2,5'), { type: 'value', value: 2.5 });
  assert.equal(readInput(sp, '0').type, 'invalid');
  assert.equal(readInput(sp, 'abc').type, 'invalid');
  assert.equal(readInput({ ...sp, points: true }, '@3<45').type, 'other', 'mesafe isteminde nokta da verilebilir');
  assert.equal(readInput(makeSpec('n', { inputKind: 'int' }), '2.5').type, 'invalid');
  assert.deepEqual(readInput(makeSpec('n', { inputKind: 'int' }), '6'), { type: 'value', value: 6 });
  assert.equal(readInput(makeSpec('p'), '10,20').type, 'other');
  assert.equal(readInput(makeSpec('s', { inputKind: 'string' }), 'Pano A').value, 'Pano A');
});

test('promptTool: Enter <varsayılan> değeri/seçeneği kabul eder; seçenek ayrı değer istemi açar; istem değişince eski tanım etkisiz', () => {
  const { ed, prompts } = mkEditor();
  const got = [];
  ed.tool = promptTool(ed, { start(t) { ask(t); } });
  function ask(t) {
    prompt(ed, t, 'Değer', { keywords: [KW.radius], inputKind: 'distance', default: 4,
      onValue: (v) => got.push(v),
      onKeyword: () => prompt(ed, t, 'Yarıçap', { inputKind: 'distance', default: 7, onValue: (v) => { got.push('R' + v); ask(t); } }) });
  }
  ed.tool.name = 'x';
  ed.input(''); // Enter → <4>
  ed.input('r'); // ayrı değer istemi
  assert.match(prompts.at(-1), /^Yarıçap <7>:$/);
  ed.input(''); // <7>
  ed.input('3');
  assert.deepEqual(got, [4, 'R7', 3]);
  ed.tool.prompt = 'düz metin'; // eski setPrompt yolu
  assert.equal(activeSpec(ed.tool), null);
  assert.equal(dispatchValue(ed, ed.tool, 'r'), false);
  assert.equal(dispatchEnter(ed, ed.tool), false);
});

// ---------------------------------------------------------------- komutlar
test('ÇİZGİ: [Geri al] ilk parçadan, [Kapat] üç noktadan sonra; Geri al parçayı siler; istem ve spec komut satırına gider', () => {
  const { ed, doc, prompts, specs } = mkEditor();
  ed.run('L');
  assert.equal(prompts.at(-1), 'ÇİZGİ — İlk noktayı belirtin:');
  ed.input('0,0');
  assert.equal(prompts.at(-1), 'ÇİZGİ — Sonraki noktayı belirtin veya [Geri al]:');
  assert.ok(specs.at(-1)?.parts.some((p) => p.kw), 'yapılandırılmış istem uygulamaya iletilir');
  ed.input('10,0'); ed.input('10,10');
  assert.equal(prompts.at(-1), 'ÇİZGİ — Sonraki noktayı belirtin veya [Kapat/Geri al]:');
  ed.input('u');
  assert.equal(ents(doc, 'LINE').length, 1, 'son parça geri alındı');
  ed.input('10,10'); ed.input('0,10');
  ed.chooseKeyword(ed.promptOptions().find((o) => o.label === 'Kapat').submit); // tıklama
  assert.equal(ents(doc, 'LINE').length, 4);
  assert.equal(ed.tool, null);
  const last = ents(doc, 'LINE').at(-1);
  assert.deepEqual([last.endPoint.x, last.endPoint.y], [0, 0]);
  // tüm parçalar geri alınınca ilk nokta istemine dönülür
  ed.run('L'); ed.input('0,0'); ed.input('5,5'); ed.input('G'); ed.input('Geri al');
  assert.equal(prompts.at(-1), 'ÇİZGİ — İlk noktayı belirtin:');
  assert.equal(ents(doc, 'LINE').length, 4);
  // "K" iki noktada seçenek değil (Kapat görünmez) → nokta/seçenek iletisi, komut sürer
  ed.input('0,0'); ed.input('5,0'); ed.input('K');
  assert.equal(ed.tool?.name, 'line');
  ed.enter();
  assert.equal(ed.tool, null);
});

test('POLYLINE: [Kapat/Geri al]; Kapat kapalı polyline; Geri al son köşeyi atar', () => {
  const { ed, doc } = mkEditor();
  ed.run('PL'); ed.input('0,0'); ed.input('10,0'); ed.input('10,10'); ed.input('20,20'); ed.input('U');
  ed.input('C');
  const pl = ents(doc, 'LWPOLYLINE')[0];
  assert.equal(pl.flag & 1, 1);
  assert.equal(pl.vertices.length, 3);
});

test('DAİRE: yarıçap, <son yarıçap> Enter ile, [Çap] ayrı değer istemi, 3N/2N, eski "D20"', () => {
  const { ed, doc, prompts } = mkEditor();
  ed.run('C'); ed.input('5,5'); ed.input('10');
  ed.run('C'); ed.input('0,0');
  assert.match(prompts.at(-1), /Dairenin yarıçapını belirtin veya \[Çap\] <10>:$/);
  ed.enter();
  ed.run('C'); ed.input('0,0'); ed.input('Ç');
  assert.match(prompts.at(-1), /Dairenin çapını belirtin <20>:$/);
  ed.input('8');
  ed.run('C'); ed.input('3P'); ed.input('0,0'); ed.input('2,0'); ed.input('1,1');
  ed.run('C'); ed.input('2n'); ed.input('0,0'); ed.input('4,0');
  ed.run('C'); ed.input('0,0'); ed.input('D20');
  const r = ents(doc, 'CIRCLE').map((c) => [c.radius, c.center.x, c.center.y]);
  assert.deepEqual(r.map((x) => +x[0].toFixed(9)), [10, 10, 4, 1, 2, 10]);
  assert.ok(near(r[3][1], 1) && near(r[3][2], 0), '3N merkez');
  assert.ok(near(r[4][1], 2), '2N merkez');
});

test('YAY: 3 nokta ve Merkez yolu ([Merkez], [Açı])', () => {
  const { ed, doc } = mkEditor();
  ed.run('A'); ed.input('10,0'); ed.input('0,10'); ed.input('-10,0');
  ed.run('A'); ed.input('M'); ed.input('0,0'); ed.input('5,0'); ed.input('0,5');
  ed.run('A'); ed.input('5,0'); ed.input('C'); ed.input('0,0'); ed.input('A'); ed.input('-90');
  const a = ents(doc, 'ARC');
  assert.equal(a.length, 3);
  assert.ok(near(a[0].radius, 10));
  assert.ok(near(a[1].radius, 5) && near(a[1].startAngle, 0) && near(a[1].endAngle, Math.PI / 2), 'merkez-başlangıç-bitiş, saat yönünün tersi');
  assert.ok(near(a[2].startAngle, -Math.PI / 2) && near(a[2].endAngle, 0), 'negatif açı saat yönünde');
});

test('DİKDÖRTGEN: [Yuvarla] (oturumda hatırlanır), [Boyutlar] ve köşe yönü, [Genişlik]', () => {
  const { ed, doc, app } = mkEditor();
  ed.run('REC'); ed.input('F'); ed.input('1'); ed.input('0,0'); ed.input('10,5');
  const f = ents(doc, 'LWPOLYLINE')[0];
  assert.equal(f.vertices.length, 8);
  assert.ok(f.vertices.filter((v) => v.bulge).every((v) => near(Math.abs(v.bulge), Math.tan(Math.PI / 8))));
  assert.equal(app.rectOpts.fillet, 1);
  ed.run('REC'); ed.input('Yuvarla'); ed.enter(); // <1>
  ed.input('Y'); ed.input('0'); // yeniden: 0
  ed.input('0,0'); ed.input('B'); ed.input('4'); ed.input('3'); ed.input('-1,-1');
  const d = ents(doc, 'LWPOLYLINE')[1];
  assert.deepEqual(d.vertices.map((v) => [v.x, v.y]), [[0, 0], [-4, 0], [-4, -3], [0, -3]]);
  ed.run('REC'); ed.input('W'); ed.input('0,5'); ed.input('0,0'); ed.input('2,2');
  assert.equal(ents(doc, 'LWPOLYLINE')[2].constantWidth, 0.5);
  // köşe kısaysa düz dikdörtgen
  assert.equal(rectVertices([[0, 0], [1, 0], [1, 1], [0, 1]], { fillet: 2 }).vertices.length, 4);
  assert.equal(rectVertices([[0, 0], [4, 0], [4, 4], [0, 4]], { ch1: 1, ch2: 1 }).vertices.length, 8);
});

test('TAŞI/KOPYALA: Yer değiştirme (Enter), "ilk noktayı yer değiştirme olarak kullan", KOPYALA [Bitir/Geri al], Mod', () => {
  const doc = new CadDocument();
  doc.addEntities('x', [line(0, 0, 1, 0)]);
  const { ed, renderer, prompts } = mkEditor(doc);
  const id = doc.order[0];
  const sx = () => doc.items.get(id).e.startPoint;
  renderer.selection.add(id);
  ed.run('M');
  assert.equal(prompts.at(-1), 'TAŞI — Baz noktasını belirtin veya [Yer değiştirme] <Yer değiştirme>:');
  ed.enter(); ed.input('2,3');
  assert.deepEqual([sx().x, sx().y], [2, 3]);
  renderer.selection.add(id);
  ed.run('M'); ed.input('1,1');
  assert.match(prompts.at(-1), /İkinci noktayı belirtin <ilk noktayı yer değiştirme olarak kullan>:$/);
  ed.enter();
  assert.deepEqual([sx().x, sx().y], [3, 4]);
  renderer.selection.add(id);
  ed.run('M'); ed.input('Y'); ed.enter(); // son yer değiştirme <1; 1>
  assert.deepEqual([sx().x, sx().y], [4, 5]);
  // KOPYALA çoklu + Geri al + Bitir
  renderer.selection.add(id);
  ed.run('CO'); ed.input('0,0'); ed.input('10,0'); ed.input('20,0');
  assert.match(prompts.at(-1), /\[Dizi\/Bitir\/Geri al\] <Bitir>:$/);
  ed.input('U');
  assert.equal(doc.items.size, 2);
  ed.enter();
  assert.equal(ed.tool, null);
  // Mod: Tek → bir kopyadan sonra biter
  renderer.selection.add(id);
  ed.run('CO'); ed.input('O');
  assert.match(prompts.at(-1), /Kopyalama modu seçeneğini girin \[Tek\/Çoklu\] <Çoklu>:$/);
  ed.input('T'); ed.input('0,0'); ed.input('0,10');
  assert.equal(ed.tool, null);
  assert.equal(doc.items.size, 3);
});

test('TAŞI: UCS etkinken yer değiştirme UCS vektörüdür (Yer değiştirme, Enter ile baz noktası, <son> metni)', () => {
  const doc = new CadDocument();
  doc.addEntities('x', [line(0, 0, 1, 0)]);
  const { ed, renderer, prompts } = mkEditor(doc);
  const id = doc.order[0];
  const sx = () => [doc.items.get(id).e.startPoint.x, doc.items.get(id).e.startPoint.y];
  ed.ucs = { o: [100, 100], a: 0 };
  renderer.selection.add(id);
  ed.run('M'); ed.input('Y'); ed.input('10,0');
  assert.deepEqual(sx(), [10, 0], 'Yer değiştirme "10,0": UCS orijini eklenmez');
  renderer.selection.add(id);
  ed.run('M'); ed.input('10,0'); ed.enter();
  assert.deepEqual(sx(), [20, 0], 'Enter: baz noktası (UCS 10,0) yer değiştirmedir');
  renderer.selection.add(id);
  ed.run('M'); ed.input('Y');
  assert.match(prompts.at(-1), /Yer değiştirmeyi belirtin <10; 0>:$/);
  ed.enter();
  assert.deepEqual(sx(), [30, 0]);
  // döndürülmüş UCS: UCS X ekseni = WCS Y ekseni
  ed.ucs = { o: [50, -50], a: Math.PI / 2 };
  renderer.selection.add(id);
  ed.run('M'); ed.input('Y'); ed.input('10,0');
  assert.ok(near(sx()[0], 30) && near(sx()[1], 10), 'döndürülmüş UCS: (10,0) UCS → WCS (0,10)');
  renderer.selection.add(id);
  ed.run('M'); ed.input('0,0'); ed.input('5,0'); // iki nokta: UCS farkı (5,0) → WCS (0,5)
  assert.ok(near(sx()[0], 30) && near(sx()[1], 15));
  renderer.selection.add(id);
  ed.run('M'); ed.input('Y');
  assert.match(prompts.at(-1), /<5; 0>:$/, 'son yer değiştirme UCS cinsinden gösterilir');
});

test('mesafe istemleri iki nokta kabul eder: YUVARLA yarıçapı, DİKDÖRTGEN pah/yuvarla/genişlik/Boyutlar', () => {
  const doc = new CadDocument();
  doc.addEntities('x', [line(0, 0, 10, 0), line(10, 0, 10, 10)]);
  const { ed, prompts, app } = mkEditor(doc);
  fr(ed, 0);
  ed.run('F'); ed.input('R');
  ed.tool.onPoint([0, 0]); // tıklama
  assert.match(prompts.at(-1), /İkinci noktayı belirtin:$/);
  assert.deepEqual(ed.tool.base(), [0, 0], '"@" ve lastik çizgi ilk noktaya göre');
  ed.input('@3,4');
  assert.equal(fr(ed), 5);
  assert.match(prompts.at(-1), /^YUVARLA \(R=5\) — İlk nesneyi seçin/);
  ed.enter();
  // DİKDÖRTGEN
  // not: mesafe isteminde "0,2" ondalık virgüllü sayıdır (0,2 = 0.2); nokta tıklanır ya da "@" ile yazılır
  ed.run('REC'); ed.input('F'); ed.tool.onPoint([0, 0]); ed.input('@0,2');
  assert.equal(app.rectOpts.fillet, 2);
  ed.input('W'); ed.tool.onPoint([1, 1]); ed.tool.onPoint([1, 1.5]);
  assert.equal(app.rectOpts.width, 0.5);
  ed.input('P'); ed.tool.onPoint([0, 0]); ed.tool.onPoint([1, 0]); ed.tool.onPoint([0, 0]); ed.tool.onPoint([0, 3]);
  assert.deepEqual([app.rectOpts.ch1, app.rectOpts.ch2, app.rectOpts.fillet], [1, 3, 0]);
  ed.input('P'); ed.input('0'); ed.input('0');
  ed.input('10,10'); ed.input('B');
  ed.tool.onPoint([10, 10]); ed.input('@6,0'); // uzunluk: iki nokta
  ed.tool.onPoint([0, 0]);
  assert.match(prompts.at(-1), /İkinci noktayı belirtin:$/);
  ed.tool.onPoint([0, 0]); // sıfır uzunluk reddedilir (pozitif olmalı), istem sürer
  assert.match(prompts.at(-1), /İkinci noktayı belirtin:$/);
  ed.tool.onPoint([0, 2]);
  ed.input('20,20');
  const r = ents(doc, 'LWPOLYLINE').at(-1);
  assert.deepEqual(r.vertices.map((v) => [v.x, v.y]), [[10, 10], [16, 10], [16, 12], [10, 12]]);
});

test('DÖNDÜR/ÖLÇEKLE: <son açı/çarpan>, [Kopya], [Referans] ve [Noktalar]', () => {
  const doc = new CadDocument();
  doc.addEntities('x', [line(1, 0, 2, 0)]);
  const { ed, renderer, prompts } = mkEditor(doc);
  const id = doc.order[0];
  const e = () => doc.items.get(id).e;
  renderer.selection.add(id);
  ed.run('RO'); ed.input('0,0');
  assert.match(prompts.at(-1), /DÖNDÜR — Dönme açısını belirtin veya \[Kopya\/Referans\] <0>:$/);
  ed.input('R'); ed.input('0'); ed.input('90');
  assert.ok(near(e().startPoint.x, 0) && near(e().startPoint.y, 1));
  renderer.selection.add(id);
  ed.run('RO'); ed.input('0,0');
  assert.match(prompts.at(-1), /<90>:$/);
  ed.input('K'); ed.enter(); // kopya, <90>
  assert.equal(doc.items.size, 2);
  assert.ok(near(e().startPoint.y, 1), 'kaynak yerinde');
  renderer.selection.clear(); renderer.selection.add(id);
  ed.run('SC'); ed.input('0,0'); ed.input('R'); ed.input('2'); ed.input('N'); ed.input('0,0'); ed.input('0,4');
  assert.ok(near(e().endPoint.y, 4), 'referans 2 → yeni 4: ×2');
  renderer.selection.add(id);
  ed.run('SC'); ed.input('0,0');
  assert.match(prompts.at(-1), /Ölçek çarpanını belirtin veya \[Kopya\/Referans\] <2>:$/);
  ed.input('0,5');
  assert.ok(near(e().endPoint.y, 2));
});

test('AYNALA: [Evet/Hayır] <Hayır>; Enter kopyalar, E/Evet/Y kaynağı siler', () => {
  const doc = new CadDocument();
  doc.addEntities('x', [line(1, 0, 2, 0)]);
  const { ed, renderer, prompts } = mkEditor(doc);
  renderer.selection.add(doc.order[0]);
  ed.run('MI'); ed.input('0,0'); ed.input('0,10');
  assert.match(prompts.at(-1), /AYNALA — Kaynak nesneler silinsin mi\? \[Evet\/Hayır\] <Hayır>:$/);
  ed.enter();
  assert.equal(doc.items.size, 2);
  renderer.selection.add(doc.order[0]);
  ed.run('MI'); ed.input('0,0'); ed.input('10,0'); ed.input('Evet');
  assert.equal(doc.items.size, 2, 'kaynak silindi, ayna eklendi');
});

test('YUVARLA: [Yarıçap] ayrı değer istemi, eski "R5", [Çoklu] ve [Geri al]', () => {
  const doc = new CadDocument();
  doc.addEntities('x', [line(0, 0, 10, 0), line(10, 0, 10, 10), line(0, 20, 10, 20), line(10, 20, 10, 30)]);
  const { ed, prompts, app } = mkEditor(doc);
  fr(ed, 0);
  ed.run('F');
  assert.match(prompts.at(-1), /^YUVARLA \(R=0\) — İlk nesneyi seçin veya \[Geri al\/Polyline\/Yarıçap\/Kırp\/Çoklu\]:$/);
  ed.input('R');
  assert.match(prompts.at(-1), /Yuvarlatma yarıçapını belirtin <0>:$/);
  ed.input('2');
  assert.equal(fr(ed), 2);
  ed.input('R1'); // eski tek satır
  assert.equal(fr(ed), 1);
  ed.input('M'); // Çoklu
  ed.tool.onPoint([5, 0]); ed.tool.onPoint([10, 5]);
  assert.equal(ed.tool?.name, 'fillet', 'çoklu: komut sürer');
  assert.equal([...doc.items.values()].filter((it) => it.e.type === 'ARC').length, 1);
  ed.tool.onPoint([5, 20]); ed.tool.onPoint([10, 25]);
  assert.equal([...doc.items.values()].filter((it) => it.e.type === 'ARC').length, 2);
  ed.input('G'); // son yuvarlatma geri
  assert.equal([...doc.items.values()].filter((it) => it.e.type === 'ARC').length, 1);
  ed.enter();
  assert.equal(ed.tool, null);
});

// ---------------------------------------------------------------- ÖTELE / KIRP / UZAT (eklenti araçları)
function fakeEd(doc, sel = []) {
  const ed = {
    doc, sel: new Set(sel), msgs: [], prompt: '', tool: null, currentLayer: '0',
    app: { message: (m) => ed.msgs.push(m), offsetDist: 1 },
    setPrompt(p) { if (ed.tool) ed.tool.prompt = p; ed.prompt = p; },
    selectionChanged() {}, finishTool() { ed.tool = null; ed.finished = true; },
    hitTest: () => null, tol: () => 1, boxSelect: () => [],
  };
  return ed;
}

test('ÖTELE: Türkçe tam sözcük, AutoCAD sözcüğü ve eski harfler aynı seçeneği seçer; istem yapılandırılmış', () => {
  const save = { ...offsetSettings };
  try {
    for (const word of ['Noktadan geçen', 'noktadan', '_Through', 'T', 'N', 'through']) {
      offsetSettings.through = false;
      const ed = fakeEd(new CadDocument());
      ed.tool = offsetTool(ed);
      assert.ok(ed.tool.spec?.parts.some((p) => p.kw), 'spec');
      assert.equal(ed.tool.onValue(word), true, word);
      assert.equal(offsetSettings.through, true, word);
    }
    const ed = fakeEd(new CadDocument());
    ed.tool = offsetTool(ed);
    ed.tool.onValue('Sil'); ed.tool.onValue('Evet');
    assert.equal(offsetSettings.erase, true);
    ed.tool.onValue('Katman'); ed.tool.onValue('Geçerli');
    assert.equal(offsetSettings.layer, 'current');
  } finally { Object.assign(offsetSettings, save); }
});

test('KIRP/UZAT: [Kenarlar/Çit/kenar Modu/Geri al]; AutoCAD (cuTting/Boundary, Fence, Edge) ve eski harfler', () => {
  const save = trimSettings.edgeExtend;
  try {
    const ed = fakeEd(new CadDocument());
    let t = (ed.tool = trimExtendTool(ed, 'trim'));
    assert.match(t.prompt, /veya \[Kenarlar\/keSişen\/Mod\/İzdüşüm\/siL\]:$/);
    for (const w of ['T', 'K', 'Kenarlar', '_cuTting', 'B']) { t = ed.tool = trimExtendTool(ed, 'trim'); assert.equal(t.onValue(w), true, w); assert.equal(t.phase, 'edges', w); }
    for (const w of ['F', 'Ç', 'çit', 'fence']) { t = ed.tool = trimExtendTool(ed, 'trim'); t.onValue(w); assert.equal(t.phase, 'fence', w); }
    trimSettings.edgeExtend = false;
    t = ed.tool = trimExtendTool(ed, 'extend');
    for (const [w, a] of [['E', 'Uzat'], ['kenar uzantısı', 'uzatma'], ['_Edge', '_Extend'], ['KENARMODU', 'N']]) { assert.equal(t.onValue(w), true, w); assert.equal(t.phase, 'edge', w); assert.equal(t.onValue(a), true, a); assert.equal(t.phase, 'main'); }
    assert.equal(trimSettings.edgeExtend, false, 'dört kez değişti');
    t.onValue('B');
    assert.equal(t.phase, 'edges', 'UZAT: Boundary');
  } finally { trimSettings.edgeExtend = save; }
});
