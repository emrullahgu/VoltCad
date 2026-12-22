# Abonelik ve ödeme (sunucu)

Ürünleşme planı Ü6.3 + Ü6.4. Kod `server/billing/` dizinindedir, kurulum adımları `server/README.md`'de anlatılır. Bu
birim istemcide çalışmaz ve çizim verisine dokunmaz. VoltCAD masaüstü ve web uygulaması GPL-3 lisansıyla açık kalır.
Abonelik ücreti yazılımın kendisi için değil, hizmetler için alınır: imzalı resmî sürüm, güncelleme, destek, bulut ve
veri.

## Kullanıcı ne görür

| Konu | Davranış |
|---|---|
| Fiyatlar | Standard 1.649 TL/ay veya 12.999 TL/yıl. Pro 6.399 TL/ay veya 48.999 TL/yıl. Team 5.499 TL/ay veya 41.999 TL/yıl, koltuk başına ve en az 3 koltuk. Team şimdilik yalnız USD ile satılır; TL satışı koltuk sayısını destekleyen iyzico kurgusunu bekliyor. TL fiyatlarına KDV dahildir. Yurt dışı fiyatları USD'dir ve vergi hariçtir. Satışın ilk 12 ayında gelen yeni müşteriye 12 ay süren %40 kurucu indirimi vardır. İndirim bitince sonraki tahsilat liste fiyatından yapılır ve önceden bildirilir. |
| Deneme | Pro'nun tamamı 30 gün denenebilir ve deneme bir kez 14 gün uzatılabilir. Kart istenmez. |
| Ödeme | Türkiye'de iyzico, yurt dışında Paddle kullanılır. Kart bilgisi ödeme kuruluşunun sayfasına girilir ve VoltCAD sunucusuna gelmez. |
| Yıllık plan | Yıllık plan kendiliğinden yenilenmez. Dönem bitmeden 30 gün önce onay istenir, 7 gün önce hatırlatılır. Onay verilmezse abonelik dönem sonunda biter ve yeni dönem için para çekilmez. Onay metnindeki tutar, sonraki dönemde çekilecek tutardır. Paddle'da ret, son günden önce geri alınabilir; iyzico'da geri alınamaz. |
| İptal | Hesap sayfasındaki "Aboneliği iptal et" tek adımda çalışır. Varsayılan seçenekte erişim ödenmiş dönemin sonuna kadar sürer. "Hemen iptal" seçilirse kullanılmayan tam günler kadar iade yapılır. İptal teyidi e-postayla gelir. |
| Ödeme sorunu | Kart çekilemezse uygulama 7 gün daha çalışır. 14 gün içinde ödeme düzelmezse abonelik sona erer. |
| Fatura | Türkiye'deki satışlarda e-Arşiv ya da e-Fatura düzenlenir. Alıcı GİB'e kayıtlı e-Fatura kullanıcısı bir şirketse e-Fatura, değilse e-Arşiv düzenlenir. Fatura bilgisi eksikse belge bekler ve bilgi girilince düzenlenir. Yurt dışı satışlarda faturayı Paddle keser. |

## Güvenlik ve gizlilik

- Ödeme kuruluşlarından gelen bildirimler imzayla doğrulanır. Aynı bildirim iki kez gelirse bir kez işlenir. iyzico
  bildirimi tek başına aboneliği değiştirmez; durum her seferinde iyzico'dan okunur.
- İptal ve iade istekleri aynı anda iki kez gelse de para bir kez iade edilir.
- API anahtarları yalnız sunucunun ortam değişkenlerindedir. Günlüğe ve hata yanıtlarına düşmez.
- TCKN, VKN ve fatura adresi yalnız fatura düzenlenirken entegratöre iletilir. Ödeme kayıtlarında yalnız belge
  numarası tutulur.
- Bu sürüm yalnız ödeme kuruluşlarının deneme (sandbox) ortamına bağlanır. Gerçek tahsilat kapalıdır.

## Durum

Hukuki metinler ve süreler avukat onayı bekliyor. e-Arşiv entegratörü ve muhasebe kurgusu mali müşavirle seçilecek.
Hesap ekranı (iptal düğmesi, onay kutusu, fatura bilgileri) hesap/yetki birimiyle (Ü6.1, Ü6.2) birlikte gelecek.
