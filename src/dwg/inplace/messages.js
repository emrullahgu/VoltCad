// DWG yerinde kayıt (Ü2.6) — işçiden / saf modüllerden gelen (N_ + interpolate ile doldurulmuş) Türkçe iletileri ana iş
// parçacığında arayüz diline çevirme. Önce birebir (statik N_ iletileri), sonra aşağıdaki şablonlardan biriyle eşleşirse
// parametreleri ayıklayıp çevirir; tanınmazsa olduğu gibi döner (src/dwg/r2000.js trDwgMsg ile aynı yöntem).
import { N_ } from '../../i18n.js';

export const INPLACE_MSG_TEMPLATES = [
  // plan.js
  N_('yeni çizgide desteklenmeyen özellik: {key}'),
  N_('yeni çizginin katmanı DWG\'de yok: {layer}'),
  N_('yeni çizgi DWG\'deki bir nesneden geliyor ve o nesnede yerinde yazılamayan özellik var: {list}'),
  N_('{type} {h} değişti (yerinde yalnız LINE uç noktaları değiştirilebilir)'),
  N_('yeni {type} (yerinde yalnız LINE eklenebilir)'),
  N_('{type} {h} silindi (bu türün yerinde silinmesi desteklenmiyor)'),
  N_('… ve {n} değişiklik daha'),
  // source.js / save.js
  N_('Tanınmayan DWG sürümü: {version}'),
  N_('Desteklenmeyen değişiklik: {type}'),
  N_('Desteklenmeyen ekleme: {type}'),
  N_('{h} bir LINE değil'),
  N_('{h}: bu varlık türünün silinmesi yerinde kayıtta desteklenmiyor'),
  // r2010edit.js / edit.js
  N_('{h}: tepkileyicisi ya da uzantı sözlüğü olan varlığın silinmesi desteklenmiyor'),
  N_('{h}: sahip bloğunda çizim sırası tablosu (SORTENTSTABLE) var; silme desteklenmiyor'),
  N_('{h} varlığının sahibi olan blok kaydı bulunamadı'),
  N_('{h}: LINE verisi birebir yeniden kodlanamıyor; düzenleme reddedildi'),
  N_('{h} kimlikli (handle) nesne güvenle yeniden kodlanamıyor (tanım ham bitleri birebir üretmiyor); düzenleme reddedildi'),
  N_('{h}: tepkileyicisi, uzantı sözlüğü ya da alt varlığı olan nesnelerin silinmesi bu sürümde yok'),
  N_('{h}: sahip bloğunda çizim sırası tablosu (ACAD_SORTENTS) var; silme bu sürümde yok'),
  N_('Nesne kimliği (handle) bulunamadı: {h}'),
  // verify.js
  N_('Yazılan DWG LibreDWG ile okunamadı (kod {code})'),
  N_('LibreDWG hata kodu değişti: {a} → {b}'),
  N_('$TEXTSIZE beklenen değerde değil: {got} (beklenen {exp})'),
  N_('Nesne sayısı beklenmedik: {got} (beklenen {exp})'),
  N_('Tür envanteri farkı: {type} {got} (beklenen {exp})'),
  N_('Varlık kayboldu: {h}'),
  N_('Eklenen {h} okunamadı'),
  N_('LINE {h} uç noktaları beklenen değerde değil'),
  N_('Düzenlenmeyen varlık değişti: {h}'),
  N_('LibreDWG varlık dökümü alınamadı; doğrulama yapılamaz: {msg}'),
  N_('Eklenen {h} beklenen katmanda değil: {got} (beklenen {exp})'),
  N_('Eklenen {h} beklenen renkte değil: {got} (beklenen {exp})'),
  N_('Değiştirilen {h} varlığının uç noktaları dışındaki verisi de değişti'),
  N_('Nesne kaydı beklenenden farklı: {h}'),
  N_('Bölüm değişti: {name}'),
  N_('Yazılan DWG yeniden çözülemedi: {msg}'),
];

let res = null;
/** @param {string} s @param {(msg: string, params?: object) => string} tr */
export function trInplaceMsg(s, tr) {
  const str = String(s ?? '');
  const direct = tr(str);
  if (direct !== str) return direct;
  if (!res) {
    res = INPLACE_MSG_TEMPLATES.map((tpl) => {
      const names = [];
      const src = tpl.split(/(\{\w+\})/).map((part) => {
        const m = /^\{(\w+)\}$/.exec(part);
        if (m) { names.push(m[1]); return '([\\s\\S]*?)'; }
        return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      }).join('');
      return { tpl, names, re: new RegExp('^' + src + '$') };
    });
  }
  for (const { tpl, names, re } of res) {
    const m = re.exec(str);
    if (!m) continue;
    const params = {};
    names.forEach((n, i) => { params[n] = m[i + 1]; });
    return tr(tpl, params);
  }
  return str;
}
