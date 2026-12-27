# Polar izleme, nesne yakalama izleme (OTRACK), PolarSnap, F9 yakalama ve F7 ızgara (Ü1.8)

**Dosyalar:** `src/tracking.js` (saf matematik: polar açıları, iz yolları, iki yolun kesişimi, PolarSnap, ızgara yakalaması, uyarlamalı ızgara aralığı, SNAP/GRID/ORTHO seçenek çözümü), `src/editor.js` (`updateCursor`, `acquireTrack`, `polarAngleList`, doğrudan mesafe girişi, kaplama ipuçları), `src/sysvars.js` (değişkenler), `src/renderer.js` (GRIDUNIT ızgarası), `src/main.js` (durum düğmeleri, F tuşları, sağ tık menüleri, Shift, tercihler), `src/ext/osnap.js` (DSETTINGS sekmeleri), `src/ext/draftaids.js` (SNAP, GRID, ORTHO komutları), `src/cmdengine.js` (betikte `ORTHO`, `SNAP`, `GRID`). Testler: `tests/tracking-u18.test.js`.

## Ne yapar
AutoCAD'deki çizim yardımcılarının davranışı, tuşları, istemleri, varsayılanları ve sistem değişkenleri. Türkçe seçenek sözcükleri İngilizcelerle birlikte kabul edilir.

