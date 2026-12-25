# Katman araçları: LAYISO, LAYOFF, LAYMCH, LAYMRG, LAYWALK … (Ü3.6)

Kod: `src/laytools.js` (saf) · `src/ext/laytools.js` (komutlar) · `src/props/picker.js` (nesne seçme) · testler: `tests/u3-katman-araclari.test.js`. Katman durumları ve filtreleri ayrıdır: [layerstates](layerstates.md).

## Komutlar

| Komut | Türkçe | İş |
|---|---|---|
| `LAYMCUR` | `KATMANGECERLIYAP` | Tıklanan nesnenin katmanı geçerli olur |
| `LAYISO` | `KATMANYALIT` | Seçilen nesnelerin katmanları dışındakiler kilitlenip soldurulur ya da kapatılır |
| `LAYUNISO` | `KATMANYALITMA` | Son yalıtımı geri alır |
| `LAYOFF` | `KATMANKAPAT` | Tıklanan nesnenin katmanını kapatır; Enter'a kadar sürer |
| `LAYFRZ` | `KATMANDONDUR` | Tıklanan nesnenin katmanını dondurur; Enter'a kadar sürer |
| `LAYLCK` / `LAYULK` | `KATMANKILITLE` / `KATMANKILITAC` | Katmanı kilitler / kilidini açar |
| `LAYON` / `LAYTHW` | `KATMANAC` / `KATMANCOZ` | Bütün katmanları açar / çözer |
| `LAYMCH` | `KATMANESLE` | Seçilen nesneleri hedef nesnenin katmanına taşır |
| `LAYCUR` | `KATMANGECERLI` | Seçilen nesneleri geçerli katmana taşır |
| `LAYMRG` | `KATMANBIRLESTIR` | Katmanları hedef katmana birleştirir ve siler |
| `LAYDEL` | `KATMANSIL` | Katmanı ve üzerindeki bütün nesneleri siler |
| `LAYWALK` | `KATMANGEZ` | Katman gezgini |
| `LAYERP` | `KATMANONCEKI` | Yalnız son katman ayarı değişikliğini geri alır; çizim değişikliklerine dokunmaz |
| `COPYTOLAYER` | `KATMANAKOPYALA` | Seçilen nesnelerin kopyasını hedef katmanda oluşturur |
| `LAYVPI` | `PENCEREDEYALIT` | Katmanları tıklanan pencere dışındaki pencerelerde dondurur |

Hepsi **tek geri alma adımıdır**; LAYOFF ve LAYFRZ'de her tık ayrı adımdır ve komut içindeki **Geri al** son tıkı geri alır. LAYISO ve LAYCUR önceden seçim varsa hemen uygulanır (istem çıkmaz); LAYMCH doğrudan hedef katmanı sorar.

### LAYISO ve LAYUNISO

**Ayarlar:** yalıtılmayan katmanlar için **Kapat** ya da **kiLitle ve soldur** (varsayılan) ve soldurma değeri (0–90). Geçerli katman yalıtılanlardan değilse yalıtılan ilk katman geçerli olur. Yalıtılan katmanlar açılır ve çözülür.

LAYUNISO yalnız yalıtımın değiştirdiği alanları eski hâline getirir: yalıtımdan sonra elle değiştirilen ayarlar korunur, önceden kilitli katman kilitli kalır. Başka çizim açılınca yalıtım kaydı silinir. LAYISO **Ayarlar** seçeneği yalnız seçim yokken görünür.

### LAYLOCKFADECTL

Kilitli katmanların ekrandaki soldurma oranı (%, varsayılan 50, en çok 90). 0 ve eksi değer soldurmayı kapatır. Dışa aktarma ve baskı etkilenmez.

### LAYOFF ve LAYFRZ

- Geçerli katman kapatılırken onay sorulur (varsayılan Hayır); geçerli katman dondurulamaz.
- **Ayarlar › iç içelik düzeyi:** *Blok* (varsayılan) bloğun eklendiği katmanı, dış referansta tıklanan iç nesnenin katmanını alır; *Nesne* her zaman tıklanan iç nesnenin katmanını; *Yok* her zaman bloğun ya da dış referansın eklendiği katmanı.
- Kilitli katmandaki nesneler de tıklanabilir.

### LAYMCH, LAYMRG, LAYDEL

- **Ad** seçeneği katman listesini açar. `-LAYMCH`, `-LAYMRG`, `-LAYDEL` adı komut satırından sorar (birleştirme ve silmede virgül ve `*`, `?` jokeri geçerlidir).
- Nesneler dış referansa bağlı katmana (`ad|katman`) konamaz; LAYMCH, LAYMRG, COPYTOLAYER ve CHPROP reddeder. LAYMCH ve LAYCUR kilitli katmanda kaldığı için taşınmayan nesne sayısını yazar.
- Birleştirme ve silme blok tanımlarını, öznitelikleri, bütün paftaları ve görünüm pencerelerini de kapsar; ikisi de onay ister (varsayılan Hayır).
- `0`, `Defpoints` ve dış referans katmanları birleştirilemez ve silinemez. Geçerli katman silinemez; birleştirilirse hedef katman geçerli olur (bu durumda donmuş katman hedef seçilemez).

### LAYWALK

Listede seçilen katmanların nesneleri gösterilir, ötekiler kapanır; çizim bu sırada kaydırılıp yakınlaştırılabilir. Çift tıklanan katmanın adının başına `*` gelir ve seçimden bağımsız hep görünür. **Nesne seç** tıklanan nesnenin katmanını listeler. **Temizle** seçili boş katmanları siler. **Çıkışta geri yükle** kapatılırsa son görünüm kalıcı olur (tek geri alma adımı).

Görünüm geçicidir ve katman kayıtlarına yazılmaz: panel açıkken kaydedilen dosya katmanların özgün durumunu taşır, başka komutla yapılan katman değişikliği kapanışta korunur (etkisi panel kapanınca görünür). Yazdırma ve görüntü dışa aktarma ekrandaki görünümü kullanır.

### LAYERP, COPYTOLAYER, LAYVPI

Kod: `src/ext/laytools2.js` · testler: `tests/r6-katman-ozellik.test.js`.

- **LAYERP** renk, açık/kapalı, donuk, kilitli, çizgi tipi, kalınlık, saydamlık, çizdirme, açıklama ve "yeni pencerelerde donuk" ayarlarını izler (son 200 değişiklik). Ad değişikliği, ekleme ve silme geri alınmaz; adı değişen katmanın önceki ayarları yeni adla geri gelir. Kendisi de `U` ile geri alınır. `LAYERPMODE` 0 izlemeyi kapatır; o sırada yapılan değişiklik sonradan geri alınmaz. Geçmiş oturumluktur; çizim açılınca sıfırlanır.
- **COPYTOLAYER** hedefi tıklanan nesneden ya da **Ad** seçeneğinden alır; baz nokta isteminde Enter yerinde kopyalar.
- **LAYVPI** pafta sekmesinde çalışır; **Tüm paftalar** seçeneği öteki paftaların pencerelerini de kapsar. Katman adında `*`, `?` ve virgül geçerlidir.

## Sınırlamalar

- Paftada katmanı yalnız geçerli pencerede dondurma (Vpfreeze) yoktur; LAYISO, LAYOFF ve LAYFRZ paftada da katmanı bütün çizimde değiştirir.
- Katman durumlarında ve filtrelerinde silinen katmanın adı kalır.
- Birleştirme ve silmenin geri alınması, işlemin çalıştığı alanın (Model ya da pafta) geri alma listesindedir.
- İnceleme modunda bu komutların hepsi yasaktır.
