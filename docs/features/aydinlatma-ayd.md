# AYD: odaya armatür yerleştirme (lümen yöntemi)

Odanın içine tıklanır; hedef aydınlık düzeyi için gereken armatür sayısı bulunur ve armatürler ızgara düzeninde yerleştirilir. Ayrı hesap olarak noktasal aydınlık düzeyi için FOTOMETRİ, seçili odalara doğrulanmış yerleşim için ARMYERLES kullanılır.

## Komutlar

| Komut | İş |
|---|---|
| `AYD`, `AYDINLATMA`, `LUX` | Oda içine tıklayın ya da oda sınırını (kapalı polyline) seçin; pencerede değerleri girip **Armatürleri yerleştir** düğmesine basın |

Menü: **Elektrik → Aydınlatma → Aydınlatma hesabı**.

Pencerede girilenler: mahal türü ya da hedef Ē [lx], tavan yüksekliği H, çalışma düzlemi ve sarkma [m], armatür akısı Φ [lm], armatür gücü [W], kullanım faktörü UF, bakım faktörü MF, armatür sembolü ve sembol boyu [m]. H, çalışma düzlemi, Φ, UF ve MF olmadan hesap yapılmaz; açılıştaki değerler örnektir, projenize göre değiştirin.

## Hesap

- Armatür sayısı: N = E·A / (Φ·UF·MF). Pencere ayrıca oda indeksini k, ulaşılan Ē değerini, W/m² ve W/m²/100 lx değerlerini gösterir.
- UF armatür üreticisinin tablosundan alınmalıdır; hedef değer proje şartnamesiyle doğrulanır. Yöntem ortalama değer verir; düzgünlük ve kamaşma için fotometrik hesap gerekir.
- Armatürler `E-AYDINLATMA`, özet yazısı `E-HESAP` katmanına tek geri alma adımında yazılır.

## Özet yazısının güncelliği

Yazının dayandığı armatürler ve oda sınırı çizimle saklanır. Armatür taşınır, silinir, odaya yenisi eklenir ya da oda çizgisi değişirse MESAJLAR yazıyı **BAYAT** diye bildirir. Oda sınırı tek bir kapalı çizgi değil duvar çizgilerinden bulunmuşsa yalnız armatür değişikliği anlaşılır. Eski sürümde yazılmış özetler denetlenmez. AYD akıyı penceredeki Φ değerinden aldığı için projeye fotometri dosyası yüklemek yazıyı bayatlatmaz; armatüre tip atamak bayatlatır.

## Aynı odada yeniden yerleştirme

Odada daha önceki bir AYD sonucu varsa **Armatürleri yerleştir** bir kez sorar:

- **Değiştir** (varsayılan): eski armatürler ve özet yazısı silinir, yenileri konur; tek geri alma adımıdır.
- **İkisini de sakla:** eskiler durur; metraj ve devre gücü ikisini de sayar.
- **Vazgeç:** hiçbir şey değişmez.

Yalnız AYD'nin koyduğu ve sonradan dokunulmamış armatürler silinir. Devreye atanmış, tipi, yeri ya da verisi (kontrol grubu, katalog …) değiştirilmiş veya kilitli katmandaki armatürler kalır; soruda ve bildirimde nedeniyle birlikte adları yazılır. Elle değiştirilmiş özet yazısı da silinmez. 0.9.0-rc.6 ile konmuş sonuçta armatür başına kayıt yoktur: armatürlerden biri değişmişse hangisi olduğu bilinemez, hiçbiri silinmez. ARMYERLES ile ya da elle konmuş armatürlere dokunulmaz.
