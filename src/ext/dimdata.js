// Ek ölçü verisinin DXF'te saklanması, açılışta geri kurulması ve ölçü tutamaçları. Görüntüleyici paketinde de bulunur (çizimi etkiler).
// SPDX-License-Identifier: GPL-3.0-or-later
// XDATA geri okuması, dosyanın DIMSTYLE kayıtları (doc._nat) ve stil tablosu bu modülün yükleme kancasından önce hazır olsun:
// yoksa kırıklı / kırılmalı ölçü yeniden açılınca kendi değerlerini (DIMLFAC, birim, yazı boyu) yitirip Standard'a döner
import './dxfcompat.js';
import './dxfpass.js';
import './dimstyle.js';
import { registerXdataField, registerLoadHook, registerGripProvider } from '../ext-api.js';
import { t } from '../i18n.js';
import { dimxPart, dimxSet, dimxRestore, DIMX_KEYS } from '../dim/persist.js';
import { dimGrips, dimGripStretch, dimGripOptions, dimGripApply } from '../dim/grips.js';

DIMX_KEYS.forEach((key, k) => registerXdataField({ key, label: t('Ölçü ek verisi'), get: (e) => dimxPart(e, k), set: (e, v) => dimxSet(e, k, v) }));
registerLoadHook((db, doc) => {
  for (const it of doc.items?.values?.() || []) if (it.e?.__dimx) { const x = dimxRestore(doc, it.e); if (x) { it.e = x; doc._build?.(it); } }
  for (const L of doc.layouts || []) (L.entities || []).forEach((e, i) => { if (e?.__dimx) { const x = dimxRestore(doc, e); if (x) L.entities[i] = x; } });
});
registerGripProvider(['DIMENSION'], { grips: dimGrips, stretch: dimGripStretch, options: dimGripOptions, apply: dimGripApply });
