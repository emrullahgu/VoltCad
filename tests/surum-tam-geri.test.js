// Sürümü geri yükleme çizimin tamamını getirir: pano projesi, paftalar, ağ modeli, gruplar, stiller, çizimle saklanan veriler; tek geri alma adımıdır
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepared, release, snapshot, diff, settle } from './_geri-duzenek.js';
import { createGroup } from '../src/groups.js';
import { registry } from '../src/ext-api.js';
import { SYSVARS } from '../src/sysvars.js';

const bekle = async (f) => { for (let i = 0; i < 400; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 5)); } assert.fail('zaman aşımı'); };
const son = (W) => W.msgs.at(-1)[0];
const kaydet = async (W, ad) => { W.go('-SURUM', 'S', ad); await bekle(() => W.msgs.some((m) => m[0].includes(ad) && /kaydedildi/.test(m[0]))); await settle(); };
const geri = async (W, ad) => { const n = W.msgs.length; W.go('-SURUM', 'R', ad); await bekle(() => W.msgs.slice(n).some((m) => /geri yüklen|bu sürümle aynı/.test(m[0]))); await settle(); };
const kanca = (doc, key, v) => registry.nativeHooks.find((k) => k.key === key).load(doc, v);
const MSG = async (f) => { try { await f(); } finally { release(); } };

test('her bölüm sürümdeki hâline döner; geri al ve yinele tam, tek adım', () => MSG(async () => {
  const W = await prepared(), { doc, project } = W;
  project.ext = { mvprot: { title: 'A', devices: [] } }; project.source = { SkQ: 250, Sr: 400, uk: 4, Pk: 4.6, Ur: 400, c: 1.1 };
  kanca(doc, 'net', { sources: [{ id: 's1', name: 'Trafo', kind: 'grid' }] }); kanca(doc, 'views', { list: [{ name: 'V1', cx: 1, cy: 2, w: 10, h: 10 }] });
  createGroup(doc, { name: 'G1', desc: '', ids: [W.ids[0], W.ids[1]] }); const pafta = doc.layouts[0]; await settle();
  registry.sideState.settle(doc); const once = snapshot(W); await kaydet(W, 'Onay A'); assert.deepEqual(diff(once, snapshot(W)), []);

  project.list[0].circuits[0].P = 9; project.list.push({ ...structuredClone(project.list[1]), name: 'YENİ' }); project.ext.mvprot.title = 'B'; project.source.Sr = 630;
  kanca(doc, 'net', { sources: [{ id: 's1', name: 'Trafo', kind: 'grid' }, { id: 's2', name: 'Jen', kind: 'gen' }] }); kanca(doc, 'views', undefined); kanca(doc, 'revisions', { list: [{ id: 'r1', rev: '1', desc: 'İlk' }] });
  doc.deleteIds('sil', [W.ids[0]]); doc.addLayer('YENİ-K', '#123456'); doc.addEntities('ek', [{ type: 'LINE', layer: 'YENİ-K', startPoint: { x: 1, y: 1 }, endPoint: { x: 5, y: 5 } }]);
  doc.groups.clear(); createGroup(doc, { name: 'G2', desc: '', ids: [W.ids[2]] });
  doc.textStyles.set('STANDARD', { ...doc.textStyles.get('STANDARD'), widthFactor: 0.6 }); SYSVARS.set('FILLETRAD', 12, { ctx: { doc } });
  const pd = doc.paperDoc(pafta); pd.addEntities('paftada', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 9, y: 9 } }]);
  doc.layouts = [...doc.layouts, { name: 'EK', tab: 2, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [], viewports: [] }];
  registry.sideState.settle(doc); await settle();
  const sonra = snapshot(W), n = doc.undoStack.length, sil = (d) => d.filter((x) => !/^(blocks|textStyles|ltypes)\.[^.]+: undefined|^(idMap|groups\.\d+\.ids)\.|\.ext\.standards: undefined/.test(x)); // fazladan tanım silinmez; oturum kimliği; kendiliğinden oluşan ayar

  await geri(W, 'Onay A');
  assert.deepEqual(sil(diff(once, snapshot(W))), []); assert.equal(doc.undoStack.length, n + 1); assert.deepEqual([...doc.groups.values()].map((g) => [g.name, g.ids.length]), [['G1', 2]]); assert.equal(W.project, project, 'açık pencereler aynı projeye bağlı kalır');
  for (const re of [/paftalar/, /gruplar/, /pano projesi/, /ağ modeli/, /revizyon kayıtları/, /yazı stili/, /çizim değişkenleri/, /adlandırılmış görünümler/]) assert.match(son(W), re);
  doc.undo(); await settle(); assert.deepEqual(diff(sonra, snapshot(W)), []); assert.equal(doc.layouts[0], pafta); assert.equal(doc.layouts[0]._doc.undoStack.length, 1, 'paftanın kendi geri alma geçmişi kalır');
  doc.redo(); await settle(); assert.deepEqual(sil(diff(once, snapshot(W))), []);
  project.ext.dwgout = { son: 'a.dwg' };
  await geri(W, 'Onay A'); assert.match(son(W), /zaten bu sürümle aynı/); assert.equal(doc.undoStack.length, n + 1);
}));

