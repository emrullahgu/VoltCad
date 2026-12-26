// Gündelik devre adları: Türkçe harfler katlanınca ("dış" = "diş", "deşarj" ⊃ "şarj") tıbbi mekân ya da özel yük türü sanılmamalı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isMedicalText } from '../src/medical.js';
import { kindFromText } from '../src/loadwords.js';
import { loadTypeOf } from '../src/net/protection.js';
import { classify } from '../src/demand.js';

const list = (s) => s.split('|').map((x) => x.trim());
/** Hiçbir şeyi tetiklememesi gerekenler: tıbbi değil, yük türü genel */
const GUNLUK = list(`Klima dış ünite|KLİMA DIŞ ÜNİTE|Klima dis unite|Klima dış ünitesi|Dış ünite|Dış ünite 2|VRF dış üniteler|VRF DIŞ ÜNİTELERİ|Isı pompası dış ünite|Klima iç ünite
 |Dış aydınlatma|Dış cephe aydınlatması|Dış priz|Dış kapı|Dış mekân priz|Kış bahçesi|Kış bahçesi priz|Isıtıcı|Yerden ısıtma|Açık otopark|Açık alan aydınlatma|Açık mutfak
 |Oda priz|Oda aydınlatma|Yatak odası priz|Çocuk odası|Çalışma odası|Usta odası|Konuk odası|Salon|Salon priz|Güzellik salonu|Spor salonu|Düğün salonu|Doğum günü salonu
 |Yoğun kullanım priz|Yoğuşmalı kombi|Yoğunluk ölçer|Doğu cephe aydınlatma|Doğu koridor priz|Hidrofor|Yangın pompası|Asansör|Merdiven aydınlatma|Fırın|Ocak|Bulaşık makinesi
 |Kurutma makinesi|Buzdolabı|Banyo|Termosifon|Panjur|Kepenk|Otomatik kapı|Kamera|Görüntülü diafon|Kamera görüntüleme odası|Muayene kapağı|Rögar muayene bacası|Araç muayene istasyonu
 |Dişli motor|Dişli pompa|Diş açma makinesi|Pasta dolabı|Acil aydınlatma|Acil çıkış|Klinker değirmeni|Medya odası|Paletli konveyör|Soğuk oda|Fan coil|Araç yıkama|Telefon şarj
 |Deşarj pompası|Deşarj hattı|Sürücü odası|Sürücü kursu|Güneş Apartmanı|Güneş Sitesi hidrofor|Güneşlenme terası|Güneşlik motoru|Frekansmetre|Ev priz|Motorin tankı|Yedek parça deposu
 |Medición de energía|Medição geral|Палатка`);

test('gündelik devre adları tıbbi mekân ya da özel yük türü sayılmaz', () => {
  assert.ok(GUNLUK.length >= 60);
  for (const s of GUNLUK) for (const x of [s, s.toLocaleUpperCase('tr-TR')]) {
    assert.equal(isMedicalText(x), false, `tıbbi: ${x}`);
    assert.equal(loadTypeOf({ desc: x, phase: 'L1' }), 'general', `yük türü: ${x}`);
  }
});

test('tıbbi adlar tanınmayı sürdürür', () => {
  for (const s of list('Diş üniti|DİŞ ÜNİTİ|Diş ünitesi|Dis uniti|Diş hekimi|Dişçi|Muayene odası|Görüntüleme merkezi|Medicina|Medico|Палата 3|Ameliyathane|Yoğun bakım|ICU|MRI')) assert.equal(isMedicalText(s), true, s);
});

test('özel yük türleri tanınmayı sürdürür', () => {
  for (const [s, k] of [['Araç şarj', 'ev'], ['Şarj istasyonu', 'ev'], ['İnverter klima', 'vfd'], ['Kapı sürücüsü', 'vfd'], ['Frekans çevirici', 'vfd'], ['Güneş paneli', 'pv'], ['Güneş enerjisi', 'pv']]) assert.equal(loadTypeOf({ desc: s, phase: 'L1' }), k, s);
});

test('devre türü ve talep sınıfı: başka sözcüğün parçası sayılmaz', () => {
  for (const [s, k] of [['Prizmatik armatür', 'aydinlatma'], ['Motorin tankı', null], ['Fanus', null], ['Motorlu kepenk', 'motor'], ['Fanlar', 'motor'], ['Prizler', 'priz']]) assert.equal(kindFromText(s), k, s);
  for (const [s, k] of [['Yedek parça deposu', 'diger'], ['Yedek', 'yedek'], ['Kombinasyon', 'diger'], ['Kombi', 'isitma']]) assert.equal(classify({ desc: s, P: 3 }), k, s);
});
