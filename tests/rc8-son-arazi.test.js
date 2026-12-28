// rc.8 denemesinde bulunanlar (arazi, GES, yardım): GESDC çizimdeki uzun boyla karar verir, yardım sayfası programda okunur, basılan düğme
// kaçmaz, GESYERLES seçimsiz açılır, uygun olmayan masa plandan görünür, arazi noktası 3B'de görünür. Belge: docs/features/pvelec.md, yardim.md, pvterrain.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { registerHooks } from 'node:module';
import { installDom, El } from './_minidom.js';
import KAT from '../data/catalog/generic/pv-ornek.json' with { type: 'json' };
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { analyzePvElec, elecVerdict, elecWorst } from '../src/pv/elecdesign.js';
import { installSteadyClick } from '../src/ui/keepfocus.js';
import { helpPages, buildHelpIndex, slug } from '../tools/build-help-index.mjs';
import { parsePage, parseInline, renderPage, loadPage, pageSlug } from '../src/help/page.js';
import { dotsOf, collect3D } from '../src/view3d.js';
import { suggestMaxEdge } from '../src/pv/terrain.js';
import * as Y from '../src/ext/pvlayout.js';
import * as A from '../src/ext/pvterrain.js';

registerHooks({ load: (url, ctx, next) => (/help-index\.json$/.test(url) ? { format: 'module', shortCircuit: true, source: `export default ${fs.readFileSync(fileURLToPath(url), 'utf8')}` } : next(url, ctx)) });
const h = (tag, a = {}, ...kids) => { const e = new El(tag); for (const [k, v] of Object.entries(a || {})) { if (v == null || v === false) continue; if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'hidden') e.hidden = v; else if (k === 'class') e.className = v; else e.setAttribute(k, v); } e.append(...kids.flat().filter((x) => x != null && x !== false)); return e; };
const bekle = async (f) => { for (let i = 0; i < 400 && !f(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(f(), String(f)); };

// ---------------- GESDC ----------------
const pv = (id) => structuredClone(KAT.items.find((r) => r.id === id).pv);
const TAS = { id: 'fv-1', name: 'A', module: pv('gen-pv-mod-ornek-550'), inverter: pv('gen-pv-inv-ornek-50k'), site: { Tmin: -10, TambMax: 40 }, config: { ns: 14, np: 2, nInv: 1 } };
const proje = (longest) => ({ ext: { pvlayout: { layouts: [{ strings: { source: 'design', designId: 'fv-1' }, last: { strings: { longest } } }] } } });
const BASE = { sw: { Ue: 1100, Ie: 100 }, spd: { lps: 'no', dc: { type: '2', Ucpv: 1200, Iscpv: 100, Up: 3, lead: 0.4 }, near: { type: '2', Ucpv: 1200, Iscpv: 100, Up: 3, lead: 0.4 }, UwInv: 8, UwMod: 8 } };
const elek = (longest, cfg = {}) => analyzePvElec(TAS, { ...BASE, ...cfg }, { project: longest ? proje(longest) : { ext: {} } });
const kod = (r, c) => r.checks.filter((k) => k.code === c);

test('GESDC: çizimdeki uzun boy sınırı aşıyorsa "Uygun (uyarılarla)" denmez; başlangıç boyuna "girilmiş" denmez', () => {
  const kisa = elek(25), uzun = elek(400), orta = elek(31);
  assert.notEqual(uzun.ok, true); assert.equal(uzun.ok, false); assert.equal(elecWorst(uzun), 'error'); assert.match(elecVerdict(uzun), /UYGUN DEĞİL/);
  assert.ok(kod(uzun, 'PVE.STR.LEN').length > 0);
  for (const k of kod(uzun, 'PVE.STR.LEN')) { assert.doesNotMatch(k.message, /girilmiş/); assert.match(k.message, /ayarda 30 m, çizimdeki en uzun string hattı 400 m .*çizimdeki boyla değerlendirildi/); }
  assert.ok(uzun.groups.every((g) => g.vdDrawn > g.vdTotal * 5) && kisa.groups.every((g) => g.vdDrawn == null), 'MPPT satırı da çizimdeki boyu yazar');
  assert.equal(kod(kisa, 'PVE.STR.LEN').length, 0); assert.notEqual(kisa.ok, false);
  assert.ok(kod(orta, 'PVE.STR.LEN').every((k) => k.severity === 'warning')); assert.equal(orta.ok, kisa.ok, 'sınır aşılmıyorsa yalnız uyarı');
  assert.equal(elek(400, { string: { L: 400 } }).ok, kisa.ok, 'doğru boy girilince kesit ona göre seçilir');
});

test('GESDC başlığı kontrol edilemeyen ölçütü adıyla söyler', () => {
  const r = elek(null, { string: { L: null } }); assert.equal(r.ok, null);
  assert.match(elecVerdict(r), /string kablosu gerilim düşümü \(PVE\.STR\.VD\).*DC toplam gerilim düşümü \(PVE\.VD\.TOTAL\)/);
});

// ---------------- yardım ----------------
test('yardım sayfaları: dizindeki her belge vardır; geliştirici metni yoktur, örnekteki kod bloğu bütündür, HTML üretilmez', () => {
  const P = helpPages(), idx = buildHelpIndex();
  assert.deepEqual([...P.keys()].sort(), idx.sources.map((f) => f.replace('docs/features/', '').replace(/\.md$/, '')).sort());
  const B = parsePage(P.get('pvterrain')), kodlar = B.filter((b) => b.t === 'code');
  assert.ok(kodlar.some((b) => b.s.split('\n').length === 30 && b.s.startsWith('1;481980;4419980;97.62')), '30 nokta satır satır');
  assert.ok(B.some((b) => b.t === 'table' && b.rows.some((r) => r[0] === 'Sıra adımı' && /6,12 m/.test(r[1])))); assert.ok(B.some((b) => b.t === 'list' && b.ordered && b.start === 3));
  for (const [f, s] of P) { assert.match(s, /^# \S/, f); assert.doesNotMatch(s, /geliştirici -->|\bsrc\/|\btests\/|\u0001/, f); }
  // aranan bölümün bağlantısı sayfada bulunur
  const at = new Map([...P].map(([f, s]) => [f, renderPage(h, s, { go() {}, has: () => true }).anchors])), yok = [];
  for (const d of idx.docs) { const f = idx.files[d.f].file; if (d.anchor && !at.get(f.replace('docs/features/', '').replace(/\.md$/, '')).has(d.anchor)) yok.push(`${f}#${d.anchor}`); }
  assert.deepEqual(yok, []); assert.equal(pageSlug('Kot, İz ve "Ayak"'), slug('Kot, İz ve "Ayak"'));
});

test('sayfa ayrıştırma: iç içe liste, satır içi biçim, etiket gibi görünen yazı', () => {
  assert.deepEqual(parsePage('- a\n  - b\n  - c\n- d\n  devam\n\n1. x\n\n```\n<b>k</b>\n```\n'), [
    { t: 'list', ordered: false, start: 1, items: [{ s: 'a', sub: [{ t: 'list', ordered: false, start: 1, items: [{ s: 'b', sub: [] }, { s: 'c', sub: [] }] }] }, { s: 'd devam', sub: [] }] },
    { t: 'list', ordered: true, start: 1, items: [{ s: 'x', sub: [] }] }, { t: 'code', s: '<b>k</b>' }]);
  assert.deepEqual(parseInline('**K** `*U` [ad](#x) 2*3*4 <img src=x>'), [{ t: 'b', c: [{ t: 'text', s: 'K' }] }, { t: 'text', s: ' ' }, { t: 'code', s: '*U' }, { t: 'text', s: ' ' }, { t: 'link', to: '#x', c: [{ t: 'text', s: 'ad' }] }, { t: 'text', s: ' 2*3*4 <img src=x>' }]);
  const R = renderPage(h, '# B\n\n<script>1</script> [a](#var) [b](#yok) [c](https://x.y)\n', { go() {}, has: (n) => n === 'var' }), kok = h('div', {}, ...R.nodes);
  assert.equal(kok.querySelectorAll('a').length, 1); assert.equal(kok.querySelector('script'), null); assert.match(kok.textContent, /<script>1<\/script>/);
});

test('YARDIMARA: sonuca basınca sayfa aynı pencerede okunur; sayfada ara, bağlantı, geri; açılamayınca söylenir', async () => {
  installDom(); const P = helpPages(), eski = globalThis.fetch, istek = [];
  globalThis.fetch = async (u) => { const n = /yardim\/([\w-]+)\.md$/.exec(u)[1]; istek.push(n); return n === 'pvyield' ? { ok: false, status: 404 } : { ok: true, status: 200, text: async () => P.get(n) }; };
  try {
    let form; setHost({ h, app: {}, editor: {}, openDlg: (fn) => { form = new El('form'); document.body.append(form); fn(form, () => {}, () => {}); } });
    const { openHelpSearch } = await import('../src/ext/agent-help.js');
    openHelpSearch('adım adım örnek arazi'); await bekle(() => form.querySelector('.vc-help-open')); assert.deepEqual(istek, [], 'sayfa yalnız istenince iner');
    const ac = [...form.querySelectorAll('.vc-help-open')].find((a) => /Eğimli arazide GES/.test(a.textContent)), sayfa = form.querySelector('.vc-page');
    ac.click(); await bekle(() => /481980;4419980/.test(sayfa.textContent)); assert.ok(sayfa.querySelector('pre') && sayfa.querySelector('th'));
    const [liste, ara] = form.querySelectorAll('input'), dugme = (x) => form.querySelectorAll('button').find((b) => b.textContent === x);
    ara.value = 'IKLIMVERISI'; ara.fire('input'); assert.ok(sayfa.querySelectorAll('.vc-hit').length > 0); assert.equal(sayfa.querySelectorAll('.vc-hit-on').length, 1); assert.match(form.textContent, /1 \/ \d+/);
    sayfa.querySelectorAll('a')[0].click(); await bekle(() => istek.length === 2); await bekle(() => !/481980/.test(sayfa.textContent) || istek[1] === 'pvyield');
    dugme('Geri').click(); await bekle(() => /481980;4419980/.test(sayfa.textContent)); dugme('Geri').click(); assert.equal(sayfa.parentNode.hidden, true); assert.equal(liste.parentNode.parentNode.hidden, false);
    await assert.rejects(loadPage('pvyield'), /404/); await assert.rejects(loadPage('../x')); await assert.rejects(loadPage('abc', async () => ({ ok: true, text: async () => '<!doctype html>' })), 'sunucunun ana sayfası belge sayılmaz');
  } finally { globalThis.fetch = eski; }
});

// ---------------- kayan düğme ----------------
test('basınca pencere yeniden çizilirse yerine gelen tek aynı düğmeye basılır; belirsizse, kapalıysa ya da soru açıldıysa basılmaz; onay kutusu da kaçmaz', () => {
  installDom(); installSteadyClick(document);
  let n = 0; const form = new El('form'); document.body.append(form);
  const dugme = (label, a = {}) => { const b = h('button', { class: 'btn', onclick: () => { n++; }, ...a }, label); b.isConnected; return b; };
  const bas = (b) => b.fire('pointerdown', { button: 0, isPrimary: true, clientX: 5, clientY: 5 }), birak = (e, o = {}) => e.fire('pointerup', { clientX: 5, clientY: 5, ...o });
  let b = dugme('Yerleştir'); form.append(b); bas(b); form.replaceChildren(dugme('Kapat'), dugme('Yerleştir')); birak(form); assert.equal(n, 1);
  b = dugme('Sil'); form.replaceChildren(b); bas(b); form.replaceChildren(dugme('Sil'), dugme('Sil')); birak(form); assert.equal(n, 1, 'iki aynı düğme');
  b = dugme('Tamam'); form.replaceChildren(b); bas(b); form.remove(); const soru = new El('form'); soru.append(dugme('Tamam')); document.body.append(soru); birak(soru); assert.equal(n, 1, 'araya giren soru onaylanmaz');
  document.body.append(form); b = dugme('Ekle'); form.replaceChildren(b); bas(b); form.replaceChildren(dugme('Ekle', { disabled: 'x' })); form.querySelector('button').disabled = true; birak(form); birak(form, { clientX: 90 }); assert.equal(n, 1);
  let y = 0, k = 0; const kutu = h('input', { type: 'checkbox', onclick: () => { k++; } }); kutu.getBoundingClientRect = () => ({ left: 0, top: y }); form.replaceChildren(kutu); bas(kutu); y = 20; birak(form); assert.equal(k, 1);
});

test('GESYERLES: sonuç uzayıp kısalınca düğmeler yerinden oynamaz (kaydırma alanının altında durur, sonra gelen satır yok)', () => {
  const s = fs.readFileSync(new URL('../src/ext/pvlayout.js', import.meta.url), 'utf8');
  assert.match(s, /const buttons = [^\n]*position:sticky;bottom:0/); assert.match(s, /wrap\.replaceChildren\(g, out, [^\n]*, buttons\);/);
});

// ---------------- GESYERLES ----------------
test('GESYERLES: seçim istemi boş geçilince de çalışır; öteki seçim komutları sessizce biter', () => {
  const doc = new CadDocument(), msgs = [], renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [0, 0, 800, 600], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {} };
  const app = { renderer, doc, message: (m) => msgs.push(m), prompt() {}, onTool() {} }, ed = new Editor(app);
  setHost({ doc, modelDoc: doc, app, editor: ed, h, project: () => ({ ext: {} }), saveProject() {}, unitMm: () => 1000, openDlg() {} });
  let boq = 0; registry.actions.sonarazi_x = () => { boq++; }; registry.needsSel.add('sonarazi_x');
  ed.run('GESYERLES'); assert.equal(ed.pendingCommand, 'pvlayout'); ed.enter(); assert.equal(ed.pendingCommand, null); assert.match(msgs.join('\n'), /GESYERLES: çatı\/arazi sınırını/);
  ed.pendingCommand = 'sonarazi_x'; ed.enter(); assert.equal(boq, 0); delete registry.actions.sonarazi_x; registry.needsSel.delete('sonarazi_x');
});

const nokta = (x, y, z) => ({ type: 'POINT', layer: 'KOT', colorIndex: 256, position: { x, y, z } });
function saha(units = 6) {
  const doc = new CadDocument(), project = { list: [], ext: {} }; doc.units = units; doc.addLayer('KOT');
  setHost({ h, doc, modelDoc: doc, app: { message() {} }, editor: { doc, sel: new Set() }, renderer: { request() {} }, toast() {}, renderLayers() {}, fmt: (v) => String(v), project: () => project, saveProject() {}, unitMm: () => (units ? 1000 : 1) });
  const P = []; for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) P.push(nokta(i * 20, j * 20, 100 + (i > 2 ? (i - 2) * 3 : 0)));
  doc.addEntities('kot', P);
  const T = Object.assign(A.newTerrain({ rule: { layers: ['KOT'], kinds: ['point'] } }), { maxEdge: 60, zErr: 0.02 });
  const [id] = doc.addEntities('p', [{ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: 1, constantWidth: 0, vertices: [[5, 5], [95, 5], [95, 95], [5, 95]].map(([x, y]) => ({ x, y, bulge: 0 })) }]);
  return { doc, T, L: Y.newLayout(Y.geomFromEntities([doc.items.get(id).e], doc.blocks)) };
}
test('arazili yerleşim: uygun olmayan masanın modülleri kırmızıdır, kırmızı ve turuncu evirici rengi olmaz', () => {
  const { doc, T, L } = saha(); Y.setTerrain(L, T.id);
  Object.assign(L.terrain, { follow: 'row', tauMax: 4, guMax: 90, gvMax: 90, cMin: 0.1, footF: 0.5, footR: 2.5, legMin: 0.01, legMax: 1.5, cont: false });
  const r = Y.placeLayout(doc, L); assert.ok(r.ok, r.errors?.join()); const S = r.res.layout, kotu = S.tables.filter((t) => t.state === false).length; assert.ok(kotu > 0 && kotu < S.tables.length, `${kotu}/${S.tables.length}`);
  const M = doc.order.map((id) => doc.items.get(id).e).filter((e) => e.layer === Y.LAYERS.mod), beklenen = S.modules.filter((m) => S.tables[m.table].state === false).length;
  assert.equal(M.filter((e) => e.colorIndex === 1).length, beklenen); assert.ok(M.every((e) => e.colorIndex !== 30)); assert.ok(M.some((e) => ![1, 30].includes(e.colorIndex)));
});

test('en uzun kenar sınırı bütün üçgenleri dışlayınca öneri yine bulunur; birimsiz çizimde sığmama iletisi birimi söyler', () => {
  const { T, doc } = saha(); const iyi = A.terrainState(T.id, doc), v = suggestMaxEdge(iyi.tin); T.maxEdge = 0.07;
  const st = A.terrainState(T.id, doc); assert.equal(st.state, false); assert.equal(st.tin, null); assert.equal(suggestMaxEdge(null, st.stats.medEdge), v); assert.ok(v > 20);
  const K = saha(0), r = Y.placeLayout(K.doc, K.L); assert.equal(r.ok, false); assert.match(r.errors[0], /^Çizimin birimi tanımsız.*UNITS.*Sınır içine hiç masa sığmadı/);
});

test('3B: nokta nesneleri benek olarak ayrılır, çizgiler ayrılmaz', () => {
  const doc = new CadDocument(); doc.addEntities('x', [nokta(1, 2, 3), { type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 5, y: 0, z: 0 } }]);
  const d = [...collect3D(doc, () => '#fff').lines.values()].flatMap((a) => dotsOf(a)); assert.deepEqual(d.map(Number), [1, 2, 3]);
});
