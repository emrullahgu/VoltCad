// AutoLISP dördüncü bağımsız inceleme: boş yanıt 0 sayılmaz, atlanan değişiklik başarı gibi dönmez, PLINE yayı ANGBASE / ANGDIR, döngüsel blok, geçerli yazı stili
import test from 'node:test';
import assert from 'node:assert/strict';
import { world, line, circ, pl } from './r5-lisp-host.mjs';
import '../src/ext/textltype.js'; // TEXTSTYLE paketteki programda çizimin sistem değişkenidir
import { undoBegin, undoEnd } from '../src/undomem.js';

const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-9, `${m}: ${a} ≠ ${b}`);
const VLA = '(vl-load-com) (setq doc (vla-get-ActiveDocument (vlax-get-acad-object)) ms (vla-get-ModelSpace doc)) ';
const BLK = '(entmake \'((0 . "BLOCK") (2 . "B") (70 . 0) (10 0.0 0.0 0.0))) (entmake \'((0 . "LINE") (10 0.0 0.0 0.0) (11 1.0 1.0 0.0))) (entmake \'((0 . "ENDBLK")))';

test('PLINE yay seçenekleri: kiriş yönü ANGBASE + ANGDIR, içerilen açı yalnız ANGDIR ile okunur (TEXT / ROTATE ile aynı kural)', async () => {
  const run = async (base, dir, args) => { const w = world(); w.doc.header.ANGBASE = base * Math.PI / 180; w.doc.header.ANGDIR = dir; await w.ev(`(progn (setvar "ANGBASE" (* pi ${base / 180.0})) (setvar "ANGDIR" ${dir}))`); await w.ev(`(command "_.PLINE" "0,0" "_A" ${args} "")`); return w.ents()[0].vertices; };
  // yarıçap 10, içerilen açı 90°: kiriş 10·√2; ANGBASE 90 iken 0° yukarıdır
  let v = await run(90, 0, '"_R" 10 "_A" 90 0'); near(v[1].x, 0, 'x'); near(v[1].y, 10 * Math.SQRT2, 'y'); near(4 * Math.atan(v[0].bulge), Math.PI / 2, 'açı');
  v = await run(0, 1, '"_A" 90 "10,0"'); near(4 * Math.atan(v[0].bulge), -Math.PI / 2, 'saat yönü'); // ANGDIR 1: artı açı saat yönündedir
  v = await run(0, 0, '"_R" 10 "_A" 90 0'); near(v[1].x, 10 * Math.SQRT2, 'x'); near(v[1].y, 0, 'y');
});

test('CHPROP: boş katman adı ve boş çizgi kalınlığı değişmez sayılır; geçersiz ad katman oluşturmaz', async () => {
  const w = world(); w.add(line(0, 0, 10, 0, { lineweight: 29 }));
  await w.ev('(command "_.CHPROP" (entlast) "" "_LA" "" "_LW" "" "")');
  assert.deepEqual([...w.doc.layers.keys()], ['0']); assert.equal(w.ents()[0].lineweight, 29); assert.equal(w.ents()[0].layer, '0');
  await assert.rejects(w.ev('(command "_.CHPROP" (entlast) "" "_LA" "a/b" "")'), /geçersiz katman adı/); assert.deepEqual([...w.doc.layers.keys()], ['0']);
  await w.ev('(command "_.CHPROP" (entlast) "" "_LA" "YENI" "_LW" 0.5 "")'); assert.equal(w.ents()[0].layer, 'YENI'); assert.equal(w.ents()[0].lineweight, 11); // LW_TABLE[11] = 0,50 mm
});

