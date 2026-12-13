# VoltCAD Dalga 3 planı (birleştirilmiş)

Tarih: 2026-12-02 · Dal: `dalga-1` üzerinden · Lisans: GPL-3.0-or-later

Bu belge dört araştırma belgesindeki "Dalga 3" listelerini tek plana indirir:

| Kısaltma | Belge | İlgili bölüm |
|---|---|---|
| **GEN** | `2026-11-28-ozellik-bosluk-analizi-ve-acik-kaynak-arastirmasi.md` | §4 "Dalga 3", §4 "Dalga 4", §5 Dürüst Sınırlar, §6 Lisans |
| **SE** | `2026-11-30-simaris-eplan-entegrasyonu.md` | §5.3 Sonraki dalgalar, §7 Hukuki notlar |
| **DR** | `2026-11-30-dialux-relux-entegrasyonu.md` | §7.2 Sonrası, §9 Hukuki notlar |
| **DA** | `2026-12-01-diger-araclar-entegrasyonu.md` | §8.2 Dalga 3, §8.3 Boşluk listesi, §8.4 Ertelenen |

Önceliklendirme ilkesi (GEN §4 ile aynı): Türkiye'de çalışan bir elektrik tasarım mühendisine en çok değer veren ve en az riskli işler önce. Başka birimlerin ön koşulu olan altyapı (3B çekirdek, ortak BVH, makro biçimi) ilk kademede. Çok büyük, sunucu isteyen ya da ürün kararı gerektiren işler "Dalga 4+" listesine gider.

Efor sayıları tek geliştirici + AI için kaba tahmindir; test (`tests/*.test.js`, `node --test`), `docs/features/<anahtar>.md` belgesi ve README "Dalga 3 modülleri" tablosuna satır dahildir.

---

## 0. Dalga 2'de zaten yapılmış olduğu için düşülenler

Kod taraması (`grep src/`, `docs/features/*.md`, README "Dalga 2 modülleri") sonucunda aşağıdaki Dalga 3 adayları **çıkarıldı**:

