# Eski dalların birleştirilmesi (Dalga 2c-14a)

<!-- geliştirici -->

Bitmiş ama `dalga-1`'e alınmamış üç dal `d2x/legacy` dalına cherry-pick ile alındı, güncel mimariye (ext-api kancaları, `count.js` metraj kuralı, Windows test ortamı) uyarlandı ve mühendislik bağıntıları yeniden denetlendi. Araştırma belgesi: `docs/arastirma/2026-11-30-simaris-eplan-entegrasyonu.md` §1.2 ve §5.2 satır 2c-14.

| Dal | Özellik | Kod | Ayrıntılı belge |
|---|---|---|---|
| `origin/wf/harmonics` | THDi / TDD / THDv, IEEE 519-2022, IEC 61000-3-6 toplama, rezonans, K-faktörü / IEEE C57.110, nötr akımı, IEC 60364-5-52 Ek E | `src/harmonics.js`, `src/ext/harmonics.js` | [harmonics.md](harmonics.md) |
| `origin/wf/mvprot` | OG/AG röle koordinasyonu, IEC 60255-151 / IEEE C37.112 ters zamanlı eğriler, IEC 60076-5 trafo noktaları | `src/mvprot.js`, `src/ext/mvprot.js` | [mvprot.md](mvprot.md) |
| `origin/wf/lightning` | IEC 62305-3 yuvarlanan küre (plan/kesit), ağ, iniş iletkenleri, ayırma mesafesi, metraj | `src/lightning.js`, `src/ext/lightning.js` | [lightning.md](lightning.md) |

## Komutlar
- **HARMONIK** / HARMONİK / HARMONICS / THD — harmonik analizi diyaloğu, çizime yerleştirme (E-HARMONIK), rapor bölümü.
- **KORUMA** / ROLEKOORD / RÖLEKOORD / MVPROT / RELAYCOORD — koruma koordinasyonu düzenleyicisi, zaman–akım grafiği (E-KORUMA-TCC).
- **YK** / YILDIRIM / LPS (merkez) ve alt komutlar: YKCUBUK (LPSROD), YKPLAN (LPSPLAN), YKUC (LPSTIP), YKKESIT (LPSSECTION), YKAG (LPSMESH), YKINIS (LPSDOWN), YKAYIRMA (LPSSEP), YKMETRAJ (LPSBOQ). İngilizce eş adlar bu birimde eklendi.
- Kalıcılık: proje verileri `.vcad` içinde `ext.harmonics`, `ext.mvprot`, `ext.lightning` (extData); çizim çıktıları DXF'e normal nesneler (LINE / LWPOLYLINE / TEXT / MTEXT / INSERT + ATTRIB / HATCH) olarak yazılır.

## Mimari uyarlamalar
- `src/ext-api.js`: yeni kancalar dosya sonundaki `// ---- d2x/legacy ----` bloğundadır; mevcut `registry` nesnesi ve başlık yorumları değiştirilmedi.
  - `registerBoqSection((doc) => ({rows, notes?, skipBlocks?}))` — metraj (`src/boq.js` `projectBoq`) ek satırları; `skipBlocks` genel "Semboller / bloklar" sayımından düşülür. Hatalı kanca metrajı engellemez.
  - `registerHarmonicSource(fn, ad)`, `getHarmonics(doc?)`, `getHarmonicThdi(key = 'bus', doc?)` — THDi'yi sonraki modüllere (N kesiti, kayıplar, VFD yükü) açar. Profil biçimi: `{source, key, label, I1, Irms, THDi, THDi3n, TDD?, IN, K, lossFactor, spectrum}`; yüzdeler % cinsinden.
- `src/boq.js`: lightning dalının kancası, `dalga-1`'deki `insertCount` (MINSERT sütun × satır) kuralıyla birleştirildi.
- `src/harmonics.js` modül dışa aktarımları: `spectrumThdi`, `spectrumThdi3n`, `rmsFactor`, `conductorLossFactor`, `neutralRatio`, `harmonicProfile`, `projectHarmonicProfiles`.
- Testler Windows'ta: libredwg WASM yolu `fileURLToPath` ile (önceki `URL.pathname` Windows'ta `C:\C:\…` üretiyordu); SVG XML denetimi Python'a komut satırı argümanı yerine geçici dosyayla verilir (ENAMETOOLONG); ezdxf / Python yoksa ilgili denetimler atlanır.

