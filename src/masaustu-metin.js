// Masaüstü sürümünde tarayıcıdan ya da siteden söz eden metinlerin karşılıkları. boot.js masaüstünde kaydeder; t() aynı çağrıda
// masaüstü metnini kullanır (HTML data-i18n dahil). Web sürümü değişmez.
import { N_ } from './i18n.js';

export const DESKTOP_TEXT = new Map([
  [N_('AutoCAD R14 – 2018+ DWG ve DXF desteklenir. Dosyalar bilgisayarınızda işlenir, sunucuya yüklenmez; site bir kez açıldıktan sonra internetsiz de çalışır.'),
    N_('AutoCAD R14 – 2018+ DWG ve DXF desteklenir. Dosyalar bilgisayarınızda işlenir, sunucuya yüklenmez; program internetsiz de çalışır.')],
  [N_('Kopyası bu tarayıcıda saklanır.'), N_('Kopyası bu bilgisayarda saklanır.')],
  [N_('Geçerli girdiyi favori şablon olarak sakla (bu tarayıcıda)'), N_('Geçerli girdiyi favori şablon olarak sakla (bu bilgisayarda)')],
  [N_('Bu bilgiler proje verisinde (.vcad ve tarayıcı) saklanır; DXF dosyasına alanların değerleri ve kodları yazılır, özellik listesinin kendisi yazılmaz.'),
    N_('Bu bilgiler proje verisinde (.vcad ve bu bilgisayar) saklanır; DXF dosyasına alanların değerleri ve kodları yazılır, özellik listesinin kendisi yazılmaz.')],
  [N_('Tarayıcı depolaması kullanılamıyor: sürümler ve günlük yalnız bu oturumda tutulur.'), N_('Yerel depolama kullanılamıyor: sürümler ve günlük yalnız bu oturumda tutulur.')],
  [N_('Tarayıcı depolaması kullanılamıyor; paletler bu oturumla sınırlı'), N_('Yerel depolama kullanılamıyor; paletler bu oturumla sınırlı')],
  [N_('Sürüm, çizimin sıkıştırılmış anlık görüntüsüdür ve bu bilgisayarda (tarayıcı/uygulama deposunda) saklanır.'), N_('Sürüm, çizimin sıkıştırılmış anlık görüntüsüdür ve bu bilgisayarda (uygulama deposunda) saklanır.')],
  [N_('Eklenti ayrı bir iş parçacığında, ağ ve disk erişimi kapalı olarak çalışır; yalnız verdiğiniz izinler kadar işlem yapabilir. Tarayıcıda çalışan üçüncü taraf kod yine de tümüyle güvenli sayılamaz: yalnız tanıdığınız kaynaklardan eklenti yükleyin.'),
    N_('Eklenti ayrı bir iş parçacığında, ağ ve disk erişimi kapalı olarak çalışır; yalnız verdiğiniz izinler kadar işlem yapabilir. Üçüncü taraf kod yine de tümüyle güvenli sayılamaz: yalnız tanıdığınız kaynaklardan eklenti yükleyin.')],
  [N_('İklim serileri projede {v} M karakter yer kaplıyor ({n} veri; sınır {v2} M). Tarayıcı otomatik kaydı başarısız olabilir — kullanılmayan verileri silin.'),
    N_('İklim serileri projede {v} M karakter yer kaplıyor ({n} veri; sınır {v2} M). Otomatik kayıt başarısız olabilir — kullanılmayan verileri silin.')],
  [N_('Kaydedilemedi (tarayıcı depolama alanı dolu olabilir). Büyük blok öğelerini silip yeniden deneyin.'), N_('Kaydedilemedi (yerel depolama alanı dolu olabilir). Büyük blok öğelerini silip yeniden deneyin.')],
  [N_('Tarayıcı deposu{v}'), N_('Yerel depo{v}')],
  [N_('tarayıcı depolama alanı doldu'), N_('yerel depolama alanı doldu')],
  [N_('tarayıcı depolama alanı doldu (büyük blok öğelerini silin)'), N_('yerel depolama alanı doldu (büyük blok öğelerini silin)')],
  [N_('Özelleştirme kaydedilemedi: tarayıcı deposu dolu ya da kapalı'), N_('Özelleştirme kaydedilemedi: yerel depo dolu ya da kapalı')],
  [N_('Profil kaydedilemedi: tarayıcı deposu dolu ya da kapalı'), N_('Profil kaydedilemedi: yerel depo dolu ya da kapalı')],
  [N_('Ekran kartı sürücüsünü güncelleyin; tarayıcıda donanım hızlandırmanın açık olduğunu denetleyin.'), N_('Ekran kartı sürücüsünü güncelleyip programı yeniden başlatın.')],
]);
