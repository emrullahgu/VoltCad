---
id: mesafeli-satis
title: Mesafeli Satış Sözleşmesi
version: 0.1.0
status: taslak
kind: contract
requires: checkout
effective: [avukat onayından sonra belirlenecek]
order: 20
---

> **TASLAK — avukat onayı gerekli.** Bu metin teknik bir şablondur, hukuki görüş değildir. Yürürlüğe girmeden önce avukat tarafından gözden geçirilmeli ve şirket bilgileri doldurulmalıdır.

# Mesafeli Satış Sözleşmesi {#mesafeli-satis}

## Madde 1 — Taraflar {#taraflar}

**Satıcı:** {{sirket.unvan}}, {{sirket.adres}}, MERSİS {{sirket.mersis}}, vergi dairesi ve no {{sirket.vergiDairesi}} / {{sirket.vergiNo}}, e-posta {{sirket.eposta}}, telefon {{sirket.telefon}}.

**Alıcı:** {{siparis.alici.ad}}, e-posta {{siparis.alici.eposta}}, adres {{siparis.alici.adres}}.

## Madde 2 — Konu {#konu}

Bu sözleşmenin konusu, alıcının {{siparis.tarih}} tarihinde {{siparis.no}} numaralı siparişle elektronik ortamda satın aldığı {{siparis.urun}} ({{siparis.kademe}}, {{siparis.donem}}) hizmetinin sunulması ile tarafların 6502 sayılı Kanun ve Mesafeli Sözleşmeler Yönetmeliği kapsamındaki hak ve yükümlülükleridir.

## Madde 3 — Hizmet, bedel ve ödeme {#bedel}

| Alan | Bilgi |
|---|---|
| Hizmet | {{siparis.urun}} — {{siparis.kademe}} |
| Dönem | {{siparis.donem}} |
| Toplam bedel (KDV dahil) | {{siparis.toplam}} {{siparis.para}} |
| Ödeme yöntemi | {{siparis.odeme}} |

Bedel, ödeme kuruluşu aracılığıyla tahsil edilir. Fatura (e-Arşiv / e-Fatura) alıcının e-posta adresine gönderilir.

## Madde 4 — Lisans ve hizmetin niteliği {#lisans}

VoltCAD yazılımı GNU GPL sürüm 3 (veya sonrası) ile lisanslıdır. Bu sözleşme yazılımın kopyalanmasını, değiştirilmesini ya da dağıtılmasını sınırlamaz; GPL'in tanıdığı haklar saklıdır. Bedel; imzalı resmî yapılar, güncelleme kanalı, destek, bulut depolama, veri paketleri ve sunucu tarafı özelliklerin karşılığıdır. "VoltCAD" adı ve logosu satıcının markasıdır; marka kullanımı ayrı politikaya tabidir.

## Madde 5 — İfa {#ifa}

Hizmet, ödemenin onaylanmasıyla hesaba tanımlanır ve elektronik ortamda anında ifa edilir.

## Madde 6 — Cayma hakkı {#cayma}

Alıcı, ödeme ekranında ayrıca ve açıkça onaylayarak, anında ifa edilen bu dijital hizmette Mesafeli Sözleşmeler Yönetmeliği md. 15 uyarınca cayma hakkının kullanılamayacağını kabul eder. [AVUKAT: tüzel kişi alıcıda (B2B) tüketici mevzuatının uygulanıp uygulanmayacağı ve kısmi iade politikası.]

## Madde 7 — Abonelik ve fesih {#fesih}

Abonelik koşulları [Abonelik ve Hizmet Koşulları](legal:abonelik-kosullari) metninde düzenlenir ve bu sözleşmenin ekidir. Alıcı aboneliği her an, cezasız sonlandırabilir.

## Madde 8 — Kişisel veriler {#kisisel-veri}

Satıcı, alıcının kişisel verilerini [KVKK Aydınlatma Metni](legal:kvkk-aydinlatma) uyarınca işler.

## Madde 9 — Uyuşmazlık {#uyusmazlik}

Uyuşmazlıklarda parasal sınırlar içinde alıcının yerleşim yerindeki ya da işlemin yapıldığı yerdeki tüketici hakem heyetleri, sınır üzerinde tüketici mahkemeleri yetkilidir.

## Madde 10 — Yürürlük {#yururluk}

Alıcı, bu sözleşmeyi ve [Ön Bilgilendirme Formu](legal:on-bilgilendirme)'nu okuyup elektronik ortamda onayladığında sözleşme kurulmuş olur. Sözleşmenin bir kopyası alıcıya kalıcı veri saklayıcısıyla (e-posta, PDF) iletilir ve satıcı tarafından {{hizmet.saklamaYil}} yıl saklanır.

---

Sürüm geçmişi: 0.1.0 — ilk teknik şablon (avukat onayı bekliyor).
