# SIMARIS ve EPLAN mantığının VoltCAD'e katılması

Tarih: 2026-11-30 · Kod tabanı: `dalga-1` çalışma ağacı · Dalga 2 dalları: `d2/netgraph`, `d2/thermal`, `d2/journal`, `d2/boqcost`, `d2/xref` ve diğerleri.
Kapsam: Siemens SIMARIS (design / curves / project / therm / enerji verimliliği) ile EPLAN (Electric P8, Pro Panel, Harness proD, Preplanning, Fluid, Data Portal) programlarının **işlevleri, iş akışları ve hesap yöntemleri**. Kaynak olarak yalnız kamuya açık yardım belgeleri, el kitapları ve standartlar kullanıldı. Hiçbir üretici verisi, kütüphane, makro ya da dosya biçimi kopyalanmadı.

> Kısaltmalar: g = iş günü (1 geliştirici). "Dalga 2 planı" = araştırma belgesinde planlanmış ama henüz dalı açılmamış iş. "Dalga 2 dalı" = dalı açılmış ve kodu yazılmış iş.

---

## 1. Özet

### 1.1 Ne anlama geliyor?

Türkiye'de bir elektrik proje mühendisi bugün aynı projeyi üç ayrı yerde yeniden kuruyor:
1. **Tesisat planı:** AutoCAD veya VoltCAD.
2. **Şebeke hesabı:** SIMARIS design veya ETAP/ecodial. Bu araçlarla kısa devre, seçicilik, kablo ve şalter seçimi, işletme modları, kayıplar hesaplanıyor.
3. **Pano imalat dokümanı:** EPLAN P8 / Pro Panel. Bu araçla kumanda şeması, klemens ve kablo planı, pano yerleşimi, tel listesi ve delik verisi hazırlanıyor.

Veri bu araçlar arasında elle taşınıyor (Excel, yeniden çizim). Hatalar da genellikle bu taşıma sırasında doğuyor.

VoltCAD'in farkı şu olabilir: **tek proje modeli** (netgraph UID uzayı) içinde çizim, hesap ve imalat dokümanı aynı nesneyi paylaşır. Örneğin şemadaki kablo `-W12`, IEC 60364-5-52 Iz hesabındaki kablonun ta kendisidir. Pano cetvelindeki devre, çok hat şemasındaki `=AYD+TP1-F3` cihazıyla aynıdır. Kısa devre akımı, ray üzerindeki MCB'nin Icn kontrolüne doğrudan gider. Bu entegrasyon SIMARIS'te ve EPLAN'da bile yoktur: ikisi ayrı ürünlerdir ve aralarında yalnız dosya alışverişi yapılır.

### 1.2 VoltCAD'de zaten olanlar (dalga-1)

| Alan | Var olan | Kanıt |
|---|---|---|
| Pano cetveli, çok pano, ΔU | `computeProject`, `computePanel`, `sizeCircuits` (Iz + %e), ETTY sınırları | `src/panel.js` |
| Akım taşıma | IEC 60364-5-52 Iz, gruplama, sıcaklık düzeltmesi, `loopCheck` (Zs·Ia ≤ U0, sıcak iletken çarpanı 1,2 ≈ 70 °C) | `src/ampacity.js` |
| Kısa devre | IEC 60909 Ik3 (cmax, KT, κ, ip), `sourceLoopZ`, Ik1min (cmin) | `src/sc60909.js`, `src/panel.js` |
| Seçicilik | IEC 60898-1 nokta bantları, MCCB Ii ±%20, tam/kısmi/yok kararı, `tccSvg` | `src/selectivity.js` |
| Kompanzasyon | `requiredQc`, `stepPlan`, rezonans h_r = √(Sk/Qc), şoklu (p %), EPDK reaktif sınırları | `src/compensation.js` (yalnız Hesap sekmesinde) |
| Isıl kısa devre | `thermalMinSection`, `K_THERMAL` | `src/calc.js:73` (yalnız tekil hesap) |
| Topraklama, aydınlatma, fotometri | Dwight, IEEE 80, lümen yöntemi, EULUMDAT/IES | `src/earthgrid.js`, `src/lighting.js`, `src/photometry.js` |
| Dokümantasyon | Tek hat ve kolon şeması, METRAJ, PDF hesap raporu, antet, PUBLISH | `src/panel.js riserEntities`, `src/boq.js`, `src/elreport.js`, `src/titleblock.js`, `src/pdf.js` |
| Otomatik devre | AUTODEVRE güzergâhı, sembol → cetvel | `src/autocircuit.js` |

**Birleştirilmemiş dallarda bulunanlar** (bu taramada fark edildi; diğer raporlarda yoktu):
- `origin/wf/harmonics`: `src/harmonics.js`, THDi/TDD/THDv, IEEE 519, K-faktörü, nötr ve kablo kontrolü (~750 satır + testler).
- `origin/wf/mvprot`: `src/mvprot.js`, OG/AG röle koordinasyonu (IEC 60255-151 / IEEE C37.112, komut KORUMA).
- `origin/wf/lightning`: IEC 62305-3 yuvarlanan küre ve iniş iletkenleri.

Bu üç dal `dalga-1`'e alınmamış. Harmonik ve OG koruma işlerini yeniden yazmak yerine **birleştirmek** gerekir (Dalga 2c-14).

**Dalga 2 durumu:**
- Uygulanmış dallar: `d2/netgraph` (bağlantı grafiği, `simulateOpen`, NETDENETIM, ETKİ), `d2/thermal` (IEC TR 60890, DIN 43671, cihaz kayıpları), `d2/journal` (journal, versions, ops), `d2/boqcost` (`boqcost.js`, `prices.js`, `data/prices/*.csv`), `d2/xref` (**DWG dış referansı**, elektriksel çapraz referans değil).
- **Dalı olmayan**, yalnız plan olanlar: kural motoru (`rules.js`), tip kataloğu (`catalog.js`), karşılaştırma (`compare.js`).

Aşağıdaki maddelerin büyük kısmı bu iki şemaya (katalog kaydı, bulgu şeması) dayanıyor. Bu nedenle ikisi kritik yolda ilk sıraya alınmıştır.

### 1.3 Sayılar

66 işlev satırı incelendi: 28 SIMARIS, 22 EPLAN P8, 16 Pro Panel/Harness/Preplanning/Fluid.

| Durum | SIMARIS | EPLAN P8 | Pro Panel / Harness / Ön planlama | Toplam |
|---|---|---|---|---|
| Tam var | 0 | 0 | 0 | **0** |
| Kısmi | 18 | 8 | 3 | **29** |
| Dalga 2 dalında | 1 | 1 | 1 | **3** |
| Dalga 2 planında (dal yok) | 0 | 1 | 0 | **1** |
| Yok | 9 | 12 | 10 | **31** |
| Kapsam dışı / gerçekçi değil | 0 | 0 | 2 | **2** |

"Tam var" sıfır çıkıyor, çünkü her satır SIMARIS/EPLAN düzeyinde ölçüldü. Örneğin Ik3 hesabı var, ama Ik2, Ik1max, jeneratör ve işletme modu olmadan "SIMARIS kısa devre" satırı kısmidir.

Ham alt raporların efor toplamı ~370 g idi. Çift sayımlar birleştirilince (işletme modları, katalog, TCC, kayıplar, bara, pano modeli, refdes ve klemens, makro ve şablon) **~300 g** kalıyor. Dalga 2c P0 paketi ~91 g, 14 iş birimi.

---

## 2. SIMARIS işlevleri

Ana kaynaklar:
- Help SIMARIS design 9: https://assets.new.siemens.com/siemens/assets/api/uuid:f500f3d5-33d2-4db5-bed5-5b227f20d79a/help-simaris-design-9-en.pdf
- SIMARIS Technical Manual 2020: https://assets.new.siemens.com/siemens/assets/api/uuid:9bb4675e-a27a-4159-bab7-fb2caddd6202/simaris-technical-manual-2020-en.pdf
- Help SIMARIS project 5: https://assets.new.siemens.com/siemens/assets/api/uuid:6527df7b206861c98aff384bb8773a9c0cc615ed/help-simaris-project-5-en.pdf
- SIMARIS curves ürün sayfası: https://siemens.com/global/en/products/energy/medium-voltage/simaris/simaris-curves.html
- SIMARIS therm broşürü: https://assets.new.siemens.com/siemens/assets/api/uuid:1c8e88ffd1c9c22eeae032099b2515d1f1f58cb5/version:1537342606/dfcp-b10055-01-7600-sb-berechnungstool-simaris-therm-en.pdf
- Technical Series 17, AG tesislerinde enerji verimliliği: https://assets.new.siemens.com/siemens/assets/api/uuid:3f9edd3c5cb97fe23f2a04f5b5b4607ca94e1ca7/17-energy-efficiency-in-the-planning-of-low-voltage-installation.pdf
- TIP, besleme devresinde yük etkisi: https://assets.new.siemens.com/siemens/assets/api/uuid:16ffa166a4a9a7f0cea03cdcdca80bdda0cf291d/05-load-impact-in-the-feed-in-circuit-on-life-cycle-energy-costs.pdf

Sütunlar: **D** durum (K kısmi, Y yok, W2 Dalga 2 dalı) · **E** efor (g) · **Değ** değer (Y yüksek, O orta, D düşük).

