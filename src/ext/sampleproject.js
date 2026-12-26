// Örnek proje: ORNEKPROJE (başlangıç ekranı düğmesi, Yardım menüsü). Belge: docs/features/ornek-proje.md
// Pakette gelen public/ornekler/ornek-proje.vcad (tools/ornek-proje.mjs üretir) yolu olmayan bir kopya olarak açılır:
// ilk kayıtta yeni dosya adı sorulur, gelen dosyaya hiçbir zaman yazılmaz.
import { registerCommand, registerAction, registerMenuItem, registerInit, getHost } from '../ext-api.js';
import { sampleCopy, SAMPLE_PATH } from '../sampleproject.js';
import { t, getLang } from '../i18n.js';

export async function openSample(H = getHost(), load = (url) => fetch(url)) {
  let copy;
  try {
    const r = await load(new URL(SAMPLE_PATH, document.baseURI).href);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    copy = sampleCopy(await r.arrayBuffer(), getLang());
  } catch (err) { console.error(err); H.toast(t('Örnek proje açılamadı: {msg}', { msg: err.message }), true); return false; }
  await H.openVcad(t('Örnek proje') + '.vcad', copy.data, null);
  if (H.modelDoc?.uid !== copy.uid) return false; // kaydedilmemiş çizim sorusunda vazgeçildi ya da açılamadı (ileti gösterildi)
  H.toast(t('Örnek projenin bir kopyası açıldı. Kaydederken yeni dosya adı sorulur; örnek değişmez.'));
  return true;
}

registerCommand(['ORNEKPROJE', 'ÖRNEKPROJE', 'SAMPLEPROJECT'], 'sampleproject');
registerAction('sampleproject', () => openSample());
registerMenuItem({ label: t('Örnek proje'), kbd: 'ORNEKPROJE', run: () => getHost().editor.run('ORNEKPROJE') });
registerInit((H) => { const b = globalThis.document?.getElementById?.('emptySample'); if (b) b.onclick = () => H.editor.run('ORNEKPROJE'); });
