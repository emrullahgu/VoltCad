---
id: kvkk-aydinlatma
title: KVKK Aydınlatma Metni
version: 0.2.0
status: taslak
kind: notice
requires: signup, checkout
effective: [avukat onayından sonra belirlenecek]
order: 40
---

> **TASLAK — avukat onayı gerekli.** Bu metin teknik bir şablondur, hukuki görüş değildir. Yürürlüğe girmeden önce avukat tarafından gözden geçirilmeli ve şirket bilgileri doldurulmalıdır.

# Kişisel Verilerin İşlenmesine İlişkin Aydınlatma Metni {#kvkk-aydinlatma}

6698 sayılı Kişisel Verilerin Korunması Kanunu ("KVKK") md. 10 uyarınca, veri sorumlusu sıfatıyla {{sirket.unvan}} sizi bilgilendirir. Bu metin bilgilendirme amaçlıdır; onay gerektirmez. Açık rıza gerektiren işlemler [Açık Rıza Metni](legal:acik-riza)'nde ayrı ayrı sorulur.

## 1. Veri sorumlusu {#veri-sorumlusu}

{{sirket.unvan}} · {{sirket.adres}} · MERSİS {{sirket.mersis}} · {{sirket.eposta}}

## 2. Uygulamanın kendisi {#uygulama}

VoltCAD masaüstü ve web uygulaması çizimlerinizi ve proje verilerinizi **cihazınızda** işler. Telemetri ve hata raporu gönderilmez. Bir özellik veri göndermek isterse önce izniniz sorulur, her gönderimden önce önizleme gösterilir ve gönderim cihazınızdaki denetim kaydına yazılır (GIZLILIK komutu). Çizim kilit dosyası (.vclock) kullanıcı ve bilgisayar adınızı içerir; dosyayı paylaşırsanız bu bilgi de paylaşılır.

## 3. Hangi verileri, hangi amaçla, hangi hukuki sebeple işliyoruz {#veriler}

| Veri | Amaç | Hukuki sebep (KVKK md. 5) |
|---|---|---|
| Ad, e-posta, parola özeti | Hesap açma ve oturum | Sözleşmenin kurulması ve ifası (5/2-c) |
| Fatura bilgileri, sipariş geçmişi | Faturalama, vergi yükümlülükleri | Kanuni yükümlülük (5/2-ç), sözleşme (5/2-c) |
| T.C. kimlik no, telefon (yalnız {{hizmet.odemeTr}} ile ödemede) | Ödeme kuruluşunun zorunlu müşteri bilgisi, e-Arşiv belgesi | Sözleşmenin ifası (5/2-c), kanuni yükümlülük (5/2-ç) |
| Cihaz özeti (etkinleştirme) | Yetki belirteci, koltuk sınırı | Sözleşmenin ifası (5/2-c) |
| Destek yazışmaları | Destek hizmeti | Sözleşmenin ifası (5/2-c) |
| Bulut depoya yüklediğiniz dosyalar (cihazınızda şifrelenir; içeriği ve adını göremeyiz) | Depolama ve paylaşım | Sözleşmenin ifası (5/2-c) |
| Bulut deponun gördüğü bilgiler: hesap ve ekip kimliği, klasör üyelikleri, dosya boyutu, kayıt zamanı | Kota, erişim yetkisi, sürümleme | Sözleşmenin ifası (5/2-c) |
| Yasal metin kabul kayıtları (sürüm, içerik özeti, zaman; siparişte sipariş no ve sözleşmedeki bilgiler) | İspat | Hakkın tesisi ve korunması (5/2-e) |
| Güvenlik kaydı (işlem türü, zaman, kısaltılmış IP adresi) | Hesap güvenliği, kötüye kullanımın önlenmesi | Meşru menfaat (5/2-f) |
| Deneme işareti: silinen hesabın e-posta adresinin anahtarlı özeti ve denemenin uzatılıp uzatılmadığı | Denemenin hesap silinip yeniden açılarak tekrarlanmasını önlemek | Meşru menfaat (5/2-f) |
| Ticari ileti tercihi | Kampanya duyurusu | Açık rıza (5/1) |

Kart bilgileriniz ödeme kuruluşunun sayfasında girilir; bize ulaşmaz.

## 4. Aktarım {#aktarim}

Verileriniz; ödeme kuruluşlarına ({{hizmet.odemeTr}}, {{hizmet.odemeYurtdisi}}), e-Arşiv / e-Fatura entegratörüne, barındırma ve e-posta hizmet sağlayıcılarına ve kanunen yetkili kurumlara, yalnız yukarıdaki amaçlarla aktarılır. Sunucuları yurt dışında bulunan sağlayıcılara aktarım KVKK md. 9 kapsamındadır (7499 sayılı Kanun değişikliği): uygun güvenceler (standart sözleşme) ya da açık rızanız ile yapılır. [AVUKAT: sağlayıcı listesi, ülkeler ve Kurul bildirimi.]

## 5. Toplama yöntemi {#yontem}

Veriler; uygulama, web sitesi ve ödeme sayfası üzerinden elektronik ortamda, sizin girdiğiniz bilgilerden toplanır.

## 6. Saklama {#saklama}

Fatura ve muhasebe kayıtları vergi mevzuatı gereği {{hizmet.saklamaYil}} yıl, hesap verileri hesabınız açık kaldıkça ve kapandıktan sonra [AVUKAT: süre] saklanır; süre dolunca saklama ve imha politikası uyarınca silinir, yok edilir ya da anonimleştirilir.

**Hesabınızı sildiğinizde:** hesap kaydı, cihazlar, oturumlar ve bulut depodaki kişisel projeleriniz (paylaşım bağlantılarıyla) silinir. Bulut depo o an çalışmıyorsa silme isteği ulaşana kadar yinelenir. Ekip klasörlerindeki projeler ekibindir; kayıtlardaki kimliğiniz takma ada çevrilir. Süren aboneliğinizin yenilenmesi durdurulur. Güvenlik kaydındaki kimliğiniz takma adla değiştirilir. Şunlar silinmez:

- fatura, ödeme ve sipariş onay kayıtları: yukarıdaki yasal süre boyunca,
- denemeyi kullandıysanız deneme işareti: silmeden sonra **1 yıl**, sonra kendiliğinden silinir. İşaretten e-posta adresiniz geri elde edilemez.

## 7. Haklarınız (KVKK md. 11) {#haklar}

Verilerinizin işlenip işlenmediğini öğrenme, bilgi isteme, amacına uygun kullanılıp kullanılmadığını öğrenme, aktarıldığı üçüncü kişileri bilme, düzeltilmesini ve silinmesini isteme, bu işlemlerin aktarılan kişilere bildirilmesini isteme, otomatik analiz sonucuna itiraz etme ve zararın giderilmesini talep etme haklarına sahipsiniz. Başvurularınızı {{hizmet.kvkkBasvuruEposta}} adresine ya da {{sirket.kep}} KEP adresine iletebilirsiniz. Başvurular en geç 30 gün içinde ücretsiz yanıtlanır.

---

Sürüm geçmişi: 0.2.0 — deneme işareti (1 yıl), bulut depo üst verisi, kabul kaydı kapsamı ve hesap silme sonrası eklendi (avukat onayı bekliyor). 0.1.0 — ilk teknik şablon (avukat onayı bekliyor).
