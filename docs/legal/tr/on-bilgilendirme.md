---
id: on-bilgilendirme
title: Ön Bilgilendirme Formu
version: 0.1.0
status: taslak
kind: contract
requires: checkout
effective: [avukat onayından sonra belirlenecek]
order: 10
---

> **TASLAK — avukat onayı gerekli.** Bu metin teknik bir şablondur, hukuki görüş değildir. Yürürlüğe girmeden önce avukat tarafından gözden geçirilmeli ve şirket bilgileri doldurulmalıdır.

# Ön Bilgilendirme Formu {#on-bilgilendirme}

Bu form, 6502 sayılı Tüketicinin Korunması Hakkında Kanun ve Mesafeli Sözleşmeler Yönetmeliği (RG 27.11.2014, 29188) md. 5 uyarınca, sözleşme kurulmadan önce size verilir. Ödeme ekranında ayrıca onaylanır ve bir kopyası e-posta ile kalıcı veri saklayıcısında iletilir.

## 1. Satıcı {#satici}

| Alan | Bilgi |
|---|---|
| Unvan | {{sirket.unvan}} |
| MERSİS no | {{sirket.mersis}} |
| Adres | {{sirket.adres}} |
| Telefon | {{sirket.telefon}} |
| E-posta | {{sirket.eposta}} |
| KEP adresi | {{sirket.kep}} |

## 2. Hizmetin temel nitelikleri {#hizmet}

| Alan | Bilgi |
|---|---|
| Hizmet | {{siparis.urun}} |
| Kademe | {{siparis.kademe}} |
| Dönem | {{siparis.donem}} |
| Sipariş no | {{siparis.no}} |

Hizmet; imzalı resmî VoltCAD yapılarına erişim, otomatik güncelleme, destek, bulut depolama ve sunucu tarafı özelliklerden oluşur. VoltCAD yazılımının kaynak kodu GNU GPL sürüm 3 (veya sonrası) ile lisanslıdır; ücret yazılımı kullanma hakkının değil, bu hizmetlerin karşılığıdır. GPL'in size tanıdığı haklar abonelik bitse de sürer.

## 3. Fiyat ve ödeme {#fiyat}

| Alan | Bilgi |
|---|---|
| Tutar (KDV hariç) | {{siparis.tutar}} {{siparis.para}} |
| KDV | {{siparis.kdv}} {{siparis.para}} |
| Toplam (KDV dahil) | {{siparis.toplam}} {{siparis.para}} |
| Ödeme yöntemi | {{siparis.odeme}} |

Ödeme lisanslı ödeme kuruluşunun barındırdığı sayfada yapılır; kart bilgileriniz satıcının sunucularına ulaşmaz. Türkiye'deki ödemeler {{hizmet.odemeTr}}, yurt dışı ödemeler {{hizmet.odemeYurtdisi}} aracılığıyla alınır.

## 4. İfa ve teslim {#ifa}

Hizmet, ödeme onaylandıktan hemen sonra hesabınıza tanımlanarak elektronik ortamda ifa edilir. Fiziksel teslimat yoktur.

## 5. Cayma hakkı {#cayma}

Mesafeli Sözleşmeler Yönetmeliği md. 15 uyarınca, elektronik ortamda anında ifa edilen hizmetlerde ve tüketiciye anında teslim edilen gayrimaddi mallarda cayma hakkı kullanılamaz. Bu istisna, ödeme ekranında ayrıca ve açıkça onayınız alınarak uygulanır. Onay vermezseniz satın alma tamamlanmaz. [AVUKAT: 2022 değişikliği sonrası güncel metin ve kısmi iade politikası teyit edilmeli.]

## 6. Abonelik süresi ve fesih {#fesih}

Abonelik koşulları [Abonelik ve Hizmet Koşulları](legal:abonelik-kosullari) metnindedir. Aboneliğinizi hesap sayfasındaki "Aboneliği iptal et" düğmesiyle her an, cezasız ve kuruluş yolundan zor olmayan biçimde sonlandırabilirsiniz.

## 7. Şikâyet ve başvuru {#sikayet}

Şikâyetlerinizi {{sirket.eposta}} adresine iletebilirsiniz. Uyuşmazlıklarda, Ticaret Bakanlığınca her yıl ilan edilen parasal sınırlar içinde tüketici hakem heyetlerine, sınırın üzerinde tüketici mahkemelerine başvurabilirsiniz.

## 8. Kişisel veriler {#kisisel-veri}

Kişisel verileriniz [KVKK Aydınlatma Metni](legal:kvkk-aydinlatma) uyarınca işlenir.

---

Sürüm geçmişi: 0.1.0 — ilk teknik şablon (avukat onayı bekliyor).