test('entmod tablo kaydı: STYLE 70/71 yazılır, yeni ad ikinci stil oluşturmaz; yazılamayan LTYPE / DIMSTYLE değişikliği nil döner', async () => {
  const w = world(); await w.ev('(progn (entmake \'((0 . "STYLE") (2 . "S1") (3 . "a.shx"))) (setq d (entget (tblobjname "STYLE" "S1"))))');
  assert.equal(await w.ev('(progn (entmod (append d \'((71 . 2) (70 . 4)))) (setq s (tblsearch "STYLE" "S1")) (list (cdr (assoc 71 s)) (cdr (assoc 70 s))))'), '(2 4)');
  w.doc.undo(); assert.equal(await w.ev('(cdr (assoc 71 (tblsearch "STYLE" "S1")))'), '0');
  assert.equal(await w.ev('(entmod (subst \'(2 . "S2") (assoc 2 d) d))'), 'nil'); assert.deepEqual([...w.doc.textStyles.keys()], ['S1']);
  assert.equal(await w.ev('(entmake \'((0 . "STYLE") (2 . "S3") (40 . -3.0)))'), 'nil'); assert.equal(w.doc.textStyles.size, 1);
  for (const [tb, nm, g] of [['LTYPE', 'DASHED', '(3 . "zzz")'], ['DIMSTYLE', 'Standard', '(140 . 9.0)']]) {
    assert.equal(await w.ev(`(progn (setq d (entget (tblobjname "${tb}" "${nm}"))) (entmod (append d '(${g}))))`), 'nil', tb); assert.match(w.text(), new RegExp(`${tb} nesnesinin`));
    assert.equal(await w.ev('(if (entmod d) T)'), 'T', tb); // değişiklik yoksa kayıt geçerlidir
  }
});

test('geçerli katman entmod ile dondurulmaz; dış referans katmanı ActiveX ile geçerli yapılamaz', async () => {
  const w = world(); w.doc.addLayer('X|A');
  assert.equal(await w.ev('(progn (setq d (entget (tblobjname "LAYER" "0"))) (entmod (append d \'((70 . 1)))))'), 'nil'); assert.equal(w.doc.layers.get('0').frozen, false);
  await assert.rejects(w.ev(`(progn ${VLA} (vla-put-ActiveLayer doc (vla-Item (vla-get-Layers doc) "X|A")))`), /Dış referans katmanı/); assert.equal(w.editor.currentLayer, '0');
});

test('blok kendisini içeremez: entmake, entmod ve InsertBlock; boş ya da geçersiz adlı blok eklenmez', async () => {
  const w = world(); await w.ev(`(progn ${BLK} ${VLA})`);
  assert.equal(await w.ev('(progn (entmake \'((0 . "BLOCK") (2 . "B") (70 . 0) (10 0.0 0.0 0.0))) (entmake \'((0 . "INSERT") (2 . "B") (10 0.0 0.0 0.0))) (entmake \'((0 . "ENDBLK"))))'), 'nil');
  assert.deepEqual(w.doc.blocks.get('B').entities.map((e) => e.type), ['LINE']);
  await w.ev('(progn (entmake \'((0 . "BLOCK") (2 . "D") (70 . 0) (10 0.0 0.0 0.0))) (entmake \'((0 . "INSERT") (2 . "B") (10 0.0 0.0 0.0))) (entmake \'((0 . "ENDBLK"))))');
  await assert.rejects(w.ev('(vla-InsertBlock (vla-Item (vla-get-Blocks doc) "B") (vlax-3d-point 0 0) "D" 1 1 1 0)'), /kendisini içeremez/); // dolaylı: D → B → D
  assert.equal(await w.ev('(progn (setq d (entget (cdr (assoc -2 (tblsearch "BLOCK" "D"))))) (entmod (subst \'(2 . "D") (assoc 2 d) d)))'), 'nil');
  assert.deepEqual(w.doc.blocks.get('D').entities.map((e) => e.name), ['B']);
  for (const n of ['', 'a/b']) await assert.rejects(w.ev(`(vla-Add (vla-get-Blocks doc) (vlax-3d-point 0 0) "${n}")`)); assert.deepEqual([...w.doc.blocks.keys()].filter((k) => k[0] !== '*'), ['B', 'D']);
  assert.equal(await w.ev('(vla-get-Name (vla-Add (vla-get-Blocks doc) (vlax-3d-point 0 0) "*U"))'), '"*U1"');
});