## Bağıntı denetimi (yeniden türetme, madde numaraları)
- **IEC 60255-151:2009 madde 4.4.1.3, denklem (1)/(2):** t = TMS·[k/((G/GS)^α − 1) + c], G > GD için GD. Sabitler (k; α; c): SI 0,14; 0,02; 0 — VI 13,5; 1; 0 — EI 80; 2; 0 — IEEE MI 0,0515; 0,02; 0,114 — VI 19,61; 2; 0,491 — EI 28,2; 2; 0,1217 (IEEE C37.112-1996 Tablo 1 ile aynı: A = k, B = c, p = α). LTI 120; 1; 0 (IEC 60255-3 / BS 142 kökenli, 60255-151 Ek A'da yok). Denetim: M = 10, TMS = 1 → 2,971 / 1,5 / 0,808 / 1,207 s. **Sonuç: doğru.**
- **Dyn trafo yansıması (simetrili bileşenler):** AG faz-faz arızasında OG'de bir hatta 2/√3 × (indirgenmiş AG faz-faz akımı) = indirgenmiş Ik3; AG faz-toprak arızasında iki hatta 1/√3 × (indirgenmiş Ik1); üçgen sargı sıfır bileşeni hatta geçirmez. **Düzeltme:** kod doğruydu; kaynak yorumu ve belge çarpanı "AG 3 faz arıza tabanında" diye yanlış ifade ediyordu — düzeltildi.
- **IEC 60076-5:2006 madde 4.1.2–4.1.3:** I = U/(√3·(Zt + Zs)), Zt = uk·Ur²/(100·Sr), Zs = Us²/S, 2 s. **Doğru.**
- **IEEE 519-2022 Tablo 1 / Tablo 2** (≤ 1 kV %5 / %8; 1–69 kV %3 / %5; TDD 5/8/12/15/20; h ≤ 6 çiftler %50). **Doğru.** **IEC TR 61000-3-6 Tablo 3** toplama üsleri α = 1 / 1,4 / 2. **Doğru.**
- **Rezonans:** Zs + Zb = 0 → h_r = √(Xc/(X1 + XL)); p = 0 için √(Sk/Qc); filtre h_s = 1/√p. **Doğru** (kompanzasyon modülüyle aynı).
- **IEEE C57.110:** FHL = Σ(Ih/I1)²h² / Σ(Ih/I1)²; Imax(pu) = √(PLL-R/(1 + FHL·PEC-R)); UL 1561 K-faktörü Irms tabanında FHL'ye eşittir. **Doğru.**
- **Nötr ve IEC 60364-5-52 Ek E:** dengeli 3F4T'de IN,h = 3·Ih (h = 3k). AMD1:2024 Tablo E.52.1 katsayıları kayıp dengesi yaklaşımıyla (k ≈ 1/√(1 + 4x²) eşit kesit, 1/√(1 + 7x²) yarı kesit) ±0,006 içinde tutarlı; AMD1 öncesi tablo (0–15 % / 15–33 % / 33–45 % / > 45 %; 1 / 0,86 / 0,86 / 1). **Doğru.** Not: 2009 tablosu yalnız 3. harmoniği anar; kod tüm 3'ün katlarını kullanır (güvenli taraf).
- **IEC 62305-3:2010** Tablo 2 (R 20/30/45/60 m; göz 5/10/15/20 m), Tablo 4 (iniş aralığı 10/10/15/20 m), 5.3.3 (en az 2 iniş), 6.3 denklem (4) s = ki·(kc/km)·l, Tablo 10–12 (ki 0,08/0,06/0,04/0,04; km 1/0,5; kc 1/0,66/0,44). Küre geometrisi r = √(2Rh − h²), sehim p = R − √(R² − (d/2)²) Pisagor'dan. **Doğru.** IEC 62305-2 risk hesabı bu dallarda yoktur; sonradan eklenen `YILDIRIMRISK` komutuyla yapılır ve önerilen YKS sınıfı YK penceresine aktarılabilir (bkz. [earthlp](earthlp.md)).

## Kabuller ve sınırlamalar
- Örnek veriler (varsayılan 400 V / 1000 kVA trafo, ideal 6 darbeli yük, KORUMA "Örnek yükle", LPS III / 2 m çubuk) yalnız gösterim içindir ve arayüzde öyle etiketlenir; üretici eğrileri / spektrumları kullanıcı tarafından içe aktarılır. Hazır üretici kütüphanesi yoktur.
- Bulgular (UYGUN DEĞİL satırları) kural motorundan gelir: `harm`, `prot` ve `lps` paketleri KURALDENETIM ile çalışır, MESAJLAR paletinde görünür ve raporun "4. Sonuç" listesine girer (bkz. [findings](findings.md)).
- Harmonik sıfır bileşen empedansı ayrıca modellenmez (bkz. harmonics.md). Röle reset karakteristiği, yön/diferansiyel kademeleri yoktur. Yıldırımda koruma açısı yöntemi yoktur.

## Testler
`tests/harmonics.test.js`, `tests/harmonics-draw.test.js`, `tests/mvprot.test.js`, `tests/mvprot-output.test.js`, `tests/lightning.test.js`, `tests/lightning-dxf.test.js`, `tests/lightning-ext.test.js` (dallardan) ve `tests/legacy.test.js` (bu birim: kanca yerleşimi, metraj kancası, THDi arayüzü, sabitlerin yeniden türetilmesi, Dyn çarpanı, IEC 62305-3 değerleri).
