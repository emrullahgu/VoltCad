# Güvenlik politikası / Security policy

## Güvenlik açığı bildirme

VoltCAD'de bir güvenlik açığı bulduysanız lütfen **herkese açık issue açmayın**. Bildirimi GitHub'ın özel güvenlik
bildirimi (Private vulnerability reporting) yoluyla gönderin:

<https://github.com/emrullahgu/VoltCad/security/advisories/new>

Makine tarafından okunabilir iletişim bilgisi: `/.well-known/security.txt` (RFC 9116).

Bildirimde şunlar yardımcı olur:

* Etkilenen sürüm ve platform (web, Windows, macOS, Linux).
* Açığı yeniden üretme adımları. Mümkünse kendi ürettiğiniz küçük bir örnek dosya (gerçek müşteri çizimi göndermeyin).
* Etki: ne yapılabiliyor (kod çalıştırma, dosya okuma / yazma, veri sızdırma, arayüzü dondurma…).

## Süreç ve süreler

| Adım | Hedef süre |
|---|---|
| Alındı bildirimi | 3 iş günü |
| İlk değerlendirme (önem derecesi, kapsam) | 10 iş günü |
| Kritik / yüksek önemde düzeltme | 30 gün |
| Orta / düşük önemde düzeltme | sonraki planlı sürüm |
| Herkese açık duyuru | düzeltme yayımlandıktan sonra, bildirenle birlikte; en geç 90 gün |

Düzeltme imzalı resmî sürümle ve güncelleme kanalıyla dağıtılır (bkz. `docs/features/guncelleme.md`). Bildiren kişi
isterse duyuruda adıyla teşekkür edilir.

## Kapsam

Kapsamda:

* Masaüstü uygulaması (Electron ana süreç, preload köprüsü, IPC), web sürümü, dosya ayrıştırıcıları (DXF, DWG, `.vcad`,
  IFC, PDF, ZIP), eklenti korumalı alanı, LISP / betik çalıştırma onayı, çıkış kapısı (veri gönderimi).
* Sürüm paketleri ve güncelleme kanalı: imza, SHA256SUMS, güncelleme bildirimi doğrulaması.

Kapsam dışında:

* Kullanıcının kendi açıkça onayladığı işlemler (ör. "Her zaman yükle" denilen LISP dosyası).
* İmzasız / resmî olmayan derlemeler ve çatallar (GPL kapsamında herkes derleyebilir; resmî sürüm yalnız imzalı olandır).
* Hizmet dışı bırakma için yalnız aşırı kaynak tüketen ama veri bütünlüğünü bozmayan örnekler (yine de bildirebilirsiniz).

## İyi niyetli araştırma

Bu politikaya uyan iyi niyetli güvenlik araştırması için yasal yola başvurmayız. Lütfen başkalarının verisine erişmeyin,
hizmeti bozmayın ve açığı düzeltilmeden yaymayın.

## Desteklenen sürümler

Güvenlik düzeltmeleri en son yayımlanan sürüme yapılır. Kararlı kanalda en son sürümü, beta kanalında en son beta sürümü
kullanın.

## Resmî sürümü doğrulama

Her sürümle `SHA256SUMS` ve ayrık Ed25519 imzası (`SHA256SUMS.sig`) yayımlanır:

```sh
sha256sum -c SHA256SUMS --ignore-missing
openssl pkeyutl -verify -pubin -inkey voltcad-release.pub.pem -rawin -in SHA256SUMS -sigfile SHA256SUMS.sig
# ya da: node tools/release-sign.mjs verify <klasör> --pubkey <açık anahtar>
```

---

## English summary

Please report vulnerabilities privately via <https://github.com/emrullahgu/VoltCad/security/advisories/new>, not in
public issues. We acknowledge within 3 business days, assess within 10 business days, fix critical/high issues within
30 days and coordinate public disclosure (at most 90 days). Good-faith research that follows this policy will not be
pursued legally. Official releases ship with `SHA256SUMS` and a detached Ed25519 signature (`SHA256SUMS.sig`).
