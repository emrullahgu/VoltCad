// Dokunmatik komut paleti (dokunmatik-palet): Türkçe katlama, arama ve tutarlı sıralama, inceleme modu süzgeci,
// seçenek çipleri ayrıştırma, son kullanılanlar, ext modülünün DOM'suz yüklenmesi.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  foldTr, foldWords, cmpStr, buildEntries, searchEntries, tokenScore, SCORE, REVIEW_SAFE_NAMES, createReviewFilter,
  pushRecent, parseRecent, parsePromptOptions, chipAction,
} from '../src/touch/palette.js';

const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');

// ------------------------------------------------------------------ Türkçe normalizasyon

test('foldTr: İ/I/ı/i hepsi i; ç ğ ö ş ü sadeleşir', () => {
  assert.equal(foldTr('İSTANBUL'), 'istanbul');
  assert.equal(foldTr('ISIK'), 'isik');
  assert.equal(foldTr('ışık'), 'isik');
  assert.equal(foldTr('IŞIK'), 'isik');
  assert.equal(foldTr('İşık'), 'isik');
  assert.equal(foldTr('ÇİZGİ'), 'cizgi');
  assert.equal(foldTr('çizgi'), 'cizgi');
  assert.equal(foldTr('ÖLÇEKLE'), 'olcekle');
  assert.equal(foldTr('Ğ ğ Ş ş Ü ü Ö ö Ç ç'), 'g g s s u u o o c c');
});

test('foldTr: JS büyük/küçük harf tuzakları (İ → i̇, ayrık nokta) doğru katlanır', () => {
  // Yerleşik toLowerCase 'İ'yi 'i' + U+0307'ye çevirir: katlama bunu üretmemeli
  assert.equal('İ'.toLowerCase().length, 2);
  assert.equal(foldTr('İ'), 'i');
  assert.equal(foldTr('İ').length, 1);
  // ayrık yazılmış I + birleşik üst nokta (U+0307) ve i + U+0307
  assert.equal(foldTr('I\u0307'), 'i');
  assert.equal(foldTr('ÇI\u0307ZGI\u0307'), 'cizgi');
  // NFD girdisi (c + U+0327 çengel, o + U+0308)
  assert.equal(foldTr('c\u0327izgi'), 'cizgi');
  assert.equal(foldTr('o\u0308lc\u0327ek'), 'olcek');
  // yerel ayardan bağımsız: toLocaleLowerCase('tr') ile aynı sonuca varır
  for (const w of ['İZMİR', 'Iğdır', 'ÇIKIŞ', 'şişli']) assert.equal(foldTr(w), foldTr(w.toLocaleLowerCase('tr')));
});

test('foldTr: aksanlar (â, î, û ve diğer diller) atılır; boşluklar sadeleşir', () => {
  assert.equal(foldTr('kâr'), 'kar');
  assert.equal(foldTr('Hâlâ'), 'hala');
  assert.equal(foldTr('millî'), 'milli');
  assert.equal(foldTr('Rûhî'), 'ruhi');
  assert.equal(foldTr('Éclairage'), 'eclairage');
  assert.equal(foldTr('Straße'), 'strasse');
  assert.equal(foldTr('  çok   boşluk  '), 'cok bosluk');
  assert.equal(foldTr(null), '');
  assert.equal(foldTr(undefined), '');
  assert.deepEqual(foldWords('Yuvarla / köşe'), ['yuvarla', 'kose']);
  assert.deepEqual(foldWords('3B görünüm'), ['3b', 'gorunum']);
});

test('cmpStr: yerelden bağımsız kod birimi sırası', () => {
  assert.equal(cmpStr('a', 'b'), -1);
  assert.equal(cmpStr('b', 'a'), 1);
  assert.equal(cmpStr('a', 'a'), 0);
});

// ------------------------------------------------------------------ girdi kurma

