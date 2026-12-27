# Bara kuvvetleri / bara kanalı — inceleme düzeltmeleri (d3b/busbar-fix)

<!-- geliştirici -->

Ana belge: [busbar.md](busbar.md). Bu belge Dalga 3B "busbar" biriminin inceleme sonrası düzeltmelerini özetler. Komut adları
değişmedi (BARAKUVVET, BARAKANALI, YANGINDAYANIM).

| # | Konu | Değişiklik | Modül |
|---|------|------------|-------|
| 1 | Proje zinciri kısa devresi | Pano beslemesi bara kanalıysa `projectShortCircuit` kablo yerine tipin R′20 / X′ değerlerini kullanır (`feederBuswayZ`); Ze (faz-PE döngüsü) da bara kanalından. Besleme satırındaki eski kesit (S) artık sonucu etkilemez; ağ kısa devresiyle (KISADEVRE) aynı Ik3. | `src/sc60909.js`, `src/panel.js` |
| 2 | Sürekli kirişte γ | Düzgün yükün uyardığı simetrik mod: 2 açıklık γ ≈ 2,454 (ankastre–basit), ≥ 3 açıklık γ ≈ 3,561 (ankastre–ankastre). Eskiden γ = π/2 (antisimetrik mod) — fc 1,56 / 2,27 kat düşük çıkıyor, mesnet kuvveti güvensiz tarafta kalabiliyordu. | `src/busbar-calc.js` |
| 3 | Plastik esasta β | Ankastre–basit ve sürekli kiriş için 0,686 yerine 0,73 (IEC 60865-1 Tablo 3 ile uyumlu, güvenli taraf). | `src/busbar-calc.js` |
| 4 | Bağımsız doğrulama | Orta iletken kuvvetinin DC bileşenli üç faz akımlarıyla zaman alanında doğrudan (Biot–Savart) en büyüğü Fm3 bağıntısıyla ±%3; γ değerleri kiriş frekans denklemlerinin (tan λ = tanh λ; cos λ·cosh λ = 1) sayısal kökleriyle karşılaştırılır. Yayımlanmış IEC 60865-2 örneği (lisanslı metin) gömülmez. | `tests/busbar-fix.test.js` |
| 5 | Dinamik yanıt başarımı | SDOF sonucu girdiye göre önbelleklenir (en çok 128 kayıt); fc/f ≥ 10 iken benzetim 8τ + 2 periyot (en az 0,1 s) ile sınırlanır ve periyot başına 40 adım kullanılır. Sonuç tam benzetimle ±%0,2 içinde. | `src/busbar-calc.js` |
| 6 | Yatık bara kaydı | Isıl hesap kaydı yatık (flat) ise alt iletken açıklığı bara genişliği yerine bara kalınlığı (üst üste dizilim). | `src/busbar-calc.js` |

## Bağıntılar

- Bara kanalı besleme empedansı (20 °C, en büyük akım): R = R′20·L, X = X′·L (R′, X′ mΩ/m).
- Faz-PE döngüsü (sıcak iletken, `cableLoopZ` ile aynı kabul): R = 1,2·(R′20 + R′pe)·L, X = 2·X′·L; R′pe yoksa R′20. (Kabloda katsayı yalıtıma göredir: PVC 1,2, XLPE/EPR 1,28.)
- γ = λ1²/(2π); λ1 simetrik modun öz değeri (IEC 60865-1 madde 5.4.5, eş. 12; Tablo 3 mesnet türleri).

## Sınırlar

- Üst pano cetvelindeki tali pano besleme satırının ΔU'su (`computePanel`) da bara kanalının R′20 / X′ değerleriyle hesaplanır (busbar.md). X′ bilinmiyorsa ΔU yalnız alt sınırdır.
- Kısaltılmış benzetim yalnız yarı statik bölgede (fc/f ≥ 10) uygulanır; rezonansa yakın durumlarda tam Tk süresi çözülür.
