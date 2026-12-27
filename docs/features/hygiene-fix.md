# OVERKILL / HIJYEN — inceleme düzeltmeleri (Dalga 2)

<!-- geliştirici -->

Ana belge: [hygiene.md](hygiene.md). Bu sayfa inceleme sonrası yapılan davranış değişikliklerini özetler.

| Konu | Önce | Şimdi |
|---|---|---|
| XREF | Dosyadan açılan çizimde çözümlenmemiş XREF bloğu (bayraksız, içi boş) "boş blok" sayılıyordu: AUDIT eklemeyi, PURGE tanımı siliyordu. | `parser.worker.js` BLOCK_RECORD bayrağını (DXF 70; 4 xref, 8 overlay) taşır. `isXrefBlock`: `_xref`, bayrak 4/8, `|` içeren ad ya da **bayrağı bilinmeyen + handle'lı + içi boş** blok XREF sayılır; AUDIT, OVERKILL ve PURGE dokunmaz (AutoCAD AUDIT/PURGE davranışı). |
| Kopuk polyline birleştirme | Uçları buluşan aynı özellikli iki polyline, XDATA'ları farklı olsa da birleşiyor, ikincinin XDATA'sı ve UID'si kayboluyordu. | XDATA'sı farklı olanlar birleşmez; genişletme sözlüğü / reaktör taşıyanlar hiç birleşmez. XDATA'sı birebir aynı olanlar birleşir. |
| Yay ucunun yapıştırılması | Yalnız yay açısı değişiyordu; uç kendi dairesinde kalıyor, açıklık kapanmıyordu ama raporda "kapatıldı" yazıyordu. | `moveArcEnd`: yay, öteki ucu + orta noktası + hedef noktadan geçen daireye yeniden kurulur (çevrel çember). Kurulamazsa yay değişmez ve küme "kapatıldı" sayılmaz. |
| -OVERKILL harfleri | Kısmi örtüşme `L`; Ignore'da AutoCAD'in `L`, `PL`, `M`, `T` sözcükleri reddediliyordu; "Select objects" sorulmuyordu. | AutoCAD harfleri: `D/I/O/P/T/E/A` (+ VoltCAD eki `B`; eski `L` geriye uyumlu). Ignore: `N/A/C/LA/L/LTS/LW/T/TR/PL/M`. Seçim yoksa önce `Nesneleri seçin [ALL/P/L]` sorulur; `-OVERKILL ALL ⏎ ⏎` betikleri adım kaymadan çalışır. |
| Başarım | Eş doğrultulu doğru adayları eksen kutusu taramasıyla bulunuyordu; uzun paralel örtüşen doğrularda O(n²) (20 000 doğru ~1,6–1,9 s, 50 000 ~4–12 s, ana iş parçacığı donuyordu). | `linePairs`: doğrultu açısı kovaları + döndürülmüş çerçevede dik şeritler + şerit içi tarama. 20 000 doğru ~0,1 s, 50 000 ~0,3 s. Çift polyline adayları köşe noktasında taranır. |

## Sınırlar
- Bayrağı bilinmeyen (eski `.vcad`) çizimlerde gerçekten boş ve kullanılmayan bloklar, XREF olma olasılığı nedeniyle PURGE ile silinmez.
- `-OVERKILL` seçim isteminde pencere / tıklama ile seçim yoktur; seçimi komuttan önce yapın ya da `ALL`, `P`, `L` kullanın.
- `A` (ilişkisellik) seçeneği betik uyumu için kabul edilir, etkisi yoktur.

Testler: `tests/hygiene.test.js` (XREF, XDATA'lı birleştirme, yay açıklığı, -OVERKILL betiği), `tests/overkill.test.js` (AutoCAD harfleri, uzun paralel doğrularda başarım).