const CORE = { L: 'line', LINE: 'line', CIZGI: 'line', C: 'circle', CIRCLE: 'circle', DAIRE: 'circle', CO: 'copy', CP: 'copy', COPY: 'copy', KOPYA: 'copy',
  DI: 'dist', DIST: 'dist', OLC: 'dist', E: 'erase', ERASE: 'erase', SIL: 'erase', DLI: 'dimlin', OLCU: 'dimlin', Z: 'zoomext', ZOOM: 'zoomext',
  SC: 'scale', OLCEKLE: 'scale', AA: 'area', ALAN: 'area', '3B': 'view3d', ORBIT: 'view3d', I: 'insert', EKLE: 'insert', MEASURE: 'measure', OLCUBOL: 'measure' };
const LABELS = { line: 'Çizgi', circle: 'Daire', copy: 'Kopyala', dist: 'Mesafe', erase: 'Sil', dimlin: 'Doğrusal ölçü', zoomext: 'Tümünü göster', scale: 'Ölçekle', area: 'Alan', view3d: '3B görünüm', insert: 'Blok ekle', measure: 'Ölç ve böl' };
const EXT = { AYDIN: 'lightcalc', LIGHTCALC: 'lightcalc', KOMUTARA: 'touchpalette', CMDPALETTE: 'touchpalette' };
const menuRun = () => 'ran';
const MENU = [{ label: 'Işık raporu', kbd: 'ISIKRAPOR', run: menuRun }, { label: 'Aydınlatma hesabı', kbd: 'AYDIN', run: () => {} }, { label: 'Yalnız menü' }];

function entries() {
  return buildEntries({ core: CORE, ext: EXT, labels: LABELS, labelsSrc: LABELS, menu: MENU, lisp: ['C:BLOKSAY', 'C:LINE'], userAliases: { KK: 'COPY', XX: 'YOK' }, extraLabels: { APPLOAD: 'LISP yükle' } });
}

test('buildEntries: takma adlar araç adına göre gruplanır, ana ad en kısa takma addır', () => {
  const es = entries();
  const line = es.find((e) => e.name === 'line');
  assert.deepEqual(line.aliases, ['L', 'LINE', 'CIZGI']);
  assert.equal(line.primary, 'L');
  assert.equal(line.id, 'cmd:line');
  assert.equal(line.source, 'core');
  assert.equal(line.label, 'Çizgi');
  // kullanıcı takma adı bilinen hedefe eklenir, bilinmeyen hedef atlanır
  assert.ok(es.find((e) => e.name === 'copy').aliases.includes('KK'));
  assert.ok(!es.some((e) => e.aliases.includes('XX')));
  // LISP: C: öneki atılır; çekirdek adla çakışan LISP komutu ayrı girdi olmaz
  const ls = es.filter((e) => e.source === 'lisp');
  assert.deepEqual(ls.map((e) => e.primary), ['BLOKSAY']);
  // menü: kbd bilinen komutsa etiket o girdiye katılır; değilse ayrı girdi + eylem
  const light = es.find((e) => e.name === 'lightcalc');
  assert.equal(light.label, 'Aydınlatma hesabı');
  const rap = es.find((e) => e.primary === 'ISIKRAPOR');
  assert.equal(rap.source, 'menu');
  assert.equal(rap.action, menuRun);
  assert.ok(es.some((e) => e.source === 'menu' && e.label === 'Yalnız menü' && e.primary === ''));
  // ek etiketli (araç adı olmayan) komut
  assert.equal(es.find((e) => e.primary === 'APPLOAD').label, 'LISP yükle');
  // kimlikler benzersiz
  assert.equal(new Set(es.map((e) => e.id)).size, es.length);
});

test('buildEntries: girdi tablolarının sırasından bağımsız aynı sonuç', () => {
  const rev = (o) => Object.fromEntries(Object.entries(o).reverse());
  const a = entries();
  const b = buildEntries({ core: rev(CORE), ext: rev(EXT), labels: LABELS, labelsSrc: LABELS, menu: MENU, lisp: ['C:LINE', 'C:BLOKSAY'], userAliases: { XX: 'YOK', KK: 'COPY' }, extraLabels: { APPLOAD: 'LISP yükle' } });
  const strip = (es) => es.map((e) => ({ id: e.id, aliases: e.aliases, primary: e.primary, label: e.label }));
  assert.deepEqual(strip(a), strip(b));
});

