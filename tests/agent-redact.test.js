// Ajan kişisel veri gizleme (src/agent/redact.js): örnek antetlerde ad / telefon / TCKN maskelenir, geometri bozulmaz,
// yer tutucular tutarlıdır ve yerel olarak geri açılır. Fikstürler uydurmadır (gerçek kişi / müşteri çizimi yok);
// 10000000146 kamuya açık sağlama algoritmasından geçen örnek numaradır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createRedactor, isTckn, isIban, normLabel, labelKind, scan, placeholdersIn, createStreamRestorer, normSettings, defaultSettings, RULES, isPlaceholder,
} from '../src/agent/redact.js';

const TCKN = '10000000146';

/** Örnek antet: find_entities / read_entity çıktısına benzer JSON (sayılar = geometri) */
const ANTET = {
  entities: [
    { uid: 'e1', type: 'LINE', layer: 'ELK-AYDINLATMA', p1: [12345678901, 10000000146.25], p2: [-532.1234567, 0.0000123] },
    { uid: 'e2', type: 'TEXT', layer: 'ANTET', text: 'ÇİZEN: Ahmet Yılmaz', insert: [100.5, 20.25], height: 2.5, rotation: 0 },
    { uid: 'e3', type: 'MTEXT', layer: 'ANTET', text: 'KONTROL: Ayşe Demir\\PTel: 0532 123 45 67\\PT.C. Kimlik No: ' + TCKN, insert: [100, 10] },
    { uid: 'e4', type: 'INSERT', name: 'ANTET-A3', layer: 'ANTET', insert: [0, 0], scale: [1, 1, 1], attrs: { CIZEN: 'Mehmet Kaya', ONAYLAYAN: 'Elk. Müh. Fatma Şahin', TEL: '+90 (312) 555 12 34', OLCEK: '1/50', PAFTA: 'E-101', TARIH: '21.12.2026' } },
    { uid: 'e5', type: 'ATTRIB', tag: 'TASARLAYAN', value: 'Ali Veli', insert: [5, 5] },
    { uid: 'e6', type: 'ATTRIB', tag: 'ODA_SICIL_NO', value: '98765', insert: [5, 6] },
    { uid: 'e7', type: 'DIMENSION', layer: 'OLCU', measurement: 5320123456.7, text: '<>' },
    { uid: 'e8', type: 'TEXT', layer: 'NOT', text: 'Kablo NYY 4x16 mm², L=125.5 m, ΔU=%2.1' },
  ],
  path: 'C:\\Users\\ahmet.yilmaz\\Projeler\\pano.dwg',
};

function numbers(v, out = []) {
  if (typeof v === 'number') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => numbers(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => numbers(x, out));
  return out;
}

test('örnek antet: ad, telefon ve TCKN maskelenir; geometri (sayılar) ve katman adları bozulmaz', () => {
  const r = createRedactor();
  const src = JSON.stringify(ANTET);
  const outText = r.redactToolText(src);
  const out = JSON.parse(outText);
  // geometri: bütün sayılar aynı sırada, birebir aynı
  assert.deepEqual(numbers(out), numbers(ANTET));
  // katman / blok adları, ölçek, pafta, tarih ve teknik not değişmez
  assert.deepEqual(out.entities.map((e) => e.layer), ANTET.entities.map((e) => e.layer));
  assert.equal(out.entities[3].name, 'ANTET-A3');
  assert.equal(out.entities[3].attrs.OLCEK, '1/50');
  assert.equal(out.entities[3].attrs.PAFTA, 'E-101');
  assert.equal(out.entities[7].text, ANTET.entities[7].text);
  // kişisel veriler yok
  for (const s of ['Ahmet Yılmaz', 'Ayşe Demir', '0532 123 45 67', TCKN + '\\', 'Mehmet Kaya', 'Fatma Şahin', '555 12 34', 'Ali Veli', '98765', 'ahmet.yilmaz']) {
    assert.ok(!outText.includes(s), `gizlenmedi: ${s}`);
  }
  assert.ok(!/(^|[^\d.])10000000146([^\d.]|$)/.test(outText), 'TCKN metinde kalmadı (geometrideki 10000000146.25 sayıdır, kalır)');
  assert.equal(out.entities[1].text, 'ÇİZEN: [AD_1]');
  assert.match(out.entities[2].text, /^KONTROL: \[AD_\d+\]\\PTel: \[TEL_\d+\]\\PT\.C\. Kimlik No: \[TCKN_\d+\]$/);
  assert.match(out.entities[3].attrs.ONAYLAYAN, /^\[AD_\d+\]$/);
  assert.match(out.entities[4].value, /^\[AD_\d+\]$/);
  assert.match(out.entities[5].value, /^\[NO_\d+\]$/);
  assert.equal(out.path, 'C:\\Users\\[KULLANICI_1]\\Projeler\\pano.dwg');
  // yerel geri açma: orijinal JSON'a döner
  assert.deepEqual(r.restoreValue(out), ANTET);
});

