# Doğrulama koşumu (isteğe bağlı)

VoltCAD'in ağ hesaplarını bağımsız açık kaynak araçlarla karşılaştırmak için geliştirici betikleri. **Hiçbiri VoltCAD'in
bağımlılığı değildir**; ürüne girmez, `npm test` bunları çalıştırmaz. Araçlar kurulu değilse betikler bilgi verip
başarıyla çıkar.

| Betik | Ne karşılaştırır | Gereksinim |
|---|---|---|
| `make_cases.mjs` | KURGUSAL örnek ağları VoltCAD ile çözer, tek dışa aktarıcı çekirdeğinden (`src/export/net/`) `.json` (vcnet + sonuçlar), `.dss`, `.py`, `.m` yazar | Node |
| `lf_compare.py` | Yük akışı: bara faz-nötr gerilimleri VoltCAD ↔ OpenDSS (4 iletkenli dengesiz, birebir model) ve ↔ pandapower `runpp` (dengeli) | `pip install opendssdirect.py` ve/veya `pip install pandapower` |
| `sc_pandapower.py` | Kısa devre (IEC 60909) en büyük akımlar VoltCAD ↔ pandapower (2c-6) | `pip install pandapower` |
| `ids/export_sample.mjs`, `ids/validate_ids.py` | IFC4 dışa aktarma (ifcout): KURGUSAL örnek çizimin IFC'si `ifcopenshell.validate` ile, örnek IDS (`ids/ornek-elektrik.ids`) ifctester ile doğrulanır; belirtim sonuçları VoltCAD'in yerleşik IDS doğrulayıcısıyla karşılaştırılır (`docs/features/ifcout.md` §7.2) | `pip install ifcopenshell ifctester` |

## Kullanım

```sh
node tools/validate/make_cases.mjs                 # çıktı: tools/validate/out (depoya girmez)
python -I tools/validate/lf_compare.py             # ya da: python -I tools/validate/lf_compare.py <klasör>
python -I tools/validate/sc_pandapower.py
```

Kendi projenizi karşılaştırmak için VoltCAD'de **AGEXPORT** komutuyla "Tümü" biçimini ve "VoltCAD sonuçlarını göm"
seçeneğini kullanın; aynı ada sahip `.json`, `.dss` ve `.py` dosyalarını bir klasöre koyup `lf_compare.py <klasör>`
çalıştırın. Pano eşzamanlılık katsayıları (ks) dışa aktarılmaz: yükler anma değerleriyle yazılır ve gömülü VoltCAD
sonuçları aynı ağın ks'siz çözümüdür (YUKAKISI tablosundan farklı olabilir).

## Ölçütler ve beklenen farklar

- **OpenDSS**: VoltCAD yük akışıyla aynı 4 iletkenli model yazılır (fazlar arası kuplaj yok, nötr kaynakta topraklı,
  1F yükler faz-nötr, 3F yükler üçgen). Fark < %0,1 · 230 V beklenir. Sıfır empedanslı dallar OpenDSS'te `switch=yes`
  (çok küçük empedans), ideal kaynaklar çok küçük iç empedansla yazıldığından mV düzeyinde fark olabilir.
- **pandapower `runpp`**: pozitif bileşen (dengeli) çözümdür. Yalnız tümü 3F yüklü ağlarda sıkı karşılaştırılır; tek
  fazlı yük içeren ağlarda sonuç bilgi amaçlı yazdırılır. `--3ph` (runpp_3ph) çok noktadan topraklı nötr kabul ettiği için
  VoltCAD'in kaynakta topraklı nötr modelinden farklıdır (yalnız gözlem için).
- **MATPOWER** (`.m`): pozitif bileşen eşdeğeridir; `runpf('<ad>')` ile çalıştırılabilir. Bu klasörde otomatik
  karşılaştırma yoktur; `tests/netsolver-export.test.js` aynı case'i test içinde yeniden okuyup çözerek denetler.

Lisanslar: OpenDSS / OpenDSSDirect.py ve pandapower BSD-3; KLU/SuiteSparse bileşeni LGPL-2.1 olduğundan OpenDSS VoltCAD'e
gömülmez, yalnız harici araç olarak kullanılır.
