# Fotometri: EULUMDAT / IES ve noktasal aydınlık düzeyi

**Ne yapar:** Armatürün ışık dağılım dosyasını (.ldt EULUMDAT, .ies ANSI/IES LM-63) okur, seçilen armatür sembollerinin/bloklarının konumlarından yatay çalışma düzleminde ızgara noktalarının aydınlık düzeyini hesaplar; Emin, Eort, Emax ve U0 verir, değerleri ve isteğe bağlı eş aydınlık eğrilerini çizime yazar, sonucu elektrik hesap raporuna ekler. Kod: `src/photometry.js` (saf hesap), `src/ext/photometry.js` (arayüz).

**Komutlar**
- `FOTOMETRI` / `FOTOMETRİ` / `PHOTOMETRY` (Araçlar ▾ → Fotometrik hesap): armatürleri (aydınlatma kategorisindeki VoltCAD sembolleri veya VoltCAD dışı herhangi bir blok eklemesi) seçin. Seçimde kapalı polyline varsa en büyüğü hesap alanıdır; yoksa komut alanı ister (kapalı polyline'a tıklama ya da iki köşe). Diyalogda dosya yükleme (tarayıcıda dosya seçici, masaüstünde `desktop.openFile`), lamba akısı, C0 ofseti, montaj ve çalışma düzlemi yüksekliği, MF, ızgara aralığı, eğri düzeyleri girilir. "Çizime yaz" değerleri `E-AYD-HESAP` katmanına TEXT, eğrileri LWPOLYLINE, özeti MTEXT olarak yazar (tek geri alma adımı).
- Hesap sekmesi → "Noktasal aydınlık düzeyi (fotometri)": tek armatür, tek nokta kontrolü (dosyadan I(C,γ) ya da elle I) ve rapora aktarılacak sonuçların listesi/silinmesi.
- Rapor (`RAPOR`): "3A. Ek hesaplar" altında alan başına tablo; veriler `extData('photometry').runs` içinde (.vcad ile saklanır). Son yüklenen dosya metni (≤ 300 000 karakter) de proje verisinde tutulur.

**Bağıntılar**
- Nokta kaynak, ters kare ve Lambert kosinüs kanunları: E = I·cos ε / d², d = h / cos γ, yatay düzlemde ε = γ ⇒ **E = I(C, γ)·cos³γ / h²**; toplam **E = MF · Σ I_i(C_i, γ_i)·cos³γ_i / h²**, γ = arctan(d/h), h = montaj yüksekliği − çalışma düzlemi yüksekliği (tüm armatürler için aynı).
- **U0 = Emin / Eort** (TS EN 12464-1'deki düzgünlük tanımı); Eort ızgara noktalarının aritmetik ortalamasıdır.
- MF kullanıcı girdisidir; bileşenleri CIE 97:2005'e göre MF = LLMF·LSF·LMF·RSMF.
- I(C, γ): C düzlemleri ve γ açıları arasında çift doğrusal enterpolasyon; ölçülen γ aralığı dışında 0. Denetim için dağılımdan akı Φ = ∫∫ I·sin γ dγ dC sayısal olarak gösterilir.
- **EULUMDAT** (A. Stockmar, 1990 biçim tanımı): satır 3 Isym; ışık şiddeti bloğu Isym=0: C(1…Mc), 1: tek düzlem, 2: C0–C180 (Mc/2+1), 3: Mc1 = 3·Mc/4+1 … Mc1+Mc/2 (C270→C0→C90), 4: C0–C90 (Mc/4+1). I [cd] = değer [cd/klm] · Φ_lamba(1. lamba seti, satır 26c) / 1000 · çevirme katsayısı (satır 24). Lamba setleri set başına 6 satır (26a–26f) okunur.
- **IES LM-63** (LM-63-1986/1991/1995/2002 başlıkları; `[MORE]` desteklenir): yalnız `TILT=NONE` ve tip C (fotometri tipi 1). I = değer · çarpan · balast faktörü · balast-lamba fotometrik faktörü (ikisi de genellikle 1). Lamba başına lm = −1 ise mutlak fotometri: akı ölçeklemesi yapılmaz. Simetri yatay açı aralığından: son açı 0 dönel, 0–90 çeyrek, 0–180 C0–C180, 90–270 C90–C270, 0–360 simetri yok.
- Kullanıcı lamba akısı girerse ölçek = Φ_kullanıcı / Φ_dosya.

**Kabuller**
- C0 yönü = armatür eklemesinin dönüş açısı (+ isteğe bağlı C0 ofseti); C planda saat yönünün tersine artar, aynalı eklemede saat yönünde. Her iki biçimde de aynı C yönü kabul edilmiştir; C0–C180 düzlemine göre simetrik armatürlerde yön farkı sonucu değiştirmez, asimetrik armatürde üretici belgesiyle doğrulayın.
- Izgara: her yönde n = ⌈boyut/aralık⌉ hücre, nokta = hücre merkezi; çokgen dışı noktalar atlanır. Eş aydınlık eğrileri yarı aralıklı ayrı ağda marching squares ile (eyer hücrelerinde merkez ortalaması) hesaplanır.
- Varsayılanlar (montaj 2,8 m, çalışma düzlemi 0,85 m, MF 0,80, ızgara 0,5 m) proje kabulüdür ve arayüzde öyle etiketlenmiştir.

**Sınırlamalar**
- Yalnız doğrudan bileşen: yansımalar (dolaylı bileşen), engeller/gölgelenme, düşey/eğik yüzeyler, UGR hesaplanmaz; engel yoksa sonuç gerçek değerin altında kalır. Tam hesap için DIALux/Relux gibi yazılımlar gerekir.
- Nokta kaynak yaklaşımı: armatür boyutu hesap mesafesine göre büyükse (armatüre çok yakın noktalar) hata artar.
- IES `TILT=INCLUDE`/dosya, tip A/B fotometri, EULUMDAT'ta 2. ve sonraki lamba setleri (uyarı verilir, akı elle girilebilir) desteklenmez.
- Izgara en çok 100 000, eğri ağı en çok 120 000 düğüm.

**Testler:** `tests/photometry.test.js` (ayrıştırıcılar, simetri açılımı, enterpolasyon, izotrop 1000 cd / h = 2 m → 250 lx, ofset I·cos³γ/h²), `tests/photometry-grid.test.js` (ızgara istatistikleri, eğriler, DXF 2004 + ezdxf denetimi); sentetik dosyalar `tests/photometry-fixtures.js`.