test('TCKN: sağlama algoritması, sayı sınırları (ondalık / uzun sayı / koordinat) korunur', () => {
  assert.equal(isTckn(TCKN), true);
  assert.equal(isTckn('10000000147'), false);
  assert.equal(isTckn('01234567890'), false);
  assert.equal(isTckn('1000000014'), false);
  const r = createRedactor();
  assert.equal(r.redactText(`no ${TCKN}.`), 'no [TCKN_1].');
  for (const s of [`x=${TCKN}.25`, `${TCKN}0`, `1${TCKN}`, `P(${TCKN},5)`.replace(TCKN, '10000000147'), `-${TCKN}.5`, `${TCKN},75 m`]) {
    assert.equal(r.redactText(s), s, `sayı olarak kalmalı: ${s}`);
  }
});

test('telefon: TR biçimleri maskelenir; ölçü, tarih, ölçek ve koordinat maskelenmez', () => {
  const r = createRedactor();
  for (const s of ['0532 123 45 67', '05321234567', '+90 532 123 45 67', '+905321234567', '0090 312 555 12 34', '(0312) 555 12 34', '0 (312) 555-12-34', '+49 30 1234 5678']) {
    assert.match(r.redactText(`ara ${s} lütfen`), /^ara \[TEL_\d+\] lütfen$/, s);
  }
  for (const s of ['1234567.89', '532.123', '2026-12-21', '21.12.2026', '1/50', 'NYY 4x16', '3x2.5 mm²', 'L=12345 m', '0.532 123', 'E-101', '230/400 V', '50 Hz', 'IP65', '1234 5678',
    // boşlukla ayrılmış ölçü listeleri ve kotlar telefon sanılmaz (öneksiz cep biçimi düz metinde aranmaz; +ülke E.164 9–15 hane)
    'Uzunluklar: 550 120 25 35 m', 'kablo boyları 500 100 20 30', 'Kot +12 345 678', '532 123 45 67', '+3.50 kot']) {
    assert.equal(r.redactText(s), s, `maskelenmemeli: ${s}`);
  }
  // öneksiz cep biçimi yalnız iletişim etiketli alanda gizlenir; ardındaki serbest metin kalır
  const rc = createRedactor();
  assert.equal(rc.redactText('Tel: 532 123 45 67'), 'Tel: [TEL_1]');
  assert.equal(rc.redactText('GSM: 5321234567 yazan yeri bul'), 'GSM: [TEL_2] yazan yeri bul');
  assert.deepEqual(scan('550 120 25 35 ve +12 345 678'), [], 'önizleme uyarısı da yanlış alarm vermez');
});