// ------------------------------------------------------------------ arama ve sıralama

const ids = (rs) => rs.map((r) => r.entry.id);

test('arama: Türkçe harfli / harfsiz / büyük-küçük yazımlar aynı komutu bulur', () => {
  const es = entries();
  for (const q of ['çizgi', 'ÇİZGİ', 'cizgi', 'CIZGI', 'Çizgi', 'ÇIZGI']) assert.equal(searchEntries(es, q)[0].entry.name, 'line', q);
  for (const q of ['ölçekle', 'OLCEKLE', 'ÖLÇEKLE', 'olcekle']) assert.equal(searchEntries(es, q)[0].entry.name, 'scale', q);
  // Türkçe dotless ı / noktalı İ: "ışık" ve "ISIK" menü girdisini bulur
  for (const q of ['ışık', 'IŞIK', 'isik', 'İŞİK', 'ISIK']) assert.ok(ids(searchEntries(es, q)).includes(rap(es).id), q);
  // aksan: "dogrusal olcu" → Doğrusal ölçü
  assert.equal(searchEntries(es, 'dogrusal olcu')[0].entry.name, 'dimlin');
});
const rap = (es) => es.find((e) => e.primary === 'ISIKRAPOR');

test('arama: puan basamakları (tam ad > önek > açıklama sözcüğü > alt dizgi > alt dizi)', () => {
  const es = entries();
  const k = (n) => es.find((e) => e.name === n).keys;
  assert.equal(tokenScore(k('line'), 'l'), SCORE.aliasExact);
  assert.ok(tokenScore(k('line'), 'lin') >= SCORE.aliasPrefix && tokenScore(k('line'), 'lin') < SCORE.aliasExact);
  assert.equal(tokenScore(k('zoomext'), 'tumunu'), SCORE.labelFirstWord);
  assert.equal(tokenScore(k('zoomext'), 'goster'), SCORE.labelWord);
  assert.equal(tokenScore(k('dimlin'), 'rusal'), SCORE.labelSub);
  assert.equal(tokenScore(k('measure'), 'asur'), SCORE.aliasSub);
  assert.equal(tokenScore(k('circle'), 'crl'), SCORE.subseq);
  assert.equal(tokenScore(k('circle'), 'zzz'), 0);
  // "olc": OLC tam takma ad (dist) en üstte, ardından OLCU / OLCEKLE / OLCUBOL önekleri
  const r = searchEntries(es, 'olc');
  assert.equal(r[0].entry.name, 'dist');
  assert.deepEqual(r.slice(1, 4).map((x) => x.entry.name).sort(), ['dimlin', 'measure', 'scale']);
  // çok sözcüklü sorguda her sözcük eşleşmeli
  assert.deepEqual(searchEntries(es, 'blok ekle').map((x) => x.entry.name), ['insert']);
  assert.equal(searchEntries(es, 'blok zzz').length, 0);
});

test('sıralama tutarlıdır: girdi sırası, yineleme ve karıştırma sonucu değiştirmez', () => {
  const es = entries();
  const shuffled = [...es].reverse();
  const mid = [...es.slice(5), ...es.slice(0, 5)];
  for (const q of ['', 'o', 'olc', 'c', 'e', 'al', 'isik', 'k']) {
    const a = ids(searchEntries(es, q, { limit: 0 }));
    assert.deepEqual(ids(searchEntries(shuffled, q, { limit: 0 })), a, q);
    assert.deepEqual(ids(searchEntries(mid, q, { limit: 0 })), a, q);
    assert.deepEqual(ids(searchEntries(es, q, { limit: 0 })), a, q + ' (yineleme)');
  }
  // eşit puanda: kısa ana ad önce, sonra katlanmış ad (kod birimi), en son kimlik
  const r = searchEntries(es, 'c');
  assert.equal(r[0].entry.name, 'circle'); // C tam eşleşme
  const pref = r.filter((x) => x.score === r[1].score).map((x) => x.entry.keys.primary);
  for (let i = 1; i < pref.length; i++) assert.ok(pref[i - 1].length < pref[i].length || (pref[i - 1].length === pref[i].length && pref[i - 1] <= pref[i]));
});

