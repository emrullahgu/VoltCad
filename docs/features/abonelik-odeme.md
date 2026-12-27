# Abonelik ve ödeme (sunucu)

<!-- geliştirici -->Ürünleşme planı Ü6.3 + Ü6.4. Kod `server/billing/` dizinindedir, kurulum adımları `server/README.md`'de anlatılır.<!-- /geliştirici --> Bu
birim istemcide çalışmaz ve çizim verisine dokunmaz. VoltCAD masaüstü ve web uygulaması GPL-3 lisansıyla açık kalır.
Abonelik ücreti yazılımın kendisi için değil, hizmetler için alınır: imzalı resmî sürüm, güncelleme, destek, bulut ve
veri.

> **Gerçek ödeme henüz kapalıdır.** Bu sayfa satış açıldığında geçerli olacak düzeni anlatır; şu an kart çekilmez ve uygulamada satın alma penceresi yoktur.

## Kullanıcı ne görür

| Konu | Davranış |
|---|---|
| Fiyatlar | Standard 1.649 TL/ay veya 12.999 TL/yıl. Pro 6.399 TL/ay veya 48.999 TL/yıl. Team koltuk başına ve en az 3 koltukla satılır: 109 USD/ay veya 899 USD/yıl, vergi hariç. Team için TL liste fiyatı 5.499 TL/ay veya 41.999 TL/yıldır, ama TL ile satış henüz açık değildir. TL fiyatlarına KDV dahildir. Yurt dışı fiyatları USD'dir ve vergi hariçtir. Satışın ilk 12 ayında gelen yeni müşteriye 12 ay süren %40 kurucu indirimi vardır. İndirim bitince sonraki tahsilat liste fiyatından yapılır ve önceden bildirilir. |
| Deneme | Pro'nun tamamı 30 gün denenebilir ve deneme bir kez 14 gün uzatılabilir. Kart istenmez. |
| Ödeme | Türkiye'de iyzico, yurt dışında Paddle kullanılır. Kart bilgisi ödeme kuruluşunun sayfasına girilir ve VoltCAD sunucusuna gelmez. |
| Yıllık plan | Yıllık plan kendiliğinden yenilenmez. Dönem bitmeden 30 gün önce onay istenir, 7 gün önce hatırlatılır. Onay verilmezse abonelik dönem sonunda biter ve yeni dönem için para çekilmez. Onay metnindeki tutar, sonraki dönemde çekilecek tutardır. Paddle'da ret, son günden önce geri alınabilir; iyzico'da geri alınamaz. |
| Abonelik sayfası | `HESAP` → "Aboneliği yönet" tarayıcıda `/account/subscription` sayfasını açar: kademe, dönem sonu, iptal, iptalden vazgeçme ve yıllık yenileme onayı. Parola ve iki adımlı doğrulama her açılışta sorulur; sayfa 10 dakika geçerlidir. |
| Kademe değiştirme | Süren aboneliğin içinde yükseltme ya da koltuk ekleme yoktur. Standard'dan Pro'ya geçmek için abonelik dönem sonunda bitirilir, sonra Pro alınır. |
| İptal | Abonelik sayfasında tek adımda çalışır. Varsayılan seçenekte erişim ödenmiş dönemin sonuna kadar sürer. "Hemen iptal" seçilirse kullanılmayan tam günler kadar iade yapılır. İptal teyidi e-postayla gelir. Ödeme kuruluşuna o an ulaşılamasa da iptal kabul edilir ve sonra iletilir. |
| Ödeme sorunu | Kart çekilemezse uygulama 7 gün daha çalışır. 14 gün içinde ödeme düzelmezse abonelik sona erer. Her adım e-postayla bildirilir. |
| Süre bitince | Çizim açma, kaydetme, dışa aktarma ve yazdırma hiçbir kademe istemez ve çalışmaya devam eder. Buluttaki projeler okunabilir ve indirilebilir, yeni sürüm yüklenemez. |
| Fatura | Türkiye'deki satışlarda e-Arşiv ya da e-Fatura düzenlenir. Alıcı GİB'e kayıtlı e-Fatura kullanıcısı bir şirketse e-Fatura, değilse e-Arşiv düzenlenir. Fatura bilgisi eksikse belge bekler ve bilgi girilince düzenlenir. Yurt dışı satışlarda faturayı Paddle keser. |

## Güvenlik ve gizlilik

- Ödeme kuruluşlarından gelen bildirimler imzayla doğrulanır. Aynı bildirim iki kez gelirse bir kez işlenir. iyzico
  bildirimi tek başına aboneliği değiştirmez; durum her seferinde iyzico'dan okunur.
- Bildirimler sırasız, gecikmeli ya da işleme ortasında kesilmiş gelse de abonelik doğru durumda kalır. Ters ibraz ve sağlayıcı
  panelinden yapılan iade de kayda geçer.
- iyzico'da ödeme yapılıp tarayıcı kapanırsa abonelik yaklaşık bir saat içinde kendiliğinden açılır.
- İptal ve iade istekleri aynı anda iki kez gelse de para bir kez iade edilir.
- API anahtarları yalnız sunucunun ortam değişkenlerindedir. Günlüğe ve hata yanıtlarına düşmez.
- TCKN, VKN ve fatura adresi yalnız fatura düzenlenirken entegratöre iletilir. Ödeme kayıtlarında yalnız belge
  numarası tutulur.
- Bu sürüm yalnız ödeme kuruluşlarının deneme (sandbox) ortamına bağlanır. Gerçek tahsilat kapalıdır.

## Durum

Hukuki metinler ve süreler avukat onayı bekliyor. e-Arşiv entegratörü ve muhasebe kurgusu mali müşavirle seçilecek.

## Sınırlar

- Uygulamada satın alma penceresi yoktur; akış yalnız mantık olarak hazır ve sınanmıştır (`src/license/purchase.js`).
- Fatura bilgisi girme ekranı ve e-Arşiv entegratörü bağlı değildir; TL satışının belgesi bekler.
- Tam iade aboneliği kendiliğinden bitirmez; yönetici ayrıca iptal eder.
- <!-- geliştirici -->Sağlayıcı istekleri ve imzaları gerçek sandbox hesabıyla denenmedi (`server/README.md` "Doğrulanmadı").<!-- /geliştirici -->
- <!-- geliştirici -->Yayına alma adımları: `server/DAGITIM.md`.<!-- /geliştirici -->
