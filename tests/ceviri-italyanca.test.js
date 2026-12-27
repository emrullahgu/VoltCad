// İtalyanca inceleme bulguları: karar sözleri, henüz yapılmamış işlem, yazılabilir komut/seçenek, tek terim (CEI 64-8)
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCatalogs } from '../tools/i18n-extract.mjs';
import { setLang } from '../src/i18n.js';
import { matchKeyword } from '../src/prompt.js';

const cat = loadCatalogs(process.cwd()).it, CTX = '\u0004';
const forms = (v) => (typeof v === 'string' ? [v] : Object.values(v));
const bare = (k) => k.slice(k.indexOf(CTX) + 1);
/** [grup, Türkçe, İtalyanca]: birleşik değil, bütün gruplar (ezilen kopya da yanlış kalmasın) */
const all = Object.entries(cat.groups).flatMap(([g, o]) => Object.entries(o).flatMap(([k, v]) => forms(v).map((s) => [g, bare(k), s])));
const get = (k) => { const l = all.filter((x) => x[1] === k).map((x) => x[2]); assert.ok(l.length, `çevrilmemiş: ${k}`); return l; };
const none = (keyRe, bad, why) => assert.deepEqual(all.filter(([, k, s]) => keyRe.test(k) && bad.test(s)).map((x) => x.join(' | ')), [], why);
const every = (k, re) => { for (const s of get(k)) assert.match(s, re, k); };

test('"uygun sayılmaz" kesin uygunsuzluk değildir; eksik girdi "non conforme" yazmaz', () => {
  const l = all.filter(([, k]) => /uygun sayılmaz/.test(k));
  assert.ok(l.length >= 2);
  for (const [, k, s] of l) { assert.match(s, /non (può|possono) essere considerat[oi] conform[ei]/, k); assert.doesNotMatch(s, /considerat[oi] non conform/, k); }
});

test('yapılamadı ≠ yapılmadı: olanaksızlık her karar metninde söylenir', () => {
  const cannot = /impossibil|non (è |sono )?(stato )?[a-zà-ù]*[iae]bil[ei]/i;
  const re = /(denetlen|kontrol edil|değerlendiril|çalıştırıl|karşılaştırıl)[ea]m[ea](di|dı|yen|yan|z)|karar veril?emez|nesne ölçülemedi/iu;
  assert.deepEqual(all.filter(([, k, s]) => re.test(k) && !cannot.test(s) && !/non può|illeggibil/.test(s)).map((x) => x.join(' | ')), []);
  every('Kontrol edilemedi — girilmedi: {list}', /^Verifica impossibile/);
});

test('önizleme ve seçim kutusu yapılacak işi "yapıldı" göstermez', () => {
  for (const k of ['onarılır', 'Yayınlanır', 'Katman silinir: {name}', 'Katman değişir: {name}', 'Blok silinir: {name}', 'Blok tanımı değişir: {name} ({n} nesne)', 'Çizim sırası: {n} nesne öne alınır']) every(k, /\b[Dd]a \p{L}+re\b/u);
});

test('metinde anılan komut ve seçenek İtalyanca arayüzde çalışır', async () => {
  await import('../src/ext/arrays.js');
  const { resolveCommand, isKnownCommand } = await import('../src/editor.js');
  assert.ok(isKnownCommand(resolveCommand('EXPLODE'))); assert.ok(!isKnownCommand(resolveCommand('ESPLODI')));
  const l = all.filter(([, k]) => /PARÇALA(?! *:)/.test(k) && /[a-zçğış]/.test(k));
  assert.ok(l.length >= 2);
  for (const [, k, s] of l) { assert.match(s, /EXPLODE/, k); assert.doesNotMatch(s, /ESPLODI/, k); }
  setLang('it', { persist: false });
  const kw = [{ key: 'Copy', tr: 'Kopyala' }, { key: 'Delete', tr: 'siL', id: 'del' }];
  assert.equal(matchKeyword('Elimina', kw), null); assert.equal(matchKeyword('Delete', kw).id, 'del');
  setLang('tr', { persist: false });
  for (const [, k, s] of all.filter(([, k]) => /-LAYOUT Sil/.test(k))) assert.match(s, /-LAYOUT Delete/, k);
  every('Polyline ile ayrı bir nesne arasında bu işlem desteklenmiyor (önce PEDIT Birleştir ya da PARÇALA)', /PEDIT Join/);
  every('{n} dış referans parçalanamaz (önce XREF Bağla ile bloğa çevirin)', /XREF Bind/);
});