test('sıralama: son kullanılanlar yalnız eşit puanda öne geçer; boş sorguda başta gelir', () => {
  const es = entries();
  // "e" ile: E (erase) tam eşleşme her zaman ilk; son kullanılan EKLE (insert) tam eşleşmeyi geçemez
  const r1 = searchEntries(es, 'e', { recent: ['cmd:insert'] });
  assert.equal(r1[0].entry.name, 'erase');
  // eşit puanlı önekler arasında son kullanılan öne geçer: 'olc' → OLC (dist) 100, OLCU (dimlin) 86,
  // OLCEKLE (scale) ve OLCUBOL (measure) eşit 83 (aynı uzunlukta takma ad önekleri)
  const base = searchEntries(es, 'olc');
  assert.deepEqual(base.map((x) => [x.entry.id, x.score]), [['cmd:dist', 100], ['cmd:dimlin', 86], ['cmd:scale', 83], ['cmd:measure', 83]]);
  const tied = base.filter((x) => x.score === 83);
  assert.ok(tied.length > 1, 'fikstürde gerçek eşitlik olmalı');
  // son kullanılan yoksa eşitlik kısa ana adla bozulur: SC < MEASURE
  assert.deepEqual(tied.map((x) => x.entry.id), ['cmd:scale', 'cmd:measure']);
  // measure son kullanılansa eşitliğin başına geçer, ama daha yüksek puanlı OLC ve OLCU'yu geçemez
  const r2 = searchEntries(es, 'olc', { recent: ['cmd:measure'] });
  assert.deepEqual(r2.map((x) => x.entry.id), ['cmd:dist', 'cmd:dimlin', 'cmd:measure', 'cmd:scale']);
  // daha yüksek puanlı girdi son kullanılanlarda olmasa da sırası değişmez; kullanım sırası da eşitlikte uyulur
  const r2b = searchEntries(es, 'olc', { recent: ['cmd:scale', 'cmd:measure'] });
  assert.deepEqual(r2b.map((x) => x.entry.id), ['cmd:dist', 'cmd:dimlin', 'cmd:scale', 'cmd:measure']);
  // boş sorgu: son kullanılanlar kullanım sırasıyla başta, ardından alfabetik
  const r3 = searchEntries(es, '', { recent: ['cmd:scale', 'cmd:line'], limit: 0 });
  assert.deepEqual(ids(r3).slice(0, 2), ['cmd:scale', 'cmd:line']);
  const rest = r3.slice(2).map((x) => x.entry.keys.primary || x.entry.keys.label);
  assert.deepEqual(rest, [...rest].sort(cmpStr));
  // limit
  assert.equal(searchEntries(es, '', { limit: 3 }).length, 3);
});

// ------------------------------------------------------------------ inceleme modu

test('inceleme modu: düzenleme komutları süzülür, salt okunur komutlar kalır (varsayılan RET)', () => {
  const es = entries();
  const f = createReviewFilter();
  const allowed = es.filter(f).map((e) => e.name).sort();
  assert.deepEqual(allowed, ['area', 'dist', 'touchpalette', 'view3d', 'zoomext']);
  for (const n of ['line', 'erase', 'copy', 'scale', 'insert', 'measure', 'dimlin', 'lightcalc']) assert.ok(!f(es.find((e) => e.name === n)), n);
  // menü ve LISP girdileri varsayılan yasak
  assert.ok(!es.filter((e) => e.source === 'menu' || e.source === 'lisp').some(f));
  // arama süzgeçle: "sil" (erase) inceleme modunda çıkmaz, "olc" yalnız OLC (Mesafe)
  assert.equal(searchEntries(es, 'sil', { filter: f }).length, 0);
  assert.deepEqual(searchEntries(es, 'olc', { filter: f }).map((x) => x.entry.name), ['dist']);
  // 'measure' (OLCUBOL) nokta koyar: listede değil
  assert.ok(!REVIEW_SAFE_NAMES.includes('measure'));
  assert.ok(!f(null));
});

