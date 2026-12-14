// Örnek eklenti: kayıt biçimini gösterir. Yeni özellikler bu klasöre ayrı dosya olarak eklenir.
// Saf (DOM'suz) hesap/geometri kodu src/<özellik>.js içinde tutulur ve tests/ altında test edilir.
import { registerCommand, registerAction, getHost } from '../ext-api.js';
import { t } from '../i18n.js';

registerCommand(['VOLTCADSURUM', 'VCVER'], 'vcversion');
registerAction('vcversion', () => { const H = getHost(); H.toast(t('VoltCAD eklenti altyapısı etkin — {size} nesne', { size: H.doc.items.size })); });
