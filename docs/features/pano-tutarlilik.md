# Pano hesabında tutarlılık ve denetimler

Pano cetveli, boyutlandırma, kısa devre, kayıp, metraj, maliyet ve hesap raporu aynı proje verisini kullanır. Bu belge, modüller arasındaki ortak kuralları ve hesabın hangi durumda sonuç vermediğini açıklar.

Kod: `src/panel.js`, `src/cabletext.js` (kablo adı), `src/feedvd.js` (dengesiz besleme düşümü), `src/rules/panel-rows.js` ve `src/rules/panel-level.js` (denetimler), `src/electrical.js` (çizimden aktarım). Testler: `tests/senaryo-elektrik.test.js` (6 daireli konut ve küçük sanayi tesisi; beklenen değerler testin içindeki el bağıntılarıyla hesaplanır).

## Tek fazlı yükler ve üst pano

- Tali panonun faz payları üst panoya taşınır. Altı dairenin tümü L1'e bağlıysa ana şalter L1'de toplanan akımla seçilir.
- Besleme satırındaki **%e** dengeli yük içindir. Σ%e sınırı ayrıca **en yüklü fazda**, nötr akımının düşümüyle birlikte denetlenir (`PNL.VDUNB`). Nötr kesiti faz kesitine eşit alınır.
- Üst panodaki "→" satırı ile tali panonun beslemesi aynı kablodur; iki yerde aynı %e ve düşük olan Iz′ kullanılır.

## Kablo adı ve hesap kesiti

- Kablo adı yazılınca kesit, koruma iletkeni, paralel sayısı ve malzeme hesaba alınır: `NYY 3x95+50`, `2x(5x120)`, `NAYY 4x150`.
- Kesit seçilince ad da değişir (`NYY 3x95+50` → `NYY 3x120+70`). Faz 3F yapılınca damar sayısı 5 olur.
- Başka yoldan gelen veride ad ile hesap farklıysa pano hata verir (`PNL.CABLE`) ve metraj notunda hat yazılır. Program hangisinin doğru olduğuna karar vermez.

## Sonuç verilmeyen durumlar

Sayı olmayan güç ya da uzunluk, 0–1 dışında cos φ, seçilmemiş faz, girilmemiş kesit, eksi değer ve uygun anma akımı bulunmayan akım "Uygun" sayılmaz (`PNL.DATA`). Hat boyu 0 ise gerilim düşümü ve otomatik kesme denetlenmedi uyarısı verilir (`PNL.LEN`).

## Çizimden aktarım (DEVRE ve "Çizimden güncelle")

- GUC metni: `300`, `1,2 kW`, `2000 W`, `1.200` (1200 W). Okunamayan güç 0 sayılmaz; devrenin gücü değiştirilmez ve bildirilir.
- Güzergâh boyuna yay parçaları gerçek uzunluğuyla girer.
- Üç fazlı priz içeren yeni devre 3F ve 5 damarlı açılır. Yeni tek fazlı devre en az yüklü faza yazılır.
- Sembolü silinen ya da başka devreye taşınan satır silinmez, bildirilir.
- DEVRE ataması ile pano cetveli tek geri alma adımıdır. Sembolün eski panosu da güncellenir.

## Metraj

- Üst panodaki tali pano çıkış şalterleri sayılır. 125 A üstü cihaz "Kompakt şalter (MCCB)" olarak yazılır.
- Paralel hatta kalem adı tek kablodur, miktar n·L'dir: 2 paralel `4x185`, 20 m → `4x185`, 40 m.
- Boyu girilmemiş hatlar metraj notunda listelenir.

## Sınırlar

- Pano cetvelindeki Ik3 zinciri motor katkısını içermez; büyük motorlu tesiste KISADEVRE sonucu daha yüksektir (senaryodaki 630 kVA tesiste yaklaşık %8). Kesme kapasitesini KISADEVRE ile denetleyin.
- Pano cetvelindeki Zs·Ia ≤ U0 ölçütü cmin kullanmaz; boyutlandırma cmin·U0 kullanır ve daha sıkıdır.
- Ze, üst panonun Ze değeri ile kablo döngü empedansının büyüklükleri toplanarak bulunur (güvenli taraf).
- %e hesabı 20 °C iletkenlik (Cu 56, Al 35) ile yapılır; işletme sıcaklığında düşüm daha büyüktür. YUKAKISI sıcak iletkenle çözdüğü için senaryolarda 1,1–1,25 kat değer verir; sınıra yakın hatta onu esas alın.
- Hesap raporunda devre bulgularının metni arayüz dilindedir, çıktı dilinde değildir.
