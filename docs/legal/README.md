# Yasal metinler (TASLAK — avukat onayı gerekli)

Bu klasördeki metinler **teknik şablondur, hukuki görüş değildir.** Yürürlüğe girmeden önce avukat (ve fatura / vergi
maddeleri için mali müşavir) tarafından gözden geçirilmelidir. Metinlerdeki `[AVUKAT: …]` işaretleri karar bekleyen
yerlerdir.

| Dosya | Metin | Tür | Nerede istenir |
|---|---|---|---|
| `tr/on-bilgilendirme.md` | Ön bilgilendirme formu | Sözleşme | Ödeme (sipariş alanları doldurulur) |
| `tr/mesafeli-satis.md` | Mesafeli satış sözleşmesi | Sözleşme | Ödeme (sipariş alanları doldurulur) |
| `tr/abonelik-kosullari.md` | Abonelik ve hizmet koşulları | Sözleşme | Hesap açma, ödeme |
| `tr/kvkk-aydinlatma.md` | KVKK aydınlatma metni | Aydınlatma (okundu kaydı, kabul değil) | Hesap açma, ödeme |
| `tr/acik-riza.md` | Açık rıza metni (madde madde) | Rıza (varsayılan kapalı, geri alınabilir) | Hesap açma (isteğe bağlı), YASAL komutu |
| `tr/cerez-politikasi.md` | Çerez politikası | Politika | Çerez paneli (CEREZ) |
| `tr/kunye.md` | Künye (6563 md. 3) | Bilgi | YASAL komutu, web sitesi altbilgisi |

`en/` klasörü bilgi amaçlı İngilizce çevirilerdir; bağlayıcı metin Türkçedir. Çevirinin sürümü, türü ve akışı Türkçe
asılla aynı olmalıdır (üretici denetler).

## Doldurma

1. Şirket bilgilerini `sirket.json` dosyasına yazın (unvan, MERSİS, adres, KEP, ETBİS …). Boş alan metinde
   `[DOLDURULACAK: sirket.unvan]` olarak görünür. Bu dosyaya parola, API anahtarı gibi gizli bilgi yazılmaz.
2. Avukat onayından sonra her metnin ön bilgisinde `status: taslak` → `status: yururlukte` yapın, `effective:` alanına
   yürürlük tarihini `YYYY-AA-GG` biçiminde yazın, `[AVUKAT: …]` / `[LAWYER: …]` işaretlerini karara bağlayıp silin ve metnin
   başındaki TASLAK uyarısını kaldırın. Bunlardan biri kalırsa canlı satış açılmaz.
3. `node tools/build-legal.mjs` ile uygulama modüllerini (`src/legal/*.generated.js`) ve web sayfalarını
   (`public/legal/`) üretin, hepsini commit edin.
4. `node tools/build-legal.mjs --release` çıkış kodu 0 olmadan canlı ödeme açılmaz (ödeme ve yayın birimlerinin kapısı).

## Sürüm kuralı

Her metnin `version:` alanı `x.y.z` biçimindedir. Kullanıcının kabul kaydı sürüm ve içerik özetiyle (SHA-256) tutulur.

- **Yama** (`0.1.0 → 0.1.1`): yazım düzeltmesi. Yeniden onay istenmez, "metinde küçük düzeltme var" görünür.
- **Küçük / büyük** (`0.1.x → 0.2.0`, `1.x → 2.0.0`): anlam değişikliği. Kullanıcıdan yeniden onay istenir; rıza ve
  çerez tercihleri de yeniden sorulur.

Her metnin sonundaki "Sürüm geçmişi" satırını güncel tutun.

## Sözdizimi

Başlık (`#`, `##`, `###`; sonda isteğe bağlı `{#kimlik}`), paragraf, madde (`-`, `1.`), tablo, `>` alıntı, `---`,
`**kalın**`, `*eğik*`, bağlantı `[metin](https://…)`, `[metin](mailto:…)` ve başka bir yasal metne `[metin](legal:kimlik)`.
Ham HTML kullanılamaz (güvenlik gereği kaçışlanır). Rıza metninde her `## Başlık {#kimlik}` ayrı bir izin maddesidir;
maddenin metni kutunun yanında gösterilir (sonraki kimlikli başlıkta ya da `---` çizgisinde biter).
Yer tutucular: `{{sirket.*}}`, `{{hizmet.*}}` (üretimde `sirket.json`'dan), `{{siparis.*}}` (ödeme anında).