| # | İşlev | Nasıl çalışır + standart | D | VoltCAD kanıtı | Uygulama planı | E | Değ |
|---|---|---|---|---|---|---|---|
| S1 | Şebeke topoloji modeli: kaynak (OG+trafo, trafo, jeneratör, KGK, şebeke), kuplaj (genel/yönlü), bara kanalı, eşdeğer empedans, son devre tipleri | Her devre üst şalter + bağlantı + alt şalter + yük/kaynak zinciridir. Yönlü kuplaj VDE 0100-710 / IEC 60364-7-710 NPS/SPS ağları içindir. Sistem tipi (TN-C/TN-S/TT/IT) beslemede seçilir ve aşağı doğru kısıtlanır (Help §5.2–5.3) | K | `panel.js computeProject` yalnız `pn.parent` ağacı ve tek kaynak kullanır. Sistem tipi alanı yok. `d2/netgraph` kaynak → pano → devre grafiği kuruyor | `src/net/model.js`: düğüm tipleri source / bus / branch / load. **Kimlikler netgraph UID'leriyle aynıdır**, ayrı model kurulmaz. `fromPanels`/`toPanels` dönüştürücüleri ile `panel.js` çalışmaya devam eder. `.vcad` içinde `doc.net` | 6 | Y |
| S2 | İşletme modları (normal, jeneratör, yedek trafo, paralel) ve en kötü durum (zarf) boyutlandırması | Besleme ve kuplaj şalterleri × mod matrisi. Boyutlandırma yalnız etkin modları kullanır: Ib ve Ikmax için en büyük, Ikmin için en küçük değer. İzin verilmeyen paralel çalışma hata verir (Help §2.3.2.3, §5.4) | Y | `d2/netgraph` içindeki `simulateOpen` (`src/netgraph.js:573`) ve SALTERIAC anahtar durumunu yalnız enerjisiz yükleri bulmak için kullanır | **Tek modül** `src/net/opmodes.js` (SIMARIS design ve curves raporlarındaki iki ayrı öneri birleştirildi). `energize(model, mode)` netgraph BFS'ini kullanır. `runAll` + `envelope` hangi modun belirleyici olduğunu da saklar. ISLETMEMODU matris arayüzü | 5 | Y |
| S3 | Yük akışı, eşzamanlılık (ks), kapasite faktörü, bara kanalı segment ks | ks = 0…1, devrede kapasite faktörü. Dağıtım bara kanalında segment ks üst segmenti azaltmaz (TM §1.5.2.7) | K | `computePanel` pano başına tek `pn.ks` kullanır ve skaler toplar (Q fazörü yok). Faz dengeleme `balancePhases` var | `src/net/loadflow.js`: radyal ağda geri/ileri süpürme, faz bazında karmaşık akım. Göz varsa Z-bus (`src/net/cmatrix.js`) | 6 | Y |
| S4 | Fazörsel ΔU, referans noktası (OG / trafo primer / sekonder), işletme gerilimi %, sıcaklığa bağlı R | ΔU elemanda \|U1−U2\| olarak alınır ve fazörler geometrik toplanır. R(θ) = R20·(1+α(θ−20)). ΔU ve kesme koşulu için ayrı sıcaklık girilir (TM §2.5–2.6) | K | `calc.js:13` k = 56 (~20 °C) sabit. Kesme koşulunda 1,2 çarpanı (~70 °C) var ama parametrik değil. Trafo ΔU ve referans seçimi yok | loadflow çıktısına `vdRef`, `Uop%`, `θ_ΔU = 55 °C`, `θ_kesme = 80 °C` (değiştirilebilir) eklenir. Raporda hem ETTY biçiminde skaler Σ%e hem fazör sonuç verilir | 2 | O |
| S5 | Kısa devre Ik3/Ik2/Ik1 max-min, jeneratör (KG), KGK akım sınırı, paralel kaynak, φ / R / X / Zloop listesi, motor katkısı | Bağıntılar: Ik3 = c·Un/(√3·\|Z1\|), Ik2 = c·Un/\|2Z1\|, Ik1 = √3·c·Un/\|2Z1+Z0\|. KG = (Un/UrG)·cmax/(1+x″d·sinφrG). Hesap IEC 60909-0 ve TM §2.2, §2.17'ye göre. KGK için 2,1·In / 1,5·In ve jeneratör için ≈3·In **standart değeri değil, SIMARIS/ürün varsayılanıdır**; değiştirilebilir varsayılan olarak tutulur | K | `sc60909.js` tek kaynak ve seri toplam kullanır. Ik2, Ik1max ve motor katkısı yok (`elreport.js` bunu notla belirtir) | `sc60909.js` genişletilir: dizi bileşenleri, `generatorZ`, `upsSource`, Z-bus Thevenin. Her mod için cmax/20 °C ve cmin/80 °C hesaplanır. Motor katkısı IEC 60909-0'a göre; **madde numarası baskıya göre değişir, 2016 baskısında doğrulanmalı**. İhmal ölçütü ΣIrM ≤ %1·I″kQ. Trafo kaynağına **P0 alanı** buraya eklenir (tek yerde). pandapower ile çapraz test | 6 | Y |
| S6 | Trafo / jeneratör / KGK boyutlandırma + trafo verimi, PEI, TOC | Yük faktörüyle en küçük uygun Sr seçilir. Paralelde yük empedans oranında paylaşılır. η(β), β_opt = √(P0/Pk). TOC = fiyat + A·P0 + B·Pk (IEC 60076-20, IEC TS 60076-19). AB 548/2014 kademeleri (TM §2.4; TS 17) | Y | Sr, uk, Pk elle girilir | Tek `src/net/sources.js` (rapor 1 sizeTransformer ve rapor 2 transformer-ee birleştirildi): seçim ölçütü teknik ya da TOC. AB 548/2014 tabloları EUR-Lex kamu metni olarak `data/regs/` altına konabilir | 5 | Y |
| S7 | Otomatik kablo boyutlandırma: 4 kriter + paralel kablo + PE/N kesiti + kilit + kapsam (tümü/seçili/alt ağ) + ekonomik kip | (1) Ib ≤ In ≤ Iz, I2 ≤ 1,45·Iz. (2) I²t ≤ k²S² (IEC 60364-4-43 434.5.2). (3) TN kesme (Ikmin uzak uçta). (4) ΔU. PE: IEC 60364-5-54 Tablo 54.2 / 543.1.2. N ve 3. harmonik: IEC 60364-5-52 Ek E. Ekonomik kesit: IEC 60287-3-2 (TM §2.5) | K | `sizeCircuits` yalnız Iz + %e kullanır. `thermalMinSection` devre boyutlandırmasına bağlı değil. Kesit seçiminde paralel kablo yok | `src/net/dimension.js`: S × n araması. I²t verisi katalogdan gelir, kontrol tek yerde yapılır (rapor 2'deki ayrı `letthrough.js` kaldırıldı). `mode: teknik|ekonomik` (rapor 2'deki ayrı `econcable.js` buraya katıldı). Fiyatlar `d2/boqcost prices.js`'ten. N kesiti THDi'yi `wf/harmonics`'ten alır. `panel.js sizeCircuits` bu modüle delege eder | 8 | Y |
| S8 | Koruma cihazı seçimi: In kademesi, Icu/Icn ≥ Ikmax, back-up (kaskad), LSI ayarları, gG, sipariş no | Back-up yalnız üretici kaskad tablosuyla kanıtlanır. Test dizileri: **IEC 60898-1 Icn için O–t–CO, Ics için O–t–CO–t–CO; IEC 60947-2 Icu için O–t–CO, Ics için O–t–CO–t–CO.** Sıradan kişinin erişimine göre 60898/60947 seçimi SIMARIS'in proje ayarıdır, standart hükmü değildir (TM §2.8–2.9) | K | `RATINGS`, `nextRating`, B/C/D eğri. Icn kontrolü yalnız pano düzeyinde tek `pn.Icn` ile | `selectDevice(Ib, Iz, Ikmax, hedef)`. Cihaz kaydı **Dalga 2 `catalog.js`** içinde tutulur (bkz. §4.2); ayrı `devlib.js` açılmaz. Kaskad tablosu yoksa "back-up kanıtlanamadı" sonucu | 5 | Y |
| S9 | TCC paketi: ETU LSIG (Ir/tr, Isd/tsd, I²t açık/kapalı, Ii, Ig/tg), gG/gM sigorta kapı bantları, kablo/trafo/motor eğrileri, Ikmin/Ikmax çizgileri, seçicilik sınırı, tablo içe aktarma, etkileşimli pencere ve kilit | L bölgesi t = tr·(6Ir/I)², IEC 60947-2'ye göre 1,05/1,30·Ir. S bölgesi I²t ya da sabit tsd. gG için IEC 60269-1/-2 geleneksel akım ve kapılar. Kablo t = (kS/I)². Trafo inrush ~8–12·Ir @ 0,1 s (kullanıcı parametresi). IEC 60076-5 dayanımı. 80 ms altında yalnız üretici tablosu geçerlidir (Help §2.3.2.6; TM §2.8.3–2.8.4, §3.17) | K | `selectivity.js` yalnız MCB ve MCCB Ii destekler, tek Ik çizgisi çizer, statik SVG üretir | Tek **`src/tcc/`** paketi: `devices.js` (ortak bant arayüzü, 200 noktalı lo/hi poligon), `fuse.js`, `overlays.js`, `envelope.js`, `tables.js` (CSV {up, down, Is_kA, kaynak, tarih}). `src/ext/tccview.js` EGRI komutu: sürgüler + `row.locked`. Toleranslar `data/tcc/tolerance-presets.json` dosyasında, "düzenlenebilir varsayılan" olarak. gG kapı değerleri ekip tarafından standarttan sayısallaştırılan kullanıcı verisidir | 12 | Y |
| S10 | Ağ çapında seçicilik ve arıza simülasyonu (kim önce açar, hat boyunca Ik(x)) | Üst cihazların alt bantlarının zarfı, alt cihazın üst bandıyla karşılaştırılır. Aynı devredeki iki şalter birbiriyle değil, üst devrelerle karşılaştırılır. pandapower `protection` modülü mantığı | K | Yalnız ana şalter ↔ devre ve çıkış ↔ tali ana şalter çiftleri değerlendiriliyor | `src/protsim.js`: netgraph yolu, x ∈ [0,1] taraması, t_trip(Ik). Ağ şemasında yeşil/sarı/kırmızı kaplama (`d2/netgraph` ETKİ altyapısı) | 4 | Y |
| S11 | OG tarafı: röle (IEC 60255-151), OG HRC sigorta (IEC 60282-1), trafo koruma koordinasyonu | IEC 60255-151 sabitleri: SI k = 0,14 / α = 0,02; VI 13,5 / 1; EI 80 / 2. OG cihaz eğrileri AG eksenine Ur oranıyla indirgenir | K | **`origin/wf/mvprot` dalında yazılmış, birleştirilmemiş** | Dal birleştirilir; `tcc/` arayüzüne ve S9 overlays'e (inrush, dayanım) bağlanır. OG sigorta kapı verisi kullanıcıdan gelir | 2 | O |
| S12 | Bara kanalı (IEC 61439-6): Ib ≤ In·f, ısıl Icw, Ipk, yükseklik ve muhafaza azaltması, ΔU (r, x), tap-off, segment ks | IEC 60364-4-43 §434'e göre aşırı yük ve ısıl dayanım sağlanırsa dinamik dayanım varsayılır. ΔU = √3·I·L·(R′cosφ + X′sinφ)·k, eşit dağılımda k = 0,5 (TM §1.5, §2.7) | Y | Kanal nesnesi yok | Tek `src/busway.js` (rapor 1 ve 2 birleşti). Tip verisi katalogda `kind: busway`. Güzergâh polyline + XDATA, autocircuit mantığı yeniden kullanılır | 4 | O |
| S13 | Yangında fonksiyon dayanımı (E30/E90): sıcak bölge direnci ile ΔU ve Ikmin | En uzun yangın bölgesi sıcak kabul edilir. IEC 60331 / DIN 4102-12 kablo ya da muhafaza seçeneği (TM §1.3.1) | Y | Yangın alanı yok | Kablo dalına `fe: {mode, class, Lfire, θfire}`. İki parçalı R. Kural: "yangın pompası / duman tahliye devresinde fe zorunlu" (Binaların Yangından Korunması Hakkında Yönetmelik) | 2 | Y |
| S14 | Kompanzasyonun ağa bağlanması (kademe, şok, Q akışı, trafo yükü) | Qc = P·(tanφ1 − tanφ2). Kiank–Fruth tablosu **kopyalanmaz**, formül kullanılır (TM §1.7, §2.12) | K | `compensation.js` yalnız Hesap sekmesinde kullanılıyor | Yük tipi `cap`. loadflow −Qc'yi hesaba katar. `stepPlan` ve rezonans uyarısı Sk ile otomatik çalışır | 2 | O |
| S15 | Harmonik (THDi, nötr akımı, K-faktörü, kayıp çarpanı) | IEC 60364-5-52 Ek E. Kayıp ∝ Σ Ih²·R. IEEE 519 | K | `dalga-1`'de yalnız rezonans ve şok oranı var. **`origin/wf/harmonics` birleştirilmemiş** | Dal birleştirilir. THDi; dimension (N kesiti), losses (1+THDi² çarpanı) ve VFD yük tipine bağlanır | 2 | O |
| S16 | Kesme süreleri ve ek koruma: TN/TT/IT, U0'a bağlı tablo, ≤ 32 A son devre / dağıtım devresi, KAK tipi (AC/A/F/B) ve S tipi seçiciliği, SPD | Değerlendirme t_açma(Ikmin) ≤ t_izin ile yapılır (yalnız ani açma bölgesine bakılmaz). IEC 60364-4-41 Tablo 41.1. TT'de RA·IΔn ≤ 50 V. KAK tipi için IEC 60364-5-53, IEC 62423, 7-722 (EV). SPD için 443 / 534: Up ≤ Uw, bağlantı ≤ 0,5 m | K | `loopCheck` yalnız ani açma bölgesini değerlendirir. TT/IT, sigorta, KAK tipi ve SPD seçimi yok. `VC_PARAFUDR` yalnız sembol | `src/net/protection.js`: `DISCONNECT_TIMES` (madde no ile), bant tabanlı t_açma, KAK tipi kuralları (VFD/EV → B veya EV-DC algılama), ardışık KAK için S tipi ve 3:1 IΔn, SPD kuralları. `loopCheck` geriye uyumlu tutulur | 4 | Y |
| S17 | Kayıp / enerji verimliliği raporu: devre başına Pv, pv %, ana dağıtıma uzaklık, sıralama, CSV, "cihaz değiştir", yıllık kWh | Pv_devre = trafo + şalter + bağlantı + kondansatör kayıpları. Trafo P0 + Pk·(S/Sr)². Kablo 3·I²·R(θ). Kayıp yük faktörü LLF = k·LF + (1−k)·LF², k ≈ 0,15–0,3 **kullanıcı parametresi**. Rapor 2'deki "Hoebel" atfı doğrulanamadı ve kaldırıldı (Help §2.4.5; TM §2.12) | Y | Ağ kaybı yok. `d2/thermal` içinde cihaz Ppol·(I/In)² ve bara I²R var | **Tek `src/losses.js`**: `thermal.js`'teki fonksiyonlar buraya taşınır; ağ kaybı, pano ısıl hesabı ve EE raporu aynı modülü kullanır. KAYIPRAPOR komutu. Alternatif karşılaştırma `compare.js` yazılınca eklenir | 3 | O |
| S18 | IEC 60364-8-1 EE değerlendirmesi: ağırlık merkezi (Ek A), ölçüm konsepti (IEC 61557-12 PMD, IEC 62053), puanlama sihirbazı | x̄ = ΣEi·xi / ΣEi. Puan tabloları **baskıya göre değişir** (2014, 2019, yeni 60364-8-81). "16 × 4 = 64 puan" Siemens özetidir, standartla doğrulanmadı. Türkiye: 5627 sayılı Enerji Verimliliği Kanunu (TS 17; https://www.electrical-installation.org/enwiki/Practical_considerations_to_achieve_Energy_Efficiency) | Y | Yok. Ancak CAD koordinatı var; bu, SIMARIS'e göre avantaj | AGIRLIKMERKEZI (1,5 g), `metering.js` ölçüm planı ve CT seçimi (3 g), `ee8-1.js` (eşikler kullanıcı doğrulamalı, metin kendi ifademizle) | 7 | O |
| S19 | Motor ve VFD: yol verme tipi, kalkış ΔU, IEC 60947-4-1 Tip 1/2 koordinasyonu, motor kısa devre katkısı | TM §2.15–2.16 | K | `motorCheck` (kst, eğri) var | Yük alanları {start, kst, tst, coordType}. Kombinasyon tablosu yalnız içe aktarılır. VFD THDi ile S15'e bağlanır | 4 | O |
| S20 | Mesaj listesi: hata / boyutlandırma hatası / uyarı / bilgi / kontrol edilemeyen; tıklayınca elemana odaklanma | Help §5.4.4 | K | `rowIssues`, RAPOR uygunsuzlukları, NETDENETIM ayrı ayrı çalışıyor | Dalga 2 kural motorunun bulgu şemasına bağlanır (§4.3). Mesaj paleti netgraph UID ile çizimde zum yapar | 2 | O |
| S21 | Ağ şeması görünümleri (cihaz / yük akışı / kısa devre / enerji etiketleri), işletme modu paftaları, PDF/DXF | Help §2.3.2.5, §6.1.2 | K | `panelEntities`, `riserEntities`, PUBLISH | `riserEntities` net modelinden genelleştirilir. Görünüm başına katman (E-NET-YUK / -KD / -ENR) + `layerstates.js`. Etiketler `fields.js` alan kodlarıyla. Yeni IEC 60617 sembolleri: jeneratör, KGK, kuplaj, bara kanalı | 5 | Y |
| S22 | Dokümantasyon ve listeler: işletme modları, kategorize cihaz listesi, ayar listesi, kısa devre CSV, bara/kablo listesi, seçicilik dokümanı (değerlendirilmeyen cihazlar listesi) | Help §6.1.2 | K | `elreport.js`, `boq.js` | `elreport.js`'e bölümler eklenir. `settingsCsv`, `scListCsv`, `deviceListCsv`. Açık **vcnet JSON** değişim şeması (`docs/formats/vcnet.md`). İsteğe bağlı pandapower JSON. SIMARIS `.sx/.sdx` okunmaz, yazılmaz | 4 | Y |
| S23 | Başlangıç sihirbazı (S″kQ max/min, R/X, sistem tipi, ΔU referansı, ETTY profili), varsayılanlar ve favoriler | Help §1.1, §4.2, §5.1 | K | Kaynak diyaloğunda S″kQ min, sistem tipi ve referans yok | AGTASARIM sihirbazı. Ağ editörü ayrı bir canvas değildir; çizim + netgraph üzerinden çalışır | 4 | Y |
| S24 | IEC 61439 pano anma kontrolü: form 1–4b, IP/IK, InA, Inc, RDF, Icw, Ipk | Σ(Inc·RDF) ≤ InA, Ik3 ≤ Icw, ip ≤ Ipk = n·Icw. **RDF tablosu IEC 61439-2 Tablo 101**'dedir (rapor 2'de 61439-1 yazıyordu; düzeltildi). n katsayısı IEC 61439-1 Tablo 7 (TM §3.16) | Y | `newPanel`'de form, InA ve Icw alanları yok | `newPanel` alanlarına eklenir, kontroller kural motoruna. Form bilgisi şartnameye ve ön görünüşe aktarılır | 2 | Y |
| S25 | Bütçe fiyatı, fonksiyonel parça listesi, ihale metni / teknik şartname | SIMARIS project ve busbarplan (https://assets.new.siemens.com/siemens/assets/api/uuid:e6ea11db-da79-4deb-aa05-47fab5c08e21/SIVACON-8PS-SIMARIS-busbarplan-EN.pdf) | K | `boq.js`, `d2/boqcost` uygulanmış | boqcost'a pano/alan gruplaması ve `poz_no` (Bakanlık birim fiyat pozu) eklenir (2 g). `src/spec.js` şablon metin üretici, eval kullanmaz, kendi şablonlarımızla (4 g) | 6 | Y |
| S26 | Pano barası kısa devre kuvveti (IEC 60865-1) | Orta iletkene etkiyen kuvvet **F = μ0/(2π)·(√3/2)·ip3²·l/am**. Etkin aralık am ve alt iletken düzeltmesi gerekir. σ kontrolünde q ve Vσ/Vr katsayıları (rapor 2'deki formülde √3/2 çarpanı eksikti; düzeltildi) | Y | `d2/thermal` DIN 43671 ısıl kontrolünü yapıyor, kuvvet hesabı yok | `src/busbar-calc.js` (`thermal.js` bara kontrolünün yanında). Girdi `sc60909` ip. İmalat tarafı (`busbar-fab`) ayrı tutulur (P7) | 3 | O |
| S27 | TN-S çok kaynaklı sistemde merkezi topraklama noktası (CEP), 4 kutuplu kaynak ve kuplaj şalterleri, kaçak nötr akımı ve G koruması | TM (TN-S çok besleme). IEC 60364-4-44 444.4.7 ve 5-54 atıfları **doğrulanmalı**. Jeneratör/ATS'li Türk binalarında 3P mi 4P mi seçimi doğrudan bu konuya bağlıdır | Y | Yok | `opmodes` + `protection.js` kuralı: TN-S ve çok kaynak varsa 4P zorunlu; Ig ayarı CEP konumuna göre denetlenir. PV ve depolama PQ kaynağı olarak (IEC 60364-7-712, 7-551) | 2 | Y |
| S28 | Pano ısıl hesabı (IEC TR 60890, IEC 61439-1 10.10), fan ve ısıtıcı önerisi | Ae = Σ A0·b; Δt0,5 = k·d·P^x. Fan debisi ≈ 3,1·P/ΔT m³/h | W2 | `d2/thermal` (PANOISI) | Yalnız bağlantı kurulur: Pv katalogdan, I panel.js'ten, cihaz yüksekliği `cabinet.js` yerleşiminden alınır. Yoğuşma (çiy noktası) kontrolü eklenir | 1 | O |

---

## 3. EPLAN işlevleri

Ana kaynaklar: eplan.help Platform 2.9 / 2023–2026 yardım sayfaları (her satırda URL verilmiştir); Electric P8 Performance Description https://www.eplan.com/content/dam/eplan/corporate/performance-descriptions/2026/en/performance-description-eplan-electric-p8-basic.pdf ; Pro Panel Performance Description https://www.eplan.com/content/dam/eplan/corporate/performance-descriptions/2026/en/performance-description-eplan-pro-panel.pdf (iç kullanım etiketli; yalnız işlev bilgisi alındı, metin aktarılmadı).

### 3.1 Electric P8: şema mantığı

| # | İşlev | Nasıl çalışır + standart | D | VoltCAD kanıtı | Uygulama planı | E | Değ |
|---|---|---|---|---|---|---|---|
| E1 | Yapı tanımlayıcıları `==` `=` `++` `+` `-` `&`; sayfa ↔ yapı eşlemesi | IEC 81346-1/-2 harf kodları, IEC 61082-1. Cihazlar etiketi sayfadan devralır (https://www.eplan.help/en-us/infoportal/content/Plattform/2.9/Content/htm/projectstructure_k_referenzkennzeichnung.htm) | Y | Paftalar ve antet alanları var; `81346` hiçbir yerde geçmiyor | `src/refdes.js` (parse / format / compare / inherit). `data/iec81346-2.json` yalnız kod ve kısa Türkçe ad içerir. Pano = `+`, devre işlevi = `=`. YAPI ve SAYFA komutları, sayfa kolon ızgarası | 5 | Y |
| E2 | Cihaz etiketi (DT) numaralama: çevrimiçi/çevrimdışı, sayfa-kolon biçimi | https://eplan.help/en-us/Infoportal/Content/Plattform/2.8/Content/htm/devicetaggui_r_symbolfunktionsdaten.htm | K | AUTODEVRE öznitelikleri; LISP NUMARALA genel sayaç | `src/devtag.js`; sembollere `letter` alanı. Tek journal adımı | 4 | Y |
| E3 | Ana işlev / yan işlev; tek hat ↔ çok hat ↔ genel bakış temsilleri | Parça bilgisi ana işlevde tutulur. Yerleştirilmemiş yan işlevler "yönetilir" (https://www.eplan.help/en-us/Infoportal/Content/Plattform/2.9/Content/htm/singlepole_k_hintergrund.htm) | Y | Semboller yalnız grafik | `src/devices.js`: Device → Function[]. INSERT yalnız Function UID'sini taşır. Yeni IEC 60617 şema sembolleri `connPts` ile | 8 | Y |
| E4 | Çapraz referans: kontak görüntüsü, bobin ↔ kontak, kesinti noktaları (yıldız/zincir), kolon adresi | https://www.eplan.help/en-us/infoportal/content/Plattform/2.9/Content/htm/xessettingsgui_k_querverweisarten.htm ; IEC 61082-1 | Y | Elektriksel çapraz referans yok. **`d2/xref` = DWG dış referansı** (`src/xref.js`); isim çakışmasına dikkat | **`src/crossref.js`**, komutlar **CAPRAZREF / CREFGIT** (rapor 3'teki `xref.js` / XREFGUNCELLE adları `d2/xref` ile çakıştığı için değiştirildi). Referans metni FIELD türevidir. VC_KESINTI sembolü | 7 | Y |
| E5 | Potansiyel ve sinyal yayılımı, potansiyel türleri, "potansiyeli aktar" | https://www.eplan.help/en-us/infoportal/content/Plattform/2.9/Content/htm/potentialbrowsergui_k_prinzippotenziale.htm | W2 | `d2/netgraph` pano–devre düzeyinde potansiyel yayılımı yapıyor (QElectroTech ve KiCad mantığı) | `src/schemnet.js`: netgraph'ın union-find ve sürücü önceliği koduyla pin düzeyinde katman. Tür çakışması kural olarak | 8 | Y |
| E6 | İletken (tel) numaralama: biçim grupları, kapsam, alt sayaç, bağlantı tanım noktası | https://www.eplan.help/en-us/infoportal/content/Plattform/2.9/Content/htm/wirenumberinggui_k_prinzip.htm ; IEC 60445, IEC 62491 | Y | Etiketler yalnız devre düzeyinde | `src/wirenum.js` (QElectroTech autoNum fikri, atıfla). TELNO komutu | 5 | Y |
| E7 | Klemens dizisi, köprüler, klemens planı; fiş tanımları ve fiş şeması | https://www.eplan.help/en-us/infoportal/content/Plattform/2.9/Content/htm/terminalgui_k_start.htm | Y | Yok | **Tek** `src/terminals.js` (rapor 4'teki tekrar kaldırıldı); fişlere genelleştirilir. KLEMENSDIZI ve KLEMENSPLAN komutları. Klemens dizisi uzunluğu ve köprüler BOQ'ya eklenir | 7 | Y |
| E8 | Kablo tanımı, damar atama (PE ↔ GNYE), ekran, otomatik kablo, kablo planı | https://www.eplan.help/en-us/infoportal/content/Plattform/2.9/Content/htm/cablegui_k_prinzip.htm | K | Kesit, tip ve boy var (panel, ampacity, boq); damar düzeyi yok | `src/cables.js`. **Şema kablosu ile IEC 60364-5-52 hesap kablosu aynı UID'dir** (EPLAN'da bulunmayan bir artı). HD 308 renkleri veri olarak tutulur | 7 | Y |
| E9 | Kara kutu ve cihaz bağlantı noktaları | https://www.eplan.help/en-us/infoportal/content/Plattform/2.9/Content/htm/xfctdefbrowsergui_k_prinzip.htm | Y | Yok | KARAKUTU ve CIHAZBN komutları; pin şeması katalog terminal şemasıyla aynı | 3 | O |
| E10 | PLC: kart, rack, slot, adres şemaları, atama listesi, AutomationML AR APC | https://www.eplan.help/techtipps/en-us/SPS/TechTip-PLC-data-exchange.pdf ; IEC 62714 | Y | Yok | `src/plc.js`: adres sözdizimi şablonları; CSV/XLSX ve CAEX 3.0 dışa aktarma | 8 | O |
| E11 | Makrolar, yer tutucu nesneler, değer kümeleri (+ Pro Panel / ön planlama şablonları) | https://www.eplan.help/en-us/infoportal/content/Plattform/2024/Content/htm/macrosgui_r_platzhaltereinstellungen.htm | K | Dinamik bloklar, paletler, LISP | **Tek paket biçimi `.vmac`** (rapor 3'teki `.vmac` ve rapor 4'teki `.vctpl` birleştirildi). Değer kümesi = şablon değişkenleri. `condition` alanı JSON mantıkla (eval yok); bu, EPLAN Cogineer benzeri kural tabanlı seçimin temelidir. İlk paket VoltCAD'in kendi çizimleri: DOL, Y/Δ, kompanzasyon kademesi, ATS | 8 | Y |
| E12 | Parça yönetimi: teknik veri, fonksiyon şablonu, aksesuar, cihaz seçimi | https://eplan.help/en-us/Infoportal/Content/Plattform/2.9/Content/htm/partsmanagementgui_r_funktionsschablone.htm | Dalga 2 planı | `catalog.js` planda, dalı yok | §4.2'deki **tek katalog kaydı**. CIHAZSEC = fonksiyon şablonu eşleşmesi + elektriksel süzme (In ≥ Ib, Icn ≥ Ik) | 4 (+katalog 2c-2) | Y |
| E13 | Mesaj yönetimi, denetim şemaları (çevrimiçi/çevrimdışı), "düzeltildi" durumu | https://www.eplan.help/en-us/infoportal/content/Plattform/2.9/Content/htm/msgmanagementgui_k_prinzip.htm | K | TESISATDENETIM, CHECKSTANDARDS, NETDENETIM ayrı ayrı çalışıyor | Şema kural paketi `src/rules/eschema.js`. **IEC 60204-1 en küçük kesit kuralı Tablo 5 matrisidir** (konum × uygulama × damar yapısı; kumanda için 0,2 mm²'ye kadar). Rapor 3'teki "0,75 mm²" genellemesi yanlıştı; matris kullanıcı verisi olarak tutulur | 4 | Y |
| E14 | Revizyon: tamamlanmış proje, taslak filigranı, sayfa revizyon indeksi, en yüksek indeks | https://www.eplan.help/en-us/infoportal/content/Plattform/2.9/Content/htm/revisionmgtgui_k_prinzip.htm | K | Revizyon bulutu, `%<OZEL:Revizyon>%` alanı, `d2/journal` | `revision.js`: journal ve versions üzerinde ince bir katman. Görsel fark `compare.js` yazılana kadar ertelenir | 3 | Y |
| E15 | Rapor motoru: form şablonları, işleve bağlı / genel bakış raporları, gömülü rapor, otomatik güncelleme | https://eplan.help/en-us/infoportal/content/Plattform/2.9/Content/htm/formgeneratorgui_k_auswertungstypen.htm | K | METRAJ, COUNTTABLE, cetvel, PDF rapor | `src/reports.js` tek sorgu katmanı (QElectroTech'in tek veritabanı dersi). `.vform` şablonları. `boq.js` ve `elreport.js` zamanla bu katmana taşınır | 10 | Y |
| E16 | Gezinmeli PDF (yer imleri ve köprüler) | https://eplan.help/en-us/infoportal/content/Plattform/2.9/Content/htm/pdfexportgui_k_start.htm ; ISO 32000-1 | Y | `pdf.js` içinde /Outlines ve /Link yok | /Outlines + /Link /Dest; pdf.js okuyucusuyla test edilir | 3 | Y |
| E17 | Excel round-trip ve etiket (labeling) dışa aktarma | Performance Description | K | CSV çıktıları var | `src/ext/xlsio.js` (SheetJS CE, sabit sürüm), UID sütunu, `ops.js applyOps dryRun` önizleme | 4 | Y |
| E18 | AutomationML (CAEX) dışa aktarma | IEC 62714 | Y | UID altyapısı hazır | `src/aml.js` (~400 satır, kendi XML üreticisi) | 5 | D |
| E19 | Data Portal / EDZ eşdeğeri | https://www.eplan.com/en/support/data-portal.html | Y | Yok | EDZ **okunmaz**. Açık `.vpart` (zip: part.json + sembol + `.vmac` + glb/step + delik DXF). ETIM BMEcat / xChange içe aktarma. Fonksiyon şablonu ETIM sınıfından kural tabanlı türetilir | 6 | O |
| E20 | Tesisat projesinden çok hat şema üretimi (cetvel → makro → sayfa) | https://eplan.help/en-us/infoportal/content/Plattform/2.9/Content/htm/planninggui_r_makro.htm | K | Tek hat ve kolon şeması cetvelden üretiliyor | `src/ext/schemgen.js` SEMAURET; ön planlamanın "detaya aktar" adımıyla aynı yerleştirici kullanılır. Türkiye pano imalatı için en değerli akış: proje → cetvel → çok hat → klemens/kablo → BOM | 8 | Y |
| E21 | Çok dilli proje / çeviri (sözlük, çevrilmemiş metin denetimi) | EPLAN P8 temel modülü; ihracat panoları için gerekli | Y | Yok | `src/i18n-project.js`: CSV sözlük, FIELD tabanlı çok dilli metin, kural | 4 | O |
| E22 | Kumanda gerilimi beslemesi (24 V DC güç kaynağı, kumanda trafosu) toplam tüketim | IEC 60204-1 7.2.4, 9 | Y | Yok | Device `P_ctrl` toplamı + kural | 1 | O |

### 3.2 Pro Panel, Harness proD, Preplanning, Fluid

| # | İşlev | Nasıl çalışır + standart | D | VoltCAD kanıtı | Uygulama planı | E | Değ |
|---|---|---|---|---|---|---|---|
| P1 | Pano mekanik modeli: gövde, montaj plakası, TH35 ray, kanal, yerleşim ve yasak alan, montaj ızgarası; **SIMARIS project alan/sütun düzeni ile birleşik** | 9 noktalı tutamaç (https://www.eplan.help/en-us/infoportal/content/Plattform/2.9/Content/htm/cabinetgui_h_geraetplatzieren.htm). EN 60715 TH35. Alan tipleri: giriş, kuplaj, çıkış, kompanzasyon (SIMARIS project) | Y | Yok; `model3d` ve `view3d` altyapısı var | **Tek `src/cabinet.js`**: hem alan/sütunlu şalt panosu (form, IP, InA) hem plaka-ray-kanal modeli. Rapor 2'deki `swbd.js` ve rapor 4'teki `cabinet.js` birleştirildi. PANOYERLESIM komutu, DXF blok + XDATA, 3DFACE | 10 | Y |
| P2 | Yerleştirilmemiş cihaz listesi, raya boşluksuz dizme, modüler muhafaza seçimi | https://eplan.help/en-us/infoportal/content/Plattform/2024/Content/htm/cabinetgui_h_lueckenlosaufreihen.htm ; DIN 43880 modülü 17,5 / 18 mm | Y | Cetvelde cihazlar var, fiziksel boyut yok | `unplacedDevices`, `packRail` (first-fit). Muhafaza seçimi packRail sonucundan çıkar (rapor 2 `enclosure.js` buraya katıldı). Yedek %20 | 5 | Y |
| P3 | Montaj açıklığı ve çakışma denetimi | https://www.eplan.help/en-us/Infoportal/Content/Plattform/2.9/Content/htm/cabinetgui_h_kollisionskontrolle.htm | Y | Yok | AABB + ızgara kovası; kurallar PANO-CAKISMA ve PANO-ACIKLIK. Pano odası koridoru (HD 60364-7-729) aynı motorda | 3 | O |
| P4 | Sanal kablolama: kanal ağı grafiği, en kısa yol, iletken boyu | Kanal boşluk toleransı ~5 mm, kesit geçişinde +2 mm, büküm düzeltmesi (https://www.eplan.help/en-us/infoportal/content/Plattform/2.9/Content/htm/connectionsettingsgui_r_einstellungenverlegung.htm) | Y | autocircuit bina güzergâhı çiziyor; pin düzeyi yok | `src/wiring.js`: kanal grafiği + Dijkstra, schemnet bağlantıları | 10 | Y |
| P5 | Kanal ve tava doluluğu (%) + bina kablo tavası gruplaması → Iz düzeltmesi | Doluluk = Σπd²/4 ÷ A. EPLAN **program varsayılanı** %70 / %80; temkinli ön ayar %40 / %50 (NFPA 79 atfı **doğrulanmadı**). Bina: IEC 61537, IEC 60364-5-52 B.52.20/21 (https://eplan.help/en-us/Infoportal/Content/Plattform/2.9/Content/htm/routinggui_h_fuellgradanzeigen.htm) | Y | Yok | `ductFill` hem pano kanalında hem autocircuit tavasında; tava başına devre sayısı `groupFactor()`'a otomatik beslenir | 3 | Y |
| P6 | İmalat tel listesi (CSV / XLSX, makine şablonu) | https://www.eplan.help/en-us/infoportal/content/Plattform/2.9/Content/htm/productionwiringgui_k_start.htm ; IEC 60204-1 13.2.4 renkleri; DIN 46228 yüksük | Y | Yok | `src/wirelist.js`; kullanıcı sütun şablonu. Komax / Rittal biçimleri yazılmaz | 3 | Y |
| P7 | Bakır bara imalatı: büküm, açınım, delik, DXF / NC | https://eplan.help/en-us/Infoportal/Content/Plattform/2.9/Content/htm/copper_k_abwicklung.htm. Açınım L = Σ düz boylar + Σ θ·(r + k·t); büküm tablosu kullanıcıdan. DIN 43673 delik deseni atfı doğrulanmalı | Y | Yok | `src/busbar-fab.js` (hesap tarafı S26 ile ayrı). BARA komutu | 7 | O |
| P8 | Plaka ve kapak delik/kesim verisi: DXF katman eşlemesi + 1:1 PDF şablon | https://eplan.help/en-us/Infoportal/Content/Plattform/2.9/Content/htm/ncgui_k_start.htm | Y | `dxfwriter.js` ve `pdf.js` hazır | `src/ncexport.js`, DELIKDXF komutu; katman adı işlem türünü taşır (DRILL_4.2, CUT_92x92) | 4 | Y |
| P9 | 2B pano ön görünüşü, ölçülendirme, lejant | Performance Description | K | Tek hat ve tablo çizimi var | `viewEntities` + `smartdim` + lejant tablosu | 3 | Y |
| P10 | 3B pano ve nötr dışa aktarma | STEP/JT yerine glTF/STL; IFC Dalga 3'te | K | `export3d.js` | 3DFACE'e dönüştürünce kendiliğinden çalışır. STEP için OCCT (Dalga 4) | 2 | O |
| P11 | Isıl tasarım entegrasyonu (yoğunluk haritası, klima alanı) | IEC TR 60890 | W2 | `d2/thermal` | S28 ile aynı bağlantı + W/dm² ısı haritası | 2 | O |
| P12 | Adım adım montaj ve kablolama kılavuzu (tek HTML) | Smart Wiring benzeri (https://www.eplan.help/en-us/Infoportal/Content/ESW/2022/Content/htm/smartwiring_connection_list_detail_view.htm) | Y | Yok | glTF + tel listesi + küçük görüntüleyici; çevrimdışı çalışır | 4 | D |
| H1 | Kablo demeti topolojisi, demet çapı, 1:1 nailboard, konnektör tabloları, KBL | https://www.eplan.help/en-us/Infoportal/Content/harness/2.9/Content/htm/NLB_Nailboard_Environment.htm ; VDA 4964 / 4968 (https://ecad-wiki.prostep.org/specifications/vec/guidelines/). D ≈ kp·√Σd², kp 1,1–1,25 (yaklaşık) | Y | Yok | `src/harness.js`, DEMET komutu; WireViz YAML ve KBL 2.4 dışa aktarma | 8 | D |
| F1 | Ön planlama: segment ağacı, şablon, "tamamlandı" durumu, liste içe aktarma, detaya aktarma, denetim | https://www.eplan.help/en-us/infoportal/content/Plattform/2026/Content/htm/planninggui_k_vorgehensweise.htm | K | Pano ağacı ve kolon şeması var | `src/preplan.js` ONPLAN: Türk tipi yük listesi Excel'inden segment ağacı → cetvel + tek hat; iki yönlü "senkron değil" işareti; erken trafo ön boyutu | 8 | Y |
| F2 | Preplanning'in asıl alanı: PCT proses döngüleri ve P&ID (IEC 62424, ISA-5.1) | EPLAN Preplanning | Kapsam dışı | — | Yalnız not; öncelik yok. "Ön planlama kapsandı" denmemeli | 0 | D |
| F3 | Fluid (ISO 1219, DIN 20066 hortum) | https://eplan.help/en-us/Infoportal/Content/Plattform/2.9/Content/htm/ftechnic_k_start.htm | Gerçekçi değil | — | Hedef kitle dışı. Sanal kablolama grafiği ileride hortuma uyarlanabilir | 0 | D |

---

## 4. Ortak veri modeli önerisi

Temel ilke: **tek UID uzayı.** netgraph düğümü = ağ modeli düğümü = Device = Cable = pano yerleşimi. Potansiyel ve ağlar saklanmaz, türetilir (QElectroTech dersi). Bütün değişiklikler `d2/journal` op'ları olarak yazılır.

### 4.1 Proje yapısı (IEC 81346)

```text
project.structure = {
  order: ['==','=','++','+','&'],
  functions:  [{code:'=AYD', desc:'Aydınlatma'} ...],     // işlev yönü
  locations:  [{code:'+TP1', desc:'Tali pano 1', parent:'+B1.K2'} ...], // yer yönü
  docTypes:   [{code:'&EFS', desc:'Akım yolu şeması'} ...]
}
sheet = {layoutId, fn, loc, docType, pageNo, pageType:'multi'|'single'|'overview'|'report'|'cover', grid:{cols:10, rows:'A..F'}, revIndex}
```

Pano adı `+` olarak, devre işlevi `=` olarak eşlenir. Örnek etiket `=AYD+TP1-F3`. ETTY'nin pano/devre numaralandırmasıyla çakışmaz; mevcut `pn.name` ve `c.no` korunur ve `refdes` bunlardan türetilir.

### 4.2 Cihaz ve ürün kataloğu (tek kayıt: Dalga 2 `catalog.js` genişletilir)

```json
{
  "id": "gen-mcb-1p-c16-6ka",
  "kind": "MCB|MCCB|ACB|FUSE|RCD|SPD|CONTACTOR|TERMINAL|CABLE|BUSWAY|TRAFO|GEN|UPS|ENCLOSURE|RAIL|DUCT|PLC",
  "classification": {"etim": "EC000042", "etimVersion": "10.0", "eclass": null, "irdi": []},
  "electrical": {"In": [6,10,16], "poles": 1, "Icn_kA": 6, "Icu_kA": null, "Ics_kA": 6, "Ue": 230, "std": "IEC 60898-1"},
  "trip": {"kind": "MCB|TM|ETU|FUSE", "params": {"curve": "C"}, "tol": {"L": [-0.1,0.1]},
           "curve_points": {"lo": [[1.13,3600]], "hi": [[1.45,3600]]}, "i2t": [[6000, 25000]], "ipeak": []},
  "losses": {"Pv_W_per_pole_at_In": 2.0},
  "mech": {"W":17.5,"H":85,"D":70,"module":{"count":1,"width":17.5},"mountOn":["TH35"],
           "clearance":{"l":0,"r":0,"t":20,"b":20,"front":0},"drillPatterns":[],"terminals":[{"name":"1","x":8.75,"y":0,"dir":"up","section":[1,25]}],"model3d":null},
  "functionTemplates": [{"fnDef":"protect1p","pins":["1","2"],"main":true}],
  "accessories": [],
  "commercial": {"maker": null, "orderNo": null, "price": null, "poz_no": null},
  "source": {"type": "generic|user|import", "ref": "IEC 60898-1 nokta tanımları", "date": "2026-11-30", "version": "1"}
}
```

- Dağıtılan kütüphane **yalnız jeneriktir**: IEC 60898-1 bant noktaları, IEC 60947-2 ±%20, DIN 43880 modülü, EN 60715 rayı. gG kapı değerleri kullanıcı verisidir.
- Üretici verisi kullanıcı tarafından içe aktarılır: CSV/XLSX sütun eşleme sihirbazı, ETIM BMEcat / xChange, ECLASS Advanced XML'den yalnız ölçü ve sınıf alanları, `.vpart` paketi.
- `source` alanı zorunludur. Raporda her sonucun veri kaynağı yazılır ("standart noktalarla tahmin" ya da "üretici tablosu, tarih").
- Seçicilik ve kaskad tabloları ayrı CSV'lerdir: `{up_id, down_id, Is_kA | Icu_backup_kA, kaynak, tarih}`.

### 4.3 Potansiyel ve bağlantı modeli (netgraph ile birleşik)

```text
Katman 0 (d2/netgraph, mevcut): kaynak → trafo → pano/bara → devre → yük   (tesisat düzeyi)
Katman 1 (src/net/model.js):    aynı UID'ler + elektriksel parametreler
   source{kind:grid|mvtrafo|trafo|gen|ups|pv|storage, SkQmax, SkQmin, RX, Sr, uk, Pk, P0, xd2, Ilimit[]}
   bus{kind:panel|busway, sys:'TN-C|TN-S|TT|IT', Un}
   branch{kind:cable|busway|impedance|coupling, dir:none|a2b, swTop, swBot, poles:3|4, locked, fe}
   load{kind:fixed|socket|motor|vfd|evse|cap|dummy|spd, P, cos, ks|kc, phases, THDi}
Katman 2 (src/schemnet.js):     pin düğümleri (uid+pin), iletkenler, köprüler, kesinti noktaları,
   cihaz içi transferPotential çiftleri → potansiyel (transfer dahil) ve sinyal (transfer hariç)
OpMode: {id, name, active, sw:{branchId:'open'|'closed'}}  → hesap sonuçları Map<modeId, result>
```

Kural motoru bulgu şeması (Dalga 2 `rules.js`, tek şema):
`{code, severity: 'error'|'dimfail'|'warn'|'info'|'unchecked', uid:[...], mode?, text, state: 'new'|'fixed'|'ignored', source: 'net'|'dim'|'tcc'|'schem'|'cabinet'}`.
NETDENETIM bulguları da bu şemaya taşınır.

### 4.4 Klemens ve kablo modeli

```text
TerminalStrip {uid, dt:'-X1', loc:'+TP1', partId, endPlate, order:[termUid], levels}
Terminal      {uid, no, level, kind:'L|N|PE|fused|disconnect', bridgeGroup, inner:{uid,pin}, outer:{cableUid,coreId}}
Plug          {uid, dt:'-X5', gender:'m|f', pins:[...]}            // fiş: terminals.js genellemesi
Cable         {uid, dt:'-W12', partId, type:'NYY-J 5x2,5', cores:[{id:'1|BK|GNYE', cs, role:'L|N|PE|SH'}],
               shield, length:{mode:'route|manual', m}, from, to, calcRef: <panel devre satırı uid>}
Wire          {uid, no, from:'=A1+P1-Q1:2', to, cs, color, partId, length_mm, ends:{a:{ferrule,strip}, b:{...}}, bundle, ductPath:[edgeId]}
```

`Cable.calcRef` sayesinde Iz, %e, I²t ve Ik1min kontrolleri şemadaki kablonun kendisine bağlanır.

### 4.5 Koruma cihazı eğri biçimi (açık JSON)

```json
{
  "schema": "voltcad.tcc/1",
  "device": {"catalogId": "user-mccb-250", "type": "MCCB", "In": 250,
             "settings": {"Ir": 0.8, "tr": 5, "Isd": 6, "tsd": 0.1, "i2tS": false, "Ii": 10, "Ig": null, "tg": null}},
  "parametric": {"model": "ETU-LSIG", "tol": {"L": [-0.1, 0.1], "S": [-0.1, 0.1], "I": [-0.15, 0.15]}},
  "curves": {"min": [[1.05, 7200]], "max": [[1.30, 7200]]},
  "letThrough": {"i2t": [[10000, 1.2e5]], "ipeak": [[10000, 9000]]},
  "source": {"type": "user|standard|digitised", "ref": "", "date": "", "license": ""}
}
```

- ETU ve OG röleleri (IEC 60255-151) parametrik olarak formülden üretilir, veri gerekmez.
- Sayısallaştırılmış eğriler (WebPlotDigitizer CSV) `digitised` olarak etiketlenir.
- Ara değer log-log uzayında PCHIP ile bulunur (pandapower sigorta yaklaşımı).

### 4.6 Rapor şablonları

`reports/<ad>.json` = `{type, groupBy, sort, filter, columns:[{field, header, w, unit, fmt}], form:'forms/<ad>.vform', export:['dxf','pdf','csv','xlsx']}`.
`.vform` = antet DXF bloğu + satır yüksekliği + sayfa başına satır sayısı + alan yer tutucuları.

Rapor türleri:
- SIMARIS tarafı: hesap raporu bölümleri, kısa devre listesi, ayar listesi, seçicilik dokümanı (değerlendirilmeyen cihazlar ve sorumluluk notuyla), kayıp listesi.
- EPLAN tarafı: içindekiler, DT listesi, klemens planı, kablo planı, tel listesi, PLC genel bakışı, revizyon tablosu.
- Teknik şartname metinleri `data/spec/tr/*.md` (kendi yazdığımız şablonlar; eval yok).

---

## 5. Yol haritası

### 5.1 Dalga 2 ile birleşenler (eklenmesi gereken alanlar)

| Dalga 2 işi | Durum | SIMARIS/EPLAN için eklenecekler |
|---|---|---|
| netgraph (`d2/netgraph`) | Dalı var | Düğüm tiplerine source/bus/branch/load ve parametre torbası; branch'te `swTop/swBot/poles/locked`; pin düzeyi için ortak union-find API'si (schemnet kullanacak); `simulateOpen` → `energize(mode)` genellemesi; ETKİ kaplamasına seçicilik ve doluluk renkleri |
| Kural motoru (`rules.js`) | **Plan, dal yok** | §4.3'teki bulgu şeması (`dimfail`, `unchecked`, `mode`, `state`); kural paketleri net / dim / tcc / schem / cabinet / preplan; ERC pin tipi matrisi (`src/rules/erc-matrix.json`). Bu iş başlamadıysa Dalga 2c-1 onun çekirdeği sayılır |
| Tip kataloğu (`catalog.js`) | **Plan, dal yok** | §4.2'deki kayıt: `trip`, `losses`, `mech`, `functionTemplates`, `accessories`, `classification`, `source`. Bu iş başlamadıysa Dalga 2c-2 onun çekirdeği sayılır |
| Pano ısıl (`d2/thermal`) | Dalı var | Kayıp fonksiyonları `losses.js`'e taşınır ve dışa açılır; Pv katalogdan; cihaz yüksekliği `cabinet.js`'ten; IEC 60865 kuvveti ayrı `busbar-calc.js`'te |
| Canlı metraj ve maliyet (`d2/boqcost`) | Dalı var | `panel`, `fieldId`, `poz_no` gruplaması; muhafaza, klemens, köprü ve tel kalemleri; ekonomik kesit ve TOC için fiyat sorgusu |
| journal / versions (`d2/journal`) | Dalı var | Adlandırılmış sürüm = "revizyon tamamlandı"; `applyOps dryRun` → Excel içe aktarma önizlemesi; DT yeniden numaralandırma tek adım |
| compare | **Plan, dal yok** | Kayıp/TOC "alternatif dene" ve revizyonda görsel fark buna bağlı; yazılana kadar ertelenir |
| `d2/xref` | Dalı var (DWG dış referansı) | İsim çakışması: elektriksel çapraz referans `crossref.js` / CAPRAZREF olarak adlandırılır |
| Birleştirilmemiş `wf/harmonics`, `wf/mvprot`, `wf/lightning` | Dal var, birleştirilmemiş | Önce birleştirilir; THDi ve OG röle arayüzleri net modeline bağlanır |

### 5.2 Dalga 2c: SIMARIS/EPLAN P0 (14 iş birimi, ~91 g)

Her birim ayrı dalda (`d2c/<ad>`) yazılır. Arayüzler §4'teki şemalarla sabitlenir ve sahte veriler (fixture) ile paralel geliştirilir. Kritik yol: **2c-1, 2c-2 → 2c-4 → (2c-5, 2c-6, 2c-7) → 2c-8.** EPLAN kolu (2c-3, 2c-10…2c-13) SIMARIS kolundan bağımsız yürür.

| Birim | İçerik | Dosyalar | E | Bağımlılık |
|---|---|---|---|---|
| 2c-1 | Bulgu şeması + kural motoru çekirdeği + mesaj paleti (tıkla, zum) | `src/rules.js`, `src/rules/*.js`, `src/ext/messages.js`, `tests/rules.test.js` | 4 | Yok (Dalga 2 rules ile aynı iş, çift yapılmaz) |
| 2c-2 | Katalog kaydı v1 + JSON şema + CSV/XLSX eşleme + ETIM xChange okuyucu + jenerik kütüphane | `src/catalog.js`, `data/catalog/generic/*.json`, `src/ext/catalog-import.js`, `docs/formats/catalog.md` | 5 | Yok (Dalga 2 catalog ile aynı iş) |
| 2c-3 | IEC 81346 refdes + yapı ağacı + sayfa meta/ızgara + DT numaralama | `src/refdes.js`, `src/devtag.js`, `data/iec81346-2.json`, `src/ext/eschema.js` (YAPI, SAYFA, DTNUM) | 5 | Yok |
| 2c-4 | Ağ modeli + işletme modları + sistem tipi + TN-S CEP/4P kuralı | `src/net/model.js`, `src/net/opmodes.js`, `src/ext/netdesign.js` (ISLETMEMODU), `vcadfile.js` (`doc.net`) | 7 | `d2/netgraph` |
| 2c-5 | Yük akışı (faz bazında, karmaşık) + fazörsel ΔU + referans + R(θ) + kompanzasyon bağlantısı | `src/net/loadflow.js`, `src/net/cmatrix.js` | 6 | 2c-4 arayüzü |
| 2c-6 | Kısa devre genişletme: Ik2, Ik1max/min, Ik3min, jeneratör, KGK, Z-bus, P0, CSV, pandapower testleri | `src/sc60909.js`, `tools/validate/*.py`, `tests/sc60909-multi.test.js` | 6 | 2c-4 arayüzü |
| 2c-7 | TCC paketi: ETU LSIG, gG, overlays, zarf, Ikmin/max çizgileri, tablo içe aktarma, EGRI penceresi + kilit | `src/tcc/{devices,fuse,overlays,envelope,tables}.js`, `src/ext/tccview.js`, `selectivity.js` uyarlaması | 8 | 2c-2 şeması |
| 2c-8 | Boyutlandırma motoru: 4 kriter + I²t + PE/N + paralel + kilit + kapsam; `protection.js` (Tablo 41.1, TT, KAK tipi, SPD); `sizeCircuits` delegasyonu | `src/net/dimension.js`, `src/net/protection.js`, `panel.js`, `elreport.js` bölümü | 7 | 2c-5, 2c-6, 2c-7 (fixture ile önceden başlar) |
| 2c-9 | Kayıplar + trafo/jeneratör seçimi + TOC/PEI + KAYIPRAPOR | `src/losses.js` (thermal'den taşınır), `src/net/sources.js`, `src/ext/eeloss.js` | 4 | `d2/thermal`, 2c-5 |
| 2c-10 | Cihaz/işlev modeli + çapraz referans + kesinti noktaları + yeni IEC 60617 şema sembolleri | `src/devices.js`, `src/crossref.js`, `symbols.js` (bobin, NO/NC, klemens, kesinti) | 9 | 2c-3 |
| 2c-11 | schemnet (pin düzeyi potansiyel) + klemens/fiş + kablo damar + tel numaralama | `src/schemnet.js`, `src/terminals.js`, `src/cables.js`, `src/wirenum.js` | 10 | 2c-10, `d2/netgraph` |
| 2c-12 | Rapor motoru + `.vform` + gezinmeli PDF (yer imi, köprü) + XLSX | `src/reports.js`, `forms/*.vform`, `src/pdf.js` (Outlines/Link), `src/ext/xlsio.js` | 8 | 2c-3 (2c-10/11 raporları sonradan eklenir) |
| 2c-13 | Pano yerleşimi v1: cabinet modeli (alan + plaka/ray/kanal), packRail, muhafaza seçimi, 2B görünüş + lejant, IEC 61439 anma kontrolleri, çakışma | `src/cabinet.js`, `src/ext/cabinet.js` (PANOYERLESIM), `panel.js newPanel` alanları | 9 | 2c-2 |
| 2c-14 | Entegrasyon: `wf/harmonics` + `wf/mvprot` birleştirme, THDi/OG röle arayüzleri, NETDENETIM bulgularının yeni şemaya taşınması | `src/harmonics.js`, `src/mvprot.js`, `src/ext/impact.js` | 3 | 2c-1 |

Toplam ≈ 91 g. 4 geliştiriciyle yaklaşık 5–6 takvim haftası sürer. Sınırlayıcı unsur kritik yoldur (2c-4 → 2c-8 ≈ 20 g).

### 5.3 Sonraki dalgalar

**Dalga 3 (P1, ~110 g):**
- Seçicilik/arıza simülasyonu S10 (4)
- Bara kanalı S12 (4), yangın dayanımı S13 (2), kompanzasyonun ağa bağlanması S14 (2), motor/VFD S19 (4)
- Ağ görünümleri ve mod paftaları S21 (5), dokümantasyon CSV ve vcnet S22 (4), AGTASARIM sihirbazı S23 (4)
- Bütçe/poz ve şartname S25 (6), bara kısa devre kuvveti S26 (3)
- Makro/şablon `.vmac` E11 (8), SEMAURET E20 (8), ön planlama F1 (8)
- Cihaz seçimi E12 (4), şema kuralları E13 (4), revizyon E14 (3), Excel round-trip E17 (4)
- Sanal kablolama P4 (10), kanal/tava doluluğu P5 (3), tel listesi P6 (3), NC delik DXF P8 (4), 2B/3B görünüş P9/P10 (5), ısıl entegrasyon S28/P11 (3), çakışma P3 (3)

**Dalga 4 (P2, ~75 g):**
- PLC E10 (8), AutomationML E18 (5), `.vpart` / Data Portal eşdeğeri E19 (6), kara kutu E9 (3), çeviri E21 (4), kumanda beslemesi E22 (1)
- Bakır bara imalatı P7 (7), montaj kılavuzu P12 (4), kablo demeti H1 (8)
- IEC 60364-8-1 puanlama, ağırlık merkezi ve ölçüm konsepti S18 (7)
- IFC eşlemesi (Dalga 3/4 IFC işine bağımlılık olarak; ayrı efor sayılmaz)

---

## 6. Açık kaynak benzerleri ve dersler

| Proje | Lisans | Kullanım | Ders |
|---|---|---|---|
| pandapower (https://github.com/e2nIEE/pandapower) | BSD-3 | Test oracle'ı: IEC 60909 max/min, 1/2/3 faz; yük akışı. Koruma modülü (OC röle, sigorta PCHIP) | Topoloji ile anahtar durumu ayrıdır (switch tablosu) → işletme modu tasarımı. `scaling` alanı = eşzamanlılık katsayısı |
| Power Grid Model (https://github.com/PowerGridModel/power-grid-model) | MPL-2.0 | Yalnız yöntem ve doğrulama verisi | Asimetrik hesap ve batch senaryo × mod |
| OpenDSS (https://sourceforge.net/projects/electricdss/) | BSD-3 | Kayıp ve yük akışı karşılaştırması | EnergyMeter bölge kaybı; loadshape ile yıllık kayıp |
| GridCal / VeraGrid (https://github.com/SanPen/GridCal) | MPL-2.0 / LGPL (sürüme göre doğrulanmalı) | Yalnız fikir | Anahtar durumundan topolojik işleme → `energize()` |
| relay_coordination (https://pypi.org/project/relay-coordination/) | Doğrulanmadı | Yalnız fikir | IEC 60255 / IEEE eğri ailelerini tek arayüzde toplama |
| QElectroTech (https://github.com/qelectrotech/qelectrotech-source-mirror) | GPL-2.0+ (GPL-3 ile uyumlu) | Atıfla algoritma: potansiyel yayılımı, autoNum, TerminalStrip, tek proje veritabanı; `.elmt` içe aktarma (koleksiyon CC-BY 3.0, paketlenmez) | Raporlar tek modelden sorgulanmalı; klemens modeli baştan şemaya oturtulmalı |
| KiCad eeschema (https://gitlab.com/kicad/code/kicad) | GPL-2.0+ | Fikir: CONNECTION_GRAPH, sürücü önceliği, ERC matrisi | Artımlı yeniden hesaplama; düzenlenebilir ERC matrisi = EPLAN denetim şeması |
| WireViz (https://github.com/wireviz/WireViz) | GPL-3.0 | YAML içe ve dışa aktarma | Metin tabanlı demet tanımı; şema değişebilir, sürüm denetlenmeli |
| FreeCAD Cables WB (https://wiki.freecad.org/Cables_Workbench/en) | Doğrulanmadı | Yalnız fikir (ray 50/125 mm) | Açık kaynakta tam bir pano yerleşim aracı yok; 2,5B yaklaşım yeterli |
| SheetJS CE (https://git.sheetjs.com/sheetjs/sheetjs) | Apache-2.0 | XLSX bağımlılığı (resmî dağıtım) | UID sütunu olmadan round-trip güvenilmez |
| AutomationML (https://github.com/AutomationML) | Depo bazında (çoğunlukla MIT) | XSD ve örnekler test fikstürü olarak | Kalıcı GUID ve AR APC uyumu |
| ETIM (https://www.etim-international.com/) | Model ücretsiz (kayıtla) | Sınıf ve özellik kodları, BMEcat/xChange içe aktarma | Fonksiyon şablonu ETIM'de yok; kural tabanlı türetilmeli |
| ECLASS / IEC CDD (https://cdd.iec.ch/) | ECLASS lisanslı; CDD göz atma serbest | Yalnız IRDI referansı | Eşleme ada göre değil IRDI'ye göre yapılmalı |
| ProSTEP KBL/VEC (https://ecad-wiki.prostep.org/specifications/vec/guidelines/) | XSD açık | Demet dışa aktarma alt kümesi | Topoloji, segment, tel, pin modeli |
| ngraph.path, maker.js, Clipper2 | MIT / Apache-2.0 / BSL-1.0 | Kanal ağında en kısa yol; çokgen işlemleri | Ağ küçük; ağır kütüphane gerekmez |

Ortak ders: açık kaynakta **SIMARIS benzeri "ağ + işletme modu + otomatik boyutlandırma + seçicilik" ile EPLAN benzeri "şema + klemens + pano" akışını aynı modelde birleştiren bir araç yok.** VoltCAD'in özgün konumu tam olarak bu boşluktur.

---

## 7. Hukuki notlar ve dürüst sınırlar

1. **Markalar.** SIMARIS (design/project/curves/therm), SIVACON, SENTRON, ALPHA, GEAFOL, 8PS, 3WL/3VA ve ETU adları Siemens AG'ye; EPLAN, Electric P8, Pro Panel, Harness proD, Preplanning, Smart Wiring, Data Portal ve EDZ adları EPLAN GmbH & Co. KG'ye; Rittal, Perforex, Komax, Schleuniger, Steinhauer, WAGO ve Phoenix Contact adları ilgili sahiplerine aittir.
   - Bu adlar arayüzde, komutlarda, dosya biçimi adlarında ve pazarlamada **kullanılmaz**.
   - Komut adları özgün ve Türkçedir: AGTASARIM, ISLETMEMODU, EGRI, KAYIPRAPOR, PANOYERLESIM, CAPRAZREF, KLEMENSPLAN, TELLISTESI, SANALKABLO, ONPLAN, DEMET.
   - Belgelerde yalnız olgusal bağlamda ve ölçülü anılır (örneğin "X'ten aktarım").
2. **Kopyalanmayacaklar.**
   - Siemens tarafı: cihaz portföyü ve sipariş numaraları, tolerans bantları, I²t ve cut-off eğrileri, seçicilik ve kaskad tabloları, SIMARIS therm kayıp değerleri, 8PS ve muhafaza azaltma tabloları, SIVACON alan tipleri ve ölçüleri, GEAFOL verileri, ihale metinleri, fiyatlar.
   - EPLAN tarafı: makrolar (.ema/.ems/.emp/.emv), formlar, sembol kütüphaneleri, parça veritabanı, büküm tabloları, Data Portal içerikleri.
   - **Dosya biçimleri okunmaz ve yazılmaz**: `.sx/.sdx/.profile`, `.elk/.edb`, EDZ/EPDZ, makineye özel NC ve tel biçimleri. Tersine mühendislik ve EULA riski vardır.
   - Bunların yerine açık JSON/CSV şemaları kullanılır ve kullanıcı kendi indirdiği veriyi içe aktarır.
3. **Standartlar telif kapsamındadır.**
   - Kodda yalnız madde numarası, formül ve sayısal sabit kullanılır; metin ve tablo belgeye birebir aktarılmaz.
   - IEC TR 60890 katsayıları, IEC 60269 kapı değerleri ve IEC 60204-1 Tablo 5, satın alınmış standarttan sayısallaştırılan **kullanıcı verisi** olarak tutulur. Uygulamayla dağıtılmadan önce lisans riski değerlendirilmelidir.
   - Not: mevcut `ampacity.js` IEC 60364-5-52 tablo değerleri içeriyor; bu durum ayrıca gözden geçirilmelidir.
   - AB 548/2014 tabloları ve ETTY/EPDK değerleri kamu hukuk metnidir; kaynak belirtilerek kullanılabilir.
4. **Veri lisansı.** ECLASS içeriği dağıtılmaz; yalnız IRDI ile referans verilir. ETIM kodları serbest kullanılabilir, atıf yapılır. Üretici katalogları (WAGO, Phoenix Contact ECLASS Advanced, Rittal ölçüleri) her üreticinin kullanım şartı okunmadan dağıtılmaz.
5. **Açık kaynak uyumu.** pandapower (BSD-3), OpenDSS (BSD), QElectroTech (GPL-2+), WireViz (GPL-3), SheetJS CE (Apache-2) GPL-3.0 ile uyumludur. Kod uyarlanırsa dosya başlığında atıf ve lisans korunur. relay_coordination, GridCal ve FreeCAD Cables lisansları doğrulanmadan kod alınmaz.
6. **Dürüst sınırlar.**
   - VoltCAD bir **mühendislik yardımcısıdır, onaylı hesap aracı değildir.** Tüm sonuçlar yetkili elektrik mühendisinin kontrolünü gerektirir. Hiçbir sonuç IEC 61439 tasarım doğrulaması ya da sertifikasyon yerine geçmez; EDAŞ, belediye ve TSE onaylarının yerini tutmaz.
   - Seçicilik ve back-up sonuçları üretici test verisi olmadan **"standart noktalarla tahmin"** olarak etiketlenir. SIMARIS bile kesin seçiciliğin ancak testle kanıtlandığını belirtir. Mevcut `selectivity.js` bu ilkeyi zaten izliyor ("üretici seçicilik tablosuyla doğrulayın") ve bu korunur.
   - Raporda değerlendirmeye alınmayan cihazların listesi ve bir sorumluluk notu bulunur.
   - Doğrulanmamış atıflar "yaygın uygulama" ya da "doğrulanmalı" olarak işaretlendi ve düzenlenebilir parametre yapıldı. Bunlar: gG 1,6:1 oranı (üretici kuralı), NFPA 79 %50 doluluğu, DIN 43673 delik deseni, IEC 60364-4-44 444.4.7 CEP maddesi, IEC 60909 motor maddesinin baskısı, IEC 60364-8-1 puan ölçeği ve sınıf adları, KGK ve jeneratör akım katsayıları.
   - Kapsam dışı kalanlar: EPLAN Fluid (hidrolik/pnömatik), PCT/P&ID ön planlaması, STEP/JT B-rep (OCCT, Dalga 4), makine üreticisine özel NC biçimleri.
   - Bu belge, okunan kamu belgelerinin işlev özetidir. Ayrıntılı davranış farkları (örneğin SIMARIS'in kaskad algoritmasının yayımlanmış tablolardan sapması) birebir taklit edilmez; standart yöntem esas alınır.
