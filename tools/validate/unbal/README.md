# Dengesiz yük akışı doğrulama verisi (unbal1)

Testler: `tests/unbal1.test.js`, `tests/unbal1-linecalc.test.js` · Fikstür: `tests/unbal1-fixtures.js` · Kurucu: `tests/unbal1-build.js`

## Kaynaklar

- **IEEE 4 düğüm test fideri** (IEEE PES Dağıtım Sistemi Analizi Alt Komitesi, radyal test fiderleri): sonsuz bara
  12,47 kV, 2000 ft + 2500 ft havai hat (336,400 26/7 ACSR faz, 4/0 6/1 ACSR nötr; direk düzeni (0, 28), (2,5, 28),
  (7, 28), nötr (4, 24) ft), 6000 kVA 12,47/4,16 kV trafo (Z = %1 + j%6), düğüm 4'te sabit güçlü yıldız yük (dengeli:
  3 × 1800 kW, cos φ 0,9; dengesiz: 1275 kW / 0,85, 1800 kW / 0,9, 2375 kW / 0,95). YNyn0 ve Dyn1 (step-down) durumlarının
  yayımlanmış düğüm 2–4 gerilimleri (V, °). Aynı sayılar açık kaynak Modelica Buildings kütüphanesinin (LBNL, BSD tarzı lisans) IEEE
  4 düğüm doğrulama modellerinde referans olarak da yer alır.
- **IEEE 13 düğüm test fideri**: konfigürasyon 601–607 faz empedans matrisleri (Ω/mil) ve suseptansları (µS/mil), hat
  uzunlukları, regülatör son kademeleri (10, 8, 11; adım 0,00625), XFM-1 (500 kVA, 4,16/0,48 kV, %1,1 + j%2), nokta ve
  yayılı yükler, kondansatörler; yayımlanmış düğüm gerilimleri (pu, °) ve dal akımları (A).

Değerler sayısal olgu olarak kendi fikstürümüze yazılmıştır; belge metni kopyalanmamıştır. OpenDSS (BSD-3) IEEE 13
modeli aynı fiderin regülatörünü empedanslı trafo, yayılı yükü 1/3 noktasında tek yük olarak modeller; testlerde bu
seçenek (`dist: 'third'`) de ±%0,5 içinde kalır.

## Notlar

- 675 düğümü b fazı: yayımlanmış değer 1,0553 pu'dur (bazı ikincil karşılaştırma tablolarında 632'nin değeri
  1,0420 olarak yanlış aktarılmıştır; komşu 692 düğümüyle tutarlı olan 1,0553'tür ve çözücü 1,0553 verir).
- Yayılı yük modeli: yarı yarıya iki uçta (`half`, en yakın sonuç, ≤ %0,02), 1/3 noktasında (`third`, ≤ %0,15), ortada (`mid`).
- 603/604/605 direk düzenleri (505: fazlar (0, 28), (7, 28), nötr (4, 24); 510: faz (0,5, 29), nötr (0, 24) ft) yayımlanan
  faz matrislerini Carson + Kron ile ±%0,2 içinde yeniden üretir (`tests/unbal1-linecalc.test.js`).
- Toleranslar: kabul ölçütü ±%0,5 (plan); testler ayrıca IEEE 4 için ±%0,05 ve IEEE 13 (`half`) için ±%0,05 sıkı sınır uygular.
