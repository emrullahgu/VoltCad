// Buluta gitmeden önce gizleme: Türkçe büyük / küçük harf ve boşluklu kullanıcı adı (docs/features/agent-keys-privacy.md)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRedactor } from '../src/agent/redact.js';

test('Kendi listem: ı/I ve i/İ farkı terimi açıkta bırakmaz', () => {
  const r = createRedactor({ custom: ['Örnek İnşaat', 'Işık Elektrik'] });
  for (const s of ['Örnek İnşaat', 'ÖRNEK İNŞAAT', 'örnek inşaat', 'örnek i\u0307nşaat', 'Işık Elektrik', 'IŞIK ELEKTRİK', 'ışık  elektrik', 'IŞIK ELEKTRIK']) {
    const out = r.redactText(`Yüklenici ${s} A.Ş.`);
    assert.match(out, /^Yüklenici \[GIZLI_\d+\] A\.Ş\.$/, s);
    assert.equal(r.restoreText(out), `Yüklenici ${s} A.Ş.`);
  }
  assert.equal(r.redactText('Işık Elektriksel'), 'Işık Elektriksel', 'sözcük sınırı korunur');
});

test('Dosya yolu: boşluklu Windows kullanıcı adı bütünüyle gizlenir', () => {
  const r = createRedactor({});
  assert.equal(r.redactText('C:\\Users\\Ahmet Yılmaz\\Proje\\pano 1.dwg'), 'C:\\Users\\[KULLANICI_1]\\Proje\\pano 1.dwg');
  assert.equal(r.redactText('/home/ali ve /Users/veli/x'), '/home/[KULLANICI_2] ve /Users/[KULLANICI_3]/x');
  assert.equal(r.redactText('C:\\Users\\ayse dosyasını aç'), 'C:\\Users\\[KULLANICI_4] dosyasını aç');
});
