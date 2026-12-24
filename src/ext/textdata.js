// MTEXT sütun ve zemin verisinin DXF'te saklanması. Görüntüleyici paketinde de bulunur (çizimi etkiler).
// SPDX-License-Identifier: GPL-3.0-or-later
import { registerXdataField } from '../ext-api.js';
import { columnData, restoreColumns } from '../text/columns.js';
import { t } from '../i18n.js';

// MTEXT sütunları AC1018 kaydında yoktur: VOLTCAD XDATA'sında saklanır (başka programda tek sütun görünür)
registerXdataField({
  key: '_mtcol', label: t('Sütun'), geometry: true,
  get: (e, doc, w, put) => columnData(e, put),
  set: (e, v, doc, data) => restoreColumns(e, v, data),
});

// Çerçevesiz maske (TEXTMASK): çerçeve ayarı dosyada çizimin tümüne aittir; çerçeveli maske de varsa nesnenin kendi ayarı buradan gelir
registerXdataField({
  key: '_wframe', label: t('Çerçeve'),
  get: (e) => (e.type === 'WIPEOUT' && e._frame === false ? '0' : undefined),
  set: (e, v) => { if (e.type === 'WIPEOUT' && String(v) === '0') e._frame = false; },
});

// Renkli zeminin rengi DXF okuyucusunda (libredwg-web) kaybolur; kendi kaydımız XDATA'dan geri gelir
registerXdataField({
  key: '_mtbg', label: t('Yazı zemini rengi'), geometry: true,
  get: (e) => (e.type === 'MTEXT' && ((e.backgroundFill | 0) & 3) === 1 && e.backgroundFillColor > 0 ? String(e.backgroundFillColor | 0) : undefined),
  set: (e, v) => { if (e.type === 'MTEXT' && ((e.backgroundFill | 0) & 3) === 1 && !(e.backgroundFillColor > 0) && +v > 0) e.backgroundFillColor = +v | 0; },
});