test('yalnız pano değiştiyse de tek adımdır; pencere sorusu değişecek bölümleri sayar, Hayır hiçbir şeyi değiştirmez', () => MSG(async () => {
  const W = await prepared(), { doc, project, host } = W;
  await kaydet(W, 'Onay B'); project.list[0].name = 'BAŞKA'; registry.sideState.settle(doc);
  let soru = ''; host.confirm = async (_, m) => { soru = m; return false; };
  const el = host.h('div'), tab = registry.tabs.find((x) => x.key === 'gecmis'); document.body.append(el); tab.render(el);
  await bekle(() => /Onay B/.test(el.textContent)); const dugme = () => el.querySelectorAll('button').find((b) => b.textContent === 'Geri yükle'), n = doc.undoStack.length;
  dugme().click(); await bekle(() => soru); await settle(); assert.match(soru, /sürümdeki hâline dönecek bölümler: pano projesi/); assert.match(soru, /kaldırılır/); assert.equal(project.list[0].name, 'BAŞKA'); assert.equal(doc.undoStack.length, n);
  host.confirm = async () => true; dugme().click(); await bekle(() => project.list[0].name === 'ADP'); await settle();
  assert.equal(doc.undoStack.length, n + 1); doc.undo(); assert.equal(project.list[0].name, 'BAŞKA');
}));

test('geri gelmeyen bölüm söylenir: bulut bağı ve kaynak dosya kaydı yerinde kalır; hata veren bölüm de adıyla bildirilir', () => MSG(async () => {
  const W = await prepared(), { doc } = W;
  await kaydet(W, 'Onay C'); doc._srcHdr = { LUPREC: 3 }; doc.net = { sources: [{ id: 's9', name: 'X', kind: 'grid' }] }; registry.sideState.settle(doc);
  const k = registry.nativeHooks.find((x) => x.key === 'net'), asil = k.load; k.load = () => { throw new Error('bozuk'); };
  const warn = console.warn; console.warn = () => {}; try { await geri(W, 'Onay C'); } finally { k.load = asil; console.warn = warn; }
  assert.match(son(W), /Geri yüklenmeyen bölümler: kaynak DWG \/ DXF dosyasından aynen taşınan veriler, ağ modeli/); assert.deepEqual(doc._srcHdr, { LUPREC: 3 }); assert.equal(W.msgs.at(-1)[1], true);
}));

test('SURUM: onaylı sürümün adı yeni sürüme verilmez (büyük / küçük harf farkıyla da); onaysız ad serbesttir', () => MSG(async () => {
  const W = await prepared(); W.doc.uid ||= 'd1'; await kaydet(W, 'Teslim'); await kaydet(W, 'Taslak');
  const { listVersions, setApproval, guardApprovedName } = await import('../src/versions.js'), { journal } = await import('../src/ext/journal.js'), store = journal.store;
  const list = await listVersions(store, null), m = list.find((x) => x.name === 'Teslim'); await setApproval(store, m.id, 'Ali');
  const ileti = async (ad) => { const n = W.msgs.length; W.go('-SURUM', 'S', ad); await bekle(() => W.msgs.length > n && /kaydedildi|zaten var/.test(son(W))); await settle(); return son(W); };
  assert.match(await ileti('TESLİM'), /"Teslim" adlı sürüm zaten var\. Onaylı: Ali\. .*başka bir ad verin/); assert.match(await ileti('Taslak'), /kaydedildi/); assert.match(await ileti('Teslim 2'), /kaydedildi/);
  assert.equal((await listVersions(store, null)).filter((x) => /^teslim$/i.test(x.name)).length, 1);
  assert.doesNotThrow(() => guardApprovedName([{ id: 'a', name: 'X', approved: { by: 'Ali' } }], 'X', 'a'), 'kendi adı');
}));