test('zayıf ad etiketleri (Tasarım / Kontrol / Onay / Sorumlu): yalnız kişi adına benzeyen değer gizlenir', () => {
  const r = createRedactor();
  for (const s of ['Tasarım: 4x16 mm² NYY', 'KONTROL: uygun', 'Sorumlu: Hat 3', 'ONAY: NYY', 'Kontrol: Uygundur', 'ONAY: OK']) {
    assert.equal(r.redactText(s), s, `maskelenmemeli: ${s}`);
  }
  assert.equal(r.redactText('KONTROL: Ayşe Demir'), 'KONTROL: [AD_1]');
  assert.equal(r.redactText('ONAY: MEHMET KAYA 21.12.2026'), 'ONAY: [AD_2] 21.12.2026');
  // JSON anahtarı olarak zayıf etiketler sayılmaz; güçlü etiket (CIZEN) yine gizler
  assert.deepEqual(r.redactValue({ kontrol: 'uygun', tasarim: 'NYY 4x16', sorumlu: 'Hat 3' }), { kontrol: 'uygun', tasarim: 'NYY 4x16', sorumlu: 'Hat 3' });
  assert.match(r.redactValue({ CIZEN: 'Can Er' }).CIZEN, /^\[AD_\d+\]$/);
  // öznitelik çifti bağlamında zayıf etiket: ad ise gizlenir, teknik değer kalır
  assert.equal(r.redactValue({ tag: 'KONTROL', value: 'uygun' }).value, 'uygun');
  assert.equal(r.redactValue({ tag: 'TASARIM', value: 'NYY 4x16' }).value, 'NYY 4x16');
  assert.match(r.redactValue({ tag: 'KONTROL', value: 'Zeynep Ak' }).value, /^\[AD_\d+\]$/);
});

test('çok turlu sohbet: ilk turda etiketle gizlenen ad, geri açılmış yanıt ve araç girdisinde ikinci turda yine gizlenir', () => {
  const r = createRedactor();
  const turn1 = {
    messages: [
      { role: 'user', content: 'Antette kim çizmiş?' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'find_text', input: { query: 'ÇİZEN' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: '[{"text":"ÇİZEN: Ahmet Yılmaz"}]' }] },
    ],
  };
  const out1 = JSON.stringify(r.redactRequest(turn1));
  assert.ok(!out1.includes('Ahmet Yılmaz') && out1.includes('[AD_1]'));
  // model "[AD_1]" ile yanıtlar; yanıt ve araç girdisi YEREL olarak geri açılır ve geçmişe öyle girer
  const reply = [{ type: 'text', text: r.restoreText('Çizen [AD_1].') }, { type: 'tool_use', id: 't2', name: 'find_text', input: r.restoreValue({ query: '[AD_1]' }) }];
  assert.equal(reply[0].text, 'Çizen Ahmet Yılmaz.');
  assert.equal(reply[1].input.query, 'Ahmet Yılmaz');
  const turn2 = {
    messages: [
      ...turn1.messages,
      { role: 'assistant', content: reply },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't2', content: 'Ahmet Yılmaz (3 yerde), Ahmet Yılmazoğlu yok' }] },
      { role: 'user', content: 'Ahmet Yılmaz başka nerede geçiyor?' },
    ],
  };
  const out2 = r.redactRequest(turn2);
  const body = JSON.stringify(out2);
  assert.ok(!/Ahmet Yılmaz(?!oğlu)/.test(body), 'ikinci tur gövdesinde ad açık kalmamalı: ' + body);
  assert.equal(out2.messages[3].content[0].text, 'Çizen [AD_1].');
  assert.equal(out2.messages[3].content[1].input.query, '[AD_1]');
  assert.match(out2.messages[5].content, /^\[AD_1\] başka nerede/);
  assert.ok(body.includes('Ahmet Yılmazoğlu'), 'yalnız sözcük sınırında eşleşir');
  assert.deepEqual(r.report().map((x) => x.placeholder), ['[AD_1]'], 'yeni yer tutucu açılmaz');
});

