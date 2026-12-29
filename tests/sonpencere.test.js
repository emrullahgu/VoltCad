// rc.8 son pencere bulguları (elektrik-4, -11, -12, -15; dosya-2, -4, -5, -6, -8): her test düzeltmeden önce başarısızdı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { kur, dugme, bekle, yaz } from './_bosdeger.js';
import { registry } from '../src/ext-api.js';
import { defaultState, computeCost, priceConflicts, useList } from '../src/boqcost.js';
import { addList, compute, priceChoice } from '../src/ext/boqcost.js';
import { priceImportFlow } from '../src/ext/budget.js';
import '../src/ext/progress.js';
import { contractTotal } from '../src/progress/contract.js';

const rd = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const ek = (item, qty, unit = 'm') => ({ id: item, cat: 'Ek kalemler', item, unit, qty, panel: '' });
const csv = (...r) => ['Poz No;Tanım;Birim;Birim Fiyat', ...r].join('\n');
function ortam(cost = {}) {
  const project = { list: [], cur: 0, source: null, ext: { boqcost: { ...defaultState(), vatOn: false, extra: [ek('Kablo', 100), ek('Boru', 10)], ...cost } } }, H = kur({ project });
  const el = H.h('div'); document.body.append(el);
  const ciz = () => { registry.tabs.find((x) => x.key === 'boqcost').render(el); return el; };
  return { H, project, st: project.ext.boqcost, ciz };
}
const fark = (el) => el.querySelectorAll('[data-price-diff]');