test('inceleme modu: politika ile izin / yasak (yasak kazanır; takma ad ve kimlikle)', () => {
  const es = entries();
  const f = createReviewFilter({ allow: ['lightcalc', rap(es).id], deny: ['ZOOM'] });
  assert.ok(f(es.find((e) => e.name === 'lightcalc')));
  assert.ok(f(rap(es)));
  assert.ok(!f(es.find((e) => e.name === 'zoomext')), 'takma adla yasak');
  const g = createReviewFilter({ allow: ['line'], deny: ['cmd:line'] });
  assert.ok(!g(es.find((e) => e.name === 'line')), 'yasak izinden önce gelir');
  // menü girdisi ad ile değil yalnız kimlikle izinlenir
  const h = createReviewFilter({ allow: ['menu:ISIKRAPOR'] });
  assert.ok(!h(rap(es)));
});

// ------------------------------------------------------------------ son kullanılanlar

test('pushRecent / parseRecent', () => {
  assert.deepEqual(pushRecent([], 'a'), ['a']);
  assert.deepEqual(pushRecent(['a', 'b', 'c'], 'b'), ['b', 'a', 'c']);
  assert.deepEqual(pushRecent(['a', 'b', 'c'], 'd', 3), ['d', 'a', 'b']);
  assert.deepEqual(pushRecent(null, 'x'), ['x']);
  assert.deepEqual(pushRecent(['a', 5, 'b'], ''), ['a', 5, 'b'].slice(0, 12));
  assert.deepEqual(parseRecent('["a","b",3,""]'), ['a', 'b']);
  assert.deepEqual(parseRecent('{bozuk'), []);
  assert.deepEqual(parseRecent('{"a":1}'), []);
  assert.deepEqual(parseRecent(null), []);
});

// ------------------------------------------------------------------ seçenek çipleri

const opts = (p) => parsePromptOptions(p).options.map((o) => [o.key, o.label, o.kind, o.isDefault]);

test('parsePromptOptions: anahtar=etiket, Etiket(K), varsayılan <K>', () => {
  assert.deepEqual(opts('DÖNDÜR — Açı (derece) yazın veya nokta tıklayın [K=Kopya / R=Referans]'),
    [['K', 'Kopya', 'value', false], ['R', 'Referans', 'value', false]]);
  assert.deepEqual(opts('AYNALA — Kaynak nesneler silinsin mi? [E=Evet / H=Hayır] <H>'),
    [['E', 'Evet', 'value', false], ['H', 'Hayır', 'value', true]]);
  assert.equal(parsePromptOptions('AYNALA — [E=Evet / H=Hayır] <H>').defaultKey, 'H');
  assert.deepEqual(opts('Seçin [Seç(S)/Geri al(U)] <Seç>'), [['S', 'Seç', 'value', true], ['U', 'Geri al', 'value', false]]);
  assert.deepEqual(opts('ÇİZGİ — Sonraki nokta [K=Kapat] (Enter: bitir, @dx,dy / @L<açı / uzunluk)'), [['K', 'Kapat', 'value', false]]);
  assert.deepEqual(opts('Ölçü [Yatay(H)/Düşey(V)/Döndür(R)/Hizalı(A)/Yazı(T)/Geri(U)]').map((o) => o[0]), ['H', 'V', 'R', 'A', 'T', 'U']);
  assert.deepEqual(opts('Yön [A=açı, şu an 0°]'), [['A', 'açı', 'value', false]], "'şu an …' not; etikete katılmaz");
  assert.deepEqual(opts('Nesne [B=blok/sembol]'), [['B', 'blok/sembol', 'value', false]]);
});