test('sıfır ölçek, sıfır yükseklik ve tek noktalı ayna çizgisi sessizce başka değere çevrilmez', async () => {
  const w = world(); w.add(line(0, 0, 10, 0)); await w.ev(`(progn ${BLK} ${VLA})`);
  await assert.rejects(w.ev('(command "_.-INSERT" "B" "0,0" 0 1 0)'), /ölçek sıfır olamaz/); assert.equal(w.ents('INSERT').length, 0);
  await w.ev('(command "_.-INSERT" "B" "0,0" "" "" "")'); assert.equal(w.ents('INSERT')[0].xScale, 1);
  await assert.rejects(w.ev('(vla-put-XScaleFactor (vlax-ename->vla-object (entlast)) 0)'), /ölçek sıfır olamaz/); assert.equal(w.ents('INSERT')[0].xScale, 1);
  await assert.rejects(w.ev('(vla-put-LinetypeScale (vlax-ename->vla-object (entlast)) 0)'), /ölçek/);
  await assert.rejects(w.ev('(command "_.-ATTDEF" "" "TAG" "" "" "0,0" -5 0)'), /yüksekliği/); assert.equal(w.ents('ATTDEF').length, 0);
  assert.equal(await w.ev('(entmake \'((0 . "TEXT") (10 0.0 0.0 0.0) (40 . 0.0) (1 . "x")))'), 'nil'); assert.equal(w.ents('TEXT').length, 0);
  const n = w.ents().length; await assert.rejects(w.ev('(command "_.MIRROR" (entnext) "" "3,3" "3,3" "_N")'), /geçersiz nokta/); await assert.rejects(w.ev('(vla-Mirror (vlax-ename->vla-object (entnext)) (vlax-3d-point 3 3) (vlax-3d-point 3 3))'), /hatalı nokta/); assert.equal(w.ents().length, n);
  // dosyadan gelen sıfır yükseklikli yazı başka bir özelliği için yine düzenlenir
  w.add({ type: 'TEXT', text: 'e', startPoint: { x: 0, y: 0 }, textHeight: 0, rotation: 0 }); w.ents('TEXT')[0].textHeight = 0;
  assert.equal(await w.ev('(progn (setq d (entget (entlast))) (if (entmod (list (assoc -1 d) \'(1 . "f"))) T))'), 'T'); assert.equal(w.ents('TEXT')[0].text, 'f');
});

test('-HATCH: renk adı, gerçek renk ve saydamlık uygulanır; geçersiz değer sessizce atlanmaz', async () => {
  const run = async (opt) => { const w = world(); w.add(pl([[0, 0], [10, 0], [10, 10]], true)); await w.ev(`(command "_.-HATCH" "_P" "_S" ${opt} "_S" (entlast) "" "")`); return w.ents('HATCH')[0]; };
  assert.equal((await run('"_CO" "_RED" "."')).colorIndex, 1); assert.equal((await run('"_CO" 3 "."')).colorIndex, 3);
  const h = await run('"_CO" "_T" "10,20,30" "."'); assert.equal(h.colorIndex, 257); assert.equal(h.color, 0x0a141e);
  const s = await run('"_T" 50'); assert.equal(s.transparencyType, 3); assert.equal(s.transparency, 128); // (1 − 0,5)·255 = 127,5
  assert.equal((await run('"_T" "."')).transparencyType, undefined);
  await assert.rejects(run('"_T" "abc"')); await assert.rejects(run('"_CO" "abc" "."'), /geçersiz renk/);
});

test('ActiveX AddText / AddMText çizimin geçerli yazı stilini kullanır (TEXT komutu ile aynı)', async () => {
  const w = world(); await w.ev(`(progn ${VLA} (entmake '((0 . "STYLE") (2 . "S1") (3 . "a.shx") (41 . 0.8))))`); w.doc.header.TEXTSTYLE = 'S1';
  await w.ev('(progn (vla-AddText ms "a" (vlax-3d-point 0 0) 2.0) (vla-AddMText ms (vlax-3d-point 0 0) 0.0 "b") (command "_.TEXT" "0,0" 2 0 "c"))');
  assert.deepEqual(w.ents().map((e) => e.styleName), ['S1', 'S1', 'S1']); assert.deepEqual(w.ents('TEXT').map((e) => e.xScale), [0.8, 0.8]);
});

test('c:KOMUT içinde UNDO <sayı> rutinden önceki adıma geçse de rutinin sonraki komutları tek geri alma adımıdır', async () => {
  const w = world(); w.add(circ(0, 0, 1)); w.add(circ(0, 0, 2)); w.add(circ(0, 0, 3));
  undoBegin(w.doc, 'X', true); await w.ev(`(progn (command "_.UNDO" 2) (command "_.CIRCLE" "0,0" 4) (command "_.CIRCLE" "0,0" 5) (command "_.CIRCLE" "0,0" 6))`); undoEnd(w.doc);
  const r = () => w.ents().map((e) => e.radius).join(','); assert.equal(r(), '1,4,5,6'); w.doc.undo(); assert.equal(r(), '1'); w.doc.redo(); assert.equal(r(), '1,4,5,6');
});
