// Menü / şerit etiketlerinin bağlamlı çevirisi (msgctxt "menü"). Türkçede aynı sözcük iki anlama gelebilir:
// "Değiştir" menüde Modify, düğmede Replace; "Kapat" katmanda Turn off, pencerede Close. Çevirisi genel anlamdan ayrılan
// etiketler aşağıda sıralanır (çıkarıcı anahtarları buradan toplar); listede olmayan etiket genel çeviriyi kullanır.
import { t, tc } from '../../i18n.js';

/** Bağlamlı çeviri varsa o, yoksa genel çeviri */
export function menuText(label, params) {
  const v = tc('menü', label, params);
  return v === label ? t(label, params) : v;
}

/** Bağlamlı anahtarlar (yalnız çıkarıcı ve test için) */
export const menuContextKeys = () => [
  tc('menü', 'Düzen'), tc('menü', 'Ekle'), tc('menü', 'Biçim'), tc('menü', 'Değiştir'), tc('menü', 'Açıklama'), tc('menü', 'Yakınlaştır'),
  tc('menü', 'Yakınlaş'), tc('menü', 'Temizle'), tc('menü', 'Pafta'), tc('menü', 'Durumlar'), tc('menü', 'Yönetici'), tc('menü', 'Bağla'),
  tc('menü', 'Koordinat'), tc('menü', 'Kapat'), tc('menü', 'Yerleşim'), tc('menü', 'Kesit'), tc('menü', 'Ölçü'), tc('menü', 'Görünüm'),
  tc('menü', 'Veri'), tc('menü', 'Yardımcılar'), tc('menü', 'Bitir'), tc('menü', 'Grupla'), tc('menü', 'Metraj'), tc('menü', 'Kilitle'),
  tc('menü', 'Verim'), tc('menü', 'Harmonik ağ'), tc('menü', 'Zincir'), tc('menü', 'Yeni'), tc('menü', 'Geçerli yap'), tc('menü', 'Ark parlaması'),
  tc('menü', 'Desen'), tc('menü', 'Birleştir'), tc('menü', 'Geçersiz kıl'), tc('menü', 'Nokta'), tc('menü', 'Hizalı'), tc('menü', 'Tasarım'),
  tc('menü', 'Desenler'), tc('menü', 'Geçmiş'), tc('menü', 'Gezgin'), tc('menü', 'Bulut'), tc('menü', 'Grup'),
];