| Tuş | Yardımcı | Değişken | Varsayılan |
|---|---|---|---|
| F3 | Nesne yakalama (OSNAP) | `OSMODE` | açık, 4133 |
| F7 | Izgara **yalnız görüntü** | `GRIDMODE`, `GRIDUNIT` | kapalı, 10,10 |
| F8 | Ortho (Polar'ı kapatır) | `ORTHOMODE` | kapalı |
| F9 | Yakalama: ızgara ya da PolarSnap | `SNAPMODE`, `SNAPTYPE`, `SNAPUNIT` | kapalı, 0 (ızgara), 10,10 |
| F10 | Polar izleme (Ortho'yu kapatır) | `POLARANG`, `POLARADDANG`, `POLARMODE`, `POLARDIST`, `AUTOSNAP` 8 | açık, 90°, "", 0, 0 |
| F11 | Nesne yakalama izleme (OTRACK) | `POLARMODE` 2/8, `AUTOSNAP` 16 | açık |

Önceden F7 ızgarayı gösterirken imleci de ızgaraya kenetliyordu; artık AutoCAD'deki gibi F7 yalnız ızgarayı gösterir, kenetlemeyi F9 yapar.

### Polar izleme
- **Artım açısı (POLARANG):** durum çubuğundaki **POLAR** düğmesine sağ tıklayınca AutoCAD listesi açılır: 90, 45, 30, 22,5, 18, 15, 10, 5 (her satırda katları: "45, 90, 135, 180…"). Listede olmayan değer `POLARANG` ile ya da DSETTINGS'te yazılabilir (0–180). Listeden seçmek Polar'ı da açar.
- **Ek açılar (POLARADDANG, POLARMODE 4):** "7;33,5" gibi en çok on açı. Ek açılar artımın katı değildir, yalnız kendileri izlenir. DSETTINGS › Kutupsal İzleme'de Yeni / Sil ile düzenlenir; sağ tık menüsünde de listelenir.
- **Polar açı ölçümü (POLARMODE 1):** Mutlak (UCS'ye göre) ya da son parçaya göre (ÇİZGİ/PLINE'da son çizilen parçanın doğrultusu 0° sayılır).
- İmleç bir polar ışınına 8 piksel yaklaşınca ışına oturur ve ipucu `Polar: 12,5 < 45°` gösterir.

### Nesne yakalama izleme (OTRACK)
- **Edinim:** bir yakalama noktası üzerinde ≈0,35 sn bekleyin (fareyi kıpırdatmanız gerekmez); küçük yeşil **+** belirir. Aynı noktada yeniden beklemek noktayı bırakır. En çok **yedi** nokta tutulur (en eskisi düşer). `POLARMODE 8` ile edinim yalnız **Shift** ile olur (beklemek yetmez); aynı noktada Shift'i bırakıp yeniden basmak noktayı bırakır.
- **Yollar:** edinilen noktadan geçen sonsuz doğrular. Varsayılan yalnız dik (yatay/düşey, UCS'ye göre). `POLARMODE 2` ("Tüm polar açı ayarlarıyla izle") ile polar açıların tümü (ek açılar dahil) kullanılır.
- **Kesişim:** iki farklı noktanın yolları ya da bir iz yolu ile tabandan çıkan polar ışını imlecin yakınında kesişiyorsa imleç kesişime oturur (küçük ✕ işareti). İpucu: `Uç nokta: < 90°, Polar: < 0°`.
- **Ortho ile:** Ortho açıkken iz yolları yalnız diktir; Ortho doğrusunu kesen iz yolu varsa imleç kesişime oturur.
- **Doğrudan mesafe:** imleç bir iz yolundayken yazılan sayı **edinilen noktadan** yol boyunca, imlecin bulunduğu yöne ölçülür (AutoCAD). Polar ışınında mesafe tabandan ve tam polar açısındadır. Bir nokta kabul edildikten sonra fare kıpırdamasa da ışınlar yeni tabandan yeniden kurulur; mesafe hep geçerli tabandan ölçülür.
- TT (<!-- geliştirici -->Ü1.7 <!-- /geliştirici -->geçici iz noktası) OTRACK kapalıyken de aynı yolları verir.

### F9 yakalama: ızgara ve PolarSnap
- **Izgara yakalaması (SNAPTYPE 0):** imleç UCS'de `SNAPUNIT` X/Y adımlarına kenetlenir (komut ya da tutamaç sürüklerken; boşta imleç serbesttir, seçim için). Yakalama açıkken polar/iz yolları imleci ızgaradan koparmaz; ızgara noktası bir yolun tam üzerindeyse yol görünür.
- **PolarSnap (SNAPTYPE 1):** polar ya da iz yolu üzerindeyken uzaklık `POLARDIST` katlarına yuvarlanır (`POLARDIST` 0 ise `SNAPUNIT` X).
- **SNAP** düğmesine sağ tık: Polar yakalama / Izgara yakalaması / Yakalama ayarları….

### F7 ızgara
`GRIDUNIT` aralığında çizilir; 0,0 ise yakalama aralığını izler. Uzaklaştırınca çizgiler sıkışırsa aralık 5 katına çıkar (AutoCAD uyarlamalı ızgara, GRIDMAJOR 5).

### Ortho ve Shift
F8 Ortho açılınca Polar, F10 Polar açılınca Ortho kapanır. Nokta isterken **Shift** basılı tutulursa Ortho geçici olarak tersine döner (kapalıysa açılır ve Polar devre dışı kalır; açıksa kapanır ve Polar çalışır). Shift bırakılınca eski hâl.

### Komutlar
| Komut | Takma ad | İstem ve seçenekler |
|---|---|---|
| `SNAP` | `SN`, `ADIMYAKALAMA` | `Yakalama aralığını belirtin veya [AÇ (ON) / KAPAT (OFF) / En-boy (A) / Stil (S) / Tür (T)] <10>:` — sayı aralığı ayarlar ve yakalamayı açar; `A`/`ENBOY` yatay ve düşey aralığı ayrı sorar; `T`/`TÜR` → `[Polar (P) / Izgara (G)]` (Türkçe `KUTUPSAL`, `IZGARA`). `S`/`STİL` → `[Standart / İzometrik]` ve düşey aralık. Legacy desteklenmez. |
| `GRID` | `IZGARA` | `Izgara aralığını (X) belirtin veya [AÇ (ON) / KAPAT (OFF) / Yakalama (S) / En-boy (A)] <10>:` — sayı aralık; `2X` yakalama aralığının iki katı; `S`/`YAKALAMA` aralığı 0 yapar (yakalamayı izler). Major/aDaptive/Limits/Follow desteklenmez. |
| `ORTHO` | `DIKMOD` | `Kip girin [AÇ (ON) / KAPAT (OFF)] <KAPAT>:` |
| `DSETTINGS` | `DS`, `SE` | Yakalama ve Izgara sekmesi: F9/F7, yakalama ve ızgara X/Y aralıkları, yakalama türü, POLARDIST. Kutupsal İzleme sekmesi: artım açısı (liste + yazma), ek açılar, OTRACK ayarları (yalnız dik / tüm polar açılar, Shift ile edinim), açı ölçümü (mutlak / son parça). |

Betikte (`.scr`): `ORTHO ON`, `SNAP 5`, `SNAP OFF`, `GRID 10`, `GRID 2X`, `GRID S`. Değişkenlerin hepsi adları yazılarak da değiştirilebilir (`POLARMODE` ↵ `2` ↵).

Tüm komutlar inceleme modunda izinlidir (yalnız imleç yardımcısıdır, geometriye dokunmaz).

### Sayı girişi ve yol kesişimi (r6)
- Ayraçlar arasındaki her parça tek bir sayı olmalıdır; `10+5,3` ya da `1e3.5,2` reddedilir.
- Koordinatta `+5`, `1/2`, `1e3` geçerlidir; `1.2.3` gibi bozuk sayı reddedilir. `@100<90` gibi eksen açıları tam sonuç verir.
- Doğrudan mesafe Ortho'da imleçten hesaplanan açıyı değil eksenin kendisini kullanır (döndürülmüş UCS ve izometrikte büyük koordinatta da tam).
- INT açıkken polar/iz yolu yakınındaki nesneyi kesiyorsa imleç kesişime oturur; mesafe yine yol boyunca ölçülür.

### İzometrik çizim (r6)
- `ISODRAFT` (`IZOMETRIK`): `[Dik izdüşüm (O) / Sol (L) / Üst (T) / Sağ (R)]`. Aynı seçenekler SNAP düğmesinin sağ tık menüsünde ve DSETTINGS › Yakalama ve Izgara'da. **F5** ya da **Ctrl+E** (`ISOPLANE`) düzlemi sol → üst → sağ sırayla değiştirir; komut sürerken de çalışır.
- Etkin düzlemin eksenleri: sol 90°/150°, üst 30°/150°, sağ 30°/90°. Izgara, F9 yakalaması, Ortho, OTRACK dik yolları ve artı imleci bu eksenleri kullanır; Polar açıksa izometrik doğrultular da izlenir. Izgara ve yakalamada yalnız Y aralığı geçerlidir (AutoCAD); düğümler `(i·s·cos30°, i·s/2 + j·s)`.
- `ELİPS` › **İzodaire (I)**: merkez ve yarıçap/çap. Büyük yarı eksen `r·√1,5`, oran `1/√3`, doğrultu düzlemin normaline dik (sol 120°, üst 0°, sağ 60°).
- `SNAPANG` (derece, UCS'ye göre) ızgarayı, yakalamayı, Ortho'yu ve artıyı döndürür; `SNAPBASE` ızgaranın geçtiği noktadır. `SNAPSTYL`, `SNAPISOPAIR` da yazılabilir. Dördü de çizim sekmesine aittir.
- <!-- geliştirici -->Matematik `src/draftframe.js`, komutlar `src/ext/isodraft.js`.<!-- /geliştirici -->

## Nerede saklanır
Yardımcıların açık/kapalı durumu ve değişkenler kullanıcı tercihi olarak saklanır (`voltcad.prefs`). `SNAPMODE`, `SNAPUNIT`, `GRIDMODE`, `GRIDUNIT` AutoCAD'de çizimle saklanır; burada `drawing` kapsamlıdır (.vcad'e yazılır) ama DXF başlığına (`$SNAPUNIT` …) henüz yazılmaz ve DXF açılınca okunmaz.

## Sınırlamalar
- Izgara sınırları (LIMITS) ve "Follow dynamic UCS" yok. İzometrik kip, SNAPANG ve SNAPBASE DXF'e (VPORT) yazılmaz ve DXF'ten okunmaz.
- İzleme ipucunun biçim ayarları yok; ipucu AUTOSNAP 32 ile açılıp kapanır. Yolların gösterimi `TRACKPATH` ile seçilir: 0 tam ekran, 1 nesne izleme yolu yalnız imlece kadar, 2 polar yolu gizli, 3 ikisi (bkz. [options](options.md)).
- Polar izleme ve OTRACK 3B yörüngede (3B görünüm) çalışmaz; yalnız 2B düzlemde (UCS) çalışır.
