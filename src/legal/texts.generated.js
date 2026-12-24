// OTOMATİK ÜRETİLDİ — elle düzenlemeyin. Kaynak: docs/legal/ · Üretici: node tools/build-legal.mjs
// Metinler TASLAKTIR (avukat onayı gerekli); readiness() canlı satışa hazırlığı denetler.
export const LEGAL_DOCS = [
 {
  "id": "abonelik-kosullari",
  "lang": "tr",
  "title": "Abonelik ve Hizmet Koşulları",
  "version": "0.1.0",
  "status": "taslak",
  "kind": "contract",
  "requires": [
   "signup",
   "checkout"
  ],
  "effective": "[avukat onayından sonra belirlenecek]",
  "order": 30,
  "body": "> **TASLAK — avukat onayı gerekli.** Bu metin teknik bir şablondur, hukuki görüş değildir. Yürürlüğe girmeden önce avukat tarafından gözden geçirilmeli ve şirket bilgileri doldurulmalıdır.\n\n# Abonelik ve Hizmet Koşulları {#abonelik-kosullari}\n\nBu koşullar [DOLDURULACAK: sirket.unvan] (\"VoltCAD\") tarafından sunulan hesap, abonelik ve sunucu hizmetlerini düzenler.\n\n## 1. Yazılım ile hizmet arasındaki ayrım {#gpl}\n\nVoltCAD yazılımı GNU Genel Kamu Lisansı sürüm 3 (veya sonrası) ile lisanslıdır ve kaynak kodu https://github.com/emrullahgu/VoltCad adresindedir. Bu koşullar yazılımı değil, hizmeti düzenler. Hiçbir madde GPL'in tanıdığı kopyalama, değiştirme, tersine mühendislik ve dağıtım haklarını kısıtlayacak biçimde yorumlanamaz. Abonelik bittiğinde elinizdeki yazılım kopyası GPL haklarıyla birlikte sizde kalır.\n\n## 2. Kademeler {#kademeler}\n\n| Kademe | Kapsam |\n|---|---|\n| Ücretsiz web görüntüleyici | Açma, katman, ölçüm, pafta, yazdırma; kayıt ve düzenleme yok |\n| Deneme | Pro kapsamı, 30 gün, kart istenmez, bir kez 14 gün uzatılabilir |\n| Standard | 2B çizim, DXF/DWG kayıt, PDF, LISP/SCR, imzalı yapı, güncelleme, e-posta desteği, sınırlı bulut depo |\n| Pro / Electrical | Standard ile birlikte elektrik hesap ve rapor modülleri, şablon paketleri, katalog ve fiyat veri akışı, yapay zekâ kotası, öncelikli destek |\n| Team | Koltuk başına Pro, merkezi koltuk yönetimi, toplu fatura |\n| Eğitim | Pro, 1 yıl, çıktıda \"Eğitim sürümü\" filigranı |\n\nGüncel fiyatlar satın alma sayfasında KDV dahil gösterilir.\n\n## 3. Süre ve yenileme {#sure}\n\n- **Aylık plan** belirsiz sürelidir ve her ay faturalanır.\n- **Yıllık plan** bir yıl sürelidir. Abonelik Sözleşmeleri Yönetmeliği md. 13 uyarınca belirli süreli abonelik kendiliğinden uzamaz: yenileme tarihinden önce size bildirim gönderilir ve yenileme yalnız açık onayınızla yapılır. [AVUKAT: yıllık plan kurgusu teyit edilmeli.]\n\n## 4. Fesih {#fesih}\n\nAboneliğinizi hesap sayfasındaki \"Aboneliği iptal et\" düğmesiyle her an, herhangi bir gerekçe göstermeden ve cezasız sonlandırabilirsiniz (md. 22). Fesih yolu, abonelik kurma yolundan zor değildir (md. 23). Fesih bildirimi en geç 7 gün içinde işleme alınır (md. 24). Kısmi iade politikası: [AVUKAT / MALİ MÜŞAVİR: kullanılmayan dönem için orantılı iade kuralı].\n\n## 5. Hesap ve güvenlik {#hesap}\n\nHesabınızın güvenliğinden siz sorumlusunuz. İki adımlı doğrulamayı açmanız önerilir. Yetki belirteci yalnız sizin cihazlarınız içindir.\n\n## 6. Kabul edilebilir kullanım {#kullanim}\n\nSunucu hizmetlerini hukuka aykırı içerik barındırmak, başkalarının haklarını ihlal etmek ya da hizmetin işleyişini bozmak için kullanamazsınız. Bu madde yalnız sunucu hizmetini kapsar; yazılımı kendi bilgisayarınızda GPL kapsamında dilediğiniz gibi kullanabilirsiniz.\n\n## 7. Verileriniz {#veriler}\n\nÇizimleriniz cihazınızda kalır. Bulut depoya yüklediğiniz dosyalar yalnız sizin isteğinizle yüklenir, sizin malınızdır ve hesabınızı kapattığınızda [AVUKAT: süre] içinde silinir. Ayrıntı: [KVKK Aydınlatma Metni](legal:kvkk-aydinlatma).\n\n## 8. Hizmet düzeyi ve sorumluluk {#sorumluluk}\n\nHizmet \"olduğu gibi\" sunulur. GPL md. 15–16 uyarınca yazılım için garanti verilmez. Sunucu hizmetinin kesintileri için sorumluluk sınırı: [AVUKAT]. Tüketicinin kanundan doğan hakları saklıdır.\n\n## 9. Marka {#marka}\n\n\"VoltCAD\" adı ve logosu [DOLDURULACAK: sirket.unvan]'ın markasıdır. Değiştirilmiş sürümler bu adı ve logoyu kullanamaz ve değiştirildiği belirtilmelidir (GPL md. 7(c), 7(e)).\n\n## 10. Değişiklikler {#degisiklik}\n\nBu koşullar değişirse, değişiklik yürürlüğe girmeden önce uygulamada ve e-posta ile bildirilir. Esaslı değişikliklerde yeni sürümün kabulü istenir; kabul etmezseniz aboneliğinizi cezasız sonlandırabilirsiniz.\n\n## 11. İletişim {#iletisim}\n\nDestek: [DOLDURULACAK: hizmet.destekEposta] · Şirket bilgileri: [Künye](legal:kunye).\n\n---\n\nSürüm geçmişi: 0.1.0 — ilk teknik şablon (avukat onayı bekliyor).\n",
  "hash": "2cdd263fc9c74ad4ecb76be4e9ff7386e264adfbf354368a1f0796ce4740634f",
  "missing": [
   "hizmet.destekEposta",
   "sirket.unvan"
  ]
 },
 {
  "id": "acik-riza",
  "lang": "tr",
  "title": "Açık Rıza Metni",
  "version": "0.1.0",
  "status": "taslak",
  "kind": "consent",
  "requires": [],
  "effective": "[avukat onayından sonra belirlenecek]",
  "order": 50,
  "body": "> **TASLAK — avukat onayı gerekli.** Bu metin teknik bir şablondur, hukuki görüş değildir. Yürürlüğe girmeden önce avukat tarafından gözden geçirilmeli ve şirket bilgileri doldurulmalıdır.\n\n# Açık Rıza Metni {#acik-riza}\n\nAşağıdaki her madde ayrı bir izindir. Hiçbiri hizmeti almanın şartı değildir; vermemeniz aboneliğinizi etkilemez. İzinler varsayılan olarak kapalıdır ve istediğiniz an uygulamadaki YASAL komutundan ya da hesap sayfasından geri alınabilir. Geri alma, geri alma anından sonrası için geçerlidir.\n\nVerilerinizin nasıl işlendiği [KVKK Aydınlatma Metni](legal:kvkk-aydinlatma)'nde anlatılır.\n\n## Yurt dışına aktarım {#yurtdisi-aktarim}\n\nHesap, fatura ve bulut depo verilerimin, uygun güvence bulunmayan hâllerde sunucuları Türkiye dışında olan hizmet sağlayıcılara (barındırma, e-posta, ödeme) KVKK md. 9 uyarınca aktarılmasına açık rıza veriyorum. [AVUKAT: md. 9'un 2024 değişikliği sonrası açık rızanın yalnız arızi aktarımlarda kullanılabildiği; sağlayıcı ve ülke listesi.]\n\n## Ticari elektronik ileti {#ticari-ileti}\n\nVoltCAD ürün, kampanya ve etkinlik duyurularının e-posta ile tarafıma gönderilmesine 6563 sayılı Kanun ve Ticari İletişim ve Ticari Elektronik İletiler Hakkında Yönetmelik uyarınca onay veriyorum. Bu onay İleti Yönetim Sistemi'ne (İYS) kaydedilir; her iletideki bağlantıdan ya da İYS üzerinden reddedebilirsiniz. Abonelik, fatura ve güvenlik bildirimleri bu onaydan bağımsız olarak gönderilir.\n\n---\n\nSürüm geçmişi: 0.1.0 — ilk teknik şablon (avukat onayı bekliyor).\n",
  "hash": "bde5c8e8355e7571bad26ffbc52c68ac42c63214ce380c8c31646e7a4f50dfb1",
  "missing": []
 },
 {
  "id": "cerez-politikasi",
  "lang": "tr",
  "title": "Çerez Politikası",
  "version": "0.1.0",
  "status": "taslak",
  "kind": "policy",
  "requires": [],
  "effective": "[avukat onayından sonra belirlenecek]",
  "order": 60,
  "body": "> **TASLAK — avukat onayı gerekli.** Bu metin teknik bir şablondur, hukuki görüş değildir. Yürürlüğe girmeden önce avukat tarafından gözden geçirilmeli ve şirket bilgileri doldurulmalıdır.\n\n# Çerez Politikası {#cerez-politikasi}\n\nBu politika, VoltCAD web uygulamasının, web görüntüleyicinin ve masaüstü uygulamasının tarayıcıda / cihazda sakladığı kayıtları (çerez, yerel depolama, önbellek) açıklar. Tercihlerinizi her an uygulamadaki CEREZ komutuyla ya da Araçlar menüsündeki \"Çerez tercihleri…\" öğesiyle değiştirebilirsiniz.\n\n## Kategoriler {#kategoriler}\n\n| Kategori | Ne için | Varsayılan |\n|---|---|---|\n| Zorunlu | Dil ve ayar tercihleri, çevrimdışı çalışma önbelleği (service worker), gizlilik ve yasal metin kabul kayıtları | Açık (kapatılamaz) |\n| Tercih | Arayüzü kişiselleştiren isteğe bağlı kayıtlar | Kapalı |\n| Analitik | Kullanım istatistikleri | Kapalı |\n| Pazarlama | Reklam ve kampanya ölçümü | Kapalı |\n\nVoltCAD bugün **analitik ve pazarlama amaçlı hiçbir kayıt tutmaz ve üçüncü taraf çerezi kullanmaz.** Bu kategoriler ileride eklenebilecek özellikler için vardır ve izniniz olmadan çalışmaz.\n\n## Zorunlu kayıtlar {#zorunlu}\n\nZorunlu kayıtlar, açıkça istediğiniz hizmetin sunulması için gereklidir (KVKK md. 5/2-c) ve yalnız cihazınızda tutulur; sunucuya gönderilmez. Tarayıcı ayarlarından silebilirsiniz; bu durumda dil ve ayar tercihleriniz sıfırlanır.\n\n## Tercihin süresi {#sure}\n\nSeçiminiz bu politikanın sürümüyle birlikte kaydedilir. Politika esaslı olarak değişirse tercihiniz yeniden sorulur.\n\n---\n\nSürüm geçmişi: 0.1.0 — ilk teknik şablon (avukat onayı bekliyor).\n",
  "hash": "e171898aa271fa5c8cb9b9f5064bcae8f262eb979fe15a31bc1605bb5b0361dc",
  "missing": []
 },
 {
  "id": "kunye",
  "lang": "tr",
  "title": "Künye",
  "version": "0.1.0",
  "status": "taslak",
  "kind": "info",
  "requires": [],
  "effective": "[avukat onayından sonra belirlenecek]",
  "order": 70,
  "body": "> **TASLAK — avukat onayı gerekli.** Bu metin teknik bir şablondur, hukuki görüş değildir. Yürürlüğe girmeden önce avukat tarafından gözden geçirilmeli ve şirket bilgileri doldurulmalıdır.\n\n# Künye {#kunye}\n\n6563 sayılı Elektronik Ticaretin Düzenlenmesi Hakkında Kanun md. 3 ve Elektronik Ticarette Hizmet Sağlayıcı ve Aracı Hizmet Sağlayıcılar Hakkında Yönetmelik uyarınca hizmet sağlayıcı bilgileri:\n\n| Alan | Bilgi |\n|---|---|\n| Unvan | [DOLDURULACAK: sirket.unvan] |\n| Marka | VoltCAD |\n| MERSİS no | [DOLDURULACAK: sirket.mersis] |\n| Ticaret sicil no | [DOLDURULACAK: sirket.ticaretSicilNo] |\n| Vergi dairesi / no | [DOLDURULACAK: sirket.vergiDairesi] / [DOLDURULACAK: sirket.vergiNo] |\n| Adres | [DOLDURULACAK: sirket.adres] |\n| Telefon | [DOLDURULACAK: sirket.telefon] |\n| E-posta | [DOLDURULACAK: sirket.eposta] |\n| KEP adresi | [DOLDURULACAK: sirket.kep] |\n| ETBİS kayıt no | [DOLDURULACAK: sirket.etbis] |\n| Meslek odası | [DOLDURULACAK: sirket.meslekOdasi] |\n| Web | [DOLDURULACAK: sirket.web] |\n| Kaynak kodu (GPL-3.0-or-later) | https://github.com/emrullahgu/VoltCad |\n\n---\n\nSürüm geçmişi: 0.1.0 — ilk teknik şablon (avukat onayı bekliyor).\n",
  "hash": "4c542388f254c8a0d4dc0976e2287ec50fc3ff966ab4bd391e0b42224dc301c7",
  "missing": [
   "sirket.adres",
   "sirket.eposta",
   "sirket.etbis",
   "sirket.kep",
   "sirket.mersis",
   "sirket.meslekOdasi",
   "sirket.telefon",
   "sirket.ticaretSicilNo",
   "sirket.unvan",
   "sirket.vergiDairesi",
   "sirket.vergiNo",
   "sirket.web"
  ]
 },
 {
  "id": "kvkk-aydinlatma",
  "lang": "tr",
  "title": "KVKK Aydınlatma Metni",
  "version": "0.2.0",
  "status": "taslak",
  "kind": "notice",
  "requires": [
   "signup",
   "checkout"
  ],
  "effective": "[avukat onayından sonra belirlenecek]",
  "order": 40,
  "body": "> **TASLAK — avukat onayı gerekli.** Bu metin teknik bir şablondur, hukuki görüş değildir. Yürürlüğe girmeden önce avukat tarafından gözden geçirilmeli ve şirket bilgileri doldurulmalıdır.\n\n# Kişisel Verilerin İşlenmesine İlişkin Aydınlatma Metni {#kvkk-aydinlatma}\n\n6698 sayılı Kişisel Verilerin Korunması Kanunu (\"KVKK\") md. 10 uyarınca, veri sorumlusu sıfatıyla [DOLDURULACAK: sirket.unvan] sizi bilgilendirir. Bu metin bilgilendirme amaçlıdır; onay gerektirmez. Açık rıza gerektiren işlemler [Açık Rıza Metni](legal:acik-riza)'nde ayrı ayrı sorulur.\n\n## 1. Veri sorumlusu {#veri-sorumlusu}\n\n[DOLDURULACAK: sirket.unvan] · [DOLDURULACAK: sirket.adres] · MERSİS [DOLDURULACAK: sirket.mersis] · [DOLDURULACAK: sirket.eposta]\n\n## 2. Uygulamanın kendisi {#uygulama}\n\nVoltCAD masaüstü ve web uygulaması çizimlerinizi ve proje verilerinizi **cihazınızda** işler. Telemetri ve hata raporu gönderilmez. Bir özellik veri göndermek isterse önce izniniz sorulur, her gönderimden önce önizleme gösterilir ve gönderim cihazınızdaki denetim kaydına yazılır (GIZLILIK komutu). Çizim kilit dosyası (.vclock) kullanıcı ve bilgisayar adınızı içerir; dosyayı paylaşırsanız bu bilgi de paylaşılır.\n\n## 3. Hangi verileri, hangi amaçla, hangi hukuki sebeple işliyoruz {#veriler}\n\n| Veri | Amaç | Hukuki sebep (KVKK md. 5) |\n|---|---|---|\n| Ad, e-posta, parola özeti | Hesap açma ve oturum | Sözleşmenin kurulması ve ifası (5/2-c) |\n| Fatura bilgileri, sipariş geçmişi | Faturalama, vergi yükümlülükleri | Kanuni yükümlülük (5/2-ç), sözleşme (5/2-c) |\n| T.C. kimlik no, telefon (yalnız iyzico (İyzi Ödeme ve Elektronik Para Hizmetleri A.Ş.) ile ödemede) | Ödeme kuruluşunun zorunlu müşteri bilgisi, e-Arşiv belgesi | Sözleşmenin ifası (5/2-c), kanuni yükümlülük (5/2-ç) |\n| Cihaz özeti (etkinleştirme) | Yetki belirteci, koltuk sınırı | Sözleşmenin ifası (5/2-c) |\n| Destek yazışmaları | Destek hizmeti | Sözleşmenin ifası (5/2-c) |\n| Bulut depoya yüklediğiniz dosyalar (cihazınızda şifrelenir; içeriği ve adını göremeyiz) | Depolama ve paylaşım | Sözleşmenin ifası (5/2-c) |\n| Bulut deponun gördüğü bilgiler: hesap ve ekip kimliği, klasör üyelikleri, dosya boyutu, kayıt zamanı | Kota, erişim yetkisi, sürümleme | Sözleşmenin ifası (5/2-c) |\n| Yasal metin kabul kayıtları (sürüm, içerik özeti, zaman; siparişte sipariş no ve sözleşmedeki bilgiler) | İspat | Hakkın tesisi ve korunması (5/2-e) |\n| Güvenlik kaydı (işlem türü, zaman, kısaltılmış IP adresi) | Hesap güvenliği, kötüye kullanımın önlenmesi | Meşru menfaat (5/2-f) |\n| Deneme işareti: silinen hesabın e-posta adresinin anahtarlı özeti ve denemenin uzatılıp uzatılmadığı | Denemenin hesap silinip yeniden açılarak tekrarlanmasını önlemek | Meşru menfaat (5/2-f) |\n| Ticari ileti tercihi | Kampanya duyurusu | Açık rıza (5/1) |\n\nKart bilgileriniz ödeme kuruluşunun sayfasında girilir; bize ulaşmaz.\n\n## 4. Aktarım {#aktarim}\n\nVerileriniz; ödeme kuruluşlarına (iyzico (İyzi Ödeme ve Elektronik Para Hizmetleri A.Ş.), Paddle.com Market Ltd), e-Arşiv / e-Fatura entegratörüne, barındırma ve e-posta hizmet sağlayıcılarına ve kanunen yetkili kurumlara, yalnız yukarıdaki amaçlarla aktarılır. Sunucuları yurt dışında bulunan sağlayıcılara aktarım KVKK md. 9 kapsamındadır (7499 sayılı Kanun değişikliği): uygun güvenceler (standart sözleşme) ya da açık rızanız ile yapılır. [AVUKAT: sağlayıcı listesi, ülkeler ve Kurul bildirimi.]\n\n## 5. Toplama yöntemi {#yontem}\n\nVeriler; uygulama, web sitesi ve ödeme sayfası üzerinden elektronik ortamda, sizin girdiğiniz bilgilerden toplanır.\n\n## 6. Saklama {#saklama}\n\nFatura ve muhasebe kayıtları vergi mevzuatı gereği 10 yıl, hesap verileri hesabınız açık kaldıkça ve kapandıktan sonra [AVUKAT: süre] saklanır; süre dolunca saklama ve imha politikası uyarınca silinir, yok edilir ya da anonimleştirilir.\n\n**Hesabınızı sildiğinizde:** hesap kaydı, cihazlar, oturumlar ve bulut depodaki kişisel projeleriniz (paylaşım bağlantılarıyla) silinir. Bulut depo o an çalışmıyorsa silme isteği ulaşana kadar yinelenir. Ekip klasörlerindeki projeler ekibindir; kayıtlardaki kimliğiniz takma ada çevrilir. Süren aboneliğinizin yenilenmesi durdurulur. Güvenlik kaydındaki kimliğiniz takma adla değiştirilir. Şunlar silinmez:\n\n- fatura, ödeme ve sipariş onay kayıtları: yukarıdaki yasal süre boyunca,\n- denemeyi kullandıysanız deneme işareti: silmeden sonra **1 yıl**, sonra kendiliğinden silinir. İşaretten e-posta adresiniz geri elde edilemez.\n\n## 7. Haklarınız (KVKK md. 11) {#haklar}\n\nVerilerinizin işlenip işlenmediğini öğrenme, bilgi isteme, amacına uygun kullanılıp kullanılmadığını öğrenme, aktarıldığı üçüncü kişileri bilme, düzeltilmesini ve silinmesini isteme, bu işlemlerin aktarılan kişilere bildirilmesini isteme, otomatik analiz sonucuna itiraz etme ve zararın giderilmesini talep etme haklarına sahipsiniz. Başvurularınızı [DOLDURULACAK: hizmet.kvkkBasvuruEposta] adresine ya da [DOLDURULACAK: sirket.kep] KEP adresine iletebilirsiniz. Başvurular en geç 30 gün içinde ücretsiz yanıtlanır.\n\n---\n\nSürüm geçmişi: 0.2.0 — deneme işareti (1 yıl), bulut depo üst verisi, kabul kaydı kapsamı ve hesap silme sonrası eklendi (avukat onayı bekliyor). 0.1.0 — ilk teknik şablon (avukat onayı bekliyor).\n",
  "hash": "2eb18b94b3d984033a951e9bdb9f8f928321116b4f3531f84edd8517f76f8449",
  "missing": [
   "hizmet.kvkkBasvuruEposta",
   "sirket.adres",
   "sirket.eposta",
   "sirket.kep",
   "sirket.mersis",
   "sirket.unvan"
  ]
 },
 {
  "id": "mesafeli-satis",
  "lang": "tr",
  "title": "Mesafeli Satış Sözleşmesi",
  "version": "0.1.0",
  "status": "taslak",
  "kind": "contract",
  "requires": [
   "checkout"
  ],
  "effective": "[avukat onayından sonra belirlenecek]",
  "order": 20,
  "body": "> **TASLAK — avukat onayı gerekli.** Bu metin teknik bir şablondur, hukuki görüş değildir. Yürürlüğe girmeden önce avukat tarafından gözden geçirilmeli ve şirket bilgileri doldurulmalıdır.\n\n# Mesafeli Satış Sözleşmesi {#mesafeli-satis}\n\n## Madde 1 — Taraflar {#taraflar}\n\n**Satıcı:** [DOLDURULACAK: sirket.unvan], [DOLDURULACAK: sirket.adres], MERSİS [DOLDURULACAK: sirket.mersis], vergi dairesi ve no [DOLDURULACAK: sirket.vergiDairesi] / [DOLDURULACAK: sirket.vergiNo], e-posta [DOLDURULACAK: sirket.eposta], telefon [DOLDURULACAK: sirket.telefon].\n\n**Alıcı:** {{siparis.alici.ad}}, e-posta {{siparis.alici.eposta}}, adres {{siparis.alici.adres}}.\n\n## Madde 2 — Konu {#konu}\n\nBu sözleşmenin konusu, alıcının {{siparis.tarih}} tarihinde {{siparis.no}} numaralı siparişle elektronik ortamda satın aldığı {{siparis.urun}} ({{siparis.kademe}}, {{siparis.donem}}) hizmetinin sunulması ile tarafların 6502 sayılı Kanun ve Mesafeli Sözleşmeler Yönetmeliği kapsamındaki hak ve yükümlülükleridir.\n\n## Madde 3 — Hizmet, bedel ve ödeme {#bedel}\n\n| Alan | Bilgi |\n|---|---|\n| Hizmet | {{siparis.urun}} — {{siparis.kademe}} |\n| Dönem | {{siparis.donem}} |\n| Toplam bedel (KDV dahil) | {{siparis.toplam}} {{siparis.para}} |\n| Ödeme yöntemi | {{siparis.odeme}} |\n\nBedel, ödeme kuruluşu aracılığıyla tahsil edilir. Fatura (e-Arşiv / e-Fatura) alıcının e-posta adresine gönderilir.\n\n## Madde 4 — Lisans ve hizmetin niteliği {#lisans}\n\nVoltCAD yazılımı GNU GPL sürüm 3 (veya sonrası) ile lisanslıdır. Bu sözleşme yazılımın kopyalanmasını, değiştirilmesini ya da dağıtılmasını sınırlamaz; GPL'in tanıdığı haklar saklıdır. Bedel; imzalı resmî yapılar, güncelleme kanalı, destek, bulut depolama, veri paketleri ve sunucu tarafı özelliklerin karşılığıdır. \"VoltCAD\" adı ve logosu satıcının markasıdır; marka kullanımı ayrı politikaya tabidir.\n\n## Madde 5 — İfa {#ifa}\n\nHizmet, ödemenin onaylanmasıyla hesaba tanımlanır ve elektronik ortamda anında ifa edilir.\n\n## Madde 6 — Cayma hakkı {#cayma}\n\nAlıcı, ödeme ekranında ayrıca ve açıkça onaylayarak, anında ifa edilen bu dijital hizmette Mesafeli Sözleşmeler Yönetmeliği md. 15 uyarınca cayma hakkının kullanılamayacağını kabul eder. [AVUKAT: tüzel kişi alıcıda (B2B) tüketici mevzuatının uygulanıp uygulanmayacağı ve kısmi iade politikası.]\n\n## Madde 7 — Abonelik ve fesih {#fesih}\n\nAbonelik koşulları [Abonelik ve Hizmet Koşulları](legal:abonelik-kosullari) metninde düzenlenir ve bu sözleşmenin ekidir. Alıcı aboneliği her an, cezasız sonlandırabilir.\n\n## Madde 8 — Kişisel veriler {#kisisel-veri}\n\nSatıcı, alıcının kişisel verilerini [KVKK Aydınlatma Metni](legal:kvkk-aydinlatma) uyarınca işler.\n\n## Madde 9 — Uyuşmazlık {#uyusmazlik}\n\nUyuşmazlıklarda parasal sınırlar içinde alıcının yerleşim yerindeki ya da işlemin yapıldığı yerdeki tüketici hakem heyetleri, sınır üzerinde tüketici mahkemeleri yetkilidir.\n\n## Madde 10 — Yürürlük {#yururluk}\n\nAlıcı, bu sözleşmeyi ve [Ön Bilgilendirme Formu](legal:on-bilgilendirme)'nu okuyup elektronik ortamda onayladığında sözleşme kurulmuş olur. Sözleşmenin bir kopyası alıcıya kalıcı veri saklayıcısıyla (e-posta, PDF) iletilir ve satıcı tarafından 10 yıl saklanır.\n\n---\n\nSürüm geçmişi: 0.1.0 — ilk teknik şablon (avukat onayı bekliyor).\n",
  "hash": "589eaf5caeb0ab037b327466dfbf088224367fe3f783e56c8abb29513c58f766",
  "missing": [
   "sirket.adres",
   "sirket.eposta",
   "sirket.mersis",
   "sirket.telefon",
   "sirket.unvan",
   "sirket.vergiDairesi",
   "sirket.vergiNo"
  ]
 },
 {
  "id": "on-bilgilendirme",
  "lang": "tr",
  "title": "Ön Bilgilendirme Formu",
  "version": "0.1.0",
  "status": "taslak",
  "kind": "contract",
  "requires": [
   "checkout"
  ],
  "effective": "[avukat onayından sonra belirlenecek]",
  "order": 10,
  "body": "> **TASLAK — avukat onayı gerekli.** Bu metin teknik bir şablondur, hukuki görüş değildir. Yürürlüğe girmeden önce avukat tarafından gözden geçirilmeli ve şirket bilgileri doldurulmalıdır.\n\n# Ön Bilgilendirme Formu {#on-bilgilendirme}\n\nBu form, 6502 sayılı Tüketicinin Korunması Hakkında Kanun ve Mesafeli Sözleşmeler Yönetmeliği (RG 27.11.2014, 29188) md. 5 uyarınca, sözleşme kurulmadan önce size verilir. Ödeme ekranında ayrıca onaylanır ve bir kopyası e-posta ile kalıcı veri saklayıcısında iletilir.\n\n## 1. Satıcı {#satici}\n\n| Alan | Bilgi |\n|---|---|\n| Unvan | [DOLDURULACAK: sirket.unvan] |\n| MERSİS no | [DOLDURULACAK: sirket.mersis] |\n| Adres | [DOLDURULACAK: sirket.adres] |\n| Telefon | [DOLDURULACAK: sirket.telefon] |\n| E-posta | [DOLDURULACAK: sirket.eposta] |\n| KEP adresi | [DOLDURULACAK: sirket.kep] |\n\n## 2. Hizmetin temel nitelikleri {#hizmet}\n\n| Alan | Bilgi |\n|---|---|\n| Hizmet | {{siparis.urun}} |\n| Kademe | {{siparis.kademe}} |\n| Dönem | {{siparis.donem}} |\n| Sipariş no | {{siparis.no}} |\n\nHizmet; imzalı resmî VoltCAD yapılarına erişim, otomatik güncelleme, destek, bulut depolama ve sunucu tarafı özelliklerden oluşur. VoltCAD yazılımının kaynak kodu GNU GPL sürüm 3 (veya sonrası) ile lisanslıdır; ücret yazılımı kullanma hakkının değil, bu hizmetlerin karşılığıdır. GPL'in size tanıdığı haklar abonelik bitse de sürer.\n\n## 3. Fiyat ve ödeme {#fiyat}\n\n| Alan | Bilgi |\n|---|---|\n| Tutar (KDV hariç) | {{siparis.tutar}} {{siparis.para}} |\n| KDV | {{siparis.kdv}} {{siparis.para}} |\n| Toplam (KDV dahil) | {{siparis.toplam}} {{siparis.para}} |\n| Ödeme yöntemi | {{siparis.odeme}} |\n\nÖdeme lisanslı ödeme kuruluşunun barındırdığı sayfada yapılır; kart bilgileriniz satıcının sunucularına ulaşmaz. Türkiye'deki ödemeler iyzico (İyzi Ödeme ve Elektronik Para Hizmetleri A.Ş.), yurt dışı ödemeler Paddle.com Market Ltd aracılığıyla alınır.\n\n## 4. İfa ve teslim {#ifa}\n\nHizmet, ödeme onaylandıktan hemen sonra hesabınıza tanımlanarak elektronik ortamda ifa edilir. Fiziksel teslimat yoktur.\n\n## 5. Cayma hakkı {#cayma}\n\nMesafeli Sözleşmeler Yönetmeliği md. 15 uyarınca, elektronik ortamda anında ifa edilen hizmetlerde ve tüketiciye anında teslim edilen gayrimaddi mallarda cayma hakkı kullanılamaz. Bu istisna, ödeme ekranında ayrıca ve açıkça onayınız alınarak uygulanır. Onay vermezseniz satın alma tamamlanmaz. [AVUKAT: 2022 değişikliği sonrası güncel metin ve kısmi iade politikası teyit edilmeli.]\n\n## 6. Abonelik süresi ve fesih {#fesih}\n\nAbonelik koşulları [Abonelik ve Hizmet Koşulları](legal:abonelik-kosullari) metnindedir. Aboneliğinizi hesap sayfasındaki \"Aboneliği iptal et\" düğmesiyle her an, cezasız ve kuruluş yolundan zor olmayan biçimde sonlandırabilirsiniz.\n\n## 7. Şikâyet ve başvuru {#sikayet}\n\nŞikâyetlerinizi [DOLDURULACAK: sirket.eposta] adresine iletebilirsiniz. Uyuşmazlıklarda, Ticaret Bakanlığınca her yıl ilan edilen parasal sınırlar içinde tüketici hakem heyetlerine, sınırın üzerinde tüketici mahkemelerine başvurabilirsiniz.\n\n## 8. Kişisel veriler {#kisisel-veri}\n\nKişisel verileriniz [KVKK Aydınlatma Metni](legal:kvkk-aydinlatma) uyarınca işlenir.\n\n---\n\nSürüm geçmişi: 0.1.0 — ilk teknik şablon (avukat onayı bekliyor).\n",
  "hash": "43d7f15ce922c2a5bf342ff527f9f3492c77b4c5c758b5e1bc4557a1d4aa10b3",
  "missing": [
   "sirket.adres",
   "sirket.eposta",
   "sirket.kep",
   "sirket.mersis",
   "sirket.telefon",
   "sirket.unvan"
  ]
 },
 {
  "id": "abonelik-kosullari",
  "lang": "en",
  "title": "Subscription and Service Terms",
  "version": "0.1.0",
  "status": "taslak",
  "kind": "contract",
  "requires": [
   "signup",
   "checkout"
  ],
  "effective": "[to be set after lawyer approval]",
  "order": 30,
  "body": "> **DRAFT (TASLAK) — lawyer approval required.** This is a technical template, not legal advice. Translation for information only; the Turkish text governs.\n\n# Subscription and Service Terms {#abonelik-kosullari}\n\nThese terms govern the account, subscription and server services provided by [DOLDURULACAK: sirket.unvan] (\"VoltCAD\").\n\n## 1. Software versus service {#gpl}\n\nThe VoltCAD software is licensed under the GNU General Public License version 3 (or later); its source code is at https://github.com/emrullahgu/VoltCad. These terms govern the service, not the software. No clause may be read as restricting the rights to copy, modify, reverse engineer and distribute that the GPL grants. When the subscription ends, your copy of the software stays with you together with your GPL rights.\n\n## 2. Tiers {#kademeler}\n\n| Tier | Scope |\n|---|---|\n| Free web viewer | Open, layers, measure, layouts, print; no saving or editing |\n| Trial | Pro scope, 30 days, no card, can be extended once by 14 days |\n| Standard | 2D drafting, DXF/DWG save, PDF, LISP/SCR, signed build, updates, e-mail support, limited cloud storage |\n| Pro / Electrical | Standard plus electrical calculation and report modules, template packs, catalogue and price data feed, AI quota, priority support |\n| Team | Pro per seat, central seat management, consolidated billing |\n| Education | Pro, 1 year, \"Education version\" watermark on output |\n\nCurrent prices are shown including VAT on the purchase page.\n\n## 3. Term and renewal {#sure}\n\n- The **monthly plan** has no fixed term and is billed every month.\n- The **annual plan** runs for one year. Under art. 13 of the Turkish Subscription Contracts Regulation a fixed-term subscription does not renew automatically: you are notified before the renewal date and renewal happens only with your explicit confirmation. [LAWYER: confirm the annual plan design.]\n\n## 4. Termination {#fesih}\n\nYou can end your subscription at any time, without giving a reason and without penalty, with the \"Cancel subscription\" button on the account page (art. 22). Cancelling is not harder than subscribing (art. 23). Cancellation is processed within 7 days at the latest (art. 24). Partial refund policy: [LAWYER / ACCOUNTANT: pro-rata refund rule for the unused period].\n\n## 5. Account and security {#hesap}\n\nYou are responsible for the security of your account. Turning on two-step verification is recommended. The entitlement token is for your own devices only.\n\n## 6. Acceptable use {#kullanim}\n\nYou may not use the server services to host unlawful content, infringe the rights of others or disrupt the service. This clause covers only the server service; on your own computer you may use the software as you wish under the GPL.\n\n## 7. Your data {#veriler}\n\nYour drawings stay on your device. Files you upload to cloud storage are uploaded only at your request, remain yours, and are deleted within [LAWYER: period] after you close your account. Details: [Privacy Notice (KVKK)](legal:kvkk-aydinlatma).\n\n## 8. Service level and liability {#sorumluluk}\n\nThe service is provided \"as is\". Under GPL sections 15–16 there is no warranty for the software. Liability cap for server outages: [LAWYER]. Statutory consumer rights are reserved.\n\n## 9. Trademark {#marka}\n\nThe \"VoltCAD\" name and logo are trademarks of [DOLDURULACAK: sirket.unvan]. Modified versions may not use this name and logo and must be marked as modified (GPL section 7(c), 7(e)).\n\n## 10. Changes {#degisiklik}\n\nIf these terms change, you are notified in the application and by e-mail before the change takes effect. For material changes you are asked to accept the new version; if you do not, you can end your subscription without penalty.\n\n## 11. Contact {#iletisim}\n\nSupport: [DOLDURULACAK: hizmet.destekEposta] · Company details: [Imprint](legal:kunye).\n\n---\n\nVersion history: 0.1.0 — first technical template (awaiting lawyer approval).\n",
  "hash": "e1a69c7403c87dcd49deb8710dc555f2dcf404380809e5673f039655e03217ba",
  "missing": [
   "hizmet.destekEposta",
   "sirket.unvan"
  ]
 },
 {
  "id": "acik-riza",
  "lang": "en",
  "title": "Explicit Consent Text",
  "version": "0.1.0",
  "status": "taslak",
  "kind": "consent",
  "requires": [],
  "effective": "[to be set after lawyer approval]",
  "order": 50,
  "body": "> **DRAFT (TASLAK) — lawyer approval required.** This is a technical template, not legal advice. Translation for information only; the Turkish text governs.\n\n# Explicit Consent Text {#acik-riza}\n\nEach item below is a separate permission. None of them is a condition of the service; refusing does not affect your subscription. All permissions are off by default and can be withdrawn at any time with the LEGAL command in the application or on the account page. Withdrawal applies from the moment of withdrawal.\n\nHow your data is processed is explained in the [Privacy Notice (KVKK)](legal:kvkk-aydinlatma).\n\n## Transfer abroad {#yurtdisi-aktarim}\n\nI give explicit consent under KVKK art. 9 to the transfer of my account, billing and cloud storage data to service providers (hosting, e-mail, payment) with servers outside Turkey where no appropriate safeguard exists. [LAWYER: after the 2024 amendment of art. 9, explicit consent may only be used for incidental transfers; provider and country list.]\n\n## Commercial electronic messages {#ticari-ileti}\n\nI agree to receive VoltCAD product, campaign and event announcements by e-mail under Law No. 6563 and the Regulation on Commercial Communication and Commercial Electronic Messages. This approval is registered in the Message Management System (İYS); you can refuse through the link in each message or through İYS. Subscription, billing and security notices are sent regardless of this approval.\n\n---\n\nVersion history: 0.1.0 — first technical template (awaiting lawyer approval).\n",
  "hash": "c0d2195cd7e774fa6441137f3a02a580f973bf93f6ded134a99f3eb0b3a1a0d7",
  "missing": []
 },
 {
  "id": "cerez-politikasi",
  "lang": "en",
  "title": "Cookie Policy",
  "version": "0.1.0",
  "status": "taslak",
  "kind": "policy",
  "requires": [],
  "effective": "[to be set after lawyer approval]",
  "order": 60,
  "body": "> **DRAFT (TASLAK) — lawyer approval required.** This is a technical template, not legal advice. Translation for information only; the Turkish text governs.\n\n# Cookie Policy {#cerez-politikasi}\n\nThis policy explains the records (cookies, local storage, cache) that the VoltCAD web application, the web viewer and the desktop application keep in the browser or on the device. You can change your preferences at any time with the COOKIES command in the application or the \"Cookie preferences…\" item in the Tools menu.\n\n## Categories {#kategoriler}\n\n| Category | Purpose | Default |\n|---|---|---|\n| Necessary | Language and settings preferences, offline cache (service worker), privacy and legal acceptance records | On (cannot be turned off) |\n| Preferences | Optional records that personalise the interface | Off |\n| Analytics | Usage statistics | Off |\n| Marketing | Advertising and campaign measurement | Off |\n\nToday VoltCAD **keeps no analytics or marketing records and uses no third-party cookies.** These categories exist for features that may be added later and do not work without your permission.\n\n## Necessary records {#zorunlu}\n\nNecessary records are required to provide the service you explicitly asked for (KVKK art. 5/2-c) and are kept only on your device; they are not sent to a server. You can delete them in the browser settings; your language and settings preferences are then reset.\n\n## Duration of your choice {#sure}\n\nYour choice is stored together with the version of this policy. If the policy changes materially, you are asked again.\n\n---\n\nVersion history: 0.1.0 — first technical template (awaiting lawyer approval).\n",
  "hash": "1fd22feb593d504e5cf7809f9f93b76dc9f85fd7f78a30d8ba4473aadb57ec49",
  "missing": []
 },
 {
  "id": "kunye",
  "lang": "en",
  "title": "Imprint",
  "version": "0.1.0",
  "status": "taslak",
  "kind": "info",
  "requires": [],
  "effective": "[to be set after lawyer approval]",
  "order": 70,
  "body": "> **DRAFT (TASLAK) — lawyer approval required.** This is a technical template, not legal advice. Translation for information only; the Turkish text governs.\n\n# Imprint {#kunye}\n\nService provider information under art. 3 of the Turkish E-Commerce Law No. 6563 and the related regulation:\n\n| Field | Value |\n|---|---|\n| Company | [DOLDURULACAK: sirket.unvan] |\n| Brand | VoltCAD |\n| MERSIS no | [DOLDURULACAK: sirket.mersis] |\n| Trade registry no | [DOLDURULACAK: sirket.ticaretSicilNo] |\n| Tax office / no | [DOLDURULACAK: sirket.vergiDairesi] / [DOLDURULACAK: sirket.vergiNo] |\n| Address | [DOLDURULACAK: sirket.adres] |\n| Phone | [DOLDURULACAK: sirket.telefon] |\n| E-mail | [DOLDURULACAK: sirket.eposta] |\n| Registered e-mail (KEP) | [DOLDURULACAK: sirket.kep] |\n| ETBİS registration no | [DOLDURULACAK: sirket.etbis] |\n| Professional chamber | [DOLDURULACAK: sirket.meslekOdasi] |\n| Web | [DOLDURULACAK: sirket.web] |\n| Source code (GPL-3.0-or-later) | https://github.com/emrullahgu/VoltCad |\n\n---\n\nVersion history: 0.1.0 — first technical template (awaiting lawyer approval).\n",
  "hash": "f655478943334aca4c17662f15afe2eae1d5c16bf49326edfd42d3b341bac50b",
  "missing": [
   "sirket.adres",
   "sirket.eposta",
   "sirket.etbis",
   "sirket.kep",
   "sirket.mersis",
   "sirket.meslekOdasi",
   "sirket.telefon",
   "sirket.ticaretSicilNo",
   "sirket.unvan",
   "sirket.vergiDairesi",
   "sirket.vergiNo",
   "sirket.web"
  ]
 },
 {
  "id": "kvkk-aydinlatma",
  "lang": "en",
  "title": "Privacy Notice (KVKK)",
  "version": "0.2.0",
  "status": "taslak",
  "kind": "notice",
  "requires": [
   "signup",
   "checkout"
  ],
  "effective": "[to be set after lawyer approval]",
  "order": 40,
  "body": "> **DRAFT (TASLAK) — lawyer approval required.** This is a technical template, not legal advice. Translation for information only; the Turkish text governs.\n\n# Privacy Notice on the Processing of Personal Data {#kvkk-aydinlatma}\n\nUnder art. 10 of the Turkish Personal Data Protection Law No. 6698 (\"KVKK\"), [DOLDURULACAK: sirket.unvan] informs you as data controller. This notice is for information; it does not require consent. Processing that requires explicit consent is asked separately, item by item, in the [Explicit Consent Text](legal:acik-riza).\n\n## 1. Data controller {#veri-sorumlusu}\n\n[DOLDURULACAK: sirket.unvan] · [DOLDURULACAK: sirket.adres] · MERSIS [DOLDURULACAK: sirket.mersis] · [DOLDURULACAK: sirket.eposta]\n\n## 2. The application itself {#uygulama}\n\nThe VoltCAD desktop and web application processes your drawings and project data **on your device**. No telemetry or crash reports are sent. If a feature wants to send data, your permission is asked first, a preview is shown before every transfer and the transfer is written to the audit log on your device (PRIVACY command). The drawing lock file (.vclock) contains your user and computer name; if you share the file, this information is shared too.\n\n## 3. What we process, why, and on which legal basis {#veriler}\n\n| Data | Purpose | Legal basis (KVKK art. 5) |\n|---|---|---|\n| Name, e-mail, password hash | Account and sign-in | Conclusion and performance of a contract (5/2-c) |\n| Billing details, order history | Invoicing, tax obligations | Legal obligation (5/2-ç), contract (5/2-c) |\n| Turkish identity number, phone (only when paying with iyzico (İyzi Ödeme ve Elektronik Para Hizmetleri A.Ş.)) | Customer details required by the payment institution, e-Archive document | Performance of a contract (5/2-c), legal obligation (5/2-ç) |\n| Device fingerprint (activation) | Entitlement token, seat limit | Performance of a contract (5/2-c) |\n| Support correspondence | Support service | Performance of a contract (5/2-c) |\n| Files you upload to cloud storage (encrypted on your device; we cannot see their content or name) | Storage and sharing | Performance of a contract (5/2-c) |\n| What cloud storage sees: account and team id, folder memberships, file size, save time | Quota, access rights, versioning | Performance of a contract (5/2-c) |\n| Legal text acceptance records (version, content digest, time; for orders the order number and the details in the contract) | Evidence | Establishing and protecting a right (5/2-e) |\n| Security log (type of action, time, shortened IP address) | Account security, preventing abuse | Legitimate interest (5/2-f) |\n| Trial mark: keyed digest of the e-mail address of a deleted account and whether the trial was extended | Preventing the trial from being repeated by deleting and reopening the account | Legitimate interest (5/2-f) |\n| Commercial message preference | Campaign announcements | Explicit consent (5/1) |\n\nYour card details are entered on the payment institution's page and never reach us.\n\n## 4. Transfers {#aktarim}\n\nYour data is transferred, only for the purposes above, to payment institutions (iyzico (İyzi Ödeme ve Elektronik Para Hizmetleri A.Ş.), Paddle.com Market Ltd), the e-Archive / e-Invoice integrator, hosting and e-mail providers and authorities entitled by law. Transfers to providers with servers abroad fall under KVKK art. 9 (as amended by Law No. 7499) and are made with appropriate safeguards (standard contract) or your explicit consent. [LAWYER: provider list, countries and Board notification.]\n\n## 5. Method of collection {#yontem}\n\nData is collected electronically through the application, the website and the payment page, from the information you enter.\n\n## 6. Retention {#saklama}\n\nInvoices and accounting records are kept for 10 years under tax law; account data is kept while your account is open and for [LAWYER: period] after it is closed. When the period ends, data is erased, destroyed or anonymised under the retention and destruction policy.\n\n**When you delete your account:** the account record, devices, sessions and your personal projects in cloud storage (with their share links) are erased. If cloud storage is not running at that moment, the erasure request is repeated until it arrives. Projects in team folders belong to the team; your identity in those records is replaced with an alias. Renewal of a running subscription is stopped. Your identity in the security log is replaced with an alias. The following are not erased:\n\n- invoice, payment and order acceptance records: for the statutory period above,\n- if you used the trial, the trial mark: for **1 year** after deletion, then erased automatically. Your e-mail address cannot be recovered from it.\n\n## 7. Your rights (KVKK art. 11) {#haklar}\n\nYou have the right to learn whether your data is processed, request information, learn whether it is used for its purpose, know the third parties it is transferred to, request correction and erasure, request that these actions be notified to recipients, object to results of automated analysis and claim compensation. Send requests to [DOLDURULACAK: hizmet.kvkkBasvuruEposta] or to the registered e-mail address [DOLDURULACAK: sirket.kep]. Requests are answered free of charge within 30 days at the latest.\n\n---\n\nVersion history: 0.2.0 — trial mark (1 year), cloud storage metadata, scope of acceptance records and what happens after account deletion added (awaiting lawyer approval). 0.1.0 — first technical template (awaiting lawyer approval).\n",
  "hash": "242f73dd6541dddd881463d4a9271f33e0503588344843790c3de54da70d7305",
  "missing": [
   "hizmet.kvkkBasvuruEposta",
   "sirket.adres",
   "sirket.eposta",
   "sirket.kep",
   "sirket.mersis",
   "sirket.unvan"
  ]
 },
 {
  "id": "mesafeli-satis",
  "lang": "en",
  "title": "Distance Sales Contract",
  "version": "0.1.0",
  "status": "taslak",
  "kind": "contract",
  "requires": [
   "checkout"
  ],
  "effective": "[to be set after lawyer approval]",
  "order": 20,
  "body": "> **DRAFT (TASLAK) — lawyer approval required.** This is a technical template, not legal advice. Translation for information only; the Turkish text governs.\n\n# Distance Sales Contract {#mesafeli-satis}\n\n## Article 1 — Parties {#taraflar}\n\n**Seller:** [DOLDURULACAK: sirket.unvan], [DOLDURULACAK: sirket.adres], MERSIS [DOLDURULACAK: sirket.mersis], tax office and no [DOLDURULACAK: sirket.vergiDairesi] / [DOLDURULACAK: sirket.vergiNo], e-mail [DOLDURULACAK: sirket.eposta], phone [DOLDURULACAK: sirket.telefon].\n\n**Buyer:** {{siparis.alici.ad}}, e-mail {{siparis.alici.eposta}}, address {{siparis.alici.adres}}.\n\n## Article 2 — Subject {#konu}\n\nThis contract covers the provision of the {{siparis.urun}} service ({{siparis.kademe}}, {{siparis.donem}}) purchased electronically by the buyer on {{siparis.tarih}} with order no {{siparis.no}}, and the rights and obligations of the parties under Law No. 6502 and the Distance Contracts Regulation.\n\n## Article 3 — Service, price and payment {#bedel}\n\n| Field | Value |\n|---|---|\n| Service | {{siparis.urun}} — {{siparis.kademe}} |\n| Period | {{siparis.donem}} |\n| Total price (incl. VAT) | {{siparis.toplam}} {{siparis.para}} |\n| Payment method | {{siparis.odeme}} |\n\nThe price is collected through the payment institution. The invoice (e-Archive / e-Invoice) is sent to the buyer's e-mail address.\n\n## Article 4 — Licence and nature of the service {#lisans}\n\nThe VoltCAD software is licensed under the GNU GPL version 3 (or later). This contract does not restrict copying, modifying or distributing the software; the rights granted by the GPL are reserved. The price pays for signed official builds, the update channel, support, cloud storage, data packages and server-side features. The \"VoltCAD\" name and logo are the seller's trademarks; their use is subject to a separate policy.\n\n## Article 5 — Performance {#ifa}\n\nThe service is assigned to the account when the payment is confirmed and is performed electronically at once.\n\n## Article 6 — Right of withdrawal {#cayma}\n\nBy confirming separately and explicitly on the payment screen, the buyer accepts that the right of withdrawal cannot be used for this instantly performed digital service under art. 15 of the Distance Contracts Regulation. [LAWYER: whether consumer law applies to business buyers (B2B) and the partial refund policy.]\n\n## Article 7 — Subscription and termination {#fesih}\n\nThe [Subscription and Service Terms](legal:abonelik-kosullari) form an annex to this contract. The buyer can end the subscription at any time without penalty.\n\n## Article 8 — Personal data {#kisisel-veri}\n\nThe seller processes the buyer's personal data as described in the [Privacy Notice (KVKK)](legal:kvkk-aydinlatma).\n\n## Article 9 — Disputes {#uyusmazlik}\n\nConsumer arbitration committees (within the monetary limits) and consumer courts (above them) at the buyer's residence or the place of the transaction have jurisdiction.\n\n## Article 10 — Entry into force {#yururluk}\n\nThe contract is concluded when the buyer reads and confirms this contract and the [Pre-Contract Information Form](legal:on-bilgilendirme) electronically. A copy is sent to the buyer on a durable medium (e-mail, PDF) and kept by the seller for 10 years.\n\n---\n\nVersion history: 0.1.0 — first technical template (awaiting lawyer approval).\n",
  "hash": "6330f5abcdd85655cf15386d84c2843fdd722bf366f3d076da7dca141e097f0e",
  "missing": [
   "sirket.adres",
   "sirket.eposta",
   "sirket.mersis",
   "sirket.telefon",
   "sirket.unvan",
   "sirket.vergiDairesi",
   "sirket.vergiNo"
  ]
 },
 {
  "id": "on-bilgilendirme",
  "lang": "en",
  "title": "Pre-Contract Information Form",
  "version": "0.1.0",
  "status": "taslak",
  "kind": "contract",
  "requires": [
   "checkout"
  ],
  "effective": "[to be set after lawyer approval]",
  "order": 10,
  "body": "> **DRAFT (TASLAK) — lawyer approval required.** This is a technical template, not legal advice. Translation for information only; the Turkish text governs.\n\n# Pre-Contract Information Form {#on-bilgilendirme}\n\nThis form is provided before the contract is concluded under Turkish Consumer Protection Law No. 6502 and the Distance Contracts Regulation (Official Gazette 27.11.2014, No. 29188), art. 5. It is confirmed separately on the payment screen and a copy is sent by e-mail on a durable medium.\n\n## 1. Seller {#satici}\n\n| Field | Value |\n|---|---|\n| Company | [DOLDURULACAK: sirket.unvan] |\n| MERSIS no | [DOLDURULACAK: sirket.mersis] |\n| Address | [DOLDURULACAK: sirket.adres] |\n| Phone | [DOLDURULACAK: sirket.telefon] |\n| E-mail | [DOLDURULACAK: sirket.eposta] |\n| Registered e-mail (KEP) | [DOLDURULACAK: sirket.kep] |\n\n## 2. Main characteristics of the service {#hizmet}\n\n| Field | Value |\n|---|---|\n| Service | {{siparis.urun}} |\n| Tier | {{siparis.kademe}} |\n| Period | {{siparis.donem}} |\n| Order no | {{siparis.no}} |\n\nThe service consists of access to signed official VoltCAD builds, automatic updates, support, cloud storage and server-side features. The VoltCAD source code is licensed under the GNU GPL version 3 (or later); the fee pays for these services, not for the right to use the software. Your GPL rights continue after the subscription ends.\n\n## 3. Price and payment {#fiyat}\n\n| Field | Value |\n|---|---|\n| Amount (excl. VAT) | {{siparis.tutar}} {{siparis.para}} |\n| VAT | {{siparis.kdv}} {{siparis.para}} |\n| Total (incl. VAT) | {{siparis.toplam}} {{siparis.para}} |\n| Payment method | {{siparis.odeme}} |\n\nPayment is made on a page hosted by a licensed payment institution; your card details never reach the seller's servers. Payments in Turkey are collected through iyzico (İyzi Ödeme ve Elektronik Para Hizmetleri A.Ş.), international payments through Paddle.com Market Ltd.\n\n## 4. Performance {#ifa}\n\nThe service is assigned to your account and performed electronically immediately after the payment is confirmed. There is no physical delivery.\n\n## 5. Right of withdrawal {#cayma}\n\nUnder art. 15 of the Distance Contracts Regulation, the right of withdrawal does not apply to services performed instantly in electronic form. This exception applies only with your separate, explicit confirmation on the payment screen; without it the purchase is not completed. [LAWYER: confirm the current text after the 2022 amendment and the partial refund policy.]\n\n## 6. Term and termination {#fesih}\n\nSee the [Subscription and Service Terms](legal:abonelik-kosullari). You can end your subscription at any time, without penalty, with the \"Cancel subscription\" button on the account page.\n\n## 7. Complaints {#sikayet}\n\nSend complaints to [DOLDURULACAK: sirket.eposta]. Disputes go to the consumer arbitration committees within the monetary limits announced each year by the Ministry of Trade, and to consumer courts above them.\n\n## 8. Personal data {#kisisel-veri}\n\nYour personal data is processed as described in the [Privacy Notice (KVKK)](legal:kvkk-aydinlatma).\n\n---\n\nVersion history: 0.1.0 — first technical template (awaiting lawyer approval).\n",
  "hash": "54eacea7a501b2366eb4bc1cc79bfbf12f823d8720b9f119ec9544ed2789c58c",
  "missing": [
   "sirket.adres",
   "sirket.eposta",
   "sirket.kep",
   "sirket.mersis",
   "sirket.telefon",
   "sirket.unvan"
  ]
 }
];