test('parsePromptOptions: düz sözcük grupları ve önekli seçenekler', () => {
  assert.deepEqual(opts('Devam? [Evet/Hayır] <Evet>'), [['Evet', 'Evet', 'value', true], ['Hayır', 'Hayır', 'value', false]]);
  assert.deepEqual(opts('Sil? [E/H]'), [['E', 'E', 'value', false], ['H', 'H', 'value', false]]);
  assert.deepEqual(opts('Görünüm [Ön / Arka / Sol / Sağ / Üst / Alt / Izo] <Üst>').map((o) => o[0]), ['Ön', 'Arka', 'Sol', 'Sağ', 'Üst', 'Alt', 'Izo']);
  assert.equal(parsePromptOptions('Görünüm [Ön / Arka / Üst] <ÜST>').defaultKey, 'Üst', 'varsayılan katlanarak eşleşir');
  assert.deepEqual(opts('Boru [İ<iç çap> / D<dış çap>]'), [['İ', 'iç çap', 'prefix', false], ['D', 'dış çap', 'prefix', false]]);
  assert.deepEqual(chipAction({ key: 'İ', kind: 'prefix' }), { type: 'fill', text: 'İ' });
  assert.deepEqual(chipAction({ key: 'K', kind: 'value' }), { type: 'submit', text: 'K' });
  assert.equal(chipAction(null), null);
});

test('parsePromptOptions: birim köşeli parantezleri çip sayılmaz', () => {
  for (const p of ['Uzunluk [m]', 'Akım [A]', 'Güç [kVA]', 'Işınım [W/m²]', 'Süre [h/yıl]', 'Oran [1/yıl]', 'Parıltı [cd/m²]', 'Gerilim [V]',
    'Direnç [Ω·m]', 'Kesit [Z: yatay kesit]', 'Güç [MVA]', 'Komut:', '', null]) {
    assert.deepEqual(parsePromptOptions(p).options, [], String(p));
  }
  // karışık: birim + seçenek → yalnız seçenek
  assert.deepEqual(opts('Uzunluk [m] yazın [K=Kapat]').map((o) => o[0]), ['K']);
  // aynı anahtar iki grupta: bir kez
  assert.deepEqual(opts('[K=Kopya] … [K=Kapat / R=Referans]').map((o) => o[0]), ['K', 'R']);
  // tanınmayan varsayılan yok sayılır
  assert.equal(parsePromptOptions('[E=Evet / H=Hayır] <X>').defaultKey, null);
});