test('formül örneği İtalyanca klavyeyle yazılabilir ve aynı sonucu verir', async () => {
  const { calcFormula, searchFunctions } = await import('../src/ext/formula.js');
  const [s] = all.filter(([, k]) => k.startsWith('Klavye: oklar')).map((x) => x[2]);
  assert.match(s, /=SUM\(G2:G20\)/); assert.match(s, /=IF\(\[P\]>3;"T";"M"\)/); assert.doesNotMatch(s, /TOPLA|EĞER/);
  assert.equal(calcFormula('=IF(4>3;"T";"M")', { H: {}, locale: 'tr' }).value, 'T');
  // aranacak örnek sözcük sonuç vermeli: "arrotonda" hiçbir işlevi bulmaz
  const ex = get('İşlev ara (TOPLA, SUM, yuvarla…)')[0].match(/\((.*)…\)/)[1].split(', ');
  for (const w of ex) assert.ok(searchFunctions(w).length, w);
  assert.equal(searchFunctions('arrotonda').length, 0); assert.ok(!ex.includes('yuvarla'));
});

test('dosyaya ya da özniteliğe yazılan sabit adlar çevrilmez', () => {
  every('Tablo biçimi tanınmadı (up/down sütunları ya da matris başlığı gerekli)', /up\/down/);
  every('DC verisi yalnız BATTERY / RECTIFIER türünde kullanılır (korunur)', /BATTERY \/ RECTIFIER/);
  every('{cable}: damarlar belirlenemedi — tip ("5G1,5") ya da DAMARLAR girin', /DAMARLAR/);
  for (const [, k, s] of all.filter(([, k]) => /"cabinet" paketinde/.test(k))) assert.match(s, /"cabinet"/, k);
});

test('up/down sütun adları okunur, "monte/valle" okunmaz', async () => {
  const { parseSelectivityTable } = await import('../src/tcc/tables.js');
  assert.equal(parseSelectivityTable('up;down;Is_kA\nQ1;F1;6').format, 'rows');
  assert.equal(parseSelectivityTable('monte;valle;Is_kA\nQ1;F1;6').format, 'matrix');
});

test('tek terim: cetvel = tabella del quadro, şema = schema', () => {
  none(/./, /schem[ai] quadro/i);
  none(/^(?!.*(şema|tek hat|kolon)).*cetvel/iu, /schem[ai](?! unifil)/i, 'cetvel "schema" diye çevrilmiş');
  none(/./, /tabella del quadro non viene modificato|la tabella[^.;]{0,40} (aggiornato|modificato|collegato)\b/i, 'cins uyumu');
});

test('tek terim: Ib = corrente di impiego, talep katsayısı = fattore di domanda, ks = contemporaneità', () => {
  none(/^(?!.*en büyük talep).*talep akımı/iu, /corrente (di domanda|richiesta)/i);
  none(/en büyük talep akımı/iu, /corrente (di massima|massima di) domanda/i);
  none(/talep|eşzamanlılık/iu, /fattor[ei] di utilizzazione/i);
  none(/talep/iu, /potenza di domanda/i);
  every('Talep akımı', /^Corrente di impiego$/);
  every('Kullanım faktörü UF', /^Fattore di utilizzazione UF$/); // aydınlatma: ku ile karışmaz, doğru
});

test('kapsanan açı çevre açı değildir; DBO kısaltması; kvar, radiosità, giri/min; İngilizce kalıntı yok', () => {
  none(/./, /angolo inscritto/i); none(/\bDBO\b/, /\bASD\b/); none(/./, /kVAr|\brpm\b|radiosity/);
  every('E_göz', /^E_occhio$/); every('ÖRNEK-A', /^ESEMPIO-A$/);
  every('[{"id":"TP1","label":"Tali pano","kind":"panel"},{"id":"P1","label":"Pompa 1","parent":"TP1","devices":["=AYD+TP1-M1"]}]', /^(?!.*(board|Pump))/);
  for (const s of get('[{"id":"TP1","label":"Tali pano","kind":"panel"},{"id":"P1","label":"Pompa 1","parent":"TP1","devices":["=AYD+TP1-M1"]}]')) assert.equal(JSON.parse(s)[1].parent, 'TP1');
  every('Hak ediş {no}', /^SAL \{no\}$/);
});

test('zayıf akım katmanı SELV demek değildir; katalog kaydı çizim katmanından silinmez', () => {
  every('Zayıf akım katmanları kapanır, diğer E-* katmanları açılır; altlığa dokunulmaz', /^(?!.*SELV).*correnti deboli/);
  every('{v} katmanından siler', /livello di catalogo/);
});

test('metinde adı geçen düğme, düğmenin üstündeki yazıdır', () => {
  const quoted = [['Tek hat + cetveli çizime yerleştir', '"Tek hat + cetveli çizime yerleştir" düğmesine'], ['Seçimden al', '"Seçimden al" uzunluğu'], ['Eksik dosyaları klasörde ara…', 'ağ klasörüne izin verilmedi'], ['Metraj / keşif özeti', 'Bu satırlar genel "Metraj']];
  for (const [btn, start] of quoted) {
    const l = all.filter(([, k]) => k.startsWith(start)), [name] = get(btn);
    assert.ok(l.length, start);
    for (const [, , s] of l) assert.ok(s.includes(name), `${name} ∉ ${s}`);
  }
});