| Belgedeki Dalga 3 maddesi | Neden düşüldü | Kanıt |
|---|---|---|
| 2B REGION + yaylı boolean + MASSPROP (GEN) | Dalga 2'de yapıldı | `src/region.js`, `src/ext/region.js`, `docs/features/hatchless.md` |
| Fotometrik 3B önizleme + sahte renkli lüks haritası (GEN) | 2d-L6 ile yapıldı | `src/light/falsecolor.js`, `docs/features/lightviz.md` |
| glTF/GLB/STL/OBJ/3MF dışa aktarma (GEN D1-12) | Yapıldı | `src/export3d.js`, `docs/features/export3d.md` |
| DXF passthrough / ACIS korunumu (GEN, DWG yazmanın ön koşulu) | Yapıldı | `src/dxfpass.js`, `docs/features/dxfpass.md` |
| PLCopen XML değişken listesi (DA §8.2 PLC satırının bir kısmı) | 2e-13 ile yapıldı | `src/plc.js plcopenXml` |
| Excel gidiş-dönüş E17 (SE §5.3) | 2e-12 VERITABLO ile yapıldı (UID sütunu, fark önizlemesi) | `src/ext/datagrid.js`, `docs/features/datagrid.md` |
| Ağ dışa aktarma / `vcnet` S22'nin çekirdeği (SE §5.3) | 2e-3 ile yapıldı; S22'den yalnız belge CSV'si kalır | `src/export/net/*.js` |
| Güneş konumu (DA, DR `sky.js`) | 2e-8 ile yapıldı | `src/pv/sun.js` |
| Radyozite Aşama A, oda modeli, sahneler, LENI, UGR (DR) | 2d ile yapıldı | `src/light/*.js` |
| Dinamik blok görünürlük durumları (GEN "dinamik blok") | Görünürlük kısmı var; flip/stretch/lookup Dalga 4'e | `main.js dynBlockDialog`, `makeVisibilityBlock` |
| Trafo Ecodesign 548/2014 sınıf denetimi (DA §8.3) | Kayıp/sınıf kısmı 2c-9'da var; yalnız IEC 60076-7 yaşlanma kalır | `src/net/sources.js` |
| THDi / OG röle / harmonik ağ akışı (SE, DA) | 2c-14, 2e-4 ile yapıldı | `src/net/harmflow.js`, `src/mvprot.js` |
| Kompanzasyonun ağa bağlanması S14 + paralel rezonans / detuned kontrolü (SE §5.3) | Yük akışında bara başına kompanzasyon (`comp: [{bus, mode, cos2, Qc…}]`), harmonik akışta şönt kondansatör/filtre kolu, `resonance()` h ≈ √(Sk/Qc) ve detuned p% zaten var | `src/net/loadflow.js` (comp), `src/net/harmflow.js:211`, `src/compensation.js resonance/detuned`, `src/net/filters.js` |
| VFD kalkışı (S19'un kalkış kısmı) | Motor kalkışında `VFD` yöntemi (≈ k·In, cos φ) var; harmonik akışta yük başına spektrum (6p/12p) atanabiliyor | `src/net/motorstart.js` (MS_METHODS.VFD), `harmflow.js resolveSpectrum` |
| Lümen yöntemi + ızgara yerleşimi (ARMYERLES'in hesap çekirdeği, DR) | Lümen yöntemi ve ızgara yerleşimi var; Dalga 3'te yalnız doğrulama döngüsü, SHR sınırı ve acil otomatik yerleşim kalır | `src/lighting.js lumenCalc/gridLayout`, `src/light/room.js lumenFromRoom` |
| Metraj → poz eşleme + keşif/maliyet özeti (S25'in bir kısmı) | MALIYET sekmesi, CSV fiyat listesi, otomatik poz eşleme ve hakediş modülü var; S25'ten şartname + XLSX/PDF fiyat listesi içe aktarma kalır | `src/boqcost.js`, `src/prices.js`, `src/progress/*.js`, `docs/features/boqcost.md` |
| Topraklama GPR/EPR ve elle UTp denetimi (DA §8.2) | IEEE 80 ızgarasında GPR ve elle girilen UTp karşılaştırması var; eğri profili ve r çarpanı kalır | `src/earthgrid.js:232–244` |
| 3B görüntüleyiciye eklenti ve oda sağlayıcı kancaları | `registerView3DAddon`, `registerEntityTess`, `registerRoomProvider`, `registerReportSource`, `registerHarmonicSource` zaten var; Dalga 3 birimleri yeni kanca açmadan bunları kullanmalı | `src/ext-api.js` |

Not: `src/ext/*.js` dosyaları `main.js` içinde `import.meta.glob('./ext/*.js')` ile otomatik yüklenir. Yeni komutlar bu yüzden `main.js`'e dokunmadan eklenir; bu, kademe içi çakışmayı azaltan ana kuraldır.

---

## 1. Kapsam

### 1.1 Dalga 3'e alınanlar (34 birim, ≈ 302 iş günü; 4 kademe)

**Güç sistemleri ve elektrik hesapları (SE §5.3, DA §8.2–8.3):**
dengesiz 3 faz akış (aşama 1), EN 50522 / TR Topraklamalar Yönetmeliği profili + IEC 62305-2 risk, DC kısa devre + DC ark + UPS/akü, dinamik motor kalkışı + flicker, bara kuvvetleri + bara kanalı + yangın dayanımı, OG kablo ampasitesi + trafo ısıl yaşlanma, ATEX bölge sınıflandırması, arıza simülasyonu (S10), VFD yük tipi (S19 kalanı; S14 yapıldı, §0), ağ görünümleri + AGTASARIM sihirbazı (S21, S22 kalanı, S23), şartname + XLSX/PDF fiyat listesi içe aktarma (S25 kalanı).

**Şema ve pano (EPLAN mantığı, SE §5.3):** `.vmac` makroları (E11), şema otomatik üretimi SEMAURET (E20), cihaz seçimi + şema kuralları + revizyon (E12, E13, E14), sanal kablolama + tel listesi (P4, P6), pano denetimleri (P3, P5, P11), pano görünüşleri + NC delik DXF (P8, P9, P10), PLC kart sayfaları + reconcile + alarm listesi + SCADA mimik SVG (DA §8.2), formül motoru (DA §8.2).

**GES (DA §8.2):** iklim verisi + transpozisyon + ufuk, yıllık verim motoru + öz tüketim, FV topraklama + IEC 62446-1 formları.

**Aydınlatma (DR §7.2; 2e/2f'de planlanıp yapılmamış olanlar dahil):** otomatik genel ve acil armatür yerleşimi + EN 50172 akü belgeleri, EN 12464-2 dış alan + GR + CIE 150 ışık kirliliği.

**3B, ölçü, veri alışverişi (GEN §4 Dalga 3):** ortak BVH, Manifold katı çekirdeği (`VSOLID`), keyfi kesit + FLATSHOT, SWEEP + 3B tava ağı, ACIS SAT okuma + POLYFACE görüntüleme, ilişkisel ölçü + MLEADER, deneysel DWG yazma (r2000), IFC içe aktarma, IFC4 dışa aktarma + IDS, BLOCKIFY.

### 1.2 Dalga 4+'ya taşınanlar (gerekçeli)

| İş | Kaynak | Gerekçe |
|---|---|---|
| **OCCT B-rep çekirdeği** (LOFT, kesin SWEEP, fillet, STEP yazma, kesin HLR) | GEN §4 D4 | WASM 30–60 MB, opencascade.js 2023'ten beri güncellenmiyor; fillet/offset hataları OCCT'nin kendi sınırı. Elektrik CAD için Manifold ile 2½B katı yeterli (GEN §5). |
| **Gerçek zamanlı iş birliği sunucusu** (Yjs + aktarıcı) | GEN §4 D5-2/3 | Ürün kararı; sunucu, kimlik, KVKK işletmesi ister; "dosya tarayıcıda kalır" ilkesiyle çelişir. Önce yerel sürüm + karşılaştır + checkout (Dalga 2'de var). |
| **Bulut render / sunucuda ön ayrıştırma** | GEN §4 D5-5 | Sunucu, maliyet, gizlilik politikası değişikliği. GLB dışa aktarma + kullanıcının kendi Blender'ı yeterli. |
| Yerel ilerlemeli render (three-gpu-pathtracer), Radiance `.rad`, IFC armatür eşlemesi | GEN D4, DR §7.2 | WebGPU yolu kararsız; hesap değil görsellik; değer/risk oranı düşük. |
| Dengesiz akış aşama 2 (NR + π hat + OLTC + IEEE 34) | DA §8.2 | Türk AG/OG dağıtımının büyük kısmı radyaldir; aşama 1 (BFS) yeterli. Gözlü ağ + regülatör ayrı bir doğrulama yükü getirir. |
| EN 13201 yol aydınlatması paketi | DR §7.2 (2f) | 20 g; CIE r-tabloları kullanıcı verisi (dağıtılamaz); belediye/OSB işi, bina tasarımcısı için ikincil. |
| Sensör kapsama, gün ışığı (DF, EN 17037), saatlik gün ışığı simülasyonu, radyozite Aşama B | DR §7.2 | Toplam ≈ 70 g; doğrulama verisi (CIE 171) eksik; ortak BVH (Dalga 3) bittikten sonra daha ucuz. |
| LDT/IES yazıcı, TM-33, EN 12193 spor, CCT/Ra raporu | DR §7.2 | Talep düşük; TM-33 metni ücretli. |
| IFC çakışma denetimi + BCF 3.0 | DA §8.2, GEN D4 | IFC içe/dışa aktarma oturmadan anlamsız; inceleme/yorum katmanıyla birlikte Dalga 4. |
| STEP/IGES içe aktarma (occt-import-js) | GEN §4 D3 | LGPL WASM + büyük dosya; pano görünüşleri (Dalga 3) kutu modelle yeterli. |
| Uygulama içi doğal dil ajanı + MCP sunucusu | GEN §4 D3/D4 | Bulut LLM: veri sağlayıcıya gider (KVKK), ücret, olasılıksal sonuç. İşlem API v1 + SECURELOAD hazır; ürün kararı ve gizlilik metniyle Dalga 4. |
| Ön planlama F1, röle mantık simülasyonu, merdiven düzeni + PROJEGUNCELLE, MNA/SPICE | SE §5.3, DA §8.2 | Türkiye'deki elektrik tesisat projelerinde ikincil; kumanda şeması kolunun ilk üç birimi (vmac, SEMAURET, PLC sayfaları) önce oturmalı. |
| Clipper2 `polyops` + 2.5B pano CAM (G-code) + sac/bara bükme açınımı (P7) | GEN §4 D3, SE §5.4 | Hatalı G-code makine/insan güvenliği riski (GEN §5). Dalga 3'te yalnız NC delik **DXF**'i (P8) verilir; takım yolu üretilmez. |
| Dinamik blok flip/stretch/lookup, BEDIT | GEN §4 D3 | AutoCAD dinamik blok verisi belgesiz; görünürlük durumları var; kalan değer düşük. |
| Annotative ölçek, pafta seti `.vcset`, nokta bulutu, CRS/altlık harita, PDM-hafif, düğüm tabanlı programlama, WebGL 2B hız modu | GEN §4 D4 | Uzun kuyruk; elektrik akışına doğrudan katkısı Dalga 3 birimlerinden az. |
| AutomationML, `.vpart`, kara kutu E9, çeviri E21, kablo demeti H1, IEC 60364-8-1 puanlama | SE §5.3 Dalga 4 | Kaynak belge zaten Dalga 4'e koymuş. |

---

## 2. İş birimleri

Biçim: **anahtar — başlık** (efor) · Dosyalar · Algoritma/kütüphane (lisans) · Bağımlılık (yalnız Dalga 3 içi) · Kabul testleri · Kaynak.

Birden çok birimin düzenlediği ortak dosyalar **[SICAK: dosya]** ile işaretlidir.

### 2.1 Altyapı ve 3B

**bvhcommon — Ortak BVH ve ışın sorgu işçisi** (4 g)
- Dosyalar: yeni `src/geom/bvh.js` (three-mesh-bvh sarmalayıcı: kur, ışın, yakın nokta, düzlem kesişimi), `src/geom/bvhworker.js`, `src/light/radiosity.js` (kendi BVH'si yerine isteğe bağlı ortak BVH), `package.json`, `tests/bvh.test.js`.
- Kütüphane: three-mesh-bvh (MIT; sürüm `package.json`'da tam sabitlenir, LICENSE açılıp NOTICE'a eklenir).
- Bağımlılık: yok.
- Kabul: 10⁵ üçgenli sahnede 10⁴ ışın kaba kuvvetle aynı isabeti verir; radyozite testleri (`tests/radiosity.test.js`) ortak BVH ile aynı sonucu (≤ 1e-9 göreli) verir; işçi mesajlaşması Transferable ile kopyasız.
- Kaynak: DA §8.2 "Ortak BVH worker", DR §8 (three-mesh-bvh dersi), GEN §4 D3 FLATSHOT.

**kernel3d — `VSOLID` katı modeli + Manifold çekirdeği** (10 g)
- Dosyalar: yeni `src/kernel3d/{api,manifold-backend,worker}.js`, `src/ext/solid3d.js` (KATIEXTRUDE, DONDUR3B/REVOLVE, BIRLESIM/UNION, CIKAR/SUBTRACT, KESISIM/INTERSECT); **[SICAK: src/document.js]** (yeni tip, uid, dönüşüm), **[SICAK: src/view3d.js]** (`registerView3dProvider` uzantı noktası: `collect3D` içinde sağlayıcı döngüsü, böylece stil/kesit/3B ölçüm sağlayıcı üçgenlerini de görür; sonraki birimler view3d.js'e dokunmasın diye), `src/ext-api.js` (yeni kayıt fonksiyonu; mevcut `registerView3DAddon` sahneye nesne ekler ama collect3D'ye girmez, onun yanına konur, kopyası yazılmaz; plan görünüşünde VSOLID çizimi mevcut `registerEntityTess` ile, geometry.js'e dokunmadan), **[SICAK: src/dxf2004.js]** (VSOLID → POLYFACE MESH + XDATA işaret), `src/vcadfile.js` (ağ sıkıştırılmış saklama), `package.json`, `tests/kernel3d.test.js`.
- Algoritma: Manifold (manifold-3d, Apache-2.0) işçide; CascadeStudio işçi deseni (MIT, fikir). Geçmiş: `{op, operands:[uid]}` yalnız kayıt (parametrik yeniden hesap yok).
- Bağımlılık: yok (UID Dalga 1'de var).
- Kabul: 1 m küpten 0,5 m küp çıkarma hacmi 0,875 m³ (1e-9); sonuç su geçirmez (Manifold `status == NoError`); DXF 2004 çıktısı ezdxf `recover` 0 hata; `.vcad` gidiş-dönüşte üçgen sayısı ve hacim aynı; geri al tek adım.
- Kaynak: GEN §4 D3 satır 1.

**section3d — Keyfi kesit düzlemi, kesit dolgusu, 2B kesit çıkarma, FLATSHOT** (12 g)
- Dosyalar: **[SICAK: src/view3d.js]** (mevcut yatay Z kesit düzlemi — `setClip`, `_buildSection` — keyfi düzleme genelleştirilir, ikinci bir kesit sistemi yazılmaz), `src/view3d-tools.js` (kesit aracı: 3 nokta / görünüşe dik / yüzeye), yeni `src/hlr.js` (işçide mesh HLR), `src/ext/section3d.js` (KESITDUZLEM, KESIT2B, FLATSHOT/DUZGORUNUS), `tests/section3d.test.js`, `tests/hlr.test.js`.
- Algoritma: Manifold `slice` (Apache-2.0) VSOLID'ler için; diğer yüzlerde three-edge-projection `PlanarIntersectionGenerator` ve `ProjectionGenerator` (MIT) + ortak BVH. Kesit yüzü HATCH (ANSI31) olarak 2B'ye.
- Bağımlılık: kernel3d, bvhcommon.
- Kabul: küp + silindir sahnesinde z = h/2 kesiti doğru alan (π r² ± %0,5 tesselasyon hatası); FLATSHOT ön görünüşte görünür/gizli kenar sayısı beklenen değer; çıktı katmanları `VC-KESIT`, `VC-GIZLI` (HIDDEN çizgi tipi).
- Kaynak: GEN §4 D3 satır 2 ve 6.

**sweeptray — SWEEP + 3B kablo tavası ağı + doluluk + 3B boy ΔU** (12 g)
- Dosyalar: `src/model3d.js` (`sweepProfile`, döndürmesiz çerçeve RMF), yeni `src/tray3d.js` (tava segmenti, dirsek, T, bağlantı grafiği), `src/ext/tray3d.js` (SUPUR/SWEEP, TAVA3B, TAVADOLULUK), `tests/sweep.test.js`, `tests/tray3d.test.js`. Görüntü `registerView3dProvider` ile (view3d.js'e dokunmaz).
- Algoritma: RMF (Wang ve ark. 2008, çift yansıma yöntemi); tava ağında Dijkstra; doluluk = Σ kablo kesit alanı / faydalı tava alanı (sınır proje girdisi, "yaygın uygulama %40–50, doğrulanmalı"); devreye 3B güzergâh boyu yazılır → mevcut ΔU hesabı.
- Bağımlılık: kernel3d.
- Kabul: düz yolda SWEEP hacmi = profil alanı × boy; 90° dirsekte çerçeve dönmesi < 1e-6 rad; tava ağında 3 kablonun boyu elle hesaplanan değerle aynı; doluluk sınırı aşılınca `TAVA.DOLULUK` bulgusu.
- Kaynak: GEN §4 D3 SWEEP; DA §8.2 "3B tava ağı"; SE §5.3 P5 (2B doluluk ile ortak kural).

**acis3d — ACIS SAT okuma (düzlemsel + analitik) ve POLYFACE/POLYLINE MESH görüntüleme** (10 g)
- Dosyalar: yeni `src/acis/{decrypt,sat,tess}.js`, **[SICAK: src/view3d.js]** yerine `registerView3dProvider` (kernel3d'den gelir; view3d.js'e yalnız POLYFACE için küçük bir dal gerekirse eklenir), `src/geometry.js` (polyface köşe listesi), `src/parser.worker.js` (ACIS verisini passthrough'tan alır), `tests/acis.test.js`.
- Algoritma: ezdxf `acis/*.py` ve `crypt.py` (MIT) yapısı atıfla JS'e uyarlanır; yüzey türleri: plane, cone (silindir dahil), sphere, torus; spline yüzeyler **sayılır ve bildirilir**, çizilmez.
- Bağımlılık: kernel3d (`registerView3dProvider`; 3A'da biter, birim 3C'de).
- Kabul: ezdxf örnek SAT (küp, silindir, küre, delikli plaka) üçgen alanı analitik alanın ±%1'i; şifreli DXF ACIS verisi çözülür; desteklenmeyen yüzey sayısı rapor satırında; POLYFACE (flag 64) ve M×N mesh (flag 16) 3B'de görünür.
- Kaynak: GEN §4 D3 "POLYFACE" ve "ACIS SAT okuma", GEN §5 ACIS satırı.

**annot — İlişkisel ölçü (DIMASSOC/DIMREASSOCIATE) + MLEADER** (11 g)
- Dosyalar: yeni `src/dimassoc.js`, `src/mleader.js`, `src/ext/annot.js` (DIMREASSOCIATE, DIMDISASSOCIATE, MLEADER, MLEADERSTYLE, DEVREBALON); **[SICAK: src/editor.js]** (not aracı), **[SICAK: src/document.js]** (değişiklik olayında ilişkili ölçüyü yeniden hesaplama), `src/modify.js`, `src/gripedit.js`, **[SICAK: src/dxf2004.js]** (varsayılan LEADER+MTEXT patlatma korunur; isteğe bağlı native MLEADER), `tests/dimassoc.test.js`, `tests/mleader.test.js`.
- Algoritma: ilişkisel taramanın (`src/hatchassoc.js`) değişiklik olayı → yeniden kurma deseni örnek alınır; ölçü tanım noktası → `{uid, snap:'end'|'mid'|'cen'|'int', param}`; değişiklikte yeniden çözüm, çözülemezse "kopuk" (turuncu işaret + `OLCU.KOPUK` bulgusu). MLEADER: ezdxf `mleader.py` (MIT) yapısı; devre balonu = blok içerikli MLEADER (devre no, kesit).
- Bağımlılık: yok (3B'de kernel3d ile document.js/dxf2004.js çakışmasın diye 3B kademesinde).
- Kabul: çizgi taşınınca/uzatılınca DIMLINEAR değeri güncellenir; nesne silinince ölçü "kopuk" olur; MLEADER DXF 2004'te LEADER+MTEXT olarak ezdxf 0 hata; native seçenekte ezdxf okur; geri al tek adım.
- Kaynak: GEN §4 D3 "İlişkisel ölçü", "MLEADER"; GEN §5 annotative/MLEADER satırı.

**dwgwrite — Deneysel DWG yazma (r2000)** (12 g)
- Dosyalar: yeni `tools/libredwg-web-build/` (çatallanmış derleme betikleri, kaynak bağlantısı), `public/wasm/libredwg-write.*` (ayrı, değiştirilebilir dosya), yeni `src/dwgwriter.worker.js`, `src/ext/dwgout.js` (KAYDET menüsünde "DWG (deneysel)"), `tests/dwgwrite.test.js`. `dxf2004.js`'e dokunmaz.
- Algoritma: VoltCAD'in DXF 2004 çıktısı → LibreDWG `dxf_read` → `dwg_write` (R2000) → aynı WASM ile yeniden okuma → nesne sayısı/tür/katman/blok/handle karşılaştırması → fark raporu ("deneysel" uyarısıyla). LibreDWG (GPL-3.0+): çatal kaynak ve betikler yayımlanır, düzeltmeler upstream'e gönderilir.
- Bağımlılık: annot (3B) ve kernel3d (3A) (yeni türlerin DXF eşlemesi bitmiş olsun diye; yazıcı DXF üzerinden çalıştığı için kod bağımlılığı yok). Bu yüzden 3D değil 3C kademesindedir.
- Kabul: test dosya setinde (çizgi, yay, polyline, blok+ATTRIB, katman, MTEXT, DIMENSION patlatılmış, HATCH) yeniden okumada nesne sayıları eşit; ODA File Converter yerel test aracı olarak (dağıtılmaz) açabiliyor olmalı — CI'da değil, el ile; varsayılan kayıt biçimi DXF 2004 kalır.
- Kaynak: GEN §4 D3 "DWG yazma (deneysel, r2000)", GEN §5 DWG satırı, GEN §6-4.

**ifcin — IFC içe aktarma: mimari altlık, kat kesiti, IfcSpace → oda modeli** (10 g)
- Dosyalar: yeni `src/ifc/{loader,worker,spaces}.js`, `src/ext/ifc.js` (IFCAL / IFCIMPORT, kat seçimi), `package.json` (web-ifc), `tests/ifc-import.test.js` (küçük örnek IFC fikstürü, kendi üretimimiz). 3B gösterim `registerView3dProvider` ile; IfcSpace odaları mevcut `registerRoomProvider` ile verilir (`src/light/room.js`'e dokunmaz).
- Algoritma: web-ifc (MPL-2.0, değiştirilmeden bağımlılık) işçide; kat kesiti = bvhcommon düzlem–mesh kesişimi (z = kat kotu + 1 m) → 2B polyline altlık (`IFC-*` katmanları, kilitli); IfcSpace ayak izi + yükseklik → `buildRoom` girdisi (ρ varsayılanları).
- Bağımlılık: bvhcommon (düzlem kesişimi), kernel3d (görüntü sağlayıcı). section3d'ye gerek yok: kat kesiti kapaklı kesit yüzü istemez, yalnız kesişim çizgisi ister. Bu yüzden 3B kademesindedir.
- Kabul: örnek IFC'de mahal sayısı ve alanları (IfcQuantityArea varsa onunla ±%1); kat kesitinde duvar çizgileri; IfcSpace'ten oluşturulan oda ile UF/radyozite çalışır; 50 MB IFC'de arayüz donmaz (işçi).
- Kaynak: GEN §4 D3 "IFC içe aktarma", DA §8.2 "IFC içe aktarma (kat kesiti + federasyon)".

**ifcout — IFC4 dışa aktarma (elektrik nesneleri + mahaller) + IDS doğrulama** (12 g)
- Dosyalar: yeni `src/ifc/{export,psets,ids}.js`, `src/ext/ifc.js` (IFCVER / IFCEXPORT), `tools/validate/ids/` (IfcOpenShell `ifctester` ile Python doğrulama, yalnız geliştirici), `tests/ifc-export.test.js`.
- Algoritma: web-ifc yazma API'si; eşleme: armatür → IfcLightFixture, priz/anahtar → IfcOutlet/IfcSwitchingDevice, pano → IfcElectricDistributionBoard, koruma → IfcProtectiveDevice, kablo → IfcCableSegment, tava → IfcCableCarrierSegment, mahal → IfcSpace; VSOLID → IfcTriangulatedFaceSet; Pset_* + `Pset_VoltCAD` (devre, DT, katalog). IDS şeması (buildingSMART, CC BY-ND) yalnız okunur.
- Bağımlılık: ifcin (3B; ortak yükleyici), kernel3d, sweeptray (3C; tava geometrisi). 3D kademesindedir.
- Kabul: dışa aktarılan dosya web-ifc ile yeniden açılır, nesne sayıları eşit; örnek IDS (armatürde `Pset_LightFixtureTypeCommon` var) ifctester'da geçer; GlobalId UID'den deterministik (aynı çizim → aynı GUID).
- Kaynak: GEN §4 D3 "IFC4 dışa aktarma + IDS", DA §8.2, GEN §5 BIM satırı.

**blockify — BLOKLAŞTIR: patlatılmış sembolleri INSERT'e çevirme** (5 g)
- Dosyalar: yeni `src/blockify.js`, `src/ext/blockify.js` (BLOKLASTIR / BLOCKIFY), `tests/blockify.test.js`.
- Algoritma: örnek seçimden dönüşümden bağımsız imza (kenar boyu histogramı, açı dizisi, merkezden uzaklık momentleri) + aday kümeler için 2B Kabsch/Procrustes (yansıma dahil) + tolerans; yakın TEXT → ATTRIB; önizlemede eşleşenler renkli; tek geri alma.
- Bağımlılık: yok.
- Kabul: 36 sembolün döndürülmüş/ölçeklenmiş/aynalanmış 200 kopyasında %100 bulma, 0 yanlış eşleşme (sentetik fikstür); kısmen silinmiş sembol eşleşmez ve "şüpheli" listesine düşer.
- Kaynak: GEN §4 D3 "BLOCKIFY", GEN §5 Smart Blocks satırı.

### 2.2 Güç sistemleri

**unbal1 — Dengesiz 3 faz yük akışı, aşama 1 (radyal, abc)** (10 g)
- Dosyalar: yeni `src/net/unbal.js` (ileri-geri süpürme), `src/net/linecalc.js` (Carson + Kron, kablo dizilimi → Zabc), `src/ext/unbal.js` (DENGESIZAKIS), **[SICAK: src/net/model.js]** (faz bağlantısı `phases:'abc'|'a'|…`, hat geometrisi alanı), `tests/unbal.test.js`, `tools/validate/unbal/` (OpenDSS referans sonuçları sabit veri).
- Algoritma: BFS ileri-geri süpürme (Kersting yöntemi), değiştirilmiş Carson denklemleri, Kron indirgemesi; tek fazlı yükler, nötr akımı, gerilim dengesizliği (VUF = |V2|/|V1|).
- Bağımlılık: yok (2e-3 çözücüsü hazır).
- Kabul: IEEE 4 düğüm (Y-Y dengeli/dengesiz) ve IEEE 13 düğüm fiderinde düğüm gerilimleri yayımlanmış sonuçlarla ±%0,5 (OpenDSS BSD-3 oracle, sonuçlar `tests/fixtures`'ta sabit); dengeli durumda mevcut yük akışıyla aynı sonuç.
- Kaynak: DA §8.2 "Dengesiz 3 faz akış, aşama 1".

**earthlp — Topraklama yöntem profili (EN 50522 / TR Topraklamalar Yönetmeliği) + IEC 62305-2 yıldırım risk analizi** (8 g)
- Dosyalar: yeni `src/earthing/method.js` (tek yöntem seçimi), `data/regs/earthing/{en50522,tr-topraklama}.json` (UTp(tf) eğrisi **kullanıcı doğrulamalı** veri, `{surum, kaynak_madde, kullanici_dogruladi}`), `src/earthgrid.js` (GPR zaten var; elle girilen tek `UTp` değeri profilden tf'ye göre okunan eğriyle değiştirilir, r çarpanı eklenir; elle değer geriye uyumlu kalır), yeni `src/lightning/risk.js`, `src/ext/lightning.js` (YILDIRIMRISK sekmesi), `tests/earthing-method.test.js`, `tests/lprisk.test.js`.
- Algoritma: EN 50522 Ek: UE = r·IE·ZE, UTp(tf) eğri enterpolasyonu (log-log); IEC 62305-2: R1 = RA+RB+RC+RM+RU+RV+RW+RZ, NX = NG·AD·CD·10⁻⁶ vb.; LPS sınıfı sonucu `lightning.js`'e ve FV SPD (`pv/spd.js`) seçimine aktarılır.
- Bağımlılık: yok.
- Kabul: standarttaki örnek bina için RA, RB, R1 değerleri belgedeki örnekle ±%2 (girdiler test dosyasında; metin gömülmez); profil değiştirilince UTp kaynağı raporda yazılır; doğrulanmamış eğri kullanılırsa `TOPRAK.VERI` bulgusu.
- Kaynak: DA §8.2 "EN 50522 … TR profili", DA §8.3 "Yıldırım risk analizi".

**dcsys — IEC 61660-1 DC kısa devre + DC ark + UPS/akü boyutlandırma** (12 g)
- Dosyalar: yeni `src/dc/{sc61660,battery,ups,ventilation}.js`, `src/arcflash/dcarc.js`, `src/ext/dcsys.js` (DCKISADEVRE, AKUBOYUT), **[SICAK: src/catalog.js]** (akü/redresör tip alanları), `tests/dc61660.test.js`, `tests/battery.test.js`.
- Algoritma: IEC 61660-1 akü + redresör kaynak eğrileri (ip, tp, Ik, τ1, τ2) ve toplama; DC ark: Doan (Iarc = 0,5·Ibf, "muhafazakâr yaklaşım" etiketi), Stokes-Oppenlander isteğe bağlı; akü: IEEE 485 (kurşun asit) / IEEE 1115 (Ni-Cd) görev çevrimi yöntemi, sıcaklık/yaşlanma/tasarım payı; IEC 62485-2 havalandırma Q = 0,05·n·Igas·Crt·10⁻³ m³/h; IEC 62040-3 UPS özerklik.
- Bağımlılık: yok.
- Kabul: IEC 61660-2 örnek değerleriyle ±%3 (girdiler testte); IEEE 485 örnek görev çevriminde hücre boyutu aynı kategori; havalandırma formülü elle hesaplanan değere eşit; DC ark sonucu rapor etiketinde "yöntem: Doan" yazılı.
- Kaynak: DA §8.2 "IEC 61660-1 DC kısa devre + DC ark + UPS/akü".

**motordyn — Dinamik motor hızlanması + gerilim dalgalanması (flicker)** (10 g)
- Dosyalar: `src/net/motorstart.js` (genişletme), yeni `src/net/motordyn.js`, `src/net/flicker.js`, `src/ext/motorstart.js` (DINAMIKKALKIS, FLICKER sekmeleri), `tests/motordyn.test.js`, `tests/flicker.test.js`.
- Algoritma: J·dω/dt = Tm(s,U) − TL(ω); Tm çift kafes eşdeğer devresinden ya da üretici moment eğrisinden, U(t) ağdan her adımda (2e-3 çözücü), RK4; flicker: IEC 61000-3-3 analitik yöntem tf = 2,3·(F·dmax)^3,2, Pst = (Σtf/Tp)^(1/3,2); IEC 61000-3-7 Plt toplama.
- Bağımlılık: yok.
- Kabul: sabit gerilimli tek makinede kalkış süresi analitik ∫J/(Tm−TL)dω ile ±%1; kalkış başında ΔU statik kalkışla (2e-5) aynı; Pst örnek (dmax %3, saatte 10 kalkış) elle hesaplanan değere eşit.
- Kaynak: DA §8.2 "Dinamik motor hızlanması", DA §8.3 "Gerilim dalgalanması / flicker".

**busbar — IEC 60865-1 kısa devre kuvvetleri + bara kanalı (S12) + yangın dayanımı (S13)** (9 g)
- Dosyalar: yeni `src/busbar-calc.js` (kuvvet, gerilme, rezonans), `src/net/busway.js` (bara kanalı dalı: R, X, ΔU, Ik, ampasite girdi), `src/rules/fire.js` (acil devrelerde yangına dayanıklı kablo/bara sınıfı), **[SICAK: src/net/model.js]** (dal tipi `busway`), `src/thermal.js` (bara verisi paylaşımı), `tests/busbar60865.test.js`, `tests/busway.test.js`.
- Algoritma: Fm3 = (μ0/2π)·(√3/2)·ip²·l/am; σm = Vσ·Vr·β·Fm/(8Z) ve izin σ ≤ q·Rp0,2; doğal frekans kontrolü (Vσ, Vr seçimi); bara kanalı empedansı katalogdan (kullanıcı verisi); yangın: acil/yangın yüklerinde kablo `fireClass` (ör. PH/E dayanım süresi) proje kuralıyla karşılaştırılır.
- Bağımlılık: yok.
- Kabul: IEC 60865-2 örnek hesabıyla ±%2; cabinet.js Ipk/Icw alanından ip alınır; bara kanalında ΔU kabloyla aynı bağıntıdan; acil aydınlatma devresinde sınıfsız kablo `YANGIN.KABLO` hatası.
- Kaynak: SE §5.3 S12, S13, S26; DA §8.3 "Kısa devre kuvvetleri".

**thermeq — OG kablo ampasitesi (IEC 60287) + trafo ısıl yaşlanma (IEC 60076-7)** (12 g)
- Dosyalar: yeni `src/mvcable/iec60287.js` (R_ac, ys/yp, Wd, T1–T4, toprak/boru/hava), `src/net/txaging.js`, `src/ext/thermeq.js` (OGKABLO, TRAFOYASLANMA), `src/net/sources.js` (kayıp verisi paylaşımı), `data/mvcable/*.json` (örnek kablo yapıları **kurgusal**), `tests/iec60287.test.js`, `tests/txaging.test.js`.
- Algoritma: IEC 60287-1-1 / -2-1 sürekli akım I = √[(Δθ − Wd(0,5T1+n(T2+T3+T4)))/(R·T1 + nR(1+λ1)T2 + nR(1+λ1+λ2)(T3+T4))]; Neher-McGrath karşılaştırma; IEC 60076-7 fark denklemleri (yağ üst, sıcak nokta), göreli yaşlanma V = 2^((θh−98)/6) (termik iyileştirilmemiş kâğıt) ve exp ifadesi (iyileştirilmiş), 24 saat yük çevrimi.
- Bağımlılık: yok.
- Kabul: CIGRE TB 880 / literatür örnek vakasında (girdiler testte) ±%3; IEC 60076-7 Ek örnek yük çevriminde sıcak nokta ±2 K; OG devresinde IEC 60364 tablosu kullanılmaya çalışılırsa `OG.AMPASITE` uyarısı.
- Kaynak: DA §8.3 "OG kablo ampasitesi", "Trafo yüklenmesi ve ısıl yaşlanma".

**atex — Tehlikeli bölge sınıflandırması ve Ex ekipman denetimi** (6 g)
- Dosyalar: yeni `src/atex.js`, `src/ext/atex.js` (EXBOLGE, EXLISTE), `src/rules/atex.js`, `data/atex/patterns.json` (kendi tarama desenlerimiz), **[SICAK: src/catalog.js]** (EPL, grup, T sınıfı alanları), `tests/atex.test.js`.
- Algoritma: salım kaynağı → bölge (0/1/2, 20/21/22) yarıçapı **proje girdisi** (IEC 60079-10-1 hesap yöntemi gömülmez; isteğe bağlı basitleştirilmiş tahmin "doğrulanmalı" etiketli); bölge çokgeni BOUNDARY/offset2d ile; bölge içindeki cihazın EPL ≥ gerekli EPL, gaz grubu IIA/IIB/IIC, T sınıfı ≤ tutuşma sıcaklığı kuralları; Ex ekipman listesi raporu.
- Bağımlılık: yok (catalog.js çakışması yüzünden dcsys ile ayrı kademede).
- Kabul: Bölge 1'deki Gb olmayan armatür `EX.EPL` hatası; IIC gazında IIB cihaz hata; T4 cihaz 135 °C altı tutuşmada hata; bölge çizimi DXF'te tarama + katman `EX-BOLGE-1`.
- Kaynak: DA §8.3 "Tehlikeli bölge sınıflandırması".

**faultsim — Arıza simülasyonu ve seçicilik canlandırması (S10)** (5 g)
- Dosyalar: yeni `src/net/faultsim.js`, `src/ext/faultsim.js` (ARIZASIM), `tests/faultsim.test.js`. `src/net/opmodes.js` (`energize`) ve `src/netgraph.js` yalnız okunur; enerjisiz bölge kaplaması mevcut ETKI kaplamasından (`src/ext/impact.js`) yeniden kullanılır.
- Algoritma: seçilen düğümde Ik3/Ik1 (mevcut sc), yol üzerindeki koruma cihazlarının TCC açma süreleri (`src/tcc`, seçicilik için mevcut `src/tcc/coord.js`), ilk açan → `energize()` ile enerjisiz kalan yükler; seçici değilse kaçak açma uyarısı; sıra zaman çizelgesi.
- Bağımlılık: yok.
- Kabul: 3 kademeli örnek ağda en yakın koruma açar, üst kademe açmaz (seçici); bilinçli bozulmuş ayarda üst kademe de açar ve `ARIZA.SECICILIK` bulgusu; enerjisiz yük listesi ETKI ile aynı.
- Kaynak: SE §5.3 S10.

**vfdload — Sürücülü motor (VFD) yük tipi (S19 kalanı)** (3 g)
- Not: İlk taslaktaki "vfdcomp" biriminin S14 yarısı (bara kompanzasyonu, şönt kondansatör, rezonans h ≈ √(Sk/Qc), detuned p%) Dalga 2'de yapıldı (§0); yeniden yazılmaz. VFD kalkış yöntemi de `motorstart.js`'te var.
- Dosyalar: **[SICAK: src/net/model.js]** (yük tipi `vfd`: giriş PF, varsayılan spektrum anahtarı; devrede kalkış yöntemi `VFD` ya da koruma yük tipi `vfd` ise otomatik), `src/net/harmflow.js` (spektrumu atanmamış `vfd` yükü varsayılan 6 darbeli spektrumla harmonik kaynağı olur, "teori" etiketiyle), `src/net/motorstart.js` (kalkış yöntemi model yük tipinden okunur), `tests/vfdload.test.js`. `catalog.js`'e dokunmaz (değerler yük satırında).
- Algoritma: yük akışında P, Q = P·tan(acos PF_in); harmflow'da mevcut `resolveSpectrum` yolu; mevcut kompanzasyon rezonans uyarıları değişmeden çalışır.
- Bağımlılık: yok (unbal1 3A'da, busbar 3B'de net/model.js'i yazdığı için 3C kademesinde).
- Kabul: `vfd` yükünde statik kalkış ΔU'su VFD yöntemiyle (≈ k·In) hesaplanır, DOL kalkış akımı kullanılmaz; spektrumsuz `vfd` yükü harmonik akışta kaynak olarak görünür; eski projeler (tip alanı yok) aynı sonucu verir.
- Kaynak: SE §5.3 S19 (S14 için §0).

**agtasarim — Ağ görünümleri + mod paftaları (S21) + belge CSV (S22 kalanı) + AGTASARIM sihirbazı (S23)** (9 g)
- Dosyalar: yeni `src/net/views.js` (işletme modu başına tek hat paftası üretimi), `src/ext/agtasarim.js` (AGTASARIM adımları: kaynak → ana pano → besleme → BOYUTLANDIR → rapor), `src/export/net/doccsv.js`, **[SICAK: src/net/model.js]** (yalnız okuma API'si; yazma yok), `tests/agtasarim.test.js`.
- Algoritma: mevcut ağ modelinden otomatik yerleşim (katmanlı ağaç, Sugiyama benzeri basit sıralama); mod paftası = aynı ağ, `opmodes` anahtar durumları ve renkler; sihirbaz her adımda `applyOps` dry-run önizlemesi.
- Bağımlılık: faultsim (3C), vfdload (3C), busbar (3B), unbal1 (3A) (sihirbaz bunların sonuçlarını raporlar). 3D kademesindedir.
- Kabul: 2 modlu örnek ağda 2 pafta, anahtar durumları doğru; sihirbazla oluşturulan ağın BOYUTLANDIR sonucu elle kurulan ağla aynı; CSV başlıkları belgelenmiş şemaya uyar.
- Kaynak: SE §5.3 S21, S22, S23.

**budget — Teknik şartname (S25 kalanı) + fiyat listesi XLSX/PDF içe aktarma** (6 g)
- Not: Metraj → poz eşleme, keşif/maliyet özeti (MALIYET), CSV fiyat listesi ve hakediş Dalga 2'de var (§0); yeni poz/keşif modülü yazılmaz, KESIF komutu eklenmez.
- Dosyalar: yeni `src/spec/sartname.js`, `forms/sartname/*.vform` (kendi şablonlarımız; rapor kaynağı mevcut `registerReportSource` ile, `reports.js`'e dokunmaz), `src/prices.js` (mevcut `parsePriceList`'e satır dizisi girişi + sütun eşleme sihirbazı; XLSX `xlsx.js readWorkbook` ile salt okunur), yeni `src/prices-pdf.js` (pdf.js metin parçalarından tablo sezgisi; `src/pdfimport2.js` metin çıkarma yardımcıları yeniden kullanılır), `src/ext/budget.js` (SARTNAME, FIYATAL), `tests/budget.test.js`. `boqcost.js` yalnız okunur.
- Algoritma: şartname = şablon + boqcost kalemleri + katalog niteliklerinden teknik metin; PDF tablolarında satır/sütun kümeleme (x-y aralık histogramı); Bakanlık birim fiyatları **kullanıcı içe aktarır, dağıtılmaz**.
- Bağımlılık: yok.
- Kabul: örnek fiyat listesi XLSX ve PDF'ten (kendi ürettiğimiz) %100 satır, CSV yoluyla aynı `parsePriceList` sonucu; şartname çıktısında eşlenmiş her kalemde poz no ve katalog niteliği; eşlenmemiş kalem uyarı satırı.
- Kaynak: SE §5.3 S25; DA §8.2 "Fiyat listesi PDF/XLSX içe aktarma".

### 2.3 Şema, pano, PLC, tablo

**vmac — `.vmac` makro/şablon biçimi ve kütüphanesi (E11)** (8 g)
- Dosyalar: yeni `src/macros.js` (biçim, yer tutucular, varyantlar, değer setleri), `src/ext/macros.js` (MAKROKAYDET, MAKROYERLES), `docs/formats/vmac.md`, `data/macros/generic/*.vmac` (kendi örneklerimiz: DOL yolverme, Y/Δ, priz devresi), `tests/macros.test.js`.
- Algoritma: seçili nesneler + cihaz/işlev + bağlantı uçları → JSON (uid'ler göreli, DT yer tutucu `{=-K?}`); yerleştirmede refdes yeniden numaralama ve schemnet bağlantısı; varyant = aynı makronun görünüş seti.
- Bağımlılık: yok.
- Kabul: makro kaydet → yerleştir → schemnet potansiyelleri özgün şemayla eş yapıda; iki kez yerleştirmede DT çakışmaz (-K1, -K2); `.vmac` sürüm alanı ve göç fonksiyonu.
- Kaynak: SE §5.3 E11.

**schemgen — SEMAURET: ağ/devre modelinden şema sayfası üretimi (E20)** (8 g)
- Dosyalar: yeni `src/schemgen.js`, `src/ext/schemgen.js` (SEMAURET), **[SICAK: src/symbols.js]** (eksik IEC 60617 sembolleri), `tests/schemgen.test.js`.
- Algoritma: devre/motor listesi → makro seçimi (kural tablosu: yük tipi + güç → DOL/Y-Δ/VFD) → sayfa ızgarasına yerleştirme (sütun doluluğu, kesinti noktaları) → çapraz referans güncelleme; tek geri alma.
- Bağımlılık: vmac.
- Kabul: 6 motorlu örnekten 3 sayfa, kesinti noktaları eşli, CAPRAZREF bulgusu yok; yeniden çalıştırmada elle değiştirilmiş sayfa korunur ("kilitli sayfa").
- Kaynak: SE §5.3 E20.

**eplanrules — Cihaz seçimi (E12) + şema kuralları (E13) + revizyon yönetimi (E14)** (9 g)
- Dosyalar: yeni `src/devselect.js`, `src/schemrules.js` (genişletme), `src/rules/erc-matrix.json`, `src/revisions.js`, `src/titleblock.js` (revizyon tablosu FIELD'ları), **[SICAK: src/catalog.js]** (seçim sorgusu), `src/ext/eplanrules.js` (CIHAZSEC, SEMADENETIM, REVIZYON), `tests/devselect.test.js`, `tests/revisions.test.js`.
- Algoritma: işlev gereksinimi (In, Icu, kutup, bobin gerilimi, kontak sayısı) → katalog filtresi + sıralama; ERC pin tipi matrisi (KiCad fikri, GPL-2+ yalnız fikir); revizyon: adlandırılmış sürüm + KARŞILAŞTIR farkından değişiklik listesi, revizyon bulutu, antet satırı.
- Bağımlılık: yok.
- Kabul: 3 kutuplu 16 A işlev için yalnız uygun katalog kayıtları listelenir; iki çıkışın kısa devre edildiği şemada `ERC.CIKISCIKIS` hatası; revizyon tamamlandığında antette yeni satır ve fark listesi PDF'te.
- Kaynak: SE §5.3 E12, E13, E14.

**vwire — Sanal kablolama (P4) + tel listesi (P6)** (11 g)
- Dosyalar: yeni `src/cabinet/vwire.js` (kanal/ray güzergâh grafiği, uç koordinatları), `src/ext/vwire.js` (SANALKABLO, TELLISTESI), **[SICAK: src/cabinet.js]** (uç konumu ve kanal geometrisi API'si), `wirelist` rapor kaynağı (`registerReportSource` ile; `reports.js`'e dokunmaz), `tests/vwire.test.js`.
- Algoritma: 2,5B pano: kablo kanalları ve ray kenarları bir grafiktir; schemnet bağlantısı (uç → uç) için Dijkstra en kısa yol + giriş/çıkış payı + kıvrım payı; tel boyu, kesit, renk, yüksük, uç tipi; sanal tel kaplaması.
- Bağımlılık: yok.
- Kabul: örnek panoda 40 telin boyu elle ölçülen yolla ±1 mm; kanalı olmayan uç `TEL.YOL` uyarısı; tel listesi XLSX ve PDF.
- Kaynak: SE §5.3 P4, P6.

**cabcheck — Pano çakışma (P3) + kanal doluluğu (P5) + ısıl entegrasyon (P11/S28)** (6 g)
- Dosyalar: `src/cabinet.js` **[SICAK]**, yeni `src/cabinet/checks.js`, `src/thermal.js` (katalog Pv + cihaz yüksekliği), `src/rules/cabinet.js`, `tests/cabcheck.test.js`.
- Algoritma: 2,5B AABB + derinlik çakışması (kapı, plaka, cihaz); kanal doluluğu = Σ tel dış kesiti / kanal iç kesiti (vwire güzergâhlarından; sınır proje girdisi, "doğrulanmalı"); IEC TR 60890 hesabına katalog Pv'leri otomatik girer.
- Bağımlılık: vwire.
- Kabul: kapı arkası derinliği aşan cihaz `PANO.CAKISMA`; %60 dolu kanal (sınır %50) uyarı; ısıl hesapta Pv toplamı katalogdan gelenle aynı.
- Kaynak: SE §5.3 P3, P5, P11/S28.

**cabviews — Pano 2B/3B görünüşleri (P9/P10) + NC delik/kesim DXF'i (P8)** (8 g)
- Dosyalar: yeni `src/cabinet/views.js`, `src/cabinet/ncdxf.js`, `src/ext/cabviews.js` (PANOGORUNUS, PANO3B, DELIKDXF), `src/cabinet.js` **[SICAK]** (salt okuma), 3B için `registerView3dProvider` + VSOLID kutular, `tests/cabviews.test.js`.
- Algoritma: cihaz kutuları (katalog `mech.footprint`, derinlik) → ön/yan görünüş + ölçü; 3B: kernel3d kutuları; NC DXF: kapı/plaka kesimleri ve delikler ayrı katmanlarda (`NC-KESIM`, `NC-DELIK-Ø`), **G-code üretilmez**.
- Bağımlılık: kernel3d, cabcheck.
- Kabul: ön görünüş ölçüleri cabinet modeliyle aynı; DXF delik sayısı ve çapları beklenen; 3B'de kutu sayısı = cihaz sayısı.
- Kaynak: SE §5.3 P8, P9, P10.

**plcpages — PLC kart sayfaları + tablodan geri okuma (reconcile) + alarm listesi + SCADA mimik SVG** (11 g)
- Dosyalar: `src/plc.js`, yeni `src/plc/{pages,reconcile,alarms,mimic}.js`, `src/ext/plc.js`, `tests/plcpages.test.js`.
- Algoritma: kart/kanal sayfaları SEMAURET makrolarıyla; reconcile: XLSX atama listesi ↔ model UID farkı, `applyOps` dry-run; alarm listesi kural tablosundan (sinyal tipi → alarm); mimik: tek hat/proses akışından sade SVG (etiketler tag adlarıyla).
- Bağımlılık: schemgen (3B), vmac (3A).
- Kabul: 32 kanallı kart için 2 sayfa, kanal adresleri atama listesiyle aynı; tabloda değiştirilen 3 tag reconcile'da 3 fark; SVG geçerli ve tag sayısı eşit.
- Kaynak: DA §8.2 "PLC kart sayfaları + PLCopen XML + tag XML + reconcile + alarm listesi + SCADA mimik SVG", `docs/features/plc.md` Sınırlamalar.

**formula — Formül motoru (ızgara katmanı)** (12 g)
- Dosyalar: yeni `src/formula/{lexer,parser,eval,deps,functions}.js`, `src/ui/grid.js` (formül hücresi), `src/ext/datagrid.js`, `src/xlsx.js` (formülü XLSX'e yazma), `tests/formula.test.js`.
- Algoritma: Pratt ayrıştırıcı, `eval` yok; bağımlılık grafiği + topolojik yeniden hesap + döngü tespiti; Türkçe ve İngilizce işlev adları (TOPLA/SUM, EĞER/IF, DÜŞEYARA/VLOOKUP, YUVARLA/ROUND …); hücre başvurusu ve nesne özelliği başvurusu (`=[Devre.Ib]*1,25`). Alternatif olarak HyperFormula (GPL-3.0, uyumlu) değerlendirildi; paket boyutu ve Türkçe işlev adları için kendi motorumuz önerilir.
- Bağımlılık: yok.
- Kabul: 200 işlev test vektörü (Excel sonuçlarıyla); 10⁴ hücrelik zincirde tek değişiklik < 50 ms; döngü `#DÖNGÜ!` hatası; XLSX'e yazılan formül Excel/LibreOffice'te aynı sonucu verir.
- Kaynak: DA §8.2 "Formül motoru (ızgara katmanı)", `docs/features/datagrid.md`.

### 2.4 GES

**pvweather — İklim verisi, ayrıştırma, transpozisyon, ufuk** (8 g)
- Dosyalar: yeni `src/pv/{weather,decomp,transpose,horizon,iam}.js`, `tests/pvweather.test.js`.
- Algoritma: EPW, PVGIS TMY CSV ve kullanıcı CSV okuyucu (veri kullanıcı indirir; dağıtılmaz); Erbs ayrıştırma; Perez 1990 ve Hay-Davies transpozisyonu; ufuk profili (PVGIS ufuk CSV / elle) ile direkt bileşen maskesi; IAM (ASHRAE/Martin-Ruiz). pvlib-python (BSD-3) algoritmaları atıfla port edilir; test vektörleri pvlib'den.
- Bağımlılık: yok (`src/pv/sun.js` var).
- Kabul: pvlib test vektörlerinde POA ışınımı ±%0,5; ufuk 10° iken alçak güneş saatlerinde direkt bileşen 0.
- Kaynak: DA §8.2 "GES verim motoru (hava, transpozisyon …) + ufuk".

**pvyield — Yıllık verim motoru + kayıp zinciri + öz tüketim + rapor** (10 g)
- Dosyalar: yeni `src/pv/{yield,celltemp,dcmodel,inverter,selfuse,yieldreport}.js`, `src/ext/pvyield.js` (GESVERIM), `tests/pvyield.test.js`.
- Algoritma: hücre sıcaklığı (Faiman / PVsyst Uc-Uv), DC model (PAN'dan tek diyot De Soto ya da PVWatts), evirici verim eğrisi (OND), kayıp zinciri (kirlenme, uyumsuzluk, DC/AC kablo — `pv/dccable.js` sonuçları, trafo), PR; öz tüketim = saatlik yük profili CSV ile min(üretim, tüketim); sıra gölgesi için `rowshade.js` kayıp tablosu.
- Bağımlılık: pvweather.
- Kabul: pvlib PVWatts referans vakasında yıllık kWh ±%1; kayıp şelalesi toplamı DC→AC farkına eşit; öz tüketim oranı elle hesaplanan küçük örnekle aynı.
- Kaynak: DA §8.2 "GES verim motoru … öz tüketim", `docs/features/pvelec.md` ("yıllık enerji kaybı Dalga 3").

**pvcomm — FV topraklama/eşpotansiyel + IEC 62446-1 devreye alma formları** (6 g)
- Dosyalar: yeni `src/pv/{earthing,commissioning}.js`, `forms/pv/*.vform`, `src/ext/pvelec.js`, `tests/pvcomm.test.js`.
- Algoritma: çerçeve eşpotansiyel ve fonksiyonel topraklama kontrolleri (earthlp yöntem modülünü kullanır); IEC 62446-1 Kategori 1 test listesi: beklenen Voc/Isc'nin ölçüm koşuluna (sıcaklık, ışınım) dönüştürülmesi, yalıtım direnci sınırları proje girdisi; boş/dolu form PDF ve XLSX.
- Bağımlılık: earthlp.
- Kabul: string başına beklenen Voc(T) STRING modülüyle aynı; formda her string satırı; ölçüm girilince sapma > %5 `FV.TEST` uyarısı.
- Kaynak: DA §8.2 "FV topraklama + IEC 62446-1 formları".

### 2.5 Aydınlatma

**lightauto — Otomatik genel ve acil armatür yerleşimi (ARMYERLES) + EN 50172 akü/belgeler + TR yangın yönetmeliği acil aydınlatma profili** (8 g)
- Not: Lümen yöntemi ve ızgara yerleşimi `src/lighting.js` (`lumenCalc`, `gridLayout`) ve `room.js lumenFromRoom`'da var (§0); yeniden yazılmaz, ARMYERLES bunları çağırır.
- Dosyalar: yeni `src/light/autolayout.js` (doğrulama döngüsü + SHR sınırı; hesap çekirdeği `lighting.js`), `src/light/emerg-auto.js`, `src/ext/lightauto.js` (ARMYERLES, ACILYERLES, ACILBELGE), `src/light/emergency.js` (yalnız dışa açılan yardımcılar), `data/regs/emergency/tr-yangin.json` (Binaların Yangından Korunması Hakkında Yönetmelik acil aydınlatma maddeleri; **kullanıcı doğrulamalı** `{surum, kaynak_madde, kullanici_dogruladi}`; DR §7.2 "TR profili"), `forms/emergency/*.vform` (test kayıt defteri; rapor kaynağı `registerReportSource` ile), `tests/lightauto.test.js`.
- Algoritma: lümen yöntemi n = Ēm·A/(Φ·UF·MF) (`lumenCalc`), UF oda indeksinden (radyozite/UF tablosu); ızgara SHR ≤ üretici değeri, kenar payı yarım aralık; sonra doğrudan hesapla doğrulama ve gerekirse ±1 sıra; acil: kaçış yolu boyunca EN 1838 aralık kontrolüyle açgözlü yerleştirme + yön değişimi/kapı/yangın donanımı noktaları; EN 50172 özerklik ve test periyotları (değerler kullanıcı doğrulamalı JSON).
- Bağımlılık: yok.
- Kabul: 10×8 m ofiste 500 lx hedefinde hesaplanan Ēm ≥ hedef ve U0 ≥ 0,6; kaçış yolunda yerleşim sonrası EN 1838 bulgusu 0; belge PDF'inde armatür listesi ve test tablosu.
- Kaynak: DR §7.2 (2e satırları: "Otomatik yerleşim (ARMYERLES)", "Acil akü / EN 50172 belgeleri + otomatik acil yerleşim").

**outdoor — EN 12464-2 dış alan + GR + CIE 150 ışık kirliliği** (8 g)
- Dosyalar: yeni `src/light/outdoor.js`, `src/light/obtrusive.js`, `src/rules/en12464-2.json` (kullanıcı doğrulamalı), `src/ext/outdoor.js` (DISALAN, ISIKKIRLILIGI), `tests/outdoor.test.js`.
- Algoritma: dış hesap yüzeyleri (calcsurf), GR = 27 + 24·log10(Lvl/Lve^0,9) (üs "doğrulanmalı", DR §9), CIE 150: pencerede Ev, kaynak yönünde I, ULR/yukarı akı oranı, çevre bölgesi E0–E4 (kullanıcı seçer).
- Bağımlılık: yok.
- Kabul: tek armatürlü düz alanda E noktaları illum.js ile aynı; GR örnek hesabı elle hesaplananla ±0,5; ULR 0° eğimli tam kesimli armatürde 0.
- Kaynak: DR §7.2 (2e "EN 12464-2 dış alan + GR + ışık kirliliği (CIE 150)").

---

## 3. Kademeler

Kural: bir kademedeki birimler birbirinden ve sonraki kademelerden bağımsızdır; yalnız önceki kademelere bağımlıdır. Sıcak dosyalara (view3d.js, document.js, dxf2004.js, editor.js, net/model.js, net/motorstart.js, catalog.js, cabinet.js, thermal.js, symbols.js, ext/ifc.js) aynı kademede en çok bir birim yazar; istisnalar aşağıda belirtilmiştir. Yeni kanca açmadan önce `src/ext-api.js`'teki mevcut kayıt fonksiyonlarına bakılır (§0 son satır).

### 3A — Temeller ve bağımsız hesaplar (12 birim, 104 g)

| Birim | Efor | Sıcak dosya |
|---|---|---|
| bvhcommon | 4 | `package.json`, `light/radiosity.js` |
| kernel3d | 10 | **view3d.js, document.js, dxf2004.js**, `ext-api.js`, `vcadfile.js`, `package.json` |
| unbal1 | 10 | **net/model.js** |
| earthlp | 8 | `earthgrid.js`, `ext/lightning.js`, `pv/spd.js` |
| thermeq | 12 | `net/sources.js` |
| dcsys | 12 | **catalog.js** |
| pvweather | 8 | — |
| formula | 12 | `ui/grid.js`, `ext/datagrid.js`, `xlsx.js` |
| vmac | 8 | — |
| lightauto | 8 | `light/emergency.js` |
| blockify | 5 | — |
| budget | 6 | `prices.js` (`xlsx.js` yalnız okunur) |

İstisna: `package.json` bvhcommon ve kernel3d tarafından birer bağımlılık satırıyla değişir; birleştirme önemsizdir (birleştirmede `npm install` + kilit dosyası yeniden üretilir). Rapor bölümleri/kaynakları (`dcsys`, `lightauto`, `budget`) `registerReportSection` / `registerReportSource` ile eklenir; `reports.js` ve `elreport.js` düzenlenmez.

### 3B — 3B üstyapı, açıklama, IFC girişi, şema ve ikinci hesap kolu (11 birim, 101 g)

| Birim | Efor | Bağımlılık | Sıcak dosya |
|---|---|---|---|
| section3d | 12 | kernel3d, bvhcommon | **view3d.js**, `view3d-tools.js`, `package.json` |
| annot | 11 | — | **document.js, dxf2004.js, editor.js**, `modify.js`, `gripedit.js` |
| ifcin | 10 | bvhcommon, kernel3d | `package.json` (görüntü ve oda sağlayıcılarıyla; room.js yok) |
| schemgen | 8 | vmac | **symbols.js** |
| pvyield | 10 | pvweather | — |
| pvcomm | 6 | earthlp | `ext/pvelec.js` |
| motordyn | 10 | — | `net/motorstart.js`, `ext/motorstart.js` |
| busbar | 9 | — | **net/model.js**, `thermal.js` |
| atex | 6 | — | **catalog.js** |
| vwire | 11 | — | **cabinet.js** |
| outdoor | 8 | — | — |

İstisna: `package.json` section3d (three-edge-projection) ve ifcin (web-ifc) tarafından birer satırla değişir; 3A'daki gibi birleştirilir.

### 3C — Ağır içe aktarma, DWG yazma, pano denetimi, PLC, kurallar, VFD (8 birim, 68 g)

| Birim | Efor | Bağımlılık | Sıcak dosya |
|---|---|---|---|
| sweeptray | 12 | kernel3d | `model3d.js` (görüntü sağlayıcıyla; view3d.js yok) |
| acis3d | 10 | kernel3d | **view3d.js** (yalnız gerekirse POLYFACE dalı), `parser.worker.js`, `geometry.js` |
| dwgwrite | 12 | annot, kernel3d | yeni dosyalar; `package.json` yok (WASM `public/`'te) |
| cabcheck | 6 | vwire | **cabinet.js**, `thermal.js` |
| plcpages | 11 | schemgen, vmac | `plc.js`, `ext/plc.js` |
| eplanrules | 9 | — | **catalog.js**, `titleblock.js`, `schemrules.js` |
| faultsim | 5 | — | — (`opmodes.js`, `netgraph.js`, `ext/impact.js` salt okuma) |
| vfdload | 3 | — | **net/model.js**, `net/harmflow.js`, `net/motorstart.js` |

### 3D — Bütünleştirme: IFC çıkışı, pano görünüşleri, AGTASARIM (3 birim, 29 g)

| Birim | Efor | Bağımlılık | Sıcak dosya |
|---|---|---|---|
| ifcout | 12 | ifcin, kernel3d, sweeptray | `ext/ifc.js` |
| cabviews | 8 | kernel3d, cabcheck | **cabinet.js** (salt okuma) |
| agtasarim | 9 | faultsim, vfdload, busbar, unbal1 | **net/model.js** (salt okuma) |

**Toplam ≈ 302 iş günü, 4 kademe.** Kademeler sırayla açıldığı için takvim ≈ kademe başına en uzun birim: 12 + 12 + 12 + 12 ≈ 48 iş günü (5–6 paralel geliştiriciyle ≈ 11–13 takvim haftası, birleştirme ve gözden geçirme dahil). En uzun bağımlılık zinciri: kernel3d (10) → sweeptray (12) → ifcout (12) ≈ 34 g; IFC kolu bvhcommon/kernel3d → ifcin (10) → ifcout (12); pano kolu vwire (11) → cabcheck (6) → cabviews (8) ≈ 25 g.

İlk taslağa göre kademe değişiklikleri: ifcin 3D → 3B (section3d bağımlılığı gereksizdi), dwgwrite 3D → 3C (bağımlılıkları 3B'de bitiyor), vfdcomp → vfdload 3D → 3C (catalog.js yazmıyor), ifcout ve agtasarim 3E → 3D; 3E kademesi kalktı.

Sıcak dosya özeti (kademe başına yazan birim):

| Dosya | 3A | 3B | 3C | 3D |
|---|---|---|---|---|
| `src/view3d.js` | kernel3d | section3d | acis3d (küçük) | — |
| `src/document.js` | kernel3d | annot | — | — |
| `src/dxf2004.js` | kernel3d | annot | — | — |
| `src/editor.js` | — | annot | — | — |
| `src/net/model.js` | unbal1 | busbar | vfdload | (agtasarim salt okuma) |
| `src/net/motorstart.js` | — | motordyn | vfdload | — |
| `src/catalog.js` | dcsys | atex | eplanrules | — |
| `src/cabinet.js` | — | vwire | cabcheck | (cabviews salt okuma) |
| `src/thermal.js` | — | busbar | cabcheck | — |
| `src/symbols.js` | — | schemgen | — | — |
| `src/ext-api.js` | kernel3d | — | — | — |
| `src/ext/ifc.js` | — | ifcin | — | ifcout |
| `package.json` | bvhcommon, kernel3d | section3d, ifcin | — | — |

---

## 4. Riskler ve dürüst sınırlar

1. **DWG yazma deneyseldir.** LibreDWG yazma desteği beta; yalnız R2000 hedeflenir. Dinamik blok, ACAD_TABLE, native MLEADER, ilişkisellik ve ACIS katıları korunmaz. Her kayıttan sonra kendi kendini yeniden okuma doğrulaması yapılır ve fark raporu gösterilir. Varsayılan değişim biçimi DXF 2004 kalır. ODA SDK kullanılmaz; ODA File Converter yalnız geliştiricinin kendi makinesinde dış test aracıdır, dağıtılmaz. Çatallanmış LibreDWG derlemesinin kaynakları ve betikleri GPL-3 gereği yayımlanır (GEN §5, §6-4).
2. **ACIS okuma yalnız düzlemsel ve analitik yüzeylerdir** (düzlem, silindir/koni, küre, tor). Spline/NURBS yüzeyler, örtülü katılar ve yüksek ACIS sürümlerinin bazı varlıkları sayılır ve bildirilir, çizilmez. ACIS/3DSOLID **yazma yoktur**; VSOLID DXF'e POLYFACE olarak yazılır (GEN §5).
3. **Tescilli veri kullanılmaz.** Siemens/EPLAN/DIAL/Relux kodları, katalogları, eğrileri, makroları, biçimleri (`.sx`, `.elk`, EDZ, ULD, ROLF) okunmaz ve yazılmaz; marka adları arayüzde ve komutlarda kullanılmaz (SE §7, DR §9). Bakanlık birim fiyatları, üretici katalogları, PVGIS/EPW iklim verisi, IEC 60890/60865 katsayı tabloları, EN 50522 UTp eğrisi ve EN 12464-2 sınır değerleri **kullanıcı tarafından içe aktarılır** ve `{surum, kaynak_madde, kullanici_dogruladi}` alanlarıyla tutulur; programla dağıtılmaz. Standart metinleri gömülmez; yalnız madde numarası ve formül.
4. **Mühendislik sorumluluğu.** Tüm hesaplar tasarım yardımıdır; IEC 61439 tasarım doğrulaması, EDAŞ/TEDAŞ, itfaiye veya TSE onayının yerini tutmaz. ATEX bölge boyutları ve acil aydınlatma can güvenliği konusudur: bölge yarıçapı proje girdisidir, VoltCAD yalnız ekipman uygunluğunu denetler. DC ark (Doan) muhafazakâr bir yaklaşımdır ve etikette yöntem adı yazılır.
5. **Doğrulama verisinin eksikliği.** Dengesiz akış (IEEE 4/13), IEC 60865-2, IEC 61660-2, IEC 60287 ve IEC 60076-7 örnekleri test fikstürü olarak kullanılacaktır; yeniden dağıtım hakkı belirsiz olan resmî sonuç dosyaları depoya konmaz, yalnız sayısal beklenen değerler (kendi tablomuz) konur. IEEE test fiderlerinin yeniden dağıtımı doğrulanmalıdır (DA §9).
6. **Bağımlılık sürümleri doğrulanmadı:** manifold-3d, three-mesh-bvh, three-edge-projection, web-ifc ve libredwg-web sürümleri `package.json`'a tam sabitlenmeden önce npm'den ve LICENSE dosyasından kontrol edilmeli, NOTICE'a eklenmelidir (GEN §5 ek not, §6-10). web-ifc MPL-2.0 dosyaları değiştirilmeden bağımlılık olarak kalır.
7. **3B kapsamı 2½B'dir.** Manifold ile boolean ve ekstrüzyon kesindir ama B-rep değildir: fillet, loft, kesin eğri yüzey yok; STEP yazma yok. Kesit ve FLATSHOT mesh tabanlıdır (yaklaşık eğri kenarlar).
8. **IFC.** Tam BIM ve iki yönlü senkron yoktur. İçe aktarma salt okunur altlıktır; dışa aktarma elektrik nesneleri + mahallerle sınırlıdır. IDS şeması (CC BY-ND) değiştirilmez.
9. **Çakışma riski.** Kademe içinde bile ortak `src/rules/index.js` kayıtları ve README tablosu satır ekleriyle çakışabilir; her birim kendi `docs/features/<anahtar>.md` dosyasını yazar, README satırları birleştirmede sıralanır.
10. **Çevrimdışı ilke.** Hiçbir Dalga 3 birimi ağ erişimi istemez; iklim verisi, fiyat listesi ve IFC dosyaları kullanıcı tarafından dosya olarak verilir.

---

## 5. İnceleme notları (2026-12-02)

Plan, dört araştırma belgesi ve `src/` taramasıyla yeniden denetlendi. Yapılan düzeltmeler:

1. **Dalga 2 kopyaları ayıklandı (§0'a eklendi):** S14 kompanzasyon + rezonans (`loadflow.js comp`, `harmflow.js`, `compensation.js`), VFD kalkış yöntemi (`motorstart.js`), lümen yöntemi + ızgara yerleşimi (`lighting.js`), metraj → poz eşleme + keşif (`boqcost.js`, `prices.js`, `progress/`), GPR + elle UTp (`earthgrid.js`). Buna göre vfdcomp → **vfdload** (6 → 3 g), budget (8 → 6 g), lightauto (10 → 8 g), earthlp (9 → 8 g) küçültüldü.
2. **Mevcut kancalar kullanılır:** ifcin odaları `registerRoomProvider` ile verir (`light/room.js` düzenlenmez); rapor kaynakları `registerReportSource` ile (`reports.js` düzenlenmez); kernel3d'nin yeni `registerView3dProvider`'ı mevcut `registerView3DAddon` ile çakışmayacak biçimde collect3D düzeyinde tanımlanır; plan görünüşü `registerEntityTess` ile.
3. **Bağımlılık düzeltmeleri:** ifcin'in section3d bağımlılığı kaldırıldı (bvhcommon düzlem kesişimi yeter) → 3B; acis3d'nin kernel3d bağımlılığı açıkça yazıldı; plcpages'e vmac eklendi; dwgwrite 3C'ye, ifcout/agtasarim 3D'ye alındı; 3E kalktı.
4. **Sıcak dosya çakışmaları:** `net/motorstart.js` (motordyn 3B, vfdload 3C), `thermal.js` (busbar 3B, cabcheck 3C), `ext/ifc.js` (ifcin 3B, ifcout 3D) ve `package.json` istisnaları tabloya eklendi; hiçbir kademede iki birim aynı sıcak dosyaya yazmıyor.
5. **Sayım düzeltildi:** ilk taslakta "35 birim" yazıyordu, birim sayısı 34'tür; toplam efor 309 → 302 g.
6. **Eksik yüksek değerli iş:** DR §7.2'deki "TR profili" (yangın yönetmeliği acil aydınlatma maddeleri, kullanıcı doğrulamalı veri) lightauto'ya eklendi. Radyozite Aşama B'nin çokgen oda/engel kısmı `radiosity.js`'te zaten var (kendi BVH'si); bvhcommon'un radyoziteye bağlanması isteğe bağlı kalır.
