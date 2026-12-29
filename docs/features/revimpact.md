# REVETKI / REVIMPACT: revizyon etki raporu

Her revizyonda neyin değiştiğini ve bunun hangi hesapları, raporları ve maliyeti etkilediğini tek raporda gösterir
(ürünleşme planı §7.2 madde 1, Ü8A).

**Dosyalar:**
- `src/revimpact.js`: saf mantık (DOM yok). Çizim, pano, kablo, yük, metraj farkı ve "yeniden yapılacaklar" listesi.
- `src/revimpactreport.js`: PDF raporu (`src/pdfdoc.js` düzen motoru).
- `src/ext/revimpact.js`: komutlar, kaynak seçimi ve sonuç penceresi.
- Testler: `tests/revimpact.test.js`.

<!-- geliştirici -->Mevcut modüllerin üstüne kuruludur: çizim farkı `src/revisions.js compareForRevision` (KARŞILAŞTIR motoru; revizyon bulutları sayılmaz), pano farkı `comparePanels`,
hesaplar `src/panel.js computeProject`, metraj `src/boqcost.js costQuantities` (MALIYET ile aynı kalem adları), metraj farkı
`src/progress/revdiff.js quantityDiff` (METRAJFARKI), uygunsuzluklar `src/rules.js` "panel" kural paketi.<!-- /geliştirici -->

## Komutlar
| Komut | Takma adlar | İş |
|---|---|---|
| `REVIMPACT` | `REVETKI`, `REVIZYONETKI` | Kaynak seçimi → karşılaştırma → sonuç penceresi (PDF / CSV). |
| `REVIMPACTPDF` | `REVETKIPDF` | Bu çizimin son sonucunu PDF olarak yeniden yazar (başka çizim açıldıysa ya da geçerli çizim / proje rapordan sonra değiştiyse önce `REVETKI` ister). |

Araçlar menüsünde "Revizyon etki raporu…" öğesi vardır. Komutlar çizimi ve proje verisini değiştirmez; inceleme modunda da
çalışır. Karşı dosya yalnız okunur, hiçbir veri cihazdan çıkmaz.

## Kaynaklar
- **Eski revizyon (referans):** bu çizimin adlandırılmış sürümü (`SURUM`; son REVIZYON kaydının taban sürümü varsayılan
  seçilir) ya da dosya. `.vcad` dosyasında pano projesi de okunur; DWG / DXF yalnız çizim farkı verir:
  pano projesi yalnız bir revizyonda varsa pano, yük, uygunsuzluk ve cetvel metrajı karşılaştırılmaz, rapora uyarı yazılır.
- **Yeni revizyon:** geçerli çizim + pano projesi ya da başka bir adlandırılmış sürüm.
- "Keşif farkını tutar olarak hesapla" işaretliyse yeni revizyonun MALIYET fiyat eşlemesi kullanılır.

## Ne raporlanır
| Bölüm | İçerik |
|---|---|
| Özet | Pano / devre sayısı, kurulu güç ΣPk, talep gücü (kök panoların Pt toplamı), çizim nesnesi farkı, keşif tutarı farkı. |
| Yeniden yapılacaklar | Hesap / rapor, ilgili komut ve gerekçeler (ör. "TP-1/2: Kesit 2,5 → 4"). |
| Kablo ve kesit | Devre ve pano besleme kablosu değişiklikleri (büyüdü / küçüldü / tip); yük artınca kesiti yetersiz kalan devreler (yeni revizyonda S < S gerekli, eskide uygundu). |
| Pano ve devre farkları | Pano alanları, eklenen / kaldırılan / değişen devreler; pano sonuçları (Pk, Pt, Ib, ana şalter, besleme %e, en kötü Σ%e, Ik3, Ze, faz dengesizliği) eski → yeni; devre sonuçları (Ib, In, %e, Σ%e). Cetveli değişmeyip sonucu değişen panolar (ör. üst pano beslemesi değişti) "yalnız hesap sonucu değişti" olarak listelenir. |
| Uygunsuzluklar | Pano kural paketinin yeni çıkan ve giderilen hata / uyarıları. |
| Metraj ve keşif | Kalem bazında eski / yeni miktar, Δ ve (fiyat varsa) Δ tutar. |
| Çizim farkı | Katman bazında eklendi / silindi / değişti / taşındı / özellik sayıları. |