test('parsePromptOptions: virgül / boşlukla ayrılmış gerçek istemler (editor.js, geomtools.js, palettes.js)', () => {
  // WIPEOUT: boşlukla ayrılmış E/H; varsayılan etiketle (<Hayır>) eşleşir
  assert.deepEqual(opts('WIPEOUT — Polyline silinsin mi? [E=Evet H=Hayır] <Hayır>'),
    [['E', 'Evet', 'value', false], ['H', 'Hayır', 'value', true]]);
  assert.deepEqual(opts('WIPEOUT — İlk nokta veya [P=Polyline Ç=Çerçeveler] <Polyline: Enter>'),
    [['P', 'Polyline', 'value', true], ['Ç', 'Çerçeveler', 'value', false]], "'<Etiket: Enter>' varsayılanı");
  assert.deepEqual(opts('WIPEOUT çerçeveleri [A=Açık K=Kapalı] <AÇIK>').map((o) => [o[0], o[3]]), [['A', true], ['K', false]]);
  // YUVARLA: 'şu an R=5' not; içindeki R= ikinci bir R çipi üretmez
  assert.deepEqual(opts('YUVARLA — 1. nesneyi seçin (çizgi/yay/daire) [R=yarıçap, P=polyline, şu an R=5]'),
    [['R', 'yarıçap', 'value', false], ['P', 'polyline', 'value', false]]);
  // PAH: not içindeki '/' grubu bozmaz
  assert.deepEqual(opts('PAH — 1. çizgiyi seçin [U=mesafeler, P=polyline, şu an 10 / 20]').map((o) => o[0]), ['U', 'P']);
  // ÇOKGEN: '(varsayılan)' etiketten atılır ve varsayılanı işaretler
  const pg = parsePromptOptions('ÇOKGEN — Yarıçap [I=içten (varsayılan), C=dıştan]');
  assert.deepEqual(pg.options.map((o) => [o.key, o.label, o.kind, o.isDefault]), [['I', 'içten', 'value', true], ['C', 'dıştan', 'value', false]]);
  assert.equal(pg.defaultKey, 'I');
  assert.equal(parsePromptOptions('POLYGON — Radius [I=inscribed (default), C=circumscribed]').defaultKey, 'I');
  // arayüz çevrilmiş sözcüğü verir
  assert.equal(parsePromptOptions('POLYGONE [I=inscrit (défaut), C=circonscrit]', { defaultWords: ['défaut'] }).defaultKey, 'I');
  assert.equal(parsePromptOptions('POLYGONE [I=inscrit (défaut), C=circonscrit]').defaultKey, null);
  // açık <K> varsayılanı '(varsayılan)' işaretinden önce gelir
  assert.equal(parsePromptOptions('[I=içten (varsayılan), C=dıştan] <C>').defaultKey, 'C');
  // UCS: D, Ö, N ve önek Z
  assert.deepEqual(opts('UCS — Orijin noktası veya [D=Dünya, Ö=Önceki, N=Nesne, Z<açı>=Z ekseni etrafında döndür] (2. nokta: X ekseni yönü)'),
    [['D', 'Dünya', 'value', false], ['Ö', 'Önceki', 'value', false], ['N', 'Nesne', 'value', false], ['Z', 'Z ekseni etrafında döndür', 'prefix', false]]);
  assert.deepEqual(chipAction(parsePromptOptions('UCS [D=Dünya, Z<açı>=döndür]').options[1]), { type: 'fill', text: 'Z' });
  assert.deepEqual(opts('SONSUZ ÇİZGİ — Başlangıç noktası [Y=yatay, D=düşey]').map((o) => o[0]), ['Y', 'D']);
  assert.deepEqual(opts('PALET BLOK: Priz — yerleştirme noktası [A=açı 90° (UCS), Ö=ölçek 1] (Esc: bitir)'),
    [['A', 'açı 90° (UCS)', 'value', false], ['Ö', 'ölçek 1', 'value', false]]);
  assert.deepEqual(opts('ÖLÇ (MEA) Alan — İlk köşe [N=Nesne E=Ekle Ç=Çıkar M=Mesafe Y=Yarıçap A=Açı L=Alan X=Çık] <Nesne: Enter>').map((o) => o[0] + (o[3] ? '*' : '')),
    ['N*', 'E', 'Ç', 'M', 'Y', 'A', 'L', 'X']);
  // '=' içermeyen '/' seçenekleri anahtar=etiket grubunda ayrı çip olur
  assert.deepEqual(opts('PEDIT — [K=Kapat / A=Aç / G<genişlik> / B=Birleştir (seçili+temas eden) / T=Ters çevir]'),
    [['K', 'Kapat', 'value', false], ['A', 'Aç', 'value', false], ['G', 'genişlik', 'prefix', false], ['B', 'Birleştir (seçili+temas eden)', 'value', false], ['T', 'Ters çevir', 'value', false]]);
  // fikstür dizgileri kaynaktaki gerçek istemlerdir (istem değişirse bu test hatırlatır)
  const src = read('src/editor.js') + read('src/ext/geomtools.js') + read('src/ext/palettes.js');
  for (const lit of ['[E=Evet H=Hayır] <Hayır>', '[P=Polyline Ç=Çerçeveler] <Polyline: Enter>', '[A=Açık K=Kapalı]', // YUVARLA Ü1.2'de yapılandırılmış isteme geçti (çipler istemden, metin ayrıştırmadan)
   
    '[U=mesafeler, P=polyline, şu an {d1} / {d2}]', '[I=içten (varsayılan), C=dıştan]', '[D=Dünya, Ö=Önceki, N=Nesne, Z<açı>=Z ekseni etrafında döndür]',
    '[Y=yatay, D=düşey]', '[A=açı {v}°{v2}, Ö=ölçek {sc}]', '[N=Nesne E=Ekle Ç=Çıkar{v2}] <Nesne: Enter>', 'M=Mesafe Y=Yarıçap A=Açı L=Alan X=Çık',
    '[K=Kapat / A=Aç / G<genişlik> / B=Birleştir (seçili+temas eden) / T=Ters çevir]']) assert.ok(src.includes(lit), lit);
  // yinelenen düz sözcük (birim oranı) seçenek değildir
  assert.deepEqual(parsePromptOptions('Faz AT oranı [A/A]').options, []);
});

