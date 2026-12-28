// Çıktıda içeriği basılamayan resim ve PDF altlıklarının iletisi (PLOT, PUBLISH, proje paketi, rapor kitabı). Saf modül
import { N_ } from '../i18n.js';

export const IMAGES_LOST = N_('Bulunamayan ya da okunamayan resim ve PDF altlıkları içeriksiz basıldı: {list}');
export const imageNames = (list) => list.slice(0, 8).join(', ') + (list.length > 8 ? ` … (${list.length})` : '');
