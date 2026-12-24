# Örnek proje (ORNEKPROJE)

**Dosyalar:** `tools/ornek-proje.mjs` (üretici), `public/ornekler/ornek-proje.vcad` (çıktı), `src/sampleproject.js` (kopya), `src/ext/sampleproject.js` (komut, düğme, menü). Test: `tests/ornek-proje.test.js`.

- Açma: başlangıç ekranındaki **Örnek proje** düğmesi, **Yardım > Örnek proje** ya da `ORNEKPROJE` (`SAMPLEPROJECT`).
- Çizim yolu olmayan bir kopya olarak açılır ve kendi belge kimliğini alır. İlk kayıtta dosya adı sorulur; programla gelen dosyanın üzerine yazılmaz.
- Dosya `public/` altında olduğu için hem web derlemesine hem masaüstü paketine (`dist/**/*`) girer; çevrimdışı çalışır. Web görüntüleyicide yoktur (görüntüleyici `.vcad` açmaz).

## İçerik

Kurgusal bir 3+1 daire: duvar, kapı, pencere, 7 oda (ODA modeli), armatür, anahtar, priz, zayıf akım, DP-1 panosu ve 10 devre, linyeler, ölçüler; A3 1/50 iki pafta (tesisat planı; tek hat ve pano cetveli). Gerçek kişi, firma ve adres yoktur; antette "ÖRNEK VERİ" yazar. Dışarıdan alınmış dosya ya da blok kullanılmaz.

Güçler, eşzamanlılık (0,6), Ze (0,35 Ω) ve Ik3 (3 kA) örnek kabulleridir ve birinci paftada yazar. Kontrolde (PRECHECK) yalnız "Ze elle girilmiş" bilgisi kalır; bu doğrudur, değer ölçüm değildir.

## Yeniden üretme

```
node tools/ornek-proje.mjs                 # dosyayı yazar
node tools/ornek-proje.mjs --pdf KLASÖR    # ayrıca paftaları PDF olarak yazar (gözle denetim)
```

Kimlikler tohumlu, kayıt tarihi sabittir: aynı kaynaktan aynı dosya çıkar. Uzunluklar, cetvel ve tek hat programın kendi işlevleriyle hesaplanır, betikte elle yazılmaz. Pafta lejantındaki semboller `LEJANT_…` adlı bloklardır; `VC_…` sembolü kullanılsaydı ağ denetimi onları devreye bağlanmamış yük sayardı.
