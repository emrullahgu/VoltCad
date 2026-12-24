// Sık görülen iletilerin "ne yapmalı" eki: özgün ileti (ve çevirileri) değişmez, ardına bir cümle gelir.
import { t } from '../i18n.js';

export const noLoadSymbol = () => `${t('Seçimde yük sembolü (priz, armatür) yok')}. ${t('Sembol sekmesinden yerleştirilen sembolleri seçin; başka programdan gelen çizgi hâlindeki sembolleri BLOKLASTIR ile dönüştürün.')}`;
/** WebGL açılamıyorsa kullanıcının yapabileceği iş; başka hatada boş */
export const view3dAdvice = (err) => (/webgl|context/i.test(String(err?.message || err)) ? ` ${t('Ekran kartı sürücüsünü güncelleyin; tarayıcıda donanım hızlandırmanın açık olduğunu denetleyin.')}` : '');
export const nothingToPlot = () => `${t('Yazdırılacak çizim yok')}. ${t('Önce bir çizim açın ya da nesne çizin.')}`;