test('parsePromptOptions: İngilizce istemlerle de çalışır (çevrilmiş istem)', () => {
  assert.deepEqual(opts('ROTATE — Angle [C=Copy / R=Reference]').map((o) => o[0]), ['C', 'R']);
  assert.deepEqual(opts('Erase source objects? [Y=Yes / N=No] <N>').map((o) => o[3]), [false, true]);
});

// ------------------------------------------------------------------ ext modülü ve erişilebilirlik kaynağı

test('touchpalette.js DOM olmadan (node) yüklenir, komut ve değişken kaydeder', async () => {
  const api = await import('../src/ext-api.js');
  const mod = await import('../src/ext/touchpalette.js');
  for (const a of ['KOMUTARA', 'KOMUTPALETI', 'CMDPALETTE']) assert.equal(api.registry.commands[a], 'touchpalette');
  assert.equal(typeof api.registry.actions.touchpalette, 'function');
  assert.equal(api.getSysvar('VCOPTCHIPS'), 0);
  assert.equal(mod.isReviewMode(), false);
  const es = mod.currentEntries();
  assert.ok(es.some((e) => e.name === 'line' && e.aliases.includes('L')));
  assert.ok(es.some((e) => e.name === 'touchpalette' && e.aliases.includes('KOMUTARA')));
  // node'da açma DOM'a dokunmaz
  assert.doesNotThrow(() => api.registry.actions.touchpalette());
});

test('touchpalette.js: APG combobox öznitelikleri ve ≥ 44 px hedefler kaynakta', () => {
  const s = read('src/ext/touchpalette.js');
  for (const a of ["role: 'combobox'", "'aria-autocomplete': 'list'", "'aria-expanded'", "'aria-controls'", 'aria-activedescendant', "role: 'listbox'", "role: 'option'", "'aria-selected'", "role: 'toolbar'", "'aria-live': 'polite'"]) {
    assert.ok(s.includes(a), a);
  }
  for (const k of ["'ArrowDown'", "'ArrowUp'", "'Enter'", "'Escape'"]) assert.ok(s.includes(k), k);
  assert.ok(/min-height: 44px/.test(s) && /min-width: 44px/.test(s));
  // masaüstü değişmezliği: düğme ve çip şeridi varsayılan gizli, yalnız touch-ui / tp-chips-force ile görünür
  assert.ok(/\.tp-open, \.tp-chips \{ display: none; \}/.test(s));
  // ağ çağrısı yok (KVKK: son kullanılanlar yalnız yerel depoda)
  assert.ok(!/fetch\(|XMLHttpRequest|WebSocket|egressSend/.test(s));
  assert.ok(!/fetch\(|XMLHttpRequest|WebSocket/.test(read('src/touch/palette.js')));
});

test('İngilizce katalog: yeni anahtarlar çevrilmiş ve yer tutucular korunmuş', () => {
  const en = JSON.parse(read('src/locales/en/w4b-dokunmatik-palet.json'));
  const ph = (s) => (s.match(/\{\w+\}/g) || []).sort().join(',');
  for (const [k, v] of Object.entries(en)) {
    const forms = typeof v === 'string' ? [v] : Object.values(v || {});
    assert.ok(forms.length && forms.every((x) => typeof x === 'string' && x), k);
    for (const f of forms) assert.equal(ph(f), ph(k), k);
  }
  // her yeni t()/tn() anahtarı (touchpalette.js) İngilizce katalogda ya da mevcut kataloglarda
  const all = Object.assign({}, ...fs.readdirSync(new URL('../src/locales/en/', import.meta.url)).filter((f) => f.endsWith('.json') && !f.startsWith('_'))
    .map((f) => JSON.parse(read('src/locales/en/' + f))));
  const keys = [...read('src/ext/touchpalette.js').matchAll(/\b(?:t|tn|N_)\('((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]);
  for (const k of keys) assert.ok(all[k], 'çevirisi yok: ' + k);
  assert.ok(en['Komut paleti']);
});
