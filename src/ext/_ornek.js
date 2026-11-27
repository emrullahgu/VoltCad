// Örnek eklenti: kayıt biçimini gösterir. Yeni özellikler bu klasöre ayrı dosya olarak eklenir.
// Saf (DOM'suz) hesap/geometri kodu src/<özellik>.js içinde tutulur ve tests/ altında test edilir.
import { registerCommand, registerAction, getHost } from '../ext-api.js';

registerCommand(['VOLTCADSURUM', 'VCVER'], 'vcversion');
registerAction('vcversion', () => { const H = getHost(); H.toast(`VoltCAD eklenti altyapısı etkin — ${H.doc.items.size} nesne`); });