test('etiketler: Türkçe / İngilizce antet etiketleri, aksan ve boşluk farkı, son sözcük eşlemesi', () => {
  assert.equal(normLabel('Çizen Adı'), 'CIZENADI');
  assert.equal(labelKind('Drawn by'), 'name');
  assert.equal(labelKind('Oda Sicil No'), 'id');
  assert.equal(labelKind('E-posta'), 'contact');
  assert.equal(labelKind('Name'), null, 'genel ad etiketi yalnız öznitelik bağlamında');
  assert.equal(labelKind('Name', { tagContext: true }), 'name');
  const r = createRedactor();
  assert.equal(r.redactText('Projeyi çizen: Zeynep Ak'), 'Projeyi çizen: [AD_1]');
  assert.equal(r.redactText('DRAWN BY = John Smith'), 'DRAWN BY = [AD_2]');
  assert.equal(r.redactText('KONTROL : ---'), 'KONTROL : ---', 'boş alan kalır');
  assert.equal(r.redactText('Katman: ELK-PRIZ'), 'Katman: ELK-PRIZ', 'etiket listesinde olmayan alan kalır');
  assert.equal(r.redactText('Adres: Atatürk Cad. No 5'), 'Adres: [ILETISIM_1]');
  // katman adı / blok adı "name" anahtarında: gizlenmez
  assert.deepEqual(r.redactValue({ name: 'ARMATUR-60x60', layer: 'ELK' }), { name: 'ARMATUR-60x60', layer: 'ELK' });
  // öznitelik çifti: {tag:'NAME', value}
  assert.match(r.redactValue({ tag: 'NAME', value: 'Can Er' }).value, /^\[AD_\d+\]$/);
});

test('unvanlı adlar, e-posta, IBAN, dosya yolu, kendi listem', () => {
  const r = createRedactor({ custom: ['Örnek Elektrik Ltd. Şti.', 'Kızılay'] });
  assert.equal(r.redactText('Elk. Müh. Mehmet Demir onayladı'), 'Elk. Müh. [AD_1] onayladı');
  assert.equal(r.redactText('Sayın Ayşe Kara'), 'Sayın [AD_2]');
  assert.equal(r.redactText('bilgi: proje@ornek.com.tr'), 'bilgi: [EPOSTA_1]');
  assert.equal(isIban('TR330006100519786457841326'), true);
  assert.equal(isIban('TR330006100519786457841327'), false);
  assert.equal(r.redactText('IBAN TR33 0006 1005 1978 6457 8413 26 hesabı'), 'IBAN [IBAN_1] hesabı');
  assert.equal(r.redactText('TR33 0006 1005 1978 6457 8413 27'), 'TR33 0006 1005 1978 6457 8413 27', 'geçersiz IBAN kalır');
  assert.equal(r.redactText('/home/ali/proje.vcad ve /Users/veli/x'), '/home/[KULLANICI_1]/proje.vcad ve /Users/[KULLANICI_2]/x');
  assert.equal(r.redactText('Yüklenici örnek elektrik ltd. şti. (Kızılay şubesi)'), 'Yüklenici [GIZLI_1] ([GIZLI_2] şubesi)');
});