## Alan → hesap eşlemesi
Değişen her alan bir ya da daha çok hesabı "yeniden yapılacak" yapar (`FIELD_CALCS`, `PANEL_CALCS`, `LAYER_RULES`):

| Değişiklik | Yeniden yapılacaklar |
|---|---|
| Devre gücü, cos φ, tür | Talep gücü, gerilim düşümü, Iz′ ve kesit, koruma koordinasyonu, faz dengesi, rapor |
| Devre boyu | Gerilim düşümü, Zs, metraj, keşif, rapor |
| Kablo / kesit / iletken / paralel | Gerilim düşümü, Iz′, koruma, Zs, metraj, keşif, tek hat, rapor |
| Sigorta In / eğri | Koruma, Zs, seçicilik, tek hat, metraj, keşif, rapor |
| KAK alanları | KAK, Zs, tek hat, metraj, keşif, rapor |
| Faz | Faz dengesi, gerilim düşümü, tek hat |
| Otomatik sigorta (In = 0) sonucu değişti | Sigorta In satırıyla aynı (ör. "TP-1/2: In 10 → 25 A (otomatik)") |
| Devre ekle | Pano cetveli, talep gücü, gerilim düşümü, Iz′, koruma, Zs, faz dengesi, seçicilik, tek hat, metraj, keşif, rapor; KAK'lıysa KAK, motorsa motor kalkışı |
| Devre kaldır | Pano cetveli, talep gücü, gerilim düşümü (besleme ve Σ%e), faz dengesi, seçicilik, tek hat, metraj, keşif, rapor |
| Pano besleme hattı | Gerilim düşümü, Iz′, kısa devre, Zs, seçicilik, metraj, keşif, tek hat, rapor |
| Ze, Ik3, Icn | Kısa devre, Zs, rapor |
| Ana şalter | Talep / ana şalter, seçicilik, koruma, tek hat, metraj, keşif |
| Aydınlatma katmanları (E-AYD…) | Aydınlatma hesabı, talep, metraj, keşif, rapor |
| Topraklama katmanları | Topraklama hesabı, metraj, keşif, rapor |
| E-LINYE | Cetvel boyları çizimden güncellenmeli, gerilim düşümü, Zs, metraj, keşif |
| Herhangi bir çizim farkı | Paftalara revizyon satırı / bulutu (REVIZYON) |

Bir hesap yeniden yapılacaksa iç tesisat hesap raporu da listeye eklenir.

## Sınırlar ve varsayımlar
- Eşleme pano adıyla, devre satırı devre numarasıyla yapılır. Pano yeniden adlandırılırsa "kaldırıldı + eklendi" görünür.
- Rapor hesapları yeniden yapmaz; hangi hesabın yenilenmesi gerektiğini ve sonuçların nasıl değiştiğini gösterir.
- Çizim farkında revizyon bulutları (REVIZYON) sayılmaz.
- Aydınlatma, topraklama ve tek hat çizimleri katman adlarından tanınır (VoltCAD'in kendi katman adları ve yaygın eş adlar).
- Tutar farkı yalnız fiyatı bilinen kalemleri kapsar; fiyatsız kalem sayısı raporda belirtilir. İki
  taraf da yeni revizyonun fiyatlarıyla değerlenir (yalnız eskide kalan kalemler dahil).
- Adı `_` ile başlayan iç kayıt alanları (ör. AUTODEVRE'nin `_autoDesc` alanı) farka girmez.
- Rapor metinleri çıktı dilindedir (`tOut`).

## Diğer oturumlar için
- Saf API: `revisionImpact({old: {doc, project}, new: {doc, project}, cost?, prices?, meta?})`, `buildRevImpactPdf(imp, meta)`,
  `impactCsv(imp)`. Tek tık proje dosyası (PROJEPAKET, §7.2 madde 3) bu PDF'i pakete ekleyebilir.
