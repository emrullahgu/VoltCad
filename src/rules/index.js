// Yerleşik kural paketleri (src/rules.js bunları kaydeder). Yeni paket: bu klasöre ayrı dosya + buraya bir satır.
import panel from './panel.js';
import net from './net.js';
import drawing from './drawing.js';

export const BUILTIN_PACKS = [panel, net, drawing];