test('tutarlılık: aynı değer aynı yer tutucu; rapor; geri açma; kurallar kapatılabilir', () => {
  const r = createRedactor();
  const a = r.redactText('ÇİZEN: Ahmet Yılmaz');
  const b = r.redactText('Ahmet Yılmaz kontrol etti. KONTROL: Ahmet Yılmaz');
  assert.equal(a, 'ÇİZEN: [AD_1]');
  assert.equal(b, '[AD_1] kontrol etti. KONTROL: [AD_1]', 'daha önce gizlenmiş değer etiketsiz de gizlenir (çok turlu sohbet)');
  assert.equal(r.redactText('Mehmet Kaya kontrol etti.'), 'Mehmet Kaya kontrol etti.', 'hiç etiketle görülmemiş serbest ad yakalanmaz (bilinen sınır; kendi listeme eklenmeli)');
  assert.deepEqual(r.report().map((x) => [x.kind, x.placeholder, x.original, x.count]), [['name', '[AD_1]', 'Ahmet Yılmaz', 3]]);
  assert.equal(r.restoreText('[AD_1] ve [AD_9]'), 'Ahmet Yılmaz ve [AD_9]', 'bilinmeyen yer tutucu olduğu gibi kalır');
  assert.equal(r.redactText(a), a, 'gizlenmiş metin yeniden gizlenmez (eşgüçlü)');
  const off = createRedactor({ rules: { tckn: false, phone: false, titleblock: false } });
  assert.equal(off.redactText(`ÇİZEN: X Y, 0532 123 45 67, ${TCKN}`), `ÇİZEN: X Y, 0532 123 45 67, ${TCKN}`);
  const s = normSettings({ rules: { tckn: false, bilinmeyen: true }, custom: ['a', 'ab', 'ab', ' cd '] });
  assert.equal(s.rules.tckn, false); assert.equal(s.rules.phone, true); assert.ok(!('bilinmeyen' in s.rules));
  assert.deepEqual(s.custom, ['ab', 'cd']);
  assert.deepEqual(Object.keys(defaultSettings().rules), RULES.map((x) => x.id));
  assert.ok(Object.values(defaultSettings().rules).every(Boolean), 'varsayılan: bütün kurallar açık (K-A8 onayı bekler)');
});

test('redactRequest: sistem istemi, metin, araç sonucu (JSON), araç girdisi gizlenir; araç tanımları ve girdi nesnesi değişmez', () => {
  const r = createRedactor();
  const req = {
    system: 'Kullanıcının adı: Deniz Ak.',
    tools: [{ name: 'find_entities', description: 'ÇİZEN: örnek açıklama', input_schema: { type: 'object' } }],
    maxTokens: 100,
    messages: [
      { role: 'user', content: 'Antette Tel: 0532 123 45 67 yazan yeri bul' },
      { role: 'assistant', content: [{ type: 'text', text: 'Bakıyorum.' }, { type: 'tool_use', id: 't1', name: 'find_entities', input: { text: '0532 123 45 67', layer: 'ANTET' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: JSON.stringify(ANTET.entities.slice(1, 3)) }] },
    ],
  };
  const copy = structuredClone(req);
  const out = r.redactRequest(req);
  assert.deepEqual(req, copy, 'girdi değiştirilmez');
  assert.deepEqual(out.tools, req.tools);
  assert.equal(out.maxTokens, 100);
  const s = JSON.stringify(out);
  for (const x of ['0532 123 45 67', 'Ahmet Yılmaz', 'Ayşe Demir', TCKN]) assert.ok(!s.includes(x), x);
  assert.equal(out.messages[1].content[1].input.layer, 'ANTET');
  assert.equal(out.messages[1].content[1].input.text, '[TEL_1]', 'aynı numara bağlamdan bağımsız aynı yer tutucu');
  assert.match(out.messages[0].content, /Tel: \[TEL_1\]/);
  assert.deepEqual(numbers(JSON.parse(out.messages[2].content[0].content)), numbers(ANTET.entities.slice(1, 3)));
});

test('scan / placeholdersIn / akış geri açıcı', () => {
  assert.deepEqual(scan(`a@b.co ${TCKN} 0532 123 45 67 [AD_1]`).map((x) => x.kind).sort(), ['email', 'phone', 'tckn']);
  assert.deepEqual(scan('[TEL_1] [TCKN_2] 12.5 1/50'), []);
  assert.deepEqual(placeholdersIn('[AD_1] x [AD_1] [TEL_2]'), { '[AD_1]': 2, '[TEL_2]': 1 });
  assert.equal(isPlaceholder('[AD_1]'), true); assert.equal(isPlaceholder('[AD_]'), false);
  const r = createRedactor();
  r.redactText('ÇİZEN: Ahmet Yılmaz');
  const sr = createStreamRestorer(r);
  const parts = ['Antette [A', 'D', '_1', '] imzası var [', 'not] son ['];
  let got = '';
  for (const p of parts) got += sr.push(p);
  got += sr.flush();
  assert.equal(got, 'Antette Ahmet Yılmaz imzası var [not] son [');
});