// ---------------------------------------------------------------- elektrik-4
test('başka adla yüklenen liste: farklı fiyat, geçerli liste ve toplam gösterilir; tek düğmeyle geçilir', async () => {
  const o = ortam();
  addList(csv('K1;Kablo;m;30', 'K2;Boru;m;5'), 'fiyat'); await bekle();
  assert.equal(compute().cost.subtotal, 3050); assert.equal(o.H.form, null, 'tek listede soru yok');
  addList(csv('K1;Kablo;m;33,12345', 'K2;Boru;m;5'), 'fiyat2'); await bekle();
  const f = o.H.form.textContent;
  assert.match(f, /1 pozun fiyatı "fiyat2" listesinde farklı\. Şu anda geçerli liste: "fiyat"/);
  assert.match(f, /K1/); assert.doesNotMatch(f, /K2/); assert.match(f, /33,12345/); assert.match(f, /3\.050,00 TRY → 3\.362,35 TRY/);
  assert.equal(compute().cost.subtotal, 3050, 'sorulmadan fiyat değişmez');
  dugme(o.H.form, /Yeni fiyatlara geç/).click(); await bekle();
  assert.equal(compute().cost.subtotal, 3362.35); assert.equal(o.st.lists[0].name, 'fiyat2');
  assert.equal(fark(o.ciz())[0].querySelector('.bad'), null, 'bilinen fark uyarı değildir');
});
test('"Şimdiki fiyatlar kalsın": fiyat değişmez, sekmede bilgi kalır; liste fiyatı değişirse yeniden uyarılır', async () => {
  const o = ortam();
  addList(csv('K1;Kablo;m;30'), 'fiyat'); addList(csv('K1;Kablo;m;33'), 'fiyat2'); await bekle();
  let el = o.ciz(); assert.ok(fark(el)[0].querySelector('.bad'), 'yanıt verilmeden uyarı');
  dugme(el, /Eşlenmeyen \/ sorunlu/).click(); assert.match(el.textContent, /⚠ Kablo/); assert.doesNotMatch(el.textContent, /sorunlu kalem yok/);
  dugme(o.H.form, /kalsın/).click(); await bekle();
  el = o.ciz(); assert.equal(compute().cost.subtotal, 3000); assert.match(fark(el)[0].textContent, /geçerli liste: "fiyat"/); assert.equal(fark(el)[0].querySelector('.bad'), null);
  addList(csv('K1;Kablo;m;34'), 'fiyat2'); await bekle();
  assert.ok(fark(o.ciz())[0].querySelector('.bad'));
});
test('FIYATAL da sorar; aynı numara başka malzemedeyse kendiliğinden seçilmez', async () => {
  const o = ortam();
  addList(csv('K1;Kablo;m;30', 'K2;Boru;m;5'), 'fiyat'); await bekle();
  const p = priceImportFlow({ name: 'fiyat2.csv', data: csv('K1;Kablo;m;33', 'K2;Kaçak akım rölesi;adet;900') }); await bekle();
  dugme(o.H.form, /İçe aktar/).click(); await bekle();
  assert.match(o.H.form.textContent, /başka malzeme olabilir/);
  assert.deepEqual(o.H.form.querySelectorAll('input').map((x) => !!x.checked), [false, true]); // Boru, Kablo
  dugme(o.H.form, /Yeni fiyatlara geç/).click(); await p;
  assert.equal(compute().cost.subtotal, 3350); // 100 × 33 + 10 × 5
});
test('aynı fiyat uyarı vermez: birim çevrilir; boş fiyat ve satır numarası karşılaştırılmaz', () => {
  const L = (id, ...items) => ({ id, name: id, currency: 'TRY', items: items.map(([poz, unit, price]) => ({ poz, desc: 'Kablo', unit, price, currency: 'TRY' })) });
  const st = { ...defaultState(), map: { a: { poz: 'P1', list: 'A', waste: 5 } }, lists: [L('A', ['P1', 'm', 30], ['#2', 'm', 1]), L('B', ['P1', '100 m', 3000]), L('C', ['P1', 'm', null], ['#2', 'm', 9]), L('D', ['P1', 'km', 31000])] };
  const lines = computeCost([{ key: 'a', cat: 'Kablolar', item: 'Kablo', unit: 'm', qty: 10, byPanel: {} }], st).lines;
  const d = priceConflicts(lines, st.lists); assert.deepEqual(d.map((c) => c.otherList.id), ['D']);
  useList(st, 'D', d, ['a']); assert.deepEqual(st.map.a, { poz: 'P1', list: 'D', waste: 5 }); assert.deepEqual(st.lists.map((l) => l.id), ['D', 'A', 'B', 'C']);
});
test('listeye geçiş dondurulmuş sözleşmenin fiyatını değiştirmez', async () => {
  const o = ortam();
  addList(csv('K1;Kablo;m;30', 'K2;Boru;m;5'), 'fiyat'); await bekle(); registry.actions.progresscontract(); await bekle();
  const once = JSON.stringify(o.project.ext.progress.contract); assert.equal(contractTotal(o.project.ext.progress.contract), 3050);
  addList(csv('K1;Kablo;m;33'), 'fiyat2'); await bekle();
  assert.match(o.H.form.textContent, /sözleşmenin ve hak edişlerin fiyatları değişmez/);
  dugme(o.H.form, /Yeni fiyatlara geç/).click(); await bekle();
  assert.equal(compute().cost.subtotal, 3350); assert.equal(JSON.stringify(o.project.ext.progress.contract), once);
});
// ---------------------------------------------------------------- elektrik-11
test('ark parlaması, akü ve röle iletileri Türkçede ondalık virgülle yazılır', async () => {
  const { numIn, t, tOut } = await import('../src/i18n.js');
  assert.equal(numIn(t, 11, 2), '11,00'); assert.equal(numIn(tOut, 34.5), '34,5'); assert.equal(numIn(t, 'x'), 'x'); assert.equal(numIn(t, null), null);
  const { motorModelName } = await import('../src/net/motordyn.js');
  assert.equal(motorModelName('dcage'), 'Çift kafes'); assert.equal(motorModelName('ckt'), 'Eşdeğer devre');
  const { tempFactor } = await import('../src/dc/battery.js');
  assert.match(tempFactor({ T_C: 10 }).src, /\d,\d %\/K/);
});
test('hesap modüllerinde çeviri parametresi noktalı toFixed ile verilmez', () => {
  // SVG koordinatı, dosya yazımı ve ayarlar bu desene girmez; yalnız "ad: ifade.toFixed(n)" biçimindeki ileti parametresi (tam sayıya yuvarlama hariç)
  const bad = [];
  const gez = (d) => { for (const e of fs.readdirSync(new URL(`../src/${d}/`, import.meta.url), { withFileTypes: true })) if (e.name.endsWith('.js')) rd(`src/${d}/${e.name}`).split('\n').forEach((l, i) => {
    if (/^\s*(\/\/|\*)|'<line /.test(l)) return;
    for (const m of l.matchAll(/\b[tT](?:n|Out|nOut)?\('(?:[^'\\]|\\.)*',(?: [^{}]*,)? \{([^{}]*)\}/g)) if (/(^|[^+\w)]) ?\w+: (?!\+)(?:\((?:[^()]|\([^()]*\))*\)|[\w.?]+)\.toFixed\([1-9]\)(?!\)?\.(?:replace|toLocale))/.test(m[1])) bad.push(`${d}/${e.name}:${i + 1}`);
  }); };
  ['ext', 'net', 'dc', 'arcflash', 'tcc'].forEach(gez);
  assert.deepEqual(bad, []);
});
test('KORUMA, akü ve kalkış grafiği yazıları: 34,5/0,4 kV; 0,25', () => {
  const mv = rd('src/ext/mvprot.js'), md = rd('src/ext/motordyn.js');
  assert.doesNotMatch(mv, /U: p\.(up|down)\.U[ ,}]/); assert.doesNotMatch(md, /\$\{v\.toFixed\(2\)\}/); assert.doesNotMatch(md, /td\(r\.mdl\.kind/);
});

// ---------------------------------------------------------------- elektrik-12, dosya-4
test('geniş pencereler ve okunur seçim kutuları', async () => {
  const css = rd('src/style.css');
  assert.match(css, /\.dlg:has\(> form\.wide\) \{ width: min\(1240px, 97vw\)/);
  assert.match(css, /:where\(\.count-table td\) > select \{ width: auto; max-width: 16em; \}/);
  ortam();
  const { registry: R } = await import('../src/ext-api.js');
  await import('../src/ext/busbar.js'); await import('../src/ext/atex.js');
  const { H } = ortam();
  for (const k of ['busway', 'firerule', 'atex_zone', 'atex_list']) { R.actions[k](H.editor, H.app); await bekle(); assert.ok(H.form.classList.contains('wide'), k); }
  R.actions.busway(H.editor, H.app); await bekle();
  const cift = H.form.querySelectorAll('.pair'); assert.equal(cift.length, 6);
  assert.deepEqual(cift.map((x) => [x.textContent.trim(), x.querySelector('input').getAttribute('data-bws')]), [['ΔU sınırı %', 'duMax'], ['Ortam °C', 'Ta'], ['kH', 'kH'], ['kM', 'kM'], ['θ ΔU °C', 'theta'], ['tk s', 'tk']]);
  assert.match(rd('src/ext/precheck.js'), /const prof = h\('select', \{ style: 'flex:1 1 100%'/);
  assert.match(rd('src/ext/demand.js'), /'data-k': 'pprofile', style: 'width:150px'/); assert.match(rd('src/ext/demand.js'), /'data-k': 'pcls', style: 'width:150px/);
});

// ---------------------------------------------------------------- elektrik-15
test('şartname: "3x70+35" dört damarlıdır ve küçük damarın kesiti yazılır', async () => {
  const { itemHint, catalogAttributes } = await import('../src/spec/sartname.js');
  const oku = (item) => { const a = Object.fromEntries(catalogAttributes(null, itemHint({ cat: 'Kablolar', item })).map((x) => [x.key, x.value])); return [a.cores, a.S]; };
  assert.deepEqual(oku('NYY 3x70+35'), ['4', '3×70 + 1×35 mm²']);
  assert.deepEqual(oku('NYY 3x240+120'), ['4', '3×240 + 1×120 mm²']);
  assert.deepEqual(oku('NYY 3x95+2x50'), ['5', '3×95 + 2×50 mm²']);
  assert.deepEqual(oku('NYCWY 3x95/50'), ['3', '3×95/50 mm²']);
  assert.deepEqual(oku('NYY 5x16'), ['5', '16 mm²']); assert.deepEqual(oku('NYM 3x2,5'), ['3', '2,5 mm²']);
});

// ---------------------------------------------------------------- dosya-2, dosya-5, dosya-6
test('PROJEPAKET: fiyat başlangıçta kapalıdır, seçim hatırlanmaz, fiyatlı belgeler sonuç iletisinde adıyla yazılır', async () => {
  const { _run, makePackage, packContext, packParts } = await import('../src/ext/projpack.js');
  const { unzipSync } = await import('three/examples/jsm/libs/fflate.module.js');
  const o = ortam({ lists: [{ id: 'L', name: 'L', currency: 'TRY', items: [{ poz: 'K1', desc: 'Kablo', unit: 'm', price: 43215, currency: 'TRY' }] }], map: { 'Ek kalemler|Kablo': { poz: 'K1', list: 'L' } } });
  o.H.app.fileName = 'ev.dxf';
  const adlar = (r) => Object.keys(unzipSync(r.zip)).filter((k) => /05_/.test(k)).map((k) => k.split('/').pop()).sort();
  const r = await makePackage({ keys: undefined, combined: false });
  assert.deepEqual(adlar(r), ['ev_metraj.csv', 'ev_metraj.xlsx']); assert.deepEqual(r.priced, []);
  const m = Buffer.from(Object.entries(unzipSync(r.zip)).find(([k]) => /metraj\.csv/.test(k))[1]).toString('utf8');
  assert.match(m, /"?Ek kalemler"?;"?Kablo"?;"?100"?;"?m/); assert.doesNotMatch(m, /43215|43\.215/);
  const f = await makePackage({ keys: ['boq', 'cost'] });
  assert.deepEqual(f.priced.filter((x) => /kesif_maliyet/.test(x)), ['ev_kesif_maliyet.csv', 'ev_kesif_maliyet.xlsx', 'ev_kesif_maliyet.pdf']); assert.ok(f.priced.includes(f.pdfName));
  // pencere: kutu kapalı açılır; açılıp paket üretilince ileti adları sayar; sonraki pakette yine kapalıdır
  const kutu = () => o.H.form.querySelectorAll('label').find((x) => /FİYATLI/.test(x.textContent)).querySelector('input');
  for (let i = 0; i < 2; i++) {
    const p = _run(); await bekle(); assert.ok(!kutu().checked, `${i + 1}. paket`);
    kutu().checked = true; kutu().fire('change'); o.H.toasts.length = 0; dugme(o.H.form, /Paketi oluştur/).click(); await p;
    assert.match(o.H.toasts.map((x) => x[0]).join('\n'), /Bu pakette fiyat var: .*ev_kesif_maliyet\.xlsx/);
  }
  assert.equal(packContext().meta.author, '', 'yer tutucu "kullanıcı" kapağa yazılmaz');
  assert.match(packParts(packContext()).find((x) => x.part.key === 'light').reason, /AYD \(lümen yöntemi\) sonucu bu rapora girmez/);
});
test('PROJEPAKET: fiyatsız projede keşif miktarları metraj belgesiyle girer, fiyatlı bölüm seçilemez', async () => {
  const { makePackage, packContext, packParts } = await import('../src/ext/projpack.js');
  ortam();
  const r = await makePackage({ keys: ['boq'], combined: false });
  assert.deepEqual(r.rows.map((x) => x.kind), ['CSV', 'XLSX']); assert.deepEqual(r.priced, []);
  assert.equal(packParts(packContext()).find((x) => x.part.key === 'cost').ok, false);
});

// ---------------------------------------------------------------- dosya-8
test('İngilizce arayüzde Türkçe belgenin ön kontrolü tek dilde; PDF / CSV belge dilinde kalır', async () => {
  const i18n = await import('../src/i18n.js');
  const { runNow } = await import('../src/ext/precheck.js');
  const o = ortam();
  for (const f of fs.readdirSync(new URL('../src/locales/en/', import.meta.url)).sort()) if (f.endsWith('.json') && !f.startsWith('_')) i18n.addCatalog('en', JSON.parse(rd('src/locales/en/' + f)));
  await i18n.setLang('en', { persist: false }); i18n.setOutLang('tr');
  try {
    const el = o.H.h('div'); document.body.append(el); registry.tabs.find((x) => x.key === 'precheck').render(el);
    const res = runNow(); const ileti = o.H.toasts.at(-1)[0];
    assert.match(ileti, /^Pre-check: /); assert.doesNotMatch(ileti, /hata|uyarı|bilgi|hazır/);
    assert.doesNotMatch(el.textContent, /Antet|antet|Devreler ve etiketler/); assert.match(el.textContent, /[Tt]itle block/);
    dugme(el, /^CSV$/).click(); await bekle();
    const csv2 = String(o.H.files.at(-1)[1]); assert.match(csv2, /[Aa]ntet/); assert.equal(runNow({ quiet: true }).status, res.status);
    const { pvSummary } = await import('../src/pv/schema.js');
    assert.doesNotMatch(pvSummary({ kind: 'PV_MODULE', pv: { VsysMax_V: 1500 } }), /sistem/);
  } finally { i18n.setOutLang(null); await i18n.setLang('tr', { persist: false }); }
  const de = (g) => JSON.parse(rd(`src/locales/de/${g}.json`)); assert.equal(de('root-b').Cihaz, 'Gerät'); assert.equal(de('ext-b')['Ondalık'], 'Dezimal');
});
